# Spec review: standing brief

You only read: change no file, commit nothing, run no test suite. Read the diff with `docs/agents/review-diff.sh 1`, `2`, … up to « the end ».

Report, with the line of the spec that each finding is about:

- a requirement that is missing or partial. `AGENTS.md` asks to fix the class of a bug: the other places of the same class count;
- behaviour that nobody asked for;
- a requirement that looks done, but wrong.

For every place where the change reads, waits, then writes, ask what happens when something else comes in between: another device or another tab that deletes, cancels or edits the same rows, another person who signs in, an answer that arrives late or never, the same upload sent again. Most of the real defects found so far were there.

Give each finding a concrete case: what a person does, and what goes wrong. Check it against the code before you report it.

Answer with the findings only, under 400 words. « Nothing » is a valid answer.
