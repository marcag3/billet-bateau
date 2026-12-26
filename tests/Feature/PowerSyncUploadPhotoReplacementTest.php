<?php

namespace Tests\Feature;

use App\Models\BoatType;
use App\Models\Product;
use App\Models\Program;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use RuntimeException;
use Tests\TestCase;

/**
 * The photo of a program, a product or a boat type: a file in the storage, and its details in the row.
 */
class PowerSyncUploadPhotoReplacementTest extends TestCase
{
    use RefreshDatabase;

    private User $user;

    private Program $program;

    private string $oldKey;

    private string $newKey;

    protected function setUp(): void
    {
        parent::setUp();

        Storage::fake('s3');

        $this->user = User::factory()->create();
        $this->program = Program::factory()->withOwner($this->user)->create();
        $this->oldKey = $this->storedPhoto();
        $this->newKey = $this->storedPhoto();
    }

    #[DataProvider('writes')]
    public function test_a_new_photo_replaces_the_old_file(string $op, string $type): void
    {
        $row = $this->rowWithPhoto($type);

        $this->upload($op, $type, $row->getKey(), $this->photo($this->newKey))
            ->assertJsonPath('results.0.status', 'applied');

        $this->assertDatabaseHas($type, ['id' => $row->getKey(), ...$this->photo($this->newKey)]);
        Storage::disk('s3')->assertMissing($this->oldKey);
        Storage::disk('s3')->assertExists($this->newKey);
    }

    #[DataProvider('writes')]
    public function test_the_same_photo_sent_again_keeps_its_file(string $op, string $type): void
    {
        $row = $this->rowWithPhoto($type);

        $this->upload($op, $type, $row->getKey(), $this->photo($this->oldKey))
            ->assertJsonPath('results.0.status', 'applied');

        $this->assertDatabaseHas($type, ['id' => $row->getKey(), ...$this->photo($this->oldKey)]);
        Storage::disk('s3')->assertExists($this->oldKey);
    }

    #[DataProvider('writes')]
    public function test_removing_the_photo_clears_its_details_and_its_file(string $op, string $type): void
    {
        $row = $this->rowWithPhoto($type);

        $this->upload($op, $type, $row->getKey(), ['banner_object_key' => null])
            ->assertJsonPath('results.0.status', 'applied');

        $this->assertDatabaseHas($type, [
            'id' => $row->getKey(),
            'banner_object_key' => null,
            'banner_mime_type' => null,
            'banner_size_bytes' => null,
            'banner_etag' => null,
            'banner_uploaded_at' => null,
        ]);
        Storage::disk('s3')->assertMissing($this->oldKey);
    }

    #[DataProvider('writesAndDeletions')]
    public function test_a_change_that_is_rolled_back_keeps_the_file(string $op, string $type): void
    {
        $row = $this->rowWithPhoto($type);

        try {
            DB::transaction(function () use ($op, $type, $row): never {
                $this->upload($op, $type, $row->getKey(), $this->photo($this->newKey))
                    ->assertJsonPath('results.0.status', 'applied');

                throw new RuntimeException('The database went down.');
            });
        } catch (RuntimeException) {
        }

        $this->assertDatabaseHas($type, ['id' => $row->getKey(), 'banner_object_key' => $this->oldKey]);
        Storage::disk('s3')->assertExists($this->oldKey);
    }

    #[DataProvider('writesAndDeletions')]
    public function test_a_file_that_another_row_uses_is_kept(string $op, string $type): void
    {
        $row = $this->rowWithPhoto($type);
        Product::factory()->create($this->photo($this->oldKey));

        $this->upload($op, $type, $row->getKey(), ['banner_object_key' => null])
            ->assertJsonPath('results.0.status', 'applied');

        $this->assertDatabaseMissing($type, ['id' => $row->getKey(), 'banner_object_key' => $this->oldKey]);
        Storage::disk('s3')->assertExists($this->oldKey);
    }

    public function test_a_file_shared_in_a_program_goes_with_its_last_use(): void
    {
        $product = $this->rowWithPhoto('products');
        $boatType = BoatType::factory()->create(['program_id' => $this->program->getKey()]);

        $this->upload('PATCH', 'boat_types', $boatType->getKey(), $this->photo($this->oldKey))
            ->assertJsonPath('results.0.status', 'applied');
        $this->upload('PATCH', 'products', $product->getKey(), ['banner_object_key' => null])
            ->assertJsonPath('results.0.status', 'applied');
        Storage::disk('s3')->assertExists($this->oldKey);

        $this->upload('DELETE', 'boat_types', $boatType->getKey(), [])
            ->assertJsonPath('results.0.status', 'applied');
        Storage::disk('s3')->assertMissing($this->oldKey);
    }

    #[DataProvider('writes')]
    public function test_a_photo_of_another_program_is_refused(string $op, string $type): void
    {
        $row = $this->rowWithPhoto($type);
        $holder = Product::factory()->create($this->photo($this->newKey));

        $response = $this->upload($op, $type, $row->getKey(), $this->photo($this->newKey))
            ->assertJsonPath('results.0.status', 'rejected');

        $this->assertSame(
            ['data.banner_object_key' => ['This photo cannot be used here. Add it again from your device.']],
            $response->json('results.0.errors'),
        );
        $this->assertDatabaseHas($type, ['id' => $row->getKey(), 'banner_object_key' => $this->oldKey]);
        $this->assertModelExists($holder);
        Storage::disk('s3')->assertExists([$this->oldKey, $this->newKey]);
    }

