<?php

namespace Tests\PhpStan;

use Illuminate\Validation\ValidationException;
use PhpParser\Node;
use PhpParser\Node\Expr;
use PhpParser\Node\Expr\BinaryOp;
use PhpParser\Node\Expr\CallLike;
use PhpParser\Node\Identifier;
use PhpParser\Node\InterpolatedStringPart;
use PhpParser\Node\Name;
use PhpParser\Node\Scalar\InterpolatedString;
use PhpParser\Node\Scalar\String_;
use PHPStan\Analyser\Scope;
use PHPStan\Rules\Rule;
use PHPStan\Rules\RuleErrorBuilder;

/**
 * Staff and guests read these messages in their own language. `TranslationFilesTest` then checks that
 * each text given to `__()` has a translation.
 *
 * @implements Rule<CallLike>
 */
final class NoUntranslatedErrorMessageRule implements Rule
{
    public function getNodeType(): string
    {
        return CallLike::class;
    }

    public function processNode(Node $node, Scope $scope): array
    {
        return array_map(
            fn (Expr $text) => RuleErrorBuilder::message('This error message is never translated.')
                ->identifier('app.untranslatedErrorMessage')
                ->tip('Wrap it in __() and add its French text to lang/fr.json.')
                ->line($text->getStartLine())
                ->build(),
            $this->literalTexts($this->messageArgument($node, $scope)),
        );
    }

    private function messageArgument(CallLike $call, Scope $scope): ?Expr
    {
        if ($call->isFirstClassCallable()) {
            return null;
        }

        $position = match (true) {
            $call instanceof Expr\StaticCall
                && $call->name instanceof Identifier && $call->name->toString() === 'withMessages'
                && $call->class instanceof Name && $scope->resolveName($call->class) === ValidationException::class => 0,
            $call instanceof Expr\FuncCall
                && $call->name instanceof Expr\Variable && $call->name->name === 'fail' => 0,
            $call instanceof Expr\MethodCall
                && $call->name instanceof Identifier && $call->name->toString() === 'add'
                && $call->var instanceof Expr\MethodCall
                && $call->var->name instanceof Identifier && $call->var->name->toString() === 'errors' => 1,
            default => null,
        };

        return $position === null ? null : ($call->getArgs()[$position] ?? null)?->value;
    }

    /**
     * @return list<Expr>
     */
    private function literalTexts(?Expr $expression): array
    {
        $parts = match (true) {
            $expression instanceof Expr\Array_ => array_column($expression->items, 'value'),
            $expression instanceof Expr\Match_ => array_column($expression->arms, 'body'),
            $expression instanceof Expr\Ternary => [$expression->if, $expression->else],
            $expression instanceof BinaryOp\Coalesce, $expression instanceof BinaryOp\Concat => [$expression->left, $expression->right],
            default => [],
        };

        return $this->isText($expression)
            ? [$expression]
            : array_merge(...array_map($this->literalTexts(...), $parts));
    }

    /**
     * @phpstan-assert-if-true Expr $expression
     */
    private function isText(?Expr $expression): bool
    {
        $text = match (true) {
            $expression instanceof String_ => $expression->value,
            $expression instanceof InterpolatedString => implode('', array_map(
                static fn (Node $part): string => $part instanceof InterpolatedStringPart ? $part->value : '',
                $expression->parts,
            )),
            default => '',
        };

        return preg_match('/\pL/u', $text) === 1;
    }
}
