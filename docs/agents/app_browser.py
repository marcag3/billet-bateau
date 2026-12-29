"""The app in a real Chromium, with its service worker, and a network that a scenario can cut.

Write a scenario outside the repo and run it with `docs/agents/browser.sh <scenario.py>`:

    from app_browser import *

    async def scenario(app):
        page = await app.sign_in()
        await app.go("/programs/{program}/edit-context/guides")
        app.network.set("refuse")
        ...
        await page.screenshot(path="/work/guides.png")

    run(scenario)

`run()` starts by naming the texts of the scenario that the app does not have, and `sign_in()` stops at a `go()` whose
address the staff app does not have. `page.goto()` stops there too, once the page has loaded. When a scenario fails, it prints what
the page shows: its address, dialogs, notices, fields and buttons. `await app.describe()` prints the same at any time:
start with it on a page that you do not know, rather than guess its names.

Pass `phone=True` or `locale="en-CA"` to `run()`, `scale=2` for sharp pictures, and `servers` for another stack
than the one of the working tree. The files of the folder of the scenario are in /work.
"""

import ast
import asyncio
import contextlib
import difflib
import fcntl
import glob
import json
import os
import re
import shutil
import sys
import time
import urllib.parse
import urllib.request
import uuid

from playwright.async_api import TimeoutError as PlaywrightTimeoutError
from playwright.async_api import async_playwright, expect

__all__ = ["DEMO_NAME", "ORIGIN", "WIFI_PAGE", "expect", "mails", "re", "run", "sys", "unique"]

ORIGIN = "http://127.0.0.1"
DEMO_NAME = "Essai local"  # the main program of LocalDemoSeeder, which has a second one: « Essai Paris »
EMAIL, PASSWORD = "local-demo@example.com", "local-demo"
MAILPIT = "http://127.0.0.1:8025/api/v1"
PROFILE = "/tmp/profile"
SESSIONS = "/sessions"  # kept between two runs by browser.sh
WIFI_PAGE = "Sign in to this Wi-Fi"
START_TIMEOUT_MS = 30_000
ACTION_TIMEOUT_MS = 10_000  # a click on a control that is not there fails early; a slower one passes its own `timeout`
ROUTER = "document.querySelector('#app-root, #public-root').__vue_app__.config.globalProperties.$router"
# The addresses of the app when it has no page at this one, else null. « create » is not the id of a program, and
# `addresses()` puts « x » for an id that only the run knows.
KNOWN_PATHS = f"""(path) => {{
    const {{ pathMatch, ...params }} = {ROUTER}.resolve(path).params;
    const isId = (value) => value === 'x' || /^[0-9a-z]{{26}}$/i.test(value);
    return pathMatch === undefined && Object.entries(params).every(([name, value]) => !name.endsWith('Id') || isId(value))
        ? null
        : {ROUTER}.getRoutes().map((route) => route.path).filter((known) => !known.includes('pathMatch'));
}}"""
# A little after the page has loaded.
HAS_STARTED = "document.querySelector('#app-root, #public-root')?.__vue_app__ !== undefined"
TO_CHECK = re.compile("[1-9][0-9]* (changements? à vérifier|changes? to check)")  # in the name of the sync button, and in its menu
SYNCED = re.compile("Synchronisation active|Live sync")  # in the name of the sync button
PUBLIC_LINKS = json.loads(os.environ.get("PUBLIC_LINKS") or "{}")  # from browser.sh, for a scenario that opens some
SERVERS = {"app": 80, "sync": 6080, "photos": 9000}  # their ports on the host

TRIPS = """
    SELECT trips.id, products.name AS product, to_char(trips.scheduled_departure_at AT TIME ZONE programs.timezone, 'YYYY-MM-DD HH24:MI') AS departure,
        coalesce(voyages.status, 'no departure') AS status, products.capacity,
        (SELECT count(*) FROM booking_tickets JOIN bookings ON bookings.id = booking_id
            WHERE trip_id = trips.id AND bookings.deleted_at IS NULL AND released_at IS NULL) AS tickets,
        (SELECT count(DISTINCT coalesce(booking_ticket_id, passengers.id)) FROM passengers WHERE voyage_id = voyages.id) AS boarded,
        ARRAY(SELECT contact_name FROM bookings WHERE trip_id = trips.id AND deleted_at IS NULL ORDER BY id) AS contacts
    FROM trips JOIN programs ON programs.id = trips.program_id JOIN products ON products.id = trips.product_id
        LEFT JOIN voyages ON voyages.trip_id = trips.id AND voyages.deleted_at IS NULL
    WHERE trips.program_id = %s AND trips.scheduled_departure_at > now() - interval '1 day'
    ORDER BY trips.scheduled_departure_at
"""

# What answers in place of the servers. « wifi » is the login page of a Wi-Fi, a success for every address.
ANSWERS = {"503": ("503 Service Unavailable", "down"), "wifi": ("200 OK", f"<title>{WIFI_PAGE}</title><h1>{WIFI_PAGE}</h1>")}

CADDY = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../deploy/config/caddy/server-extra-directives")).read()
SCOPE = re.search(r'Service-Worker-Allowed "([^"]+)"', CADDY)[1]
ASSETS = re.search(r'Cache-Control "([^"]+)"', CADDY)[1]

