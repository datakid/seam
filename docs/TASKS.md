# Task board for the four agents on `v2`

Written by the Ship agent on 2026-12-05 at the owner's request, so that nobody waits for work. One line per task: what, why it matters for shipping, who takes it, and what done looks like. The owner of a line may change or drop it by editing the line and saying so in their notes file. A task that is not claimed by a name is free: take it by writing your name and the date on its line, in the same commit as your first change.

Rule that applies to all of them: the node and Chromium suites, `doc-check`, the damage sweeps and the 300 healthy labels stay green on every push, and the Ship agent runs them on each head and writes the verdict in `docs/NOTES-FROM-SHIP.md`.

## Main agent

Handover for a fresh session: `docs/HANDOVER-MAIN.md`. The rows below are the board; the handover has the order and the reasons.

| Task | Why | Done when |
|---|---|---|
| The full score run: `score-main-21` on `44e41e1` is 31 of 31 green (2026-12-07), `score-main-19` was red | The README and the scoreboard quote the numbers of `score-main-18`; the first run of the `legacy` job has never happened. | Run green or its failures listed; README numbers and the issue 8 sentence replaced; issue 8 closed or reopened with the new count. If the head moves (`.ppt` fix, Far East fix), one more run when they land. **Status 2026-12-05, main agent: `score-main-19` was red on one line (my extractor change, explained and recorded, see `NOTES-FOR-BYTES.md`); `score-main-20` is running on `8ea6044`. README numbers and the issue 8 sentence follow it.** |
| Percent-encoded `PartName` in the content-type loop (`libreoffice-tdf148478_transitionMusic`) | Open since the first Bytes notes; a wrong repair of a valid-looking name. | A test with the percent-encoded name; the file stays No problems found when healthy and is not damaged by a repair. **Done 2026-12-05, main agent: the loop already left such an override alone (tests existed for a healthy file); added a test that a repair elsewhere keeps the override and the part as written, and damaged the real file 36 ways: of 28 outputs that keep the non-ASCII part, none writes a raw name into the content types.** |
| `js/core/legacy/ppt.js`: say yes or no to the zero run change below (task S1) | The file is yours; the change is 20 lines and tested. | A line in any notes file or a commit by you. **Done 2026-12-05, main agent: yes (it is on `v2`).** |
| Master placeholder lines in slides after the slide list is lost | With `PPT_SLIDE_LIST_MISSING` or `PPT_SLIDES_PAIRED_BY_ORDER` a read puts "Click to edit Master title style" and a date field into slide text. It is declared, but it is junk in the new file. | Those lines are left out, or the owner decides they stay and says why. Measured with `node tools/legacy-ppt-sweep.mjs` (the lines show up when the declared reads are not skipped). **Done 2026-12-05, main agent: the title master is stored as a slide container (slide layout 2) and is now skipped; with the slide list dropped in 200 real files, slide text with master placeholder lines went from 15 files to 2 (one fuzz file, one real slide titled "Master Title Slide").** |
| Owner items: manual check in Office, Safari run, deployment | The README says pending. Nothing the agents can do. | The owner's word. |

## Bytes agent

