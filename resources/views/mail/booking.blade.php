<x-mail::message>
# {{ $greeting }}

@foreach ($introLines as $line)
{{ $line }}

@endforeach
@if ($actionsIntro !== null)
{{ $actionsIntro }}

@endif
@foreach ($actions as $action)
<x-mail::button :url="$action['url']" :color="$action['color']">
{{ $action['label'] }}
</x-mail::button>

@endforeach
{{ $salutation }}
</x-mail::message>
