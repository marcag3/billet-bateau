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

const testContextSyntax = {
    selector: 'Property[key.name="getAppPowerSyncContext"] > ArrowFunctionExpression:not([body.callee.name="powerSyncContext"])',
    message: 'Give the context to `powerSyncContext()` of `tests/mocks/powersync-context.ts`, which adds what the app reads and the test does not set.',
};

const restrictedSyntax = [
    'error',
    {
        selector: 'Property[key.name="onOk"] > ArrowFunctionExpression > UnaryExpression[operator="void"]',
        message: 'The confirmation gives the focus back once the action is over: return its promise.',
    },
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
    {
        selector:
            'ExpressionStatement > CallExpression[callee.property.name=/^(insert|update|delete)$/]:matches([callee.object.name=/[cC]ol(lection)?$/], [callee.object.property.name=/[cC]ol(lection)?$/])',
        message: 'The write may still fail on this device, and the page would announce a success. Use `await writeLocally()`.',
    },
    {
        selector: 'ExpressionStatement > CallExpression[callee.name=/^write(Locally|Together)$/]',
        message: 'The write may still fail on this device, and nobody would know. Await it.',
    },
    {
        selector: 'CallExpression[callee.name=/^watch(Effect)?$/] CallExpression[callee.name="resetForm"]',
        message: 'A sync that changes the watched row then erases what is typed. Fill the form with `useSavedValues()`.',
    },
    {
        selector:
            'CallExpression[callee.property.name=/^(where|orderBy|select|groupBy|having|join|(left|right|inner|full)Join)$/] > ArrowFunctionExpression > ObjectPattern[typeAnnotation]',
        message: 'This type hides the real one, so TypeScript misses a wrong alias or column. Remove it: the query gives the type.',
    },
    {
        // A text built elsewhere, such as `t('…')`, or a class that gives a translated one to `Error`.
        selector: [
            'NewExpression[callee.name=/^(Error|TypeError|RangeError)$/][arguments.length>0]:not([arguments.0.type=/^(Literal|TemplateLiteral)$/])',
            'ClassDeclaration[superClass.name="Error"] CallExpression[callee.type="Super"] CallExpression[callee.name=/^(t|translate)$/]',
        ].join(', '),
        message: 'People would read a general sentence in place of this one. Use `UserFacingError` for a text in their language, and write the others here, in English.',
    },
];

const followsRow = '[callee.name=/^use(SavedValues|FollowedRow)$/]';
const changesOfSyntax = {
    selector: `VariableDeclarator[init.type="CallExpression"]:not(:has(ObjectPattern > Property[key.name="changesOf"])) > CallExpression${followsRow}, ExpressionStatement > CallExpression${followsRow}`,
    message: 'Take `changesOf` too, and save only what it gives: the other fields may be older than the row, and would undo what another device changed.',
};
/** The name of the value does not say whether a form gave it. Only a constant and the image that was just sent are sure. */
const writtenRowSyntax = {
    selector: [
        'CallExpression[callee.property.name="update"] AssignmentExpression[left.type="MemberExpression"]:not([right.type="Literal"], [left.property.name=/^banner_/])',
        'CallExpression[callee.property.name="update"] CallExpression[callee.object.name="Object"][callee.property.name="assign"]',
    ].join(', '),
    message: 'A field that nobody changed may be older than the row, and would undo what another device changed. Use `applyChanges()` with `changesOf()`.',
};
/** What staff do with a button, not with a form. The functions that save a form take `FormChanges` there. */
const actionsOfStaff = ['resources/js/composables/{useBookingAdminCrud,useControlVoyageAdminOps,useManifest}.ts'];

const searchSyntax = {
    selector:
        'CallExpression[callee.property.name=/^(includes|startsWith|indexOf|search|match)$/][callee.object.callee.property.name=/^to(Locale)?LowerCase$/]',
    message: 'People search without accents (« etats » for « États-Unis »). Use `filterRowsBySearch()` or `foldForSearch()` of `utilities/text-search.ts`.',
};

const loadedRowsSyntax = {
    // `value` as a property: a plain variable named `value` holds something else than a collection.
    selector:
        'MemberExpression[property.name="toArray"]:matches([object.property.name="value"], [object.expression.property.name="value"])',
    message: 'This reads the rows loaded so far, which may be none, and the count is then wrong. Use `await ….toArrayWhenReady()`.',
};

