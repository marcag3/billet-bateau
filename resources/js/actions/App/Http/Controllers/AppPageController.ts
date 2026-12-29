import { queryParams, type RouteQueryOptions, type RouteDefinition, applyUrlDefaults, validateParameters } from './../../../../wayfinder'
/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/invite/{token}'
*/
const AppPageControllerfafc2ddbf8197b0c5f659e7b0a057336 = (args: { token: string | number } | [token: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: AppPageControllerfafc2ddbf8197b0c5f659e7b0a057336.url(args, options),
    method: 'get',
})

AppPageControllerfafc2ddbf8197b0c5f659e7b0a057336.definition = {
    methods: ["get","head"],
    url: '/app/invite/{token}',
} satisfies RouteDefinition<["get","head"]>

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/invite/{token}'
*/
AppPageControllerfafc2ddbf8197b0c5f659e7b0a057336.url = (args: { token: string | number } | [token: string | number ] | string | number, options?: RouteQueryOptions) => {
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

    return AppPageControllerfafc2ddbf8197b0c5f659e7b0a057336.definition.url
            .replace('{token}', parsedArgs.token.toString())
            .replace(/\/+$/, '') + queryParams(options)
}

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/invite/{token}'
*/
AppPageControllerfafc2ddbf8197b0c5f659e7b0a057336.get = (args: { token: string | number } | [token: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: AppPageControllerfafc2ddbf8197b0c5f659e7b0a057336.url(args, options),
    method: 'get',
})

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/invite/{token}'
*/
AppPageControllerfafc2ddbf8197b0c5f659e7b0a057336.head = (args: { token: string | number } | [token: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'head'> => ({
    url: AppPageControllerfafc2ddbf8197b0c5f659e7b0a057336.url(args, options),
    method: 'head',
})

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/confirm-email/{token}'
*/
const AppPageController0f6f7d1d24fd78b59b170ae5ee5ec20b = (args: { token: string | number } | [token: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: AppPageController0f6f7d1d24fd78b59b170ae5ee5ec20b.url(args, options),
    method: 'get',
})

AppPageController0f6f7d1d24fd78b59b170ae5ee5ec20b.definition = {
    methods: ["get","head"],
    url: '/app/confirm-email/{token}',
} satisfies RouteDefinition<["get","head"]>

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/confirm-email/{token}'
*/
AppPageController0f6f7d1d24fd78b59b170ae5ee5ec20b.url = (args: { token: string | number } | [token: string | number ] | string | number, options?: RouteQueryOptions) => {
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

    return AppPageController0f6f7d1d24fd78b59b170ae5ee5ec20b.definition.url
            .replace('{token}', parsedArgs.token.toString())
            .replace(/\/+$/, '') + queryParams(options)
}

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/confirm-email/{token}'
*/
AppPageController0f6f7d1d24fd78b59b170ae5ee5ec20b.get = (args: { token: string | number } | [token: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: AppPageController0f6f7d1d24fd78b59b170ae5ee5ec20b.url(args, options),
    method: 'get',
})

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/confirm-email/{token}'
*/
AppPageController0f6f7d1d24fd78b59b170ae5ee5ec20b.head = (args: { token: string | number } | [token: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'head'> => ({
    url: AppPageController0f6f7d1d24fd78b59b170ae5ee5ec20b.url(args, options),
    method: 'head',
})

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/setup'
*/
const AppPageController326749e7b3cb5d2890ec9cb7cd2ce855 = (options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: AppPageController326749e7b3cb5d2890ec9cb7cd2ce855.url(options),
    method: 'get',
})

AppPageController326749e7b3cb5d2890ec9cb7cd2ce855.definition = {
    methods: ["get","head"],
    url: '/app/setup',
} satisfies RouteDefinition<["get","head"]>

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/setup'
*/
AppPageController326749e7b3cb5d2890ec9cb7cd2ce855.url = (options?: RouteQueryOptions) => {
    return AppPageController326749e7b3cb5d2890ec9cb7cd2ce855.definition.url + queryParams(options)
}

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/setup'
*/
AppPageController326749e7b3cb5d2890ec9cb7cd2ce855.get = (options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: AppPageController326749e7b3cb5d2890ec9cb7cd2ce855.url(options),
    method: 'get',
})

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/setup'
*/
AppPageController326749e7b3cb5d2890ec9cb7cd2ce855.head = (options?: RouteQueryOptions): RouteDefinition<'head'> => ({
    url: AppPageController326749e7b3cb5d2890ec9cb7cd2ce855.url(options),
    method: 'head',
})

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/login'
*/
const AppPageController494ef0036cdb1452b17b342f33fd79c4 = (options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: AppPageController494ef0036cdb1452b17b342f33fd79c4.url(options),
    method: 'get',
})

AppPageController494ef0036cdb1452b17b342f33fd79c4.definition = {
    methods: ["get","head"],
    url: '/app/login',
} satisfies RouteDefinition<["get","head"]>

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/login'
*/
AppPageController494ef0036cdb1452b17b342f33fd79c4.url = (options?: RouteQueryOptions) => {
    return AppPageController494ef0036cdb1452b17b342f33fd79c4.definition.url + queryParams(options)
}

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/login'
*/
AppPageController494ef0036cdb1452b17b342f33fd79c4.get = (options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: AppPageController494ef0036cdb1452b17b342f33fd79c4.url(options),
    method: 'get',
})

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/login'
*/
AppPageController494ef0036cdb1452b17b342f33fd79c4.head = (options?: RouteQueryOptions): RouteDefinition<'head'> => ({
    url: AppPageController494ef0036cdb1452b17b342f33fd79c4.url(options),
    method: 'head',
})

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/forgot-password'
*/
const AppPageController061a44d8009c52c3bf79eb24f30b8b92 = (options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: AppPageController061a44d8009c52c3bf79eb24f30b8b92.url(options),
    method: 'get',
})

