<?php

namespace Tests\PhpStan;

use Illuminate\Contracts\Routing\ResponseFactory;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Response;
use PhpParser\Node;
use PhpParser\Node\Expr;
use PhpParser\Node\Expr\CallLike;
use PhpParser\Node\Identifier;
use PhpParser\Node\Name;
use PHPStan\Analyser\Scope;
use PHPStan\Rules\Rule;
use PHPStan\Rules\RuleErrorBuilder;
use PHPStan\Type\Constant\ConstantIntegerType;
use PHPStan\Type\ObjectType;
use PHPStan\Type\Type;
use Spatie\LaravelData\Data;

/**
 * The app reads an object in JSON, or a 204 (`readServerAnswer()` in `http.client.ts`). It takes the rest for the login
 * page of a Wi-Fi, and says that the server is out of reach. PHP writes an empty array as a list, `[]`: an answer needs
 * a key that is always there.
 *
 * @implements Rule<CallLike>
 */
final class OnlyReadableAnswersRule implements Rule
{
    public function getNodeType(): string
    {
        return CallLike::class;
    }

    public function processNode(Node $node, Scope $scope): array
    {
        if (! $this->answersJson($node, $scope) || $node->isFirstClassCallable()) {
            return [];
        }

        [$content, $status] = [...$node->getArgs(), null, null];

        if (($status !== null && (new ConstantIntegerType(204))->isSuperTypeOf($scope->getType($status->value))->yes())
            || ($content !== null && $this->isAlwaysAnObject($scope->getType($content->value)))) {
            return [];
        }

        return [
            RuleErrorBuilder::message('The app cannot read this answer: it may not be an object in JSON.')
                ->identifier('app.unreadableAnswer')
                ->tip('Give an array with a key that is always there, such as `data`, or answer with 204.')
                ->build(),
        ];
    }

    private function answersJson(CallLike $call, Scope $scope): bool
    {
        if ($call instanceof Expr\New_) {
            return $call->class instanceof Name && $scope->resolveName($call->class) === JsonResponse::class;
        }

        if (! ($call instanceof Expr\MethodCall || $call instanceof Expr\StaticCall)
            || ! $call->name instanceof Identifier || $call->name->toString() !== 'json') {
            return false;
        }

        return $call instanceof Expr\MethodCall
            ? (new ObjectType(ResponseFactory::class))->isSuperTypeOf($scope->getType($call->var))->yes()
            : $call->class instanceof Name && $scope->resolveName($call->class) === Response::class;
    }

    private function isAlwaysAnObject(Type $content): bool
    {
        return (new ObjectType(Data::class))->isSuperTypeOf($content)->yes()
            || ($content->isArray()->yes() && $content->isIterableAtLeastOnce()->yes() && $content->isList()->no());
    }
}