    #[DataProvider('types')]
    public function test_a_new_row_cannot_take_a_photo_of_another_program(string $type): void
    {
        BoatType::factory()->create($this->photo($this->oldKey));
        $id = (string) Str::ulid();

        $this->upload('PUT', $type, $id, $this->newRow($type, $this->oldKey))
            ->assertJsonPath('results.0.status', 'rejected');

        $this->assertDatabaseMissing($type, ['id' => $id]);
    }

    #[DataProvider('types')]
    public function test_a_photo_is_recognized_in_each_table_and_in_another_case(string $holderType): void
    {
        $holder = $this->rowWithPhoto($holderType);
        $otherProgram = Program::factory()->withOwner($this->user)->create();
        $product = Product::factory()->create(['program_id' => $otherProgram->getKey()]);

        $this->upload('PATCH', 'products', $product->getKey(), $this->photo(Str::lower($this->oldKey)))
            ->assertJsonPath('results.0.status', 'rejected');

        $product->update($this->photo(Str::lower($this->oldKey)));
        $this->upload('PATCH', $holderType, $holder->getKey(), ['banner_object_key' => null])
            ->assertJsonPath('results.0.status', 'applied');
        Storage::disk('s3')->assertExists($this->oldKey);
    }

    #[DataProvider('writes')]
    public function test_a_row_that_already_shares_its_photo_can_still_change(string $op, string $type): void
    {
        $row = $this->rowWithPhoto($type);
        Product::factory()->create($this->photo($this->oldKey));

        $this->upload($op, $type, $row->getKey(), ['name' => 'Nouveau nom', ...$this->photo($this->oldKey)])
            ->assertJsonPath('results.0.status', 'applied');

        $this->assertDatabaseHas($type, ['id' => $row->getKey(), 'name' => 'Nouveau nom', 'banner_object_key' => $this->oldKey]);
    }

    #[DataProvider('types')]
    public function test_a_row_created_and_changed_in_one_batch_is_accepted_again(string $type): void
    {
        $id = (string) Str::ulid();
        $crud = [
            ['op' => 'PUT', 'type' => $type, 'id' => $id, 'data' => $this->newRow($type, $this->oldKey)],
            ['op' => 'PATCH', 'type' => $type, 'id' => $id, 'data' => $this->photo($this->newKey)],
        ];

        foreach (['first', 'again'] as $attempt) {
            $this->actingAs($this->user)->postJson('/api/powersync/upload', ['crud' => $crud])
                ->assertOk()
                ->assertJsonPath('results.0.status', 'applied')
                ->assertJsonPath('results.1.status', 'applied');
        }

        $this->assertDatabaseHas($type, ['id' => $id, 'banner_object_key' => $this->newKey]);
    }

    /**
     * @return iterable<string, array{string}>
     */
    public static function types(): iterable
    {
        foreach (['programs', 'products', 'boat_types'] as $type) {
            yield $type => [$type];
        }
    }

    /**
     * @return iterable<string, array{string, string}>
     */
    public static function writes(): iterable
    {
        foreach (['programs', 'products', 'boat_types'] as $type) {
            yield "PUT {$type}" => ['PUT', $type];
            yield "PATCH {$type}" => ['PATCH', $type];
        }
    }

    /**
     * @return iterable<string, array{string, string}>
     */
    public static function writesAndDeletions(): iterable
    {
        yield from self::writes();

        foreach (['programs', 'products', 'boat_types'] as $type) {
            yield "DELETE {$type}" => ['DELETE', $type];
        }
    }

    private function rowWithPhoto(string $type): Program|Product|BoatType
    {
        if ($type === 'programs') {
            $this->program->update($this->photo($this->oldKey));

            return $this->program;
        }

        $factory = $type === 'products' ? Product::factory() : BoatType::factory();

        return $factory->create(['program_id' => $this->program->getKey(), ...$this->photo($this->oldKey)]);
    }

    /**
     * @return array<string, int|string>
     */
    private function photo(string $key): array
    {
        return [
            'banner_object_key' => $key,
            'banner_mime_type' => 'image/png',
            'banner_size_bytes' => 5,
            'banner_etag' => 'abc123',
            'banner_uploaded_at' => '2026-01-02 12:00:00',
        ];
    }

    /**
     * @return array<string, int|string>
     */
    private function newRow(string $type, string $key): array
    {
        return [
            'name' => 'Zodiac',
            ...$type === 'programs' ? [] : ['program_id' => $this->program->getKey()],
            ...$type === 'products' ? ['capacity' => 8] : [],
            ...$this->photo($key),
        ];
    }

    private function storedPhoto(): string
    {
        $key = 'uploads/'.Str::ulid().'.png';
        Storage::disk('s3')->put($key, 'photo');

        return $key;
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function upload(string $op, string $type, string $id, array $data): TestResponse
    {
        if ($type === 'boat_types' && $op === 'PUT') {
            $data = ['program_id' => $this->program->getKey(), 'name' => 'Zodiac', ...$data];
        }

        return $this->actingAs($this->user)
            ->postJson('/api/powersync/upload', ['crud' => [['op' => $op, 'type' => $type, 'id' => $id, 'data' => $data]]])
            ->assertOk();
    }
}
