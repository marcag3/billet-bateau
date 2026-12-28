<?php

namespace Tests\Feature;

use App\Models\Booking;
use App\Models\BookingTicket;
use App\Models\Program;
use App\Models\TicketType;
use App\Models\Trip;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

class CleanInputTest extends TestCase
{
    use RefreshDatabase;

    #[DataProvider('casesSharedWithTheClient')]
    public function test_a_request_gives_its_texts_without_what_nobody_sees(string $pasted, string $text, string $phone): void
    {
        Route::post('/clean-input', static fn (): array => request()->all());

        $this->postJson('/clean-input', ['crud' => [['name' => $pasted, 'contact_phone' => $pasted]], 'password' => $pasted])
            ->assertExactJson([
                'crud' => [['name' => $text ?: null, 'contact_phone' => $phone ?: null]],
                'password' => $pasted,
            ]);
    }

    /**
     * @return iterable<string, array{string, string, string}>
     */
    public static function casesSharedWithTheClient(): iterable
    {
        $fixture = json_decode((string) file_get_contents(__DIR__.'/../Fixtures/clean-text-cases.json'), true, flags: JSON_THROW_ON_ERROR);
        foreach ($fixture['cases'] as $case) {
            yield $case['name'] => [$case['pasted'], $case['text'], $case['phone']];
        }
    }

    #[TestWith(['PUT'])]
    #[TestWith(['PATCH'])]
    public function test_a_queued_booking_is_saved_without_the_marks_of_its_contact(string $op): void
    {
        $program = Program::factory()->withOwner(User::factory()->create())->create();
        $trip = Trip::factory()->forProgram($program)->create();
        $id = $op === 'PUT'
            ? (string) Str::ulid()
            : Booking::factory()->forProgram($program)->forTrip($trip)->create()->getKey();

        $this->upload($program, $op, 'bookings', $id, [
            'program_id' => $program->getKey(),
            'trip_id' => $trip->getKey(),
            'contact_name' => "\u{202A}Zoé\u{202C} Roy",
            'contact_email' => "\u{200E}zoe@exam\u{200B}ple.com\u{202C}",
            'contact_phone' => "\u{202A}514\u{202C} 555\u{2011}1234",
        ])->assertJsonPath('results.0.status', 'applied');

        $this->assertDatabaseHas('bookings', [
            'id' => $id,
            'contact_name' => 'Zoé Roy',
            'contact_email' => 'zoe@example.com',
            'contact_phone' => '514 555-1234',
        ]);
    }

    #[TestWith([['Repas ?' => 'Oui']])]
    #[TestWith([["Repas\u{200E} ?" => 'Oui']])]
    #[TestWith(["{\"Repas\u{200E} ?\":\"\u{202A}Oui\u{202C}\"}"])]
    public function test_an_answer_reaches_its_question_whichever_holds_a_mark(array|string $customFields): void
    {
        $program = Program::factory()->withOwner(User::factory()->create())->create(['booking_questions' => ["Repas\u{200E} ?"]]);
        $booking = Booking::factory()->forProgram($program)->forTrip(Trip::factory()->forProgram($program)->create())->create();
        $id = (string) Str::ulid();

        $this->upload($program, 'PUT', 'booking_tickets', $id, [
            'booking_id' => $booking->getKey(),
            'ticket_type_id' => TicketType::factory()->forProgram($program)->create()->getKey(),
            'name' => 'Zoé',
            'country' => 'CA',
            'custom_fields' => $customFields,
        ])->assertJsonPath('results.0.status', 'applied');

        $this->assertSame(['Repas ?' => 'Oui'], BookingTicket::query()->findOrFail($id)->custom_fields);
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function upload(Program $program, string $op, string $type, string $id, array $data): TestResponse
    {
        return $this->actingAs($program->users()->firstOrFail())
            ->postJson('/api/powersync/upload', ['crud' => [['op' => $op, 'type' => $type, 'id' => $id, 'data' => $data]]])
            ->assertOk();
    }
}
