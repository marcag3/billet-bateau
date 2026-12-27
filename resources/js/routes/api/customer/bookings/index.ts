import { queryParams, type RouteQueryOptions, type RouteDefinition, applyUrlDefaults } from './../../../../wayfinder'
/**
* @see \App\Http\Controllers\Api\CustomerBookingController::index
* @see app/Http/Controllers/Api/CustomerBookingController.php:27
* @route '/api/customer/bookings'
*/
export const index = (options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: index.url(options),
    method: 'get',
})

index.definition = {
    methods: ["get","head"],
    url: '/api/customer/bookings',
} satisfies RouteDefinition<["get","head"]>

/**
* @see \App\Http\Controllers\Api\CustomerBookingController::index
* @see app/Http/Controllers/Api/CustomerBookingController.php:27
* @route '/api/customer/bookings'
*/
index.url = (options?: RouteQueryOptions) => {
    return index.definition.url + queryParams(options)
}

/**
* @see \App\Http\Controllers\Api\CustomerBookingController::index
* @see app/Http/Controllers/Api/CustomerBookingController.php:27
* @route '/api/customer/bookings'
*/
index.get = (options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: index.url(options),
    method: 'get',
})

/**
* @see \App\Http\Controllers\Api\CustomerBookingController::index
* @see app/Http/Controllers/Api/CustomerBookingController.php:27
* @route '/api/customer/bookings'
*/
index.head = (options?: RouteQueryOptions): RouteDefinition<'head'> => ({
    url: index.url(options),
    method: 'head',
})

/**
* @see \App\Http\Controllers\Api\CustomerBookingController::trips
* @see app/Http/Controllers/Api/CustomerBookingController.php:41
* @route '/api/customer/bookings/{bookingId}/trips'
*/
export const trips = (args: { bookingId: string | number } | [bookingId: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: trips.url(args, options),
    method: 'get',
})

trips.definition = {
    methods: ["get","head"],
    url: '/api/customer/bookings/{bookingId}/trips',
} satisfies RouteDefinition<["get","head"]>

/**
* @see \App\Http\Controllers\Api\CustomerBookingController::trips
* @see app/Http/Controllers/Api/CustomerBookingController.php:41
* @route '/api/customer/bookings/{bookingId}/trips'
*/
trips.url = (args: { bookingId: string | number } | [bookingId: string | number ] | string | number, options?: RouteQueryOptions) => {
    if (typeof args === 'string' || typeof args === 'number') {
        args = { bookingId: args }
    }

    if (Array.isArray(args)) {
        args = {
            bookingId: args[0],
        }
    }

    args = applyUrlDefaults(args)

    const parsedArgs = {
        bookingId: args.bookingId,
    }

    return trips.definition.url
            .replace('{bookingId}', parsedArgs.bookingId.toString())
            .replace(/\/+$/, '') + queryParams(options)
}

/**
* @see \App\Http\Controllers\Api\CustomerBookingController::trips
* @see app/Http/Controllers/Api/CustomerBookingController.php:41
* @route '/api/customer/bookings/{bookingId}/trips'
*/
trips.get = (args: { bookingId: string | number } | [bookingId: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: trips.url(args, options),
    method: 'get',
})

