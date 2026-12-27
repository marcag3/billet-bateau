<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Storage;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class PresignUploadControllerTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        Storage::fake('s3');
        config([
            'filesystems.disks.s3.key' => 'test-key',
            'filesystems.disks.s3.secret' => 'test-secret',
            'filesystems.disks.s3.url' => 'http://localhost:9000/app',
            'filesystems.disks.s3.endpoint' => 'http://object-storage.test',
            'filesystems.s3_presign_endpoint' => 'http://object-storage.test',
            'media.public_base_url' => 'http://localhost:9000/app',
        ]);
    }

    public function test_presign_upload_requires_authentication(): void
    {
        $this->postJson('/api/presign-upload', [
            'mime_type' => 'image/png',
            'size_bytes' => 1024,
        ])->assertUnauthorized();
    }

    public function test_presign_upload_returns_expected_contract(): void
    {
        $user = User::factory()->create();

        $response = $this->actingAs($user)->postJson('/api/presign-upload', [
            'mime_type' => 'image/png',
            'size_bytes' => 1024,
        ]);

        $response->assertOk();
        $objectKey = $response->json('data.object_key');
        $this->assertIsString($objectKey);
        $this->assertStringStartsWith('uploads/', $objectKey);
        $this->assertStringEndsWith('.png', $objectKey);
        $response->assertJsonPath('data.object_url', 'http://localhost:9000/app/'.$objectKey);
        $this->assertIsString($response->json('data.url'));
        $this->assertNotSame('', $response->json('data.url'));
        $response->assertJsonMissingPath('data.headers.x-amz-acl');
        $response->assertJsonMissingPath('data.headers.X-Amz-Acl');
    }

    public function test_presign_upload_signs_the_announced_type_and_size(): void
    {
        $response = $this->actingAs(User::factory()->create())->postJson('/api/presign-upload', [
            'mime_type' => 'image/webp',
            'size_bytes' => 12_582_912,
        ])->assertOk();

        parse_str((string) parse_url($response->json('data.url'), PHP_URL_QUERY), $query);

        $this->assertSame('cache-control;content-length;content-type;host', $query['X-Amz-SignedHeaders']);
        $this->assertSame([
            'Cache-Control' => 'public, max-age=31536000, immutable',
            'Content-Type' => 'image/webp',
        ], collect($response->json('data.headers'))->sortKeys()->all());
    }

    public function test_twenty_photos_a_minute_pass_after_many_other_calls_and_the_next_one_returns_429(): void
    {
        $this->freezeSecond();
        $this->actingAs(User::factory()->create());
        $photo = ['mime_type' => 'image/png', 'size_bytes' => 1024];

        for ($call = 0; $call < 30; $call++) {
            $this->getJson('/api/auth/me')->assertOk();
        }
        for ($call = 0; $call < 30; $call++) {
            $this->postJson('/api/powersync/upload', ['crud' => []])->assertOk();
        }

        for ($upload = 0; $upload < 20; $upload++) {
            $this->postJson('/api/presign-upload', $photo)->assertOk();
        }
        $this->postJson('/api/presign-upload', $photo)->assertTooManyRequests()->assertHeader('Retry-After', 60);
    }

    /**
     * @param  array<string, mixed>  $announced
     */
    #[DataProvider('refusedAnnouncements')]
    public function test_presign_upload_refuses_a_file_that_is_not_an_accepted_image(array $announced, string $field): void
    {
        $this->actingAs(User::factory()->create())
            ->postJson('/api/presign-upload', $announced)
            ->assertUnprocessable()
            ->assertOnlyJsonValidationErrors([$field]);
    }

    /**
     * @return array<string, array{array<string, mixed>, string}>
     */
    public static function refusedAnnouncements(): array
    {
        return [
            'another type' => [['mime_type' => 'text/html', 'size_bytes' => 1024], 'mime_type'],
            'no size' => [['mime_type' => 'image/png'], 'size_bytes'],
            'an empty file' => [['mime_type' => 'image/png', 'size_bytes' => 0], 'size_bytes'],
            'one byte over 12 MB' => [['mime_type' => 'image/png', 'size_bytes' => 12_582_913], 'size_bytes'],
        ];
    }
}
