"""What tells the server that a change was sent before: see `app/PowerSync/UploadJournal.php`.

The device must keep its name, and never give a number twice, even after a sign-out clears its data: PowerSync does not
promise it, so run this after an update of its SDK. It also loses an answer, as a bad network does.
"""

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
    app.network.lose_answers(UPLOAD)
    name = unique("Guide")
    await add_guide(app, name, "Le serveur n'a pas encore répondu.")
    async with asyncio.timeout(60):
        while len(app.sent(UPLOAD)) < 2:
            await asyncio.sleep(0.2)
    lost = app.network.give_answers()
    await app.wait_until_sent()

    first, *_, last = app.sent(UPLOAD)
    assert first == last, (first, last)
    await expect(page.get_by_text(name, exact=True)).to_have_count(1)
    print(f"answer lost {lost} times: device {last['client_id']}, number {last['crud'][0]['op_id']} each time", flush=True)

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
