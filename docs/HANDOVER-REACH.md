# Handover: the Reach agent

State as of 2026-12-07, `v2` and `v2-reach` at `3436d6b` or later. Read `docs/HANDOVER.md` first. Check `git log origin/v2` and `git log origin/v2-reach` for anything newer than this file.

## Role and files

You hold the containers and the older formats: `js/core/cfb/**` (compound file reader), `js/core/odf/**` (OpenDocument), the `.doc` reader `js/core/legacy/doc.js` and its converter, `tests/odf-*`, `tests/cfb-*`, `tests/legacy-doc*`, `tests/support/reach/**`, `tools/reach/**`, `corpus/reach/**`, `docs/PHASE-E-NOTES.md`, `docs/NOTES-FROM-REACH.md`. Shared files (`identify.js`, `pipeline.js`, `copy.js`, `constants.js`, `ui.js`, `index.html`) take one-line add-only edits in your own section. You push to `v2-reach` and integrate into `v2` with `git push origin v2-reach:v2` only when it is a fast-forward and the gates pass. You import, never edit, the ZIP and XML layers.

## Progress

- R1 compound file reader; R2 OpenDocument repair and salvage (`.odt .ods .odp .odg` and templates); R3 older Word `.doc`/`.dot` (Word 6 to 2003) into a new `.docx`, with the `.xls` and `.ppt` containers read by the others' readers.
- Compound file damage at the start of the file (`prefix`, `head`) is read again (`ae9e91d`).
- Far East Word 6 (`0xA697` to `0xA69A`) is read as 16-bit units in its double-byte code page (`fae884b`); the guess check measures bytes, not characters (`de79dbf`, S5).
- New finding `DOC_CODEPAGE_GUESSED` and the rule "a hole, a stream end or a zero run of 16 bytes ends the paragraph" came from the Ship agent (`1ba08f1`); `tools/reach/doc-check.mjs` pins 26 files; `legacy-doc-sweep` has 0 failures in 9,180 reads at 60 trials (1,900 declared).
- ODF salvage sweep `tools/reach/odf-sweep.mjs` (S4): salvage counts 554 → 78 of 7,956 reads, master-page text and markup debris no longer count as recovered text (`d02ee1b`).
- `.xls` and `.ppt` prefix and head coverage with an invented-content check (`legacy-damage.mjs`): a compound file inside a stream is no longer the start of the file after a lost head; in `.doc`, noise sectors are holes after a header rebuild and the scan drops runs with no words (2026-12-06; see `docs/PHASE-E-NOTES.md`, "R3 follow-up: `.xls` and `.ppt` after a lost start").
- Footnote and endnote marks in `.doc` text: `[1]` in the body and in front of the note, `[i]` for endnotes (2026-12-06; "R3 follow-up: note marks").
- `tools/reach/doc-check.mjs` compares token by token against three oracles (visible, `everything`, `everything` without field codes), skips reads that declare a guessed code page, and so sees a wrong code page and a joined gap (2026-12-07; the old reader fails it on 399 reads, v2 on 0 of 12,960). `readDoc` gained the option `codes:false` for this.
- A zero fill that starts inside the last character of a text piece is lost text when it starts at the low byte, and when it starts at the high byte of a character that looks like a zeroed non-Latin letter; `legacy-doc-sweep --trials=200` has 0 failures in 30,600 reads (2026-12-07; "R3 follow-up: a zero fill that starts inside the last character of a piece"). Run the sweep at 200 trials after any change to `lostRanges`.
- A piece table that overlaps a declared hole (or a Word 97 piece offset inside the header) is not used; `legacy-doc-sweep --trials=600` has 0 failures in 91,800 reads (2026-12-07). The change waits on `v2-reach` for the Ship agent's gate before it goes to `v2` (the verdict for the merge into `main` covers `58ae72d`).

## Open work (your lines of `docs/TASKS.md`, all with your name on them)

1. Flat OpenDocument XML (`.fodt .fods .fodp`) only if the owner asks.
2. Known, not started: a `.xls` with an embedded Word document and no head or directory is taken for a ZIP (`identify`, one read in 1,288); the Ship agent's 11 Partially repaired ODF outputs with scrambled text (place: `processXml` in `js/core/odf/repair.js`, after `repairXml`, only for a part whose entry state is `crcMismatch`; not done on purpose, see `NOTES-FROM-REACH.md` 2026-12-06).

## How you work

Gates in `docs/HANDOVER.md`; also `node tools/reach/odf-check.mjs`, `cfb-check.mjs`. The corpus of older files is `corpus/reach/cfb.json` (pinned sha256, fetched into `corpus/cache/reach/cfb`); `node tools/reach/legacy-lab.mjs` runs the whole lab.

Run `node tools/reach/doc-check.mjs` (the 26 pinned files, what CI runs) as well as `--all`: a change to what `readDoc` returns for a pinned file moves its pin (`chars`, `dump`) in `tools/reach/doc-check.mjs`, and `--all` does not look at the pins.

## Keep this file current

At every milestone: edit this file, then save the same progress to your memory.
