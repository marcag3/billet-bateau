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
