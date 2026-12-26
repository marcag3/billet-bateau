import { queryParams, type RouteQueryOptions, type RouteDefinition } from './../../../../wayfinder'
/**
* @see \App\Http\Controllers\Api\CustomerSessionController::show
* @see app/Http/Controllers/Api/CustomerSessionController.php:13
* @route '/api/customer/session'
*/
export const show = (options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: show.url(options),
    method: 'get',
})

show.definition = {
    methods: ["get","head"],
    url: '/api/customer/session',
} satisfies RouteDefinition<["get","head"]>

/**
* @see \App\Http\Controllers\Api\CustomerSessionController::show
* @see app/Http/Controllers/Api/CustomerSessionController.php:13
* @route '/api/customer/session'
*/
show.url = (options?: RouteQueryOptions) => {
    return show.definition.url + queryParams(options)
}

/**
* @see \App\Http\Controllers\Api\CustomerSessionController::show
* @see app/Http/Controllers/Api/CustomerSessionController.php:13
* @route '/api/customer/session'
*/
show.get = (options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: show.url(options),
    method: 'get',
})

/**
* @see \App\Http\Controllers\Api\CustomerSessionController::show
* @see app/Http/Controllers/Api/CustomerSessionController.php:13
* @route '/api/customer/session'
*/
show.head = (options?: RouteQueryOptions): RouteDefinition<'head'> => ({
    url: show.url(options),
    method: 'head',
})

/**
* @see \App\Http\Controllers\Api\CustomerSessionController::destroy
* @see app/Http/Controllers/Api/CustomerSessionController.php:21
* @route '/api/customer/session'
*/
export const destroy = (options?: RouteQueryOptions): RouteDefinition<'delete'> => ({
    url: destroy.url(options),
    method: 'delete',
})

destroy.definition = {
    methods: ["delete"],
    url: '/api/customer/session',
} satisfies RouteDefinition<["delete"]>

/**
* @see \App\Http\Controllers\Api\CustomerSessionController::destroy
* @see app/Http/Controllers/Api/CustomerSessionController.php:21
* @route '/api/customer/session'
*/
destroy.url = (options?: RouteQueryOptions) => {
    return destroy.definition.url + queryParams(options)
}

/**
* @see \App\Http\Controllers\Api\CustomerSessionController::destroy
* @see app/Http/Controllers/Api/CustomerSessionController.php:21
* @route '/api/customer/session'
*/
destroy.delete = (options?: RouteQueryOptions): RouteDefinition<'delete'> => ({
    url: destroy.url(options),
    method: 'delete',
})

const session = {
    show: Object.assign(show, show),
    destroy: Object.assign(destroy, destroy),
}

export default session