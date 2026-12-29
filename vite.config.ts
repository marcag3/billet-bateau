import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sentryVitePlugin } from '@sentry/vite-plugin';
import { defineConfig, loadEnv } from 'vite';
import laravel from 'laravel-vite-plugin';
import { wayfinder } from '@laravel/vite-plugin-wayfinder';
import vue from '@vitejs/plugin-vue';
import { quasar, transformAssetUrls } from '@quasar/vite-plugin';
import { VitePWA } from 'vite-plugin-pwa';
import tailwindcss from '@tailwindcss/vite'

const projectDir = path.dirname(fileURLToPath(import.meta.url));

const wayfinderDisabled = process.env.VITEST === 'true' || process.env.DISABLE_WAYFINDER === 'true';

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, process.cwd(), '');
    const isVitest = mode === 'test' || process.env.VITEST === 'true';

    const sentryUploadEnabled = env.SENTRY_UPLOAD === 'true'
        && Boolean(env.SENTRY_AUTH_TOKEN)
        && Boolean(env.SENTRY_ORG)
        && Boolean(env.SENTRY_PROJECT);

    const appBuildId = env.VITE_SENTRY_RELEASE || 'local';

    return {
        define: {
            __APP_BUILD_ID__: JSON.stringify(appBuildId),
        },
        build: {
            sourcemap: sentryUploadEnabled ? 'hidden' : false,
        },
        resolve: {
            // TanStack DB must be a single module instance: collections are created from
            // `@tanstack/db` while live queries run through `@tanstack/vue-db`; without
            // dedupe Vite pre-bundles both and `instanceof CollectionImpl` fails.
            dedupe: ['@tanstack/db'],
            alias: isVitest
                ? {
                      leaflet: path.resolve(projectDir, 'resources/js/tests/mocks/leaflet.ts'),
                  }
                : {},
        },
        // PowerSync / WA-SQLite ship web workers + WASM; pre-bundling them breaks `db.init()` in dev (hangs forever).
        // https://github.com/vitejs/vite/issues/11672#issuecomment-1415820673
        // https://github.com/powersync-ja/powersync-js/blob/main/demos/example-vite/vite.config.ts
        optimizeDeps: {
            exclude: ['@powersync/web', '@journeyapps/wa-sqlite'],
        },
        plugins: [
            tailwindcss(),
            ...(wayfinderDisabled
                ? []
                : [
                      wayfinder(),
                  ]),
            // laravel-vite-plugin deletes public/hot on process exit; skip during Vitest so
            // `npm run test` does not remove the hot file while `npm run dev` is running.
            ...(isVitest
                ? []
                : [
                      laravel({
                          input: ['resources/js/public.main.ts', 'resources/js/app.main.ts'],
                          refresh: true,
                      }),
                  ]),
            vue({
                template: { transformAssetUrls },
            }),
            quasar(),
            VitePWA({
                strategies: 'injectManifest',
                srcDir: 'resources/js/service-worker',
                filename: 'app-sw.js',
                // service-worker/app-sw.ts → public/build/app-sw.js (scopes /app/ and /build/, via Service-Worker-Allowed).
                injectRegister: false,
                registerType: 'autoUpdate',
                scope: '/app/',
                manifestFilename: 'app.webmanifest',
                manifest: {
                    id: '/app/',
                    name: 'Billet Bateau App',
                    short_name: 'Billet',
                    description: 'Billet Bateau application shell',
                    start_url: '/app/',
                    scope: '/app/',
                    display: 'standalone',
                    background_color: '#02153D',
                    theme_color: '#02153D',
                    icons: [
                        {
                            src: '/icons/app-icon.svg',
                            sizes: 'any',
                            type: 'image/svg+xml',
                            purpose: 'any maskable',
                        },
                    ],
                },
                injectManifest: {
                    // No HTML: the service worker takes a page in place of a file for the one of a Wi-Fi, and would never install.
                    globPatterns: ['**/*.{js,css,ico,png,svg,webp,woff2,ttf,json,wasm}'],
                    // PowerSync / wa-sqlite ships multi-megabyte WASM bundles for the sync worker.
                    maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
                },
            }),
            ...(sentryUploadEnabled
                ? [
                      sentryVitePlugin({
                          org: env.SENTRY_ORG,
                          project: env.SENTRY_PROJECT,
                          authToken: env.SENTRY_AUTH_TOKEN,
                          release: {
                              name: env.VITE_SENTRY_RELEASE,
                          },
                          sourcemaps: {
                              assets: './public/build/**',
                              filesToDeleteAfterUpload: ['./public/build/**/*.map'],
                          },
                      }),
                  ]
                : []),
        ],
        worker: {
            format: 'es',
            // Vite builds the workers apart, without `plugins`. The plugin above sends their maps with the others, but
            // only of the scripts that hold a debug ID.
            plugins: () => sentryUploadEnabled
                ? [
                      sentryVitePlugin({
                          telemetry: false,
                          release: { inject: false, create: false, finalize: false },
                          sourcemaps: { upload: false },
                      }),
                  ]
                : [],
        },
        server: {
            watch: {
                ignored: ['**/storage/framework/views/**'],
            },
        },
        test: {
            // enable jest-like global test APIs
            globals: true,
            // show the logs of failing tests only
            silent: 'passed-only',
            // the checks of a commit run side by side, and a page that mounts in 1 s alone can then take over 5 s
            testTimeout: 15_000,
            // simulate DOM with happy-dom, and fail on the timers that outlive their test
            // (requires installing happy-dom as a peer dependency)
            environment: './resources/js/tests/late-timers.environment.ts',
            setupFiles: './resources/js/tests/setup.ts',
            include: ['resources/js/**/*.{test,spec}.{ts,js}'],
            env: {
                VITE_MEDIA_PUBLIC_BASE_URL: 'http://localhost:9000/app',
                // Far from UTC and from the programs, so that a use of the device's timezone fails a test.
                TZ: 'Asia/Tokyo',
            },
        },
    };
});