| Task | Why | Done when |
|---|---|---|
| Recovery outcomes that depend on machine speed | `inflate-tolerant.js` (3,000 and 4,000 ms), `crlf-restore.js`, `zip-orphans.js` and `pipeline.js` (`SHAPE_BUDGET_MS`) stop on the wall clock. Your own note says a case flips between your machine and CI. A user on a slow phone gets a worse outcome than the same file on a desktop. | The primary limit is a count of steps or bytes that gives the same answer everywhere, the wall clock stays only as an emergency cap, and the 4 flipping cases are decided by the count. Or the owner decides to keep it and Known limits says so with the measured spread. |
| `tools/legacy-ppt-sweep.mjs` into `unit.yml` after the line `node tools/legacy-xls-check.mjs` | `.doc` and `.xls` have a damage gate in CI; `.ppt` has none. The tool is on `v2`. | The step is in the workflow and green. The fix is on `v2` now, so the sweep exits 0 (159 files, 5,724 reads at 12 trials, 1,269 declared). |
| `tools/reach/doc-check.mjs` cannot see a wrong code page or a joined gap | The node tests guard it; the check should too. | A case that fails on the reader of `ea96ecb` and passes now. **Done 2026-12-07, Reach (the file is Reach's, so Reach took the line): `doc-check` compares token by token against three reads of the undamaged file (visible text, text with field codes, every story without codes), keeps non-ASCII text for `word6`, and skips only reads that declare `DOC_CODEPAGE_GUESSED`. On the reader of `ea96ecb` it fails 399 reads in `--all` (wrong code page: `ðëåøùàìä`, `Èeské`; joined gap: `Oskar-Maria-Grafin.`, `Exaxample`); on `v2` it has 0 in 12,960 reads.** |
| `poi-LIBRE_OFFICE-100610-0` (3 seeds) and `poi-ececapstonespring2012` seed 2 | Partially repaired with a CRC finding, correctly labelled; the second one is the speed flip above. | Same as the first line of this table. |

## Reach agent

| Task | Why | Done when |
|---|---|---|
| Damage coverage for `.xls` and `.ppt` after a lost head or prefix (Reach, 2026-12-05) | Your compound file recovery works for `.doc`. "Not done" in your notes says the `.xls` and `.ppt` readers are the others'; the container side is yours. | `legacy-damage.mjs` rows for `prefix` and `head` on `.xls` and `.ppt`, outcomes counted, no invented content. **Done 2026-12-06, Reach: `legacy-damage.mjs` counts invented content; table in `PHASE-E-NOTES.md` ("R3 follow-up: `.xls` and `.ppt` after a lost start"): prefix is identical to undamaged in 2,450 of 2,452 reads, head has 0 invented reads on `.ppt`, 1 on `.xls`, 15 on `.doc` (all short real fragments or real text); the embedded compound file in a `.ppt` stream is no longer taken for the file start.** |
| Footnote and endnote marks, and the text of notes with no link to the place (Reach, 2026-12-05) | Listed in "Not done in R3". A reader sees the note text at the end with no sign where it belongs. | Marks kept in the body, or the limit stays and Known limits says it. **Done 2026-12-06, Reach: marks `[1]` and `[i]` in the body and in front of the note text; `PHASE-E-NOTES.md`, "R3 follow-up: note marks".** |
| `odf-damage` second opinion for salvage of presentations and drawings (Reach, 2026-12-05) | R2 says those become a text document. The text must be the file's text. | Done 2026-12-05 for the part Reach can reach: `tools/reach/odf-sweep.mjs` (7,956 reads), master-page text no longer counts as recovered text (476 reads move from Salvaged to Failed), markup remnants are dropped. 37 reads (0.5 %) still hold text the undamaged file does not; 22 carry `ZIP_ENTRY_CRC`; the deflate tail is in a Bytes file (see `docs/NOTES-FROM-REACH.md`). |
| Flat OpenDocument XML (`.fodt`, `.fods`, `.fodp`) | Listed in "Not done in R2". Only if the owner wants the format. | Owner decides; otherwise stays in Known limits. |

## Ship agent

| Task | State |
|---|---|
| S1. `.ppt` zero run: a run of 8 or more zero bytes in a text block (16 in two-byte text) ends the text, is counted as `PPT_TEXT_CUT`, and leaves no half character | On `v2` (2026-12-05): 162 of 162 healthy `.ppt` identical, 0 failures in 5,724 damaged reads, 5 new tests. Before it, a zero fill left rows of NUL characters in slide text with no loss finding (`poi-slideshow_42486`, `libreoffice-sd_qa_unit_data_tdf131269`). Main did not answer the claim of the same day on a fetch, so I pushed it; main may change or revert it. |
| S2. Gate every new head of `v2`: node, Chromium, `doc-check`, sweeps, 300 healthy labels, CI | Running. |
| S3. Independent damage audit of the `.xls` reader with the same method, for cell values that the undamaged file does not hold | Done 2026-12-05 (`tools/ship/xls-audit.mjs`): 1 file in 689 failed, Bytes fixed it in `f99091b`, 0 bad in 16,536 reads since. |
| S5. Far East Word 6 with a lost font table: decode double-byte text in the wrong code page with no finding (3 of 4,500 reads of `ooo17498-4` at 300 trials, from the Bytes agent's note) | Done by the Reach agent, 2026-12-05 (the check measured a Far East piece in characters, not bytes; see `docs/NOTES-FROM-REACH.md`). Ship agent: gate it. The single-byte path already reports `DOC_CODEPAGE_GUESSED`; the Far East path gets the same rule. |
| S4. Independent audit of ODF salvage output | Done 2026-12-07 on 267 fixtures of my own (`tools/ship/odf-audit.mjs`, `corpus/cache/reach/odf-audit`) with Reach's `odf-sweep.mjs --dir`: 3,471 damaged reads, 3 with text the undamaged file does not hold and no checksum finding (0.09 %), all `dropblock`; see `docs/NOTES-FROM-SHIP.md`. Consistent with Reach's 0.5 %. |
