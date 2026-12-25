# Seam

Open-source, in-browser repair for damaged Microsoft Office files (.docx, .xlsx, .pptx and their macro-enabled versions). It also previews what it recovered and exports the text, the sheets and the images. Plain JavaScript ES modules, no build step, no framework. Files are processed on the device and never uploaded.

## Honest position against paid tools

> Commercial repair tools (for example Stellar Repair, Kernel, Recovery Toolbox) also handle the old binary formats (.doc/.xls/.ppt) and use proprietary heuristics. Seam does not try to match them on breadth. It focuses on the damage that actually happens to modern Office files: interrupted downloads and copies, broken ZIP structure, malformed XML, and broken internal links. For those cases it uses transparent, open methods and tells you exactly what changed.

## Status

Seam v2 (`PLAN-V2.md`) Phases A to C are built and tagged (`v2.0.0-a`, `v2.0.0-b`, `v2.0.0-c`): a healthy corpus, a damage lab, independent judges and a scoreboard (A), byte-level recovery (B), and a part registry, a reference sweep, a schema table and verification tiers (C). Phase D is built in this form: the recovery inventory, a preview, three exports, the worker's own XML checker, and a repair path of two steps (repair the package, then build a second file: a copy with only the damaged design and settings parts dropped or renewed, or a clean text file) with the second file offered next to every Partially repaired result. The plan's longer ladder of five steps, each candidate scored, is not built; see Known limits. Phase F is built: an accessibility pass (axe-core: 0 violations and 0 needing review on the start screen and on a repaired result, in the light theme and in the dark theme, plus the result screen at 375 px, five runs by `tools/ship/a11y.mjs`, which is not part of CI; the start screen at 375 px is not run), measurements up to 200 MB, and offline use after the first visit. Phase E is built: xlsb and Visio files are repaired at the ZIP and XML level; password-protected Word, Excel and PowerPoint files are opened with the password you enter; OpenDocument files are repaired at the package level or have their text salvaged; older Word, Excel and PowerPoint files are read into a new .docx, .xlsx or .pptx; compound files that lost their start (extra data in front, a destroyed header) are read again. `docs/PHASE-E-NOTES.md` says what each part does not do.