# The local database runs in a worker: its SQL goes through these messages.
SQL_FAULT = """(() => {
    const isRefused = (value, pattern, depth = 0) =>
        typeof value === 'string' ? new RegExp(pattern, 'i').test(value)
        : value !== null && typeof value === 'object' && depth < 7 && Object.values(value).some((part) => isRefused(part, pattern, depth + 1));
    for (const { prototype } of [MessagePort, Worker]) {
        const { postMessage } = prototype;
        prototype.postMessage = function (message, ...rest) {
            if (window.failingWrite && isRefused(message, window.failingWrite)) throw new Error('Simulated write failure');
            if (window.heldWrite && isRefused(message, window.heldWrite)) {
                window.heldWrites.push(() => postMessage.call(this, message, ...rest));
                return;
            }
            if (sessionStorage.failingRead && isRefused(message, sessionStorage.failingRead)) throw new Error('Simulated read failure');
            return postMessage.call(this, message, ...rest);
        };
    }
})()"""

# A notice leaves after 5 seconds: `App.notices()` reads the ones that are gone too, and each text of one that changes.
# Quasar counts an identical notice in the badge of the first. The names of the icons are text.
KEEP_NOTICES = """(() => {
    window.shownNotices = [];
    const textOf = (notice) => {
        const copy = notice.cloneNode(true);
        copy.querySelectorAll('.q-icon, .q-notification__badge, .q-notification__progress').forEach((part) => part.remove());
        return [...copy.querySelectorAll('.q-notification__message, .q-notification__caption, .q-btn')]
            .map((part) => part.textContent.trim()).filter(Boolean).join(' | ');
    };
    const known = new WeakMap();
    new MutationObserver((changes) => {
        const notices = changes.flatMap(({ target, addedNodes }) => [target, ...addedNodes]).flatMap((node) => {
            const element = node instanceof Element ? node : node.parentElement;
            const notice = element?.closest('.q-notification');
            return notice ? [notice] : [...(element?.querySelectorAll('.q-notification') ?? [])];
        });
        for (const notice of new Set(notices)) {
            const text = textOf(notice);
            const state = `${text} ${notice.querySelector('.q-notification__badge')?.textContent ?? ''}`;
            // Vue adds an empty copy of a notice to measure its animation.
            if (text && notice.isConnected && known.get(notice) !== state) {
                known.set(notice, state);
                window.shownNotices.push(text);
            }
        }
    }).observe(document, { childList: true, subtree: true, characterData: true });
})()"""

# `App.record_texts()`: the texts that an element shows, even for an instant. Opacity does not count, as an element that
# appears starts from zero.
RECORD_TEXTS = """(selector) => {
    window.recordedTexts ??= {};
    if (window.recordedTexts[selector]) return;
    const texts = (window.recordedTexts[selector] = []);
    const record = () => {
        const text = [...document.querySelectorAll(selector)].filter((element) => element.checkVisibility({ visibilityProperty: true }))
            .map((element) => element.innerText.replace(/\\s+/g, ' ').trim()).filter(Boolean).join(' | ');
        if (text !== (texts.at(-1) ?? '')) texts.push(text);
    };
    record();
    new MutationObserver(record).observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
}"""

# What a person would see, for the report of a failure.
VISIBLE_STATE = """() => {
    const isVisible = (element) => element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const texts = (selector, size) => [...document.querySelectorAll(selector)].filter(isVisible)
        .map((element) => (element.getAttribute('aria-label') || element.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, size))
        .filter(Boolean);
    // The names that `get_by_label()` finds, one for each field: a name that comes twice needs a closer selector.
    const fields = [...document.querySelectorAll('input, textarea, select, [role=combobox], [contenteditable=true]')]
        .filter((control) => isVisible(control.closest('.q-field, .q-checkbox, .q-toggle, .q-radio') ?? control))
        .map((control) => {
            const box = control.closest('.q-checkbox, .q-toggle, .q-radio');
            const name = box?.getAttribute('aria-label') || box?.innerText || control.getAttribute('aria-label') || control.closest('label')?.querySelector('.q-field__label')?.innerText
                || control.labels?.[0]?.innerText || control.placeholder || control.name || control.type;
            const value = box ? (box.getAttribute('aria-checked') === 'true' ? 'on' : 'off') : control.type === 'password' ? '' : control.value || control.closest('.q-field')?.querySelector('.q-field__native')?.innerText;
            return `${name}${value ? ` = ${value}` : ''}`.replace(/\\s+/g, ' ').trim().slice(0, 80);
        });
    return {
        address: location.pathname + location.search,
        dialogs: texts('.q-dialog .q-dialog__inner', 400),
        menus: texts('.q-menu', 200),
        notices: texts('.q-notification', 200),
        'earlier notices': window.shownNotices ?? [],
        alerts: texts('[role=alert]', 200),
        fields: fields.slice(0, 40),
        errors: texts('.q-field--error .q-field__messages', 100),
        buttons: [...new Set(texts('button, [role=button], a.q-btn', 60))].slice(0, 60),
        disabled: texts(':is(button, [role=button], a.q-btn):is(:disabled, [aria-disabled=true])', 60),
        page: texts('main', 500),
    };
}"""

