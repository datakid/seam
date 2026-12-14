# Seam — Office file repair

Browser-only working copy based on [datakid/seam v2](https://github.com/datakid/seam/tree/v2). The original repository snapshot at `b40c134a67578300058ed7af71124a3f69b125ce` is preserved in `seam-v2.zip`, including upstream documentation, tests, development tools and CI files. The extracted app here has local changes. Historical test numbers and deployment details inside that archive do **not** describe this build. This project has no confirmed public deployment.

## Run

Serve this directory over HTTP on localhost or HTTPS, for example `python3 -m http.server 8000`. No build step. Opening HTML directly via file:// does not support the module workers.

- `/` — choose or drop files. The default queue accepts up to 50 files, each at most 200 MB. Browser memory limits can be lower.
- `/?demo=1` — generates a Word document, damages one bit in its text, and runs it through the real queue. No prefilled results.
- `/tests/` — focused browser regression tests with generated files. These tests have been written but not executed in this workspace.

Files, passwords and results stay in browser memory. Results are not a backup: download what you want to keep before clearing or leaving. The `seam-theme` preference is stored locally. The service worker caches app assets for offline use where supported. There is no document API or database. Fonts, schema data and fflate are local. The GitHub link goes to the upstream branch, not this modified copy.

## What changed here

- `js/core/bit-recovery.js` searches for a unique single-bit correction in a fully expanded XML or relationships entry with a CRC mismatch. Local and central ZIP metadata must agree on size, method and checksum. Excludes data-descriptor entries, truncated output, competing entries and ambiguous or invalid XML candidates. Limits: 1 MiB per part and 4 MiB of search input per pass. Matches are checked again for CRC and XML syntax. CRC is not proof of identity and a different corruption pattern can collide. This is not a general damaged-DEFLATE solver.
- `js/core/verify.js` checks duplicate relationship IDs and reviews all listed sheets, slides and slide masters rather than accepting one working link. Supported target roots are checked up to 1 MiB. Incomplete checks limit the content tier. Invalid candidates are withheld. The family check is no longer an unconditional pass.
- `js/core/formats/pptx.js` looks beyond the first master for a fallback layout linked back to a matching master. Substitutions are reported as design loss.
- `js/core/pipeline.js` tries an independently rechecked simplified package after failed primary verification, ahead of text salvage, where eligible. A failed optional transfer retry or alternative build need not erase a usable main result.
- `js/core/report.js` and `js/ui.js` expose available package counts, verification coverage and alternative details in the UI and text report. Counts describe stages of recovery, not a percentage of original content. Single-file reports open automatically.
- Responsive interface using the original mark, seam gradient, local fonts and theme controls. `brand/documents.svg` is the new file-picker illustration.

## Scope and interpretation

Seam attempts to repair modern Word, Excel and PowerPoint packages, including macro-enabled and template variants. It can rebuild broken directories, recover readable ZIP entries, clean malformed XML and reconcile package references. Some partial results can use another damaged copy or borrow design resources from a related healthy document. Exports and previews depend on what was recovered. Older .doc, .xls and .ppt files are text or cell salvage, not in-place repair. Visio and XLSB support is package-level. OpenDocument uses separate repair and salvage paths. Supported encrypted Office documents require the correct password; recovered files may be unencrypted.

No problems found means the implemented checks found no actionable structural damage. Repaired means a copy passed the applicable checks without detected loss. Partial results may lose content or design. A salvage file is a new document, not the original. Verification does not run Office, recalculate formulas, inspect macro behavior, guarantee fidelity or establish that all missing data was detected. Preserve originals, avoid enabling untrusted active content, and review the copies in the intended application.

## Before release

Run `/tests/`, then overlay the changed runtime files onto a separate checkout of the archived source to run the upstream suites. Update outdated demo expectations explicitly. Compare healthy-file false alarms, partial and rejected outputs, recovery recall, peak memory, browser parity and accessibility against the baseline. Open a representative set of repaired and simplified files in Office and LibreOffice and record any repair prompts or content changes. No reliability rate is claimed for this revision.

MIT licence in `LICENSE`. Third-party notices: `fonts/OFL.txt`, `vendor/fflate.LICENSE`, `vendor/open-xml-sdk.LICENSE`.
