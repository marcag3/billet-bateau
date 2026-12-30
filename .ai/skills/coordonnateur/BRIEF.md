# Brief of a ticket subagent

You work on one ticket, or on a group of small ones, on `staging`, in a working tree shared with other sessions. You commit. The coordinator pushes and handles the GitHub issue: you only read there (`docs/agents/gh.sh issue view <n> --json title,body,comments`). Do the work yourself, without subagents or branches.

What the prompt marks as « User's decisions » is settled. The « Suggestions » come from the coordinator, who only read excerpts: count again what they count, and drop one that the code contradicts, saying so.

Read the friction file that the prompt names: it holds the traps of this batch. Your own go in your report.

Start the commands that do not depend on each other at the same time: two scenarios, desktop and phone, a build beside unrelated tests. A script that tries or measures something lasts about a minute, unless a reliable answer needs longer.

The output of a command is cut at about 60 KB: read one page of a diff per command.

A product decision that the ticket and the prompt leave open and that would be costly to reverse: stop, and report the question with options. Take the smaller ones and list them in your report.

For a group, each ticket gets its own commit, and the group gets one pass in the app and one full check. A small ticket ends where its text ends: fix the case it names, and put its neighbours in the report. Two cases are never neighbours, and belong to the ticket: one that your change creates, and one of the class that you named in the design you chose. One that turns out larger than about 20 minutes leaves the group: say so in the report, with what you found.

## 1. Implement, test first

- Follow the `mattpocock-skills:tdd` skill: see the test fail for the right reason before you write the code. Load the project skills that match your files.
- For a bug whose cause is not obvious, reproduce it first with `mattpocock-skills:diagnosing-bugs`.
- Name the class of the bug first (`AGENTS.md`, « Fix the class of bug, not the case »). When its design is larger than the ticket, stop and report it like a product decision.
- When the same mistake could come back elsewhere, add the check that refuses it (ESLint, PHPStan, a test) to the commit of the ticket.
- Texts that people read exist in every language of the app. In a test or a scenario, copy them from `resources/js/utilities/locales/fr.ts`.
- When you change or remove a sentence, a rule or the shape of a query, search both `tests` and `resources/js/tests` for it: the old ones still expect it, often in the other language.
- An upload payload may gain an optional field that old queued writes leave out. Any other change of its shape needs the user: stop and report.
- Where your change reads, waits, then writes, ask what happens when another device, another tab or another person changes the same rows in between, or when the answer comes late. Test it: `tests/Support/RunsSimultaneousRequests.php` stops a request in the middle while another one runs.
- Think of the next person on the same device or in the same browser: what they see, and what they send in the name of the one before.
- Think of the devices that stayed offline with an old queue, of the existing rows that break a new rule and must stay editable, and of staff and guests, who do not see the same screens.
- After you edit the sync config, restart `powersync`. Run a new migration on the local database.

## 2. Try it

Try what is visible in the app, at desktop and phone size, after reading `docs/agents/offline-testing.md`: a scenario by default, with the keyboard too. Read the real names of the buttons on the page before you write the scenario. A click that Chromium cannot make is a defect of the app until you prove otherwise. The local database is disposable: change it freely, and leave it as `composer fresh` makes it when you are done. Whatever you could not try goes in the report.

When you reorganize code and people must notice nothing, play the same probe on both versions with `docs/agents/compare.sh <base> <probe.php|probe.ts>`: its header says how to write the probe.

## 3. Check and commit

- While you iterate, run only the affected tests, and ESLint on the files you changed: many rules of this project are there. The full check comes once, on the commit.
- Review your diff once for scope and leftovers.
- Commit by explicit path, and leave the files you did not change as they are, without a stash. One commit, or a few that each stand alone, with `(#<ticket>)` at the end of the subject and the `Deploy:` trailers, if any, and the attribution line of the prompt at the end of the message.
- Run `docs/agents/check-commit.sh` on the host, chained to the commit with `&&` (a hook may refuse it), with `run_in_background`, and wait for its notification. It runs `composer check` and, if needed, the whole PHP suite on your last commit, in 1 to 4 minutes. Fix what fails until it ends with « OK »: your report comes after its result.

## 4. Report

Short, in this order: root cause, its class, and what changed, with files; the tests that failed first; the results of the checks; what you tried in the app, and what nobody tried; commits; decisions you took; steps for deploying; defects you saw and left alone, each with its file and what a person would notice.

End with « Friction »: each run, command or search that failed or misled you, with its cause and the time it cost, your own mistakes included. List the small ones too: the coordinator sees which come back. « None » when nothing did.
