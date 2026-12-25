<?php

declare(strict_types=1);

namespace App\Support\ObjectStorage;

use Illuminate\Filesystem\FilesystemAdapter;
use Illuminate\Filesystem\FilesystemManager;
use Illuminate\Support\Arr;

final class ObjectStorage
{
    public function __construct(
        private readonly FilesystemManager $filesystem,
        private readonly string $diskName = 's3',
    ) {}

    public function disk(): FilesystemAdapter
    {
        $disk = $this->filesystem->disk($this->diskName);
        assert($disk instanceof FilesystemAdapter);

        return $disk;
    }

    /**
     * Presigned PUT URL, and the headers to send with it. The storage refuses an upload whose type, size or
     * cache lifetime differs from the options.
     *
     * @param  array<string, mixed>  $putOptions  S3 PutObject options (ContentType, ContentLength, CacheControl, etc.)
     * @return array{url: string, headers: array<string, string>}
     */
    public function temporaryPutUrl(string $objectKey, array $putOptions = []): array
    {
        $presignDisk = $this->presignDisk();

        $signed = $presignDisk->temporaryUploadUrl(
            $objectKey,
            now()->addMinutes(15),
            $putOptions,
        );

        $headers = [];
        // The browser sets these two by itself, and forbids a script to.
        foreach (Arr::except($signed['headers'], ['Host', 'Content-Length']) as $name => $value) {
            if (is_array($value)) {
                $headers[$name] = implode(',', $value);
            } else {
                $headers[$name] = (string) $value;
            }
        }

        return [
            'url' => $signed['url'],
            'headers' => $headers,
        ];
    }

    public function objectExists(string $objectKey): bool
    {
        return $this->disk()->exists($objectKey);
    }

    public function delete(?string $objectKey): void
    {
        if ($objectKey === null || $objectKey === '') {
            return;
        }

        $this->disk()->delete($objectKey);
    }

    /**
     * The configured disk, with the signature of uploads and the endpoint that a browser can reach
     * (see `filesystems.s3_presign_endpoint`).
     */
    private function presignDisk(): FilesystemAdapter
    {
        /** @var array<string, mixed> $diskConfig */
        $diskConfig = config('filesystems.disks.'.$this->diskName, []);

        $presignEndpoint = (string) config('filesystems.s3_presign_endpoint', '');

        if ($presignEndpoint !== '' && $presignEndpoint !== (string) ($diskConfig['endpoint'] ?? '')) {
            $diskConfig['endpoint'] = $presignEndpoint;
            $diskConfig['use_path_style_endpoint'] = true;
        }

        $disk = $this->filesystem->build([
            ...$diskConfig,
            'signature_provider' => static fn (string $version, string $service, string $region): UploadSignature => new UploadSignature($service, $region),
        ]);
        assert($disk instanceof FilesystemAdapter);

        return $disk;
    }
}
