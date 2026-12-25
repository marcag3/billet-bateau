<?php

namespace App\Support;

use App\Actions\CancelPublicBookingAction;
use App\Models\Booking;
use App\Models\Customer;
use App\Support\Trips\PublicTripOptions;
use Illuminate\Notifications\Messages\MailMessage;

/**
 * The buttons of the emails about an active booking. Each one is there only while it leads somewhere: guests
 * sign in to « Mes réservations » with an account, and can no longer change anything once they boarded.
 */
final class BookingMailActions
{
    public static function addTo(MailMessage $message, Booking $booking, bool $asksAttendance = false): MailMessage
    {
        $canChange = app(CancelPublicBookingAction::class)->cancellationBlockReason($booking) === null;
        $hasAccount = Customer::query()->where('email', Customer::normalizeEmail($booking->contact_email))->exists();
        $canMove = $canChange && $hasAccount && $booking->program !== null && PublicTripOptions::isOpen($booking->program);
        $token = $canChange ? (string) $booking->plainCancelToken() : '';
        $asksAttendance = $asksAttendance && $token !== '';

        $actions = [];

        if ($asksAttendance) {
            $actions[] = ['label' => __('Je viens'), 'url' => url('/bookings/confirm/'.$token), 'color' => 'success'];
        }

        if ($hasAccount) {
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