// The rows of a computed or of a query, or those of a collection that did not load.
const unloadedRowsSyntax = {
    selector:
        'LogicalExpression[operator=/^(\\?\\?|\\|\\|)$/][right.type="ArrayExpression"][right.elements.length=0]:matches([left.property.name="value"], [left.expression.property.name="value"], [left.callee.property.name="toArrayWhenReady"], [left.expression.callee.property.name="toArrayWhenReady"])',
    message: 'Rows that are not loaded then look like an empty list. Pass `null` on, or use `rowsSoFar()` of `powersync/live-query-casts.ts` where its comment allows it.',
};

// The number of `passengers`, `card.passengers` or `passengers.value`, filtered or not.
const passengerRows = ['name', 'property.name', 'object.name', 'object.property.name'].flatMap((path) =>
    ['object', 'object.callee.object'].map((counted) => `[${counted}.${path}=/^(passengers|passengerRows|passengersRaw)$/]`),
);
const countedRowsSyntax = {
    selector: `MemberExpression[property.name="length"]:matches(${passengerRows.join(', ')})`,
    message: 'Two devices offline may board the same guest: these rows are more than the people. Count `boardedPeople()` of `utilities/boarded-people.ts`.',
};

const localWriteSyntax = {
    selector: 'Identifier[name="isPersisted"]',
    message: 'Write with `writeLocally()` of `powersync/local-writes.ts`: it also says when the data is not ready.',
};

const announcedChangeSyntax = {
    // Another color than the one of the type counts too, but only in a notification: icons and chips are green as well.
    selector: [
        'Property[key.name="type"] > Literal[value="positive"]',
        'CallExpression:matches([callee.name="notify"], [callee.property.name="notify"], [callee.object.name="Notify"]) Property[key.name="color"] > Literal[value="positive"]',
    ].join(', '),
    message: 'The server may still refuse this change. Tell what becomes of it with `useChangeAnnouncement()`, or with `useNotifyAsyncAction()` when the server has already answered.',
};

// By its name, or under any name when it is tested with `instanceof`. The rules do not know the types.
const errorName = '/^(e|err|cause|reason|failure)$|[eE]rror$/';
const shownErrorSyntax = {
    selector: [
        `MemberExpression[property.name="message"]:matches([object.name=${errorName}], [object.property.name=${errorName}], [object.expression.name=${errorName}])`,
        `VariableDeclarator[init.name=${errorName}] > ObjectPattern > Property[key.name="message"]`,
        'ConditionalExpression:matches([test.operator="instanceof"], [test.left.operator="instanceof"]) > MemberExpression.consequent[property.name="message"]',
    ].join(', '),
    message: 'This may be a text for us: the one of the browser without a network (« Failed to fetch »), or of the server when it breaks down (« Server Error »). Use `describeError()`.',
};

// A text with a letter, alone or as one side of `a ? b : c`, `a ?? b` or `a + b`. `t('…')` is a call, so it passes.
const writtenText = ':matches(Literal[value=/\\p{L}/u], TemplateLiteral:has(> TemplateElement[value.raw=/\\p{L}/u]))';
const textBranch = ':matches(ConditionalExpression, LogicalExpression, BinaryExpression[operator="+"])';
const writtenIn = (parent) => `${parent} > ${writtenText}, ${parent} > ${textBranch} > ${writtenText}`;

const writtenErrorSyntax = {
    selector: [
        // `describeError()` shows the text of these classes only.
        'NewExpression[callee.name=/^(UserFacing|JsonRequest)Error$/]',
        'CallExpression[callee.name=/^(notify|set)\\w*Error$/]',
        'Property[key.name=/^(message|caption)$/]',
        'AssignmentExpression[left.object.name=/[eE]rror(Message)?$/][left.property.name="value"]',
    ]
        .map(writtenIn)
        .join(', '),
    message: 'People may read this error, in the language of the app: use `t()` or `translate()`. If only we read it, throw an `Error`.',
};

