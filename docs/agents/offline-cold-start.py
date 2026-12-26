"""Cold start of the staff app without its server. See "Test a cold start" in offline-testing.md."""

import time

from app_browser import *

MODES = {"refuse": "no network", "hang": "never answers", "503": "gateway error"}


async def scenario(app):
    page = await app.sign_in()
    await app.go("/programs/{program}/edit-context/edit")
    # The precache of the service worker.
    await page.evaluate("navigator.serviceWorker.ready.then(() => null)")
    failed = False

    for mode in sys.argv[1:] or MODES:
        page = await app.restart(mode)
        started = time.time()
        try:
            await page.goto(f"{ORIGIN}/app/programs/{app.program}/edit-context/edit", wait_until="commit")
            # The edit form of the program: only the local data can fill in its name.
            await page.wait_for_function(
                "(name) => [...document.querySelectorAll('input')].some((input) => input.value === name)", arg=DEMO_NAME, timeout=25000
            )
            result = f"opened in {time.time() - started:.0f} s"
        except Exception as error:
            failed = True
            result = f"FAILED: {str(error).splitlines()[0]}"
        print(f"{MODES[mode]} ({mode}): {result}", flush=True)

    return failed


run(scenario)
