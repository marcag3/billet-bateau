<?php

/**
 * Prints new links of guests as JSON, by kind, for `open_public_link()` of app_browser.py: each one works only once.
 * They belong to bookings of a trip of their own, tomorrow in the main demo program. Run by browser.sh.
 */

use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\CustomerLink;
use App\Models\Product;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use Database\Seeders\LocalDemoSeeder;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Str;

require __DIR__.'/../../vendor/autoload.php';
(require __DIR__.'/../../bootstrap/app.php')->make(Kernel::class)->bootstrap();

if (! app()->environment('local')) {
    throw new RuntimeException('public-links.php only runs in the local environment.');
}

const LINKS_OF_EACH_KIND = 8;

$program = Program::query()->where('slug', LocalDemoSeeder::PROGRAM_SLUG)->sole();
$trip = Trip::factory()
    ->forProduct(Product::query()->whereBelongsTo($program)->oldest('id')->firstOrFail())
    ->create(['scheduled_departure_at' => now()->addHours(26)]);
$ticketType = TicketType::query()->whereBelongsTo($program)->oldest('id')->firstOrFail();

$createBooking = static function (?string $token = null, bool $isOnHold = false) use ($trip, $ticketType): Booking {
    $name = 'Lien '.Str::random(8);
    $booking = Booking::factory()->forTrip($trip)->create([
        'contact_name' => $name,
        'contact_email' => Str::slug($name).'@example.com',
        'confirmation_expires_at' => $isOnHold ? now()->addHours(3) : null,
    ]);
    if ($token !== null) {
        $booking->forceFill(['cancel_token' => $token, 'cancel_token_hash' => Booking::hashCancelToken($token)])->save();
    }
    BookingTicket::factory()->create([
        'booking_id' => $booking->getKey(),
        'ticket_type_id' => $ticketType->getKey(),
        'name' => $name,
    ]);

    return $booking;
};
$path = static fn (string $url): string => Str::after($url, url('/'));

$links = [];
for ($count = 0; $count < LINKS_OF_EACH_KIND; $count++) {
    $onHold = $createBooking(isOnHold: true);
    $links['hold'][] = $path(CustomerLink::issueUrl($onHold->contact_email, now()->addHours(3), $onHold));
    $links['login'][] = $path(CustomerLink::issueUrl($createBooking()->contact_email, now()->addHours(3)));
    foreach (['attend' => 'confirm', 'cancel' => 'cancel'] as $kind => $page) {
        $createBooking($token = Str::random(64));
        $links[$kind][] = "/bookings/{$page}/{$token}";
    }
}

echo json_encode($links, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES);
