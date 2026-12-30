# Trying the app in a browser

| Browser | Use it to |
| --- | --- |
| A scenario in a real Chromium | Prove a behaviour, by default: sync, offline, reload, service worker, phone, emails. You can run it again after a fix, and it answers in text. |
| Claude's built-in browser | Look around, when you do not know yet what to click or what is wrong. Read `docs/agents/built-in-browser.md` first: PowerSync does not start there without its script. |
| Claude in Chrome | Only when the user asks for it: it holds their own session, with unsent data, and cannot cut the network. |

Read text before pictures: a screenshot costs far more than the text of the page. Take one to judge a layout, once per size, of the window rather than the full page, and read it once. In the built-in browser, pass `scale: 0.4` to a screenshot that only draws a frame.

The first two need the account of `LocalDemoSeeder` and serve the last build: run `npm run build` first if the frontend changed.

## Run a scenario

Write it in a folder of its own in your scratchpad, then run `docs/agents/browser.sh <scenario.py>` on the host. `docs/agents/app_browser.py` starts with an example, and has the sign-in, the page changes, the state of the sync, the network and the emails. Several scenarios can run at once.

- Before you write a scenario for a page that you do not know, run one that only opens it and calls `await app.describe()`: it prints the buttons, links and fields, with the role and the name that `get_by_role()` takes. The name is often longer than the text on the screen, and an icon has one too: the cross of a dialog can be « Annuler ».
- `app.network.set("refuse")` cuts everything, `set("up", "refuse")` only the sync service. The browser still believes it is online: `await app.go_offline()` is a phone without network, once the app is ready to start without one, and `go_online()` brings it back.
- `app.network.set("wifi")` is a Wi-Fi that asks to sign in: its page answers with a success in place of the servers, for every address, with the title `WIFI_PAGE`.
- `app.network.lose_answers("/bookings")` lets the server do the writes to an address that ends like this, and loses its answers; `give_answers()` brings them back and says how many were lost. Chromium sends a POST again by itself when a reused connection is cut, so the server may get one 7 times.
- To block the queue: `await app.context.route("**/api/powersync/upload", lambda route: route.fulfill(status=500))`, then `app.context.unroute(…)` with the same address.
- `await app.fail_writes("booking_tickets")` makes the local database refuse the writes to this table, and `fail_writes(None)` accepts them again.
- `await app.hold_writes("bookings")` is a slow save: act, `await app.wait_until_held()`, look at the page, then `await app.release_writes()`.
- `await app.hold_database()` makes the local database wait for another tab, reads included, until `release_database()`. The app says that its data does not answer after 30 seconds.
- `CPUS=0.5 docs/agents/browser.sh <scenario.py>` slows everything down, the worker of the local database included, which the slowdown of Chromium does not reach. It halves the speed of one worker.
- `await app.fail_reads("trips")` then `await page.reload()` starts the app with a list that cannot load, until `fail_reads(None)`.
- `other = await app.second_device()` opens a second device, with its own `sign_in()`, `page` and `network`: one can change a trip while the other is offline or has a dialog open.
- `await app.leave_tab(page)` puts a tab behind another one and stops its code, as a phone does, and `return_to_tab(page)` brings it back. Open the other one with `app.context.new_page()`.
- `composer fresh`, in the container, makes the local database again from the seeders, with new demo trips that leave from now on. `LocalDemoSeeder` alone does not put back a trip whose status you changed: it adds a second one with the same guests. A new database gives new ids: use `{program}`, and never run it while another scenario runs.
- `sign_in()` takes back the session of an earlier run, which all the scenarios share: started together, one signs in and the others wait for it. Pass `again=True` to try the sign-in itself, or when the scenario signs out or ends the session. It clears the cache of the server when the limit of sign-ins stops it.
- `await app.sign_in(SECOND_EMAIL)` signs in as a colleague, who only has the main program: on the same device after someone else, or on a `second_device()`.
- To make a demo trip leave from its card, also click « Partir quand même »: the boat is still on the water with older demo trips. Reverting the departure leaves its `voyage_boat` row: delete it.
- `trip = await app.new_trip({contact: [contact, "Luc"]}, minutes=60)`, with `contact = unique("Marie")`, adds a trip that nobody else uses and that has not left. Start from it for anything that boards, sells, cancels or leaves.
- `await app.trips()` gives the trips of the program with their departure, status, capacity, tickets, people on board and contacts: for a state that is long to reach by hand, such as an overbooked or a completed one.
- `await app.sql("UPDATE programs SET is_active = false WHERE id = %s", app.program)` changes the database of the server while a page is open, and returns the rows of a `SELECT`. The booking form asks « Savez-vous nager ? », which is required.
- `await app.choose("Produit", "Rabaska")` picks an option, on a phone and in a long list too. A `q-select` without options does not open: after a page change, wait for its rows first.
- Start the desktop and the phone runs together only when each has rows of its own, made with `new_trip()` and `unique()`.
- `sign_in()` syncs the data of no program: open a page of each program online before you read it offline.
- `await app.more_actions("Marie", "Annuler l'embarquement")` opens the menu « Plus d'actions pour Marie » and clicks the action.
- `await app.wait_for_notice(text)` and `await app.notices()` also read the notices that have already left the screen.
- `app.sent("/bookings")` gives the body of each write to this address: the last write of a page is often another one.
- `await app.open_changes_to_check()` opens the list of what the server refused or warned about, and returns its texts.
- `await app.record_texts("main [role=status]")` records what this selector shows, even for an instant, and `recorded_texts()` with the same selector returns it.
- `await app.open_public_link("hold")`, `"login"`, `"attend"` or `"cancel"` opens a link of a guest that nobody has used, as each one works only once.
- `await app.cut_texts("main")` gives the visible texts of a selector or a locator that a person cannot read whole, each with what shows: `[]` when nothing is cut or covered.
- `await app.current_route()` gives the page that the router shows. During a Back that waits, `location.pathname` is already the next one.
- `unique("Essai")` gives a name that no earlier run left behind, and `new_id()` an id like those of the server.
- `await app.wait_until_notices_leave()` before you repeat an action that gives the same notice, or look at what one covers.
- `await app.click_header(name)` clicks a button of the app bar, which hides while the page is scrolled down, and `app.dialog()` finds the dialog on top, confirmations included.
- Before you cut the network, wait for a row of the page: `sign_in()` does not load the data of the program, and the page then says that the program was never loaded.
- Wait for what the page must show (`expect(…)`, `app.wait_until_sent()`, or `app.wait_until_told()` for a refusal or a warning of the server) rather than for a duration. An action gives up after 10 seconds, and the failure prints what `describe()` does: read it before the picture. A trap that caught you belongs in `app_browser.py` as a function rather than here as a line.

