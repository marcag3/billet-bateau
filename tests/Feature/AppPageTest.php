<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class AppPageTest extends TestCase
{
    use RefreshDatabase;

    #[DataProvider('addresses')]
    public function test_the_page_of_the_staff_app_says_what_it_is(string $address): void
    {
        $user = User::factory()->create();

        $this->actingAs($user)->get($address)->assertOk()->assertViewIs('app')->assertHeader('X-App-Page', 'staff');
    }

    /**
     * @return array<string, array{string}>
     */
    public static function addresses(): array
    {
        $token = str_repeat('a', 64);

        return [
            'start' => ['/app/'],
            'page' => ['/app/programs'],
            'sign-in' => ['/app/login'],
            'setup' => ['/app/setup'],
            'forgotten password' => ['/app/forgot-password'],
            'new password' => ['/app/reset-password'],
            'invitation' => ["/app/invite/{$token}"],
            'confirmation of an email' => ["/app/confirm-email/{$token}"],
        ];
    }

    #[DataProvider('publicAddresses')]
    public function test_a_public_page_says_so_and_does_not_pass_for_it(string $address): void
    {
        $this->get($address)->assertOk()->assertViewIs('public')->assertHeader('X-App-Page', 'public');
    }

    /**
     * @return array<string, array{string}>
     */
    public static function publicAddresses(): array
    {
        return ['start' => ['/'], 'program' => ['/programs/unknown'], 'other' => ['/unknown']];
    }

    public function test_the_service_worker_learns_where_the_photos_are(): void
    {
        User::factory()->create();
        config([
            'media.public_base_url' => 'https://cdn.example/app',
            'media.trusted_origins' => 'https://alt-cdn.example',
        ]);

        $this->get('/app/login')->assertHeader('X-App-Image-Origins', 'https://cdn.example https://alt-cdn.example');
    }

    /**
     * Without the header, the app would not install.
     */
    public function test_the_page_still_says_what_it_is_without_photos(): void
    {
        User::factory()->create();
        config(['media.public_base_url' => '', 'media.trusted_origins' => null]);

        $this->get('/app/login')->assertHeader('X-App-Page', 'staff');
    }
}
