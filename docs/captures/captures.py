"""The images of the README, in a real Chromium. Run by take.sh, with the time of the demo and the ports of its stack.

To add one: take a `shot()`, then save it with `save()`, or paste it in a larger picture.
"""

import datetime
import io
import os

from PIL import Image, ImageChops, ImageDraw, ImageFont

from app_browser import *

NOW = datetime.datetime.fromisoformat(sys.argv[1])
SERVERS = {"app": int(sys.argv[2]), "sync": int(sys.argv[3])}
PROGRAM, SLUG = "Demo boat tours", "essai-local"
SCALE = 2  # pixels of the pictures for each one of the page

# Seen on the white and on the dark background of GitHub.
EDGE = "#8b949e"
NAVY, HIGHLIGHT = "#1b254b", "#ffc107"

# Playwright only sets the clock of the pages, and the sync, which says when it last ran, is in a worker.
WORKER_CLOCK = """(() => {
    const script = (text) => URL.createObjectURL(new Blob([text], { type: 'text/javascript' }));
    const clock = script(`globalThis.Date = class extends Date {
        constructor(...parts) { parts.length ? super(...parts) : super(NOW); }
        static now() { return NOW; }
    }`);
    window.Worker = class extends Worker {
        constructor(url, options) {
            const address = new URL(url, location.href).href;
            super(script(`import ${JSON.stringify(clock)}; import ${JSON.stringify(address)};`), { ...options, type: 'module' });
        }
    };
})()""".replace("NOW", str(int(NOW.timestamp() * 1000)))


async def shot(page):
    """The window, once nothing moves any more."""
    await page.mouse.move(0, 0)
    before = None
    for _ in range(20):
        await page.wait_for_timeout(400)
        after = Image.open(io.BytesIO(await page.screenshot())).convert("RGB")
        if before and not ImageChops.difference(before, after).getbbox():
            return after
        before = after
    raise RuntimeError("The page never stops moving.")


def framed(picture):
    """With round corners and an edge, on a transparent background."""
    box, radius = (0, 0, picture.width - 1, picture.height - 1), 20 * SCALE
    mask = Image.new("L", picture.size)
    ImageDraw.Draw(mask).rounded_rectangle(box, radius, fill=255)
    result = picture.convert("RGBA")
    ImageDraw.Draw(result).rounded_rectangle(box, radius, outline=EDGE, width=2 * SCALE)
    result.putalpha(mask)

    return result


def save(picture, name):
    framed(picture).save(f"/work/images/{name}.webp", lossless=True, method=6)


def step(picture, caption, circled=None):
    """One step of the animation: its caption above the page, and a circle around a button."""
    band = 56 * SCALE
    result = Image.new("RGB", (picture.width, picture.height + band), NAVY)
    result.paste(picture, (0, band))
    draw = ImageDraw.Draw(result)
    draw.text((picture.width / 2, band / 2), caption, "white", ImageFont.load_default(19 * SCALE), "mm")
    draw.line((0, band, picture.width, band), EDGE, SCALE)
    if circled:
        x, y = ((circled[start] + circled[size] / 2) * SCALE for start, size in (("x", "width"), ("y", "height")))
        draw.circle((x, y + band), 29 * SCALE, outline=HIGHLIGHT, width=4 * SCALE)

    return framed(result)


def save_animation(steps, name):
    """A GIF: GitHub plays it everywhere, with a button to pause it."""
    frames = []
    for picture, _ in steps:
        # A GIF has no half-transparent pixels, and 256 colours: one of them is the transparent background.
        frame = picture.convert("RGB").quantize(255, dither=Image.Dither.NONE)
        frame.paste(255, mask=picture.getchannel("A").point(lambda alpha: 255 if alpha < 128 else 0))
        frames.append(frame)
    frames[0].save(
        f"/work/images/{name}.gif", save_all=True, append_images=frames[1:], loop=0, transparency=255, disposal=2,
        duration=[int(seconds * 1000) for _, seconds in steps],
    )


async def public_booking(page):
    await page.goto(f"{ORIGIN}/programs/{SLUG}")
    await page.get_by_role("button", name=re.compile("5:00 PM")).first.click()
    for ticket in ("Adulte", "Adulte", "Enfant"):
        await page.get_by_role("button", name=f"Add one {ticket} ticket").click()
    await expect(page.get_by_text("$50.00")).to_be_visible()


async def open_control_panel(app, trip):
    await app.go("/programs/{program}/control-context/control")
    await app.page.get_by_role("button", name=re.compile(trip)).first.click()


async def check_in_offline(app):
    """Cuts the network, checks a guest in, and brings the network back."""
    page = app.page
    sync = page.locator("header button[aria-label*='ync']")
    check_in = page.get_by_role("button", name="Check in Frédérique Essai")
    steps = [(step(await shot(page), "At the dock, online"), 2)]

    app.network.set("refuse")
    await app.context.set_offline(True)
    await expect(sync).to_have_attribute("aria-label", re.compile("Offline"))
    offline = await shot(page)
    steps.append((step(offline, "The network drops", await sync.bounding_box()), 2.5))
    steps.append((step(offline, "Check a guest in", await check_in.bounding_box()), 2))

    await check_in.click()
    await app.wait_until_waiting()
    await expect(check_in).to_have_count(0)
    steps.append((step(await shot(page), "Checked in, without a network"), 2.5))

    await expect(page.locator(".q-notification")).to_have_count(0, timeout=15_000)
    await sync.click()
    await expect(page.get_by_text("Your changes will be sent when the network is back")).to_be_visible()
    steps.append((step(await shot(page), "The change waits on the phone"), 3.5))

    app.network.set("up")
    await app.context.set_offline(False)
    await expect(page.get_by_text("Live sync")).to_be_visible(timeout=30_000)
    await app.wait_until_sent()
    steps.append((step(await shot(page), "Network back: change sent"), 3.5))

    return steps


async def scenario(app):
    os.makedirs("/work/images")
    page = app.page
    await app.context.clock.set_fixed_time(NOW)
    await app.context.add_init_script(WORKER_CLOCK)

    small, large = {"width": 360, "height": 760}, {"width": 412, "height": 845}
    await page.set_viewport_size(small)
    await public_booking(page)
    save(await shot(page), "public-booking")

    await app.sign_in(program=PROGRAM)
    await open_control_panel(app, "1:40")
    await page.get_by_role("button", name=re.compile("Details of Dominique Essai")).click()
    await page.mouse.wheel(0, 274)  # to the names, with the bar of trips still above them
    save(await shot(page), "passenger-list")

    await app.go("/programs/{program}/edit-context/trips")
    await page.get_by_role("button", name="Week", exact=True).click()
    await page.get_by_role("button", name=re.compile("next", re.I)).click()
    await page.evaluate("window.scrollTo(0, 0)")
    save(await shot(page), "calendar")

    await page.set_viewport_size(large)
    await open_control_panel(app, "2:05.*Grand")
    save(await shot(page), "control-panel")

    await open_control_panel(app, "2:20")
    save_animation(await check_in_offline(app), "check-in-offline")


run(scenario, phone=True, locale="en-CA", scale=SCALE, servers=SERVERS)
