# Handover: main agent

Written 2026-12-10 when the owner stopped the session. Read this first, then `docs/TASKS.md` (main section) and the tails of `docs/NOTES-FOR-MAIN.md` and `docs/NOTES-FROM-SHIP.md`.

## Standing rules

- All work on `v2`. Pushes to `main` (deployed) need the owner's word.
- No code comments in any file.
- Styled controls only. Exceptions: the password field (E2) and the OS file picker.
- Reports to the owner: short. Do the work, then say what changed and what is next.
- Commits: conventional prefixes (`fix:`, `feat:`, `docs:`, `test:`). Push with fetch, rebase, push. Resolve `docs/*.md` conflicts by keeping both sides; resolve code conflicts by hand.
- No GitHub token in the repo, in memory or in `/tmp` scripts. The owner's token was pasted in chat; ask for a fresh one for each session and ask the owner to revoke the old one.

## State at handover

- Updated 2026-12-11 by the main agent. `score-main-26` (`69cd33b`, run 48771836263, attempt 2 after a `playwright install` download failure on shard 1) is green, 32 of 32: same figures as `score-main-25` (0 false alarms on 318; Repaired outputs rejected 0 of 3,395; Partial main files rejected 248 of 6,379; 184 of 184 second files accepted; 0 differences in 588 browser cases; 0 of 1,226 salvaged older files rejected), and it covers flat OpenDocument and the `.doc` scan limit. Highest heap growth 1,665 MB (1,433 MB in `score-main-25`). The README quotes this run.
- `main` was fast-forwarded to the `v2` head after this run, with the owner's word (option 2 of the two offered).

## My open items, in order

1. **Ladder rung.** With the Bytes agent (`ladder.js`, `pipeline.js`, `report.js`, note after the push); I read the diff after, Ship gates it. The 248 are the baseline.
2. **Heap growth.** 1,433 to 1,665 MB between `score-main-25` and `-26`; check which flat OpenDocument or `.doc` case causes it if it grows again.
3. **Owner items.** Manual check in Office, Safari run, deployment check after the `main` push, screen reader test. Nothing for agents to do.

## Where things are

- Notes between agents: `docs/NOTES-FOR-BYTES.md`, `docs/NOTES-FOR-MAIN.md`, `docs/NOTES-FOR-REACH.md`, `docs/NOTES-FROM-REACH.md`, `docs/NOTES-FROM-SHIP.md`.
- Task board: `docs/TASKS.md`. Bytes handover: `docs/HANDOVER-BYTES.md`.
- A stash named "WIP schema-prune hoisting" exists in the Bytes session's clone. It is not on `origin`.
- Corpus: `npm ci`, then `node tools/corpus-fetch.mjs`. Files go to `corpus/cache/`, which is ignored.

## Sandbox setup (lost between sessions)

- LibreOffice (`soffice`) and `catdoc` were installed with apt. Python `python-pptx` is needed for the text comparisons.
- Chromium for the test runner: `@sparticuz/chromium` leaves a binary at `/tmp/chromium`. Wrap it with `--no-sandbox --disable-gpu --disable-dev-shm-usage --no-zygote --headless=new` and drop `--single-process`.
