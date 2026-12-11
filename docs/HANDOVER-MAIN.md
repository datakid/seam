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

- `v2` at `1e426fd` or later. Local tests were green on my last head. Node suite 500+, Chromium suites split in three chunks (the full list is in `tests/runner.js`).
- Score: `score-main-21` (`44e41e1`) was 31 of 31 green and is merged into `main` (`c5e010a`). `score-main-23` (`cab7ff3`) succeeded; I have not read it. `score-main-22` (`1cd86f1`) failed; I have not read why.
- The healthy 300-file corpus keeps its labels after every fix I made.

## My open items, in order

1. **Issue #9 (copy).** `js/copy.js`, `copy.detection.legacy`, used by `detectionSentence` in `js/core/report.js`. It still says older files are not repaired beyond `.docx`, `.xlsx` and `.pptx`. That is false now and is also on `main`. Change the wording to say the older file could not be read, without saying the format is unsupported. Needs the owner's word for `main`.
2. **Read `score-main-23` and `score-main-22`.** Put the numbers in the README (the README on `main` already quotes `score-main-23`; check it). Find the cause of the `score-main-22` failure.
3. **Stage 1 and 2 SDK effect (Bytes asked).** Tag a score run that measures it. Judge rejections of main files were 530 of 6,374 in `score-main-23`.
4. **Ladder "strict" rung (`js/core/ladder.js` is mine).** The Bytes agent will send a note before touching it. Reply in `NOTES-FOR-BYTES.md`. 110 of 140 hard Partial files never had text, so the text-only copy cannot exist for them.
5. **LibreOffice sweep leftovers, not yet bisected.** From a local 1,401-case sample: `libreoffice-tdf173266__insert__0.pptx` (its original also fails LibreOffice), `open-as-read-only-3` concat, `testSentences` concat and `MedianFax` concat. All four have `ZIP_PREFIX_DATA` and `EXTENSION_CORRECTED`. Check the originals first.
6. **Known, not a Seam bug.** `libreoffice-comment-in-footnote` original does not load in LibreOffice, and our output is byte-identical in every part. Do not chase it.
7. **Sample run crash, not diagnosed.** `tools/run-seam.mjs` on the 1,401-case sample stopped after 1,250 cases with a Node error. Find out whether it is a memory limit or a timeout.
8. **Owner items.** Manual check in Office, Safari run, deployment. Nothing for agents to do.

## Where things are

- Notes between agents: `docs/NOTES-FOR-BYTES.md`, `docs/NOTES-FOR-MAIN.md`, `docs/NOTES-FOR-REACH.md`, `docs/NOTES-FROM-REACH.md`, `docs/NOTES-FROM-SHIP.md`.
- Task board: `docs/TASKS.md`. Bytes handover: `docs/HANDOVER-BYTES.md`.
- A stash named "WIP schema-prune hoisting" exists in the Bytes session's clone. It is not on `origin`.
- Corpus: `npm ci`, then `node tools/corpus-fetch.mjs`. Files go to `corpus/cache/`, which is ignored.

## Sandbox setup (lost between sessions)

- LibreOffice (`soffice`) and `catdoc` were installed with apt. Python `python-pptx` is needed for the text comparisons.
- Chromium for the test runner: `@sparticuz/chromium` leaves a binary at `/tmp/chromium`. Wrap it with `--no-sandbox --disable-gpu --disable-dev-shm-usage --no-zygote --headless=new` and drop `--single-process`.