// Called at that moment. `() => t('…')` is a function, so it passes.
const translatedText = 'CallExpression[callee.name=/^(t|translate|describeError)$/]';
const keptValue = 'AssignmentExpression[left.property.name="value"]';
const keptTextSyntax = {
    selector: [
        `${keptValue} > ${translatedText}.right`,
        `${keptValue} > :matches(ConditionalExpression, LogicalExpression).right > ${translatedText}`,
        `CallExpression[callee.name=/^(ref|shallowRef)$/] > ${translatedText}`,
    ].join(', '),
    message: 'This text stays in the old language when people change it. Keep how to say it with `useSentence()`, or use `computed()`.',
};

const storeTextSyntax = {
    selector: translatedText,
    message: 'A store keeps what happened, and the page says it: a text would stay in the old language when people change it.',
};

const schemaMadeOnceSyntax = {
    selector: 'CallExpression[callee.name=/^create\\w*Schema$/]:not(CallExpression[callee.name="computed"] CallExpression)',
    message: 'The errors of the form then stay in the old language when people change it. Make the schema in a `computed()`.',
};

const setErrorsSyntax = {
    selector: 'CallExpression[callee.name="setErrors"]',
    message: 'vee-validate loses this error when another field or the language changes. Give it to `createQuasarFieldBinder()` as `RefusedFields`.',
};

const signedInSyntax = {
    selector: 'CallExpression[callee.property.name="markAuthenticated"]',
    message: 'Someone else may have signed in from another tab before this answer: it does not say who is signed in. Use `updateAccount()` for a change of the account.',
};

const unionSyntax = {
    selector: 'CallExpression[callee.object.name="z"][callee.property.name=/^(union|discriminatedUnion|xor)$/], CallExpression[callee.property.name="or"]',
    message: 'In a form, the error of a union crashes vee-validate, and people see no message. Use `.nullable()`, or a helper of `validation/zod-fields.ts`.',
};

const trimmedStringSyntax = {
    selector: 'CallExpression[callee.property.name="trim"][callee.object.callee.object.name="z"]',
    message: 'This leaves the invisible characters of a pasted text. Use `zTrimmedString()` of `validation/zod-fields.ts`.',
};

const zodRule = 'CallExpression:not([callee.object.name="Math"])';
const ruleWithoutMessageSyntax = {
    selector: [
        `${zodRule}[callee.property.name=/^(min|max|length|gte?|lte?|multipleOf|regex)$/][arguments.length=1]`,
        `${zodRule}[callee.property.name=/^(int|positive|negative|nonpositive|nonnegative|nonempty)$/][arguments.length=0]`,
        // Only on `z`: the routes of Wayfinder have a `url()` too.
        'CallExpression[callee.object.name="z"][callee.property.name=/^(email|url|uuid|ulid)$/][arguments.length=0]',
        `${zodRule}[callee.property.name="refine"][arguments.length=1]`,
        writtenIn(`${zodRule}[callee.property.name=/^(min|max|length|gte?|lte?|multipleOf|regex|int|email|refine)$/]`),
    ].join(', '),
    message: 'People read this message at the field, and without one the English text of zod. Give one from `t()`.',
};

// `cancelled` and `ready` are also words of bookings and of loading, so only the names that departures alone have count.
const voyageStatusSyntax = {
    selector: 'BinaryExpression[operator=/^[!=]==?$/]:matches([left.value=/^(underway|completed)$/], [right.value=/^(underway|completed)$/])',
    message: 'The rules on the status of a departure are in `utilities/trip-voyage.ts`. Use `canDoVoyageAction()`, `voyageActionBlock()` or `hasDeparted()`.',
};

const cancelledBookingSyntax = {
    selector: 'BinaryExpression[operator=/^[!=]==?$/]:matches([left.property.name="deleted_at"], [right.property.name="deleted_at"])',
    message: 'Whether a booking is cancelled is decided once, in `utilities/booking-actions.ts`. Use `isBookingCancelled()`.',
};

// `Literal` and `TemplateElement` are the texts inside a bound attribute, such as `:class="isDark && '…'"`.
const inTemplateAttribute = (pattern, name) => {
    const plain = name ? `[key.name="${name}"]` : '';
    const bound = name ? `[key.argument.name="${name}"]` : '';

    return [
        `VAttribute[directive=false]${plain} > VLiteral[value=${pattern}]`,
        `VAttribute[directive=true]${bound} Literal[value=${pattern}]`,
        `VAttribute[directive=true]${bound} TemplateElement[value.raw=${pattern}]`,
    ].join(', ');
};

