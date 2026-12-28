<?php

namespace App\PowerSync;

use App\Support\Bookings\BookingSnapshot;
use Carbon\CarbonImmutable;

/**
 * What a change leaves to do once its whole upload is applied: tell the guests of the bookings that it changed, and warn
 * staff about those who cannot be told. The changes that follow may still undo it, or add to the same email.
 *
 * The journal keeps it with the change until it is done, so a server that stops in between forgets nobody: the device
 * sends the upload again.
 */
final readonly class UploadFollowUp
{
    /**
     * @param  array<string, BookingSnapshot|null>  $before  What the bookings were before the change, by id. Null for one
     *                                                       that did not exist.
     * @param  list<string>  $modifiedIds  Bookings whose guest gets an email about what changed.
     * @param  list<string>  $rescheduledIds  Bookings whose trip changed time.
     * @param  list<string>  $cancelledByStaffIds  Bookings cancelled alone.
     * @param  list<string>  $cancelledWithTripIds  Bookings cancelled with their trip, whose guest does not know.
     * @param  list<string>  $warnedCancelledWithTripIds  Bookings cancelled with their trip, which staff do not know.
     * @param  array<string, CarbonImmutable>  $announcedReschedules  The time that guests knew, by trip id.
     * @param  list<string>  $announcedCancellationIds
     */
    public function __construct(
        public array $before = [],
        public array $modifiedIds = [],
        public array $rescheduledIds = [],
        public array $cancelledByStaffIds = [],
        public array $cancelledWithTripIds = [],
        public array $warnedCancelledWithTripIds = [],
        public array $announcedReschedules = [],
        public array $announcedCancellationIds = [],
    ) {}

    /**
     * Null when nothing is left to do.
     */
    public static function pull(ModifiedBookings $bookings, UploadWarnings $warnings): ?self
    {
        $followUp = new self(
            ...$bookings->pull(),
            warnedCancelledWithTripIds: $warnings->pullCancelledWithTrip(),
            announcedReschedules: $warnings->pullAnnouncedReschedules(),
            announcedCancellationIds: $warnings->pullAnnouncedCancellations(),
        );

        return array_filter(get_object_vars($followUp)) === [] ? null : $followUp;
    }

    /**
     * @param  array<array-key, self>  $followUps  In the order of the changes: the first one knows what a booking was before.
     */
    public static function merge(array $followUps): self
    {
        $ids = static fn (string $property): array => array_values(array_unique(array_merge(...array_column($followUps, $property))));

        return new self(
            before: array_reduce($followUps, static fn (array $before, self $next): array => $before + $next->before, []),
            modifiedIds: $ids('modifiedIds'),
            rescheduledIds: $ids('rescheduledIds'),
            cancelledByStaffIds: $ids('cancelledByStaffIds'),
            cancelledWithTripIds: $ids('cancelledWithTripIds'),
        );
    }

    public function toJson(): string
    {
        return json_encode([
            ...get_object_vars($this),
            'announcedReschedules' => array_map(static fn (CarbonImmutable $time): string => $time->toIso8601String(), $this->announcedReschedules),
        ], JSON_THROW_ON_ERROR);
    }

    public static function fromJson(string $json): self
    {
        $values = json_decode($json, true, flags: JSON_THROW_ON_ERROR);

        return new self(...[
            ...$values,
            'before' => array_map(static fn (?array $before): ?BookingSnapshot => $before === null ? null : BookingSnapshot::fromArray($before), $values['before']),
            'announcedReschedules' => array_map(CarbonImmutable::parse(...), $values['announcedReschedules']),
        ]);
    }
}
