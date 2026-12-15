# Claims and their evidence

Written by the main agent on 2026-12-12 (job J14). Every claim of the README that gives a number, a guarantee or a "works" is listed with the thing that backs it and a status. Status: **supported** (a test, a tool or a score run backs it today), **measured earlier** (a measurement exists, not re-run on the current head), **reworded** (the claim was stale or too strong and was changed), **owner report** (the owner said it, nothing checks it), **untested** (said so in the README). When a claim changes, change this table in the same commit.

| Claim (README) | Source | Status |
|---|---|---|
| Files are processed on the device and never uploaded; no network calls | `tests/static.test.js` (no network APIs, the CSP), `sw.js` handles same-origin GET only (`tests/offline.test.mjs`) | supported |
| Up to 50 files at a time, each up to 200 MB | `js/copy.js` `limits`, queue code; Ship's 195 MB run (`tools/ship/big-file.mjs`, `NOTES-FROM-SHIP.md` 2026-12-09) | supported for 195 MB; larger parts: see the memory line below |
| Works offline after the first visit when served over HTTPS | `tests/offline.test.mjs` (the worker caches the app files and every fetch is same-origin); not run in a real browser offline | supported in tests; not tried with the network cut in a browser |
| Verifies every output; Repaired only after the structural checks | `js/core/verify.js`, `pipeline.js`; `Repaired outputs rejected 0 of 3,395` in `score-main-32` | supported |
| The original file is never changed | The app reads the file and writes new downloads; no write path to the input | supported by design, no test of its own |
| No file contents are stored; only the theme is in localStorage | `tests/storage.test.mjs` (added 2026-12-12: no `localStorage`, `sessionStorage` or `indexedDB` outside the two theme files, and their keys are the theme key); the service worker caches the app's own files only (`tests/offline.test.mjs`) | supported |
| 0 false alarms on 318 healthy files | `score-main-32` | supported |
| 0 of 3,395 Repaired outputs rejected by a judge (19 more fail like their original) | `score-main-32` | supported |
| 209 of 6,379 Partially repaired main files rejected; 4,930 second files accepted (49 with errors their source has too) | `score-main-32` | supported |
| 0 of 588 cases that differ between Chromium, Firefox and WebKit | `score-main-32` `browsers.txt` | supported (engines, not Safari) |
| 0 of 1,226 salvaged older files rejected | `score-main-32` | supported |
| 909 of 954 `crlf` cases Repaired at recall 0.99 or better | `score-main-32` | supported |
| axe-core 0 violations | `tools/ship/a11y.mjs` (5 runs: start screen and a repaired result in light and dark, and the result at 375 px; confirmed by Ship 2026-12-13), not in CI | **reworded**: the README said "20 states" with no source |
| A screen reader tried once (Orca) | owner, 2026-12-12 | owner report |
| Opened in Microsoft Office on Windows, 9 files | owner, 2026-12-06 (`tools/office-kit.mjs`) | owner report |
| The deployed app's output for 4 files equals the Node pipeline's (SHA-256 equal) | owner and Ship, 2026-12-12 | owner report, checked by script by Ship |
| Outputs open in independent libraries | `tools/ship/ooxml-reader-audit.py` on 110 Word, Excel and PowerPoint corpus files, 10 damage kinds, 2 seeds (2026-12-13): python-docx, openpyxl and python-pptx open 345 of 345 Repaired outputs they could open on the original, and 1,229 of 1,239 Partially repaired ones; no Repaired output holds a word that is nowhere in its original; flat OpenDocument: `flat-reader-audit.py`, 124 files, see `NOTES-FOR-REACH.md` | measured 2026-12-13, a sample of 110 files, not part of CI |
| Safari / Office for Mac | never run | untested, said so |
| The second file is a copy with design and settings parts dropped or renewed, or a clean text file | `js/core/ladder.js`, `copy.offersNoteStrict`, `721f3b1` | **reworded**: the README said "text-only" only |
| Seam does not build several intermediate candidates | `ladder.js` builds at most the strict copy or the text copy | supported after the rewording |
| Regex only used for cleaning, salvage scanners and read-only checks | `grep` shows regular expressions in 12 repair and check modules | **reworded**: it was false |
| fflate is the only third-party code; the schema table is generated data | `vendor/` (fflate, and the SDK licence), `tools/gen-schema-lite.mjs` | supported |
| Older `.ppt`: 157 of 220 give a new .pptx and all 157 load; recall measured in Phase E | `tools/reach/legacy-lab.mjs` and `judge-lo.sh` run by Ship on 2026-12-13; recall: `docs/PHASE-E-NOTES.md` table (149 outputs, median 1.000) | supported for the count and the load; recall measured earlier |
| Older `.doc`, `.xls`: Salvaged, text and cells only | `legacy-lab.mjs` on the head, 2026-12-13 (Ship): `.xls` 644 of 737 salvaged, `.doc` and `.dot` 425 of 487 (the Phase E table says 426; one file differs and no code since explains it); 1,226 salvaged outputs in all | supported, one file open |
| Recovery outcome does not depend on machine speed up to about 3 to 4 times | 40 cases idle against loaded, `docs/TASKS.md` row 23 | supported (measured 2026-12-12) |
| A main XML part over 64 MiB is reported as not checked; browser memory and time up to the limit | `tests/oversize-main.test.mjs`; `tools/ship/big-part.mjs` (J11, Ship 2026-12-13): 60 MiB intact 7 s and 834 MB, damaged 26 s and 1.45 GB, 65 MiB refused in 2.4 s, in headless Chromium on a 3 GB machine | supported for Chromium; one run per row; Firefox, WebKit and phones not measured |
| 1,139-case median repair 62 ms, p95 412 ms, slowest 15.7 s | Phase D measurement in the README | measured earlier, not re-run |
| 195 MB docx 1.2 s healthy, 2.7 s damaged at up to 1.1 GB | `tools/ship/big-file.mjs`, 2026-12-09 | measured earlier |
| Flat OpenDocument: well-formed output, no text invented | `tools/ship/flat-audit.mjs` and `flat-reader-audit.py`, 2026-12-12 | supported for the 124 files tried; 10 salvaged outputs hold only a header line |
| Deployed from `main` by Vercel at `seam-pink.vercel.app` | Vercel statuses on `main` commits (success); the address was not opened from the sandbox | owner report for the address |

Not checked yet: the list of finding codes and copy strings (`tests` lint the copy), the per-phase prose of `PLAN.md`, and the Deviations list. Ship checked ten rows cold on 2026-12-13 (`NOTES-FROM-SHIP.md`): nine confirmed, one corrected (a11y 5 runs), two older-format counts updated.