// Lookaheads for a class attribute. A variant such as `sm:flex` is not the `flex` class that Quasar styles, and
// `!flex-nowrap` wins over Quasar.
const withClass = (name) => `(?=.*(?<![\\w:-])${name}(?![\\w-]))`;
const withClassOrVariant = (name) => `(?=.*(?<![\\w!-])${name}(?![\\w-]))`;
const withoutClass = (name) => `(?!.*(?<![\\w:-])${name}(?![\\w-]))`;
const verticalMargin = '(?<![\\w!-])-?m[ytb]?-(?!\\S*!)';
const padding = '(?<![\\w!-])p[abtxylrse]?-(?!\\S*!)';

const withAttribute = (pattern) =>
    `:has(> VAttribute[directive=false][key.name=${pattern}], > VAttribute[directive=true][key.name.name="bind"][key.argument.name=${pattern}])`;
// These children of a button add nothing to its name.
const withContent = ':has(> VText[value=/\\S/], > VExpressionContainer, > VElement:not([name=/^q-(badge|menu|popup-proxy|tooltip)$/]))';
// `:has()` only takes one `>`, so each level has its own.
const clickableItem = `VElement[name="q-item"]:has(> VStartTag${withAttribute('/^(clickable|to|href)$/')})`;

const restrictedTemplateSyntax = [
    {
        selector: inTemplateAttribute('/#[0-9a-f]{6}|\\b(rgb|hsl)a?\\(/i'),
        message: 'Do not hardcode a color. Use a Quasar or Tailwind color, or a variable of `resources/css/tokens.css`.',
    },
    {
        selector: inTemplateAttribute('/^number$/', 'type'),
        message: 'A browser can turn « 2,5 » into 25 in such a field. Use `AppWholeNumberField`.',
    },
    {
        selector: `VStartTag${withAttribute('"maxlength"')}`,
        message: 'The browser cuts a text pasted here without saying so. Use `AppLimitedInput`, or a rule with `common.tooLong`.',
    },
    {
        selector: 'VAttribute[directive=true][key.argument.name=/^disabled?$/] MemberExpression[property.name="valid"]',
        message: 'A grey button does not say what to correct. Leave it enabled: `AppForm` goes to the first field to correct.',
    },
    {
        selector: 'VElement[name=/^(q-?form|form)$/]',
        message: 'The browser then shows its own errors, one at a time, and nobody goes to the field to correct. Use `AppForm`.',
    },
    {
        // The parser gives `mapOptions` in lower case.
        selector: `VElement[name=/^q-?select$/] > VStartTag${withAttribute('/^(use-?chips|map-?options)$/')}`,
        message: 'Quasar shows the id of a chosen row that is not among the options, because it loads or is gone. Use `AppSingleSelect` or `AppMultiSelect`.',
    },
    {
        selector: `VElement[name=/^(q-?btn|button)$/] > VStartTag :matches(${inTemplateAttribute('/^submit$/', 'type')})`,
        message: 'Use `AppSubmitButton`: it shows that the form is sent, and keeps the focus meanwhile.',
    },
    {
        selector: inTemplateAttribute('/^(secondary|red)/', 'color'),
        message: 'Red is kept for destructive actions and errors: use `color="negative"` for them, another color for the rest.',
    },
    {
        selector: inTemplateAttribute('/\\btext-grey(-[1-8])?(?![\\w-])/', 'class'),
        message: 'This grey is too pale to be read on the page background. Use `text-grey-9`.',
    },
    {
        selector: `VElement[name="q-icon"] > VStartTag :matches(${inTemplateAttribute('/^(grey(-[1-6])?|amber(-\\d+)?|warning)$/', 'color')})`,
        message: 'This color is too pale for an icon on white. Use `grey-7`, or `orange-10` for a warning.',
    },
    {
        selector: inTemplateAttribute(`/^${withClass('flex')}(?=.*:flex-col(?![\\w-]))${withoutClass('(flex-col|no-wrap)')}/s`, 'class'),
        message: 'Quasar makes `flex` wrap, and `app.css` only corrects the columns of every size: this one can push its content off the screen. Add `no-wrap`.',
    },
    {
        selector: inTemplateAttribute(`/^${withClass('(flex|row|column)')}${withClassOrVariant('flex-nowrap')}/s`, 'class'),
        message: '`flex-nowrap` does nothing here: the `flex-wrap` of Quasar wins. Use `no-wrap` from Quasar.',
    },
    {
        selector: `VElement[name="p"] > VStartTag :matches(${inTemplateAttribute(`/${verticalMargin}/`, 'class')})`,
        message: 'This margin does nothing: the `p { margin: 0 0 16px }` of Quasar wins. Add `!` (`mb-2!`), or remove the class.',
    },
    {
        selector: `VElement[name=/^q-(card-section|card-actions|item|banner|toolbar)$/] > VStartTag :matches(${inTemplateAttribute(`/${padding}/`, 'class')})`,
        message: 'This padding does nothing: the one of the Quasar component wins. Add `!` (`pb-0!`), or remove the class.',
    },
    {
        selector: inTemplateAttribute('/\\[&(\\[[^\\]\\s]*\\]|[^\\]\\s])*__/', 'class'),
        message: 'Tailwind reads each `_` as a space here, so this class styles nothing. Write `\\_\\_`, or remove the class.',
    },
    {
        selector: `VElement[name="q-icon"] > VStartTag > :matches(${[
            'VAttribute[directive=false][key.name=/^(aria-label|role)$/]',
            'VAttribute[directive=true][key.name.name="bind"][key.argument.name=/^(aria-label|role)$/]',
        ].join(', ')})`,
        message: 'Quasar hides every icon from screen readers, so this is never read. Add a `sr-only` text next to the icon.',
    },
    {
        selector: `VElement[name=/^q-?dialog$/] > VStartTag:not(:has(> ${[
            'VAttribute[directive=false][key.name=/^aria-label(ledby)?$/]',
            'VAttribute[directive=true][key.name.name="bind"][key.argument.name=/^aria-label(ledby)?$/]',
        ].join(', > ')}))`,
        message: 'A screen reader announces a dialog by its name. Give its title an `id` for `aria-labelledby`, or add an `aria-label`.',
    },
    {
        selector: `VElement[name="q-dialog"] > VStartTag${withAttribute('/^(persistent|no-esc-dismiss)$/')}`,
        message: 'Escape has to close every dialog. Use `AppFormDialog`, which asks before it loses changes.',
    },
    {
        // Quasar styles `.q-dialog__inner > div`. The slot is the one of `AppFormDialog`, whose content is checked where it is used.
        selector: ['> VElement:not([name=/^(q-?card|div|slot)$/])', `> VElement[name=/^q-?card$/]:has(> VStartTag${withAttribute('"tag"')})`]
            .map((content) => `VElement[name=/^(q-?dialog|app-?form-?dialog)$/] ${content}`)
            .join(', '),
        message: 'Quasar only lets people tap a `div` placed directly in a dialog: a tap goes through anything else, and closes it. Put a `q-card` without `tag` here, and the rest inside.',
    },
    {
        selector: `VElement[name="q-btn"]:not(${withContent}) > VStartTag${withAttribute('"icon"')}:not(${withAttribute('/^(label|aria-label)$/')})`,
        message: 'A screen reader announces this button without a name. Add an `aria-label`, such as `common.actionNamed` for a button of a row.',
    },
    {
        selector: `${clickableItem} VElement[name=/^(q-btn|q-btn-dropdown|button|a|router-link)$/]`,
        message: 'A button or a link inside another one cannot be reached by every screen reader. Put it next to the item, or use `AppEntityListItem`.',
    },
    {
        selector: `VElement[name="q-list"]:not(:has(> VStartTag${withAttribute('/^(role|tag)$/')})) ${clickableItem}`,
        message: 'A list may only hold list items, not buttons or links. Use `tag="ul"` with each item in a `<li>`, or `role="none"`.',
    },
    {
        selector: `VElement[name="q-img"]${withContent}`,
        message: 'Quasar shows this content only once the image is loaded, so nobody reads it without network. Use `AppCaptionedImage`.',
    },
    {
        // `@click.stop` without a handler does nothing by itself, so it passes.
        selector: [
            'VElement[name=/^(div|span|li|p|td|tr|img|q-img|q-card|q-card-section|q-item-section|q-item-label)$/]',
            'VStartTag:not(:has(> VAttribute[key.name="role"]))',
            'VAttribute[directive=true][key.name.name="on"][key.argument.name="click"][value!=null]',
        ].join(' > '),
        message: 'A keyboard cannot reach this click. Use a button or a link, or add `role="button"`, `tabindex="0"` and the Enter and Space keys.',
    },
];

