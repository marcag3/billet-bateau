<!DOCTYPE html>
<html lang="{{ str_replace('_', '-', app()->getLocale()) }}">
    <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <meta name="csrf-token" content="{{ csrf_token() }}">
        <title>{{ $preview->documentTitle }}</title>
        <meta name="application-name" content="{{ config('app.name') }}">
        <meta name="description" content="{{ $preview->description }}">
        <meta property="og:site_name" content="{{ config('app.name') }}">
        <meta property="og:type" content="website">
        <meta property="og:locale" content="{{ app()->getLocale() }}_CA">
        <meta property="og:title" content="{{ $preview->title }}">
        <meta property="og:description" content="{{ $preview->description }}">
        @if ($preview->url !== null)
            <meta property="og:url" content="{{ $preview->url }}">
        @endif
        <meta property="og:image" content="{{ $preview->imageUrl }}">
        @if ($preview->imageType !== null)
            <meta property="og:image:type" content="{{ $preview->imageType }}">
        @endif
        @if ($preview->imageSize !== null)
            <meta property="og:image:width" content="{{ $preview->imageSize[0] }}">
            <meta property="og:image:height" content="{{ $preview->imageSize[1] }}">
        @endif
        <meta property="og:image:alt" content="{{ $preview->title }}">
        <meta name="twitter:card" content="summary_large_image">
        <link rel="icon" href="/icons/app-icon.svg" type="image/svg+xml">
        @vite('resources/js/public.main.ts')
    </head>
    <body>
        <div id="public-root"></div>
    </body>
</html>
