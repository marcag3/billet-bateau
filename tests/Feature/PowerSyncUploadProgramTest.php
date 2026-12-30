<?php

namespace Tests\Feature;

use App\Enums\ProgramRole;
use App\Models\Booking;
use App\Models\Program;
use App\Models\User;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

class PowerSyncUploadProgramTest extends TestCase
{
    use RefreshDatabase;

    public function test_put_creates_program_for_current_user(): void
    {
        $user = User::factory()->create();
        $id = (string) Str::ulid();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'programs',
                    'id' => $id,
                    'data' => [
                        'name' => 'Dockside',
                        'description' => 'Weekend runs',
                        'theme_color' => '#ff00aa',
                    ],
                ],
            ],
        ])->assertOk();

        $start = CarbonImmutable::today('America/Toronto')->toDateString();
        $end = CarbonImmutable::today('America/Toronto')->addYear()->toDateString();

        $this->assertDatabaseHas('programs', [
            'id' => $id,
            'name' => 'Dockside',
            'theme_color' => '#FF00AA',
            'is_active' => 0,
            'slug' => 'dockside',
            'start_date' => $start,
            'end_date' => $end,
        ]);

        $this->assertDatabaseHas('program_user', [
            'program_id' => $id,
            'user_id' => $user->getAuthIdentifier(),
            'role' => 'owner',
        ]);
    }

    #[TestWith([[], '2026-08-01T02:00:00Z', '2026-07-31', '2027-07-31'], 'default timezone')]
    #[TestWith([['timezone' => 'Asia/Tokyo'], '2026-07-31T16:00:00Z', '2026-08-01', '2027-08-01'], 'its own timezone')]
    public function test_put_without_dates_starts_the_program_today_in_its_timezone(array $data, string $now, string $start, string $end): void
    {
        $this->travelTo($now);
        $id = (string) Str::ulid();

        $this->actingAs(User::factory()->create())->postJson('/api/powersync/upload', [
            'crud' => [['op' => 'PUT', 'type' => 'programs', 'id' => $id, 'data' => ['name' => 'Dockside', ...$data]]],
        ])->assertOk();

        $this->assertDatabaseHas('programs', ['id' => $id, 'start_date' => $start, 'end_date' => $end]);
    }

    public function test_put_derives_slug_from_accented_name_when_slug_missing(): void
    {
        $user = User::factory()->create();
        $id = (string) Str::ulid();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'programs',
                    'id' => $id,
                    'data' => [
                        'name' => 'Été Riviera',
                        'theme_color' => '#000000',
                    ],
                ],
            ],
        ])->assertOk();

        $start = CarbonImmutable::today('America/Toronto')->toDateString();
        $end = CarbonImmutable::today('America/Toronto')->addYear()->toDateString();

        $this->assertDatabaseHas('programs', [
            'id' => $id,
            'slug' => 'ete-riviera',
            'start_date' => $start,
            'end_date' => $end,
        ]);
    }

    public function test_put_sets_inline_address_on_program_when_parent_owned(): void
    {
        $user = User::factory()->create();
        $programId = (string) Str::ulid();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'programs',
                    'id' => $programId,
                    'data' => [
                        'name' => 'With address',
                        'theme_color' => '#111111',
                        'line_1' => 'Pier 2',
                        'city' => 'Seaside',
                    ],
                ],
            ],
        ])->assertOk();

        $start = CarbonImmutable::today('America/Toronto')->toDateString();
        $end = CarbonImmutable::today('America/Toronto')->addYear()->toDateString();

        $this->assertDatabaseHas('programs', [
            'id' => $programId,
            'line_1' => 'Pier 2',
            'city' => 'Seaside',
            'slug' => 'with-address',
            'start_date' => $start,
            'end_date' => $end,
        ]);

        $this->assertDatabaseHas('program_user', [
            'program_id' => $programId,
            'user_id' => $user->getAuthIdentifier(),
            'role' => 'owner',
        ]);
    }

    public function test_patch_checks_one_date_against_the_saved_other_one(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create(['start_date' => '2026-05-01', 'end_date' => '2026-09-01']);

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => array_map(static fn (string $endDate): array => [
                'op' => 'PATCH',
                'type' => 'programs',
                'id' => $program->getKey(),
                'data' => ['end_date' => $endDate],
            ], ['2026-10-01', '2026-04-01']),
        ])->assertOk()
            ->assertJsonPath('results.0.status', 'applied')
            ->assertJsonPath('results.1.status', 'rejected');

        $this->assertDatabaseHas('programs', [
            'id' => $program->getKey(),
            'start_date' => '2026-05-01',
            'end_date' => '2026-10-01',
        ]);
    }

    public function test_delete_removes_owned_program(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create([
            'line_1' => 'Old dock',
        ]);

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'DELETE',
                    'type' => 'programs',
                    'id' => $program->getKey(),
                ],
            ],
        ])->assertOk();

        $this->assertDatabaseMissing('programs', ['id' => $program->getKey()]);
    }

    public function test_put_forbids_non_member_from_overwriting_another_users_program(): void
    {
        $owner = User::factory()->create();
        $intruder = User::factory()->create();
        $program = Program::factory()->withOwner($owner)->create(['name' => 'Owners']);

        $this->actingAs($intruder)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'programs',
                    'id' => $program->getKey(),
                    'data' => [
                        'name' => 'Hijacked',
                        'theme_color' => '#ABCDEF',
                    ],
                ],
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'rejected');

        $program->refresh();
        $this->assertSame('Owners', $program->name);
    }

    public function test_delete_forbids_non_member_from_removing_another_users_program(): void
    {
        $owner = User::factory()->create();
        $intruder = User::factory()->create();
        $program = Program::factory()->withOwner($owner)->create();

        $this->actingAs($intruder)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'DELETE',
                    'type' => 'programs',
                    'id' => $program->getKey(),
                ],
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseHas('programs', ['id' => $program->getKey()]);
    }

    #[TestWith(['fr-CA', 'Seul le propriétaire du programme peut le supprimer.'])]
    #[TestWith(['en-CA', 'Only the owner of the program can delete it.'])]
    public function test_delete_by_an_administrator_is_refused_and_erases_nothing(string $locale, string $reason): void
    {
        $administrator = User::factory()->create();
        $program = Program::factory()->withOwner(User::factory()->create())->create();
        $program->users()->attach($administrator, ['role' => ProgramRole::Admin]);
        $booking = Booking::factory()->create(['program_id' => $program->getKey()]);

        $this->actingAs($administrator)->withHeader('Accept-Language', $locale)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'DELETE',
                    'type' => 'programs',
                    'id' => $program->getKey(),
                ],
            ],
        ])->assertOk()
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonPath('results.0.errors', ['program' => [$reason]]);

        $this->assertModelExists($program);
        $this->assertModelExists($booking);
    }

    public function test_delete_sent_again_by_the_owner_is_accepted(): void
    {
        $owner = User::factory()->create();
        $program = Program::factory()->withOwner($owner)->create();
        $booking = Booking::factory()->create(['program_id' => $program->getKey()]);
        $payload = ['crud' => [['op' => 'DELETE', 'type' => 'programs', 'id' => $program->getKey()]]];

        $this->actingAs($owner)->postJson('/api/powersync/upload', $payload)->assertJsonPath('results.0.status', 'applied');
        $this->assertModelMissing($program);
        $this->assertModelMissing($booking);

        $this->postJson('/api/powersync/upload', $payload)->assertJsonPath('results.0.status', 'applied');
    }

    public function test_put_program_uses_suffix_when_slug_conflicts_globally(): void
    {
        $u1 = User::factory()->create();
        $u2 = User::factory()->create();
        $id1 = (string) Str::ulid();
        $id2 = (string) Str::ulid();

        $this->actingAs($u1)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'programs',
                    'id' => $id1,
                    'data' => [
                        'name' => 'First',
                        'theme_color' => '#000000',
                        'slug' => 'shared-slug',
                    ],
                ],
            ],
        ])->assertOk();

        $this->actingAs($u2)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'programs',
                    'id' => $id2,
                    'data' => [
                        'name' => 'Second',
                        'theme_color' => '#000000',
                        'slug' => 'shared-slug',
                    ],
                ],
            ],
        ])->assertOk();

        $start = CarbonImmutable::today('America/Toronto')->toDateString();
        $end = CarbonImmutable::today('America/Toronto')->addYear()->toDateString();

        $this->assertDatabaseHas('programs', [
            'id' => $id1,
            'slug' => 'shared-slug',
            'start_date' => $start,
            'end_date' => $end,
        ]);
        $this->assertDatabaseHas('programs', [
            'id' => $id2,
            'slug' => 'shared-slug-2',
            'start_date' => $start,
            'end_date' => $end,
        ]);
    }

    public function test_a_slug_as_long_as_its_column_makes_room_for_the_suffix_when_it_is_taken(): void
    {
        $user = User::factory()->create();
        // The cut before « -2 » falls right after the dash.
        $slug = str_repeat('a', 252).'-bb';
        $taken = Program::factory()->withOwner($user)->create(['slug' => $slug]);
        $program = Program::factory()->withOwner($user)->create();
        $createdId = (string) Str::ulid();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                ['op' => 'PATCH', 'type' => 'programs', 'id' => $program->id, 'data' => ['slug' => $slug]],
                ['op' => 'PUT', 'type' => 'programs', 'id' => $createdId, 'data' => ['name' => $slug]],
            ],
        ])->assertOk()->assertJsonPath('results.*.status', ['applied', 'applied']);

        $this->assertSame($slug, $taken->refresh()->slug);
        $this->assertSame(str_repeat('a', 252).'-2', $program->refresh()->slug);
        $this->assertSame(str_repeat('a', 252).'-3', Program::query()->findOrFail($createdId)->slug);
    }

    public function test_a_slug_cut_to_its_column_does_not_end_with_a_dash(): void
    {
        $user = User::factory()->create();
        $id = (string) Str::ulid();

        // Each « ß » gives two letters, so that this name gives a longer slug than itself.
        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                ['op' => 'PUT', 'type' => 'programs', 'id' => $id, 'data' => ['name' => str_repeat('ß', 127).' quai']],
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'applied');

        $this->assertSame(str_repeat('s', 254), Program::query()->findOrFail($id)->slug);
    }

    public function test_put_program_rejects_invalid_theme_color_returns_unprocessable(): void
    {
        $user = User::factory()->create();
        $programId = (string) Str::ulid();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PUT',
                    'type' => 'programs',
                    'id' => $programId,
                    'data' => [
                        'name' => 'Bad color',
                        'theme_color' => 'red',
                    ],
                ],
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseMissing('programs', ['id' => $programId]);
    }

    public function test_patch_program_rejects_invalid_theme_color_returns_unprocessable(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PATCH',
                    'type' => 'programs',
                    'id' => $program->getKey(),
                    'data' => [
                        'theme_color' => '#GGGGGG',
                    ],
                ],
            ],
        ])->assertOk()->assertJsonPath('results.0.status', 'rejected');
    }

    public function test_patch_program_accepts_booking_questions_json_string(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create([
            'booking_questions' => [],
        ]);

        $this->actingAs($user)->postJson('/api/powersync/upload', [
            'crud' => [
                [
                    'op' => 'PATCH',
                    'type' => 'programs',
                    'id' => $program->getKey(),
                    'data' => [
                        'booking_questions' => json_encode(['First 3 characters of postal code'], JSON_THROW_ON_ERROR),
                    ],
                ],
            ],
        ])->assertOk();

        $program->refresh();
        $this->assertSame(['First 3 characters of postal code'], $program->booking_questions);
    }

    #[TestWith(['PUT'])]
    #[TestWith(['PATCH'])]
    public function test_too_many_booking_questions_are_refused_with_the_other_changes_of_the_entry(string $op): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create(['name' => 'Avant', 'booking_questions' => ['Repas ?']]);

        $this->uploadProgram($user, $op, $program->id, ['name' => 'Après', 'booking_questions' => $this->questions(21)])
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonPath('results.0.errors', ['data.booking_questions' => [
                'Un programme peut avoir au plus 20 questions de réservation, et celui-ci en aurait 21.',
            ]]);

        $program->refresh();
        $this->assertSame('Avant', $program->name);
        $this->assertSame(['Repas ?'], $program->booking_questions);
    }

    public function test_a_creation_with_too_many_booking_questions_is_refused_in_the_language_of_the_staff(): void
    {
        $id = (string) Str::ulid();

        $this->uploadProgram(User::factory()->create(), 'PUT', $id, ['name' => 'Quai', 'booking_questions' => $this->questions(21)], 'en-CA')
            ->assertJsonPath('results.0.errors', ['data.booking_questions' => [
                'A program can have at most 20 booking questions, and this one would have 21.',
            ]]);

        $this->assertDatabaseMissing('programs', ['id' => $id]);
    }

    #[TestWith(['en', 'The booking questions cannot be read. Enter them again in the program.'])]
    #[TestWith(['fr', 'Les questions de réservation sont illisibles. Entrez-les de nouveau dans le programme.'])]
    public function test_the_refusal_of_unreadable_booking_questions_says_what_to_do(string $locale, string $reason): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create(['booking_questions' => ['Repas ?']]);

        $this->uploadProgram($user, 'PATCH', $program->id, ['booking_questions' => '{bad'], $locale)
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonPath('results.0.errors', ['data.booking_questions' => [$reason]]);

        $this->assertSame(['Repas ?'], $program->refresh()->booking_questions);
    }

    public function test_a_booking_question_that_is_too_long_is_refused_and_named(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create(['booking_questions' => []]);
        $question = 'Avez-vous des allergies ?'.str_repeat('é', 231);

        $this->uploadProgram($user, 'PATCH', $program->id, ['booking_questions' => json_encode(['Repas ?', $question])])
            ->assertJsonPath('results.0.status', 'rejected')
            ->assertJsonPath('results.0.errors', ['data.booking_questions' => [
                'La question « Avez-vous des allergies ?ééééééééééééééé… » est trop longue : 256 caractères, et le maximum est de 255.',
            ]]);

        $this->assertSame([], $program->refresh()->booking_questions);
    }

    public function test_the_limits_of_booking_questions_leave_out_empty_rows_repeats_and_outer_spaces(): void
    {
        $user = User::factory()->create();
        $program = Program::factory()->withOwner($user)->create();
        $questions = [...$this->questions(19), str_repeat('🚤', 255)];

        $this->uploadProgram($user, 'PATCH', $program->id, [
            'booking_questions' => json_encode([...$questions, '  ', $questions[0], " {$questions[19]} "]),
        ])->assertJsonPath('results.0.status', 'applied');

        $this->assertSame($questions, $program->refresh()->booking_questions);
    }

    #[TestWith(['PATCH', false])]
    #[TestWith(['PUT', false])]
    #[TestWith(['PATCH', true])]
    #[TestWith(['PUT', true])]
    public function test_a_program_already_over_the_limits_still_saves_its_other_fields(string $op, bool $sendsQuestions): void
    {
        $user = User::factory()->create();
        $questions = [...$this->questions(24), str_repeat('a', 300)];
        $program = Program::factory()->withOwner($user)->create(['name' => 'Avant', 'booking_questions' => $questions]);

        $this->uploadProgram($user, $op, $program->id, [
            'name' => 'Après',
            ...($sendsQuestions ? ['booking_questions' => json_encode($questions)] : []),
        ])->assertJsonPath('results.0.status', 'applied');

        $program->refresh();
        $this->assertSame('Après', $program->name);
        $this->assertSame($questions, $program->booking_questions);
    }

    /**
     * The device made all of it offline, and may send the rest days later.
     */
    #[TestWith(['fr-CA', "Ce programme n'est pas enregistré sur le serveur. Ce changement n'a donc pas pu l'être non plus."])]
    #[TestWith(['en-CA', 'This program is not saved on the server, so this change could not be saved either.'])]
    public function test_the_content_of_a_program_refused_at_its_creation_is_not_said_to_be_of_a_deleted_one(string $locale, string $reason): void
    {
        $user = User::factory()->create();
        $id = (string) Str::ulid();
        $creation = ['op' => 'PUT', 'type' => 'programs', 'id' => $id, 'data' => ['name' => 'Dockside', 'timezone' => 'Mars/Olympus']];
        $content = [
            ['op' => 'PUT', 'type' => 'boats', 'id' => (string) Str::ulid(), 'data' => ['program_id' => $id, 'name' => 'Rabaska', 'capacity' => 10]],
            ['op' => 'PATCH', 'type' => 'programs', 'id' => $id, 'data' => ['name' => 'Quayside']],
        ];
        $refusals = array_fill(0, 2, ['program' => [$reason]]);

        $answer = $this->upload($user, [$creation, ...$content], $locale)->assertJsonPath('results.*.status', ['rejected', 'rejected', 'rejected']);
        $this->assertSame(['timezone'], array_keys($answer->json('results.0.errors')));
        $this->assertSame($refusals, array_slice($answer->json('results.*.errors'), 1));

        $this->upload($user, $content, $locale)->assertJsonPath('results.*.errors', $refusals);

        // Accepted, as there is nothing to delete: the program is still not one that was deleted.
        $this->upload($user, [['op' => 'DELETE', 'type' => 'programs', 'id' => $id]], $locale)->assertJsonPath('results.0.status', 'applied');
        $this->upload($user, $content, $locale)->assertJsonPath('results.*.errors', $refusals);
    }

    public function test_an_action_refused_for_the_program_that_it_creates_says_why(): void
    {
        $id = (string) Str::ulid();

        $answer = $this->upload(User::factory()->create(), [
            ['tx_id' => 1, 'op' => 'PUT', 'type' => 'programs', 'id' => $id, 'data' => ['name' => 'Dockside', 'timezone' => 'Mars/Olympus']],
            ['tx_id' => 1, 'op' => 'PUT', 'type' => 'boats', 'id' => (string) Str::ulid(), 'data' => ['program_id' => $id, 'name' => 'Rabaska', 'capacity' => 10]],
        ]);

        $this->assertSame([['timezone'], ['timezone']], array_map(array_keys(...), $answer->json('results.*.errors')));
    }

    /**
     * @return list<string>
     */
    private function questions(int $count): array
    {
        return array_map(static fn (int $number): string => "Question {$number} ?", range(1, $count));
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function uploadProgram(User $user, string $op, string $id, array $data, string $locale = 'fr-CA'): TestResponse
    {
        return $this->upload($user, [['op' => $op, 'type' => 'programs', 'id' => $id, 'data' => $data]], $locale);
    }

    /**
     * @param  list<array<string, mixed>>  $crud
     */
    private function upload(User $user, array $crud, string $locale = 'fr-CA'): TestResponse
    {
        return $this->actingAs($user)
            ->withHeader('Accept-Language', $locale)
            ->postJson('/api/powersync/upload', ['crud' => $crud])
            ->assertOk();
    }
}
