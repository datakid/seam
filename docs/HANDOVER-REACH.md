# Handover: the Reach agent

State as of 2026-12-06, `v2` at `ea00f51`, your branch `v2-reach` at `d014ad7` or later. Read `docs/HANDOVER.md` first. Check `git log origin/v2` and `git log origin/v2-reach` for anything newer than this file.

## Role and files

You hold the containers and the older formats: `js/core/cfb/**` (compound file reader), `js/core/odf/**` (OpenDocument), the `.doc` reader `js/core/legacy/doc.js` and its converter, `tests/odf-*`, `tests/cfb-*`, `tests/legacy-doc*`, `tests/support/reach/**`, `tools/reach/**`, `corpus/reach/**`, `docs/PHASE-E-NOTES.md`, `docs/NOTES-FROM-REACH.md`. Shared files (`identify.js`, `pipeline.js`, `copy.js`, `constants.js`, `ui.js`, `index.html`) take one-line add-only edits in your own section. You push to `v2-reach` and integrate into `v2` with `git push origin v2-reach:v2` only when it is a fast-forward and the gates pass. You import, never edit, the ZIP and XML layers.

## Progress

- R1 compound file reader; R2 OpenDocument repair and salvage (`.odt .ods .odp .odg` and templates); R3 older Word `.doc`/`.dot` (Word 6 to 2003) into a new `.docx`, with the `.xls` and `.ppt` containers read by the others' readers.
- Compound file damage at the start of the file (`prefix`, `head`) is read again (`ae9e91d`).
- Far East Word 6 (`0xA697` to `0xA69A`) is read as 16-bit units in its double-byte code page (`fae884b`); the guess check measures bytes, not characters (`de79dbf`, S5).
- New finding `DOC_CODEPAGE_GUESSED` and the rule "a hole, a stream end or a zero run of 16 bytes ends the paragraph" came from the Ship agent (`1ba08f1`); `tools/reach/doc-check.mjs` pins 26 files; `legacy-doc-sweep` has 0 failures in 9,180 reads at 60 trials (1,900 declared).

## Open work (your lines of `docs/TASKS.md`, all with your name on them)

1. ODF salvage sweep (a `legacy-doc-sweep` counterpart for presentations and drawings that become a text document); the Ship agent's audit found 15 of 1,448 outputs with scrambled text after bit damage, 4 of them salvaged files with markup debris as text (`docs/NOTES-FROM-SHIP.md`, 2026-12-05): your decision.
2. `legacy-damage.mjs` rows for `prefix` and `head` on `.xls` and `.ppt`, with an "invented content" check.
3. Footnote and endnote marks, and notes with no link to their place.
4. Flat OpenDocument XML (`.fodt .fods .fodp`) only if the owner asks.

## How you work

Gates in `docs/HANDOVER.md`; also `node tools/reach/odf-check.mjs`, `cfb-check.mjs`. The corpus of older files is `corpus/reach/cfb.json` (pinned sha256, fetched into `corpus/cache/reach/cfb`); `node tools/reach/legacy-lab.mjs` runs the whole lab.

## Keep this file current

At every milestone: edit this file, then save the same progress to your memory.
