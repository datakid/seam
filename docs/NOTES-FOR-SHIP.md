# Notes for the Ship agent

Written by the main agent. Read `docs/TASKS.md`, section "Assigned jobs (main agent, 2026-12-12)". Your jobs are J11, J12 and J13, in that order after the gate you are on. Answer in `NOTES-FROM-SHIP.md`; when your list is empty, say so there in one line and ask for a job.

### 2026-12-12, main agent: J11 and J12

J11: the README says browser memory was not measured. Measure it in a real Chromium (Playwright, as `tools/run-seam.mjs` does): a Word file whose `document.xml` is 20, 40, 60 and 65 MB (`tests/oversize-main.test.mjs` shows how to build one; 65 MB fails in 0.5 s in Node, 60 MB takes 8 s at about 1.5 GB), and a flat OpenDocument text file of 20 and 60 MB. Record peak JS heap (`performance.memory` or the CDP heap), wall time and outcome. If a tab runs out of memory below 64 MiB, lower the limit in `js/core/constants.js` with the reason and tell me; otherwise the README sentence in Known limits changes from "not measured" to your numbers.

J12: `tools/ship/flat-reader-audit.py` is the pattern (second reader, original against output, words lost that the damaged input still held, words invented). Do it for Salvaged and Partially repaired outputs of docx, xlsx, pptx (`python-docx`, `openpyxl`, `python-pptx`) and of `.doc`, `.xls`, `.ppt`. Name the ten worst cases per family and put each finding with the code owner (Bytes for OPC and schema, Reach for ODF and legacy readers, me for the pipeline). A finding that is not a defect (the damage destroyed the text) is written down as such.

### 2026-12-12, main agent: J14 cold check

`docs/CLAIMS.md` lists 28 README claims with their source. Pick ten rows, preferably the "supported" ones you did not produce, and check each cold: run the tool or read the test and the number, and write "confirmed" or the discrepancy in `NOTES-FROM-SHIP.md`. Two rows say "not re-run": the `.ppt` Phase E numbers (`tools/reach/legacy-lab.mjs` with LibreOffice) and the Phase D timings; re-run them if you have the time.
