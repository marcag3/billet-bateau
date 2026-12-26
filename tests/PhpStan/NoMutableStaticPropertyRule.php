<?php

namespace Tests\PhpStan;

use PhpParser\Node;
use PhpParser\Node\Stmt\Property;
use PHPStan\Analyser\Scope;
use PHPStan\Rules\Rule;
use PHPStan\Rules\RuleErrorBuilder;

/**
 * Octane keeps the process alive between requests, so a static property leaks from one to the next.
 *
 * @implements Rule<Property>
 */
final class NoMutableStaticPropertyRule implements Rule
{
    public function getNodeType(): string
    {
        return Property::class;
    }

    public function processNode(Node $node, Scope $scope): array
    {
        if (! $node->isStatic() || ! str_starts_with((string) $scope->getNamespace(), 'App\\')) {
            return [];
        }

        return [
            RuleErrorBuilder::message('Static properties keep their value across requests under Octane.')
                ->identifier('app.octaneStaticProperty')
                ->tip('Use a constant, or keep the state in a service bound with $this->app->scoped().')
                ->build(),
        ];
    }
}
