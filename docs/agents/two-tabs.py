"""Two tabs of a phone, which stops the code of the one behind: see `resources/js/powersync/sync-turn.ts`.

The tab on screen must receive and send, even when the other one sleeps in the middle of what it was sending. Once awake,
that one says nothing twice and loses nothing. This relies on the locks of PowerSync, so run this after an update of its SDK.
"""

import time

import app_browser
from app_browser import *

UPLOAD = "**/api/powersync/upload"
REFUSED = "1 changement a été refusé"
SEARCH = "Rechercher des réservations…"


async def rename(app, page, booking, name):
    """From the page of the tab that is open, without a load: the tab keeps its turns."""
    address = f"/programs/{app.program}/control-context/bookings/{booking}/edit"
    await page.evaluate("(address) => { %s.push(address) }" % app_browser.ROUTER, address)
    field = page.get_by_label("Nom du contact").first
    await field.wait_for()
    await field.fill(name)
    await page.get_by_role("button", name=re.compile("^Enregistrer")).first.click()


async def find(page, name):
    """On the page of the bookings, whose rows may take several pages."""
    await page.get_by_placeholder(SEARCH).fill(name)
    await page.locator("article").filter(has_text=name).first.wait_for()


async def wait_for_name(app, booking, name, limit=20):
    """How long the server took to have it."""
    start = time.monotonic()
    while not await app.sql("SELECT 1 FROM bookings WHERE id = %s AND contact_name = %s", booking, name):
        assert time.monotonic() - start < limit, f"« {name} » was not sent in {limit} s"
        await asyncio.sleep(0.1)
    return time.monotonic() - start


async def sleep_while_sending(app, held):
    """`held` is what the network keeps until the tab wakes up: the "request", or the "answer" of the server."""
    first = app.page
    accepted, refused, other = (unique(name) for name in ("Aline", "Bruno", "Chloé"))
    trip = await app.new_trip({accepted: [accepted], refused: [refused], other: [other]}, minutes=90, product="Grand rabaska · Boucle")
    ids = trip["bookings"]
    await app.go("/programs/{program}/control-context/bookings")
    await find(first, refused)
    await app.wait_until_sent()

    is_awake, requests, sent = asyncio.Event(), [], asyncio.Event()

    async def hold(route):
        requests.append([change["op_id"] for change in route.request.post_data_json["crud"]])
        if is_awake.is_set():
            return await route.continue_()
        if len(requests[-1]) < 2:
            return await route.abort()  # both changes must leave together
        if held == "request":
            sent.set()
            await is_awake.wait()
            return await route.continue_()
        answer = await route.fetch()
        sent.set()
        await is_awake.wait()
        await route.fulfill(response=answer)

    await first.route(UPLOAD, hold)
    await rename(app, first, ids[accepted], f"{accepted} 2")
    # The device hears of it once its queue is empty: until then, it changes a booking that the server no longer has.
    await app.sql("DELETE FROM bookings WHERE id = %s", ids[refused])
    await rename(app, first, ids[refused], f"{refused} 2")
    async with asyncio.timeout(60):
        await sent.wait()
    request_count = len(requests)
    # Asleep while it writes the local database, a tab keeps every other one from opening it: nothing takes that lock back.
    await first.wait_for_timeout(1000)
    await app.leave_tab(first)

    second = app.page = await app.context.new_page()
    await second.goto(f"{ORIGIN}/app/programs/{app.program}/control-context/bookings")
    await find(second, other)
    await rename(app, second, ids[other], f"{other} 2")
    seconds = await wait_for_name(app, ids[other], f"{other} 2")
    new = unique("Reçue")
    await app.new_trip({new: [new]}, minutes=95)
    await app.go("/programs/{program}/control-context/bookings")
    await find(second, new)
    await app.wait_until_told()
    changes = await app.open_changes_to_check()
    assert len(changes) == 1 and refused in changes[0], changes
    # Staff read it: the first tab must not bring it back.
    await app.dialog().get_by_role("button", name=re.compile("^Fermer : ")).click()
    await app.dialog().get_by_text("Rien à vérifier.").wait_for()
    print(f"{held} held: the tab on screen sent its change in {seconds:.1f} s, and received", flush=True)

    await app.leave_tab(second, asleep=False)
    await app.return_to_tab(first)
    is_awake.set()
    await first.wait_for_timeout(8000)
    app.page = first
    await app.wait_until_sent()  # fails when there is a change to check
    assert not [notice for notice in await app.notices() if REFUSED in notice], await app.notices()
    app.page = second
    assert len([notice for notice in await app.notices() if REFUSED in notice]) == 1, await app.notices()
    app.page = first
    assert len(requests) == request_count, f"the first tab sent again: {requests}"
    await wait_for_name(app, ids[accepted], f"{accepted} 2")

    await rename(app, first, ids[accepted], f"{accepted} 3")
    await wait_for_name(app, ids[accepted], f"{accepted} 3")
    await app.wait_until_sent()
    print(f"{held} held: the first tab said nothing twice, and sends again", flush=True)
    await second.close()
    await first.unroute(UPLOAD)


async def scenario(app):
    await app.sign_in()
    await sleep_while_sending(app, "request")
    await sleep_while_sending(app, "answer")


run(scenario, phone=True)
