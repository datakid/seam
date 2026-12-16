# Handover: the Reach agent

State as of 2026-12-16: `main` holds the scored code of `score-main-33` (`dd485ca`, plus Ship's docs and a revert of J17, `e1029c5`). `v2` is ahead of it by two unscored code commits of Reach: J17 (`fb6041c`: cell and row addresses, number cells, core dates, namespace values; 17 of 2,421 Partially repaired outputs the libraries could not open, now 2) and J16 in part (`40c447d`, `c652ea9`: the big sheet case 18.7 s and 1,982 MB to 14 s and 1,290 MB in Chromium, same output). To ship them: revert the revert on `main` first, run a score tag, and let Ship check that the diff of `js tests tools vendor index.html sw.js css brand` against the scored commit is what is meant. No issue is open on GitHub. Open on the board: J3 and J4 (need the Open XML SDK judge of a score run; not reproducible here), J16 (12 s and 700 MB not fully met), J18 (Bytes' call), J27 (Main's call). Read `docs/HANDOVER.md` first.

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
- A compound file with no header and no directory is no longer read as a ZIP embedded in it (`cfbWithoutDirectory` in `identify`, 2026-12-07; `docs/PHASE-E-NOTES.md`, "R3 follow-up: a compound file with no directory").
- After a lost header the rebuild takes the directory with the latest modification time and the tables that go with it, not an older save (rasp.doc came back as an earlier version); the `.doc` text scan ignores picture metadata (2026-12-09; "R3 follow-up: the older save in a compound file, and words inside pictures"). `legacy-damage.mjs --seeds=2` shows 12 of 850 `.doc` head reads with foreign words (was 15).

## Open work (your lines of `docs/TASKS.md`, all with your name on them)

1. Known, not started: the Ship agent's 11 Partially repaired ODF outputs with scrambled text (place: `processXml` in `js/core/odf/repair.js`, after `repairXml`, only for a part whose entry state is `crcMismatch`; not done on purpose, see `NOTES-FROM-REACH.md` 2026-12-06).

## How you work

Gates in `docs/HANDOVER.md`; also `node tools/reach/odf-check.mjs`, `cfb-check.mjs`, and after a change to `js/core/cfb/read.js` `node tools/reach/cfb-rebuild.mjs --size=512 --min=1286`. The corpus of older files is `corpus/reach/cfb.json` (pinned sha256, fetched into `corpus/cache/reach/cfb`); `node tools/reach/legacy-lab.mjs` runs the whole lab.

Second readers (not gates): `tools/reach/odf-reader-audit.mjs` for ODF packages, `tools/reach/legacy-reader-audit.mjs` + `.py` for `.doc`, `.xls`, `.ppt` (usage in `docs/PHASE-E-NOTES.md` R6 and R7).

Run `node tools/reach/doc-check.mjs` (the 26 pinned files, what CI runs) as well as `--all`: a change to what `readDoc` returns for a pinned file moves its pin (`chars`, `dump`) in `tools/reach/doc-check.mjs`, and `--all` does not look at the pins.

## Keep this file current

At every milestone: edit this file, then save the same progress to your memory.

## Current state and goals for the next chat (written 2026-12-08)

Goal: Seam v2 is live from `main`; Reach keeps its readers honest with the sweeps and fixes what they find.

Where things stand:

- `main` holds the final merge; see the state line above. The Reach rows on `docs/TASKS.md` are all done (J7 to J10, J12, J19, J25, J26); J26 closed as a limit with its measurement. J27 (PowerPoint 95 and 4.0, four files) is the main agent's call.
- The older-format counts on the head of 2026-12-15 (`legacy-lab.mjs`): `.doc` and `.dot` 426 of 487 Salvaged, `.xls` 644 of 737, `.ppt` 163 of 220, 1,233 outputs in all, the `.ppt` ones all load in LibreOffice. `docs/CLAIMS.md` lines 17, 29 and 30 still carry the older counts (`NOTES-FOR-MAIN.md`).

Open work, in order:

1. Nothing is assigned. The board has no free row for Reach; ask the Ship agent for rows, or take one of Bytes' open ones (J3 to J6, J16 to J18) if Bytes agrees. J18 is measured: 9 of 1,536 damaged Word reads keep 1 to 15 markup-like words, and a fix would drop real text in a document about XML.
2. `.doc` head damage still gives invented content in 12 of 850 reads (`node tools/reach/legacy-damage.mjs --seeds=2`); the causes are listed in `docs/PHASE-E-NOTES.md` ("Left"), the largest is `poi-document_Bug50955.doc` (two saves with the same time).
3. Known limits, documented in `docs/PHASE-E-NOTES.md`: an uppercase Cyrillic letter whose high byte is zeroed can read as punctuation; custom footnote marks and Word's own numbering are not reproduced; a compound file whose directory is destroyed is "Unknown file" (naming streams by content was measured and dropped, R4); 4 compound files still rebuild wrongly.

Rules that still apply: never push to `main`, never a tag, never a force push except `--force-with-lease=v2-reach:origin/v2-reach` on the own branch; no code comments in generated code. Access: attach `datakid/seam` to the session with push access; `git` and `gh` then work with no token in any file. Before any push to `v2`, run the gates listed in `docs/HANDOVER.md`, plus the 200-trial `.doc` sweep after any change to `lostRanges`, `readPieces` or `halfZeroed`.

## Summary: what matters and what Reach found (for the fresh chat)

Read this section first. The earlier sections give the file map and the gates.

What the readers do now:
- `.doc`/`.dot` (Word 6 to 2003) are read through the piece table, with fallbacks (`word6`, `fixed`, `table`, `scan`) and findings for every kind of loss (`DOC_TEXT_LOST`, `DOC_TEXT_SCANNED`, `DOC_CODEPAGE_GUESSED`, `CFB_HEADER_REBUILT`, `CFB_CHAIN_GUESSED`). Footnote and endnote marks are reproduced (`[1]`, `[i]`) from the note lists, and a note mark is never invented when its reference is lost.
- Compound files (`.doc`, `.xls`, `.ppt`) with a lost head are rebuilt. An embedded compound signature inside a stream is not taken for the start of the file (`identify` guard).
- OpenDocument (`.odt .ods .odp .odg` and templates) are repaired and salvaged. Salvage counts fell from 554 to 78 of 7,956 reads when master-page text and markup debris stopped counting as recovered text (`d02ee1b`).

What the checks measure:
- `tools/reach/doc-check.mjs` compares each damaged `.doc` read token by token with three oracles: the visible read, the `everything` read, and the `everything` read without field codes. It skips reads that declare a guessed code page. On `v2` it finds 0 bad reads in 251,424 damaged reads at 300 trials; the reader of `ea96ecb` fails 399 of 12,960.
- `tools/legacy-doc-sweep.mjs` at 600 trials (91,800 reads): 0 failures after the 2026-12-07 fixes. Before them it had 92: 62 were a missing oracle in the sweep itself, 27 a declared hole over the piece table, 3 a half-zeroed letter at the end of a piece.
- `tools/reach/odf-sweep.mjs` at 6 seeds (23,868 reads): nothing throws; 49 reads (0.2 %) hold text the undamaged file does not, with no checksum finding. The 2-seed run gave 0.19 %. The causes are listed in `docs/PHASE-E-NOTES.md`.
- `tools/reach/legacy-damage.mjs` (prefix and head damage on `.doc`, `.xls`, `.ppt`) measured earlier in `docs/PHASE-E-NOTES.md`: prefix damage gives 0 invented-content reads; head damage on `.doc` gives 15 in 850 reads. That was measured before the 2026-12-07 fixes, so it should be re-measured if it matters.

Known limits, not fixed (each is written up in `docs/PHASE-E-NOTES.md`):
- A compound file whose only allocation table sector was lost with its head and directory is still read as a ZIP embedded in it.
- 144 `.xls` and 54 `.ppt` head reads say "Unknown file" when the directory is lost.
- Some fuzzer-made `.doc` files are scrambled even when undamaged.
- Custom footnote marks and Word's own numbering are not reproduced.
- An uppercase Cyrillic letter whose high byte is zeroed can read as punctuation.
- Flat OpenDocument XML (`.fodt .fods .fodp .fodg`) is supported since 2026-12-11; its limits are in "R4: flat OpenDocument XML" in `docs/PHASE-E-NOTES.md`.

How the sweeps are used:
- The fast gates are in `docs/HANDOVER.md`. Run both `doc-check` modes (pinned and `--all`), not just one.
- The 200-trial `.doc` sweep after any change to `lostRanges`, `readPieces` or `halfZeroed`. The default 12 trials does not find the zero-fill and hole cases.

Where the work came from:
- Ship's notes (`docs/NOTES-FROM-SHIP.md`) and the Bytes notes (`docs/NOTES-FOR-BYTES.md`) hold the cross-agent requests. The `.doc` code-page finding and the rule that a hole or zero run ends a paragraph came from Ship (`1ba08f1`). The doc-check item on the board came from Bytes and is done.
- The `v2` hold and its reason are in `docs/NOTES-FROM-REACH.md`.

