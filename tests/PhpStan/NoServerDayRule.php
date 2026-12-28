<?php

namespace Tests\PhpStan;

use Carbon\CarbonInterface;
use Illuminate\Support\Facades\Date;
use PhpParser\Node;
use PhpParser\Node\Arg;
use PhpParser\Node\Expr;
use PhpParser\Node\Expr\BinaryOp;
use PhpParser\Node\Identifier;
use PhpParser\Node\Name;
use PhpParser\Node\Scalar\String_;
use PHPStan\Analyser\Scope;
use PHPStan\Rules\Rule;
use PHPStan\Rules\RuleErrorBuilder;
use PHPStan\Type\ObjectType;
use PHPStan\Type\TypeCombinator;

/**
 * The server is in UTC, where the day changes in the evening of Montréal. A day (`end_date`, `service_date`) is one of
 * the program, and compares as text with the day of its timezone: even `now($timezone)` is an instant, which a day at
 * midnight UTC is before. Two instants (`expires_at`) compare without a timezone.
 *
 * @implements Rule<Expr>
 */
final class NoServerDayRule implements Rule
{
    /** What reads the calendar of an instant, so depends on its timezone. */
    private const string DAY_METHODS = '/^(to\w*Date\w*String|format|isoFormat|translatedFormat|(start|end)Of(?!Hour|Minute|Second|Milli)\w+|setTime|is(Same|Current|Next|Last)(?!Hour|Minute|Second|Milli)\w+|isWeek\w+|is\w+day)$/';

    private const string DAY_PROPERTIES = '/^(year|month|day|hour|dayOf\w+|weekOf\w+|week|quarter)$/';

    private const string DAY_COLUMN = '/(^|\.)\w+_date$/';

    private const string TODAY_QUERIES = '/^(or)?where(Before|After)?Today(Or(Before|After))?$/i';

    private const string NOW_QUERIES = '/^(or)?where(NowOr)?(Past|Future)$/i';

    public function getNodeType(): string
    {
        return Expr::class;
    }

    public function processNode(Node $node, Scope $scope): array
    {
        if (! str_starts_with((string) $scope->getNamespace(), 'App\\') || ! $this->readsServerDay($node, $scope)) {
            return [];
        }

        return [
            RuleErrorBuilder::message('This compares or reads a day in the timezone of the server.')
                ->identifier('app.serverDay')
                ->tip('Compare `->toDateString()` with App\Support\ProgramTimezone::today($program), or give the timezone to now().')
                ->build(),
        ];
    }

    private function readsServerDay(Expr $node, Scope $scope): bool
    {
        if ($node instanceof BinaryOp) {
            return $this->mixesDayAndNow($node->left, $node->right, $scope);
        }

        if ($node instanceof Expr\PropertyFetch) {
            return preg_match(self::DAY_PROPERTIES, $this->nameOf($node)) === 1 && $this->isNow($node->var, $scope, false);
        }

        if (! ($node instanceof Expr\CallLike) || $node->isFirstClassCallable()) {
            return false;
        }

        if ($this->startsToday($node, $scope)) {
            return ! $this->hasTimezone($node);
        }

        $name = $this->nameOf($node);
        $values = array_map(static fn (Arg $argument): Expr => $argument->value, $node->getArgs());

        if (str_starts_with(strtolower($name), 'where') || str_starts_with(strtolower($name), 'orwhere')) {
            return $this->queriesServerDay($name, $values, $scope);
        }

        if (! $node instanceof Expr\MethodCall && ! $node instanceof Expr\NullsafeMethodCall) {
            return false;
        }

        return (preg_match(self::DAY_METHODS, $name) === 1 && $this->isNow($node->var, $scope, false))
            || ($this->isDay($node->var, $scope) && preg_match('/^is(Past|Future|NowOr\w+|Today|Tomorrow|Yesterday)$/', $name) === 1)
            || array_any($values, fn (Expr $value): bool => $this->mixesDayAndNow($node->var, $value, $scope));
    }