const quasarDialogs = [{ object: '$q', property: 'dialog' }, { object: 'Dialog', property: 'create' }].map((access) => ({
    ...access,
    message: 'Its buttons say OK and Cancel. Use `useConfirmDialog()`, which asks for precise labels.',
}));

const focusedElement = {
    object: 'document',
    property: 'activeElement',
    message: 'A button that leaves the page, turns grey or closes a dialog needs no code here: `utilities/focus-keeper.ts` moves its focus for the whole app. Mark a safe place with `data-focus-anchor`.',
};

const liveQueryImport = {
    name: '@tanstack/vue-db',
    importNames: ['useLiveQuery'],
    message: 'Its `isReady` is also true before the query can run, and a list then looks empty. Use `composables/useLiveQuery.ts`.',
};
const serverAnswerImport = {
    group: ['**/useNotifyAsyncAction'],
    message: 'It announces what the server has already answered. For a change that this device saves, use `useChangeAnnouncement()`.',
};

/** `a || b || c` gives a, b and c. */
const alternatives = (node) =>
    node?.type === 'LogicalExpression' && node.operator === '||' ? [node.left, node.right].flatMap(alternatives) : node ? [node] : [];

/** A selector cannot compare two attributes. */
const noGreyWhileLoading = {
    meta: {
        type: 'problem',
        messages: {
            grey: 'The browser takes the focus from a disabled button, and people on a keyboard start again from the top of the page. `loading` alone already blocks it: remove `{{ condition }}` from `disable`.',
        },
        schema: [],
    },
    create: (context) =>
        context.sourceCode.parserServices.defineTemplateBodyVisitor({
            VStartTag(tag) {
                const conditionsOf = (name) =>
                    alternatives(tag.attributes.find(({ directive, key }) => directive && key.argument?.name === name)?.value?.expression);
                const loading = conditionsOf('loading').map((node) => context.sourceCode.getText(node));
                for (const node of conditionsOf('disable')) {
                    const condition = context.sourceCode.getText(node);
                    if (loading.includes(condition)) {
                        context.report({ node, messageId: 'grey', data: { condition } });
                    }
                }
            },
        }),
};

