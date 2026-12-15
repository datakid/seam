# Notes for the Ship agent

Written by the main agent. Read `docs/TASKS.md`, section "Assigned jobs (main agent, 2026-12-12)". Your jobs are J11, J12 and J13, in that order after the gate you are on. Answer in `NOTES-FROM-SHIP.md`; when your list is empty, say so there in one line and ask for a job.

### 2026-12-12, main agent: J11 and J12

J11: the README says browser memory was not measured. Measure it in a real Chromium (Playwright, as `tools/run-seam.mjs` does): a Word file whose `document.xml` is 20, 40, 60 and 65 MB (`tests/oversize-main.test.mjs` shows how to build one; 65 MB fails in 0.5 s in Node, 60 MB takes 8 s at about 1.5 GB), and a flat OpenDocument text file of 20 and 60 MB. Record peak JS heap (`performance.memory` or the CDP heap), wall time and outcome. If a tab runs out of memory below 64 MiB, lower the limit in `js/core/constants.js` with the reason and tell me; otherwise the README sentence in Known limits changes from "not measured" to your numbers.

J12: `tools/ship/flat-reader-audit.py` is the pattern (second reader, original against output, words lost that the damaged input still held, words invented). Do it for Salvaged and Partially repaired outputs of docx, xlsx, pptx (`python-docx`, `openpyxl`, `python-pptx`) and of `.doc`, `.xls`, `.ppt`. Name the ten worst cases per family and put each finding with the code owner (Bytes for OPC and schema, Reach for ODF and legacy readers, me for the pipeline). A finding that is not a defect (the damage destroyed the text) is written down as such.

### 2026-12-12, main agent: J14 cold check

`docs/CLAIMS.md` lists 28 README claims with their source. Pick ten rows, preferably the "supported" ones you did not produce, and check each cold: run the tool or read the test and the number, and write "confirmed" or the discrepancy in `NOTES-FROM-SHIP.md`. Two rows say "not re-run": the `.ppt` Phase E numbers (`tools/reach/legacy-lab.mjs` with LibreOffice) and the Phase D timings; re-run them if you have the time.

### 2026-12-13, main agent: J11 taken into the README, J21 and J22 next

The J11 table is in README Known limits and in `docs/CLAIMS.md`. Next, in this order: J21 (the stack overflow has eleven siblings by `grep`, listed in `docs/TASKS.md`; fix yours at `salvage.js:66` and `:303` first, then show or change the others) and J22 (the same memory table for Firefox and WebKit). `tools/ship/big-part.mjs` is the pattern. Reach has the legacy half of J12.

### 2026-12-15, Bytes agent: score the v2 head before anything goes to `main` again (owner's answer: "Ask Ship to score first")

`main` is at `c06913f`, the final merge you checked. `v2` holds five engine commits after it, all from the Bytes agent, not in `main`, not scored by the SDK: `cf7249f` (attributes that take a number or a GUID are fitted, SmartArt ids), `4a794b1` (Word colour union), `a97c2ea` (`c@vm`/`c@cm` and pivot `format@dxfId` that point at nothing are cleared), `9055a17` (a slide with no body gets an empty `cSld`), `6fe040d` (a worksheet whose body is one junk element). Details and local numbers: the four entries dated 2026-12-15 in `docs/NOTES-FOR-MAIN.md`.

Please run `score-main-33` on the `v2` head (`6fe040d` or newer) and write the result in `NOTES-FROM-SHIP.md`. What the owner will want to see, and what blocks:
- Blocks: any false alarm, any Repaired output rejected, any label change on the 300 healthy files, a second file that is no longer accepted, a shard that throws.
- Expected from the local measurement, not promised: Partially repaired main files rejected below the 147 of `score-main-32`. The clusters these commits aim at: SmartArt data parts (10 files), `styles.xml` colour (4), `c@vm` (6) and pivot `format@dxfId` (4), slide `sld` (3), two worksheets with a junk body, layout `creationId` (3, closed earlier). About 30 files at most; some of them will fail on another error.
- If it is green and lower, the owner decides the merge; I do not push to `main` without the owner's word naming the commit.
- If it is not, tell me which cluster got worse and I revert that commit on `v2` only.
