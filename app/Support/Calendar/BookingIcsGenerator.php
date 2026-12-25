<?php

namespace App\Support\Calendar;

use App\Models\Booking;
use App\Models\Program;
use App\Support\BookingMailFormatter;
use App\Support\GuestName;
use App\Support\ProgramAddress;
use App\Support\ProgramTimezone;
use Illuminate\Notifications\Messages\MailMessage;
use Spatie\IcalendarGenerator\Components\Calendar;
use Spatie\IcalendarGenerator\Components\Event;
use Spatie\IcalendarGenerator\Enums\EventStatus;
use Spatie\IcalendarGenerator\Properties\TextProperty;

/**
 * The event of a booking for the guest's calendar. Every file of a booking has the same UID and a higher SEQUENCE,
 * so that a calendar replaces the event it has, or removes it once the booking is cancelled (RFC 5546).
 */
final class BookingIcsGenerator
{
    private const int DEFAULT_DURATION_MINUTES = 60;

    /** 2026-01-01T00:00:00Z. SEQUENCE is a 32-bit integer: counting from here, it fits until 2094. */
    private const int SEQUENCE_EPOCH = 1767225600;

    public function attachTo(MailMessage $message, Booking $booking): MailMessage
    {
        $ics = $this->generate($booking);

        return $ics === null ? $message : $message->attachData(
            $ics,
            $booking->trashed() ? __('annulation').'.ics' : 'reservation.ics',
            ['mime' => 'text/calendar; charset=utf-8; method='.$this->method($booking)],
        );
    }

    public function generate(Booking $booking): ?string
    {
        $trip = $booking->trip;
        $departure = $trip?->scheduled_departure_at;

        if ($departure === null) {
            return null;
        }

        $program = $booking->program;
        $product = $trip->product;
        $timezone = ProgramTimezone::resolve($program);
        $startsAt = $departure->copy()->timezone($timezone);
        $endsAt = $startsAt->copy()->addMinutes($this->resolveDurationMinutes($product?->waterRoute?->duration_minutes));

        $event = Event::create($this->formatTitle($program, $product?->name))
            ->uniqueIdentifier($this->uniqueIdentifier($booking))
            ->startsAt($startsAt)
            ->endsAt($endsAt)
            ->description($this->formatDescription($booking))
            ->status($booking->trashed() ? EventStatus::Cancelled : EventStatus::Confirmed)
            ->sequence($this->sequence())
            ->organizer(
                (string) config('mail.from.address'),
                (string) config('mail.from.name'),
            );

        $location = ProgramAddress::format($program);
        if ($location !== null) {
            $event->address($location);
        }

        // Required to cancel an event, and forbidden to publish one.
        if ($booking->trashed() && trim((string) $booking->contact_email) !== '') {
            $event->attendee(trim((string) $booking->contact_email));
        }

        $calendarName = $program->name ?? (string) config('app.name');

        $calendar = Calendar::create($calendarName)->event($event);
        $calendar->appendProperty(TextProperty::create('METHOD', $this->method($booking)));

        return $calendar->get()."\r\n";
    }

    private function method(Booking $booking): string
    {
        return $booking->trashed() ? 'CANCEL' : 'PUBLISH';
    }

    /**
     * The time at which the file is made: an email tried again reads the booking anew, so the latest file always
     * has the latest state.
     */
    private function sequence(): int
    {
        return (int) now()->timestamp - self::SEQUENCE_EPOCH;
    }

    private function resolveDurationMinutes(?int $waterRouteDurationMinutes): int
    {
        if ($waterRouteDurationMinutes !== null && $waterRouteDurationMinutes > 0) {
            return $waterRouteDurationMinutes;
        }

        return self::DEFAULT_DURATION_MINUTES;
    }

    private function formatTitle(?Program $program, ?string $productName): string
    {
        $programName = $program?->name;

        if ($programName !== null && $programName !== '' && $productName !== null && $productName !== '') {
            return $programName.' — '.$productName;
        }

        if ($programName !== null && $programName !== '') {
            return $programName;
        }

        if ($productName !== null && $productName !== '') {
            return $productName;
        }

        return (string) config('app.name');
    }

    private function formatDescription(Booking $booking): string
    {
        $lines = [
            __('Référence de réservation : :id', ['id' => $booking->getKey()]),
            __('Contact : :name', ['name' => (string) GuestName::forDisplay($booking->contact_name)]),
            __('Billets : :summary', ['summary' => BookingMailFormatter::formatTicketSummary($booking)]),
        ];

        return implode("\n", $lines);
    }

    private function uniqueIdentifier(Booking $booking): string
    {
        $host = parse_url((string) config('app.url'), PHP_URL_HOST) ?: 'localhost';

        return 'booking-'.$booking->getKey().'@'.$host;
    }
}