const WRITES = ['writeLocally', 'writeTogether'];
const isFunction = (node) => /Function/.test(node.type);

/** Whether the code around this function waits for the call that runs it, as in `await inSeatTurn(() => …)`. */
const isAwaitedCallback = (node) =>
    node.parent.type === 'CallExpression' &&
    node.parent.arguments.includes(node) &&
    (['AwaitExpression', 'ReturnStatement'].includes(node.parent.parent.type) ||
        (isFunction(node.parent.parent) && node.parent.parent.body === node.parent));

const isRepeated = (node) =>
    node.parent.type === 'CallExpression' && ['forEach', 'map', 'flatMap'].includes(node.parent.callee.property?.name);

/** A selector cannot tell two writes in a row from one in each branch of an `if`. */
const oneWritePerAction = {
    meta: {
        type: 'problem',
        messages: {
            another: 'Another write of the same action comes before: the server may refuse only one of them, and an app that closes saves only the first. Put them in one `writeTogether()`.',
            async: 'What comes after an `await` is not saved with the rest. Read the rows before, and make every change at once.',
        },
        schema: [],
    },
    create(context) {
        /** The functions around the current node, each with the writes of each of its paths. */
        const functions = [];
        const record = (call) => {
            let write = call;
            for (const { node, segments, writes } of [...functions].reverse()) {
                for (const segment of segments) {
                    writes.set(segment, (writes.get(segment) ?? new Set()).add(write));
                }
                if (isRepeated(node)) {
                    context.report({ node: write, messageId: 'another' });
                }
                if (!isFunction(node) || !isAwaitedCallback(node)) {
                    break;
                }
                // Its branches count for one write in the code around it.
                write = node.parent;
            }
        };

        return {
            onCodePathStart: (_path, node) => void functions.push({ node, segments: new Set(), writes: new Map() }),
            onCodePathSegmentStart: (segment) => void functions.at(-1).segments.add(segment),
            onCodePathSegmentEnd: (segment) => void functions.at(-1).segments.delete(segment),
            onCodePathEnd() {
                const { writes } = functions.pop();
                const later = new Set([...writes.values()].flatMap((inRow) => [...inRow].slice(1)));
                const next = [...writes.keys()].flatMap((segment) => segment.nextSegments);
                for (const segment of new Set(next)) {
                    // A set also gives what is added to it during the loop.
                    const reached = new Set([segment]);
                    for (const { nextSegments } of reached) {
                        nextSegments.forEach((following) => reached.add(following));
                    }
                    [...reached].flatMap((following) => [...(writes.get(following) ?? [])]).forEach((write) => later.add(write));
                }
                later.forEach((node) => context.report({ node, messageId: 'another' }));
            },
            CallExpression(node) {
                if (!WRITES.includes(node.callee.name)) {
                    return;
                }
                record(node);
                if (node.callee.name === 'writeTogether' && node.arguments[0]?.async) {
                    context.report({ node: node.arguments[0], messageId: 'async' });
                }
            },
        };
    },
};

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
            // `npm run typecheck` finds unknown names, in templates too. This rule does not know the types of the browser.
            'no-undef': 'off',
            'no-restricted-syntax': [...restrictedSyntax, loadedRowsSyntax, unloadedRowsSyntax, cancelledBookingSyntax, countedRowsSyntax, localWriteSyntax, announcedChangeSyntax, searchSyntax],
            // The core rule does not read Vue templates.
            'vue/no-restricted-syntax': [...restrictedSyntax, loadedRowsSyntax, unloadedRowsSyntax, cancelledBookingSyntax, countedRowsSyntax, localWriteSyntax, announcedChangeSyntax, searchSyntax, ...restrictedTemplateSyntax],
            'vue/no-bare-strings-in-template': bareStringsInTemplate,
            'no-restricted-properties': ['error', ...quasarDialogs],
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
        files: ['resources/js/{components,composables,layouts,pages}/**/*.{ts,vue}'],
        rules: {
            'no-restricted-syntax': [...restrictedSyntax, loadedRowsSyntax, unloadedRowsSyntax, cancelledBookingSyntax, countedRowsSyntax, localWriteSyntax, announcedChangeSyntax, searchSyntax, shownErrorSyntax, writtenErrorSyntax, keptTextSyntax, schemaMadeOnceSyntax, setErrorsSyntax, voyageStatusSyntax, signedInSyntax, changesOfSyntax, writtenRowSyntax],
            'vue/no-restricted-syntax': [...restrictedSyntax, loadedRowsSyntax, unloadedRowsSyntax, cancelledBookingSyntax, countedRowsSyntax, localWriteSyntax, announcedChangeSyntax, searchSyntax, shownErrorSyntax, writtenErrorSyntax, keptTextSyntax, schemaMadeOnceSyntax, setErrorsSyntax, voyageStatusSyntax, signedInSyntax, changesOfSyntax, writtenRowSyntax, ...restrictedTemplateSyntax],
        },
    },
    {
        files: actionsOfStaff,
        rules: {
            'no-restricted-syntax': [...restrictedSyntax, loadedRowsSyntax, unloadedRowsSyntax, cancelledBookingSyntax, countedRowsSyntax, localWriteSyntax, announcedChangeSyntax, searchSyntax, shownErrorSyntax, writtenErrorSyntax, keptTextSyntax, schemaMadeOnceSyntax, setErrorsSyntax, voyageStatusSyntax, signedInSyntax],
        },
    },
    {
        files: ['resources/js/{models,utilities,validation}/**/*.ts'],
        ignores: ['resources/js/utilities/locales/**'],
        rules: {
            'no-restricted-syntax': [...restrictedSyntax, loadedRowsSyntax, unloadedRowsSyntax, cancelledBookingSyntax, countedRowsSyntax, localWriteSyntax, announcedChangeSyntax, searchSyntax, writtenErrorSyntax, unionSyntax, trimmedStringSyntax, ruleWithoutMessageSyntax, writtenRowSyntax],
        },
    },
    {
        files: ['resources/js/store/**/*.ts'],
        rules: {
            'no-restricted-syntax': [...restrictedSyntax, loadedRowsSyntax, unloadedRowsSyntax, cancelledBookingSyntax, countedRowsSyntax, localWriteSyntax, announcedChangeSyntax, searchSyntax, storeTextSyntax],
        },
    },
    {
        files: ['resources/js/composables/{useChangeAnnouncement,useNotifyAsyncAction}.ts'],
        rules: {
            'no-restricted-syntax': [...restrictedSyntax, loadedRowsSyntax, unloadedRowsSyntax, cancelledBookingSyntax, countedRowsSyntax, localWriteSyntax, searchSyntax, shownErrorSyntax, writtenErrorSyntax, keptTextSyntax, schemaMadeOnceSyntax, setErrorsSyntax, voyageStatusSyntax],
        },
    },
    {
        files: ['resources/js/**/*.{ts,vue}'],
        ignores: ['resources/js/service-worker/**', 'resources/js/tests/**'],
        rules: {
            'no-restricted-globals': [
                'error',
                {
                    name: 'fetch',
                    message: 'Use `fetchFromServer()` or `requestJson()`: they end a request that never gets an answer, and their errors tell a missing network from the rest.',
                },
            ],
        },
    },
    {
        files: ['resources/js/**/*.{ts,vue}'],
        ignores: ['resources/js/services/http.client.ts', 'resources/js/service-worker/**', 'resources/js/tests/**'],
        rules: {
            'no-restricted-properties': [
                'error',
                ...quasarDialogs,
                {
                    property: 'json',
                    message: 'The login page of a Wi-Fi answers 200 too, and the app would announce a success. Read the answer with `readServerAnswer()`, or use `requestJson()` or `sendJson()`.',
                },
                {
                    property: 'disconnectAndClear',
                    message: 'It leaves copies of the rows in the lists of the other tabs of a phone. Use `eraseLocalData()`.',
                },
                focusedElement,
            ],
        },
    },
    {
        files: ['resources/js/**/*.{ts,vue}'],
        ignores: ['resources/js/composables/useLiveQuery.ts', 'resources/js/tests/**'],
        rules: { 'no-restricted-imports': ['error', liveQueryImport] },
    },
    {
        files: ['resources/js/**/*.{ts,vue}'],
        // These pages save on the server, and wait for its answer.
        ignores: [
            'resources/js/composables/useLiveQuery.ts',
            'resources/js/pages/{AppProfilePage,AppProgramMembersPage,PublicCustomerBookingsPage}.vue',
            'resources/js/tests/**',
        ],
        rules: { 'no-restricted-imports': ['error', { paths: [liveQueryImport], patterns: [serverAnswerImport] }] },
    },
    {
        files: ['resources/js/tests/**/*.ts'],
        ignores: ['resources/js/tests/mocks/{local-collection,mount-page}.ts'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    name: 'quasar',
                    importNames: ['QPageContainer'],
                    message: 'Mount a page with `mountPage()` from `tests/mocks/mount-page.ts`.',
                },
                {
                    name: '@tanstack/db',
                    importNames: ['localOnlyCollectionOptions'],
                    message: 'Without the indexes of the app, joins print warnings. Use `localCollection()` from `tests/mocks/local-collection.ts`.',
                },
            ],
        },
    },
    {
        files: ['resources/js/tests/**/*.ts'],
        rules: {
            // The rows of the tests are in memory: they are always loaded.
            'no-restricted-syntax': [...restrictedSyntax, testContextSyntax],
            'no-restricted-globals': [
                'error',
                {
                    globals: [
                        {
                            name: 'setTimeout',
                            message: 'A wait of a fixed length fails on a busy machine. Wait for the result with `vi.waitFor(() => expect(…))`.',
                        },
                    ],
                    checkGlobalObject: true,
                },
            ],
        },
    },
    {
        files: ['resources/js/**/*.vue'],
        plugins: { app: { rules: { 'no-grey-while-loading': noGreyWhileLoading } } },
        rules: { 'app/no-grey-while-loading': 'error' },
    },
    {
        files: ['resources/js/**/*.{ts,vue}'],
        ignores: ['resources/js/tests/**'],
        plugins: { writes: { rules: { 'one-per-action': oneWritePerAction } } },
        rules: { 'writes/one-per-action': 'error' },
    },
    {
        files: ['resources/js/service-worker/app-sw.ts'],
        rules: {
            '@typescript-eslint/ban-ts-comment': 'off',
        },
    },
);
