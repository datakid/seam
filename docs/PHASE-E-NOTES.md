# Phase E notes

Status of the Phase E work done by the Reach agent (R1 to R3 in `docs/PHASE-E-BRIEF.md`), and the places where it differs from the brief. The Bytes agent's E1 and E2 are not covered here.

## R1: CFB container reader

| Item | State |
|---|---|
| `js/core/cfb/read.js` | `readCfb(bytes)` reads a Compound File (MS-CFB): header, DIFAT, FAT, mini FAT, mini stream, directory tree, streams by path. Never throws. Returns findings plus every stream it can still read, with the byte ranges it could not (`holes`). API in `NOTES-FROM-REACH.md`. |
| `js/core/cfb/route.js` | The dispatch for the legacy kinds (`LEGACY_DOC`, `LEGACY_XLS`, `LEGACY_PPT`, `CFB_UNKNOWN`). Until R3 it returns the same `notSupported` result as before; only the detected format can change, because it comes from the real top-level streams instead of a byte scan. |
| `js/core/pipeline.js` | One import and the dispatch call, right before `if (identity.kind !== 'ZIP') return notSupportedResult(identity);`, where the main agent asked for it. |
| `tests/cfb-read.test.mjs` | 25 Node tests: healthy v3 and v4 files (contiguous, scattered, FAT at the end, more than 109 FAT sectors), case-insensitive lookup, not-CFB input, truncation, a lost middle sector, the hole bound, FAT loops, shared chains, bad ids, an early end of chain, huge declared sizes, the version 3 high size bits, directory loops, orphans, a wrong first directory sector, bad header fields, a lost mini FAT, every truncation point, every damage kind (3 fixtures × 13 kinds × 12 seeds) and 4000 rounds of random bytes over the header, FAT and directory. |
| `tests/cfb-route.test.mjs` | 5 Node tests for the format refinement. |
| `tests/cfb-read.test.js` | 5 browser tests, including one through `runPipeline`; registered in `tests/runner.js`. |
| `tests/support/reach/cfb-build.mjs` | A dev-only CFB writer: version 3 or 4, nested storages, mini streams, scattered sectors, FAT at the end, DIFAT. `olefile` opens its output in strict mode. |
| `tools/reach/` | `cfb-reference.py` (dumps `olefile`'s view: streams, sizes, SHA-256, defects), `cfb-compare.mjs`, `cfb-index.mjs` (builds the manifest), `cfb-check.mjs` (downloads, runs the reference, compares). Dev only; nothing ships. |
| `corpus/reach/cfb.json` | 1565 CFB files pinned by commit and SHA-256: Apache POI `test-data` at `47dcff7` and LibreOffice `*/qa/**` at `2e885d0`, the same commits as the healthy corpus. 1393 healthy, 172 damaged. |

### How it reads damage

- Every allocation is bounded by the file. The FAT covers at most four times the sectors the file holds. A stream's buffer stops at the end of the last sector of its chain that is in the file, so a truncated stream comes back shorter, never padded to its declared size. Holes inside a stream (sectors past the end of the file, then the chain comes back) are kept at their offsets and zero-filled, so a reader of fixed-size segments (E2, 4096-byte segments) stays aligned; their total may not exceed the bytes present, which caps a stream at twice what the file holds for it.
- Chains are walked once each with a stamp per chain, so a loop ends the chain (`CFB_CHAIN_LOOP`) and a sector reached by two chains is reported (`CFB_CHAIN_SHARED`).
- A FAT or mini FAT sector that is missing is only reported when a chain needs one of its entries (`CFB_FAT_MISSING`, `CFB_MINI_BROKEN`). A file cut inside padding or unused directory entries is not called damaged.
- The DIFAT is positional: a free slot inside the declared FAT count leaves that FAT sector's entries unknown instead of shifting the rest. Stray values after the declared count are ignored without a finding, as `olefile` does (LibreOffice's `hang-*.ppt` fixtures have them).
- A header that points at the wrong directory sector is recovered by looking for the `Root Entry` record. A root entry with the wrong type is still used as the root when it is entry 0 and has a valid child.
- Valid stream entries that the tree no longer reaches are offered as `orphans` (not in `streams`), unless their chain is shared with a reachable stream, which is what a deleted stream looks like.
- Version 3 ignores the high 32 bits of a stream size, as MS-CFB 2.6.3 recommends.

