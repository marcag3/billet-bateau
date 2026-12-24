<x-mail::message>
# {{ $greeting }}

@foreach ($introLines as $line)
{{ $line }}

@endforeach
@if ($confirmUrl !== null && $cancelUrl !== null)
{{ $answerPrompt }}

<x-mail::button :url="$confirmUrl" color="success">
{{ $confirmLabel }}
</x-mail::button>

<x-mail::button :url="$cancelUrl" color="error">
{{ $cancelLabel }}
</x-mail::button>

@endif
{{ $salutation }}
</x-mail::message>
