@php
/** @var \Laravel\Boost\Install\GuidelineAssist $assist */
@endphp
@scoped(['tests/**'])
# PHPUnit

- This project uses PHPUnit. Create tests with `{{ $assist->artisanCommand('make:test --phpunit {name}') }}`.
- Do not include the test suite directory in `{name}`. Use `SomeFeatureTest`, not `Feature/SomeFeatureTest`.
- Read the `testing-best-practices` skill for guidance on coverage, naming, structure, dependency isolation, and review.

## Running Tests

- Run the narrowest set of tests that covers the change: `{{ $assist->binCommand('phpunit') }} --compact --details-limit 2000 <files>`, or `--filter=testName`. It prints the failures only.
- Rerun a test after each change to it.
@endscoped
