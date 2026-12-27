# Seats are derived from tickets and the manifest

Devices check people in and give seats away offline, then upload in any order. We store no seat count and no "seat taken" state: both the server and the client derive the seats taken on a trip from its tickets, its passengers and the time. Seven rules follow.

**Someone who boarded never disappears from the manifest, even over capacity.** The server accepts a passenger without checking capacity, and checks capacity only when a ticket takes a seat (`TripSeatOccupancy::guard()`). Two offline devices can fill the same last seat. By the time the second one syncs, that person is on the boat, and rejecting the row would only erase them from the list of who is on the water. An over-full trip is shown as it is, for staff to sort out. The app does check before staff board someone: on an overbooked trip, a guest whose seat is counted boards until the boat is full of people on board, and a guest whose seat was given away does not.

**A released seat is `released_at` plus the passengers.** Staff giving a seat away sets `released_at` on the ticket. The ticket stops holding a seat only while no passenger uses it. Readmitting a guest adds a passenger and leaves `released_at` as it is, so "released then boarded" and "boarded then released" give the same count, whichever upload arrives first. A release dated before the arrival deadline of the trip is ignored: seats are never given away that early, so it was made offline for the trip the guest has since left.

**An unconfirmed booking holds its seats until `confirmation_expires_at`.** Null means confirmed. Nothing is written when the time comes: the server and each device compare the column with their own clock, so a device offline frees the seats too. From then on, the tickets of the booking behave like released ones. The guest can only confirm before that time, under the lock of the trip. Staff can confirm at any time by clearing the column, and the server accepts it over capacity, like a passenger: these guests are at the dock. Checking someone in also confirms their booking.

**Boarding does not bring a cancelled or moved booking back.** A guest can cancel or change their booking online while a device offline boards them. The person stays on the manifest and takes a seat, and the device shows a warning to staff. A cancelled booking stays cancelled: only the tickets someone boarded with count as present, the rest of the group stays cancelled. A booking moved to another trip keeps its seats there, and the person stays on the first trip without it. The result is the same whichever upload arrives first. A departure cancelled by staff keeps whoever had boarded, and whoever a device boards on it afterwards: they are shown as having been on board, and restoring the departure finds them still on it.

**A departure that has arrived still accepts whoever a device boarded offline.** The upload does not say when the person boarded, so the server accepts every addition and the device asks staff to check. It never removes or changes anyone who was on the manifest at the arrival. Only a late addition can be undone, because the device may have undone the check-in itself before it synced (`app/Support/Voyages/ArrivedManifest.php`). A late start does not bring back a departure that has arrived or was cancelled: only staff reverting the arrival or restoring the departure do.

**A trip has one departure, whoever creates it.** The first check-in creates it, so two offline devices each create theirs. A device gives it the id of its trip, and both then upload the same row. A departure that arrives under another id, from a device not updated yet, joins the one of the trip: its id becomes an alias (`app/Support/Voyages/VoyageAlias.php`). A device that cancels the trip without knowing of its departure is warned when someone had boarded. Duplicates from before this rule are left as they are, listed by `voyages:duplicates`: the trip card shows the departure that is the furthest along, with the passengers of all of them.

**A deleted passenger, check-in or ticket stays deleted.** A device whose upload got no answer sends its creations again, maybe after another device deleted the rows. A trigger keeps the ids of the deleted rows in `deleted_rows`, without expiry, and the server ignores their creation (`app/PowerSync/DeletedRows.php`). A check-in is the exception: it has the id of its booking, so boarding again after a cancelled boarding sends the same creation as a replay. The server ignores it too, and a passenger who was not deleted brings the check-in back. For the same reason, a cancelled boarding sent again could delete the check-in of whoever boarded since: the server keeps a check-in while a passenger is on it, and deletes it with the last one.

## Considered options

- **Make `voyages.trip_id` unique**: the migration fails wherever a duplicate exists, and merging departures on its own could move people to the wrong one.

- **Reject a passenger over capacity**, as for tickets: loses a person who is really on board.
- **Cancel expired bookings with a scheduled command**: seats stay taken until it runs and each device syncs, and expired bookings look like cancellations in the attendance counts.
- **Restore a cancelled booking when someone boards with it**: the rest of the group takes seats again, maybe sold since, then counts as absent, and the guest sees a booking they cancelled come back.
- **Accept a late boarding only if its ULID is older than `arrived_at`**: both come from the clocks of devices, and a wrong clock would erase someone who was on board. Sending the time of the check-in has the same problem, and changes the upload payload.
- **Clear `released_at` on readmission**: the result depends on which device syncs last, and a late release would free the seat of someone on board.

## Where the calculation lives

A change to who holds a seat touches all of these. `tests/Fixtures/seat-occupancy-cases.json` holds the shared cases: PHPUnit (`TripSeatOccupancyTest`) and Vitest (`control-panel-queries.test.ts`) both run them, so add the new case there first. Every writer of a booking takes its locks through `app/Support/Bookings/BookingLock.php`, which holds their order.

| Side   | File                                                                 | Role                                                                                           |
| ------ | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Server | `app/Support/Trips/TripSeatOccupancy.php`                            | Seats taken, and the capacity guard around writes                                              |
| Server | `app/Actions/CreatePublicBookingAction.php`                          | Public booking, checks capacity and starts the hold                                            |
| Server | `app/Actions/UseCustomerLinkAction.php`                              | Guest confirming, refused once the hold expired                                                |
| Server | `app/Support/Bookings/BookingLifecycle.php`                          | Every booking cancelled, restored, moved or confirmed, guarded, except a confirmation          |
| Server | `app/Actions/ChangeCustomerBookingTripAction.php`                    | Which trips a guest may move their booking to                                                  |
| Server | `app/Support/Bookings/BookingLock.php`                               | Locks of whoever changes a booking, in the only order that avoids deadlocks                    |
| Server | `app/Support/Voyages/VoyageLifecycle.php`                            | Staff cancelling or restoring a trip, and its bookings with it                                 |
| Server | `app/Actions/PowerSync/ApplyBooking{,Ticket}PowerSyncCrudAction.php` | Staff bookings, through `BookingLifecycle`, and tickets, guarded                               |
| Server | `app/Actions/PowerSync/ApplyPassengerPowerSyncCrudAction.php`        | Boarding, unguarded on purpose                                                                 |
| Server | `app/Support/Bookings/BoardedBooking.php`                            | Booking of whoever boarded, cancelled or moved meanwhile                                       |
| Server | `app/Support/Voyages/ArrivedManifest.php`                            | What can still change on a manifest after the arrival                                          |
| Client | `resources/js/utilities/trip-voyage.ts`                            | The departure of a trip, and the id a new one gets                                             |
| Client | `resources/js/utilities/booking-confirmation.ts`                     | Confirmed, pending or expired                                                                  |
| Client | `resources/js/utilities/booking-attendance.ts`                       | Which tickets nobody boarded with, and the attendance counts                                   |
| Client | `resources/js/utilities/trip-seats.ts`                               | What a capacity means, the seats taken as shown and as held (with the absent guests), and whether people fit: every write that takes a seat asks here |
| Client | `resources/js/powersync/control-panel-queries.ts`                    | Reads the rows of a trip and gives them to `trip-seats.ts`                                     |
| Client | `resources/js/composables/useManifest.ts`                          | Every write that boards someone, takes them off or gives seats away: the order of the writes, the check-in that leaves with the last guest |
