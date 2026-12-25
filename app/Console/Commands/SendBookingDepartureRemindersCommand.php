<?php

namespace App\Console\Commands;

use App\Actions\CancelPublicBookingAction;
use App\Enums\DepartureReminder;
use App\Models\Booking;
use App\Notifications\BookingDepartureReminderNotification;
use App\Support\AppLocale;
use App\Support\DepartureReminderSchedule;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Notification;
use Throwable;

class SendBookingDepartureRemindersCommand extends Command
{
    protected $signature = 'bookings:send-departure-reminders';

    protected $description = 'Send public bookings their reminder emails: 48 hours before departure and on the morning of departure.';

    public function handle(CancelPublicBookingAction $cancelAction): int
    {
        $sentCount = 0;

        Booking::query()
            ->whereNotNull('cancel_token_hash')
            ->whereNotNull('contact_email')
            ->whereNull('confirmation_expires_at')
            ->whereNull(DepartureReminder::Morning->value)
            ->whereHas('trip', static function ($query): void {
                $query->whereBetween('scheduled_departure_at', [
                    now(),
                    now()->addHours(DepartureReminderSchedule::EARLY_HOURS_BEFORE_DEPARTURE),
                ]);
            })
            ->with([
                'program:id,name,email_signature,line_1,line_2,city,postal_code,country,timezone',
                'trip:id,scheduled_departure_at,product_id',
                'trip.product:id,name,description',
                'trip.voyages:id,trip_id,status',
                'checkIn:id,booking_id',
                'passengers:id,booking_id',
                'bookingTickets.ticketType:id,title',
            ])
            ->chunkById(100, function ($bookings) use ($cancelAction, &$sentCount): void {
                foreach ($bookings as $booking) {
                    $reminder = DepartureReminderSchedule::dueReminder($booking, now());

                    if ($reminder === null || $cancelAction->cancellationBlockReason($booking) !== null) {
                        continue;
                    }

                    if ($this->send($booking, $reminder)) {
                        $sentCount++;
                    }
                }
            });

        $this->info("Sent {$sentCount} departure reminder(s).");

        return self::SUCCESS;
    }

    /**
     * Marks the reminder as sent before sending it, so that two overlapping runs cannot both send it.
     * A failed send is unmarked and tried again on the next run.
     */
    private function send(Booking $booking, DepartureReminder $reminder): bool
    {
        $claimed = Booking::query()
            ->whereKey($booking->getKey())
            ->where('trip_id', $booking->trip_id)
            ->whereNull($reminder->value)
            ->update([$reminder->value => now()]);

        if ($claimed === 0) {
            return false;
        }

        try {
            Notification::route('mail', $booking->contact_email)
                ->notify(
                    (new BookingDepartureReminderNotification($booking, $reminder))
                        ->locale(AppLocale::normalize($booking->contact_locale)),
                );

            return true;
        } catch (Throwable $exception) {
            Booking::query()->whereKey($booking->getKey())->update([$reminder->value => null]);

            report($exception);
            $this->error(sprintf(
                'Failed to send departure reminder for booking %s: %s',
                $booking->getKey(),
                $exception->getMessage(),
            ));

            return false;
        }
    }
}
