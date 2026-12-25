import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TRIP_DISPLAY_STATUS, TRIP_LATE_DISPLAY } from '../../utilities/trip-display-status';

type Color = [red: number, green: number, blue: number];

const tokensCss = readFileSync('resources/css/tokens.css', 'utf8');
const appCss = readFileSync('resources/css/app.css', 'utf8');
const quasarCss = readFileSync('node_modules/quasar/dist/quasar.css', 'utf8');

const TEXT = 4.5;
const ICON = 3;
const white: Color = [255, 255, 255];

function find(css: string, pattern: RegExp): string[] {
    const match = css.match(pattern);
    if (match === null) {
        throw new Error(`Not found in the CSS: ${pattern}`);
    }
    return match.slice(1);
}

function hexColor(hex: string): Color {
    return [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16)) as Color;
}

function token(name: string): Color {
    const [hue, saturation, lightness] = find(
        tokensCss,
        new RegExp(`--q-${name}: hsla\\((\\d+), (\\d+)%, (\\d+)%, 1\\);`),
    ).map(Number);
    const amplitude = (saturation / 100) * Math.min(lightness / 100, 1 - lightness / 100);

    return [0, 8, 4].map((offset) => {
        const position = (offset + hue / 30) % 12;
        return 255 * (lightness / 100 - amplitude * Math.max(-1, Math.min(position - 3, 9 - position, 1)));
    }) as Color;
}

/** A color of the Quasar palette, such as `grey-9`. */
function palette(name: string): Color {
    return hexColor(find(quasarCss, new RegExp(`\\.text-${name} \\{\\s*color: (#[0-9a-f]{6})`))[0]);
}

function mix(color: Color, share: number, background: Color): Color {
    return color.map((channel, i) => channel * share + background[i] * (1 - share)) as Color;
}

/** WCAG contrast of two opaque colors. */
function contrast(first: Color, second: Color): number {
    const [darker, lighter] = [first, second]
        .map((color) => {
            const [red, green, blue] = color
                .map((channel) => channel / 255)
                .map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
            return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
        })
        .sort((a, b) => a - b);

    return (lighter + 0.05) / (darker + 0.05);
}

const pageBackgrounds = [...appCss.matchAll(/color-mix\(in srgb, var\(--q-([a-z]+)\) (\d+)%, white\) \d+%/g)].map(
    ([, name, share]): [string, Color] => [name, mix(token(name), Number(share) / 100, white)],
);

const [mutedSelectors, mutedOpacityToken] = find(
    appCss,
    /([^{}]*) \{\s*color: color-mix\(in srgb, currentColor var\(--([a-z-]+)\), transparent\);/,
);
const mutedOpacity = Number(find(tokensCss, new RegExp(`--${mutedOpacityToken}: (\\d+)%;`))[0]) / 100;

describe('colors stay readable', () => {
    it.each(['primary', 'secondary', 'positive', 'negative', 'info'])('%s and white, either way', (name) => {
        expect(contrast(token(name), white)).toBeGreaterThanOrEqual(TEXT);
    });

    it('dark text on the warning color', () => {
        expect(contrast(token('dark'), token('warning'))).toBeGreaterThanOrEqual(TEXT);
    });

    it('red text on the error banner', () => {
        expect(contrast(token('negative'), palette('red-1'))).toBeGreaterThanOrEqual(TEXT);
    });

    it('texts and the cancel button on the grey row of a cancelled booking, and a cancelled trip in the calendar', () => {
        expect(contrast(palette('grey-9'), palette('grey-2'))).toBeGreaterThanOrEqual(TEXT);
        expect(contrast(token('negative'), palette('grey-2'))).toBeGreaterThanOrEqual(TEXT);
    });

    it('warning icons on white and on the warning banner', () => {
        expect(contrast(palette('orange-10'), white)).toBeGreaterThanOrEqual(ICON);
        expect(contrast(palette('orange-10'), palette('amber-1'))).toBeGreaterThanOrEqual(ICON);
    });

    it('finds both ends of the page background', () => {
        expect(pageBackgrounds).toHaveLength(2);
    });

    it.each([['white', white] as [string, Color], ...pageBackgrounds])(
        'titles, secondary texts and captions on the %s background',
        (_name, background) => {
            expect(contrast(token('primary'), background)).toBeGreaterThanOrEqual(TEXT);
            expect(contrast(palette('grey-9'), background)).toBeGreaterThanOrEqual(TEXT);
            expect(contrast(mix(token('primary'), mutedOpacity, background), background)).toBeGreaterThanOrEqual(TEXT);
        },
    );

    it.each(['caption', 'header'])('the %s of a list, that Quasar draws too pale', (label) => {
        const [selector, quasarOpacity] = find(
            quasarCss,
            new RegExp(`(\\.q-item__label--${label}) \\{\\s*color: color-mix\\(in srgb, currentColor (\\d+)%, transparent\\);`),
        );

        expect(contrast(mix(token('primary'), Number(quasarOpacity) / 100, white), white)).toBeLessThan(TEXT);
        expect(mutedSelectors).toContain(`${selector},`);
    });

    it('the title of a step that is neither open, done nor in error', () => {
        const [selector] = find(quasarCss, /(\.q-stepper__tab) \{[^}]*color: #9e9e9e;/);

        expect(mutedSelectors).toContain(
            `${selector}:not(.q-stepper__tab--active, .q-stepper__tab--done, .q-stepper__tab--error)`,
        );
        expect(contrast(mix(token('primary'), mutedOpacity, white), white)).toBeGreaterThanOrEqual(TEXT);
    });

    // A program chooses its theme color freely. It only shows behind the name of the program, under the overlay.
    it.each(['#FFFFFF', '#FFFDE7', '#FFFF00', '#5CE1CD', '#000000'])('white text over the program theme %s', (theme) => {
        const opacity = Number(find(tokensCss, /--app-image-overlay: rgba\(0, 0, 0, ([\d.]+)\);/)[0]);

        expect(contrast(white, mix([0, 0, 0], opacity, hexColor(theme)))).toBeGreaterThanOrEqual(TEXT);
    });

    it.each(Object.entries({ ...TRIP_DISPLAY_STATUS, late: TRIP_LATE_DISPLAY }))('white and the color of the state %s, either way', (_status, { color }) => {
        expect(contrast(hexColor(color), white)).toBeGreaterThanOrEqual(TEXT);
    });
});