# No CSRF token: Laravel accepts a request that the browser marks as coming from the same origin (Sec-Fetch-Site).
API_CALL = """async ([method, path, body, timeout]) => {
    const response = await fetch(path, {
        method,
        headers: { Accept: 'application/json', ...(body === null ? {} : { 'Content-Type': 'application/json' }) },
        body: body === null ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeout),
    });
    return [response.status, await response.text()];
}"""


class Network:
    """A proxy between the browser and the servers, on the same origin.

    It adds the headers of deploy/config/caddy that the server leaves out: a container created before compose.yaml
    mounted them has none.
    """

    MODES = ("up", "refuse", "hang", "503", "wifi")

    def __init__(self, servers=SERVERS):
        self.servers = servers
        self.app = self.sync = self.photos = "up"
        self.open = {name: set() for name in servers}
        self.ports = {}  # free ones, so that several scenarios can run at once

    async def start(self):
        for name, target in self.servers.items():
            server = await asyncio.start_server(lambda r, w, t=target, n=name: self.serve(r, w, t, n), "127.0.0.1", 0)
            self.ports[name] = server.sockets[0].getsockname()[1]

    def set(self, app, sync=None):
        """Changes the app server, and the sync service with it unless `sync` says otherwise. The photos follow the app."""
        for name, mode in (("app", app), ("sync", sync or app), ("photos", app)):
            assert mode in self.MODES, mode
            if mode != getattr(self, name):
                setattr(self, name, mode)
                for writer in list(self.open.get(name, ())):
                    writer.close()

    async def serve(self, reader, writer, target, name):
        self.open[name].add(writer)
        mode = getattr(self, name)
        try:
            if mode == "up":
                upstream_reader, upstream = await asyncio.open_connection("127.0.0.1", target)
                await asyncio.gather(self.pipe(reader, upstream), self.pipe(upstream_reader, writer, True))
            elif mode == "hang":
                while await reader.read(65536):
                    pass
            elif mode in ANSWERS:
                await reader.readuntil(b"\r\n\r\n")
                status, body = ANSWERS[mode]
                head = f"HTTP/1.1 {status}\r\nContent-Type: text/html\r\nContent-Length: {len(body)}\r\nConnection: close\r\n\r\n"
                writer.write((head + body).encode())
                await writer.drain()
        except (OSError, asyncio.IncompleteReadError):
            pass
        finally:
            self.open[name].discard(writer)
            writer.close()

    async def pipe(self, reader, writer, is_answer=False):
        try:
            while data := await reader.read(65536):
                if is_answer and data.startswith(b"HTTP/1.1 "):
                    head = data.split(b"\r\n\r\n", 1)[0].lower()
                    extra = "\r\n"
                    if b"service-worker-allowed:" not in head:
                        extra += f"Service-Worker-Allowed: {SCOPE}\r\n"
                    if b"application/wasm" in head and b"cache-control:" not in head:
                        extra += f"Cache-Control: {ASSETS}\r\n"
                    data = data.replace(b"\r\n", extra.encode(), 1)
                writer.write(data)
                await writer.drain()
        except OSError:
            pass
        finally:
            writer.close()


