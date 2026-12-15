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
- Salvaged is the weak spot: 218 of 279 recover under half the text. Every salvaged case has `ODF_NO_CONTENT`, meaning the document body is gone, and what is left is the text of master pages and headers in `styles.xml` (a truncated `.odp` gives "Click to edit Master title style"). The follow-up after "Not done in R2" changes this: such reads are Failed now.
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
- Flat OpenDocument XML (`.fodt .fods .fodp .fodg`) is handled since 2026-12-11 ("R4: flat OpenDocument XML" below). Charts, formulas, databases and images (`.odc .odf .odb .odi`) are not handled.
- Salvage writes a text document or a spreadsheet. Presentations and drawings become a text document with one paragraph per text paragraph. No styles, pictures, formulas or tracked changes.
- A reference to a missing file is only dropped for `draw:image`. Other dangling references are reported.
- The vocabulary check covers the `office:` namespace only; a damaged name in `text:`, `table:` or `style:` is not checked, and the lab found none that LibreOffice refused.
- The 8 pinned files above, and any damage LibreOffice 24.2.7 refuses for a reason that is not in the package rules or the ones in this section.
- Firefox and WebKit were not run locally; `unit` CI runs all three.

### R2 follow-up: a damage sweep over the salvage path

`node tools/reach/odf-sweep.mjs` (Node only, no browser) runs the 306 fixtures through `runPipeline` with the 13 damage kinds of `tools/damage.mjs`, 2 seeds each, 7,956 reads. Options: `--seeds`, `--sample`, `--kinds`, `--only`, `--ids <file>`, `--shard i/n`, `--out <jsonl>` and `--report a.jsonl,b.jsonl` (merge shards without running). For each output, or for a damaged input called No problems found, it takes the tokens of `content.xml` and `styles.xml` and compares them with those of the undamaged file. A token that is a piece of an undamaged token is a fragment (a cut word, not counted). One with U+FFFD marks its own damage (not counted). The rest is invented text: markup (`="`, `/>`, a namespace prefix) or other words. The table says whether the part carries `ZIP_ENTRY_CRC`, whose sentence is "The checksum of this part does not match. It was kept and may contain damaged data."

First run, before any change: 554 of 7,956 reads were Salvaged, and in 344 of them every word of the output was in `styles.xml` only (the master page of a presentation, the default header and footer of a spreadsheet: "Click to edit Master title style", `<number>`, "???", "Page 1"). The body was gone and Seam still said Salvaged. Of the 554, 473 had not one word that only the body holds. Median recall of the body text over the Salvaged reads was 0.

Changes in `js/core/odf/salvage.js` (and one line in `repair.js`):

- Text of `styles.xml` goes through `masterParagraphsOf`. Presentations and drawings give nothing (their master text is the template). For text and spreadsheets only the paragraphs of a header or footer count, the cached value of a field (page number, sheet name, date, title) is left out, and a paragraph that had a field and has two words or fewer is dropped ("Page 1", "(???)"). Real header text ("Quarterly figures for the board") stays. When the body is lost and nothing real is left, the read is Failed.
- `readable` drops a token that is a piece of markup (`="`, `">`, `/>`, `</`, `prefix:name=`, an entity such as `&gt;`) in any line, not only in lines with U+FFFD, and drops the whole line when it has three such tokens, or two and a tenth of its tokens. This runs on spreadsheet cells too.

Second run, same 7,956 reads:

| | Salvaged | Failed | Reads with invented text | of which with `ZIP_ENTRY_CRC` |
|---|---|---|---|---|
| before | 554 | 1,105 | 41 | 28 |
| after | 78 | 1,581 | 37 | 22 |

The 476 reads that moved from Salvaged to Failed are the 473 above and 3 whose text was only markup remnants. The other 78 Salvaged reads carry text of the body or real header text. The healthy files are untouched (salvage runs only after a repair has failed): 300 of 300 labels the same, and the sweep's `noProblems`, `repaired` and `partial` columns are equal to before.

What is left, 37 reads (0.5 %), by cause:

- A flipped bit or inserted bytes inside a deflated part (22 reads, all with `ZIP_ENTRY_CRC`): the decoder goes on after the damage and its output has wrong letters ("Thirecond" and "Fourthcond" in `testPPT-3`; `<text:s/>Style4c/>` in `tdf123705` where the file has `<text:s/>Describe the activity)`) or pieces of tag text. The label is Partially repaired or Salvaged with the checksum finding. The decoder is the Bytes agent's (`inflate-tolerant.js`, `inflatePartial` in `zip-recover.js`): the bytes it writes just before its first error come from bits it was already reading out of step.
- A hole or a zero run inside a text node that removes the tags between cells joins the neighbours into one word (`ZeitÃ¼berschneidungPausen6h`; the `Ã¼` is in the undamaged file). 3 reads.
- Pieces of a header whose field was removed ("A/" from "A/<page number>"). 5 reads, all `tdf91095`.
- Tag text left as text, in one Salvaged read (`Sheet>`) and 6 Partially repaired ones, with no checksum finding. 7 reads.

None of these 15 carries `ZIP_ENTRY_CRC`; I have not checked each against the other loss findings. The same sweep over 220 of the pinned `core` files (`--dir`, 13 kinds, 1 seed, 2,860 reads): Salvaged 23, Failed 654, Partially repaired 1,145, Repaired 812, No problems found 223 (220 of them `suffix`); 10 reads with invented text (0.35 %), 6 of them with `ZIP_ENTRY_CRC`. The Ship agent's independent audit (240 files, 1,920 reads) found 1,433 of 1,448 outputs clean and 4 Salvaged outputs with markup debris; those four files give no debris after this change (8 kinds, 12 seeds each). The sweep's exit code is 1 while any read has invented text without `ZIP_ENTRY_CRC`; it is not a CI gate yet.

## R3: older Word files, and the check of the three legacy readers

| Item | State |
|---|---|
| `js/core/legacy/doc.js` | `readDoc(streams)` reads the text of a Word 97 to 2003 file (and Word 6 and 95) from the `WordDocument` stream and the `0Table` or `1Table` stream, and returns `{ status, paragraphs, findings, stats }`. It never throws and allocates nothing from a size the file declares. |
| `js/core/cfb/legacy.js`, `findings.js` | `salvageDoc` turns the read into a verified `<name> (salvaged text).docx` with `buildDocx` and `verifyPackage`, labels it Salvaged with `SALVAGE_TEXT_ONLY`, and carries the reader's findings. A protected file is Not supported, a file with no text is Failed. |
| `js/core/cfb/route.js` | One line sends a resolved `LEGACY_DOC` to `salvageDoc`. The `.xls` line is the Bytes agent's (`xlsResult`) and `.ppt` stays in `pipeline.js` (`pptResult`). |
| `js/copy.js` | `copy.legacy`: the Salvaged sentence, the Failed sentence, the encrypted sentence and the `DOC_*` and container findings. |
| `tools/reach/doc-check.mjs` | Pinned files, fidelity of the `.docx`, and the truncation and hole sweep (CI step proposed in the notes). |
| `tools/reach/legacy-lab.mjs` | Runs Seam over every legacy file in `corpus/reach/cfb.json` (`.doc`, `.dot`, `.xls`, `.ppt`), writes the outputs for the judges and the rows of `results/work/reach/cases.json`, and prints recall per kind against LibreOffice. `legacy-text.mjs` holds the token readers it and `doc-check.mjs` share. |
| Tests | `tests/legacy-doc.test.mjs` (Node, 25) and `tests/legacy-doc.test.js` (browser), with `tests/support/reach/doc-build.mjs` building Word files in code. |

### How `.doc` is read

- The FIB (file information block) gives the flags (`fComplex`, `fEncrypted`, which table stream), the lengths of the stories (`ccpText`, footnotes, headers, comments, endnotes, text boxes, header text boxes) and the offset of the Clx. The Clx holds the piece table: for each run of characters, where it sits in the `WordDocument` stream and whether it is 8-bit (cp1252) or UTF-16LE.
- Text is cut by story. The body comes first; footnotes, endnotes and text boxes follow it, each after an empty paragraph. A footnote reference in the body is written `[1]`, an endnote reference `[i]` (roman), and the same mark stands in front of the text of that note (see "R3 follow-up: note marks"). Headers, footers, comments and header text boxes are used only when nothing else has text, because they are mostly repeated boilerplate.
- Controls: `\r` ends a paragraph, a cell or row mark (`\x07`) ends a table paragraph, `\x0b` is a line break, `\x0c` a page or section break, `\x09` a tab. A field keeps its result and drops its instruction. Picture and object placeholders, the characters U+FFFE and U+FFFF, and lone surrogates are dropped; they cannot be written into XML.
- Damage. A byte range the CFB reader marked as a hole removes only the characters that lie in it (`DOC_TEXT_LOST`, with the count). A stream that ends early gives the text before the end (`DOC_TEXT_SHORT`). The table stream has two names; when the one the FIB points to is gone or has no piece table, the other is tried (`DOC_TABLE_OTHER`). When no piece table can be read, the text is read from the range the FIB names in `fcMin` and `fcMac` (`DOC_TEXT_SCANNED`, `fixed`), and when that gives nothing, from runs of printable text at least 24 characters long (`scan`). A field-begin mark lost in a hole would let the field's instruction text show; the next separator with no begin takes the text back to the hole.
- Word 6 and 95 (nFib 101 to 105) keep 8-bit text in a code page. The page is chosen from the Macintosh flag, then from the font table's charset bytes and the document language. A double-byte page (GBK, Big5, Shift-JIS, Korean) is used only when at least a quarter of the text bytes are above 0x7f; without that rule a German file with one Japanese font in its table was read as Shift-JIS. Fast-saved Word 95 files keep a piece table inside the `WordDocument` stream; with the "extended characters" flag set, its pieces follow the Word 97 rules.
- Far East Word 6 (FIB identifiers `0xA697` to `0xA69A`) stores each character as a 16-bit unit: a high byte of 0 is a single byte, `0x10` a single cp1252 byte, anything else a double-byte character in the document's code page. The page is the language id of the FIB when it names a double-byte one, else the first double-byte charset of the font table, else the one the identifier suggests (`A699` is used for GBK and for Big5 files, so it comes last); a damaged font table with no usable language id makes the read say `DOC_CODEPAGE_GUESSED`.
- The output has one paragraph per paragraph of the file and no formatting. The report says so on every result, and says what is carried (footnotes, endnotes, text boxes after the body) and what is not.

