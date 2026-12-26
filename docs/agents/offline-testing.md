# Trying the app in a browser

| Browser | Use it to |
| --- | --- |
| A scenario in a real Chromium | Prove a behaviour, by default: sync, offline, reload, service worker, phone, emails. You can run it again after a fix, and it answers in text. |
| Claude's built-in browser | Look around, when you do not know yet what to click or what is wrong. |
| Claude in Chrome | Only when the user asks for it: it holds their own session, with unsent data, and cannot cut the network. |

Read text before pictures: a screenshot costs far more than the text of the page. Take one to judge a layout, once per size, of the window rather than the full page, and read it once. In the built-in browser, pass `scale: 0.4` to a screenshot that only draws a frame.

The first two need the account of `LocalDemoSeeder` and serve the last build: run `npm run build` first if the frontend changed.

## Run a scenario

Write it in a folder of its own in your scratchpad, then run `docs/agents/browser.sh <scenario.py>` on the host. `docs/agents/app_browser.py` starts with an example, and has the sign-in, the page changes, the state of the sync, the network and the emails. Several scenarios can run at once.

- `app.network.set("refuse")` cuts everything, `set("up", "refuse")` only the sync service. The browser still believes it is online: add `await app.context.set_offline(True)` for a phone without network.
- To block the queue: `await app.context.route("**/api/powersync/upload", lambda route: route.fulfill(status=500))`, then `app.context.unroute(…)` with the same address.
- `await app.fail_writes("booking_tickets")` makes the local database refuse the writes to this table, and `fail_writes(None)` accepts them again.
- `other = await app.second_device()` opens a second device, with its own `sign_in()`, `page` and `network`: one can change a trip while the other is offline or has a dialog open.
- `LocalDemoSeeder` does not put back a trip whose status you changed: it adds a second one with the same guests. Undo your changes in the database before you run it again.
- To make a demo trip leave from its card, also click « Partir quand même »: the boat is still on the water with older demo trips. Reverting the departure leaves its `voyage_boat` row: delete it.
- A `q-select` without options does not open: after a page change, wait for its rows before you click it. On a phone, its options open in a dialog instead of a `.q-menu`: find them with `[role=option]:visible`. Only the first options of a long list are in the page, like the trips of the demo program: scroll its menu for the others.
- `sign_in()` syncs the data of no program: open a page of each program online before you read it offline.
- Find the buttons of the app bar in `.q-header`: the title of a page is in a `<header>` too, with its own buttons.
- Before you cut the network, wait for a row of the page: `sign_in()` does not load the data of the program, and the page then stays empty.
- Find a dialog with `page.locator(".q-dialog")`: confirmations have the role `alertdialog`, which `get_by_role("dialog")` misses.
- Wait for what the page must show (`expect(…)`, `app.wait_until_sent()`) rather than for a duration.

## Use the built-in browser

The built-in browser cannot fetch scripts from a `SharedWorker` or a service worker, so PowerSync fails there with `Failed to fetch dynamically imported module`. The script below opens the app with a plain worker instead, and adds `setServer()` to cut the server off for this tab only.

### Open the app

1. Open your own tab and pass its `tabId` to every call: the open one may belong to another session.
   - Pane closed (`tabs_context` says `browserOpen: false`): `tabs_create` fails. Call `preview_start` with the `url` `http://127.0.0.1/robots.txt`: it opens the pane, and its tab is yours.
   - Pane open: call `tabs_create`, then load the same page in the new tab.

   Then pick the window size (a blank tab has none) before you run the script, and run it again after a switch to `mobile`: otherwise the page stays laid out at desktop width.
2. Sign in on `http://127.0.0.1/app/login`.
3. Open `/robots.txt` and run this in the page:

   ```js
   const path = '/app/programs';
   const startMode = 'up';
   const realFetch = window.fetch.bind(window);
   let mode = 'up';
   let connections = new AbortController();
   window.setServer = (next, { isNoticed = true } = {}) => {
     const isCut = [mode, next].includes('silent') || ['offline', 'unreachable'].includes(next);
     mode = next;
     Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => mode !== 'offline' });
     if (isCut) {
       connections.abort(new TypeError('network error'));
       connections = new AbortController();
     }
     if (isNoticed) window.dispatchEvent(new Event(mode === 'offline' ? 'offline' : 'online'));
   };
   window.fetch = async (input, init) => {
     const request = new Request(input, init);
     if (['offline', 'unreachable'].includes(mode)) throw new TypeError('Failed to fetch');
     const signal = AbortSignal.any([request.signal, connections.signal]);
     if (mode === 'silent') return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
     if (mode === 'error' && request.url.endsWith('/api/powersync/upload')) {
       return Response.json({ message: 'Simulated failure' }, { status: 500 });
     }
     return realFetch(request, { signal });
   };
   const html = await (await realFetch('/app/programs')).text();
   window.setServer(startMode);
   delete window.SharedWorker;
   history.replaceState(null, '', path);
   document.open(); document.write(html); document.close();
   ```

To open a page of a program directly, set `path` to its full address: `/app/programs/<id>/edit-context/trips`, or `/control-context/` for the control pages. The router lists them.

Move around by clicking in the app. A page reload or `navigate` loses the script: start again from `/robots.txt`. Writes still in the queue survive it.

To go straight to a page and keep the script, use the router of the app, whose paths have no `/app`: `document.querySelector('#app-root').__vue_app__.config.globalProperties.$router.push('/programs/<id>/control-context/control')`. With the id of another program, it also tests a switch that keeps the page mounted.

Each run of the JavaScript tool has its own scope: put a helper that a later run needs on `window`.