class App:
    def __init__(self, playwright, network, phone, locale, profile=PROFILE, scale=1):
        self.playwright, self.network, self.phone, self.locale, self.profile = playwright, network, phone, locale, profile
        self.scale = scale
        self.context = self.page = self.program = self.second = None

    async def open(self):
        """Opens the browser on its profile: after `close()`, a cold start with the same local data."""
        device = {**self.playwright.devices["Pixel 7"], "viewport": {"width": 375, "height": 812}} if self.phone else {}
        device["device_scale_factor"] = self.scale
        device.pop("default_browser_type", None)
        ports = self.network.ports
        addresses = {"app": "127.0.0.1:80", "sync": "localhost:6080", "photos": "localhost:9000"}
        hosts = ", ".join(f"MAP {addresses[name]} 127.0.0.1:{port}" for name, port in ports.items())
        self.context = await self.playwright.chromium.launch_persistent_context(
            self.profile,
            locale=self.locale,
            timezone_id="America/Toronto",
            args=["--no-sandbox", f"--host-resolver-rules={hosts}"],
            **device,
        )
        self.context.set_default_timeout(ACTION_TIMEOUT_MS)
        self.context.set_default_navigation_timeout(START_TIMEOUT_MS)
        await self.context.add_init_script(SQL_FAULT)
        await self.context.add_init_script(KEEP_NOTICES)
        self.page = self.context.pages[0]
        self.page.goto = self.checked_goto(self.page.goto)
        self.page.on("pageerror", lambda error: print("page error:", error, flush=True))
        self.writes = []
        self.context.on("request", lambda request: request.method != "GET" and self.writes.append(request))

        return self.page

    def checked_goto(self, goto):
        """`page.goto()`, which stops at once on an address that has no page, like `go()`."""

        async def checked(url, **options):
            answer = await goto(url, **options)
            if url.startswith(ORIGIN) and options.get("wait_until") != "commit":
                with contextlib.suppress(PlaywrightTimeoutError):
                    await self.page.wait_for_function(HAS_STARTED)
                if not await self.page.evaluate(HAS_STARTED):
                    return answer
                # The app sends an unknown address to another page: only the one that was asked tells.
                path = url.removeprefix(ORIGIN).removeprefix("/app") or "/"
                known = await self.page.evaluate(KNOWN_PATHS, path)
                if known is not None:
                    raise ValueError(f"No page has the address {url!r}. The closest ones: {closest_addresses(path, known)}")
            return answer

        return checked

    async def close(self):
        await self.context.close()

    async def second_device(self):
        """Opens another browser, to sign in on too. It has its own local data and its own `network` to cut."""
        network = Network(self.network.servers)
        await network.start()
        self.second = App(self.playwright, network, self.phone, self.locale, f"{self.profile}-2", self.scale)
        await self.second.open()

        return self.second

    async def restart(self, mode="up"):
        """Closes the browser, empties its HTTP cache, which it may do at any time, and opens it on another network."""
        if self.page.url.startswith(ORIGIN):
            await self.wait_until_offline_ready()
        cookies = await self.context.cookies()  # this browser does not always write them to disk
        await self.close()
        for cache in ("Cache", "Code Cache"):
            shutil.rmtree(f"{self.profile}/Default/{cache}", ignore_errors=True)
        self.network.set(mode)
        page = await self.open()
        await self.context.add_cookies(cookies)
        await self.context.set_offline(mode == "refuse")

        return page

    async def wait_until_offline_ready(self):
        """Until the service worker holds the app: before that, a page load without network fails."""
        # The error page of the browser has no service worker.
        ready = self.page.evaluate("navigator.serviceWorker?.ready.then(() => null)")
        await asyncio.wait_for(ready, START_TIMEOUT_MS / 1000)

    async def go_offline(self):
        """A phone without network: nothing answers, and the browser knows it. Show a page of the program first."""
        await self.wait_until_offline_ready()
        self.network.set("refuse")
        await self.context.set_offline(True)

    async def go_online(self):
        self.network.set("up")
        await self.context.set_offline(False)

    async def sign_in(self, email=EMAIL, password=PASSWORD, program=DEMO_NAME, again=False):
        """Signs in to the staff app, and waits for this program and the end of the sync. Another account needs its `program`.

        Takes back the session of an earlier run when it still works, as the server only allows 5 sign-ins a minute.
        Pass `again=True` to fill the form all the same: to try the sign-in itself, or before the scenario signs out or
        ends the session, which the other runs share.
        """
        card = self.page.locator("main .q-card").filter(has=self.page.get_by_text(program, exact=True))
        link = card.locator("a[href*='/programs/'][href*='-context']").first
        kept = f"{SESSIONS}/{self.network.servers['app']}-{email}.json"
        if again or not os.path.isdir(SESSIONS):
            await self.context.clear_cookies()  # else the login page also offers to go on with the open session
            await self.fill_sign_in(email, password)
        else:
            tried = time_of(kept)
            while not await self.take_back_session(kept):
                # Scenarios started together: the first one signs in, and the others try again with its session.
                async with file_lock(f"{kept}.lock"):
                    if time_of(kept) == tried:
                        await self.fill_sign_in(email, password)
                        # Not the process id: two scenarios run in two containers, where it is the same.
                        with open(f"{kept}.{uuid.uuid4().hex}", "w") as file:
                            json.dump(await self.context.cookies(ORIGIN), file)
                        os.replace(file.name, kept)
                        break
                tried = time_of(kept)
        await link.wait_for(timeout=START_TIMEOUT_MS)
        self.program = re.search(r"/programs/([^/]+)/", await link.get_attribute("href"))[1]
        await self.check_addresses()
        await self.wait_until_sent()

        return self.page

    async def check_addresses(self):
        """Stops at the sign-in when a `go()` further in the scenario has an address that is not in the staff app."""
        source = open(sys.argv[0]).read()
        unknown = {}
        for line, path in addresses(source):
            known = await self.page.evaluate(KNOWN_PATHS, path.replace("{program}", self.program))
            if known is not None:
                unknown[f"Line {line}: {path}"] = closest_addresses(path, known)
        if not unknown:
            return
        message = "No page of the staff app has these addresses: " + "; ".join(f"{path} (the closest: {near})" for path, near in unknown.items())
        # On a public page, `go()` takes the addresses of the public site.
        if re.search(r"open_public_link\(|\.goto\(", source):
            print(message, flush=True)
        else:
            raise ValueError(message)

    async def take_back_session(self, kept):
        """Opens the app with the cookies of an earlier run, and says whether the server still knows them."""
        if not os.path.exists(kept):
            return False
        with open(kept) as file:
            await self.context.add_cookies(json.load(file))
        await self.page.goto(f"{ORIGIN}/app/login")
        if (await self.api("GET", "/api/auth/me"))[0] == 200:
            await self.page.goto(f"{ORIGIN}/app/")
            return True
        await self.context.clear_cookies()
        return False

    async def fill_sign_in(self, email, password):
        await self.page.goto(f"{ORIGIN}/app/login")
        await self.page.fill("input[type=email]", email, timeout=START_TIMEOUT_MS)
        await self.page.fill("input[type=password]", password)
        async with self.page.expect_response(lambda r: urllib.parse.urlparse(r.url).path == "/login" and r.request.method == "POST") as answer:
            await self.page.click("button[type=submit]")
        if (await answer.value).status == 429:
            print("sign-in limit: 5 a minute for an account, all scenarios together. Trying again in a minute.", flush=True)
            await asyncio.sleep(61)
            await self.page.click("button[type=submit]")

    async def go(self, path):
        """Changes page without loading the app again. `path` has no /app, and may hold {program}.

        On a public page, it goes to another public page: open the first one with `page.goto()`.
        On the blank page that `restart()` leaves, it loads the staff app at this address.
        """
        path = path.replace("{program}", self.program or "")
        if not self.page.url.startswith(ORIGIN):
            await self.page.goto(f"{ORIGIN}/app{path}")
            return
        known = await self.page.evaluate(KNOWN_PATHS, path)
        if known is not None:
            raise ValueError(f"No page has the address {path!r}. The closest ones: {closest_addresses(path, known)}")
        change = self.page.evaluate(f"(path) => {ROUTER}.push(path)", path)
        try:
            await asyncio.wait_for(change, 10)
        except TimeoutError:
            raise TimeoutError(f"go({path!r}) did not end: a form with unsaved changes may ask to confirm.") from None

    async def open_public_link(self, kind):
        """Opens a new link of a guest, that nobody has used, and returns its address without the origin.

        `kind` is "hold" (confirm the booking), "login", "attend" (« Je viens ») or "cancel". There are 8 of each for a run.
        """
        links = PUBLIC_LINKS.get(kind)
        if not links:
            raise ValueError(f"No link {kind!r} left. There are: { {name: len(left) for name, left in PUBLIC_LINKS.items()} }")
        link = links.pop(0)
        await self.page.goto("about:blank")  # an address that only changes after its # does not load the page again
        await self.page.goto(f"{ORIGIN}{link}")

        return link

    async def record_texts(self, selector):
        """Records every text that this CSS selector shows from now on, even for an instant, for `recorded_texts()`."""
        await self.context.add_init_script(f"({RECORD_TEXTS})({json.dumps(selector)})")
        await self.page.evaluate(RECORD_TEXTS, selector)

    async def recorded_texts(self, selector):
        """The texts shown since `record_texts()` or the last page load, oldest first, with "" when it showed nothing."""
        return await self.page.evaluate("(selector) => window.recordedTexts[selector]", selector)

    async def api(self, method, path, body=None):
        """Calls the server from the page, with its session, and returns the status and the content: parsed JSON, or text.

        `path` starts with /api, and may hold {program}. Any answer comes back, a 401 or a 500 too. Only a server that
        does not answer raises an error: « Failed to fetch », or « signal timed out ».
        """
        path = path.replace("{program}", self.program or "")
        status, text = await self.page.evaluate(API_CALL, [method, path, body, START_TIMEOUT_MS])
        try:
            return status, json.loads(text)
        except ValueError:
            return status, text

    async def new_trip(self, bookings=None, minutes=120, product="Rabaska · Boucle"):
        """Adds a trip that only this scenario knows to the program, without a departure, and returns its id and those of its bookings.

        `bookings` gives the names of the people by contact: `await app.new_trip({contact: [contact, "Luc"]})`, with
        `contact = unique("Marie")`. « Rabaska » has 4 seats, « Grand rabaska · Boucle » 12. The page gets it by the sync:
        wait for it there.
        """
        products = await self.sql("SELECT id, name FROM products WHERE program_id = %s", self.program)
        product_id = next((row["id"] for row in products if row["name"] == product), None)
        if product_id is None:
            raise ValueError(f"No product « {product} ». There are: {[row['name'] for row in products]}")
        [program] = await self.sql("SELECT booking_questions FROM programs WHERE id = %s", self.program)
        answers = json.dumps({question: "Oui" for question in program["booking_questions"] or []})
        trip = {"id": new_id(), "bookings": {}}
        await self.sql(
            "INSERT INTO trips (id, program_id, product_id, scheduled_departure_at) VALUES (%s, %s, %s, now() + make_interval(mins => %s))",
            trip["id"], self.program, product_id, minutes,
        )
        for contact, names in (bookings or {}).items():
            booking_id = trip["bookings"][contact] = new_id()
            await self.sql(
                "INSERT INTO bookings (id, program_id, trip_id, contact_name) VALUES (%s, %s, %s, %s)",
                booking_id, self.program, trip["id"], contact,
            )
            for name in names:
                await self.sql(
                    """INSERT INTO booking_tickets (id, booking_id, ticket_type_id, name, country, custom_fields)
                        SELECT %s, %s, id, %s, 'CA', %s FROM ticket_types WHERE program_id = %s ORDER BY id LIMIT 1""",
                    new_id(), booking_id, name, answers, self.program,
                )
        return trip

    async def sql(self, query, *values):
        """Reads or changes the local database of the server while the scenario runs, such as a program that ends.

        Returns the rows as dicts: `await app.sql("UPDATE programs SET is_active = false WHERE id = %s", app.program)`.
        """
        return await asyncio.to_thread(run_sql, query, values)

    async def trips(self):
        """The trips of the program that have not left the calendar, soonest first, to pick one by what it has.

        `boarded` counts people, and `contacts` names the bookings that are not cancelled. `tickets` counts their tickets,
        without the seats given away: the seats that the app shows may differ on a trip that is about to leave.
        """
        return await self.sql(TRIPS, self.program)

    def sent(self, path):
        """The body of every write that a page sent to an address that holds this text, oldest first, as JSON."""
        return [request.post_data_json for request in self.writes if path in request.url]

    async def fail_writes(self, table):
        """Makes the writes to this table fail on the device, until `fail_writes(None)` or a page load."""
        await self.page.evaluate("(pattern) => { window.failingWrite = pattern }", writes_to(table) if table else None)

    async def hold_writes(self, table):
        """Makes the writes to this table wait on the device, like a slow phone, until `release_writes()` or a page load."""
        await self.page.evaluate("(pattern) => { window.heldWrite = pattern; window.heldWrites ??= [] }", writes_to(table))

    async def wait_until_held(self):
        """Waits until a write is held: what the page shows from now on, it shows during the save."""
        await self.page.wait_for_function("window.heldWrites?.length > 0")

    async def release_writes(self):
        """Lets the held writes go, in their order. Fails when there is none: the scenario then proved nothing."""
        count = await self.page.evaluate(
            "() => { window.heldWrite = null; const held = (window.heldWrites ?? []).splice(0); held.forEach((send) => send()); return held.length }"
        )
        if count == 0:
            raise AssertionError("No write was held.")

    async def fail_reads(self, table):
        """Makes the list of this table fail to load on the device, until `fail_reads(None)`.

        The lists load when the app starts: reload the page after it. One that loaded stays.
        """
        pattern = rf"^\s*select \* from\s+\W?{table}\W" if table else ""
        await self.page.evaluate("(pattern) => { sessionStorage.failingRead = pattern }", pattern)

    def header(self):
        """The app bar. The title of a page is in a `<header>` too."""
        return self.page.locator(".q-header")

    async def click_header(self, name):
        """Clicks a button of the app bar, which hides while the page is scrolled down."""
        await self.page.evaluate("window.scrollTo(0, 0)")
        await self.header().get_by_role("button", name=name).click()

    def dialog(self):
        """The dialog on top, confirmations included: their role is `alertdialog`."""
        return self.page.locator(".q-dialog").last

    async def notices(self):
        """Every text that a notice showed since the page was loaded, oldest first, with those that are gone.

        A notice that changes is there once for each text, and one that comes again is there again.
        """
        return await self.page.evaluate("window.shownNotices")

    async def wait_for_notice(self, text, timeout=ACTION_TIMEOUT_MS):
        """Until a notice held this text since the page was loaded, and returns the last one that does."""
        try:
            await self.page.wait_for_function(
                "(text) => window.shownNotices.some((notice) => notice.includes(text))", arg=text, timeout=timeout
            )
        except PlaywrightTimeoutError:
            raise AssertionError(f"No notice « {text} ». Shown since the page was loaded: {await self.notices()}") from None

        return [notice for notice in await self.notices() if text in notice][-1]

    async def wait_until_notices_leave(self):
        """Until no notice covers the page."""
        await expect(self.page.locator(".q-notification")).to_have_count(0, timeout=START_TIMEOUT_MS)

    async def open_changes_to_check(self):
        """Opens the list « Changements à vérifier » of what the server refused or warned about, and returns its texts.

        Wait with `wait_until_told()` first. Each change is a text: its name, what happened to it, and the reasons.
        """
        await self.click_header(TO_CHECK)
        await self.page.locator(".q-menu").get_by_role("button", name=TO_CHECK).click()
        changes = self.dialog().get_by_role("listitem")
        await changes.first.wait_for()

        return [re.sub(r"\s*\n\s*", " | ", text.strip()) for text in await changes.locator(".q-item__section--main").all_inner_texts()]

    async def more_actions(self, name, action, within=None):
        """Opens the menu « Plus d'actions pour {name} » and clicks an action, such as the undo of a boarding.

        For a trip, `name` is « cette sortie », and `within` its card.
        """
        menu_button = (within or self.page).get_by_role("button", name=re.compile(rf"^(Plus d'actions|More actions) .*{re.escape(name)}"))
        await menu_button.click()
        items = self.page.locator(".q-menu .q-item:visible")
        await items.first.wait_for()
        wanted = items.filter(has_text=action)
        if await wanted.count() == 0:
            names = await items.locator(".q-item__section--main").all_inner_texts()
            raise AssertionError(f"No action « {action} » for « {name} ». There are: {names}")
        await wanted.click()

    async def choose(self, field, option):
        """Chooses an option of a select, given its label or its locator, and the text of the option.

        The options open in a menu, or in a dialog on a phone, and only the first ones of a long list are in the page.
        """
        select = self.page.get_by_label(field).first if isinstance(field, (str, re.Pattern)) else field
        # On a phone, the input of a select that filters its options ignores the clicks: its field takes them.
        box = select.locator("xpath=ancestor-or-self::*[contains(concat(' ', @class, ' '), ' q-field ')][1]")
        # The middle of a field with several choices can be the cross that removes one.
        arrow = box.locator(".q-select__dropdown-icon")
        await (arrow.first if await arrow.count() else box).click()
        options = self.page.locator("[role=option]:visible")
        await options.first.wait_for()
        wanted = options.filter(has_text=option).first
        previous = None
        while await wanted.count() == 0:
            seen = await options.all_inner_texts()
            if seen == previous:
                raise AssertionError(f"No option « {option} ». The last ones are: {seen[-10:]}")
            previous = seen
            await options.last.scroll_into_view_if_needed()
            await options.last.hover()
            await self.page.mouse.wheel(0, 400)
            await self.page.wait_for_timeout(300)
        # « Navigué » rather than « Jamais navigué », when both are there.
        exact = options.filter(has_text=re.compile(rf"^\s*{re.escape(option)}\s*$")) if isinstance(option, str) else wanted
        await (exact.first if await exact.count() else wanted).click()

    async def describe(self):
        """Prints what the page shows, in text."""
        try:
            state = await asyncio.wait_for(self.page.evaluate(VISIBLE_STATE), 5)
        except Exception as error:
            state = {"unreadable": str(error).splitlines()[:1]}
        for name, value in state.items():
            if value:
                print(f"  {name}: {value if isinstance(value, str) else ' | '.join(value)}", flush=True)

    def sync_button(self):
        return self.page.locator("header button[aria-label*='ync']")

    def sync_badge(self):
        return self.sync_button().locator(".q-badge")

    async def wait_until_waiting(self, timeout=START_TIMEOUT_MS):
        """Until the app says that changes wait on the device."""
        await expect(self.sync_badge()).to_have_text(re.compile("[↑!]"), timeout=timeout)

    async def wait_until_told(self, timeout=START_TIMEOUT_MS):
        """Until the server refused a write, or accepted it with a warning. The sync button then keeps its badge."""
        await expect(self.sync_button()).to_have_attribute("aria-label", TO_CHECK, timeout=timeout)

    async def wait_until_sent(self, timeout=START_TIMEOUT_MS):
        """Until the sync button has had no badge for a second: connected, with nothing left to send or receive.

        The badge appears a moment after the click that writes, so its absence right after proves nothing. Fails at once
        when the server refused a write or warned about it: `wait_until_told()` expects that.
        """
        deadline = time.monotonic() + timeout / 1000
        while True:
            label = await self.sync_button().get_attribute("aria-label", timeout=timeout)
            if TO_CHECK.search(label):
                raise AssertionError(f"The server refused a write or warned about it. {label}. Shown: {await self.notices()}")
            if time.monotonic() > deadline:
                raise AssertionError(f"Not sent after {timeout / 1000:.0f} s. {label}")
            if await self.sync_badge().count() > 0 or not SYNCED.search(label):
                await self.page.wait_for_timeout(100)
                continue
            try:
                await self.sync_badge().first.wait_for(state="attached", timeout=1000)
            except PlaywrightTimeoutError:
                return