### Measured

Corpus: the 487 `.doc` and `.dot` files and the 737 `.xls` and 220 `.ppt` files pinned in `corpus/reach/cfb.json` (LibreOffice `core` at `2e885d0`, Apache POI test data). Judge: LibreOffice 24.2.7.2. The recall reference is LibreOffice's own conversion of the same file: `--convert-to txt` for `.doc` (25 s limit), `--convert-to xlsx` for `.xls`, `--convert-to pptx` for `.ppt`. Recall is measured on the salvaged outputs that have a non-empty reference (400 of 426 `.doc`, 642 of 644 `.xls`, 135 of 149 `.ppt`; the others have none because LibreOffice produced no text for them or timed out). It is the share of the reference's whitespace-separated tokens found, in order, in Seam's output (`tools/text-extract.mjs` `recall`); numbers are compared to 15 significant digits.

| Kind | Files | Salvaged | Failed | Not supported | Salvaged outputs loaded by LibreOffice | Recall median | p10 | Mean | At least 0.99 |
|---|---|---|---|---|---|---|---|---|---|
| `.doc`, `.dot` (Reach) | 487 | 426 | 58 | 3 | 426 of 426 | 1.000 | 0.750 | 0.917 | 286 of 400 |
| `.xls` (Bytes) | 737 | 644 | 86 | 7 | 644 of 644 | 1.000 | 0.963 | 0.969 | 515 of 642 |
| `.ppt` (main), head of 2026-12-15 | 220 | 163 | 42 | 15 | 163 of 163 | 1.000 | 0.727 | 0.933 | 91 of 146 |

- Counts on the head of 2026-12-15 (`legacy-lab.mjs`, same corpus; recall not re-measured, my scratch reference text was exported without UTF-8 and is wrong for non-Latin files): `.doc`, `.dot` 426 Salvaged, 58 Failed, 3 Not supported; `.xls` 644, 86, 7; `.ppt` 163, 42, 15. 1,233 Salvaged in all. The `.ppt` row above was re-measured on 2026-12-15 (it said 149, 52, 19, 86 of 135): four more files come out since J19 (a presentation that holds an embedded workbook), the rest since the main agent's header, footer and date work; all 163 outputs load in LibreOffice (`judge-lo.sh`, 0 timeouts). Its recall reference is LibreOffice's own `.pptx`, which does not depend on the text encoding, so the `.ppt` figures stand.
- No file threw. The slowest `.doc` read in the sweep took 117 ms. All 1,444 rows (487 + 737 + 220) are in `results/work/reach/cases.json`; `judges.oxml` is `null` for all of them, because the Open XML SDK judge is CI only and no workflow runs it on these outputs yet.
- `.doc`, 363 files that are not named after a fuzzer: median 1.000, mean 0.940, 276 at 0.99 or more. The 47 below 0.9 are list and chapter numbering (LibreOffice writes "1.", "a)" and the Chinese list labels; the file only holds the numbering definition), footnote and endnote marks, conditional-field results that LibreOffice evaluates. Measured before the Far East Word 6 reader of the follow-up; the five Word 6 Far East files (`ooo17498-1` to `-4`, `ooo8726-1`) that were among the 47 now read at recall 1.00. The 37 fuzzer-named files: median 0.950, mean 0.695.
- `.xls`: of the 642 files with a reference, the 206 with no formulas, no 1904 date system and no damage finding are 1.000 on every file. The 422 with formulas have a mean of 0.960, because LibreOffice recalculates the formulas of files that Excel did not save and Seam keeps the stored result. The 12 files with damage findings have a mean of 0.836.
- `.ppt`: 24 of 135 are under 0.9. I did not look at why; the reader is the main agent's.
- Failed `.doc` (58): 43 have no damage finding and no readable text (an empty body, or a body that is only list labels); 14 have a damaged container as well (7 where the text was looked for by scanning, 3 where the file ends early, 4 with nothing else); 1 ends early. The 3 Not supported are password-protected.

Checks on the reader (`node tools/reach/doc-check.mjs --all --ref=<LibreOffice txt exports>`): over all 487 files, 6,480 truncations and 6,480 punched holes, applied to the `WordDocument` stream and to the two table streams, produced 0 reads with text that an undamaged read of the same file does not hold (that read is `readDoc(streams, { everything: true })`: every story, field instructions visible). The `.docx` of all 425 salvaged `.doc` files is well-formed XML in every part and holds exactly the reader's tokens. Without arguments the tool checks 22 pinned files: status, mode, character count, paragraph count and a SHA-256 of the text.

What the sweep found, each now fixed and tested: U+FFFE and U+FFFF in wide text made the `.docx` fail verification (the reader said ok, the pipeline said failed); a file whose only text was whitespace was called ok; a hole over a field-begin mark made the instruction text visible; and a Word 6 file with a Japanese font in its table was decoded as Shift-JIS.

Healthy labels over the 300 files (`tools/run-seam.mjs --pages 1`): see the notes for the final run against `origin/v2`.

Budget. `js/core/legacy/doc.js` is 19,462 bytes (5,643 gzipped alone), `js/core/cfb/legacy.js` 2,752 and `findings.js` 410; `js/copy.js` grows by 1,876 bytes. `readDoc` reads the 482 files that have a `WordDocument` stream in 280 ms in Node.

### Differences from the brief

- Judges: LibreOffice judged every salvaged output (`tools/judge-lo.sh`, 60 s limit, no timeouts). The Open XML SDK judge has not run on them. `.github/workflows/**` is the Bytes agent's; the step is proposed in `NOTES-FROM-REACH.md`.
- The brief gives Reach all the wiring. The Bytes agent wired `.xls` (`xlsResult`, with its copy in `copy.legacyXls` and severities in `report.js`) and the main agent wired `.ppt` (`pptResult`, called from `pipeline.js`) while I worked on `.doc`. I kept both as they landed. Their finding is `SALVAGE_TEXT_ONLY`, and the `.doc` result uses the same one, with its sentence in `copy.legacy.salvaged`.
- The output names differ by kind: `(salvaged text).docx`, `(salvaged text).pptx` and `(salvaged).xlsx`.
- The `.doc` reader returns plain strings, not `{ text, bold }`: nothing in the file is read for formatting.

### Not done in R3

- Formatting of any kind: styles, bold, tables as tables, lists as lists, pictures, headers and footers (except as a fallback), comments, tracked changes, macros, fields as fields.
- Text that the file does not hold: automatic numbering, bullets, page numbers, the evaluated result of a conditional field.
- Password-protected files (RC4 and the XOR obfuscation): Not supported, as in the brief.
- A file whose FIB identifier is neither Word 97's nor Word 6 and 95's: read only through the table or scanning fallbacks of the follow-up below, never through the header.
- The Open XML SDK judge on the outputs; see "Differences".

## R3 follow-up: damage at the start of a compound file

The main agent's damage lab found two kinds that no legacy reader could survive, because the file was no longer recognised as a compound file: `prefix` (an error page of 250 bytes in front) and `head` (the first 512 or 4096 bytes replaced by random bytes). Before this, none of the 4,876 damaged copies of the `.doc`, `.xls` and `.ppt` files that Seam salvages undamaged was salvaged: 3,454 were Not supported, 1,414 Failed, and 8 were taken for a damaged ZIP package and Repaired as one, wrongly.

### What was added