    /**
     * @param  list<Expr>  $values
     */
    private function queriesServerDay(string $name, array $values, Scope $scope): bool
    {
        $isDayColumn = ($values[0] ?? null) instanceof String_ && preg_match(self::DAY_COLUMN, $values[0]->value) === 1;

        return preg_match(self::TODAY_QUERIES, $name) === 1
            || ($isDayColumn && preg_match(self::NOW_QUERIES, $name) === 1)
            // `whereDate()` keeps the day of the timezone, any other comparison keeps the hour.
            || array_any($this->withItems($values), fn (Expr $value): bool => str_ends_with(strtolower($name), 'wheredate')
                ? $this->isNow($value, $scope, false)
                : $isDayColumn && $this->isNow($value, $scope, true));
    }

    /**
     * @param  list<Expr>  $values
     * @return list<Expr>
     */
    private function withItems(array $values): array
    {
        return array_merge(...array_map(
            static fn (Expr $value): array => $value instanceof Expr\Array_ ? array_column($value->items, 'value') : [$value],
            $values,
        ));
    }

    private function mixesDayAndNow(Expr $left, Expr $right, Scope $scope): bool
    {
        return ($this->isDay($left, $scope) && $this->isNow($right, $scope, true))
            || ($this->isNow($left, $scope, true) && $this->isDay($right, $scope));
    }

    /** A date of a `…_date` column, moved or not. */
    private function isDay(Expr $expression, Scope $scope): bool
    {
        if (! $this->isDate($expression, $scope)) {
            return false;
        }

        while ($expression instanceof Expr\MethodCall || $expression instanceof Expr\NullsafeMethodCall) {
            $expression = $expression->var;
        }

        return ($expression instanceof Expr\PropertyFetch || $expression instanceof Expr\NullsafePropertyFetch)
            && preg_match(self::DAY_COLUMN, $this->nameOf($expression)) === 1;
    }

    /** The current instant, moved or not. With a timezone, it counts only when asked. */
    private function isNow(Expr $expression, Scope $scope, bool $withTimezone): bool
    {
        if (! $this->isDate($expression, $scope)) {
            return false;
        }

        while ($expression instanceof Expr\MethodCall) {
            if (! $withTimezone && preg_match('/^(set|shift)?(timezone|tz)$/i', $this->nameOf($expression)) === 1) {
                return false;
            }
            $expression = $expression->var;
        }

        return ($this->startsNow($expression, $scope) || $this->startsToday($expression, $scope))
            && ($withTimezone || ! $this->hasTimezone($expression));
    }

    private function startsNow(Expr $expression, Scope $scope): bool
    {
        return ($expression instanceof Expr\New_ && $expression->getArgs() === [])
            || $this->startsWith($expression, ['now'], $scope);
    }

    private function startsToday(Expr $expression, Scope $scope): bool
    {
        return $this->startsWith($expression, ['today', 'tomorrow', 'yesterday'], $scope);
    }

    /**
     * @param  list<string>  $names
     */
    private function startsWith(Expr $expression, array $names, Scope $scope): bool
    {
        return in_array($this->nameOf($expression), $names, true) && (
            $expression instanceof Expr\FuncCall
            || ($expression instanceof Expr\StaticCall && $expression->class instanceof Name
                && ($scope->resolveName($expression->class) === Date::class || $this->isDate($expression, $scope)))
        );
    }

    private function hasTimezone(Expr $expression): bool
    {
        $timezone = $expression instanceof Expr\CallLike ? ($expression->getArgs()[0]->value ?? null) : null;

        return $timezone !== null && ! ($timezone instanceof Expr\ConstFetch && $timezone->name->toLowerString() === 'null');
    }

    private function isDate(Expr $expression, Scope $scope): bool
    {
        return (new ObjectType(CarbonInterface::class))->isSuperTypeOf(TypeCombinator::removeNull($scope->getType($expression)))->yes();
    }

    private function nameOf(Expr $expression): string
    {
        $name = property_exists($expression, 'name') ? $expression->name : null;

        return $name instanceof Identifier || $name instanceof Name ? $name->toString() : '';
    }
}
