"""Cold start of the staff app without its server, in a real Chromium with its service workers.

See "Test a cold start" in offline-testing.md. A proxy stands between the browser and the app, on the same
origin, and plays the network. It adds the headers of deploy/config/caddy, which the dev server leaves out.
"""

import asyncio
import os
import re
import shutil
import sys
import time

from playwright.async_api import async_playwright

ORIGIN = "http://127.0.0.1"
PROFILE = "/tmp/profile"
CADDY = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../deploy/config/caddy/server-extra-directives")).read()
SCOPE = re.search(r'Service-Worker-Allowed "([^"]+)"', CADDY)[1]
ASSETS = re.search(r'Cache-Control "([^"]+)"', CADDY)[1]
MODES = {"refuse": "no network", "hang": "never answers", "503": "gateway error"}


class Network:
    def __init__(self):
        self.mode = "up"

    async def start(self):
        for listen, target in ((18080, 80), (18081, 6080)):
            await asyncio.start_server(lambda r, w, t=target: self.serve(r, w, t), "127.0.0.1", listen)

    async def serve(self, reader, writer, target):
        try:
            if self.mode == "up":
                upstream_reader, upstream = await asyncio.open_connection("127.0.0.1", target)
                await asyncio.gather(self.pipe(reader, upstream), self.pipe(upstream_reader, writer, True))
            elif self.mode == "hang":
                while await reader.read(65536):
                    pass
            elif self.mode == "503":
                await reader.readuntil(b"\r\n\r\n")
                writer.write(b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 4\r\nConnection: close\r\n\r\ndown")
                await writer.drain()
        except (OSError, asyncio.IncompleteReadError):
            pass
        finally:
            writer.close()

    async def pipe(self, reader, writer, is_answer=False):
        try:
            while data := await reader.read(65536):
                if is_answer and data.startswith(b"HTTP/1.1 "):
                    extra = f"\r\nService-Worker-Allowed: {SCOPE}\r\n"
                    if b"application/wasm" in data[:1000]:
                        extra += f"Cache-Control: {ASSETS}\r\n"
                    data = data.replace(b"\r\n", extra.encode(), 1)
                writer.write(data)
                await writer.drain()
        except OSError:
            pass
        finally:
            writer.close()


async def launch(playwright):
    return await playwright.chromium.launch_persistent_context(
        PROFILE,
        args=["--no-sandbox", "--host-resolver-rules=MAP 127.0.0.1:80 127.0.0.1:18080, MAP localhost:6080 127.0.0.1:18081"],
    )


async def main():
    network = Network()
    await network.start()
    async with async_playwright() as playwright:
        context = await launch(playwright)
        page = await context.new_page()
        await page.goto(f"{ORIGIN}/app/login")
        await page.fill("input[type=email]", "local-demo@example.com")
        await page.fill("input[type=password]", "local-demo")
        await page.click("button[type=submit]")
        await page.locator("main a[href*='/programs/'][href*='-context']").first.click()
        await page.wait_for_timeout(8000)  # sync, and precache of the service worker
        url = page.url
        failed = False

        for mode in sys.argv[1:] or MODES:
            cookies = await context.cookies()  # this browser does not always write them to disk
            await context.close()
            # The browser may empty its HTTP cache at any time: the start must not need it.
            for cache in ("Cache", "Code Cache"):
                shutil.rmtree(f"{PROFILE}/Default/{cache}", ignore_errors=True)
            network.mode = mode
            context = await launch(playwright)
            await context.add_cookies(cookies)
            await context.set_offline(mode == "refuse")
            page = await context.new_page()
            started = time.time()
            try:
                await page.goto(url, wait_until="commit")
                # The edit form of the program: only the local data can fill in its name.
                await page.wait_for_function(
                    "[...document.querySelectorAll('input')].some((input) => input.value === 'Essai local')", timeout=25000
                )
                result = f"opened in {time.time() - started:.0f} s"
            except Exception as error:
                failed = True
                result = f"FAILED: {str(error).splitlines()[0]}"
            print(f"{MODES[mode]} ({mode}): {result}", flush=True)
        await context.close()
    sys.exit(failed)


asyncio.run(main())
