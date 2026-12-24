<x-mail::message>
# {{ $greeting }}

@foreach ($introLines as $line)
{{ $line }}

@endforeach
@if ($confirmUrl !== null && $cancelUrl !== null)
{{ __('Dites-nous si vous venez toujours :') }}

<x-mail::button :url="$confirmUrl" color="success">
{{ __('Je viens') }}
</x-mail::button>

<x-mail::button :url="$cancelUrl" color="error">
{{ __("J'annule") }}
</x-mail::button>

@endif
{{ $salutation }}
</x-mail::message>
