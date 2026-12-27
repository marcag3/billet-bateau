<?php

namespace App\Support;

use App\Models\Booking;
use App\Models\Program;
use App\Support\Bookings\GuestBookingRights;
use App\Support\Trips\PublicTripOptions;
use Illuminate\Notifications\Messages\MailMessage;

/**
 * The buttons of the emails about an active booking. Each one is there only while it leads somewhere: a guest whose
 * booking is on hold may have no account to open « Mes réservations », and guests can no longer change anything once
 * they boarded.
 */
final class BookingMailActions
{
    /**
     * Where a guest whose booking is cancelled can book again. The home page lists the other programs: better
     * than a program with nothing left to book.
     */
    public static function otherTripsUrl(?Program $program): string
    {
        $hasTrips = $program?->isPublished() === true && $program->trips()->publiclyBookable()->exists();

        return url($hasTrips ? '/programs/'.$program->slug : '/');
    }

    public static function addTo(MailMessage $message, Booking $booking, bool $asksAttendance = false): MailMessage
    {
        $canChange = GuestBookingRights::blockReason($booking) === null;
        $isInMyBookings = $booking->isConfirmed();
        $canMove = $canChange && $isInMyBookings && $booking->program !== null && PublicTripOptions::isOpen($booking->program);
        $token = $canChange ? (string) $booking->plainCancelToken() : '';
        $asksAttendance = $asksAttendance && $token !== '';

        $actions = [];

        if ($asksAttendance) {
            $actions[] = ['label' => __('Je viens'), 'url' => url('/bookings/confirm/'.$token), 'color' => 'success'];
        }

        if ($isInMyBookings) {
            $actions[] = [
                'label' => $canMove ? __('Changer ou voir ma réservation') : __('Voir ma réservation'),
                'url' => url('/customer/bookings'),
                'color' => 'primary',
            ];
        }

        if ($token !== '') {
            $actions[] = [
                'label' => $asksAttendance ? __("J'annule") : __('Annuler la réservation'),
                'url' => url('/bookings/cancel/'.$token),
                'color' => 'error',
            ];
        }

        return $message->markdown('mail.booking', [
            'actionsIntro' => match (true) {
                $asksAttendance => __('Dites-nous si vous venez toujours :'),
                $canMove => __('Un empêchement ? Changez de départ, retirez des places ou annulez :'),
                $token !== '' => __('Pour annuler votre réservation, utilisez le bouton ci-dessous.'),
                default => null,
            },
            'actions' => $actions,
        ]);
    }
}
