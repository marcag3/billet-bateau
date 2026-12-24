import eslint from '@eslint/js';
import pluginVue from 'eslint-plugin-vue';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import vueParser from 'vue-eslint-parser';

const idPattern = '/(^id|Id)$/';
const namePattern = '/(name|title)$/i';
const idFallback = `:matches(${[
    `[right.name=${idPattern}]`,
    `[right.property.name=${idPattern}]`,
    `[right.expression.property.name=${idPattern}]`,
    `[right.arguments.0.name=${idPattern}]`,
    `[right.arguments.0.property.name=${idPattern}]`,
    `[right.arguments.0.expression.property.name=${idPattern}]`,
].join(', ')})`;
const nameOrLookup = `:matches(${[
    `[left.name=${namePattern}]`,
    `[left.property.name=${namePattern}]`,
    `[left.expression.property.name=${namePattern}]`,
    '[left.callee.property.name="get"]',
    '[left.expression.callee.property.name="get"]',
].join(', ')})`;

const hasOption = (pattern) => `:has(> ObjectExpression:has(> Property[key.name=${pattern}]))`;
const withoutTimeZone = `:not(${hasOption('"timeZone"')})`;
const dateOptions = '/^(dateStyle|timeStyle|weekday|era|year|month|day|dayPeriod|hour|minute|second|timeZoneName)$/';
const deviceTimezoneMessage =
    'This uses the timezone of the device. Use `useProgramToday()` or `utilities/program-timezone-datetime.ts`, and UTC to calculate on a date without a time.';

const restrictedSyntax = [
    'error',
    {
        selector: `LogicalExpression[operator=/^(\\?\\?|\\|\\|)$/]${nameOrLookup}${idFallback}`,
        message: 'Do not show a technical id in place of a missing name or title. Show a neutral text instead.',
    },
    ...[
        'CallExpression[callee.property.name=/^[gs]et(Hours|Minutes|Date|Month|FullYear)$|^getDay$/]',
        `:matches(NewExpression, CallExpression)[callee.object.name="Intl"][callee.property.name="DateTimeFormat"]${withoutTimeZone}`,
        `CallExpression[callee.property.name=/^toLocale(Date|Time)String$/]${withoutTimeZone}`,
        // Numbers have `toLocaleString()` too: only a call that is clearly on a date counts.
        `CallExpression[callee.property.name="toLocaleString"]:matches([callee.object.callee.name="Date"], ${hasOption(dateOptions)})${withoutTimeZone}`,
        'ImportDeclaration[source.value="@timestamp-js/core"] > ImportSpecifier[imported.name="today"]',
    ].map((selector) => ({ selector, message: deviceTimezoneMessage })),
];

const bareStringsInTemplate = [
    'error',
    {
        // A text without a letter (`↕`, `!`, `24`) has nothing to translate.
        allowlist: ['/\\P{L}+/u'],
        // The rule does not merge this list with its default one, so the HTML attributes are repeated here.
        attributes: {
            '/.+/': [
                'title',
                'alt',
                'placeholder',
                'aria-label',
                'aria-placeholder',
                'aria-roledescription',
                'aria-valuetext',
                // Quasar props
                'label',
                'subtitle',
                'caption',
                'hint',
                'error-message',
                'prefix',
                'suffix',
                'no-data-label',
                'no-results-label',
                'loading-label',
                'rows-per-page-label',
            ],
        },
    },
];

export default tseslint.config(
    {
        ignores: ['vendor/**', 'public/build/**', 'node_modules/**'],
    },
    eslint.configs.recommended,
    ...tseslint.configs.recommended,
    ...pluginVue.configs['flat/essential'],
    {
        files: ['resources/js/**/*.{ts,vue}'],
        languageOptions: {
            parser: vueParser,
            parserOptions: {
                parser: tseslint.parser,
                extraFileExtensions: ['.vue'],
            },
            ecmaVersion: 2022,
            sourceType: 'module',
        },
    },
    {
        files: ['resources/js/**/*.ts', 'resources/js/**/*.vue'],
        languageOptions: {
            globals: { ...globals.browser },
        },
        rules: {
            'no-restricted-syntax': restrictedSyntax,
            // The core rule does not read Vue templates.
            'vue/no-restricted-syntax': restrictedSyntax,
            'vue/no-bare-strings-in-template': bareStringsInTemplate,
            '@typescript-eslint/no-unused-vars': [
                'error',
                {
                    argsIgnorePattern: '^_',
                    varsIgnorePattern: '^_',
                    caughtErrorsIgnorePattern: '^_',
                },
            ],
        },
    },
    {
        files: ['resources/js/service-worker/app-sw.ts'],
        rules: {
            '@typescript-eslint/ban-ts-comment': 'off',
        },
    },
);
