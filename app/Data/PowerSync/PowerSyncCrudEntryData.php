<?php

namespace App\Data\PowerSync;

use App\PowerSync\PowerSyncCrudType;
use Illuminate\Contracts\Validation\ValidationRule;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Enum;
use Spatie\LaravelData\Attributes\MergeValidationRules;
use Spatie\LaravelData\Data;

#[MergeValidationRules]
final class PowerSyncCrudEntryData extends Data
{
    public const OP_PUT = 'PUT';

    public const OP_PATCH = 'PATCH';

    public const OP_DELETE = 'DELETE';

    /**
     * @param  ?array<string, mixed>  $data
     */
    public function __construct(
        public string $op,
        public PowerSyncCrudType $type,
        public string $id,
        public ?array $data,
    ) {}

    /**
     * JSON gives a float for a whole number that PHP cannot hold. As the nearest integer, it is refused for its size,
     * and not first for not being whole.
     *
     * @param  array<string, mixed>  $properties
     * @return array<string, mixed>
     */
    public static function prepareForPipeline(array $properties): array
    {
        if (is_array($properties['data'] ?? null)) {
            $properties['data'] = array_map(static fn (mixed $value): mixed => match (true) {
                ! is_float($value) => $value,
                $value >= PHP_INT_MAX => PHP_INT_MAX,
                $value <= PHP_INT_MIN => PHP_INT_MIN,
                default => $value,
            }, $properties['data']);
        }

        return $properties;
    }

    /**
     * @return array<int, string>
     */
    public static function ops(): array
    {
        return [
            self::OP_PUT,
            self::OP_PATCH,
            self::OP_DELETE,
        ];
    }

    /**
     * @return array<string, list<string|ValidationRule|Enum>>
     */
    public static function rules(): array
    {
        return self::prefixedRules('');
    }

    /**
     * @return array<string, list<string|ValidationRule|Enum>>
     */
    public static function prefixedRules(string $prefix): array
    {
        $key = static function (string $field) use ($prefix): string {
            return $prefix === '' ? $field : $prefix.'.'.$field;
        };

        return [
            $key('op') => ['required', Rule::in(self::ops())],
            $key('type') => ['required', Rule::enum(PowerSyncCrudType::class)],
            $key('id') => ['required', 'ulid'],
            $key('data') => ['nullable', 'array'],
        ];
    }

    /**
     * @return array{op: string, type: string, id: string, data: ?array<string, mixed>}
     */
    public function toApplierPayload(): array
    {
        return [
            'op' => $this->op,
            'type' => $this->type->value,
            'id' => $this->id,
            'data' => $this->data,
        ];
    }
}