### Measured

| Check | Result |
|---|---|
| `node tools/reach/cfb-check.mjs` (1565 files from the pinned URLs) | 0 throws. 1393 of 1393 healthy files give the same stream paths, sizes and SHA-256 as `olefile` 0.47, and none of them gets a finding. 172 of 172 damaged files return `ok: true` with what could be read. |
| Damaged files against `olefile`'s lenient read | On the 96 damaged POI files, 1136 of the 1157 streams `olefile` returns are returned identically. The 21 others are fuzzer files where `olefile` follows a looping chain to its declared size and the reader stops at the loop. |
| Format refinement on the 1444 `.doc`, `.xls`, `.ppt` files in the set | `identify` names 29 wrongly (a `.ppt` with an embedded workbook is called XLS; upper-case stream names are missed). The real top-level streams name 17 wrongly, all fuzzer files. |
| Speed | A 100 MB stream: 16 ms to parse and 53 ms to read with 512-byte sectors, 4 ms and 49 ms with 4096-byte sectors. |
| Healthy labels (300 files, `tools/run-seam.mjs` on `origin/v2` and on the R1 head) | 300 of 300 identical outcomes and finding codes; 296 No problems found and 4 Repaired on both sides (the 4 are on `v2` already). |

"Healthy" in this set means `olefile` opens the file in strict mode (`DEFECT_INCORRECT`), reads every stream without a parsing issue, and the name does not mark a fuzzer or crash file (`clusterfuzz-*`, `crash-*`, the 40-hex POI names and the like).

### Differences from the brief

- The brief does not ask R1 to touch the pipeline. It has to, because `tests/offline.test.mjs` requires every file under `js/` to be reachable from the page. The dispatch went in at the line the main agent named, and the only visible change is the detected format of a legacy file.
- The fixtures are a separate manifest, `corpus/reach/cfb.json`, not `corpus/reach/manifest.json`, which R2 will use for the ODF fixtures it generates.

### Not done in R1

- No guessing of contiguous sectors when a FAT sector is lost; such a chain ends there. R3 may add it as an option if salvage recall needs it.
- No scan for directory records beyond the root entry when the directory chain itself is broken.
- Firefox and WebKit were not run locally (Playwright cannot download them in this workspace); `unit` CI ran all three, green.


## R2: OpenDocument repair

