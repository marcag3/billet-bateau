import { queryParams, type RouteQueryOptions, type RouteDefinition } from './../../../../wayfinder'
/**
* @see \App\Http\Controllers\Api\CustomerLinkController::send
* @see app/Http/Controllers/Api/CustomerLinkController.php:17
* @route '/api/customer/link'
*/
export const send = (options?: RouteQueryOptions): RouteDefinition<'post'> => ({
    url: send.url(options),
    method: 'post',
})

send.definition = {
    methods: ["post"],
    url: '/api/customer/link',
} satisfies RouteDefinition<["post"]>

/**
* @see \App\Http\Controllers\Api\CustomerLinkController::send
* @see app/Http/Controllers/Api/CustomerLinkController.php:17
* @route '/api/customer/link'
*/
send.url = (options?: RouteQueryOptions) => {
    return send.definition.url + queryParams(options)
}

/**
* @see \App\Http\Controllers\Api\CustomerLinkController::send
* @see app/Http/Controllers/Api/CustomerLinkController.php:17
* @route '/api/customer/link'
*/
send.post = (options?: RouteQueryOptions): RouteDefinition<'post'> => ({
    url: send.url(options),
    method: 'post',
})

/**
* @see \App\Http\Controllers\Api\CustomerLinkController::preview
* @see app/Http/Controllers/Api/CustomerLinkController.php:29
* @route '/api/customer/link/preview'
*/
export const preview = (options?: RouteQueryOptions): RouteDefinition<'post'> => ({
    url: preview.url(options),
    method: 'post',
})

preview.definition = {
    methods: ["post"],
    url: '/api/customer/link/preview',
} satisfies RouteDefinition<["post"]>

/**
* @see \App\Http\Controllers\Api\CustomerLinkController::preview
* @see app/Http/Controllers/Api/CustomerLinkController.php:29
* @route '/api/customer/link/preview'
*/
preview.url = (options?: RouteQueryOptions) => {
    return preview.definition.url + queryParams(options)
}

/**
* @see \App\Http\Controllers\Api\CustomerLinkController::preview
* @see app/Http/Controllers/Api/CustomerLinkController.php:29
* @route '/api/customer/link/preview'
*/
preview.post = (options?: RouteQueryOptions): RouteDefinition<'post'> => ({
    url: preview.url(options),
    method: 'post',
})

/**
* @see \App\Http\Controllers\Api\CustomerLinkController::use
* @see app/Http/Controllers/Api/CustomerLinkController.php:34
* @route '/api/customer/link/use'
*/
export const use = (options?: RouteQueryOptions): RouteDefinition<'post'> => ({
    url: use.url(options),
    method: 'post',
})

use.definition = {
    methods: ["post"],
    url: '/api/customer/link/use',
} satisfies RouteDefinition<["post"]>

/**
* @see \App\Http\Controllers\Api\CustomerLinkController::use
* @see app/Http/Controllers/Api/CustomerLinkController.php:34
* @route '/api/customer/link/use'
*/
use.url = (options?: RouteQueryOptions) => {
    return use.definition.url + queryParams(options)
}

/**
* @see \App\Http\Controllers\Api\CustomerLinkController::use
* @see app/Http/Controllers/Api/CustomerLinkController.php:34
* @route '/api/customer/link/use'
*/
use.post = (options?: RouteQueryOptions): RouteDefinition<'post'> => ({
    url: use.url(options),
    method: 'post',
})

const link = {
    send: Object.assign(send, send),
    preview: Object.assign(preview, preview),
    use: Object.assign(use, use),
}

export default link