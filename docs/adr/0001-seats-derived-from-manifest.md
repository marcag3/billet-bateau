# Seats are derived from tickets and the manifest

Devices check people in and give seats away offline, then upload in any order. We store no seat count and no "seat taken" state: both the server and the client derive the seats taken on a trip from its tickets, its passengers and the time. Three rules follow.

**Someone who boarded never disappears from the manifest, even over capacity.** The server accepts a passenger without checking capacity, and checks capacity only when a ticket takes a seat (`TripSeatOccupancy::guard()`). Two offline devices can fill the same last seat. By the time the second one syncs, that person is on the boat, and rejecting the row would only erase them from the list of who is on the water. An over-full trip is shown as it is, for staff to sort out.

**A released seat is `released_at` plus the passengers.** Staff giving a seat away sets `released_at` on the ticket. The ticket stops holding a seat only while no passenger uses it. Readmitting a guest adds a passenger and leaves `released_at` as it is, so "released then boarded" and "boarded then released" give the same count, whichever upload arrives first. A release dated before the arrival deadline of the trip is ignored: seats are never given away that early, so it was made offline for the trip the guest has since left.

**An unconfirmed booking holds its seats until `confirmation_expires_at`.** Null means confirmed. Nothing is written when the time comes: the server and each device compare the column with their own clock, so a device offline frees the seats too. From then on, the tickets of the booking behave like released ones. The guest can only confirm before that time, under the lock of the trip. Staff can confirm at any time by clearing the column, and the server accepts it over capacity, like a passenger: these guests are at the dock. Checking someone in also confirms their booking.

## Considered options

- **Reject a passenger over capacity**, as for tickets: loses a person who is really on board.
- **Cancel expired bookings with a scheduled command**: seats stay taken until it runs and each device syncs, and expired bookings look like cancellations in the attendance counts.
- **Clear `released_at` on readmission**: the result depends on which device syncs last, and a late release would free the seat of someone on board.

## Where the calculation lives

A change to who holds a seat touches all of these. `tests/Fixtures/seat-occupancy-cases.json` holds the shared cases: PHPUnit (`TripSeatOccupancyTest`) and Vitest (`control-panel-queries.test.ts`) both run them, so add the new case there first. Every writer takes its locks in the order given in `app/Support/Bookings/GuestBookingLock.php`: the trips by id, the booking, then the voyages.

| Side   | File                                                                 | Role                                                                                           |
| ------ | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Server | `app/Support/Trips/TripSeatOccupancy.php`                            | Seats taken, and the capacity guard around writes                                              |
| Server | `app/Actions/CreatePublicBookingAction.php`                          | Public booking, checks capacity and starts the hold                                            |
| Server | `app/Actions/UseCustomerLinkAction.php`                              | Guest confirming, refused once the hold expired                                                |
| Server | `app/Actions/ChangeCustomerBookingTripAction.php`                    | Guest moving their booking, guarded, with both trips locked                                    |
| Server | `app/Support/Bookings/GuestBookingLock.php`                          | Locks taken before a guest changes or cancels their booking                                    |
| Server | `app/Actions/CancelVoyageAction.php`                                 | Staff cancelling a trip and its bookings, with the trip locked                                 |
| Server | `app/Actions/PowerSync/ApplyBooking{,Ticket}PowerSyncCrudAction.php` | Staff bookings and tickets, guarded, except a confirmation                                     |
| Server | `app/Actions/PowerSync/ApplyPassengerPowerSyncCrudAction.php`        | Boarding, unguarded on purpose                                                                 |
| Client | `resources/js/utilities/booking-confirmation.ts`                     | Confirmed, pending or expired                                                                  |
| Client | `resources/js/utilities/booking-attendance.ts`                       | Which tickets nobody boarded with                                                              |
| Client | `resources/js/utilities/control-panel-manifest.ts`                   | Pending and released tickets, manifest slots, capacity check at boarding                       |
| Client | `resources/js/powersync/control-panel-queries.ts`                    | Trip card: leaves out cancelled and expired bookings. `seatsTakenByTripId()` counts every trip |
| Client | `resources/js/utilities/control-panel-day-board.ts`                  | Seats shown on the card                                                                        |
| Client | `resources/js/composables/useControlBookingEditForm.ts`              | Uses `seatsTakenByTripId()` to move, restore or confirm a booking                              |
