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

- Updated 2026-12-12 by the main agent. `score-main-30` (`ee267c2`, run 49016637442, first attempt) is green, 32 of 32, second pass 390 of 390 clean: 0 false alarms on 318; Repaired outputs rejected 0 of 3,395; Partially repaired main files rejected 209 of 6,379; 4,930 of 4,930 second files accepted (49 with Open XML SDK errors their source has as well); 162 of 162 second files of rejected main files accepted; 0 browser differences in 588. The README quotes it.
- `main` is at `7051819` (Ship pushed it on the owner's word; it holds `ee267c2` and the docs of 2026-12-12). `v2` holds two gated code changes after it (`badb33a` flat body start, `ee267c2` compound file FAT sectors), covered by `score-main-30`. The next merge needs the owner's word, a green score tag on the final head and Ship's go; the owner wants it once the fixes are in.
- Owner items are closed: screen reader (Orca on Ubuntu, once, worked), live site (four files byte for byte the pipeline's output). Safari and Office for Mac are closed as never run; the README says so. Never write that Safari works.

- The owner's branch `origin/astra` (one commit, `b8ca9e6`, visual and engine upgrades, 2026-12-13) must be in the final project. Reach checks it and `v2` and does the merge (J25); the main agent notes it and does not duplicate the check.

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
