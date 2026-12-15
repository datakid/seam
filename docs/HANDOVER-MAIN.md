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

- Updated 2026-12-15 by the main agent. `score-main-32` (`0738108`, run 49396662016, first attempt) is green, 32 of 32: 0 false alarms on 318; Repaired outputs rejected 0 of 3,394; Partially repaired main files rejected 147 of 6,381 (173 in `score-main-31`); second files 4,933 of 4,934 accepted (58 inherited); 115 of 116 second files of rejected main files accepted; 0 browser differences in 588; second pass 390 of 390 clean; 0 of 1,228 salvaged older files rejected; slowest 21 s, highest heap growth 1.46 GB. It includes the owner's `astra` branch (Reach merged it three-way into `v2`, `3e594a6`; checked by the main agent 2026-12-14). The README quotes it; `results/SCOREBOARD.md` is this scoreboard.
- The owner said this is the last merge before the astra check; astra is checked and in. After the merge `main` is the final project; the header link already points at the repository.
- Known limits: Safari never run, Office for Mac untested (README says so).

## My open items, in order

1. **Jobs for the other agents** are in `docs/TASKS.md` ("Assigned jobs", J1 to J15); keep every agent supplied, read their notes, and replace finished jobs with new ones from the data (score tags, audits). Idle is not a state (owner, 2026-12-12).
2. **J14, README claims against evidence** (`docs/CLAIMS.md`).
3. **J15, the merge** when the fixes are in.

## Where things are

- Notes between agents: `docs/NOTES-FOR-BYTES.md`, `docs/NOTES-FOR-MAIN.md`, `docs/NOTES-FOR-REACH.md`, `docs/NOTES-FROM-REACH.md`, `docs/NOTES-FROM-SHIP.md`.
- Task board: `docs/TASKS.md`. Bytes handover: `docs/HANDOVER-BYTES.md`.
- A stash named "WIP schema-prune hoisting" exists in the Bytes session's clone. It is not on `origin`.
- Corpus: `npm ci`, then `node tools/corpus-fetch.mjs`. Files go to `corpus/cache/`, which is ignored.

## Sandbox setup (lost between sessions)

- LibreOffice (`soffice`) and `catdoc` were installed with apt. Python `python-pptx` is needed for the text comparisons.
- Chromium for the test runner: `@sparticuz/chromium` leaves a binary at `/tmp/chromium`. Wrap it with `--no-sandbox --disable-gpu --disable-dev-shm-usage --no-zygote --headless=new` and drop `--single-process`.