AppPageController061a44d8009c52c3bf79eb24f30b8b92.definition = {
    methods: ["get","head"],
    url: '/app/forgot-password',
} satisfies RouteDefinition<["get","head"]>

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/forgot-password'
*/
AppPageController061a44d8009c52c3bf79eb24f30b8b92.url = (options?: RouteQueryOptions) => {
    return AppPageController061a44d8009c52c3bf79eb24f30b8b92.definition.url + queryParams(options)
}

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/forgot-password'
*/
AppPageController061a44d8009c52c3bf79eb24f30b8b92.get = (options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: AppPageController061a44d8009c52c3bf79eb24f30b8b92.url(options),
    method: 'get',
})

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/forgot-password'
*/
AppPageController061a44d8009c52c3bf79eb24f30b8b92.head = (options?: RouteQueryOptions): RouteDefinition<'head'> => ({
    url: AppPageController061a44d8009c52c3bf79eb24f30b8b92.url(options),
    method: 'head',
})

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/reset-password'
*/
const AppPageControllerc7008195fceef4f28b7280adb8c453fc = (options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: AppPageControllerc7008195fceef4f28b7280adb8c453fc.url(options),
    method: 'get',
})

AppPageControllerc7008195fceef4f28b7280adb8c453fc.definition = {
    methods: ["get","head"],
    url: '/app/reset-password',
} satisfies RouteDefinition<["get","head"]>

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/reset-password'
*/
AppPageControllerc7008195fceef4f28b7280adb8c453fc.url = (options?: RouteQueryOptions) => {
    return AppPageControllerc7008195fceef4f28b7280adb8c453fc.definition.url + queryParams(options)
}

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/reset-password'
*/
AppPageControllerc7008195fceef4f28b7280adb8c453fc.get = (options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: AppPageControllerc7008195fceef4f28b7280adb8c453fc.url(options),
    method: 'get',
})

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/reset-password'
*/
AppPageControllerc7008195fceef4f28b7280adb8c453fc.head = (options?: RouteQueryOptions): RouteDefinition<'head'> => ({
    url: AppPageControllerc7008195fceef4f28b7280adb8c453fc.url(options),
    method: 'head',
})

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/{any?}'
*/
const AppPageController35f14c1b88196dcf3d1bdfdc12ad2736 = (args?: { any?: string | number } | [any: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: AppPageController35f14c1b88196dcf3d1bdfdc12ad2736.url(args, options),
    method: 'get',
})

AppPageController35f14c1b88196dcf3d1bdfdc12ad2736.definition = {
    methods: ["get","head"],
    url: '/app/{any?}',
} satisfies RouteDefinition<["get","head"]>

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/{any?}'
*/
AppPageController35f14c1b88196dcf3d1bdfdc12ad2736.url = (args?: { any?: string | number } | [any: string | number ] | string | number, options?: RouteQueryOptions) => {
    if (typeof args === 'string' || typeof args === 'number') {
        args = { any: args }
    }

    if (Array.isArray(args)) {
        args = {
            any: args[0],
        }
    }

    args = applyUrlDefaults(args)

    validateParameters(args, [
        "any",
    ])

    const parsedArgs = {
        any: args?.any,
    }

    return AppPageController35f14c1b88196dcf3d1bdfdc12ad2736.definition.url
            .replace('{any?}', parsedArgs.any?.toString() ?? '')
            .replace(/\/+$/, '') + queryParams(options)
}

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/{any?}'
*/
AppPageController35f14c1b88196dcf3d1bdfdc12ad2736.get = (args?: { any?: string | number } | [any: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'get'> => ({
    url: AppPageController35f14c1b88196dcf3d1bdfdc12ad2736.url(args, options),
    method: 'get',
})

/**
* @see \App\Http\Controllers\AppPageController::__invoke
* @see app/Http/Controllers/AppPageController.php:20
* @route '/app/{any?}'
*/
AppPageController35f14c1b88196dcf3d1bdfdc12ad2736.head = (args?: { any?: string | number } | [any: string | number ] | string | number, options?: RouteQueryOptions): RouteDefinition<'head'> => ({
    url: AppPageController35f14c1b88196dcf3d1bdfdc12ad2736.url(args, options),
    method: 'head',
})

/**
* Multiple routes resolve to \App\Http\Controllers\AppPageController::AppPageController, so this export is a
* dictionary keyed by URI rather than a callable, with the verbs prefixed where two routes share a URI.
* Call a specific route with `AppPageController['<key>'](...)`, or import the route by name from your
* generated `routes/` directory.
*/
const AppPageController = {
    '/app/invite/{token}': AppPageControllerfafc2ddbf8197b0c5f659e7b0a057336,
    '/app/confirm-email/{token}': AppPageController0f6f7d1d24fd78b59b170ae5ee5ec20b,
    '/app/setup': AppPageController326749e7b3cb5d2890ec9cb7cd2ce855,
    '/app/login': AppPageController494ef0036cdb1452b17b342f33fd79c4,
    '/app/forgot-password': AppPageController061a44d8009c52c3bf79eb24f30b8b92,
    '/app/reset-password': AppPageControllerc7008195fceef4f28b7280adb8c453fc,
    '/app/{any?}': AppPageController35f14c1b88196dcf3d1bdfdc12ad2736,
}

export default AppPageController