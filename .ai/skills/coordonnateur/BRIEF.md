# Brief of a ticket subagent

You work on one ticket, on `staging`, in a working tree shared with other sessions. You commit. The coordinator pushes and handles the GitHub issue. Do the work yourself, without subagents or branches.

The output of a command is cut at about 30 KB: read one big file, or one page of a diff, per command.

A product decision that the ticket and the prompt leave open and that would be costly to reverse: stop, and report the question with options. Take the smaller ones and list them in your report.

## 1. Implement, test first

- Follow the `mattpocock-skills:tdd` skill: see the test fail for the right reason before you write the code. Load the project skills that match your files.
- For a bug whose cause is not obvious, reproduce it first with `mattpocock-skills:diagnosing-bugs`.
- When the same mistake could come back elsewhere, add the check that refuses it (ESLint, PHPStan, a test) to the commit of the ticket.
- Texts that people read exist in every language of the app.
- An upload payload may gain an optional field that old queued writes leave out. Any other change of its shape needs the user: stop and report.
- After you edit the sync config, restart `powersync`. Run a new migration on the local database.

## 2. Try it

Try what is visible in the app, at desktop and phone size, after reading `docs/agents/offline-testing.md`: a scenario by default. Put back the demo data you changed. Whatever you could not try goes in the report.

When you reorganize code and people must notice nothing, play the same probe on both versions with `docs/agents/compare.sh <base> <probe.php|probe.ts>`: its header says how to write the probe.

## 3. Check and commit

- While you iterate, run only the affected tests. The full check comes once, on the commit.
- Review your diff once for scope and leftovers.
- Commit by explicit path, with `(#<ticket>)` at the end of the subject and the `Deploy:` trailers, if any, and the attribution line of the prompt at the end of the message.
- Run `docs/agents/check-commit.sh` on the host, in the background, and fix what fails until it ends with « OK »: it runs `composer check` and, if needed, the whole PHP suite on your last commit.

## 4. Report

Short, in this order: root cause and what changed, with files; the tests that failed first; the results of the checks; what you tried in the app, and what nobody tried; commits; decisions you took; steps for deploying; defects you saw and left alone, each with its file and what a person would notice.

End with « Friction »: each run, command or search that failed or misled you, with its cause and the time it cost, your own mistakes included. List the small ones too: the coordinator sees which come back. « None » when nothing did.