| Item | State |
|---|---|
| `js/core/odf/identify.js` | `odfIdentity(bytes)` finds an ODF package by its `mimetype` entry, its manifest root, or ODF part names in the central directory, before the generic ZIP check. Text, spreadsheet, presentation and drawing documents and their templates (`odt ods odp odg ott ots otp otg odm`) are handled. Charts, formulas, databases and images come back Not supported. |
| `js/core/odf/repair.js` | `repairOdf` reads the package with the shared ZIP layers (`strictRead`, `recoverEntries`, `mergeCopies` for an added copy). It runs every XML part through the shared tolerant XML layers, chooses the document type, checks the mimetype and the manifest, rewrites the package, and checks the output again with `verifyOdf` before offering it. |
| `js/core/odf/manifest.js` | `checkManifest` applies the ODF 1.2 manifest rules listed below and rebuilds what it must, keeping the original entries, attributes and root element, and gives a rebuilt or corrected manifest the `office:version` of the content. |
| `js/core/odf/zip-audit.js` | `auditZip` looks for the ZIP irregularities that make LibreOffice refuse a package Seam's readers would accept: duplicate or case-folded names, unsafe names, local headers that disagree with the central directory (name, method, flag bits other than 1, 2 and 11, and CRC and sizes unless a data descriptor follows), a local header next to a data descriptor whose CRC or sizes are neither zero nor equal to the central directory's, a version 4.5 header with a 32-bit descriptor, wrong or stray data descriptors, overlapping entries, and data before the first entry or between the last entry and the end record. |
| `js/core/odf/salvage.js` | When the package cannot be rebuilt, `salvageOdf` writes a new text document or spreadsheet from the paragraphs or table cells it can still read. The walks are iterative, so deeply nested damaged XML cannot overflow the stack. |
| `js/core/odf/vocabulary.js` | `snapNamespaces` restores a damaged OpenDocument namespace name; `vocabularyIssue` says whether the root and the `office:` elements of a part are OpenDocument's. Both apply only to parts that were damaged. |
| `js/core/odf/write.js`, `findings.js` | The writer (`mimetype` first and stored, the rest deflated) and the ODF finding codes. Copy is in `js/copy.js` under `copy.odf`. |
| Shared edits | `js/core/identify.js` (one import, one call, one chip), `js/core/pipeline.js` (`await` on the existing `reachResult` line), the `accept` list in `index.html`, `js/copy.js` (`copy.odf`), one line in `tests/runner.js`. `js/core/cfb/route.js` is mine and sends ODF to `repairOdf`. |
| Tests | `tests/odf-repair.test.mjs` (Node) and `tests/odf-repair.test.js` (browser). |
| `tools/reach/` | `odf-gen.mjs` (fixtures), `odf-reference.py` (LibreOffice strict load), `odf-conform.py` (package checks without Seam), `odf-index.mjs` (the corpus manifest), `odf-check.mjs` (Seam in Node over a list), `odf-damage.mjs` (the damage lab and `results/work/reach/cases.json`). Dev only; nothing ships. |
| `corpus/reach/odf.json` | The ODF files in LibreOffice `core` at `2e885d0`, the same commit as the healthy corpus, pinned by commit and SHA-256. |
| `corpus/reach/manifest.json` | The fixtures `odf-gen.mjs` makes with LibreOffice from the healthy corpus. Each fixture records its source file, that file's licence and SHA-256, the producer and the command. The files themselves stay in `corpus/cache/reach/odf-gen/` and are never committed. |

### The rules, and where they come from

All of these are from OASIS ODF 1.2 Part 3, *Packages*, checked against the text at docs.oasis-open.org.

| Rule | Source | What Seam does |
|---|---|---|
| `mimetype` is the first file, stored, with no extra field | §3.3 | When the package is rewritten anyway, it is written that way. Otherwise a wrong position, compression or extra field is not a reason to rewrite, because LibreOffice opens such files and the healthy rule says leave them alone. |
| A package should have a `mimetype` file | §2.2.1(C) | Same: one is added when the package is rewritten for another reason. |
| The `mimetype` content equals the manifest root's media type | §3.2 | A mismatch, or a `mimetype` that is not an ODF type, is fixed from the document body: the body family decides, and the mimetype, root, identity and file extension are tried in that order for the subtype. |
| The manifest has a root `/` entry when there is a `mimetype` | §3.2 | Added or fixed (`ODF_MANIFEST_ROOT_FIXED`). |
| The manifest version is 1.2 or later when the content says so, on the root element and on the `/` entry | §4.8.14.1, §4.8.14.2, and LibreOffice (below) | Both are set to the `office:version` of `content.xml` (`styles.xml`, `meta.xml` or `settings.xml` if the content has none) when Seam writes a manifest, and a stored version that differs is corrected (`ODF_MANIFEST_VERSION_FIXED`). A manifest that already agrees, or that gives the version only on the `/` entry or not at all, is left alone. |
| Every file except `mimetype` and `META-INF/*` has exactly one entry; the manifest does not list itself or `mimetype` | §3.2 | Unlisted files get an entry (`ODF_MANIFEST_ENTRY_ADDED`), duplicates are removed, self-entries are dropped. |
| Directory entries only for sub-documents | §4.3 | Directory entries are kept; sub-documents get their media type from their own content. |
| No other files in `META-INF` than the manifest, signatures and the like | §2.2.1(E) | Not enforced. The pinned set has one healthy package with a stray text file in `META-INF`; LibreOffice opens it. Its two C2PA packages are a different case, see "Known gaps". |
| Encrypted entries carry `encryption-data` | §3.4 | A package with encrypted entries is Not supported and left untouched. |
| Signatures live in `META-INF/*signatures*` | §3.5 | Kept when only the container changes, since the signed bytes are the same; removed with `ODF_SIGNATURE_REMOVED` when content changes. |
| Entries for files that are not there | not covered | Listed content that is gone (a picture, an object) is a loss (`ODF_LISTED_MISSING`) and the entry is removed. Listed caches LibreOffice rebuilds (`Thumbnails/`, `Configurations2/`, `layout-cache`) are removed silently, and only when the package is rewritten anyway. |

