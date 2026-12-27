---
name: coordonnateur
description: Corriger les tickets un par un, chacun par un nouveau sous-agent, avec validation et fermeture, puis une rétro du lot.
disable-model-invocation: true
---

# Coordinator

You decide, brief and verify. One fresh subagent at a time writes the code, because they all share this working tree. The arguments name the tickets; without any, take every open one.

Running this skill is the user's go-ahead to spawn the subagents, push to `staging`, comment on and close the tickets of the batch, and open a ticket for each defect found on the way.

## 1. Fix the batch

Read every ticket in full, comments and blockers included (`docs/agents/issue-tracker.md`). The batch is fixed now: a ticket opened later is reported at the end, not started. A `needs-triage`, `needs-info`, `ready-for-human` or `wontfix` ticket joins only if the user named it.

Order it: blockers first, then small and clear tickets, then the ones waiting for a decision.

Done when each ticket is in the batch with a place, or left out with a reason.

## 2. Settle the decisions

Find where each ticket is ambiguous, risky, or marked as to be discussed. Search and read excerpts: the subagent reads the files in full, and your context must last the whole batch. Ask the user everything at once, within the number of questions their instructions allow, each with your recommendation and what it changes for a guest or for staff. Settle the rest yourself and say so in the final report.

Start the tickets that wait for no answer.

## 3. Run each ticket

Finish a ticket before the next one starts.

### Brief

Spawn a new subagent. Its prompt has:

- "Read `.ai/skills/coordonnateur/BRIEF.md` first and follow it."
- the ticket word for word, with its number;
- the user's decisions, marked as such, apart from your own suggestions;
- the paths and lines you already found, without their content, and related closed tickets;
- the expected behaviour, with the cases a hurried reader would miss: offline devices, old queued uploads, existing rows, staff against guests, keyboard and phone;
- what done looks like, and the attribution line for its commits.

If it stops on a product question, take it to the user and continue the same subagent with the answer.

### Verify

A report is a claim. Check it yourself:

- `git log origin/staging..` lists only this ticket's commits, and the tree holds nothing else of it. Files changed by another session stay as they are.
- Read every page of `docs/agents/review-diff.sh <page>`, up to « the end »: the code first, then the tests, to skim for the behaviour they claim. Any other way to shorten a diff hides its end.
- Run `docs/agents/check-commit.sh`: it checks the last commit alone, whatever else is in the tree. « Already checked » is a success of the subagent on the same files.
- Try whatever the report says was not tried and that a user would see: the phone size is the usual gap.
- Copy its « Friction » lines, and your own, with the ticket number, to a file of your scratchpad: your context is summarized several times during a batch. Warn the next brief of a trap it may meet. The second time a cause appears, fix it in the repo before the next ticket: a function or a check rather than a line in a guide.
- What the deploy needs is in a `Deploy:` trailer of the commit (`AGENTS.md`, Commits).

Send a defect back to the same subagent, which still has the context.

### Close

Push `staging`. Comment on the ticket in the user's language: what changed for people, the commit, what to do when deploying, what was not tried. Then close it, and tell the user in two or three lines.

Open a `needs-triage` ticket now for each defect that the subagent or you saw and left alone, after a search for one that covers it: what a person notices, the cause if it is known, the files, and whether it was reproduced. A defect kept for the final report gets lost.

Done when the ticket is closed, each defect has a number, and `git status` shows `staging` level with `origin/staging`.

## 4. Retro

One for the whole batch, once the last ticket is closed. Read `~/.claude/plugins/cache/mattpocock/mattpocock-skills/*/skills/engineering/retro/SKILL.md` and follow it, from the friction file and the logs of the session, subagents included. Measure across the tickets what no subagent could see alone: failed runs, repeated checks, slow commands. Present the candidates in the report, and apply those the user chooses.

## 5. Report

- Wait for the CI of the last push and give its result.
- One line per ticket, then the steps for deploying, from the `Deploy:` trailers, the decisions you or a subagent took, and what nobody tried.
- Give the candidates of the retro, the most costly first, and ask which to apply.
- List the tickets opened meanwhile by number, those that need a decision first, and ask whether to go on.

If you are cut short, stop the running subagent, and commit or describe what it left in the tree. Say which tickets are closed and which have not started.