- `readCfb` looks for the signature in the first 64 KiB when the file does not start with it, skips what is in front (`CFB_PREFIX_DATA`, with the byte count) and reads on from there. A file that does start with the signature is never searched, so a signature inside a stream is not taken for the start of the file.
- When the header is not a header, `readCfb` rebuilds one (`CFB_HEADER_REBUILT`):
  - Sector size 512 or 4096: the first `Root Entry` found on a sector boundary says where the directory is; when both sizes fit, the one whose FAT sectors mark themselves (`0xFFFFFFFD` at their own number) wins.
  - FAT sectors are the sectors whose 128 (or 1,024) entries are all valid sector numbers or the special values and that show chains (runs of consecutive numbers), a `0xFFFFFFFD` mark, or, as a weaker sign, plenty of distinct numbers. Their order is read from the content: a FAT sector for sectors `r*128..` holds mostly `i+1+r*128`; failing that, the marks must point at FAT sectors; failing that, sector order, and only when the number of such sectors fits the free places.
  - A sector with chains but no mark whose numbers are all below the size of the mini stream is the mini FAT, not a FAT sector; when several such sectors exist, the one that starts a chain of exactly the length the mini stream needs and whose FAT entry is in use is taken. Of several `Root Entry` sectors, the one the rebuilt FAT marks as used is the directory (an entry counts as a root only if it has a name, so a block of stream data that happens to start with a type byte of 5 is not one).
  - Older copies of the FAT or the directory are common in files written by Apache POI and LibreOffice (an earlier version of the file, left behind in sectors that are now free). Several FAT sectors can claim the same place, so the set of FAT sectors is chosen as a whole: a self-mark that contradicts the order the entries show is not trusted, a sector that another FAT sector lists as "FAT sector" beats one that nobody lists, and a copy that calls a sector with FAT contents "data" loses to one that calls it "free".
  - Where the FAT says nothing (`UNKNOWN`, as opposed to "free" or "end"), a chain is continued as if contiguous, for the directory only while the next sector still looks like directory entries, for streams only inside the file and over sectors nobody has claimed (`CFB_CHAIN_GUESSED`). This only happens after a rebuild, so a healthy or otherwise damaged file reads exactly as before.
- `identify` finds a compound file behind a prefix (before the ZIP and HTML branches would claim it) and one without its header (a `Root Entry` on a 512-byte boundary, tried last, only for files that nothing else recognised).
- `readDoc`: a damaged FIB no longer reads as encrypted (the flag counts only when the identifier is a Word one), and when the FIB cannot be used the piece table is searched for in the table streams (`DOC_TEXT_SCANNED`, mode `table`; all stories in character order, so footnotes and headers are mixed in). In that mode a paragraph is kept only if it is mostly printable ASCII, or mostly one script; the rest is counted as lost. Without that filter the lab showed random bytes returned as text and called Salvaged.
- Reports: `LEGACY_PREFIX_REMOVED` ("Skipped N bytes of extra data in front of the file.") and `LEGACY_HEADER_REBUILT`, both noted. The generic container count no longer includes them or the signature error that a rebuild explains.

### Measured

`node tools/reach/legacy-damage.mjs --kinds=prefix,head --seeds=2`, over the 1,444 pinned legacy files, each damaged twice per kind with `tools/damage.mjs`; compared with the undamaged salvage of the same file (identical means the same text tokens, in order).

| Kind | Format | Damaged files | Before | After: Salvaged | After: identical to undamaged |
|---|---|---|---|---|---|
| prefix | `.doc` | 854 | 0 | 854 | 854 |
| prefix | `.xls` | 1,288 | 0 | 1,288 | 1,288 |
| prefix | `.ppt` | 298 | 0 | 298 | 298 |
| head, 512 bytes | `.doc` | 427 | 0 | 419 | 417 |
| head, 512 bytes | `.xls` | 644 | 0 | 644 | 642 |
| head, 512 bytes | `.ppt` | 149 | 0 | 147 | 146 |
| head, 4096 bytes | `.doc` | 427 | 0 | 151 | 53 (recall of the rest: median 1.0, p10 0.62 over all `.doc` head files) |
| head, 4096 bytes | `.xls` | 644 | 0 | 9 | 0 |
| head, 4096 bytes | `.ppt` | 149 | 0 | 56 | 55 |

Nothing threw and there was no `INTERNAL_ERROR`. The `.doc` head files with 512 bytes damaged that are still not salvaged (8 of 427) are small or broken originals (most are fuzzer-made files of a few KiB whose directory holds no usable root once the header is gone, and in four of the 4,096-byte cases the damage covers the whole file). The two `.ppt` ones are of the same kind. The other damage kinds of the lab, measured over 14,440 rows against v2 before this change, did not get worse in 14,438 and got better in 1,298 (a bit flipped in the header is the main gain); the two that got worse were `zero512` cases, one of which is fixed (table mode now falls back to the scan when it finds no plausible text) and one fuzz-made `.doc` where table mode reads 48 % of the text and the old scan 64 %.

Why 4096 bytes cost so much: those bytes are the header and the first seven sectors, which for Word, Excel and PowerPoint files is where the document stream starts (the Word header, the Excel workbook globals, the first PowerPoint records) and, in small files, where the directory and the FAT are. For `.doc` the text of a small file is inside them: the reader returns what is left and counts the rest as lost. For `.xls` the Bytes agent's reader needs the workbook globals, which are gone; that is not something the container can give back.

Gates on this change: `cfb-check` (the R1 comparison with olefile over 1,565 files) unchanged at 1,393 healthy files read exactly and 172 damaged files read; `doc-check --all` clean (6,480 + 6,480 trials, 0 reads with text the undamaged read does not hold); healthy labels 300 of 300 unchanged (296 No problems found, 4 Repaired); node 431 tests, Chromium 789.

Sizes: `read.js` 35,480 bytes (9,373 gzipped, was 23,491 and 6,350), `doc.js` 21,851 (6,245 gzipped, was 19,462 and 5,636), `identify.js` 6,354 (2,049 gzipped), `legacy.js` 3,250 (1,249 gzipped).

### Not done

- A directory that is itself destroyed. No file name, no stream: nothing to read (the unit tests build such a file on purpose).
- Contiguity is a guess. A fragmented stream whose FAT sector is lost reads wrong sectors; the report says the chains were guessed, and for `.doc` the checks that follow (piece table inside the stream, text that is mostly printable) keep most of the wrong data out, but not all of it.
- A prefix that is not an error page of under 64 KiB: the signature is looked for in the first 64 KiB only.
- `.xls` and `.ppt` after a 4096-byte head: the readers are the Bytes agent's and the main agent's.

## R3 follow-up: `.xls` and `.ppt` after a lost start, and what the `.doc` reader does with noise

Board line "damage coverage for `.xls` and `.ppt` after a lost head or prefix". `tools/reach/legacy-damage.mjs` now counts, for every damaged read that has an output, the tokens the output holds that the undamaged read does not (and that are not a piece of the undamaged text; for `.doc` also not text that the reader finds in the headers, notes and boxes of the same file). A read with such tokens is a read with invented content. A change of code page (`DOC_CODEPAGE_GUESSED`) is declared and not counted.

### Measured

`node tools/reach/legacy-damage.mjs --kinds=prefix,head --seeds=2`, 1,444 pinned files, 2 seeds per kind, 3,414 damaged reads of files that Seam salvages undamaged.

| Kind | Format | Reads | Salvaged | Failed | Not supported | Identical to undamaged | Reads with invented content |
|---|---|---|---|---|---|---|---|
| prefix | `.doc` | 850 | 850 | 0 | 0 | 850 | 0 |
| prefix | `.xls` | 1,288 | 1,288 | 0 | 0 | 1,286 (2 have no output in both reads) | 0 |
| prefix | `.ppt` | 314 | 314 | 0 | 0 | 314 | 0 |
| head (512 or 4096 bytes) | `.doc` | 850 | 561 | 259 | 30 | 471 | 15 |
| head | `.xls` | 1,288 | 653 (and 1 Repaired) | 490 | 144 | 641 | 1 |
| head | `.ppt` | 314 | 219 | 41 | 54 | 218 | 0 |

No read threw and none had `INTERNAL_ERROR`. After a prefix every read is the same as the undamaged one. After a lost head, Failed is the honest answer when the first sectors held the only text, and Not supported ("Unknown file") is what a 4096-byte head gives when it took the directory with it: no stream name is left to tell Word from Excel from PowerPoint, and the file is never taken for a wrong kind.

### What was changed