Only one tab syncs at a time. If the app stays on « Préparation des données locales… », look for another tab on `127.0.0.1` with `tabs_context`, often left by an earlier agent: once its sync menu shows an empty queue, run the script in that tab and close yours.

To test a reload or a direct link, run the script again with that address in `path`. To open the page without the network, also set `startMode` to one of the modes below. Stay within the history entries created since then: going back further reloads the page and loses the script.

While the pane is hidden, only a screenshot draws a frame. The slots and trips of a calendar, and its « Actions du … » buttons, are not in the page before that. Before you use a calendar, measure a window or a position, or use a dialog that you just opened, take a screenshot, wait one second, and take another one. A closed notification also stays in the page until then: do the same before you read the next one.

After you choose an image, take the two screenshots before you click « Utiliser l'image »: until its window is drawn, the crop fails with « Unable to export cropped image ».

To open a select, click it with `computer`: a `click()` from a script does nothing. Its options accept one.

To check where the focus returns, open the dialog with `computer`: a `click()` from a script does not focus the button.

A form field shows its error once the focus has left it. Type and press Tab with `computer`: `focus()` and `input` events from a script do not show the error.

A date field ignores the `type` action. Click its first part, then send one digit per `key` action: a sequence of keys stops as soon as the address of the page changes.

Between typing a value and pressing Enter, wait one second: after an invalid value, the save button is enabled again only once the field is validated, and Enter does nothing before that.

In the phone size, `innerWidth` grows with a page that overflows. Compare `scrollWidth` to the width you asked for, not to `innerWidth`.

### Simulate a failure

| Call                   | Effect                                                            |
| ---------------------- | ----------------------------------------------------------------- |
| `setServer('offline')` | Every request fails, open sync stream included.                   |
| `setServer('unreachable')` | Every request fails, and the browser believes it is online: a Wi-Fi without Internet. The open sync stream is cut with the text of Chrome, « network error ». |
| `setServer('silent')`  | Requests never answer, and the browser believes it is online. The open sync stream is cut. |
| `setServer('error')`   | Uploads answer 500, the rest works. The app shows a blocked queue. |
| `setServer('up')`      | Back to normal. The queue empties within about 10 seconds.        |

A Wi-Fi that gets its Internet back tells the browser nothing. `setServer('up')` sends the `online` event all the same, so for a page that must load again by itself, also try `setServer('up', { isNoticed: false })`.

Some alerts depend on time. When you change what the sync menu shows, also keep `unreachable` and `silent` on for more than 5 minutes, then come back to `up`: the first answer is then that the sync token expired.

1. Call `setServer('offline')`, then make the change in the app.
2. Open the sync menu (cloud icon) and wait until it says that changes are waiting (« Détails techniques » gives the number of writes), before any `setServer()` **or reload**. Switching earlier can send the write to the wrong server state, and reloading earlier can lose it.
3. Call `setServer('error')` or `setServer('up')`, wait about 10 seconds, and read the sync menu again.
4. Finish with `setServer('up')` and an empty queue, then check the row in PostgreSQL.

### Simulate a failed start

1. In the `desktop` size, open `/app/programs` without the script. The `SharedWorker` really fails there, and the app shows the error with a retry button.
2. To see the error on a phone, switch to the `mobile` size now, not before: that size imitates Android, where PowerSync does not use a `SharedWorker`.
3. Run `window.SharedWorker = undefined`, then click « Réessayer »: the app starts.

## Read the emails

The `queue` container keeps the PHP code that it started with. After you change an email or what sends it, run `docker compose restart queue` on the host. The emails arrive in Mailpit: `curl -s 'http://127.0.0.1:8025/api/v1/messages?limit=5'` lists the last ones, and `/api/v1/message/<ID>` gives the text and the attachments of one.

## Test a cold start

The script of the built-in browser keeps the page loaded and bypasses the service worker, so it proves nothing about a start without network. This scenario closes a real Chromium, empties its HTTP cache, and opens the app again with no network, a network that never answers, then a gateway error:

```sh
docs/agents/browser.sh docs/agents/offline-cold-start.py   # on the host
```

It takes under a minute, and exits with 1 when a start fails. In a scenario of your own, `app.restart(mode)` does the same.

In `browser.sh`, keep this version of Playwright or a later one. The Chromium of Playwright 1.49 can crash its network service when the app closes and opens the local database again: the cookies disappear, and a save never finishes. `DEBUG=pw:browser` then logs « Network service crashed ».

## Test the limit without the server

The app closes after 7 days without the server confirming the session, and warns during the last 2. Rather than wait, change `elapsedMs` (time already counted, in ms) in the `app.sessionConfirmation` entry of `localStorage`, then start offline, or bring the app back to the foreground.

## Test the rows that a page does not show

Every collection loads at the start, so a page opened directly has them all. TanStack DB empties one that no live query has used for 5 minutes, and `toArray` then gives no row. To test a read outside a live query, stay 5 and a half minutes on a page that does not show these rows.

## Tell a regression from an old bug

When something hangs after your change, run the same steps on the build of the last commit before you debug. Make that build outside the working tree, which other sessions share:

```sh
copy=$(mktemp -d) && git archive HEAD | tar -x -C "$copy" && mkdir "$copy/vendor" "$copy/node_modules" && cp .env "$copy/.env"
docker compose run --rm --no-deps -T -v "$copy:/var/www/html" -v "$PWD/vendor:/var/www/html/vendor" \
  -v "$PWD/node_modules:/var/www/html/node_modules" laravel.test npm run build </dev/null
```

Keep a copy of `public/build`, replace it with `$copy/public/build` for the time of the test, then put yours back.