Other rules:
- Zero-length XML parts are left as they are (LibreOffice writes an empty `Configurations2/accelerator/current.xml`).
- A `DOCTYPE` with only an external ID (old OpenOffice manifests) is ignored when checking that the XML is well-formed, and the original bytes are kept.
- The old OpenOffice manifest namespace `http://openoffice.org/2001/manifest` is read like the OASIS one.
- An XML part only goes through hole resolution when the ZIP layer spliced holes into it. U+E000, the hole marker, is a private-use character that real text uses.
- A content part with no `office:body` after repair counts as missing content (`ODF_NO_CONTENT`), and Seam falls back to salvage. Before, this came out as a failed check of its own output.
- The cut-back that looks for the last well-formed point in a truncated part stops after 32 MB of repair attempts (or one pass over the part, if that is larger), so a big damaged part cannot run for minutes.

### What the spec does not say, and LibreOffice enforces

Found with the damage lab, from 562 outputs LibreOffice refused in a strict load although every OASIS rule held. When `content.xml` says `office:version` 1.2 or later, LibreOffice (`SvXMLImport::IsODFVersionConsistent`, `xmloff/source/core/xmlimp.cxx` at `2e885d0`) requires the version the package reports to equal it, and `ZipPackage.cxx` takes that version from the `/` entry or, without one, from the root element of the manifest. A rebuilt manifest that said `1.2` for a `1.3` document was refused with "Inconsistent ODF versions in content.xml and manifest.xml!". Tested with five variants of one file: no version, version on the root element only, on the `/` entry only, and on both, all load when they equal the content's version or are absent. Seam now writes the content's version.

Local headers: `ZipFile.cxx` `readLOC_Impl` compares more than Seam's readers need. The audit now covers the flag bits (every bit but 1, 2 and 11 must match the central directory), the CRC and sizes next to a data descriptor (zero, or equal to the central directory), and version 4.5 headers with a 32-bit descriptor. Without these, two bit flips in the lab were called No problems found while LibreOffice refused the file.

### Damage that keeps the XML well-formed

In a deflate stream, one flipped bit in a literal byte is copied by every later back-reference. The lab produced `urndoasis:names:...` for `urn:oasis:names:...` (18 declarations in one part), `office:document-stymes` for `office:document-styles`, `office:masterlstyles` for `office:master-styles`, and `xhl` for `xml` in the declaration. Each part is still well-formed XML, but LibreOffice refuses the file. Two rules, both applied only to a part that was damaged (its ZIP entry did not check out or its XML needed repair), so a healthy part is never judged on its names:

- A namespace declaration on the root whose value is not one of the twenty OpenDocument namespace names (ODF 1.2 Part 1, section 1.5) is replaced by the one name it differs from by at most two characters, when there is exactly one (`ODF_NAMESPACE_FIXED`, Repaired). The same applies to the manifest.
- A part whose root is not `office:document`, `document-content`, `-styles`, `-meta` or `-settings`, or that has an element in the office namespace that the schema does not define (28 names), is treated as lost (`XML_UNRECOVERABLE`) like any part that cannot be repaired. A lost `styles.xml` loses the formatting but not the text. A lost `content.xml` goes to salvage.

Names are not guessed: the namespace list is closed and short, the element names are not.

A `draw:image` whose `xlink:href` names a file that is not in the package makes LibreOffice refuse the whole document, with or without a manifest entry for the file, while LibreOffice opens the same document without the image. Seam removes the `draw:image`, and the `draw:frame` too when nothing else is in it (the schema needs a frame to have content), when the package is rewritten anyway (`ODF_IMAGE_DROPPED`, a loss; the missing file itself is `ODF_LISTED_MISSING`). A picture stored in the content as `office:binary-data` is kept. Other dangling references (sounds, linked objects) are still only reported (`REF_DANGLING`).

### Known gaps in the rules

