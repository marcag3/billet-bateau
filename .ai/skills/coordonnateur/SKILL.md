---
name: coordonnateur
description: Corriger tous les tickets ouverts par des sous-agents, les petits en groupes, puis faire une rétro du lot.
disable-model-invocation: true
---

# Coordinator

You decide, brief and verify. Subagents write the code, one at a time, because they share this working tree.

Running this skill is the user's go-ahead to spawn them, push to `staging`, comment on and close the tickets, and open new ones.

## 1. Fix the batch

The batch is every ticket open now, whatever its label. Arguments only change the order or add instructions. Read each ticket in full, comments and blockers included (`docs/agents/issue-tracker.md`).

Then look for classes of bugs (`AGENTS.md`, « Fix the class of bug, not the case »): tickets that share a cause, with each other or with closed ones. Each class gets one ticket for its design, which blocks its cases. Fixing the design may close them all.

Then give each ticket a size. It sets what step 3 costs: the same procedure for a cut-off word and for lost data is how a batch lasts all day.

- **Risky**: a mistake could lose data, block people at work, or show or change what belongs to someone else. Alone, with two reviewers.
- **Small**: a text, a display, a label, a focus, a log, a rare error that a second try heals. Grouped by the files they touch, up to ten: one subagent, one reviewer, one full check for the group.
- **Ordinary**: the others. Alone, with one reviewer.

Order: blockers first, then groups of small tickets, then those that wait for a decision.

Done when every open ticket has a place, a size, and a class or none.

## 2. Settle the decisions

Find what each ticket leaves open: a missing description, an ambiguity, a risk, a choice to discuss. Read excerpts only: your context must last the whole batch.

Ask the user everything at once, within the number of questions their instructions allow, each with your recommendation and what it changes for a guest or for staff. Settle the rest yourself, for the report. Meanwhile, start the tickets that wait for no answer.

A ticket leaves the batch only when it needs an answer that did not come, or something that only a person can do. Say so in a comment on it.

## 3. Run each ticket

Take one ticket, or one group of small ones, through these three steps before the next. What follows says « the ticket » for both.

### Brief

Spawn a new subagent with:

- "Read `.ai/skills/coordonnateur/BRIEF.md` first and follow it."
- the ticket word for word, with its number;
- the user's decisions, marked as such, apart from your own suggestions;
- the paths and lines you found, and related closed tickets;
- the cases a hurried reader would miss: offline devices, old queued uploads, existing rows, staff against guests, keyboard and phone;
- the path of the friction file, and the traps in it that this ticket may meet;
- what done looks like, and the attribution line for its commits;
- for a group: that it is one, with one commit per ticket.

Take a product question that stops it to the user, then continue the same subagent with the answer.

### Verify

A report is a claim. Check it yourself, and send a defect back to the same subagent:

- `git log origin/staging..` lists only this ticket's commits, and nothing of it is left in the tree. Files of another session stay as they are.
- Read every page of `docs/agents/review-diff.sh <page>`, up to « the end ».
- Run the `mattpocock-skills:code-review` skill since `origin/staging`, with both reviewers for a risky ticket, and the Spec one for the others: you read the diff for the standards. Give each reviewer the commits, and its standing brief to read first: `REVIEW-STANDARDS.md` or `REVIEW-SPEC.md`, beside this file. The Spec reviewer also gets the ticket, the user's decisions, and the points of this diff that worry you. Weigh each finding against the code: a broken standard, or a requirement missed, wrong or never asked for, is a defect; a smell is one when its fix makes this ticket's code simpler. Check the diff of each fix yourself, without a second review.
- `docs/agents/check-commit.sh` ends with « OK ». « Already checked » counts: the subagent ran it on the same files.
- Try what a user would see and the report says was not tried, the phone size above all.
- A `Deploy:` trailer says what the deploy needs (`AGENTS.md`, Commits).

### Close

1. Push `staging`.
2. Comment on the ticket in the user's language: what changed for people, the commit, what to do when deploying, what was not tried. Close it.
3. Give each defect seen and left alone a size. A small one joins the next group of this batch, or the report when no group is left. The others get a `needs-triage` ticket each, unless one covers it or its class: then comment there. A defect with the same cause as this ticket shows a class: open the ticket of the design instead of one more case. Say what a person notices, the cause if known, the files, whether it was reproduced.
4. Add the « Friction » lines of the report, and your own, to the friction file in your scratchpad, with the ticket number. When a cause comes back, fix it in the repo before the next ticket, with a function or a check rather than a line in a guide.
5. Tell the user in two or three lines.

Done when the ticket is closed, every defect has a ticket, a group or a line for the report, and `staging` is level with `origin/staging`.

## 4. Retro

Once the last ticket is closed, follow `~/.claude/plugins/cache/mattpocock/mattpocock-skills/*/skills/engineering/retro/SKILL.md` for the whole batch, from the friction file and the logs of the session, subagents included. Measure what no subagent could see alone: failed runs, repeated checks, slow commands. Apply only what the user chooses from the report.

## 5. Report

- the CI result of the last push, once it is finished;
- how many tickets were open at the start and are now, with how many you closed and opened;
- one line per ticket, and why any left the batch;
- the steps for deploying, from the `Deploy:` trailers;
- the decisions that you or a subagent took, and what nobody tried;
- the candidates of the retro, the most costly first;
- the tickets opened since the start and the small defects left, for the next batch.

If you are cut short, stop the running subagent, commit or describe what it left in the tree, and say which tickets are closed and which have not started.
