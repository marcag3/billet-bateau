"""The image that a link to the GitHub repo shows: the name, the opening sentence of the README and the control panel.

It is cut out of docs/images/control-panel.webp, below the date: after take.sh changes that one, make this one again.
Copy this file alone into an empty folder and run it from there on the host, then move the result to docs/images.
GitHub only takes it by hand: Settings, Social preview.

    docs/agents/browser.sh <folder>/social-preview.py
"""

import asyncio
import base64
import io

from PIL import Image
from playwright.async_api import async_playwright

WIDTH, HEIGHT = 1280, 640
PANEL = (8, 474, 792, 1296)  # from the bar of trips to under the buttons of the boat
LOGO = open("/repo/public/icons/app-icon.svg").read()
SENTENCE = open("/repo/README.md").read().split("\n\n")[1]


def panel():
    picture = io.BytesIO()
    Image.open("/repo/docs/images/control-panel.webp").convert("RGB").crop(PANEL).save(picture, "PNG")

    return base64.b64encode(picture.getvalue()).decode()


PAGE = f"""<style>
    body {{ margin: 0; height: 100vh; box-sizing: border-box; padding: 40px; display: flex; align-items: center; gap: 44px;
        background: #02153d; color: #f8fafc; font: 46px/1.25 "Liberation Sans", Arial, sans-serif; }}
    svg {{ width: 132px; display: block; }}
    h1 {{ margin: 28px 0 20px; font-size: 90px; line-height: 1; white-space: nowrap; }}
    p {{ margin: 0; text-wrap: balance; }}
    img {{ height: 560px; margin-left: auto; border-radius: 24px; }}
</style><div>{LOGO}<h1>Billet Bateau</h1><p>{SENTENCE}</p></div><img src="data:image/png;base64,{panel()}">"""


async def main():
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(args=["--no-sandbox"])
        page = await browser.new_page(viewport={"width": WIDTH, "height": HEIGHT})
        await page.set_content(PAGE)
        picture = Image.open(io.BytesIO(await page.screenshot())).convert("RGB")
        picture.save("/work/social-preview.png", optimize=True)
        await browser.close()


asyncio.run(main())
