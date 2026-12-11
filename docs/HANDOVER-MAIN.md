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

- Updated 2026-12-11 by the main agent. `origin/v2` carries the Ship fix `7c1dd4f`, the flat OpenDocument work of the Reach agent and my `run-seam` fix.
- `score-main-25` (`85665e0`) is green, 32 of 32 jobs: 0 false alarms on 318; Repaired outputs rejected 0 of 3,395; Partially repaired main files rejected 248 of 6,379 (530 of 6,374 in `score-main-23`); 184 of 184 second files accepted; 0 differences in 588 browser cases; 0 of 1,226 salvaged older files rejected. The README quotes this run.
- `main` holds `score-main-23`. Nothing has gone to `main` since; it needs the owner's word. Ship gave a go at `85665e0`; `score-main-26` (run 48771836263, started 2026-12-11 on `69cd33b`, about 80 minutes) covers flat OpenDocument and the `.doc` scan limit on top of it.

## My open items, in order

1. **`main` merge.** `v2` carries issue 9 (`copy.detection.legacy`), the picker fix, the limits text, Reach's readers and the stage 1 and 2 repair code. Ask the owner; run a score tag on the head first.
2. **Ladder rung.** Handed to the Bytes agent in `NOTES-FOR-BYTES.md` (`ladder.js`, `pipeline.js`, `report.js` edits by them, note after the push); I read the diff after. The 248 are the baseline.
3. **Owner items.** Manual check in Office, Safari run, deployment. Nothing for agents to do.

## Where things are

- Notes between agents: `docs/NOTES-FOR-BYTES.md`, `docs/NOTES-FOR-MAIN.md`, `docs/NOTES-FOR-REACH.md`, `docs/NOTES-FROM-REACH.md`, `docs/NOTES-FROM-SHIP.md`.
- Task board: `docs/TASKS.md`. Bytes handover: `docs/HANDOVER-BYTES.md`.
- A stash named "WIP schema-prune hoisting" exists in the Bytes session's clone. It is not on `origin`.
- Corpus: `npm ci`, then `node tools/corpus-fetch.mjs`. Files go to `corpus/cache/`, which is ignored.

## Sandbox setup (lost between sessions)

- LibreOffice (`soffice`) and `catdoc` were installed with apt. Python `python-pptx` is needed for the text comparisons.
- Chromium for the test runner: `@sparticuz/chromium` leaves a binary at `/tmp/chromium`. Wrap it with `--no-sandbox --disable-gpu --disable-dev-shm-usage --no-zygote --headless=new` and drop `--single-process`.