/**
* @see \App\Http\Controllers\Api\CustomerBookingController::trips
* @see app/Http/Controllers/Api/CustomerBookingController.php:41
* @route '/api/customer/bookings/{bookingId}/trips'
*/
trips.head = (args: { bookingId: string | number } | [bookingId: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'head'> => ({
    url: trips.url(args, options),
    method: 'head',
})

/**
* @see \App\Http\Controllers\Api\CustomerBookingController::changeTrip
* @see app/Http/Controllers/Api/CustomerBookingController.php:63
* @route '/api/customer/bookings/{bookingId}/trip'
*/
export const changeTrip = (args: { bookingId: string | number } | [bookingId: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'patch'> => ({
    url: changeTrip.url(args, options),
    method: 'patch',
})

changeTrip.definition = {
    methods: ["patch"],
    url: '/api/customer/bookings/{bookingId}/trip',
} satisfies RouteDefinition<["patch"]>

/**
* @see \App\Http\Controllers\Api\CustomerBookingController::changeTrip
* @see app/Http/Controllers/Api/CustomerBookingController.php:63
* @route '/api/customer/bookings/{bookingId}/trip'
*/
changeTrip.url = (args: { bookingId: string | number } | [bookingId: string | number ] | string | number, options?: RouteQueryOptions) => {
    if (typeof args === 'string' || typeof args === 'number') {
        args = { bookingId: args }
    }

    if (Array.isArray(args)) {
        args = {
            bookingId: args[0],
        }
    }

    args = applyUrlDefaults(args)

    const parsedArgs = {
        bookingId: args.bookingId,
    }

    return changeTrip.definition.url
            .replace('{bookingId}', parsedArgs.bookingId.toString())
            .replace(/\/+$/, '') + queryParams(options)
}

/**
* @see \App\Http\Controllers\Api\CustomerBookingController::changeTrip
* @see app/Http/Controllers/Api/CustomerBookingController.php:63
* @route '/api/customer/bookings/{bookingId}/trip'
*/
changeTrip.patch = (args: { bookingId: string | number } | [bookingId: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'patch'> => ({
    url: changeTrip.url(args, options),
    method: 'patch',
})

/**
* @see \App\Http\Controllers\Api\CustomerBookingController::reduce
* @see app/Http/Controllers/Api/CustomerBookingController.php:73
* @route '/api/customer/bookings/{bookingId}/tickets'
*/
export const reduce = (args: { bookingId: string | number } | [bookingId: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'patch'> => ({
    url: reduce.url(args, options),
    method: 'patch',
})

reduce.definition = {
    methods: ["patch"],
    url: '/api/customer/bookings/{bookingId}/tickets',
} satisfies RouteDefinition<["patch"]>

/**
* @see \App\Http\Controllers\Api\CustomerBookingController::reduce
* @see app/Http/Controllers/Api/CustomerBookingController.php:73
* @route '/api/customer/bookings/{bookingId}/tickets'
*/
reduce.url = (args: { bookingId: string | number } | [bookingId: string | number ] | string | number, options?: RouteQueryOptions) => {
    if (typeof args === 'string' || typeof args === 'number') {
        args = { bookingId: args }
    }

    if (Array.isArray(args)) {
        args = {
            bookingId: args[0],
        }
    }

    args = applyUrlDefaults(args)

    const parsedArgs = {
        bookingId: args.bookingId,
    }

    return reduce.definition.url
            .replace('{bookingId}', parsedArgs.bookingId.toString())
            .replace(/\/+$/, '') + queryParams(options)
}

/**
* @see \App\Http\Controllers\Api\CustomerBookingController::reduce
* @see app/Http/Controllers/Api/CustomerBookingController.php:73
* @route '/api/customer/bookings/{bookingId}/tickets'
*/
reduce.patch = (args: { bookingId: string | number } | [bookingId: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'patch'> => ({
    url: reduce.url(args, options),
    method: 'patch',
})

/**
* @see \App\Http\Controllers\Api\CustomerBookingController::confirm
* @see app/Http/Controllers/Api/CustomerBookingController.php:86
* @route '/api/customer/bookings/{bookingId}/confirm'
*/
export const confirm = (args: { bookingId: string | number } | [bookingId: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'post'> => ({
    url: confirm.url(args, options),
    method: 'post',
})

confirm.definition = {
    methods: ["post"],
    url: '/api/customer/bookings/{bookingId}/confirm',
} satisfies RouteDefinition<["post"]>

/**
* @see \App\Http\Controllers\Api\CustomerBookingController::confirm
* @see app/Http/Controllers/Api/CustomerBookingController.php:86
* @route '/api/customer/bookings/{bookingId}/confirm'
*/
confirm.url = (args: { bookingId: string | number } | [bookingId: string | number ] | string | number, options?: RouteQueryOptions) => {
    if (typeof args === 'string' || typeof args === 'number') {
        args = { bookingId: args }
    }

    if (Array.isArray(args)) {
        args = {
            bookingId: args[0],
        }
    }

    args = applyUrlDefaults(args)

    const parsedArgs = {
        bookingId: args.bookingId,
    }

    return confirm.definition.url
            .replace('{bookingId}', parsedArgs.bookingId.toString())
            .replace(/\/+$/, '') + queryParams(options)
}

/**
* @see \App\Http\Controllers\Api\CustomerBookingController::confirm
* @see app/Http/Controllers/Api/CustomerBookingController.php:86
* @route '/api/customer/bookings/{bookingId}/confirm'
*/
confirm.post = (args: { bookingId: string | number } | [bookingId: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'post'> => ({
    url: confirm.url(args, options),
    method: 'post',
})

/**
* @see \App\Http\Controllers\Api\CustomerBookingController::cancel
* @see app/Http/Controllers/Api/CustomerBookingController.php:96
* @route '/api/customer/bookings/{bookingId}'
*/
export const cancel = (args: { bookingId: string | number } | [bookingId: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'delete'> => ({
    url: cancel.url(args, options),
    method: 'delete',
})

cancel.definition = {
    methods: ["delete"],
    url: '/api/customer/bookings/{bookingId}',
} satisfies RouteDefinition<["delete"]>

/**
* @see \App\Http\Controllers\Api\CustomerBookingController::cancel
* @see app/Http/Controllers/Api/CustomerBookingController.php:96
* @route '/api/customer/bookings/{bookingId}'
*/
cancel.url = (args: { bookingId: string | number } | [bookingId: string | number ] | string | number, options?: RouteQueryOptions) => {
    if (typeof args === 'string' || typeof args === 'number') {
        args = { bookingId: args }
    }

    if (Array.isArray(args)) {
        args = {
            bookingId: args[0],
        }
    }

    args = applyUrlDefaults(args)

    const parsedArgs = {
        bookingId: args.bookingId,
    }

    return cancel.definition.url
            .replace('{bookingId}', parsedArgs.bookingId.toString())
            .replace(/\/+$/, '') + queryParams(options)
}

/**
* @see \App\Http\Controllers\Api\CustomerBookingController::cancel
* @see app/Http/Controllers/Api/CustomerBookingController.php:96
* @route '/api/customer/bookings/{bookingId}'
*/
cancel.delete = (args: { bookingId: string | number } | [bookingId: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'delete'> => ({
    url: cancel.url(args, options),
    method: 'delete',
})

const bookings = {
    index: Object.assign(index, index),
    trips: Object.assign(trips, trips),
    changeTrip: Object.assign(changeTrip, changeTrip),
    reduce: Object.assign(reduce, reduce),
    confirm: Object.assign(confirm, confirm),
    cancel: Object.assign(cancel, cancel),
}

export default bookings