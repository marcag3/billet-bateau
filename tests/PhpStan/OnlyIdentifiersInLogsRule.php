<?php

namespace Tests\PhpStan;

use Illuminate\Support\Facades\Log;
use PhpParser\Node;
use PhpParser\Node\Expr\StaticCall;
use PhpParser\Node\Name;
use PHPStan\Analyser\Scope;
use PHPStan\Rules\Rule;
use PHPStan\Rules\RuleErrorBuilder;
use PHPStan\Type\Constant\ConstantStringType;
use PHPStan\Type\ObjectType;
use PHPStan\Type\Type;
use Throwable;

/**
 * The deletion of a program or of a guest does not reach the logs, so they never name anybody: a line says which row it is
 * about, and the database has the rest. Every message is a fixed text, and every key of the context is known here.
 *
 * @implements Rule<StaticCall>
 */
final class OnlyIdentifiersInLogsRule implements Rule
{
    private const string IDENTIFIER = '/^(\w+_id|type|op|fingerprint|object_key)$/';

    public function getNodeType(): string
    {
        return StaticCall::class;
    }

    public function processNode(Node $node, Scope $scope): array
    {
        if (! $node->class instanceof Name || $scope->resolveName($node->class) !== Log::class || $node->isFirstClassCallable()) {
            return [];
        }

        [$message, $context] = [...$node->getArgs(), null, null];

        if ($message !== null && $scope->getType($message->value)->getConstantStrings() !== []
            && ($context === null || $this->holdsOnlyIdentifiers($scope->getType($context->value)))) {
            return [];
        }

        return [
            RuleErrorBuilder::message('This log may name a guest, and nothing deletes it.')
                ->identifier('app.logOfContent')
                ->tip('Write a fixed message, and a context with only the ids of the rows, or the exception itself under `exception`.')
                ->build(),
        ];
    }

    private function holdsOnlyIdentifiers(Type $context): bool
    {
        $arrays = $context->getConstantArrays();

        foreach ($arrays as $array) {
            foreach ($array->getKeyTypes() as $index => $key) {
                $isException = $key->getValue() === 'exception'
                    && (new ObjectType(Throwable::class))->isSuperTypeOf($array->getValueTypes()[$index])->yes();

                if (! $isException && ! ($key instanceof ConstantStringType && preg_match(self::IDENTIFIER, $key->getValue()) === 1)) {
                    return false;
                }
            }
        }

        return $arrays !== [];
    }
}
