<?php

declare(strict_types=1);

namespace App\Support;

use App\Models\Program;
use Illuminate\Support\Str;

/**
 * What a public page says of itself in its HTML, for the robots that show a shared link without running JavaScript.
 *
 * Its addresses start with `APP_URL`, never with the host of the request, which a visitor can forge.
 */
final readonly class SharingPreview
{
    private const string DEFAULT_IMAGE = '/images/sharing.png';

    /** About what Facebook and the messaging apps show. */
    private const int DESCRIPTION_LENGTH = 200;

    /**
     * @param  string|null  $url  Null on the pages whose address must not be shared.
     * @param  array{int, int}|null  $imageSize  Width and height, when they are known.
     */
    private function __construct(
        public string $documentTitle,
        public string $title,
        public string $description,
        public ?string $url,
        public string $imageUrl,
        public ?string $imageType,
        public ?array $imageSize,
    ) {}

    public static function general(?string $url = null): self
    {
        $name = (string) config('app.name');

        return new self(
            documentTitle: $name,
            title: $name,
            description: __('Choose a boat tour and book your seats online.'),
            url: $url,
            imageUrl: self::absoluteUrl(self::DEFAULT_IMAGE),
            imageType: 'image/png',
            imageSize: [1200, 630],
        );
    }

    public static function home(): self
    {
        return self::general(self::absoluteUrl(''));
    }

    public static function ofProgram(Program $program): self
    {
        $general = self::general();
        $banner = $program->getImageUrl('banner');

        return new self(
            documentTitle: "{$program->name} – {$general->title}",
            title: $program->name,
            description: self::descriptionOf($program),
            url: self::absoluteUrl(route('public.program', $program->slug, absolute: false)),
            imageUrl: $banner ?? $general->imageUrl,
            imageType: $banner === null ? $general->imageType : $program->banner_mime_type,
            imageSize: $banner === null ? $general->imageSize : null,
        );
    }

    private static function descriptionOf(Program $program): string
    {
        $description = Str::squish((string) $program->description);

        if ($description !== '') {
            return Str::limit($description, self::DESCRIPTION_LENGTH, '…', preserveWords: true);
        }

        $locale = app()->getLocale();
        // « 1er mai 2026 », which the long format of Carbon writes « 1 mai 2026 ».
        $format = $locale === 'fr' ? 'Do MMMM YYYY' : 'LL';

        return implode(' · ', array_filter([
            __('Boat tours'),
            Str::squish((string) $program->city),
            __(':start to :end', [
                'start' => $program->start_date->locale($locale)->isoFormat($format),
                'end' => $program->end_date->locale($locale)->isoFormat($format),
            ]),
        ]));
    }

    private static function absoluteUrl(string $path): string
    {
        return rtrim((string) config('app.url'), '/').$path;
    }
}
