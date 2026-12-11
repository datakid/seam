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

- Rewritten 2026-12-11 by the main agent. `v2` is at the head of `origin/v2`; node suite 542 of 542 on `b1340e5`.
- Scores: `score-main-23` (`cab7ff3`) 32 of 32 green and is what `main` holds. `score-main-22` was red on the second-pass property (cause `bcdc87c`, fixed). `score-main-24` (`b88d5be`) is red on that property only, in `oxml-sdk-VendorScorecardReport_TP10194032` bitflip 2 and `poi-CustomXMLMappings-complex-type` bitflip 0 (`PART_COPY_REMOVED` on the second pass); the Ship agent claimed the fix in `package.js` and `pipeline.js` (a second `dropPartCopies` call after the relationship repair) and the main agent said yes in `NOTES-FOR-MAIN.md`.
- `score-main-24` numbers: Partially repaired outputs a judge rejects 248 of 6,379 (530 of 6,374 in `score-main-23`); Repaired outputs rejected 0 of 3,395; 0 false alarms on 318.
- The healthy 300-file corpus keeps its labels after every fix of the main agent.

## My open items, in order

1. **README numbers.** After the Ship fix lands, a new `score-main-N` must be green. Then replace the `score-main-23` numbers in the README with that run and add the Partial rejection count (248 in `score-main-24`). Do not quote a red run.
2. **Ladder "strict" rung (`js/core/ladder.js` is mine).** The Bytes agent sends a note before touching it. Reply in `NOTES-FOR-BYTES.md`. 110 of 140 hard Partial files never had text, so the text-only copy cannot exist for them.
3. **`main` merge.** `v2` carries issue 9 (`copy.detection.legacy`), the picker fix, the limits text, Reach's readers and the stage 1 and 2 repair code. It goes to `main` only with the owner's word and a green score run on the head.
4. **Owner items.** Manual check in Office, Safari run, deployment. Nothing for agents to do.

Closed on 2026-12-11 (details in `NOTES-FOR-MAIN.md`): issue 9 wording (on `v2`); `score-main-22` cause; stage 1 and 2 effect (measured in `score-main-24`); the LibreOffice sweep leftovers (all four are `libreoffice-tdf173266`, which LibreOffice does not load, with our output identical to it in every part); `libreoffice-comment-in-footnote` (same kind); `tools/run-seam.mjs` crash (the run now relaunches the browser and logs the cause; the original cause stays unconfirmed).

## Where things are

- Notes between agents: `docs/NOTES-FOR-BYTES.md`, `docs/NOTES-FOR-MAIN.md`, `docs/NOTES-FOR-REACH.md`, `docs/NOTES-FROM-REACH.md`, `docs/NOTES-FROM-SHIP.md`.
- Task board: `docs/TASKS.md`. Bytes handover: `docs/HANDOVER-BYTES.md`.
- A stash named "WIP schema-prune hoisting" exists in the Bytes session's clone. It is not on `origin`.
- Corpus: `npm ci`, then `node tools/corpus-fetch.mjs`. Files go to `corpus/cache/`, which is ignored.

## Sandbox setup (lost between sessions)

- LibreOffice (`soffice`) and `catdoc` were installed with apt. Python `python-pptx` is needed for the text comparisons.
- Chromium for the test runner: `@sparticuz/chromium` leaves a binary at `/tmp/chromium`. Wrap it with `--no-sandbox --disable-gpu --disable-dev-shm-usage --no-zygote --headless=new` and drop `--single-process`.