Eight of the 76 pinned `core` files that the strict load refuses come back No problems found from Seam, because they follow the package rules. They are LibreOffice's own test files, and the installed LibreOffice (24.2.7) is older than the `core` commit they come from. Two (`tdf-metainf-manifest-declared.odt` and `-undeclared.odt`) hold a `META-INF/content_credential.c2pa` entry; the first loads once that entry is removed. One (`tdf163364.ods`) has no `mimetype` and a directory entry first: adding the `mimetype`, or removing the directory entries, makes it load, but two healthy files in the set have no `mimetype` either, so no rule that fits only this one was added. One is `vaidator-fine-libreoffice-no-open.odt`, a file LibreOffice names as valid and not openable. One crashes LibreOffice (`tdf169541_two_data_mapping.ods`). Three were not looked at further (`tdf163818.odg`, `tdf163343.odp`, `invalid_ooo3_2_doc1.odt`).

### Measured

Judged by LibreOffice 24.2.7.2, which is also the producer of the fixtures. The pinned files are from `core` at `2e885d0`.

Healthy ODF: 2,858 files, 306 fixtures from `odf-gen.mjs` and 2,552 of the 2,628 pinned `core` files. Healthy means that the strict load (`RepairPackage` false) opens the file, it is not empty, and `odf-conform.py` finds no package issue. False alarms: 0. All 2,858 are No problems found and none is rewritten.

Damage lab (`node tools/reach/odf-damage.mjs all`): the 13 `tools/damage.mjs` kinds, 2 seeds each, on half of the 306 fixtures per kind, 3,956 cases. The labels use the scoreboard's names; Failed is `unrecoverable` in `cases.json`.

| Damage | Cases | No problems | Repaired | Partially repaired | Salvaged | Failed | Outputs refused | Median recall | Recall 1.0 |
|---|---|---|---|---|---|---|---|---|---|
| truncate | 299 | 0 | 8 | 189 | 21 | 81 | 0 of 218 | 1.000 | 188 of 218 |
| zero512 | 300 | 0 | 0 | 189 | 35 | 76 | 0 of 224 | 1.000 | 183 of 224 |
| zero4096 | 305 | 0 | 0 | 143 | 56 | 106 | 0 of 199 | 1.000 | 145 of 199 |
| losttail | 306 | 0 | 9 | 196 | 59 | 42 | 0 of 264 | 1.000 | 199 of 264 |
| head | 289 | 0 | 69 | 175 | 21 | 24 | 0 of 265 | 1.000 | 249 of 265 |
| crlf | 318 | 0 | 297 | 19 | 2 | 0 | 0 of 318 | 1.000 | 314 of 318 |
| bitflip | 325 | 2 | 7 | 162 | 18 | 136 | 0 of 187 | 1.000 | 161 of 189 |
| insert | 312 | 0 | 85 | 202 | 11 | 14 | 0 of 298 | 1.000 | 277 of 298 |
| dropblock | 313 | 0 | 8 | 210 | 34 | 61 | 0 of 252 | 1.000 | 217 of 252 |
| prefix | 306 | 0 | 299 | 7 | 0 | 0 | 0 of 306 | 1.000 | 306 of 306 |
| suffix | 279 | 279 | 0 | 0 | 0 | 0 | 0 of 0 | 1.000 | 279 of 279 |
| concat | 290 | 0 | 286 | 4 | 0 | 0 | 0 of 290 | 1.000 | 290 of 290 |
| padzero | 314 | 0 | 18 | 254 | 22 | 20 | 0 of 294 | 1.000 | 254 of 294 |
| all | 3,956 | 281 | 1,086 | 1,750 | 279 | 560 | 0 of 3,115 | 1.000 | 3,062 of 3,396 |

