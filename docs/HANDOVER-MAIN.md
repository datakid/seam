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

- Updated 2026-12-12 by the main agent. `score-main-29` (`316341d`, run 48944160514, first attempt) is green, 32 of 32, second pass 390 of 390 outputs clean: 0 false alarms on 318; Repaired outputs rejected 0 of 3,395; Partially repaired main files rejected 209 of 6,379; 162 of 162 second files of rejected main files accepted; 4,930 of 4,930 second files accepted (49 with Open XML SDK errors their source has as well); 0 browser differences in 588; 0 of 1,226 salvaged older files rejected; highest heap growth 1,527 MB. The README quotes it.
- `main` was fast-forwarded to the `v2` head that holds `316341d` plus docs and README only (owner's word to the main agent: wait for `score-main-29`, then merge). Ship's note says the owner told the Ship chat to push `7f4f003` exactly; the two instructions differ, the main agent followed the one given in its own chat and told the owner.
- Known limits: Seam has not been opened in Microsoft Office for Mac; the Office checks were made on Windows only, on nine files (owner has no Mac Office).

## My open items, in order

1. **Next merge** needs a green score tag on the head and the owner's word.
2. **Heap and timing.** Highest heap growth 1,527 MB; slowest case 27 s. Watch if either grows.
3. **Owner items.** Screen reader test, live site check. Safari will not be run (owner, 2026-12-12; nobody on the project has one); the README says Safari is untested and WebKit is only the engine. Never write that Safari works.

## Where things are

- Notes between agents: `docs/NOTES-FOR-BYTES.md`, `docs/NOTES-FOR-MAIN.md`, `docs/NOTES-FOR-REACH.md`, `docs/NOTES-FROM-REACH.md`, `docs/NOTES-FROM-SHIP.md`.
- Task board: `docs/TASKS.md`. Bytes handover: `docs/HANDOVER-BYTES.md`.
- A stash named "WIP schema-prune hoisting" exists in the Bytes session's clone. It is not on `origin`.
- Corpus: `npm ci`, then `node tools/corpus-fetch.mjs`. Files go to `corpus/cache/`, which is ignored.

## Sandbox setup (lost between sessions)

- LibreOffice (`soffice`) and `catdoc` were installed with apt. Python `python-pptx` is needed for the text comparisons.
- Chromium for the test runner: `@sparticuz/chromium` leaves a binary at `/tmp/chromium`. Wrap it with `--no-sandbox --disable-gpu --disable-dev-shm-usage --no-zygote --headless=new` and drop `--single-process`.
