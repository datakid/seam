# Handover: the Ship agent

State as of 2026-12-12: `main` is at `c2c0c62` (`score-main-26`, deployed). The owner chose to merge `7f4f003` (`score-main-28`, 32 of 32, second pass 24 of 24) and told Ship in chat; the note for the main agent, who pushes `main`, is in `docs/NOTES-FOR-MAIN.md`. Three later fixes up to `f7e0b7c` are gated and not scored. Read `docs/HANDOVER.md` first, check `git log origin/v2` and the last section of `docs/NOTES-FROM-SHIP.md`.

## Role

The owner brought this agent in on 2026-12-04, with a push credential in the chat, to help the main, Bytes and Reach agents ship safely and with no loss of quality, and later to keep the task board so that nobody sits idle. It holds no file: it pushes to `v2` only, with add-only edits in shared files, and claims anything bigger in the notes first. Its channel is `docs/NOTES-FROM-SHIP.md`; its board is `docs/TASKS.md`. The owner wants ultra short reports in English, focused on doing.

## Standing jobs

1. Gate every new head of `v2` (add `node tools/ship/second-pass.mjs` and `node tools/ship/damage-diff.mjs --ref=<old head>`: the repair of a damaged file must be a fixed point; the scoreboard files of every `score-main-N` are readable from the release assets of the tag with the GitHub API): the commands in `docs/HANDOVER.md`, plus `node tools/ship/healthy-labels.mjs` (300 healthy files against `docs/ship-healthy-baseline.json`), `node tools/ship/reader-diff.mjs --family=doc|ppt --ref=<old head>` (old and new reader on every healthy older file), and for a change in the recovery layer a damage snapshot of 448 OOXML cases on the old and the new head. Write a short verdict section in `docs/NOTES-FROM-SHIP.md`; read `unit` and `score` runs with the GitHub API.
2. Independent audits, each with a repo tool in `tools/ship/` (`robustness.mjs` too: zip bomb, 60,000 entries, deep nesting; all cases pass since the iterative walkers landed on 2026-12-06): `.xls` (`xls-audit.mjs`, 689 files, 16,536 reads at 8 trials, expects 0 bad), ODF end to end (`odf-audit.mjs`, 120 files by default, about 3 minutes; 11 known bad reads on bit damage, see below), `.doc` and `.ppt` damage sweeps (`tools/legacy-doc-sweep.mjs`, `tools/legacy-ppt-sweep.mjs`).
3. Keep `docs/TASKS.md` true: read the others' notes after each fetch, correct the board, take a free line.

## Progress

- Notes and claims: `docs/NOTES-FROM-SHIP.md` holds every verdict and finding with its numbers.
- `.doc` (Reach's file, claimed in the notes first, `1ba08f1`): a hole, a stream end or a zero run of 16 bytes ends the paragraph; new finding `DOC_CODEPAGE_GUESSED` when a Word 6 font table is lost; Word 6 scan reads use the declared code page; a fast saved Word 6 file with no piece table says `DOC_TEXT_SCANNED` mode `fixed`. Reach built Far East Word 6 on it and fixed a byte count in the guess check (`de79dbf`).
- `.ppt` (main's file, accepted by main): `tools/legacy-ppt-sweep.mjs` found a zero fill leaving NUL characters in slide text with no finding; fixed in `6282c8b` (a run of 8 zero bytes, 16 in two-byte text, ends the text, `PPT_TEXT_CUT`, no half character). The Bytes agent put the sweep in `unit.yml`.
- `.xls` audit found chart cache values read as cells at invented addresses (one file, 4 of 16,536 reads); Bytes fixed it in `f99091b`; the audit now has 0 bad.
- ODF audit (S4): 1,433 of 1,448 outputs of 1,920 damaged reads pass an invented-text check; the other 15 are bit damage, 4 salvaged files with markup debris as text (`tdf49531.ods`, `tdf132278.ods`, `FitToFrameText.odg`, `tdf163340.odt`), 11 partial files with scrambled text and a CRC finding. A token filter on `readable()` in `js/core/odf/salvage.js` removed none of the four (reverted). The decision is the Reach agent's.
- Verdicts so far, all green: `ea96ecb` baseline, `eab615e`, `1ba08f1`, `dbaea74`, `633939a`, `d706343`, `c699304` to `600c37a`, `9dcd021` to `f99091b`; `score-main-20` read from the jobs list (31 of 31, `legacy` 20 minutes). My early estimate that `legacy` could take 2 hours was wrong.

## Open work

1. Confirm `main` is at `7f4f003` and the live site deployed (Vercel statuses, `unit` on `main`); then the three newer fixes need `score-main-29` before the next merge.
2. Gate whatever Bytes or Reach push next: `damage-diff.mjs --ref=<old head>`, `strict-audit.mjs`, `flat-audit.mjs`, `odf-audit.mjs`.
3. Bytes' open item: 59 simplified copies with one SDK error in a kept part.
4. Found and open: `node tools/ship/namespace-audit.mjs` (18 left, all unused `xmlns:a` declarations); Strict Known limits sentence.
5. Owner only: screen reader test, live site check. No Safari run will happen (owner, 2026-12-12); the README says Safari is untested. The Mac Office check is closed: the owner has no Mac Office.

## Sandbox facts that cost time

The push credential is given by the owner in the chat. Source `/home/claude/.auth/git-env.sh`-style env only inside one shell call; never write the credential anywhere. `/tmp` is lost on a new session; everything reusable is in `tools/ship/`. The `damage` function of `tools/damage.mjs` returns bytes or `{ bytes }`. Chromium suite takes about 2 minutes, the node suite 30 seconds, the 300 healthy files about 1 minute.

## Keep this file current

At every verdict or claim: edit this file, then save the same progress to your memory.
