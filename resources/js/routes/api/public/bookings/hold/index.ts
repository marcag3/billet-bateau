import { queryParams, type RouteQueryOptions, type RouteDefinition } from './../../../../../wayfinder'
/**
* @see \App\Http\Controllers\Api\PublicBookingHoldController::show
* @see app/Http/Controllers/Api/PublicBookingHoldController.php:16
* @route '/api/public/bookings/hold'
*/
export const show = (options?: RouteQueryOptions): RouteDefinition<'post'> => ({
    url: show.url(options),
    method: 'post',
})

show.definition = {
    methods: ["post"],
    url: '/api/public/bookings/hold',
} satisfies RouteDefinition<["post"]>

/**
* @see \App\Http\Controllers\Api\PublicBookingHoldController::show
* @see app/Http/Controllers/Api/PublicBookingHoldController.php:16
* @route '/api/public/bookings/hold'
*/
show.url = (options?: RouteQueryOptions) => {
    return show.definition.url + queryParams(options)
}

/**
* @see \App\Http\Controllers\Api\PublicBookingHoldController::show
* @see app/Http/Controllers/Api/PublicBookingHoldController.php:16
* @route '/api/public/bookings/hold'
*/
show.post = (options?: RouteQueryOptions): RouteDefinition<'post'> => ({
    url: show.url(options),
    method: 'post',
})

/**
* @see \App\Http\Controllers\Api\PublicBookingHoldController::resend
* @see app/Http/Controllers/Api/PublicBookingHoldController.php:21
* @route '/api/public/bookings/hold/resend'
*/
export const resend = (options?: RouteQueryOptions): RouteDefinition<'post'> => ({
    url: resend.url(options),
    method: 'post',
})

resend.definition = {
    methods: ["post"],
    url: '/api/public/bookings/hold/resend',
} satisfies RouteDefinition<["post"]>

/**
* @see \App\Http\Controllers\Api\PublicBookingHoldController::resend
* @see app/Http/Controllers/Api/PublicBookingHoldController.php:21
* @route '/api/public/bookings/hold/resend'
*/
resend.url = (options?: RouteQueryOptions) => {
    return resend.definition.url + queryParams(options)
}

/**
* @see \App\Http\Controllers\Api\PublicBookingHoldController::resend
* @see app/Http/Controllers/Api/PublicBookingHoldController.php:21
* @route '/api/public/bookings/hold/resend'
*/
resend.post = (options?: RouteQueryOptions): RouteDefinition<'post'> => ({
    url: resend.url(options),
    method: 'post',
})

/**
* @see \App\Http\Controllers\Api\PublicBookingHoldController::email
* @see app/Http/Controllers/Api/PublicBookingHoldController.php:26
* @route '/api/public/bookings/hold/email'
*/
export const email = (options?: RouteQueryOptions): RouteDefinition<'post'> => ({
    url: email.url(options),
    method: 'post',
})

email.definition = {
    methods: ["post"],
    url: '/api/public/bookings/hold/email',
} satisfies RouteDefinition<["post"]>

/**
* @see \App\Http\Controllers\Api\PublicBookingHoldController::email
* @see app/Http/Controllers/Api/PublicBookingHoldController.php:26
* @route '/api/public/bookings/hold/email'
*/
email.url = (options?: RouteQueryOptions) => {
    return email.definition.url + queryParams(options)
}

/**
* @see \App\Http\Controllers\Api\PublicBookingHoldController::email
* @see app/Http/Controllers/Api/PublicBookingHoldController.php:26
* @route '/api/public/bookings/hold/email'
*/
email.post = (options?: RouteQueryOptions): RouteDefinition<'post'> => ({
    url: email.url(options),
    method: 'post',
})

const hold = {
    show: Object.assign(show, show),
    resend: Object.assign(resend, resend),
    email: Object.assign(email, email),
}

export default hold