<?php

namespace Tests\PhpStan;

use App\Models\Booking;
use App\Support\Bookings\BookingLifecycle;
use PhpParser\Node;
use PhpParser\Node\Expr;
use PhpParser\Node\Identifier;
use PhpParser\Node\Scalar\String_;
use PHPStan\Analyser\Scope;
use PHPStan\Rules\Rule;
use PHPStan\Rules\RuleErrorBuilder;
use PHPStan\Type\ObjectType;

/**
 * Who cancelled a booking, and the departure that it was cancelled with, change together with other columns and under
 * locks. Leaving them out of `$fillable` is not enough: production drops them without an error.
 *
 * @implements Rule<Expr>
 */
final class OnlyBookingLifecycleCancelsRule implements Rule
{
    private const array COLUMNS = ['cancelled_by', 'cancelled_by_voyage_id'];

    private const array WRITES = ['create', 'createQuietly', 'fill', 'forceCreate', 'forceFill', 'insert', 'setAttribute', 'update', 'updateQuietly'];

    public function getNodeType(): string
    {
        return Expr::class;
    }

    public function processNode(Node $node, Scope $scope): array
    {
        if ($scope->getClassReflection()?->getName() === BookingLifecycle::class || ! $this->writes($node, $scope)) {
            return [];
        }

        return [
            RuleErrorBuilder::message('Only BookingLifecycle cancels or restores a booking.')
                ->identifier('app.bookingCancellation')
                ->tip('Call the transition of App\Support\Bookings\BookingLifecycle, or add one there.')
                ->build(),
        ];
    }

    private function writes(Expr $node, Scope $scope): bool
    {
        if ($node instanceof Expr\Assign) {
            return $node->var instanceof Expr\PropertyFetch
                && $node->var->name instanceof Identifier
                && in_array($node->var->name->toString(), self::COLUMNS, true)
                && (new ObjectType(Booking::class))->isSuperTypeOf($scope->getType($node->var->var))->yes();
        }

        if (! ($node instanceof Expr\MethodCall || $node instanceof Expr\StaticCall)
            || ! $node->name instanceof Identifier
            || $node->isFirstClassCallable()) {
            return false;
        }

        if (in_array($node->name->toString(), ['associate', 'dissociate'], true)) {
            return $node instanceof Expr\MethodCall
                && $node->var instanceof Expr\MethodCall
                && $node->var->name instanceof Identifier
                && $node->var->name->toString() === 'cancelledByVoyage';
        }

        $written = $node->getArgs()[0]->value ?? null;
        $keys = $written instanceof Expr\Array_ ? array_column($written->items, 'key') : [$written];

        return in_array($node->name->toString(), self::WRITES, true)
            && array_any($keys, static fn (?Expr $key): bool => $key instanceof String_ && in_array($key->value, self::COLUMNS, true));
    }
}