What the app achieves is measured, not asserted. The latest full CI run with every job green is `score-main-33` on commit `60ccb76`, which is the code now on `main` (the first run that included the interface and engine of the owner's `astra` branch was `score-main-32`); its scoreboard is committed as [results/SCOREBOARD.md](results/SCOREBOARD.md) and the other result files are the release assets of that tag. In it: 0 false alarms on 318 healthy files; 0 of 3,394 Repaired outputs rejected by a judge, with 19 more that fail in the Open XML SDK exactly like an original the SDK cannot open, listed apart; 909 of 954 `crlf` cases Repaired at recall 0.99 or better; a Repaired pass rate of 100% in docx, pptx and xlsx, with a median of 0 Open XML SDK errors on tier 2 outputs in each family; 0 of 588 cases that differ between Chromium, Firefox and WebKit; the second pass over 390 outputs reports no problems; and 0 of 1,233 salvaged older Word, Excel and PowerPoint outputs rejected by a judge. The same run measures the second file: of 6,381 Partially repaired results, 4,934 have one and 4,933 are accepted by every judge that ran (58 of them carry Open XML SDK errors that their source file has as well, and no more); of the 98 whose main file a judge rejects and that have a second file, 97 have a second file that is accepted. Of the 6,381 Partially repaired main files, 121 are still rejected by a judge, mostly by the Open XML SDK (147 in `score-main-32`, 173 in `score-main-31`, 209 in `score-main-30`, 530 in `score-main-23`); the causes are a long tail and are tracked, not gated. Slowest case 21 s and highest heap growth 1.39 GB (Chromium, one workbook with an 18 MB sheet). The notes for each phase are in `docs/`. The app is deployed from `main` by Vercel at https://seam-pink.vercel.app; the owner approved the deployment.

Manual verification in Office: reported by the owner on 2026-12-06 for nine Repaired files built by `node tools/office-kit.mjs` (three each of Word, Excel and PowerPoint): all nine opened in Microsoft Office on Windows with no repair prompt and in LibreOffice. The filled results table was not kept, so this rests on his report. More testing is open (see the end of this file).

## What it does

- Drop or choose up to 50 files (200 MB each). Two are processed at a time in module Web Workers.
- Identifies the real type from the bytes. Word, Excel and PowerPoint files, with their macro-enabled and template versions, are repaired. Excel binary (.xlsb) and Visio (.vsdx, .vsdm, .vssx, .vssm, .vstx, .vstm) files are repaired at the ZIP and XML level only; their binary parts come back byte for byte. OpenDocument files (.odt, .ods, .odp, .odg and their templates) are repaired at the package level, or their text is salvaged into a new document when the package cannot be rebuilt. Flat OpenDocument files (.fodt, .fods, .fodp, .fodg), which hold the whole document in one XML file, are repaired as XML; a flat file has no checksum to prove the result, so one whose XML needed repair is labelled Partially repaired, never Repaired, and when its body cannot be read the text is salvaged into a new .odt or .ods. Password-protected Word, Excel and PowerPoint files are opened with the password you enter, on the device, and the package inside goes through the same repair. Older Word (.doc, .dot, Word 6 to 2003), Excel (.xls) and PowerPoint (.ppt) files are not repaired: their text or cells are read and written into a new .docx, .xlsx or .pptx, labelled Salvaged text, with the loss listed as findings; their formatting is not kept. Protected older files and encrypted OpenDocument files are Not supported. PDF, RTF, web page, image, empty and unknown files are detected and explained, not repaired.
- Repairs: truncated files, a missing or broken ZIP directory, data in front of the file, damaged entries (CRC and inflate errors), malformed XML (invalid characters, unclosed or mismatched elements, duplicate attributes, UTF-16 parts, a damaged encoding name), content types, relationships, part names, the schema of each part, and the format rules for Word, Excel and PowerPoint.
- Verifies every output. An output that fails verification is discarded and the outcome drops a level. Each output carries a tier: structural checks, or structural and content checks.
- Verification also fails an output in which a relationships part has two relationships with the same id, and for Excel and PowerPoint it checks every listed sheet, slide and slide master (the link resolves and the part is the right kind), not only the first. A part over 1 MiB is not read for this; that check is then marked as not run and the output stays at the structural tier.
- A slide that lost its layout is linked to a layout that belongs to one of the presentation's slide masters and links back to it, looking past the first master. Each relinked slide is a finding.
- Corrects one flipped bit in an XML or relationships part when the ZIP checksum names a single position, the local and central ZIP headers agree and the result is well-formed (`js/core/bit-recovery.js`). The report gives the byte offset. A checksum match is evidence, not proof of the original text.
- Corrects one flipped bit in the compressed or stored data of a part (`js/core/flate-correct.js`), where a single bit can garble everything after it. The size and checksum must be recorded twice in the ZIP and agree, and the corrected part must match both. It covers XML parts up to 1 MiB compressed and other parts, such as images, up to 256 KiB compressed. The search has a work limit; when it finds nothing, the part goes through the same recovery as before.
- When the repaired package fails verification, tries a simplified copy that drops or replaces damaged design or settings parts, ahead of text salvage, and rechecks it independently. The report lists what was dropped.
- The report shows what could be counted before repair (parts, slide and sheet links) and which checks ran or did not.
- Salvages text into a new file when the structure cannot be rebuilt. For a Partially repaired result it also offers a second file, labelled the most likely to open next to the most complete one: a copy that keeps the content and drops or renews the damaged parts that only hold design and settings, or, when that is not possible, a clean, text-only file.
- Shows a preview of the output (text, sheets or slides) and exports the text (.txt), the sheets (.csv) and the images (.zip), one file each, on demand.
- Reports every change as a finding, grouped as Lost, Repaired and Noted, with the part it concerns. Reports can be copied or saved as .txt.
- Works offline after the first visit when served over HTTPS.
- Light, dark and system themes. The theme control is a custom menu in the header. System is the default and follows the operating system setting.
- No browser-native controls are shown: no select element, no title tooltips (a styled tooltip is used), thin token-coloured scrollbars. The only native UI is the operating system file picker, which opens when you choose files and cannot be replaced by a web page, and one text field, a plain password input with a visible label, styled with the tokens so that password managers, screen readers and mobile keyboards keep working. The field appears only on the row of a password-protected file.

Outcomes: No problems found, Repaired, Partially repaired, Salvaged text, Could not repair, Not supported, Not processed.

## Run it

Any static file server works. The page uses ES modules and module workers, so it cannot be opened from file://.

```
python3 -m http.server 8000
```

Open http://localhost:8000/ for the app. Add `?demo=1` to see three sample results without loading files. The Try a sample file button runs a generated Word document with one flipped bit through the queue.

## Tests

Open http://localhost:8000/tests/ in a browser. The runner prints `PASS` and `FAIL` lines and a final `RESULT pass=N fail=M` line to the page and the console. Add `?only=zip,xml` to run files whose name contains one of the words. Node tests run with `npm run test:node`.

| Files | Cover |
|---|---|
| `copy`, `static`, `report`, `theme`, `ui`, `queue` | Copy lint and a template and severity for every finding code; the CSP and the absence of network APIs; report layout; contrast in both themes; the real page in an iframe with workers, rows, reports, downloads, exports, offers, accessibility; time budget, concurrency and limits |
| `identify`, `fixtures`, `healthy`, `idempotence`, `property` | Type detection; fixtures pass the checks; healthy files get no label change; a second pass over an output reports no problems; no input makes the pipeline throw or hang |
| `zip`, `zip-hardening`, `zip-variants` (node), `inflate`, `budget` (node), `holes`, `copies`, `donor`, `orphans`, `crlf-restore`, `cutback` | The ZIP layer: strict read, recovery, data descriptors, fifteen healthy container variants that must stay untouched, tolerant inflate, the work-counted recovery limits, zeroed runs, several copies of a part, a donor file, orphan parts, restored line endings, cut-back of damaged XML |
| `xml`, `xml-strict` (node), `ns-repair`, `schema-*`, `refsweep`, `ref-policy-excel`, `parts`, `rels-rebuild`, `ct-fix`, `inventory` | The tokenizer and cleaning; the strict well-formedness checker against a browser parser and a reference parser; namespace and declaration repair; the schema table; the reference sweep; the part registry; rebuilt relationships; content types; the recovery inventory |
| `bit-recovery` (node and browser), `flate-correct` | One flipped bit in XML text, and in dynamic, fixed and stored compressed data; wider damage is not guessed at; damaged docx, xlsx and pptx files come back with the original text part |
| `crypt`, `crypt-*` (node), `cfb-*` (node and browser) | The compound file reader; Agile and Standard decryption with every hash and key size; the password flow in the queue and the file row |
| `odf-repair` (node and browser) | OpenDocument package repair and text salvage, against files made by the generator and damaged by the lab |
| `legacy-doc`, `legacy-xls`, `legacy-xls-route`, `cfb-rebuild`, `cfb-route` (node and browser) | The older Word and Excel readers, the routes into them, and the rebuild of a compound file that lost its prefix or its header |
| `legacy-ppt-*` (node and browser) | The older PowerPoint reader (latest save only, text order, decoding, damaged and cut streams, encryption), the pptx builder, and the whole path from a compound file to a verified pptx |
| `zipkinds` | xlsb and Visio: kind detection, the ZIP and XML repair, rebuilt content types and root relationships, binary parts kept byte for byte |
| `package`, `xlsx-rules`, `notes-rule`, `large-part`, `ladder`, `salvage`, `pipeline`, `preview`, `tiers` | The Word, Excel and PowerPoint rules; parts over 64 MiB; the second offer; text salvage; the corruption matrix C1 to C18 across docx, xlsx and pptx; the preview and exports; verification tiers |
| `offline` (node), `app-imports` (node), `comments` (node), `judge-verdict` (node), `reach-section` (node), `damage` (node), `text-extract` (node), `descendants` (node), `deep-nesting` (node), `fetch-retry` (node) | The service worker against the real files; imports in `js/`; no code comments; the scoring rules for judge results; the damage lab; the text extractor; XML 20,000 levels deep, healthy and cut; the retry of the downloads in the CI checks |

The tests run in Chromium locally, and in Chromium, Firefox and WebKit in CI (the `unit` workflow, Playwright). Playwright's WebKit is an engine build, not Safari. Safari has never been run: not by the agents, not by the owner, and nobody on the project has one to test in. Seam targets Safari (PLAN.md item 19) and does not claim that it works there.

## Evidence and development tooling

Nothing in this section ships with the app. It lives in `tools/`, `corpus/`, `results/` and `.github/`, needs Node 20 or later, and runs only in development and CI.

```
npm ci
npm run test:node
npm run test:browser
npm run corpus
```

| Command | Does |
|---|---|
| `npm run test:node` | The node tests |
| `npm run test:browser` | The browser suite in headless Chromium. `--browser firefox` or `--browser webkit` for the others; `--only copy,zip` for a subset |
| `npm run corpus` | Fetches the healthy corpus, checks every SHA-256 and prints the coverage report |
| `npm run corpus:gen` | Builds the python-docx, openpyxl and python-pptx files. Needs `tools/corpus-gen/requirements.txt` |
| `node tools/damage-run.mjs --sample 0.02` | Damages corpus files with 13 seeded kinds |
| `node tools/run-seam.mjs --in <dir> --out <dir>` | Runs the real pipeline over a directory in a browser. `--checker both` also compares the worker's checker with the browser parser |
| `tools/judge-lo.sh <in> <out> --roundtrip` | LibreOffice headless: load check and re-save |
| `node tools/score.mjs --gate` | Joins results into `results/SCOREBOARD.md` and fails on false alarms or rejected outputs |
| `node tools/compare-browsers.mjs <dir> <dir>` | Lists the cases whose findings differ between two browsers, with the parts |
| `node tools/xml-differential.mjs --browser chromium` | Fuzzes the strict checker against the browser parser |
| `node tools/checker-gate.mjs <browser> <seam.json>` | Fails when the checker and the browser parser disagree in a way that is not excused |
| `node tools/zipkinds-check.mjs` | Checks xlsb and Visio repair against 24 pinned real Apache POI files (Apache-2.0). They are fetched at test time and never shipped |
| `node tools/reach/odf-check.mjs`, `doc-check.mjs`, `cfb-check.mjs`, `legacy-lab.mjs` | The OpenDocument, older Word and compound file checks and the damage lab for the three legacy readers, against pinned files and LibreOffice (see `docs/PHASE-E-NOTES.md`) |
| `node tools/legacy-ppt-check.mjs` | Reads 17 real older PowerPoint files from the pinned Apache POI commit (Apache-2.0, fetched at test time, never shipped) and compares the slide text with a brute-force scan of the same stream |
| `node tools/crypt-check.mjs` | Decrypts nine real password-protected Apache POI files (Apache-2.0), pinned by SHA-256, and compares each result with a pinned plaintext hash. It also runs the damage lab on them with the password. Files are fetched at test time and never shipped |
| `node tools/offline-check.mjs` | Loads the app, goes offline and repairs a damaged file |
| `node tools/office-kit.mjs` | Builds nine Repaired files (Word, Excel, PowerPoint from `crlf`, `head` and `bitflip` damage) with the input, the original, Seam's report and a checklist, in `results/work/office-kit/` and as one zip, for opening in Microsoft Office |
| `node tools/ooxml-precision.mjs` | Damages healthy corpus files, runs the pipeline and fails when an output holds text the undamaged file does not and the report declares no loss (130 outputs of 3,552 reads hold such text, all declared) |
| `node tools/ship/flat-reader-audit.mjs --dir D --out O` (`--pattern` picks the files), then `python3 tools/ship/flat-reader-audit.py O D` for flat OpenDocument or `python3 tools/ship/ooxml-reader-audit.py O D` for Word, Excel and PowerPoint | Damages files, runs the pipeline, and reads the original and the output with code that is not Seam's (Python `ElementTree`; python-docx, openpyxl, python-pptx, installed with pip): words lost, words found nowhere in the original, markup kept as text, outputs the library cannot open |
| `python3 tools/ship/rejected-clusters.py score-main-N` | Lists the Open XML SDK errors behind the Partially repaired main files that a judge rejects in a score run, with case ids |
| `node tools/ship/robustness.mjs` | Hostile inputs (a compressed XML bomb, 60,000 entries, XML nested 20,000 levels deep, a truncated file and more); each must end in a label in bounded time |
| `node tools/property.mjs` | Never throws or hangs, and a second pass over each output reports no problems |

The Open XML SDK judge is `tools/judge-oxml` and the Office judge is `tools/office-judge.ps1`. The full run is `.github/workflows/score.yml`; it starts when a tag named `score-*` is pushed. `docs/` holds the notes for each phase.

## Structure

```
index.html, sw.js
css/       tokens.css (verbatim copy of brand/tokens.css), themes.css, fonts.css, app.css
js/        main.js, ui.js, queue.js, worker.js, copy.js, theme.js, theme-init.js, offline.js
js/core/   bit-recovery, flate-correct, identify, zip-read, zip-recover, zip-write, zip-orphans, inflate-tolerant, budget, crc32,
           xml-clean, xml-repair, xml-strict, zipkinds, crc-math, xml-check, xml-holes, ns-repair, package, registry,
           ref-sweep, rels-rebuild, main-synth, donor, orphan-kinds, crlf-restore, inventory,
           schema-check, schema-close, schema-fill, schema-fit, schema-trim, tiers, verify,
           salvage, ladder, extract, preview, export, report, constants, pipeline
js/core/cfb/       read, route, findings, legacy (compound file reader, its findings, the route into the legacy readers)
js/core/crypt/     info, agile, standard, aes, sha, open, index (password-protected OOXML)
js/core/legacy/    doc, xls, xls-route (older Word and Excel), ppt, pptx, ppt-result (older PowerPoint)
js/core/odf/       identify, manifest, repair, salvage, write, vocabulary, findings, zip-audit (OpenDocument)
js/core/formats/   docx.js, xlsx.js, pptx.js
js/core/data/      the part registry, the reference policy and the schema table (generated data)
vendor/    fflate.module.js and its licence, open-xml-sdk.LICENSE for the schema table
fonts/     Instrument Sans (3 weights), JetBrains Mono (1 weight), OFL.txt
brand/     icon, favicon, tokens and identity board (unchanged)
tests/     see above
tools/     corpus, damage lab, judges, scoring and CI helpers (development only)
```

Every user-facing string lives in `js/copy.js`.

## Guardrails (PLAN.md section 3)

- [x] 1. No network calls (checked by `static.test.js`).
- [x] 2. Nothing is loaded from a third-party origin. Fonts and fflate are files in the repo.
- [x] 3. The CSP meta matches the specified text (checked by `static.test.js`).
- [x] 4. No file contents are stored. The only stored value is the theme choice (see Deviations).
- [x] 5. No database.
- [x] 6. The original file is never changed. Output is a new Blob.
- [x] 7. Output names follow the specified patterns.
- [x] 8. Non-XML parts pass through byte for byte (checked by `pipeline.test.js`).
- [x] 9. Repaired is only reported after the output passes the structural checks.
- [x] 10. The only content added is structural: relationships, content types, a body element. Each is reported.
- [x] 11. Every change is a finding.
- [x] 12. Loss is reported (truncation, CRC mismatches kept, removed sheets, slides, images, links).
- [x] 13. Copy lint passes.
- [x] 14. The approved phrases are "Passed structural checks." and, for outputs that also pass the schema table, "Passed structural and content checks."
- [x] 15 and 16. No framework, no build step. fflate is the only third-party code. The schema table in `js/core/data/schema-lite.js` is data, generated by `tools/gen-schema-lite.mjs` from the Open XML SDK's schema files and from the healthy corpus.
- [x] 17. Well-formedness is decided by the worker's own strict checker. DOMParser is the reference in tests and the fallback for the inputs the checker declines to judge. The tolerant tokenizer is used for repair. Regular expressions are used in many repair and check modules for short patterns (names, declarations, attribute values); nesting is read by the tokenizer and the tree parser, and well-formedness is decided by the strict checker.
- [x] 18. Heavy work runs in module workers.
- [x] 19. Layout works on mobile widths.
- [x] 23. Office testing is claimed only as the owner reported it (Manual verification in Office).
- [x] 24. Deployed from `main` by Vercel at https://seam-pink.vercel.app (owner approved, 2026-12-07).

## Deviations

Departures from PLAN.md, with the reason for each.

1. **Light, dark and system themes (owner request).** Added `css/themes.css`, `js/theme.js` and `js/theme-init.js`. `tokens.css` stays verbatim. Dark colours are overrides under `:root[data-theme="dark"]`, written in the same OKLCH style as the tokens. `theme-init.js` is a small classic script in the head so the page does not flash the wrong theme; it is a second script besides the one module. `<meta name="color-scheme" content="light dark">` was added. The theme control is a custom menu button with arrow-key, Home, End, Escape and outside-press handling, not a select element.
2. **Storage.** The theme choice (`light`, `dark` or `system`) is kept in localStorage under `seam-theme`. No file data is stored.
3. **No code comments (owner request).** None in code written for this project. `css/tokens.css` and `vendor/` are copied unchanged and keep their own comments.
4. **Well-formedness comes from our own checker.** Web Workers do not have DOMParser. `js/core/xml-strict.js` checks XML 1.0 well-formedness and namespace rules in the worker. For the few inputs it declines to judge (a DOCTYPE, a byte order mark, a lone surrogate, XML 1.1, a declared encoding other than UTF-8, a reserved namespace URI, a name with a non-ASCII character, the `xml` or `xmlns` prefix, a local name or prefix that does not start like a namespace name) the worker sends the text to the page, which checks it with DOMParser and replies. Before asking, the worker runs a light scan of its own; text it already knows is ill-formed is not sent, because Chrome builds an inline-styled error document for ill-formed input and the strict CSP reports that as a violation.
5. **Progress line.** The CSP blocks inline style changes in Chromium, including through the CSSOM. The progress line is driven by a `data-p` attribute in 5% steps and plain CSS rules.
6. **Calc chain and shared string counts.** The plan says to always remove `xl/calcChain.xml` and normalise shared string counts. That conflicts with C16 (an untouched file must report No problems found) and C2 (all parts byte-identical). Both are applied only when the content of the workbook is already being changed.
7. **Extension-only correction.** A valid file with a wrong extension is returned with its original bytes and the corrected name, not re-zipped.
8. **fflate and fonts source.** The CDN named in the plan was not reachable from the build environment. `fflate@0.8.2` `esm/browser.js` and the Latin woff2 subsets of Instrument Sans (400, 500, 600) and JetBrains Mono (400) were taken from the npm packages. Each font is over 10 KB. `OFL.txt` holds both licences.
9. **Extra files.** `core/pipeline.js` (orchestration), and under `tests/`: `harness.js`, `fixtures.js`, `corrupt.js`, `queue.test.js`, `ui.test.js`.
10. **Extra finding codes.** `ZIP_ENDS_EARLY`, `ZIP_UNSUPPORTED_METHOD`, `ZIP_PATH_DROPPED`, `CT_DEFAULT_ADDED`, `CT_MAIN_FIXED`, `ROOT_RELS_FIXED`, `REL_ID_RENAMED`, `REL_DUPLICATE_DROPPED`, `PPTX_MASTER_REMOVED`. Each has copy, a severity and a test.
11. **Extra copy.** `link.scopeShort` ("What it can repair", used on narrow screens), the theme labels, `btn.close`, notice and live-region strings, and the extension-corrected text for a file with no extension.
12. **Drag-over border.** Painted with a two-layer background (`padding-box` and `border-box`) instead of `border-image`, so the rounded corners are kept.
13. **Contrast override.** `--ink-3` on `--paper-2` measures 4.39:1 in the light theme. Report labels and part paths use `color-mix(in oklch, var(--ink-3), var(--ink) 18%)` in `app.css`. Tokens are unchanged.
14. **Report file name.** The plan does not name it. It is `<original base name> (repair report).txt`.
15. **Tools.** The plan names TodoWrite, WriteFileFromUrl and Playwright tools that were not available. npm, bash and Playwright were used instead.
16. **Scoring of outputs the SDK cannot judge.** The plan counts every Repaired output that a judge rejects. An output that fails in the Open XML SDK with the same message as an original the SDK cannot open is listed under its own heading and left out of that count, and an output that opens is never counted as worse than an original that did not.
17. **More finding codes.** `PART_NAME_CASE_FIXED`, `XLSX_STYLE_INDEX_CLEARED`, `XLSX_PIVOT_REMOVED`, `XML_DECLARATION_FIXED` and `XML_TOO_LARGE_UNCHECKED`. Each has copy, a severity and a test.
18. **Preview and exports.** `js/core/extract.js`, `js/core/preview.js` and `js/core/export.js` build a read-only preview of the output and three exports on demand (text, sheets as CSV, images). They run in the worker and in a throwaway worker for exports. Nothing in them changes an output or a label.
19. **Offline copy of the app.** `sw.js` (repository root) and `js/offline.js` add a service worker that caches the app's own files after the first visit. It handles same-origin GET requests for those files only. File data never reaches it, and no request leaves the origin. It registers only in a top-level secure page.
20. **A second file for Partially repaired results.** `js/core/ladder.js` builds the second file, verifies it, and offers it next to the main file. It is a copy that keeps the content and drops or renews the damaged parts that only hold design and settings when no kept part shows a problem the checker can see, and otherwise a clean, text-only file built from what the parts still hold. The buttons read "Download the most complete file" and "Download the file most likely to open". Healthy, Repaired and Salvaged results are unchanged.
21. **Scoreboard sections added to the plan's list.** Outputs that fail like their original (the SDK cannot open that original) and the second offer for Partial results are reported in their own sections and are not gated.
22. **Password-protected files.** `js/core/crypt/` decrypts Agile and Standard encryption on the device with WebCrypto and a small SHA of its own for the long spin loops. The password lives in the worker message and on the queue item until the result arrives and is then cleared; it is never in a result, a finding, an output name or the page after use. The repaired file is not re-encrypted, and a finding says so. A failed integrity check on an intact package returns the unprotected package as Repaired, because Office would refuse the original.
23. **A compound file reader.** `js/core/cfb/read.js` reads the container used by protected files and by older binary Office files, with findings, holes and bounded allocation. It repairs nothing by itself.
24. **Older PowerPoint files.** `js/core/legacy/` reads the text of an older .ppt presentation and writes it into a new .pptx. It repairs nothing in the original, reads only the latest of the saves a file may hold, and the new file passes the same structural verification as any other output (tier 1). Layout, images, formatting and notes are not kept; header, footer and fixed date text is kept where LibreOffice shows it. A password-protected .ppt is detected and not opened. On the head of 2026-12-15, `tools/reach/legacy-lab.mjs` gives a new .pptx for 163 of the 220 `.ppt` files pinned in `corpus/reach/cfb.json` (Apache POI and LibreOffice test data), and all 163 load in LibreOffice 24.2.7.2. Text recall against LibreOffice's own conversion, on the 146 files it could convert: median 1.000, mean 0.933, and 91 of the 146 reach 0.99 or better; 22 are under 0.9 and were not looked at. `tools/legacy-ppt-sweep.mjs` runs in CI on every push and checks only damaged reads. A file saved as PowerPoint 95 and 97 together is read from its PowerPoint 97 copy; a pure PowerPoint 95 file is named as such and not read.
25. **OpenDocument files.** `js/core/odf/` repairs the package of an .odt, .ods, .odp or .odg (and their templates): the `mimetype` entry, the manifest and its media types, references to files that are gone, with signatures kept only when only the container changed. When the package cannot be rebuilt it writes the text into a new document. Encrypted OpenDocument is Not supported. Salvage of a presentation or drawing becomes a text document.
26. **Older Word and Excel files.** `js/core/legacy/doc.js` and `xls.js` read the text of a .doc or the cells of an .xls and write them into a new .docx or .xlsx, labelled Salvaged text. A compound file with extra data in front or a destroyed header is read again (`CFB_PREFIX_DATA`, `CFB_HEADER_REBUILT`).
27. **Safari is a target that was never tested.** PLAN.md item 19 names Safari among the target browsers. It was never run: nobody on the project has Safari, and the owner confirmed on 2026-12-12 that none will be run. Only Playwright's WebKit engine is tested (Known limits).

## Known limits

- The search for one flipped bit in compressed data can run out of its work limit on a large part. On a generated 1.2 MB XML part (204 KB compressed), 81 of 90 flipped positions were corrected in headless Chromium; the other 9 changed the length of the decoded text, took about 1.2 s and fell back to the ordinary recovery. Two or more flipped bits in one part are not corrected. The scoreboard figures in this file predate this step.
- A truncation that falls exactly on a part boundary with no directory left is indistinguishable from a removed directory (C2). It is reported as Repaired with the directory rebuilt.
- A file cut inside its ZIP directory is reported as Partially repaired with a finding that data after the cut may be missing, even when every part is complete.
- Shared string checks use the double-quoted `t="s"` form that Excel writes.
- Dangling references are removed for images, hyperlinks, headers and footers (Word), drawings (Excel) and pictures (PowerPoint). Other relationship-based references, such as table parts or pictures in slide layouts, are not rewritten.
- A slide with more than one layout relationship is left as it is.
- A file that is valid and has a Content_Types entry that is not first in the ZIP is reported as No problems found; the order is only enforced on output.
- An XML part larger than 64 MiB is not decoded, checked or repaired. It is kept as it is and the report says so. A package with such a part is never reported as passing the content checks.
- A part whose name differs only in case from the spelling its relationships and content type use is renamed to that spelling only when the ZIP itself was damaged. In an intact file the author's spelling is kept and the file is reported as No problems found.
- Workbook rules cover style, font, fill and border indexes past the end of their lists, conditional format and table format references that point at missing formats, and pivot tables whose cache is gone. Word and PowerPoint files have no rules of this kind yet.
- A damaged value inside an attribute (a flipped bit in a number or a colour, for example) is corrected only when it sits in an XML part whose ZIP checksum fails and one bit explains the difference. Otherwise it is not corrected, because the schema table does not carry value types. The output can still carry Open XML SDK schema errors, and the report says so only through its label and tier.
- The Open XML SDK cannot open a few valid originals, for example a package whose `[Content_Types].xml` uses a prefixed root element. Outputs that fail with the same message as their original are listed apart in the scoreboard and are not counted as rejected.
- The timings in this item were measured in Chromium. On the 1,139-case damaged set the median repair takes 62 ms, the 95th percentile 412 ms and the slowest 15.7 s (a 12 MB part), with peak JS heap up to 495 MB. Six 100 MB documents (a 4 MB main part plus a 96 MB image) damaged in the main part or the ZIP directory repaired in 3 to 7 seconds at 170 to 680 MB peak heap; the same file undamaged is checked in under 1 second.
- A package past 64 MB gets no text or sheet preview and no text or sheet export; the image export stays. Measured in the app (Chromium, 2 CPUs, 8 GB): a 195 MB docx with one stored image takes 1.2 s healthy and 2.7 s with its directory removed, at up to 1.1 GB; a workbook with one 360 MB sheet takes 61 s at 5.9 GB because the part is decoded and checked as one string.
- The second file offered for a Partially repaired result is built only when the package holds less than 32 MiB of XML text. A cut-off pptx with no slides keeps its existing salvage file.
- The repair path has two steps. Repairing the package keeps as much as it can; the second file is either a copy with the design and settings parts that were damaged dropped or renewed, or the clean text file. Seam does not build and score several intermediate candidates.
- For xlsb and Visio files Seam does not read the drawings or the sheet data. It places no orphan parts, does not match parts by name, does not rebuild the main part's own relationships and does not cross-check Visio `BackPage` and master ids.
- A salvaged older Word or Excel file keeps text and cell values only: no styles, tables as tables, lists, pictures, headers and footers, comments, tracked changes, macros or fields; automatic numbering and page numbers are not in the text. Where a Word 6 file lost the part that names its code page, the text is read as Western European and the report says so. Flat OpenDocument XML and charts, formulas, databases and images in OpenDocument are not handled.
- A new .pptx made from an older .ppt holds only the title, body and text box text of each slide. Notes, footers, dates, images, charts, layout and formatting are not kept. A .ppt with no text is reported as not repaired. A password-protected .ppt is detected and not opened. PowerPoint 95 files are not read.
- Password-protected files are opened but not re-encrypted. RC4, extensible and external encryption are not supported. AES-192 is not supported by the WebCrypto of Chromium. Older binary files that are protected get no password prompt.
- A text-mode transfer that added a carriage return before every line feed can leave a file Partially repaired when it lost several of those carriage returns inside a large media entry (a big PNG, for example): the entry's 32-bit CRC cannot say where inside it the missing bytes belong, so Seam does not guess and keeps the CRC finding. 45 of 954 `crlf` cases end Partially repaired in `score-main-21`; the one analysed, `poi-LIBRE_OFFICE-100610-0`, is a PNG made mostly of stored blocks, and a larger search budget does not recover it.
- How far recovery goes does not depend on machine speed, up to a limit. The long searches (tolerant inflate, line-ending restore, orphan placement, shape checks) stop on a count of work units, and the wall clock is only an emergency cap at four times the nominal time. Forty heavy cases (two corpus files, ten damage kinds, two seeds) gave the same label and findings on an idle machine and with the CPU about three times oversubscribed (40 s against 121 s). A device more than about four times slower than this machine is not covered and could get a worse outcome; that was not measured.
- A valid file whose main XML part is over 64 MiB is reported as not checked and nothing is written; the sentence says so and that the file may be fine. Measured in headless Chromium 159 on a machine with 3 GB of memory, one run per row (`tools/ship/big-part.mjs`, total resident memory of the browser): an intact Word file with a 60 MiB main part is read in 7 s at 834 MB; the same file damaged, 60 MiB, takes 26 s at 1.45 GB; at 65 MiB the file is refused in 2.4 s at 423 MB; a flat OpenDocument text file of 60 MiB takes 3 s intact (523 MB) and 7 s truncated (789 MB). No tab crashed and nothing hung up to the limit. A phone or a small tab limit may fail earlier, and Firefox and WebKit were not measured. Reach measured about 2 GB for a flat 60 MB salvage in Node.
- Nothing caps the expanded size of a non-XML part (an XML part stops at 64 MiB). A 410 KB file holding a 400 MB zero-filled image was read in 4.6 s with a 419 MB output and a peak of 950 MB in Node; cut in half it ended Partially repaired at 1.4 GB. A real file with large media is not affected by this.
- Offline use needs the app to be served over HTTPS.
- Safari is untested. The WebKit engine passes the browser suite in CI (0 differences from Chromium and Firefox in the 588 cases of the score run), which is evidence about the engine and not about Safari: Safari's own storage, file handling, service worker and memory limits were never exercised, and the app has never been opened in it.
- Microsoft Office for Mac is untested. The nine-file Office check was made on Windows only.
- A screen reader was tried once, by the owner on 2026-12-12, with Orca on Ubuntu, who reported that it worked. The browser and the exact steps were not recorded. NVDA, JAWS, Narrator and VoiceOver were not tried.

## Remaining work

- Phase E is built. `docs/PHASE-E-NOTES.md` says what each part does not do.
- Manual verification in Office beyond the nine files already reported (below).
- Not planned: running the suite or the app in Safari, or in Microsoft Office for Mac. Nobody on the project has either, so both stay untested and the documents say so.

## Manual verification in Office

Done once, by the owner, on 2026-12-06 (PLAN.md section 14): `node tools/office-kit.mjs` builds nine Repaired files (three each of Word, Excel and PowerPoint, from `crlf`, `head` and `bitflip` damage) with the damaged input, the original and Seam's report. Opened on Windows, all nine open in Microsoft Office with no "We found a problem with some content" prompt and in LibreOffice. A second tester's run in LibreOffice 26.8.3.1 also opened all nine. The filled table was lost; the result is the owner's report.

On 2026-12-12 the owner ran four damaged sample files (a Word, an Excel and a PowerPoint file, and a Partially repaired Excel file) through the deployed app. The four files it wrote are byte for byte what the Node pipeline writes for the same inputs (SHA-256 prefixes equal); all four read as No problems found in Seam, load in LibreOffice 24.2 and open in python-docx, openpyxl and python-pptx. This is four files, checked by script; it is not a check in Microsoft Office.

Still open:

1. The same check on a larger sample than nine files. Seam has not been opened in Microsoft Office for Mac; the Office checks were made on Windows only, on nine files.
2. Report any file where Office complains, with Seam's report attached.

## Storage

File contents: none. The theme preference is stored in localStorage. The service worker keeps the app's own files in one cache named `seam-app`.

## Licence

MIT. fflate is MIT (see `vendor/fflate.LICENSE`). The schema table is derived from the Open XML SDK data files, MIT, Copyright (c) .NET Foundation and Contributors (see `vendor/open-xml-sdk.LICENSE`; the pinned commit is recorded in the table's `source`). The fonts are under the SIL Open Font License (see `fonts/OFL.txt`).