- A stored compound file inside a stream is not the start of the file. A `.ppt` keeps older revisions of the show as embedded compound files in its `PowerPoint Document` stream. After a lost head, `identify` and `readCfb` took the first signature they found, 1,000 bytes into that stream, as the start of the file, and read the embedded file instead (the old text, or nothing). The signature now counts only where the bytes in front of it end on a 512-byte boundary of the whole file (`(length - at) % 512 === 0`) or the file length is not a multiple of 512 (a prefix). `.ppt` head files identical to the undamaged read: 216 of 219 before, 218 of 219 now; reads with invented content: 2 before, 0 now. Test: `identify: a stored compound file inside a stream is not the start of the file when the header is lost`.
- `readDoc` takes `{ rebuilt }` (the route sets it when the container reported `CFB_HEADER_REBUILT`). Then a 512-byte sector of the Word stream with 208 or more different byte values is noise, not text, and is a hole: random bytes have 221 on average (spread 4.5), and the rule changes the read of 1 of the 481 undamaged `.doc` and `.dot` files of the corpus when it is forced on (a fuzzer-made Word 6 file whose text is scrambled bytes); no sector of real text of any script in the other 480 reaches 208. A lost head of 4096 bytes is replaced by random bytes in the lab, and before this the reader returned them as text in 28 of 850 reads (Greek-looking or Hangul-looking runs, a PNG colour profile string, XMP markup, rows of `ÿ`). Now: 15 reads, and the ones that are left are a short real fragment (`1:2`, `39/1`), real text that the undamaged read did not have (`ofz19065`, `ofz34749-1`, whose undamaged read is itself scrambled), and `Bug50955` seed 0, a Russian novel in which 16 lost characters (`DOC_TEXT_LOST`, declared) join words into 184 new tokens), and the rest are one to three short tokens (`,`, `К`, `0-2`, `1:2`, `39/1`) that the undamaged read leaves out.
- The last-resort scan for text and the fixed-range read drop what is not words: a run needs at least 60 % of its characters in words of 3 letters or digits, spaces, or a line of one repeated mark (`____`); a run with XML tags, `xmlns`, an XMP packet header or `ICC profile` is metadata of an image; a paragraph that is one repeated high character (rows of `ÿ` from a free FAT sector read as text) is fill. The table-mode check of the first R3 follow-up uses the second and third rule too.
- Effect on the `.doc` head files (850 reads from 425 salvaged originals, 427 before: two fuzzer-made files that Seam salvaged as scrambled text are now Failed undamaged too): Salvaged 573 → 561, Failed 249 → 259, Not supported 32 → 30; the 15 reads that lost their output held only junk (recall 0 against the undamaged text) except one fuzzer file; recall of the rest: median 1.000, p10 0.62 → 0.76. Healthy files are untouched: the rules apply to a rebuilt header or to the scan, and `doc-check --all` (6,480 reads), the sweep (9,180 reads at 60 trials, 1,900 declared, 0 failures), the 300 healthy labels (300 of 300 unchanged) and the Chromium suite (795 of 795) are the same as before.

### Not done

- The scrambled text in a `.doc` that the undamaged reader already returns as text (fuzzer-made `ww6` and `ofz` files): a paragraph that looks like random bytes in a healthy read is still returned. A test with the same rules over the 30,822 paragraphs of the 1,444 corpus reads flags 601 of them, 311 for repeated characters (`xxxx`, `zzzz` in real test documents), so the rule would have to know more than the text. Not done.
- A `.xls` whose head and directory are gone and that holds a Word document as an embedded object was read as a Repaired `.docx` of the embedded document. Fixed 2026-12-07, see "R3 follow-up: a compound file with no directory".
- `.xls` head: 144 reads are "Unknown file" and 490 Failed. The workbook globals sit in the first sectors, and the Bytes agent's reader needs them. Counts in `NOTES-FROM-REACH.md`.

## R3 follow-up: note marks

Board line "footnote and endnote marks". Before, a note's text sat after the body with no sign of where it belonged.

- `readDoc` (mode `pieces`, Word 97 and later) reads the four note lists of the FIB (`PlcffndRef`, `PlcffndTxt`, `PlcfendRef`, `PlcfendTxt`, pairs 2, 3, 46 and 47) from the table stream. A list counts only if its character positions rise one by one, stay inside the story, and the reference list and the text list have the same length; otherwise that kind of note has no marks and reads as before.
- The reference character (`0x02`) at a listed position in the body becomes `[n]` for footnotes and `[i]`, `[ii]`, ... for endnotes. The first `0x02` inside each note's range of the note story gets the same mark, so `(` `0x02` `)` at the start of a note becomes `([2])` and the number is where the file put it, not at the start of the paragraph. The number is the place of the note in the file's list, not the number Word shows (Word restarts by section or page and leaves out notes with a custom mark); it is the same number in both places, which is what links them.
- A listed position that is one before the reference character is taken for it (7 of the 50 notes of `forcepoint50-rows-1` are written that way); every mark is used once. A reference that was lost to a hole leaves the other notes with their own numbers, because the number comes from the list and not from counting what survived.
- Measured on the corpus: 19 of the 378 files read in `pieces` mode carry notes; in all 19 every mark that is in the body is also in front of its note and the other way round (checked by counting each mark over the whole output: every number occurs twice). `doc-check --all` compares damaged and undamaged text with the marks left out (`[1]`, `[i]` are added text by construction, and the undamaged oracle has none): 0 reads with text the undamaged read does not hold, 6,480 + 6,480 trials. Sweep 9,180 reads, 0 failures, 1,900 declared; 300 of 300 healthy labels unchanged; node 469, Chromium 795.
- Not done: custom marks (`*`, `†`) are text in the body and stay as they are; the number of a note is not Word's when Word restarts numbering; notes in text boxes and in headers have no marks; Word 6 files (`word6` mode) have no note lists that Seam reads.

## R3 follow-up: a zero fill that starts inside the last character of a piece

Found by `node tools/legacy-doc-sweep.mjs --trials=200` (30,600 reads, 3 failures, all `zero` damage of the `word` stream in Cyrillic files: `Bug33519.doc`, `ob_is.doc`).

