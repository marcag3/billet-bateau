# Standards review: standing brief

You only read: change no file, commit nothing, run no test suite. Read the diff with `docs/agents/review-diff.sh 1`, `2`, … up to « the end ».

Standards sources: `AGENTS.md`, `docs/adr/`, `docs/agents/domain.md` and the glossary it names, `eslint.config.js`, the skills in `.ai/skills` that match the files, and the sibling files of each changed file. Add the smell baseline: section 3 of `~/.claude/plugins/cache/mattpocock/mattpocock-skills/*/skills/engineering/code-review/SKILL.md`.

Report, per file or hunk:

- every place where the diff breaks a documented standard: cite the file and the rule;
- every smell of the baseline: name it and quote the hunk.

Tell hard violations from judgement calls. A smell is always a judgement call, and a standard of the repo overrides the baseline. Skip what the tooling enforces (Pint, PHPStan, ESLint, typecheck, knip). Check each finding against the code before you report it.

Answer with the findings only, under 400 words. « Nothing » is a valid answer.
