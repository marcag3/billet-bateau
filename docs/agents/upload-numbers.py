"""What tells the server that a change was sent before: see `app/PowerSync/UploadJournal.php`.

The device must keep its name, and never give a number twice, even after a sign-out clears its data: PowerSync does not
promise it, so run this after an update of its SDK. It also loses an answer, as a bad network does.
"""

import asyncio

from app_browser import *

UPLOAD = "/api/powersync/upload"


async def add_guide(app, name, notice):
    await app.go("/programs/{program}/edit-context/guides")
    await app.page.get_by_role("button", name="Ajouter un guide").click()
    await app.dialog().get_by_label("Nom").fill(name)
    await app.dialog().get_by_role("button", name="Créer le guide").click()
    await app.wait_for_notice(notice)


async def scenario(app):
    page = await app.sign_in(again=True)
    lost = []
    sent_again = asyncio.Event()

    async def lose_answer(route):
        lost.append((await route.fetch()).status)
        await route.abort()
        if len(lost) > 1:
            sent_again.set()

    await app.context.route(f"**{UPLOAD}", lose_answer)
    name = unique("Guide")
    await add_guide(app, name, "Le serveur n'a pas encore répondu.")
    await asyncio.wait_for(sent_again.wait(), 60)
    await app.context.unroute(f"**{UPLOAD}", lose_answer)
    await app.wait_until_sent()

    first, *_, last = app.sent(UPLOAD)
    assert lost[0] == 200 and first == last, (lost, first, last)
    await expect(page.get_by_text(name, exact=True)).to_have_count(1)
    print(f"answer lost {len(lost)} times: device {last['client_id']}, number {last['crud'][0]['op_id']} each time", flush=True)

    await page.get_by_role("button", name=re.compile("menu utilisateur")).click()
    await page.get_by_text("Se déconnecter", exact=True).click()
    await page.wait_for_url("**/login*")
    assert await page.evaluate("localStorage.getItem('billbateau.powersync.owner')") is None, "the local data was not cleared"

    await app.sign_in(again=True)
    await add_guide(app, unique("Guide"), "Guide enregistré.")
    await app.wait_until_sent()

    after = app.sent(UPLOAD)[-1]
    print(f"after a sign-out: device {after['client_id']}, number {after['crud'][0]['op_id']}", flush=True)
    assert after["client_id"] == last["client_id"], "the device changed its name"
    assert after["crud"][0]["op_id"] > last["crud"][-1]["op_id"], "a number was given twice"


run(scenario)