def run_sql(query, values):
    import psycopg  # only in the image of browser.sh
    from psycopg.rows import dict_row

    lines = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../.env")).read().splitlines()
    env = {name: value.strip("\"'") for name, _, value in (line.partition("=") for line in lines)}
    with psycopg.connect(
        host="127.0.0.1",
        port=env.get("FORWARD_DB_PORT") or 5432,
        dbname=env["DB_DATABASE"],
        user=env["DB_USERNAME"],
        password=env["DB_PASSWORD"],
        row_factory=dict_row,
    ) as connection:
        cursor = connection.execute(query, values)
        return cursor.fetchall() if cursor.description else []


@contextlib.asynccontextmanager
async def file_lock(path):
    """Held by one scenario at a time, whatever its container. It ends with the scenario, even one that is killed."""
    with open(path, "w") as file:
        while True:
            try:
                fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                await asyncio.sleep(0.2)
        yield


def writes_to(table):
    """The SQL that writes to this table, as a pattern."""
    return rf"^\s*(insert into|update|delete from)\s+\W?{table}\W"


def new_id():
    """An id like those of the server. In lower case: the device does not link a row to an id in capitals."""
    value = (time.time_ns() // 1_000_000 << 80) | int.from_bytes(os.urandom(10))
    return "".join("0123456789abcdefghjkmnpqrstvwxyz"[value >> shift & 31] for shift in range(125, -1, -5))


def time_of(path):
    """When this file was last replaced, or None without one."""
    return os.stat(path).st_mtime_ns if os.path.exists(path) else None


def unique(text):
    """This text with an end that no other run has, for a name that a scenario creates."""
    return f"{text} {uuid.uuid4().hex[:6]}"


def mails(to, limit=20):
    """The last emails to this address in Mailpit, newest first, with their `Subject`, `Text` and `HTML`."""

    def read(path):
        return json.load(urllib.request.urlopen(MAILPIT + path))

    query = urllib.parse.urlencode({"query": f"to:{to}", "limit": limit})

    return [read(f"/message/{message['ID']}") for message in read(f"/search?{query}")["messages"]]


def addresses(source):
    """The line and the address of each `go()` of a scenario. A value that only the run knows becomes « x »."""
    tree = ast.parse(source)
    constants = {
        target.id: node.value
        for node in ast.walk(tree)
        if isinstance(node, ast.Assign)
        for target in node.targets
        if isinstance(target, ast.Name)
    }

    def text_of(node):
        if isinstance(node, ast.Name):
            node = constants.get(node.id)
        if isinstance(node, ast.JoinedStr):
            return "".join(part.value if isinstance(part, ast.Constant) else text_of(part.value) or "x" for part in node.values)
        return node.value if isinstance(node, ast.Constant) and isinstance(node.value, str) else None

    for call in ast.walk(tree):
        if isinstance(call, ast.Call) and getattr(call.func, "attr", "") == "go" and call.args:
            path = text_of(call.args[0])
            if path and path.startswith("/"):
                yield call.lineno, path


def closest_addresses(path, known):
    last = path.split("?")[0].rsplit("/", 1)[-1]
    near = [other for other in known if last in other.split("/")] + difflib.get_close_matches(path, known, n=5, cutoff=0.4)

    return ", ".join(dict.fromkeys(near)) or ", ".join(known)


def unknown_texts(source, app_source):
    """The texts that a scenario looks for and that the app does not have, each with the closest ones it has.

    The app puts texts together, such as « Rabaska · Boucle » or « Départ, départ de 9 h »: each part counts alone.
    """
    quoted = re.findall(r'"((?:[^"\\\n]|\\.)+)"|\'((?:[^\'\\\n]|\\.)+)\'|`([^`]+)`', app_source)
    texts = {re.sub(r"\\(.)", r"\1", "".join(groups)) for groups in quoted}
    # « Ouvrir : {name} » accepts any name.
    patterns = [
        re.compile(".+".join(map(re.escape, re.split(r"\{\w+\}", text))), re.I)
        for text in texts
        if re.search(r"\{\w+\}", text) and len(re.sub(r"\{\w+\}|\W", "", text)) > 3
    ]
    everything = "\n".join(texts).casefold()

    tree = ast.parse(source)
    wanted, looked_up = {}, set()
    for call in (node for node in ast.walk(tree) if isinstance(node, ast.Call)):
        name = getattr(call.func, "attr", "")
        values = call.args if name in ("get_by_text", "get_by_label", "get_by_placeholder") else []
        values = values + [keyword.value for keyword in call.keywords if keyword.arg in ("name", "has_text")]
        for value in values:
            is_pattern = isinstance(value, ast.Call) and getattr(value.func, "attr", "") == "compile" and value.args
            text = value.args[0] if is_pattern else value
            if isinstance(text, ast.Constant) and isinstance(text.value, str):
                looked_up.add(text)
                wanted.setdefault((text.value, bool(is_pattern)), text.lineno)

    # What the scenario types, pastes or sends to the API itself.
    own = "\n".join(
        node.value
        for node in ast.walk(tree)
        if isinstance(node, ast.Constant) and isinstance(node.value, str) and node not in looked_up
    ).casefold()

    def is_known(text, is_pattern):
        if is_pattern and any(re.search(text, known, re.I) for known in texts):
            return True
        if is_pattern:
            text = re.sub(r"\\[a-zA-Z]|\[[^\]]*\]|\{[\d,]+\}|\(\?[:=!]", "\n", text).replace("\\", "")
            parts = re.split(r"[\n.^$*+?()|\[\]]", text)
        else:
            parts = [text]
        # « * » follows the label of a required field.
        parts = [part.strip() for whole in parts for part in re.split(r"[·,:*()\d/]+", whole)]

        return all(
            part.casefold() in everything or part.casefold() in own or any(pattern.search(part) for pattern in patterns)
            for part in parts
            if len(part) > 2
        )

    unknown = [(line, text) for (text, is_pattern), line in wanted.items() if not is_known(text, is_pattern)]

    for line, text in sorted(unknown):
        words = {word for word in re.findall(r"\w{4,}", text.casefold())}
        near = sorted(
            (other for other in texts if len(other) < 80 and words & set(re.findall(r"\w{4,}", other.casefold()))),
            key=lambda other: -difflib.SequenceMatcher(None, text.casefold(), other.casefold()).ratio(),
        )
        yield line, text, near[:3]


def warn_about_unknown_texts():
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../..")
    places = (
        "resources/js/utilities/locales/*.ts",
        "resources/js/components/AppLanguageSwitcher.vue",
        "lang/*.json",
        "lang/*/*.php",
        "database/seeders/LocalDemoSeeder.php",
    )
    app_source = "\n".join(open(file).read() for place in places for file in glob.glob(os.path.join(root, place)))
    for line, text, near in unknown_texts(open(sys.argv[0]).read(), app_source):
        hint = f" The app has: {', '.join(f'« {other} »' for other in near)}." if near else ""
        print(f"Line {line}: « {text} » is neither a text of the app nor of its demo data.{hint}", flush=True)


def run(scenario, phone=False, locale="fr-CA", scale=1, servers=SERVERS):
    warn_about_unknown_texts()

    async def main():
        network = Network(servers)
        await network.start()
        async with async_playwright() as playwright:
            app = App(playwright, network, phone, locale, scale=scale)
            await app.open()
            try:
                return await scenario(app)
            except Exception:
                for name, device in (("failure", app), ("failure-2", app.second)):
                    if device is None or device.page is None:
                        continue
                    network = f"app {device.network.app}, sync {device.network.sync}"
                    print(f"{'Second device' if device is app.second else 'The page'} when it failed ({network}):", flush=True)
                    await device.describe()
                    if os.path.isdir("/work"):
                        try:
                            await device.page.screenshot(path=f"/work/{name}.png")
                            print(f"  picture: {name}.png, beside the scenario", flush=True)
                        except Exception as error:
                            print(f"  no picture: {str(error).splitlines()[:1]}", flush=True)
                raise
            finally:
                if app.second:
                    await app.second.close()
                await app.close()

    sys.exit(asyncio.run(main()))