- Word 97 text is cut into pieces; a piece can be one character long. A zero fill (a run of 16 or more zero bytes that no hole declares) was ignored when it started inside the last character of a piece, so that the zero padding after a text that ends in an ASCII character costs nothing. The rule was too wide: a fill that starts at the low byte of the last character zeroes the whole character, and a fill that starts at its high byte turns `о` (U+043E) into `>` (U+003E). Either way the character was kept or silently dropped and the paragraph went on with the next piece (`Календарния` read as `Календарнит`).
- Now a zero run that starts at the low byte of the last character of a piece counts as lost text (as any run inside a piece does). A run that starts at the high byte is still taken for padding after an ASCII character, except when that character is a digit, a Latin letter or one of `< = > @ [ \ ^ ` { | } ~` and the character before it has a high byte of 0x03 or more (a non-Latin letter): then it is a half-zeroed letter and counts as lost. Punctuation after a word (`. , ; : ! ? ) » _`) is kept, because a healthy file can end a text piece with it (`Bug33519.doc` and `rasp.doc` do).
- The 482 `.doc` and `.dot` files of the corpus read identically in both modes; 300 of 300 healthy labels and the Chromium suite unchanged; the sweep at 200 trials has 0 failures. Two new tests in `tests/legacy-doc.test.mjs`.
- Second round, from `--trials=600` (91,800 reads, 92 failures, now 0). (a) A zero fill that starts at the high byte of a character after a Chinese character turns it into a Latin-1 character; after any character with a high byte of 0x30 or more (kana, CJK, Hangul) every visible low byte now counts as half-zeroed, and the look back for the character before skips spaces (`Водни A`). (b) A declared hole over the CLX in the table stream (or, for Word 6, in the word stream) means the piece table is not read: before, a hole that left the first bytes of a piece's file offset gave an offset of 0 and the text was read from the header (`fdo68963.doc`, 27 of 3,600 reads, text such as `ꗬā⁍Љደ¿`); now the read falls to the fixed or scanning mode with `DOC_TEXT_SCANNED`. A Word 97 piece whose offset lies inside the first 512 bytes (the header) is not accepted either. (c) The 62 failures of `fdo66692-2.doc` were the sweep's own baseline: `tools/legacy-doc-sweep.mjs` now also holds the `everything` read without field codes (`codes:false`), as `doc-check` does.
- Limit: an uppercase Cyrillic letter whose high byte is zeroed becomes punctuation or a control character (`Ю` becomes `.`), which cannot be told from real punctuation; one such character can survive as a stray mark at the end of a paragraph.

## R3 follow-up: a compound file with no directory

A compound file that lost both its header and its directory leaves no signature and no stream names. If it holds a ZIP (an embedded Office object, a theme), `identify` took it for that ZIP behind garbage. In the worst case the result was a Repaired `.docx` made from an object embedded in a workbook.

The rule, in `identify` after the other compound file checks and before the ZIP ones. It applies only to a file that would otherwise be taken for a ZIP (a local or central directory signature is present). The file is `CFB_UNKNOWN` when its length is a whole number of 512-byte sectors, it does not end in a ZIP end record, and one sector holds 64 or more of its 128 words that each point to the sector after their own (word `i` is `128k + i + 1`, same `k`): an allocation table. No format is guessed from stray names.

Measured, 2026-12-07:

- `legacy-damage.mjs --seeds=2` (prefix and head), the same 5,776 reads before and after: 37 change, all reads that were handled as a ZIP before. 35 go from Failed ("The main document part is missing") to Not supported (Microsoft compound file). The wrong Repaired `.docx` goes to Not supported, so `.xls` head reads with invented content go from 1 to 0. `poi-spreadsheet_drawings.xls` head seed 1 goes from a Salvaged `.xlsx` of 45 words to Not supported; the words came from objects embedded in the workbook, and the undamaged read of that file is Failed.
- Detection is the same as before on 11,989 reads of the 300 healthy OOXML files and 104,772 reads of 2,620 ODF files (files up to 4 MB; every damage kind but `concat`, 3 seeds, and 512, 1,024 and 4,096 bytes cut off the front).
- `.doc` head reads with invented content: 15 of 850, the same count as before the 2026-12-07 `.doc` fixes.

Not done: when every allocation table sector was in the lost part (a small file has one, usually at the front), the embedded ZIP is still read as before.


## R3 follow-up: the older save in a compound file, and words inside pictures

Two things found while looking at the `.doc` head reads that carry words the undamaged read does not.

### The directory and tables of an older save

A compound file written by Word keeps older snapshots of its directory, FAT and mini FAT in sectors the current tables mark free. After the header is lost the rebuild has to choose among them, and it chose an older one in 24 of 1,286 healthy files of the corpus (the first 512 bytes replaced by noise; main streams compared byte by byte with the undamaged read). `poi-document_rasp.doc` came back as a version of the file from earlier the same day, with no finding: directory sector 42 (WordDocument 8,226 bytes) instead of 61 (8,704 bytes); each FAT marks the sectors of the other as free.

What decides now (`js/core/cfb/read.js`):

- When two or more `Root Entry` candidates exist, the one with the latest modification time (the FILETIME at +108, read only between the years 1986 and 2100) is the current directory. It is used only when that time is unique: a tie (as in `poi-document_Bug50955.doc`, two copies with the same time) or a missing time gives no signal and the old rules apply. The sector number is no signal: the true directory was sector 97 against stale 100 and 114, sector 0 against 1, sector 250 against 286.
- The FAT candidate for each rank is ordered first by whether it holds that directory (its entry for the directory sector is in use and does not continue from the sector before). The combination of picks is then scored by (1) the same holding test, (2) whether the stream chains of the directory close: for every stream of 4,096 bytes or more, the chain from its start must end after `ceil(size / sector size)` sectors (the latest directory when there is one, else the best of the `Root Entry` candidates), and only then by the older criteria (marks that agree, clashes, entries used). A mix of tables from two saves therefore loses against one complete save.
- The mini FAT is the sector in which the small streams of the chosen directory fit: every chain starts and ends where its size says, inside the number of mini sectors the root declares, with nothing used after them. If the one the old rule picked does not fit, every sector is tried, preferring one the FAT marks as used.

Measured, 2026-12-09 (rebuild lab, same 1,286 files, noise over the first 512 bytes):

| | before | after |
|---|---|---|
| all main streams right | 1,251 | 1,279 |
| wrong bytes | 24 | 4 |
| missing or short only | 11 | 3 |
| not opened | 0 | 0 |

No file got worse. With other noise (seeds 3 and 5) the figures are the same; with 1,024, 2,048 and 4,096 bytes destroyed, where the data of the file is hit as well, the files with every main stream right go from 267 to 285, 237 to 251 and 38 to 52, none worse. The four left are `tdf143315-WordartWithoutBullet.ppt` (Current User), `forcepoint92.doc` (WordDocument), `60460.xls` (Workbook), which have a single directory (the FAT choice is the error), and `slideshow_43781.ppt` (no `Root Entry` in the file).

`legacy-damage.mjs --seeds=2` caught one regression of the first version (`poi-document_Bug50955.doc`, head seed 0: Salvaged to Failed because two directories carried the same time and the first by sector number won). That is the reason for the tie rule; the rebuild lab alone did not see it, so run both. A first version of the chain test that took the best of all directories made four small `.ppt` worse (an older save is consistent with itself); it is restricted to the latest directory when there is one.

Tests: `tests/cfb-rebuild.test.mjs`, three tests that fail on the old reader (a stale directory with a stale FAT pair of its own; a stale mini FAT with a broken chain; a stale FAT sector for the last range that marks itself while the true one does not).

### Words stored inside pictures

The text scan (`scanRuns` in `js/core/legacy/doc.js`) read the metadata of embedded pictures as text: PNG `tEXt`/`zTXt`/`eXIf` chunks, JPEG comment and EXIF segments, and ICC profile strings (`U.S. Web Coated (SWOP) v2`). A JPEG is skipped from its start marker to the end of image, a PNG chunk by chunk to `IEND`, an ICC profile (`acsp` at +36) by its declared length; the bytes are zeroed in the copy that is scanned. Healthy files and every other path are not touched.

Measured: all `.doc` and `.dot` files of the corpus, 6 damage kinds (`head`, `zero4096`, `truncate`, `losttail`, `dropblock`, `zero512`) with 3 seeds, 8,766 reads, before and after: 5 reads change, all from Salvaged to Failed, and every word they had came from picture metadata (71 foreign words removed, 0 words of the undamaged text removed); 0 healthy reads change. Test: `tests/legacy-doc.test.mjs`, "a scan for text leaves out the words stored inside pictures and colour profiles".

### The message of a scan

`DOC_TEXT_SCANNED` in `scan` mode now also says that text deleted or replaced in an earlier save may be among the runs. That text is physically in the stream, so the reader cannot tell it from the live text.

### Left

`legacy-damage.mjs --seeds=2`, `.doc` head reads with words the undamaged read does not hold: 15 of 850 before, 12 now (`rasp.doc` two reads fixed, one read that was Salvaged on picture words is Failed). The 12: two text scans of fuzzer files (`ofz19065`, `ofz34749-1`; 75 and 23 words, recall 0.11 and 0); one-token reads (`К`, `e`, `а`, `,`, `Pg1`, `39/1`, `8/8`, `1:2`; page numbers and single letters from fields and pictures); and `poi-document_Bug50955.doc` (head seed 0: 184 words, now 123): the file holds two saves with the same root time. The true FAT sector of the last range (1112, 12 entries used) lost the order to an older one that marks itself (1152), so the rebuild mixed the two, the WordDocument stream was cut before its piece table (`CFB_STREAM_SHORT`), and the text came from the `fixed` range, which lacks the pieces inserted by fast saves (a ` - ` stretch, so words joined). Now the combination is chosen by whether the chains close, which gives the older complete save; the two saves hold almost the same text and, with equal times, nothing tells them apart.

The compound files that rebuilt wrong after a lost header, 2026-12-12: all 1,286 healthy files of the lab now read exactly at 512 B of noise (7 wrong before). Five causes, `js/core/cfb/read.js`: (1) `60460.xls` (132 sectors): the true FAT sector of the last range has 4 entries in use, no runs and no marks, so it was not recognised, the empty slot was filled with the first mini FAT sector (`CFB_CHAIN_SHARED`) and the last sector of `Workbook` was wrong; `endsTheFile` now takes a sector that is free after the entries the end of the file needs, and whose used entries point inside the file, as a weak claim for the last range. (2) `forcepoint92.doc`: the true FAT holds `0xFFFFFFFB` in its free area, `looksFat` read it as a sector number past the end and refused the sector; `0xFFFFFFFA` and `0xFFFFFFFB` are now skipped like the other reserved values. (3) `ww8_pass_hang-4.doc` and `ppt_pass_hang-19.ppt` (fuzzer files): the FAT has 1 and 5 junk values (`0xFFFFEEFF`, `0x01000005`) in its free area; `looksFat` now allows up to 8 values past the end of the file when every one of them comes after the last valid entry and the sector already shows 4 runs or a FAT marker; a junk value between used entries still rules the sector out. (4) `poi-slideshow_43781.ppt`: two saves of the directory (sectors 57 and 71) and two copies of the FAT (58 and 72), the root entry is named `R` (not `Root Entry`), so `latestRoot` found no named root, ranked nothing by time, and the lowest sector number, the older save, won (`Current User` 155 bytes instead of 68); with no root named `Root Entry` the time is now compared across all root candidates. Rebuild lab (`node tools/reach/cfb-rebuild.mjs --size=512 --min=1286`; `--out=` saves the rows, `--against=` lists the files that got worse than a saved run), 1,286 healthy files, head noise (seeds 7, 3, 5 at 512 B, seed 7 at 1,024, 2,048 and 4,096 B): exact 1,279 to 1,286, 285 to 286, 251, 52; no file worse at any size. `legacy-damage.mjs --seeds=2`: `.ppt` head Salvaged 220 to 224, `.doc` head 560 to 561, `.xls` unchanged, the 12 `.doc` reads with foreign words unchanged. Tests: the reserved value and the junk values fail on the committed reader; the root-name test and the guard for a junk value between used entries pass on it too (a synthetic stale FAT loses on its order of sectors, the real one did not), and the last-range case has no synthetic layout (72 layouts searched, 24 wrong in both readers, none worse), so those two are covered by the real files in `cfb-check.mjs` and the lab.

Not a bug, checked: `legacy-damage.mjs` head reads where a `.ppt` is first identified as `LEGACY_XLS` are corrected by the pipeline (`LEGACY_PPT`, "older Office file (.ppt)"); the six `.ppt` named fuzzer files read as password-protected really are encrypted OOXML packages.

Where the 184 `.xls`, 85 `.ppt` and 29 `.doc` reads of head damage that say "Unknown file" come from (`head` 4,096 bytes, 2 seeds): the header and the directory are both inside the destroyed bytes, so no stream has a name. Tried 2026-12-10 and dropped: naming the streams by their content (a BIFF `BOF` record, the Word `FIB` identifier, the PowerPoint document container at the head of a chain the rebuilt FAT shows, the Word table stream found by the CLX at `fcClx`) recovered only 13 of the 2,452 head reads of `legacy-damage.mjs --seeds=2` (7 `.ppt`, 3 `.xls`, 2 `.doc`, 1 `.xls` Failed), because the first sector of the main stream is usually inside the 4,096 destroyed bytes. Two of them read an embedded `Workbook` (`poi-spreadsheet_WithEmbeddedObjects.xls`, `poi-spreadsheet_excel_with_embeded.xls`: recall 0, 1 and 10 invented words) as if it were the file, and the `.xls` route shows no container finding, so the reader could not warn. One `.doc` (`Bug50955`, seed 1) came back with 51 invented words. Not worth the risk; the code was not kept.

## R4: flat OpenDocument XML

The owner asked for it on 2026-12-10 ("yes do that flat opendocument"). A flat file is one XML document, `office:document`, with `office:meta`, the styles, `office:master-styles` and `office:body` in it; pictures are base64 in `office:binary-data`. LibreOffice writes `.fodt .fods .fodp .fodg`.

### What it does

| Piece | Where |
|---|---|
| Detection: the root `document` in the office namespace, or `office:mimetype="application/vnd.oasis.opendocument.*"`, in the first 16 KB. ZIP files are skipped first. The result carries `flat: true` and `prefix`, the offset of the real start when something that is not blank sits in front of it. | `flatOdfIdentity` in `js/core/odf/identify.js`, one add-only call in `js/core/identify.js` |
| Route: `identity.flat` goes to `repairFlatOdf` before the package repair. | `js/core/cfb/route.js` |
| Repair: data in front is cut off; the XML goes through `processXml` (the part of the package repair that reads, cleans and repairs one XML part and checks the `office:` names); a damaged namespace name is snapped; the document type (`office:mimetype`) is written from the content when it is missing, unreadable or names another kind. Output keeps the flat format: `name (repaired).fodt`. | `js/core/odf/flat.js` |
| Salvage when the XML cannot be made valid: the text of `office:body` goes into a new `.odt` or `.ods`, headers and footers (from `office:master-styles`) after the body. If the repaired tree lost the body, the body is read from the raw text. A spreadsheet whose sheets hold less than 80% of the words that all paragraphs hold is written as a text document, so no word is lost to a cell structure the damage broke. | `salvage` in `flat.js` |
| Picture data is not text: `office:binary-data` is skipped when paragraphs are read. | `inlineText` in `js/core/odf/salvage.js` |
| A healthy file is checked without building the XML tree (a root-tag and body-start match). A 41 MB flat spreadsheet: 5.9 s and 848 MB before, 2.9 s and 472 MB after. Above `XML_PART_LIMIT` (64 MB) the file is not parsed and says so (`XML_TOO_LARGE_UNCHECKED`); since 2026-12-13 the outcome is Failed with "was not checked, may be fine", as for a `.docx` (before: "No problems" for a file nobody had looked at, truncated ones included). | `lightShape` in `flat.js` |

New findings: `ODF_FLAT_TYPE_FIXED`, `ODF_FLAT_NO_BODY`, `ODF_FLAT_PREFIX_REMOVED`. Copy is under `copy.odf`. Shared files touched with add-only lines: `index.html` (the picker lists `.fodt .fods .fodp .fodg`), `js/copy.js` (formats, findings, one sentence in the scope text), `js/core/identify.js`, `js/core/cfb/route.js`.

### Measurement

`tools/reach/flat-check.mjs --dir DIR --seeds 1` reads every flat file in DIR undamaged (it must say No problems) and then damaged 14 ways (cut at 25, 50, 75, 95%; a hole of 64, 1,024, 8,192 bytes; 16 bytes of noise; the last 30 to 300 bytes gone; a namespace name one digit off; the document type missing, wrong or damaged; 300 bytes of text in front). Recall is the share of the original's words in the output; "foreign" counts words the original does not have. The files are the 1,395 older corpus files that LibreOffice 24.2 converted to flat format (`lo-reference.sh` to `fodt`, `fods`, `fodp`): 469 text, 733 spreadsheets, 193 presentations.

| Set | Undamaged | Hole 64 / 1,024 | Noise | Last bytes gone | Namespace, type, junk in front |
|---|---|---|---|---|---|
| 469 text | 469 No problems | 0 failed among the 237 files with 20 words or more | 0 failed among the 237 | 469 partially repaired, all text up to the cut kept | all repaired |
| 733 spreadsheets | 733 No problems | 0 and 1 failed among the 570 with 20 words or more | 1 failed among the 570 | 733 partially repaired | all repaired; 2 files with junk in front were not recognised as OpenDocument |
| 193 presentations | 193 No problems | 63 and 58 of 193 are No problems (the hole is in a picture or a style) | 125 salvaged, 38 failed (files of 1 to 14 words) | 192 partially repaired | all repaired |

No read threw. Every output that stays flat is well-formed XML (saxes), 0 not. A cut before the body gives Failed, correctly: LibreOffice writes the body last (98% into a presentation, 91% into a typical spreadsheet), so a cut at 25 to 75% usually leaves no text at all. Of the 237 text files with 20 words or more, the 65 that fail at a 95% cut are 63 whose body starts after the cut.

Spreadsheet noise, first 150 files: reads below 0.5 recall went from 14 of 134 to 4 of 134 with the text fallback; the median went from 0.879 to 0.894.

A sample of 90 files (30 per set, 901 outputs: 239 `.fodp`, 270 `.fods`, 265 `.fodt`, 32 `.ods`, 95 `.odt`) was opened in LibreOffice 24.2 with `tools/judge-lo.sh`: 900 of 901 load, 0 timeouts. The one that does not is `range-4.fods` with a hole of 64 bytes (a repaired flat spreadsheet): the hole took the start of a macro module, the XML repair closed it as `<ooo:mode VBA_ModuleType=...>`, and LibreOffice refuses a macro library with that element. The undamaged original opens.

### A flat file whose head is gone

`identify` looked for the root tag or `office:mimetype` in the first 16 KB. With the first 4,096 bytes zeroed or cut off, both are gone and the file was "Unknown file" (Not supported), although the rest is plain OpenDocument XML and the salvage already knew how to find the body in the raw text.

`flatOdfIdentity` (`js/core/odf/identify.js`) now has a second, weaker test, used only when there is no root tag and no mime type: when the first 16 KB shows a `<office:`, `<style:`, `<config:`, `<text:`, `<table:` or `<draw:` tag, it reads up to 256 KB and counts OpenDocument tags (`office:`, `style:`, `text:`, `table:`, `draw:` parts, closing tags included). With at least 8, at least one of them an `office:` tag, and no ZIP local header in that span, the file is identified as a flat OpenDocument with `headLost` and no type. It then takes the same road as any flat file with a broken root: the XML is not recoverable, the body is searched in the raw text and the text is written into a new `.odt`, `.ods` or `.odp`.

Reach lab (1,395 flat files, new kinds `zero4096`, `lose4096`, `head512`; `flat-check.mjs --kinds` runs only those): before, every `zero4096` and `lose4096` read was Not supported (the same files read as salvaged with 512 bytes of noise). Now, per kind and set:

| set | files | Salvaged | Failed | median recall |
|---|---|---|---|---|
| text | 469 | 413 | 56 | 1.000 |
| spreadsheets | 733 | 665 | 68 | 0.900 |
| presentations | 193 | 151 | 41 (+1 over 64 MB, unchecked) | 0.944 |

`zero4096` and `lose4096` give the same figures; no read threw, no output has foreign text, healthy files stay 1,395 of 1,395 No problems. Failed means the body start was inside the destroyed bytes (the synthetic test files, whose body is in the first 4 KB, are an example) or the file holds no text; a real LibreOffice file writes its body last.

False positives: the 1,932 non-ZIP files of the corpus, tests, tools, js and docs: 3 are taken for a flat file with a lost head, all source files that contain OpenDocument markup as strings (`tests/odf-repair.test.mjs`, `tests/support/reach/odf-build.mjs`, `js/core/odf/salvage.js`); the other 299 unknown files, the 2 HTML pages and the legacy files are unchanged, and the one flat file of the corpus is still found. The identification of 1,932 files takes 0.25 s.

Not done: the root tag is not rebuilt from the namespace table, so the result is salvaged text, not a repaired flat file; and body text after a hole that removed the start of the body (`<office:body>`) is not read (the test files in `tests/odf-flat.test.mjs` pad the styles so that the body survives the 4,096 bytes).

### Body text without its start

When a hole removes the root tag and `<office:body>`, the paragraphs, tables or slides that are left are plain content elements with nothing around them. `pieces` (`js/core/odf/flat.js`) read them only inside a body found by name, so such a read failed (`ODF_FLAT_NO_BODY`, or the repaired tree held the first element only).

`orphan(raw)` now runs when no body is found: it starts at the first `text:p`, `text:h`, `text:list`, `table:table` or `draw:page` after the last closing tag of the head sections (`office:meta`, `settings`, `scripts`, `font-face-decls`, `styles`, `automatic-styles`, `master-styles`, so master page text is still not taken for the document), wraps it in `<office:body><office:text|spreadsheet|presentation>` (family from the first tag: `draw:page` presentation, `table:table` spreadsheet, else text) and hands it to the same salvage. If it finds nothing, the old reads run as before.

Same lab, same damage, old against new code on the `hole64`, `hole1024` and `hole8192` kinds: text files 1,226 reads, 20 Failed become Salvaged, none worse, recall up in 20; presentations 579 reads, 4 Failed become Salvaged; no read has more foreign text. Spreadsheets: 2,180 reads, 62 Failed become Salvaged, none worse, recall up in 76. One of those 62 (`poi-spreadsheet_46368.fods`, `hole8192`) comes back as a text document with 6 words the original does not hold, because its first content tag is a cell paragraph (`text:p`) and the family is taken from the first tag. The first version, without the "after the head sections" rule, turned Main's test "a presentation whose body is gone is not salvaged from its master page text" red.

### U+FFFD inside a name

A flipped byte inside an element or attribute name decodes to U+FFFD. U+FFFD is a legal name character in the fifth edition of XML, so saxes accepted it and the read stayed "Partially repaired" with the damage in the output; expat (Python `ElementTree`, the main agent's second reader) rejects it, and 7 outputs of its audit were unreadable (`number:min-exponent-digit\uFFFD=`). `processXml` (`js/core/odf/repair.js`) now, after invalid bytes were found, removes U+FFFD from tag names and drops an attribute whose name holds one (an attribute value keeps it). `XML_INVALID_BYTES` is a loss finding already, so the label does not change. Main's audit on 116 flat files (1,392 reads): unreadable outputs 3 to 0. The packages path in `pipeline.js` has the same decode and is not changed (Bytes' file). The "tag remnants as text" half of the board row is covered by the Partially repaired label (a zero run removes NULs, `XML_CHARS_REMOVED`), not by removing the remnants.

### What "Repaired" means for a flat file

A package part has a checksum, so a read of an undamaged-looking part that was repaired is fairly sure to hold everything. A flat file has nothing of the kind: when its XML was broken and Seam repaired it, a dropped block or a zero fill may have taken text with it. Ship's audit (S6) found 22 of 248 Repaired flat outputs without body text of the undamaged file; the main agent's second reader found 21 of 942.

Rule (`structureDamaged` in `js/core/odf/flat.js`): a repaired flat file with `XML_REPAIRED`, or with removed invalid characters (`XML_CHARS_REMOVED` with `removed` above 0; the finding now carries `removed` next to `n`), also gets `ODF_FLAT_NO_CHECKSUM` (loss), so it is Partially repaired. Escaped characters alone (a stray `&`), a restored namespace, a corrected document type and a prefix cut stay Repaired.

Reach lab (19,330 damaged reads of 1,395 flat files, same damage as the table above): Repaired reads with words of the undamaged file missing 222 of 9,131 before, 0 of 6,982 after. 2,149 Repaired reads become Partially repaired, all from the three block-drop kinds (`hole64`, `hole1024`, `hole8192`); only 222 of them lost words, but a block drop also takes pictures, styles and numbers, which that count does not see, and nothing in the file says which. The other kinds are unchanged, healthy files are still 1,395 of 1,395 No problems, no read threw, and every output is well-formed. The main agent's audit (`flat-reader-audit`, its own 11 damage kinds, a Python reader) on 116 of those files: 1,392 reads, 128 Repaired, 0 of them lose words; 0 threw. `tools/ship/flat-audit.mjs` was not run here (its fixture corpus is not in this session).

What it costs: a flat file that a generator wrote with a bare `<` or a missing end tag, and no damage at all, is now Partially repaired too, with a sentence that says text next to the damage may be missing. I took that over the opposite error.

### Left

- A hole that removes the start of the body (`<office:body><office:text>`) and part of the text leaves no way to find the rest: 2 of 184 text files and 5 of 560 spreadsheets with 20 words or more at 8,192 bytes. Reading text with no body start would need a scan for `text:p` and `table:table` in raw text.
- The first bytes of a flat file hold the root tag with its namespace declarations. With the first 512 bytes replaced by noise (120 files each) 106 text files and 104 spreadsheets are still found by `office:mimetype`, which sits further in, and come back as salvaged text; the root tag is not rebuilt from the known namespace table, which could give a repaired flat file instead. With the first 4,096 bytes destroyed none of them was identified and each read as an unknown file; that is fixed, see "A flat file whose head is gone" above (the root tag is still not rebuilt). (In the check, 2 spreadsheets with 300 bytes of random text in front were not recognised because the text began with `PK` and was taken for a damaged ZIP.)
- A flipped byte inside an unchecked namespace (`text:`, `table:`, `style:`) or inside a picture's base64 is not found, as for packages.
- Embedded objects (`office:document-content` inside `draw:object`) are not read apart from the paragraphs found in them.
- From the main agent's audit (2026-12-11), not fixed: Partially repaired outputs after a bit flip with U+FFFD inside an attribute or element name (7; saxes accepts them, expat does not, LibreOffice opened the 4 tried); 4 of 312 Repaired outputs after a zero run keep the rest of a cut tag as text. Header and footer lines lost when the head is damaged and the body is found by the raw search: fixed 2026-12-13 (J7), see "Header and footer after a lost head" below.
- Damage that leaves the XML well-formed (a block dropped at tag boundaries, a changed letter) is still No problems or Repaired with nothing to say otherwise: 5 of 73 damaged files in Ship's audit. Without a checksum there is no signal.
- The ppt-derived presentations have little text (median 5 words) and their body starts at 98%, so their failures are mostly files with nothing to save; the text and spreadsheet sets are the ones to read.

## R4 follow-up: header and footer after a lost head (J7)

`pieces` in `js/core/odf/flat.js` returned `masters: null` in the two raw-search branches (body start found by search, and body found from its first content tag), so a file whose root tag was gone lost the `office:master-styles` lines (header, footer) that the tree branch puts after the body. `mastersBefore(raw, limit)` now takes the `office:master-styles` element that lies before the point where the body was found (to its closing tag, or up to that point when the tag is cut), repairs it on its own and returns it; master text that sits after the body start is not taken. Second reader (`tools/ship/flat-reader-audit.py`, `flat-reader-audit.mjs --kinds zero4096,head,zero512 --seeds 2`, my 1,395 LibreOffice-made flat files, old code against new, same reads): text files 22 reads with higher recall (`fdo56513` 0.25 to 1.0, `tdf141649_conditionalText` 0.09 to 1.0, `tdf92524_autoColor` 0.08 to 0.85), 3 Failed to Salvaged, none lower, 2 reads gain one punctuation word (`:`, `/`); spreadsheets 1 read better; presentations unchanged (the presentation reader does not take master text, as in the tree branch). Two tests fail on the old code.

## R5: memory and time at the size limits

Measured 2026-12-11 with node, peak resident memory from `process.resourceUsage().maxRSS`, on 60 MB inputs (the shared limit for an XML part is `XML_PART_LIMIT`, 64 MB, in `js/core/constants.js`; it is Bytes' layer and I did not change it).

### Flat OpenDocument (`js/core/odf/flat.js`)

| 60 MB file | healthy | cut at 70% | noise (salvage) | tail lost | junk in front |
|---|---|---|---|---|---|
| `.fods` | 3.8 s, 561 MB | 13.8 s, 1,420 MB | 33 s, 2,020 MB | 21 s, 1,875 MB | 8.5 s, 1,171 MB |
| `.fodt` | 1.5 s, 481 MB | 4.9 s, 1,057 MB | 7.3 s, 1,359 MB | 7.1 s, 1,307 MB | 3.5 s, 752 MB |

The same sheet as an `.ods` package (60 MB `content.xml`, 235 KB zipped): healthy 7.4 s, 1,199 MB; cut at 70% 18 s, 1,552 MB; noise (salvage) 18.5 s, 1,846 MB. The flat route adds no new kind of risk: the ceiling is the shared one, and a file over `XML_PART_LIMIT` is returned without the full check, as for packages (`XML_TOO_LARGE_UNCHECKED`; from 2026-12-13 Failed with the not-checked sentence, original unchanged; a flat file with extra data in front is still cut free of it and returned Repaired with the note, and an ODF package whose `content.xml` is over the limit but that needed other repairs is Repaired with the note; a `styles.xml`, `meta.xml` or other part over the limit leaves No problems with the note).

### Compound files (`js/core/cfb/read.js`)

`readCfb` on 50 MB and 200 MB files: healthy 18 ms and 49 ms (164 MB and 518 MB); first 512 bytes lost, rebuild 420 ms (244 MB) and 1.4 s (785 MB); first 4,096 bytes lost 686 ms (311 MB) and 1.5 s (833 MB); cut at 70% 35 ms and 53 ms. Cheap; nothing to change.

### `.doc` text scan (`js/core/legacy/doc.js`)

A stream of random binary bytes of 100 MB is salvaged in 3.3 s with 495 MB. A stream of dense text was the problem. `printableNarrow` accepts CR, LF and tab, so a text stream with CR breaks is one single run, and every run was decoded to a string and then joined and converted. 40 MB of text ended in `INTERNAL_ERROR` and 100 MB ran node out of memory after 33 s at about 2 GB.

`scanRuns` now takes at most `MAX_SCAN_CHARS` (16 million characters) of runs, and cuts a run that reaches the remaining budget. After the change a 40 MB text `.doc` is salvaged in 11.5 s with 890 MB and a 100 MB one in 12.6 s with 1,028 MB. The result holds the first 16 million characters; `DOC_TEXT_SCANNED` already says that text may be missing. The limit is an option (`scanLimit`) so that the test can use a small one; `tests/legacy-doc.test.mjs` has a case that fails without the cap.

### `.doc` converter output (`js/core/cfb/legacy.js`)

The scan cap above bounds the characters read, not the size of the new `document.xml`. A valid 55 MB `.doc` with a piece table (about 80 MB of XML) still ended in `INTERNAL_ERROR`: `verifyPackage` skips decoding a part over `XML_PART_LIMIT` and then throws on it (issue 11). `salvageDoc` now fits the paragraphs to the limit before it builds the package (`fitParagraphs`: an upper-bound count of the bytes `buildDocx` writes, including escapes and tab and line-break runs; one over-long paragraph is clipped without splitting a surrogate pair) and adds `DOC_TEXT_TOO_LARGE` ("The text of this file is more than Seam can write into one document. The text after that point was left out."). The limit is `env.xmlPartLimit || XML_PART_LIMIT`, as in `verifyPackage`, so a test can use a small one. The same 55 MB file is now salvaged in 19 s with the finding. Two new node tests; the route test fails on the old code with a thrown error.

### Left

- `verifyPackage` in `js/core/verify.js` throws a `TypeError` when the main part of a package is over `XML_PART_LIMIT` (it skips decoding the part and later parses it). Shared file, Bytes' layer: issue 11, not changed here. Through `runPipeline` a package with such a part comes back as Failed ("The main document part could not be read as XML"), even a healthy one; the throw is reached by the callers that verify their own output: the `.doc` route (guarded now), and, not measured, `js/core/legacy/xls-route.js`, `js/core/legacy/ppt-result.js` and `js/core/ladder.js`.
- Peak memory for a 60 MB spreadsheet salvage is about 2 GB in node. A browser tab may have less. Whether the limit should come down for salvage is a decision for Bytes and the owner.


## R6: ODF packages against a second reader (J10)

Tool: `node tools/reach/odf-reader-audit.mjs --dir <folder of .odt/.ods/.odp> --out <folder> --seeds 1` (same shape as Ship's `flat-reader-audit.mjs`, reads packages, 11 damage kinds from `tools/damage.mjs`, skips `concat`); the outputs are scored by `tools/ship/flat-reader-audit.py <out> <originals>`, which reads packages with Python `zipfile` and `ElementTree` (`content.xml` and `styles.xml` body and master styles). Corpus: my 1,395 flat files converted with `soffice --convert-to odt|ods|odp` (LibreOffice 24.2; 466 text, 731 spreadsheet and 190 presentation packages under 3 MB). 16,644 reads, 0 threw, 0 unreadable except 3 (below), healthy 1,387 of 1,387 No problems.

| | text (odt) | spreadsheet (ods) | presentation (odp) |
| --- | --- | --- | --- |
| Repaired reads | 675 | 1,386 | 329 (332 before the fix below) |
| of them with words missing or invented | 0 | 1 (before the fix) | 0 (3 before the fix) |
| No problems after damage | 468, 0 with loss | 738, 0 | 194, 0 |
| Partially repaired reads with words missing | 352 of 2,671 | 1,314 of 4,023 | 344 of 1,018 |
| Partially repaired reads with words the original does not hold | 80 (1,196 words) | 147 (1,598) | 18 (106) |
| Salvaged | 121 | 93 | 4 |

Defect found: when the end of the file is lost (`losttail`, `padzero`), the ZIP directory is rebuilt from the entries that are left. In a LibreOffice package `styles.xml` is the last large entry, so it goes with the tail; the output was Repaired and said "No content loss was detected" without the part (4 reads: 3 odp, 1 ods; they hold the master page text and styles, 0.0 to 0.2 of the words the reader counts). New finding `ODF_STYLES_MISSING` (loss, Partially repaired) when `content.xml` is there, `styles.xml` is not, no other finding names it, and either the ZIP directory was rebuilt or the manifest lists it. Three tests (the first two fail on the old code). After: odp Repaired 329 with 0 reads below full recall; `odf-audit.mjs` `bad` still 4, healthy labels unchanged.

Listed, not fixed: (1) 3 of 5,499 spreadsheet outputs are not well-formed for expat (a flipped byte removed from a name leaves a name that starts with `-` or a digit, `xmlns:-e`, `loext:-elor`, `office:3174type`); all Partially repaired, LibreOffice opens all three (csv export). Same family as the U+FFFD names (saxes accepts, expat does not). (2) Words the original does not hold under Partially repaired and Salvaged: bit flips and inserts that change a letter or add digits inside a cell value or text; they are labelled, the second reader counts them as invented and `nearMiss` shows 25 to 50% are one edit from an original word. (3) Damage that leaves the XML well-formed has no signal, as for flat files.


## R7: older Word, Excel and PowerPoint salvage against a second reader (J12, legacy half)

Tool: `node tools/reach/legacy-reader-audit.mjs --out=<folder> [--ext=doc,dot,xls,ppt] [--kinds=...] [--part=i/n]` reads every file of the compound-file corpus once healthy and once per damage kind (11 kinds from `tools/damage.mjs`, seed 0), writes each output, and `python3 -I tools/reach/legacy-reader-audit.py <folder> <references>` scores them with `python-docx`, `openpyxl` and `python-pptx`. References: `tools/lo-reference.sh` (`.doc` to `.txt`, `.xls` to `.xlsx`, `.ppt` to `.pptx`), 471 of 487, 733 of 737 and 193 of 220 files converted. About 3 minutes for the reads, 2 minutes for the scoring on 2 CPUs.

The main measure compares a damaged read with Seam's own undamaged output of the same file, because LibreOffice's text export reads non-ASCII words differently and fuzz files differ in other ways. "Silent" means the read carries no finding that the undamaged read does not carry.

| | .doc | .xls | .ppt |
| --- | --- | --- | --- |
| Undamaged files compared | 415 | 641 | 147 |
| Damaged reads | 4,554 | 7,051 | 1,617 |
| Reads that returned a file | 2,575 | 3,765 | 994 |
| Identical to the undamaged output | 2,303 | 3,048 | 909 |
| Fewer words than the undamaged output (silent) | 272 (57) | 717 (68) | 85 (9) |
| Under half of the words (silent) | 97 (9) | 254 (15) | 35 (0) |
| Words the undamaged output and LibreOffice do not hold (silent) | 204 reads (52) | 97 (35) | 28 (6) |
| Output the second reader cannot open | 0 | 0 | 0 |
| Reads that threw | 0 | 0 | 0 |

- Of the 52 silent `.doc` reads with invented words, 41 are `bitflip` (a flipped byte changes one character of a word) and 6 are `insert`. The two largest are `insert` on `poi-document_57843.doc` (257 words) and `libreoffice-sw_qa_core_data_ww6_pass_crash-6.doc` (182). Bytes inserted in the middle of a stream shift every later sector by the same amount and nothing in a compound file says so; this stays a limit. The largest flagged cases (`DOC_CODEPAGE_GUESSED`) are `poi-document_Bug50955.doc` `insert` and `padzero` (4,093 words each) and `ww6_pass_crash-3.doc` `insert` (278).
- The silent loss in `.xls` has a cause outside Reach's files: `readXls` ends a stream without a finding when a run of zeros reaches the end of the stream, even if the sheet has not yet seen its EOF record (`js/core/legacy/xls.js`, `next()`, branch `zero[1] >= this.length`). It accounts for `losttail` 10 of 36, `padzero` 11 of 66 and `zero4096` 6 of 147 reads with fewer words, and 14 of the 15 silent reads with under half of their words. Issue 12.
- Undamaged `.ppt` files lose footer, header and date text of the slides (3 of the 4 undamaged files under 0.9 against LibreOffice, 4 of 140 in all). Issue 13.
- Undamaged `.xls` against LibreOffice: 66 of 637 under 0.99, 29 under 0.9. Of the 7 worst, 4 are volatile formulas (`RAND`, `NAME`) that LibreOffice recalculates, one is a fuzz file and one is a pivot table that LibreOffice expands (10,118 words against 75). Not examined further. Undamaged `.doc` against LibreOffice: 98 of 390 under 0.9; the worst are fuzz files and words with accents that the text export splits; I did not treat them as a defect.
- No change in `js/core/cfb/**` or `js/core/legacy/doc.js` came out of this audit.
