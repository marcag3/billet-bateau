import { queryParams, type RouteQueryOptions, type RouteDefinition, applyUrlDefaults } from './../../../../wayfinder'
/**
* @see \App\Http\Controllers\Api\CustomerPrefillController::prefill
* @see app/Http/Controllers/Api/CustomerPrefillController.php:17
* @route '/api/customer/programs/{program}/prefill'
*/
export const prefill = (args: { program: string | { slug: string } } | [program: string | { slug: string } ] | string | { slug: string }, options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: prefill.url(args, options),
    method: 'get',
})

prefill.definition = {
    methods: ["get","head"],
    url: '/api/customer/programs/{program}/prefill',
} satisfies RouteDefinition<["get","head"]>

/**
* @see \App\Http\Controllers\Api\CustomerPrefillController::prefill
* @see app/Http/Controllers/Api/CustomerPrefillController.php:17
* @route '/api/customer/programs/{program}/prefill'
*/
prefill.url = (args: { program: string | { slug: string } } | [program: string | { slug: string } ] | string | { slug: string }, options?: RouteQueryOptions) => {
    if (typeof args === 'string' || typeof args === 'number') {
        args = { program: args }
    }

    if (typeof args === 'object' && !Array.isArray(args) && 'slug' in args) {
        args = { program: args.slug }
    }

    if (Array.isArray(args)) {
        args = {
            program: args[0],
        }
    }

    args = applyUrlDefaults(args)

    const parsedArgs = {
        program: typeof args.program === 'object'
        ? args.program.slug
        : args.program,
    }

    return prefill.definition.url
            .replace('{program}', parsedArgs.program.toString())
            .replace(/\/+$/, '') + queryParams(options)
}

/**
* @see \App\Http\Controllers\Api\CustomerPrefillController::prefill
* @see app/Http/Controllers/Api/CustomerPrefillController.php:17
* @route '/api/customer/programs/{program}/prefill'
*/
prefill.get = (args: { program: string | { slug: string } } | [program: string | { slug: string } ] | string | { slug: string }, options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: prefill.url(args, options),
    method: 'get',
})

/**
* @see \App\Http\Controllers\Api\CustomerPrefillController::prefill
* @see app/Http/Controllers/Api/CustomerPrefillController.php:17
* @route '/api/customer/programs/{program}/prefill'
*/
prefill.head = (args: { program: string | { slug: string } } | [program: string | { slug: string } ] | string | { slug: string }, options?: RouteQueryOptions): RouteDefinition<'head'> => ({
    url: prefill.url(args, options),
    method: 'head',
})

const programs = {
    prefill: Object.assign(prefill, prefill),
}

export default programs