import { queryParams, type RouteQueryOptions, type RouteDefinition } from './../../../../wayfinder'
/**
* @see \App\Http\Controllers\Auth\EmailChangeController::confirm
* @see app/Http/Controllers/Auth/EmailChangeController.php:12
* @route '/api/auth/email/confirm'
*/
export const confirm = (options?: RouteQueryOptions): RouteDefinition<'post'> => ({
    url: confirm.url(options),
    method: 'post',
})

confirm.definition = {
    methods: ["post"],
    url: '/api/auth/email/confirm',
} satisfies RouteDefinition<["post"]>

/**
* @see \App\Http\Controllers\Auth\EmailChangeController::confirm
* @see app/Http/Controllers/Auth/EmailChangeController.php:12
* @route '/api/auth/email/confirm'
*/
confirm.url = (options?: RouteQueryOptions) => {
    return confirm.definition.url + queryParams(options)
}

/**
* @see \App\Http\Controllers\Auth\EmailChangeController::confirm
* @see app/Http/Controllers/Auth/EmailChangeController.php:12
* @route '/api/auth/email/confirm'
*/
confirm.post = (options?: RouteQueryOptions): RouteDefinition<'post'> => ({
    url: confirm.url(options),
    method: 'post',
})

const email = {
    confirm: Object.assign(confirm, confirm),
}

export default email