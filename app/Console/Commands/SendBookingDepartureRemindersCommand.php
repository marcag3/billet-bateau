<?php

namespace App\Console\Commands;

use App\Enums\DepartureReminder;
use App\Models\Booking;
use App\Notifications\BookingDepartureReminderNotification;
use App\Support\BookingMail;
use App\Support\Bookings\GuestBookingRights;
use App\Support\DepartureReminderSchedule;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

class SendBookingDepartureRemindersCommand extends Command
{
    protected $signature = 'bookings:send-departure-reminders';

    protected $description = 'Queue for the guests of confirmed bookings their reminder emails: 48 hours before departure and on the morning of departure.';

    public function handle(): int
    {
        $queuedCount = 0;

        Booking::query()
            ->withContactEmail()
            ->whereNull('confirmation_expires_at')
            ->has('bookingTickets')
            ->whereNull(DepartureReminder::Morning->value)
            ->whereHas('trip', static function ($query): void {
                $query->whereBetween('scheduled_departure_at', [
                    now(),
                    now()->addHours(DepartureReminderSchedule::EARLY_HOURS_BEFORE_DEPARTURE),
                ]);
            })
            ->chunkById(100, function ($bookings) use (&$queuedCount): void {
                $bookings->loadMissing('program');
                GuestBookingRights::loadFor($bookings);

                foreach ($bookings as $booking) {
                    $reminder = DepartureReminderSchedule::dueReminder($booking, now());

                    if ($reminder === null || GuestBookingRights::blockReason($booking) !== null) {
                        continue;
                    }

                    if ($this->queue($booking, $reminder)) {
                        $queuedCount++;
                    }
                }
            });

        $this->info("Queued {$queuedCount} departure reminder(s).");

        return self::SUCCESS;
    }

    /**
     * Marks the reminder as sent in the transaction that queues it: neither goes without the other, and two overlapping
     * runs cannot both queue it.
     */
    private function queue(Booking $booking, DepartureReminder $reminder): bool
    {
        return DB::transaction(static function () use ($booking, $reminder): bool {
            $now = now();
            $claimed = Booking::query()
                ->whereKey($booking->getKey())
                ->where('trip_id', $booking->trip_id)
                ->whereNull($reminder->value)
                ->update([$reminder->value => $now]);

            return $claimed === 1 && BookingMail::send(
                $booking,
                new BookingDepartureReminderNotification($booking->withoutRelations()->setAttribute($reminder->value, $now), $reminder),
            );
        });
    }
}
