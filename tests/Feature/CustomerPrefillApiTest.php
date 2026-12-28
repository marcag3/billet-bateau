<?php

namespace Tests\Feature;

use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Customer;
use App\Models\Program;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

class CustomerPrefillApiTest extends TestCase
{
    use RefreshDatabase;

    private const string EMAIL = 'alex@example.com';

    private const array NOTHING = ['email' => self::EMAIL, 'phone' => null, 'country' => null, 'answers' => []];

    public function test_gives_the_phone_the_country_and_the_answers_of_the_last_booking(): void
    {
        $program = $this->program(['Allergies?', 'Swimmer?']);
        $this->booking($program, 2, '514 555-0100', [['CA', ['Allergies?' => 'Nuts', 'Swimmer?' => 'No']]]);
        $this->booking($program, 1, '+33 6 12 34 56 78', [['FR', ['Allergies?' => 'None', 'Swimmer?' => 'Yes']]]);
        $this->signIn();

        $this->getJson($this->url($program))
            ->assertOk()
            ->assertExactJson(['data' => [
                'email' => self::EMAIL,
                'phone' => '+33 6 12 34 56 78',
                'country' => 'FR',
                'answers' => ['Allergies?' => 'None', 'Swimmer?' => 'Yes'],
            ]])
            ->assertHeader('Cache-Control', 'no-store, private');
    }

    public function test_takes_what_the_last_booking_lacks_from_an_earlier_one(): void
    {
        $program = $this->program(['Allergies?', 'Swimmer?', 'New?']);
        $this->booking($program, 3, '514 555-0100', [['FR', ['Allergies?' => 'Nuts', 'Swimmer?' => 'Yes']]]);
        // Staff may save a number and an answer that the online form refuses.
        $this->booking($program, 2, '555-0100', [['CA', ['Allergies?' => str_repeat('a', 256), 'Reworded?' => 'Yes']]]);
        $this->booking($program, 1, null, [['', ['Swimmer?' => ' ', 'Allergies?' => null]]]);
        $this->signIn();

        $this->getJson($this->url($program))->assertExactJson(['data' => [
            'email' => self::EMAIL,
            'phone' => '514 555-0100',
            'country' => 'CA',
            'answers' => ['Allergies?' => 'Nuts', 'Swimmer?' => 'Yes'],
        ]]);
    }

    public function test_reads_what_was_saved_with_invisible_marks(): void
    {
        $program = $this->program(["Allergies\u{200E}?"]);
        $this->booking($program, 1, "\u{202A}514 555-0100\u{202C}", [['CA', ["Allergies?\u{202C}" => 'Nuts']]]);
        $this->signIn();

        $this->getJson($this->url($program))
            ->assertJsonPath('data.phone', '514 555-0100')
            ->assertJsonPath('data.answers', ['Allergies?' => 'Nuts']);
    }

    public function test_keeps_the_answers_of_another_program_to_itself(): void
    {
        $program = $this->program(['Allergies?']);
        $this->booking($this->program(['Allergies?']), 1, '514 555-0100', [['FR', ['Allergies?' => 'Nuts']]]);
        $this->signIn();

        $this->getJson($this->url($program))->assertExactJson(['data' => [
            'email' => self::EMAIL, 'phone' => '514 555-0100', 'country' => 'FR', 'answers' => [],
        ]]);
    }

    public function test_reads_a_cancelled_booking_and_its_first_ticket(): void
    {
        $program = $this->program(['Allergies?']);
        $this->booking($program, 1, '514 555-0100', [
            ['BE', ['Allergies?' => 'First']],
            ['FR', ['Allergies?' => 'Second']],
        ])->delete();
        $this->signIn();

        $this->getJson($this->url($program))
            ->assertJsonPath('data.country', 'BE')
            ->assertJsonPath('data.answers', ['Allergies?' => 'First']);
    }

    public function test_gives_nothing_from_a_booking_of_someone_else(): void
    {
        $program = $this->program(['Allergies?']);
        $customer = $this->signIn();
        $this->booking($program, 1, '514 555-0100', [['FR', ['Allergies?' => 'Nuts']]])
            ->update(['contact_email' => 'sam@example.com', 'customer_id' => $customer->getKey()]);

        $this->getJson($this->url($program))->assertExactJson(['data' => self::NOTHING]);
    }

    #[TestWith(['+10 minutes'])]
    #[TestWith(['-10 minutes'])]
    public function test_gives_nothing_from_a_booking_that_its_guest_did_not_confirm(string $expiry): void
    {
        $program = $this->program(['Allergies?']);
        $this->booking($program, 1, '514 555-0100', [['FR', ['Allergies?' => 'Nuts']]])
            ->update(['confirmation_expires_at' => now()->modify($expiry)]);
        $this->signIn();

        $this->getJson($this->url($program))->assertExactJson(['data' => self::NOTHING]);
    }

    public function test_refuses_a_guest_and_staff_with_the_same_address_with_401(): void
    {
        $program = $this->program();
        $this->booking($program, 1, '514 555-0100', [['FR', []]]);

        $this->getJson($this->url($program))->assertUnauthorized();

        Auth::guard('web')->login(User::factory()->create(['email' => self::EMAIL]));
        $this->getJson($this->url($program))->assertUnauthorized();
    }

    private function url(Program $program): string
    {
        return "/api/customer/programs/{$program->slug}/prefill";
    }

    private function signIn(): Customer
    {
        $customer = Customer::factory()->create(['email' => self::EMAIL]);
        // Not actingAs(): it would also make `customer` the default guard, which the application never does.
        Auth::guard('customer')->login($customer);

        return $customer;
    }

    /**
     * @param  list<string>  $questions
     */
    private function program(array $questions = []): Program
    {
        return Program::factory()->withOwner(User::factory()->create())->create(['booking_questions' => $questions]);
    }

    /**
     * A confirmed booking.
     *
     * @param  list<array{string, array<string, string|null>}>  $tickets  The country and the answers of each.
     */
    private function booking(Program $program, int $daysAgo, ?string $phone, array $tickets): Booking
    {
        $booking = Booking::factory()->forProgram($program)->create([
            'contact_email' => 'Alex@Example.com',
            'contact_phone' => $phone,
            'created_at' => now()->subDays($daysAgo),
        ]);
        foreach ($tickets as [$country, $answers]) {
            BookingTicket::factory()->for($booking)->create(['country' => $country, 'custom_fields' => $answers]);
        }

        return $booking;
    }
}
