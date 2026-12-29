import { queryParams, type RouteQueryOptions, type RouteDefinition, applyUrlDefaults } from './../../wayfinder'
/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/invite/{token}'
*/
export const invite = (args: { token: string | number } | [token: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: invite.url(args, options),
    method: 'get',
})

invite.definition = {
    methods: ["get","head"],
    url: '/app/invite/{token}',
} satisfies RouteDefinition<["get","head"]>

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/invite/{token}'
*/
invite.url = (args: { token: string | number } | [token: string | number ] | string | number, options?: RouteQueryOptions) => {
    if (typeof args === 'string' || typeof args === 'number') {
        args = { token: args }
    }

    if (Array.isArray(args)) {
        args = {
            token: args[0],
        }
    }

    args = applyUrlDefaults(args)

    const parsedArgs = {
        token: args.token,
    }

    return invite.definition.url
            .replace('{token}', parsedArgs.token.toString())
            .replace(/\/+$/, '') + queryParams(options)
}

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/invite/{token}'
*/
invite.get = (args: { token: string | number } | [token: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: invite.url(args, options),
    method: 'get',
})

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/invite/{token}'
*/
invite.head = (args: { token: string | number } | [token: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'head'> => ({
    url: invite.url(args, options),
    method: 'head',
})

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/confirm-email/{token}'
*/
export const confirmEmail = (args: { token: string | number } | [token: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: confirmEmail.url(args, options),
    method: 'get',
})

confirmEmail.definition = {
    methods: ["get","head"],
    url: '/app/confirm-email/{token}',
} satisfies RouteDefinition<["get","head"]>

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/confirm-email/{token}'
*/
confirmEmail.url = (args: { token: string | number } | [token: string | number ] | string | number, options?: RouteQueryOptions) => {
    if (typeof args === 'string' || typeof args === 'number') {
        args = { token: args }
    }

    if (Array.isArray(args)) {
        args = {
            token: args[0],
        }
    }

    args = applyUrlDefaults(args)

    const parsedArgs = {
        token: args.token,
    }

    return confirmEmail.definition.url
            .replace('{token}', parsedArgs.token.toString())
            .replace(/\/+$/, '') + queryParams(options)
}

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/confirm-email/{token}'
*/
confirmEmail.get = (args: { token: string | number } | [token: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: confirmEmail.url(args, options),
    method: 'get',
})

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/confirm-email/{token}'
*/
confirmEmail.head = (args: { token: string | number } | [token: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'head'> => ({
    url: confirmEmail.url(args, options),
    method: 'head',
})

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/setup'
*/
export const setup = (options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: setup.url(options),
    method: 'get',
})

setup.definition = {
    methods: ["get","head"],
    url: '/app/setup',
} satisfies RouteDefinition<["get","head"]>

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/setup'
*/
setup.url = (options?: RouteQueryOptions) => {
    return setup.definition.url + queryParams(options)
}

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/setup'
*/
setup.get = (options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: setup.url(options),
    method: 'get',
})

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/setup'
*/
setup.head = (options?: RouteQueryOptions): RouteDefinition<'head'> => ({
    url: setup.url(options),
    method: 'head',
})

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/login'
*/
export const login = (options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: login.url(options),
    method: 'get',
})

login.definition = {
    methods: ["get","head"],
    url: '/app/login',
} satisfies RouteDefinition<["get","head"]>

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/login'
*/
login.url = (options?: RouteQueryOptions) => {
    return login.definition.url + queryParams(options)
}

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/login'
*/
login.get = (options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: login.url(options),
    method: 'get',
})

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/login'
*/
login.head = (options?: RouteQueryOptions): RouteDefinition<'head'> => ({
    url: login.url(options),
    method: 'head',
})

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/forgot-password'
*/
export const forgotPassword = (options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: forgotPassword.url(options),
    method: 'get',
})

forgotPassword.definition = {
    methods: ["get","head"],
    url: '/app/forgot-password',
} satisfies RouteDefinition<["get","head"]>

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/forgot-password'
*/
forgotPassword.url = (options?: RouteQueryOptions) => {
    return forgotPassword.definition.url + queryParams(options)
}

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/forgot-password'
*/
forgotPassword.get = (options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: forgotPassword.url(options),
    method: 'get',
})

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/forgot-password'
*/
forgotPassword.head = (options?: RouteQueryOptions): RouteDefinition<'head'> => ({
    url: forgotPassword.url(options),
    method: 'head',
})

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/reset-password'
*/
export const resetPassword = (options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: resetPassword.url(options),
    method: 'get',
})

resetPassword.definition = {
    methods: ["get","head"],
    url: '/app/reset-password',
} satisfies RouteDefinition<["get","head"]>

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/reset-password'
*/
resetPassword.url = (options?: RouteQueryOptions) => {
    return resetPassword.definition.url + queryParams(options)
}

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/reset-password'
*/
resetPassword.get = (options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: resetPassword.url(options),
    method: 'get',
})

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/reset-password'
*/
resetPassword.head = (options?: RouteQueryOptions): RouteDefinition<'head'> => ({
    url: resetPassword.url(options),
    method: 'head',
})

const app = {
    invite: Object.assign(invite, invite),
    confirmEmail: Object.assign(confirmEmail, confirmEmail),
    setup: Object.assign(setup, setup),
    login: Object.assign(login, login),
    forgotPassword: Object.assign(forgotPassword, forgotPassword),
    resetPassword: Object.assign(resetPassword, resetPassword),
}

export default app