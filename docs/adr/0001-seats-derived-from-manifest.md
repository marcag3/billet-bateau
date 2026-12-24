# Seats are derived from tickets and the manifest

Devices check people in and give seats away offline, then upload in any order. We store no seat count and no "seat taken" state: both the server and the client derive the seats taken on a trip from its tickets and its passengers. Two rules follow.

**Someone who boarded never disappears from the manifest, even over capacity.** The server accepts a passenger without checking capacity, and checks capacity only when a ticket takes a seat (`TripSeatOccupancy::guard()`). Two offline devices can fill the same last seat. By the time the second one syncs, that person is on the boat, and rejecting the row would only erase them from the list of who is on the water. An over-full trip is shown as it is, for staff to sort out.

**A released seat is `released_at` plus the passengers.** Staff giving a seat away sets `released_at` on the ticket. The ticket stops holding a seat only while no passenger uses it. Readmitting a guest adds a passenger and leaves `released_at` as it is, so "released then boarded" and "boarded then released" give the same count, whichever upload arrives first.

## Considered options

- **Reject a passenger over capacity**, as for tickets: loses a person who is really on board.
- **Clear `released_at` on readmission**: the result depends on which device syncs last, and a late release would free the seat of someone on board.

## Where the calculation lives

A change to who holds a seat touches all of these. `tests/Fixtures/seat-occupancy-cases.json` holds the shared cases: PHPUnit (`TripSeatOccupancyTest`) and Vitest (`control-panel-queries.test.ts`) both run them, so add the new case there first.

| Side   | File                                                                 | Role                                                                                              |
| ------ | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Server | `app/Support/Trips/TripSeatOccupancy.php`                            | Seats taken, and the capacity guard around writes                                                 |
| Server | `app/Actions/CreatePublicBookingAction.php`                          | Public booking, checks capacity                                                                   |
| Server | `app/Actions/PowerSync/ApplyBooking{,Ticket}PowerSyncCrudAction.php` | Staff bookings and tickets, guarded                                                               |
| Server | `app/Actions/PowerSync/ApplyPassengerPowerSyncCrudAction.php`        | Boarding, unguarded on purpose                                                                    |
| Client | `resources/js/utilities/booking-attendance.ts`                       | Which tickets nobody boarded with                                                                 |
| Client | `resources/js/utilities/control-panel-manifest.ts`                   | Pending and released tickets, manifest slots, capacity check at boarding                          |
| Client | `resources/js/powersync/control-panel-queries.ts`                    | Trip card: leaves out cancelled bookings                                                          |
| Client | `resources/js/utilities/control-panel-day-board.ts`                  | Seats shown on the card                                                                           |
| Client | `resources/js/composables/useControlBookingEditForm.ts`              | Own shorter count, to move a booking. Skips passengers without a ticket; not in the shared cases |
