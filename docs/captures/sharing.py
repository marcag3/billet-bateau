"""The image that the links to the public site show without a banner: the logo and the name, with nothing that ages.

Copy it alone into an empty folder and run it from there on the host, then move the result to public/images. Browsers
and robots keep an image for a year: give a new one another name.

    docs/agents/browser.sh <folder>/sharing.py
"""

import asyncio
import io

from PIL import Image
from playwright.async_api import async_playwright

WIDTH, HEIGHT = 1200, 630
LOGO = open("/repo/public/icons/app-icon.svg").read()
PAGE = f"""<style>
    body {{ margin: 0; height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center;
        gap: 36px; background: #02153d; color: #f8fafc; font: 700 104px "Liberation Sans", Arial, sans-serif; }}
    svg {{ width: 280px; }}
</style>{LOGO}<div>Billet Bateau</div>"""


async def main():
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(args=["--no-sandbox"])
        page = await browser.new_page(viewport={"width": WIDTH, "height": HEIGHT})
        await page.set_content(PAGE)
        picture = Image.open(io.BytesIO(await page.screenshot())).convert("RGB")
        picture.quantize(128, dither=Image.Dither.NONE).save("/work/sharing.png", optimize=True)
        await browser.close()


asyncio.run(main())