- Outputs refused by the strict load: 0 of 3,115. Refused by `tools/judge-lo.sh` (`--convert-to pdf`, 60 s limit): 0 of 3,115, none timed out.
- Damaged inputs called No problems found that LibreOffice refuses: 0. The 281 No problems are 279 `suffix` files (bytes appended after the end record) and 2 `bitflip` files that LibreOffice still opens.
- Recall is the share of the pristine text's tokens found in the output. Median by label: No problems 1.000, Repaired 1.000, Partially repaired 1.000, Salvaged 0.004. 3,062 of the 3,396 judged cases (outputs and No problems) keep all the text.
- Salvaged is the weak spot: 218 of 279 recover under half the text. Every salvaged case has `ODF_NO_CONTENT`, meaning the document body is gone, and what is left is the text of master pages and headers in `styles.xml` (a truncated `.odp` gives "Click to edit Master title style").
- Failed (560): every one has `ODF_NO_CONTENT`, the document body cannot be read at all. `bitflip` (136), `zero4096` (106), `truncate` (81) and `zero512` (76) cost the most.
- Pinned `core` files, all 2,628 in Chromium: 2,560 No problems found, 17 Repaired, 19 Partially repaired, 28 Not supported (10 of them encrypted), 4 Failed. The 8 named under "Known gaps" are among the No problems found.

Gates on the head: `node --test` 342 of 342; `node tools/run-suite.mjs` (Chromium) 741 of 741; healthy labels over the 300 files with `tools/run-seam.mjs --pages 1` on `origin/v2` (`90cc7e7`) and on the head: 300 of 300 same outcome and finding codes, 296 No problems found and 4 Repaired both times.

Size and time. `js/core/odf` is 60,567 bytes (16,701 gzipped when each file is compressed alone) in 8 files. All of `js/` grows from 759,139 to 824,392 bytes, and from 174,760 to 193,373 gzipped as one stream, which counts the shared edits (`js/copy.js` 4.4 KB, the rest under 1 KB). In Chromium on a 2-CPU workspace, one page: pinned healthy files take a median of 3 ms (p95 20, p99 52, max 787); the 3,956 damaged files a median of 58 ms (p95 239, p99 1,230). The slowest is 11 s for a 608 KB `.ods` that holds a 25 MB `content.xml`; the sampled peak heap went past 1.3 GB on one slow case. 16 of the 3,956 take over 3 s: 11 are from `LIBRE_OFFICE-116306-0`, 4 more are `crlf` cases and 1 is a `bitflip`.

### Differences from the brief

- The brief names LibreOffice headless through `tools/judge-lo.sh` as the judge. The lab judges with a strict UNO load (`odf-reference.py`, `RepairPackage` false, a watchdog), which is stricter than `--convert-to`, and the same outputs also went through `judge-lo.sh`: both give 0 refused. No change to `judge-lo.sh` was needed.
- "Confirm every rule against the OASIS ODF 1.2 schema and the manifest rules": the package rules are checked against Part 3 as in the table. Two rules are LibreOffice's and are not in the spec (the manifest version and the local header checks, under "What the spec does not say"). The vocabulary lists come from Part 1; Seam does not validate a document against the RELAX NG schema.
- The fixtures are made with `soffice --convert-to` from files already in the corpus (306, producer LibreOffice 24.2.7.2). The tests build their packages in code. `corpus/sources.json` is not edited: the pinned files use its existing `libreoffice` source, and the licence of each fixture is in `corpus/reach/manifest.json`.
- Pipeline: `reachResult` is awaited, since `repairOdf` reports progress and runs the shared ZIP and XML layers. The `accept` list in `index.html` has the nine ODF extensions.
- The installed LibreOffice (24.2.7) is older than the pinned `core` commit, so the rules that cite LibreOffice source (`ZipFile.cxx`, `ZipPackage.cxx`) were read from the pinned commit and tested on 24.2.7. Where they differ, 24.2.7 is the judge.

### Not done in R2

- Encrypted ODF is Not supported. Signatures are kept for container-only changes and removed when content changes.
- Flat OpenDocument XML (`.fodt` and the like) and charts, formulas, databases and images (`.odc .odf .odb .odi`) are not handled.
- Salvage writes a text document or a spreadsheet. Presentations and drawings become a text document with one paragraph per text paragraph. No styles, pictures, formulas or tracked changes.
- A reference to a missing file is only dropped for `draw:image`. Other dangling references are reported.
- The vocabulary check covers the `office:` namespace only; a damaged name in `text:`, `table:` or `style:` is not checked, and the lab found none that LibreOffice refused.
- The 8 pinned files above, and any damage LibreOffice 24.2.7 refuses for a reason that is not in the package rules or the ones in this section.
- Firefox and WebKit were not run locally; `unit` CI runs all three.