## Call the API

`app.api(method, path, body)` calls the server with the session of the page, to check that it refuses what the screen hides:

```python
status, me = await app.api("GET", "/api/auth/me")
entry = {"op": "PATCH", "type": "boats", "id": "01ARZ3NDEKTSV4RRFFQ69G5FAV", "data": {"name": "X"}}
status, body = await app.api("POST", "/api/powersync/upload", {"crud": [entry]})
assert body["results"][0]["status"] == "rejected", body  # the reasons are in its "errors"
```

An upload answers 200 even when it refuses an entry: read the `status` of each result. An entry that is accepted changes the local database: undo it. A GET to an address that does not exist answers 200 with the page of the app: `body` is then text.

## Read the emails

The `queue` container keeps the PHP code that it started with. After you change an email or what sends it, run `docker compose restart queue` on the host. The emails arrive in Mailpit: `curl -s 'http://127.0.0.1:8025/api/v1/messages?limit=5'` lists the last ones, and `/api/v1/message/<ID>` gives the text and the attachments of one.

## Test a cold start

The script of `built-in-browser.md` keeps the page loaded and bypasses the service worker, so it proves nothing about a start without network. This scenario closes a real Chromium, empties its HTTP cache, and opens the app again with no network, a network that never answers, then a gateway error:

```sh
docs/agents/browser.sh docs/agents/offline-cold-start.py   # on the host
```

It takes under a minute, and exits with 1 when a start fails. In a scenario of your own, `app.restart(mode)` does the same.

The server knows what a device sends again by the name of the device and the number of each change. After an update of the PowerSync SDK, `docs/agents/browser.sh docs/agents/upload-numbers.py` checks that a sign-out resets neither. `docs/agents/browser.sh docs/agents/two-tabs.py` checks that the tab on screen of a phone receives and sends while another one sleeps in the middle of an upload, which relies on the locks of the SDK.

In `browser.sh`, keep this version of Playwright or a later one. The Chromium of Playwright 1.49 can crash its network service when the app closes and opens the local database again: the cookies disappear, and a save never finishes. `DEBUG=pw:browser` then logs « Network service crashed ».

## Test the limit without the server

The app closes after 7 days without the server confirming the session, and warns during the last 2. Rather than wait, change `elapsedMs` (time already counted, in ms) in the `app.sessionConfirmation` entry of `localStorage`, then start offline, or bring the app back to the foreground.

## Test the rows that a page does not show

Every collection loads at the start, so a page opened directly has them all. TanStack DB empties one that no live query has used for 5 minutes, and `toArray` then gives no row. To test a read outside a live query, stay 5 and a half minutes on a page that does not show these rows.

## Tell a regression from an old bug

When something hangs after your change, run the same scenario on the frontend of the last commit before you debug:

```sh
BUILD=HEAD docs/agents/browser.sh <scenario.py>   # any commit
```

It builds the commit outside the working tree, once, and serves it from a second server, with the PHP and the database of the working tree. `public/build` does not change, so the other sessions notice nothing.

## Try an update of the app

Run `npm run build`, then the scenario with `BUILD=<older commit>`: it starts on the older frontend, and `app.network.deploy()` goes to the one of the working tree while the app is open, as a deploy does.
