import { queryParams, type RouteQueryOptions, type RouteDefinition, applyUrlDefaults } from './../../../../wayfinder'
/**
* @see \App\Http\Controllers\PublicPageController::program
* @see app/Http/Controllers/PublicPageController.php:24
* @route '/programs/{identifier}'
*/
export const program = (args: { identifier: string | number } | [identifier: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: program.url(args, options),
    method: 'get',
})

program.definition = {
    methods: ["get","head"],
    url: '/programs/{identifier}',
} satisfies RouteDefinition<["get","head"]>

/**
* @see \App\Http\Controllers\PublicPageController::program
* @see app/Http/Controllers/PublicPageController.php:24
* @route '/programs/{identifier}'
*/
program.url = (args: { identifier: string | number } | [identifier: string | number ] | string | number, options?: RouteQueryOptions) => {
    if (typeof args === 'string' || typeof args === 'number') {
        args = { identifier: args }
    }

    if (Array.isArray(args)) {
        args = {
            identifier: args[0],
        }
    }

    args = applyUrlDefaults(args)

    const parsedArgs = {
        identifier: args.identifier,
    }

    return program.definition.url
            .replace('{identifier}', parsedArgs.identifier.toString())
            .replace(/\/+$/, '') + queryParams(options)
}

/**
* @see \App\Http\Controllers\PublicPageController::program
* @see app/Http/Controllers/PublicPageController.php:24
* @route '/programs/{identifier}'
*/
program.get = (args: { identifier: string | number } | [identifier: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: program.url(args, options),
    method: 'get',
})

/**
* @see \App\Http\Controllers\PublicPageController::program
* @see app/Http/Controllers/PublicPageController.php:24
* @route '/programs/{identifier}'
*/
program.head = (args: { identifier: string | number } | [identifier: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'head'> => ({
    url: program.url(args, options),
    method: 'head',
})

/**
* @see \App\Http\Controllers\PublicPageController::show
* @see app/Http/Controllers/PublicPageController.php:16
* @route '/{fallbackPlaceholder}'
*/
export const show = (args: { fallbackPlaceholder: string | number } | [fallbackPlaceholder: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: show.url(args, options),
    method: 'get',
})

show.definition = {
    methods: ["get","head"],
    url: '/{fallbackPlaceholder}',
} satisfies RouteDefinition<["get","head"]>

/**
* @see \App\Http\Controllers\PublicPageController::show
* @see app/Http/Controllers/PublicPageController.php:16
* @route '/{fallbackPlaceholder}'
*/
show.url = (args: { fallbackPlaceholder: string | number } | [fallbackPlaceholder: string | number ] | string | number, options?: RouteQueryOptions) => {
    if (typeof args === 'string' || typeof args === 'number') {
        args = { fallbackPlaceholder: args }
    }

    if (Array.isArray(args)) {
        args = {
            fallbackPlaceholder: args[0],
        }
    }

    args = applyUrlDefaults(args)

    const parsedArgs = {
        fallbackPlaceholder: args.fallbackPlaceholder,
    }

    return show.definition.url
            .replace('{fallbackPlaceholder}', parsedArgs.fallbackPlaceholder.toString())
            .replace(/\/+$/, '') + queryParams(options)
}

/**
* @see \App\Http\Controllers\PublicPageController::show
* @see app/Http/Controllers/PublicPageController.php:16
* @route '/{fallbackPlaceholder}'
*/
show.get = (args: { fallbackPlaceholder: string | number } | [fallbackPlaceholder: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: show.url(args, options),
    method: 'get',
})

/**
* @see \App\Http\Controllers\PublicPageController::show
* @see app/Http/Controllers/PublicPageController.php:16
* @route '/{fallbackPlaceholder}'
*/
show.head = (args: { fallbackPlaceholder: string | number } | [fallbackPlaceholder: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'head'> => ({
    url: show.url(args, options),
    method: 'head',
})

const PublicPageController = { program, show }

export default PublicPageController