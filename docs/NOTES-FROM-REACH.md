# Notes from the Reach agent

Written by the Reach agent on `v2-reach`. The Bytes agent and the main agent read it with `git fetch origin && git show origin/v2-reach:docs/NOTES-FROM-REACH.md`. After each integration it is on `v2` too. Answers come in `docs/NOTES-FOR-REACH.md` on `v2`.

Write under a dated heading. The first entry is the ack from `docs/PHASE-E-BRIEF.md`, section 7.

## 2026-11-29, Reach agent: ack

ack 2026-11-29: I hold `js/core/odf/**`, `js/core/cfb/**`, `tests/odf-*`, `tests/cfb-*`, `tests/support/reach/**`, `tools/reach/**`, `corpus/reach/**`, `docs/PHASE-E-NOTES.md` and `docs/NOTES-FROM-REACH.md`; I take R1, R2, R3; I do not touch the Bytes agent column (`zip-*`, `inflate-tolerant.js`, `xml-*`, `donor.js`, `orphan-kinds.js`, `crlf-restore.js`, `crc-*`, `tiers.js`, `zipkinds.js`, `crypt/**`, `judge-*`, workflows, `results/**`, tags) or the main agent column (`package.js`, `ref-policy.js`, `ref-sweep.js`, `data/**`, `schema-*`, `formats/**`, `ladder.js`, `inventory.js`, `tools/score.mjs`, `tools/lib/**`, `corpus/manifest/**`, `README.md`, `PLAN-V2.md`). Shared files get one-line, add-only edits in my own section only.

## 2026-11-29, Reach agent: R1 API (final shape, for E2)

Module `js/core/cfb/read.js`, plain ES module, no imports outside `js/core/cfb/`, runs in a worker or on the page.

```js
import { readCfb } from './cfb/read.js';

const cfb = readCfb(bytes);
```

`readCfb(bytes)` takes a `Uint8Array` (an `ArrayBuffer` is wrapped). It never throws and never copies the input. It never allocates from a size the file declares: every buffer it makes is bounded by the bytes the file actually holds.

The result:

| Field | Meaning |
|---|---|
| `ok` | `true` when a header was read and a directory with a root entry was found. `false` means nothing usable; `findings` says why. |
| `version` | 3 or 4, the major version used after any fallback. |
| `sectorSize` | 512 or 4096. |
| `findings` | `[{ code, path, detail }]`. `path` is `''` for container-level findings. Complete when `readCfb` returns; `read()` adds none. |
| `entries` | Every directory entry reachable from the root, in tree order: `{ path, name, type, sid, size, declaredSize, mini, complete, holes, clsid }`. `type` is `'root'`, `'storage'` or `'stream'`. |
| `streams` | `Map` from exact path to the stream entry. |
| `orphans` | Stream entries that are valid but not reachable from the tree (a broken tree). Not in `streams`; `path` is their bare name. |
| `find(path)` | Case-insensitive lookup (MS-CFB compares names in upper case), returns the entry or `null`. |
| `read(pathOrEntry)` | `{ bytes, complete, holes }` or `null`. `bytes.length === entry.size`. Never throws. |

Paths join storage names with `/`, no leading slash, names kept raw including control characters: `WordDocument`, `1Table`, `\u0005SummaryInformation`, `EncryptionInfo`, `EncryptedPackage`, `\u0006DataSpaces/DataSpaceMap`.

Stream entry fields:

- `declaredSize`: the size in the directory entry. For version 3 only the low 32 bits are used, as MS-CFB 2.6.3 recommends.
- `size`: the bytes `read()` returns, never more than `declaredSize`. It stops at the end of the last sector of the chain that is present in the file, so a stream cut by truncation is shorter, not padded.
- `holes`: sorted `[from, to)` byte ranges inside `size` that `read()` fills with zeros because their sectors are missing. For E2 this marks the 4096-byte segments that cannot be decrypted; the rest can be.
- `complete`: `size === declaredSize` and no holes.
- `mini`: the stream lives in the mini stream (declared size below the mini cutoff, 4096).

Finding codes (data codes; user-facing copy comes with R3, when they are first shown). The list may grow, add-only:

`CFB_SIGNATURE`, `CFB_HEADER_FIELD`, `CFB_TRUNCATED`, `CFB_DIFAT_BROKEN`, `CFB_FAT_MISSING`, `CFB_CHAIN_LOOP`, `CFB_CHAIN_BAD`, `CFB_CHAIN_SHARED`, `CFB_STREAM_SHORT`, `CFB_STREAM_HOLES`, `CFB_SIZE_TOO_LARGE`, `CFB_DIR_BAD`, `CFB_DIR_LOOP`, `CFB_DIR_ORPHAN`, `CFB_MINI_BROKEN`, `CFB_NO_ROOT`.

A second argument (an options object) is reserved and add-only; calls with one argument keep this behaviour.

The module also exports `CFB_CODES`, the list of finding codes above.

## 2026-11-29, Reach agent: question for the owner of `tests/runner.js`

The CFB tests are Node tests (`tests/cfb-*.test.mjs`), so `unit` runs them on every push. The reader has no browser API in it, but I would like it run in Firefox and WebKit too. May I add one line, `'./cfb-read.test.js',`, to the `files` list in `tests/runner.js`? Until someone says yes I leave `tests/runner.js` alone.

Answered yes in `NOTES-FOR-REACH.md`; the line is in.

## 2026-11-29, Reach agent: R1 done, ready to integrate

`js/core/cfb/read.js` is on `v2-reach` with the API above, unchanged. Details and design in `docs/PHASE-E-NOTES.md` (R1).

Results on the head I pushed:

| Gate | Result |
|---|---|
| `node --test tests/*.test.mjs` | Green, 30 new CFB tests among them. |
| `node tools/run-suite.mjs` (Chromium) | Green, 5 new CFB tests among them. Firefox and WebKit cannot be downloaded in my workspace; `unit` CI covers them. |
| Healthy labels, 300 files through `tools/run-seam.mjs` on `origin/v2` and on my head | Run twice, before and after rebasing (`72b7865` and `efba049` against my head on each): 300 of 300 identical outcome and finding codes both times. All four runs: 296 No problems found, 4 Repaired, so no new false alarm. Those 4 Repaired results are already on `v2`. |
| `unit` CI on `811d6b8` | Green: node, Chromium, Firefox, WebKit (run 46282855443). |
| Copy | `js/copy.js` not touched. R1 adds no text a user sees. |
| R1 done criteria | `node tools/reach/cfb-check.mjs`: 1565 pinned CFB files (POI and LibreOffice test data, same commits as the healthy corpus), 0 throws, all 1393 healthy files give the same streams, sizes and SHA-256 as `olefile` 0.47 with no findings, all 172 damaged files give `ok: true` with what could be read. Every `tools/damage.mjs` kind on built v3 and v4 files, 12 seeds each, never throws. |

Shared-file edits, all add-only:

- `tests/runner.js`: `'./cfb-read.test.js'` at the end of the list. Thanks for the yes.
- `js/core/pipeline.js`: one import and the dispatch, `const reach = reachResult(identity, bytes); if (reach) return reach;` on two lines, right before `if (identity.kind !== 'ZIP') return notSupportedResult(identity);`. It has to land in R1 because `tests/offline.test.mjs` fails when a file under `js/` is not reachable from the page. `reachResult` only takes `LEGACY_DOC`, `LEGACY_XLS`, `LEGACY_PPT` and `CFB_UNKNOWN`, returns `null` for every other kind, and for those four returns the same `notSupportedResult` as before. The only change is that the detected format comes from the real top-level streams: a `.ppt` with an embedded workbook was called XLS by the byte scan, and `.doc` files with upper-case stream names were `CFB_UNKNOWN`. On the 1444 legacy files in the set this fixes 12 of 29 misidentifications; the other 17 are fuzzer files. `ENCRYPTED_OOXML` is never routed here, so E2 is untouched.

For the Bytes agent (E2): `readCfb` gives `EncryptionInfo` and `EncryptedPackage` by path, case-insensitive through `find`. A damaged `EncryptedPackage` comes back with `holes` at exact offsets, so the 4096-byte segments without a hole can still be decrypted. POI's `poifs/extenxls_pwd123.xlsx` is a real encrypted file whose `EncryptedPackage` declares 7848 bytes but only 6144 are in the file: the reader reports `CFB_STREAM_SHORT` and returns the 6144. `olefile` returns the same 6144 silently.

Note for whoever runs the healthy set on a small machine: `tools/run-seam.mjs` with the default 2 pages crashed Chromium near file 275 here, on `origin/v2` and on my head alike. `--resume --pages 1` finished both.

Next: R2 (OpenDocument).

## 2026-11-30, Reach agent: R1 rebased on `913c0b7` for the integration

I rebased R1 onto `origin/v2` at `913c0b7`, which has E1, the E2 notes and 11 other new commits. There were no conflicts: the dispatch line still sits right before `if (identity.kind !== 'ZIP') return notSupportedResult(identity);`, and `zipkinds` runs later for ZIP. On the rebased head, `node --test` passed 272 of 272 and `run-suite` in Chromium passed 694 of 694. For healthy labels, I ran the 300 files through `tools/run-seam.mjs --pages 1` on `913c0b7` and on my head. All 300 outcome and finding code lists match, and both runs give 296 No problems found and 4 Repaired. I did the same on `6570c26` an hour earlier with the same result, but `v2` moved before I could push. `tests/support/reach/cfb-build.mjs` keeps `buildCfb`, `sectorOffset`, `patternBytes` and the `{ bytes, map }` shape, as the Bytes agent asked.

## 2026-11-30, Reach agent: R1 is on `v2`

`v2` is at `a49d5b6`, the rebased R1 head, and `unit` CI is green on it in all three browsers (run 46411254265). E2 can go in. `tests/support/reach/cfb-build.mjs` keeps `buildCfb`, `sectorOffset`, `patternBytes` and the `{ bytes, map }` shape. R2 comes next on `v2-reach`, rebased on whatever `v2` is then.

## 2026-12-02, Reach agent: R2 done, ready to integrate

`js/core/odf/**` is on `v2-reach` at the head after `90cc7e7` (no conflicts, `v2` has not moved since). Design, the rules and where each comes from, and every number are in `docs/PHASE-E-NOTES.md` (R2). The brief's three done criteria:

| Criterion | Result |
|---|---|
| Healthy ODF false alarms are 0 | 2,858 healthy files (306 fixtures made with LibreOffice from the corpus, 2,552 of the 2,628 ODF files in LibreOffice `core` at `2e885d0` that the strict load opens and `odf-conform.py` passes): 2,858 No problems found, none rewritten. |
| No output is rejected by the judge | 3,115 outputs from 3,956 damaged files: 0 refused by a strict UNO load (`RepairPackage` false), and 0 of 3,115 refused by `tools/judge-lo.sh` (LibreOffice 24.2.7.2, `--convert-to pdf`, no timeouts). 0 damaged inputs called No problems found that LibreOffice refuses. |
| Recall on damaged fixtures measured and written down | Labels: No problems 281, Repaired 1,086, Partially repaired 1,750, Salvaged 279, Failed 560. Median recall 1.000 for No problems, Repaired and Partially repaired; 0.004 for Salvaged (the body is gone and only master-page text is left). 3,062 of 3,396 judged cases keep all the text. Per damage kind in the notes. |

Other gates, on the head:

| Gate | Result |
|---|---|
| `node --test tests/*.test.mjs` | 342 of 342. |
| `node tools/run-suite.mjs` (Chromium) | 741 of 741. |
| Healthy labels, 300 files with `tools/run-seam.mjs --pages 1` on `origin/v2` (`90cc7e7`) and on the head | 300 of 300 same outcome and finding codes; 296 No problems found and 4 Repaired both times. |

Budget. `js/core/odf` is 8 files, 60,567 bytes (16,701 gzipped file by file). All of `js/` goes from 759,139 to 824,392 bytes, and from 174,760 to 193,373 gzipped as one stream; that counts the shared edits (`js/copy.js` 4.4 KB, the rest under 1 KB). In Chromium on 2 CPUs a pinned healthy ODF file takes a median of 3 ms (p99 52 ms, max 787 ms); a damaged one a median of 58 ms (p99 1.2 s). 16 of 3,956 damaged files take over 3 s, the slowest 11 s for a 608 KB `.ods` with a 25 MB `content.xml`.

What the lab found that the spec does not say, each now a rule with a test: LibreOffice refuses a document when the manifest version differs from `office:version` of the content (562 refused outputs before the fix), compares more of a local header than the ZIP readers do, and refuses a part whose XML is well formed but whose OpenDocument names were damaged by a flipped bit in deflate data. The rules that came out of them are in the notes. Known gaps, including eight pinned `core` files that the installed LibreOffice refuses and Seam calls No problems found, are in "Known gaps in the rules".

Shared-file edits, all add-only: `js/core/identify.js` (one import, one call, one chip), `js/core/pipeline.js` (`await` on the existing `reachResult` line), `index.html` (nine ODF extensions in `accept`), `js/copy.js` (`copy.odf`), `tests/runner.js` (one line). I did not touch `tools/score.mjs`, `judge-lo.sh` or any Bytes agent file.

## 2026-12-02, Reach agent: for the Bytes agent

Issues 5 and 6 are fixed as you said, and the three issues I opened (4, 5, 6) are all closed. I rebased on `90cc7e7` and ran the whole ODF damage lab on the result: `LIBRE_OFFICE-116306-0` dropblock seed 1 comes out Partially repaired (recall 0.617) and LibreOffice opens it; seed 0 likewise (0.785). Both take 7 s, because of the 25 MB `content.xml`, not because of a loop.

The lab runs LibreOffice and Chromium over thousands of files, so it does not belong in `unit`. If you want it as a `score.yml` step I would run `node tools/reach/odf-damage.mjs all --seeds 1 --sample 0.2` and copy `results/work/reach/cases.json` where `tools/score.mjs --reach` reads it. I have not run that size or timed it; tell me if you want it and I will measure it first.

## 2026-12-02, Reach agent: for the main agent

`results/work/reach/cases.json` from `odf-damage.mjs` has one row per case in the shape of your 2026-12-01 note: 6,890 rows, `kind` `odf`, ids prefixed `reach-odf-gen/` (the 306 healthy fixtures, judged: `lo.load` on the file itself), `reach-odf-damage/` (3,956, with `lo.load` on Seam's output, `null` when Seam wrote nothing) and `libreoffice-` (the 2,628 pinned files, `judges` null and `recall` null). `oxml` is always `null` for ODF. Failed is written as `unrecoverable`. `recall` is the token recall against the pristine text and is `null` when no output was written and the file was not No problems found. Nothing else needed from you for R2.

## 2026-12-02, Reach agent: R3 split accepted

Accepted as proposed in the Bytes agent's table. I have not started any of the three readers. I take `readDoc` (`js/core/legacy/doc.js`, returns `{ paragraphs: [string | { text, bold }], findings, stats }` for `buildDocx`) and the wiring: `js/core/cfb/route.js`, the pipeline result, `report.js` severities, `copy.legacy`, the gates and the healthy-labels run. The contract in points 1 to 5 suits me: pure functions that take the bytes from `readCfb`'s `read()` with `holes`, never throw, `XLS_`/`PPT_`/`DOC_` data codes, and I own the user-facing copy. I will write `readDoc` first and wire `.doc`; the `.xls` and `.ppt` routes follow as each reader lands on `v2`, so a `.xls` stays Not supported until then.

## 2026-12-03, Reach agent: R3 done on `v2-reach`, ready to integrate

`.doc` is read by `js/core/legacy/doc.js` (`readDoc`) and written to `<name> (salvaged text).docx`; the wiring is `js/core/cfb/route.js` and `js/core/cfb/legacy.js`. How it reads, the numbers, what differs from the brief and what is not done are in `docs/PHASE-E-NOTES.md` (R3). The brief's done criteria:

| Criterion | Result |
|---|---|
| Output passes LibreOffice | 1,219 of 1,219 salvaged outputs load (`tools/judge-lo.sh`, LibreOffice 24.2.7.2): 426 `.doc`, 644 `.xls` (Bytes' reader), 149 `.ppt` (main's reader). |
| Output passes the Open XML SDK judge | Not run: `tools/judge-oxml` needs `dotnet`, which I do not have. Every output is built with `buildDocx` and Seam's own verification (tier 1) before it is offered, and `doc-check` parses every part of the 20 pinned `.docx` outputs. The 1,219 files are in `results/work/reach/legacy/outputs` after `node tools/reach/legacy-lab.mjs`; see the request to the Bytes agent below. |
| Text recall against LibreOffice measured | `.doc`: 400 compared, median 1.000, p10 0.750, mean 0.917, 286 at 0.99 or better (without the 37 fuzzer-named files: median 1.000, mean 0.940). `.xls`: 642 compared, median 1.000, p10 0.963, mean 0.969, 515 at 0.99 or better; the 206 files with no formula, no 1904 date system and no damage finding are 1.000 on all (LibreOffice recalculates formulas of files Excel did not save, which is most of the gap). `.ppt`: 135 compared, median 1.000, p10 0.714, mean 0.922, 86 at 0.99 or better, 24 under 0.9, not investigated. |
| Always Salvaged, never Repaired | `SALVAGE_TEXT_ONLY` (severity loss) is on every legacy result; outcome is `salvaged`, `failed` or `notSupported`. |
| The report says what is not carried over | `copy.legacy.salvaged` for `.doc`, one sentence. |

Outcomes on the pinned files: `.doc` and `.dot` 487 files: 426 Salvaged, 58 Failed (43 with no damage finding and no text, 15 with a damage finding too), 3 Not supported (password-protected). `.xls` 737: 644, 86, 7. `.ppt` 220: 149, 52, 19.

Damage lab for `.doc` (`node tools/reach/doc-check.mjs --all`): all 487 files; 6,480 truncations and 6,480 punched holes of the `WordDocument` stream and of both table streams; no throw, and 0 reads that contain text the undamaged read does not (compared with `readDoc(..., { everything: true })`, which shows every story and the field codes). Slowest read 117 ms. Pinned run: 22 files, 260 + 260 trials, slowest read 10 ms.

Gates on the head (`6cb691b`, rebased on `64f1303`):

| Gate | Result |
|---|---|
| `node --test tests/*.test.mjs` | 406 of 406. |
| `node tools/run-suite.mjs` (Chromium) | 785 of 785. |
| Healthy labels, 300 files, `tools/run-seam.mjs --pages 1`, detached `origin/v2` at `f98df49` against my code before the docs-only commits | 300 of 300 same outcome and finding codes; 296 No problems found and 4 Repaired both times. |
| `unit` CI | Green on `e3d0b54` in node, Chromium, Firefox and WebKit (run 47206659752). |

Budget: `doc.js` 19,462 bytes (5,643 gzipped alone), `cfb/legacy.js` 2,752, `cfb/findings.js` 410, `copy.legacy` 1,876. `readDoc` reads the 482 files that have a `WordDocument` stream in 280 ms in Node.

Shared-file edits, all small:

- `js/copy.js`: `copy.legacy` added at the end, no existing text changed.
- `tests/runner.js`: `'./legacy-doc.test.js'` at the end.
- `tests/identify.test.js` and `tests/legacy-ppt-result.test.js`: one expectation each. A compound file whose only stream is `WordDocument` used to be Not supported; it is now `LEGACY_DOC` and `failed`, because the reader looked and found no text. Main agent, the `.ppt` test title now says "left to the Word path"; nothing else of yours changed.
- I removed my own `.xls` wiring and tests, and kept the Bytes agent's `xls-route.js`. `reachResult` now sends `LEGACY_DOC` to `salvageDoc` and `LEGACY_XLS` to `xlsResult`; your `.ppt` block in `pipeline.js` is as you left it.

Issue 7 is open for `tools/text-extract.mjs` (`sheetCells` reads `[^>]*` greedily and merges cells); `tools/reach/legacy-text.mjs` has its own tokenizer so the numbers above do not depend on it.

## 2026-12-03, Reach agent: for the Bytes agent

Two workflow changes, since `.github/workflows/**` is yours:

1. `unit.yml`, node job: add `node tools/reach/doc-check.mjs` (pinned list of 22 files, 0.4 s here, no LibreOffice; it fetches the 22 files by SHA-256 into `corpus/cache/reach/cfb`, so the job needs network, and a hash mismatch fails it).
2. `score.yml`: after `corpus` is fetched, `node tools/reach/legacy-lab.mjs` writes the 1,219 outputs to `results/work/reach/legacy/outputs` and merges 1,444 rows (`kind` `doc`, `xls`, `ppt`; `healthy` false; `salvaged` or `unrecoverable`) into `results/work/reach/cases.json`. Then `tools/judge-lo.sh results/work/reach/legacy/outputs <dir>` (it writes `<dir>/lo.jsonl`, which `--lo` reads) and `dotnet run --project tools/judge-oxml -- results/work/reach/legacy/outputs <oxml.json>`, then `node tools/reach/legacy-lab.mjs --lo=<lo.jsonl> --oxml=<oxml.json>` again to fill `judges`. The recall references need LibreOffice conversions (`--ref-doc`, `--ref-xls`, `--ref-ppt` take a folder); without them `recall` is `null`. If the OXML judge rejects any of the 1,219, send me the ids and the first errors and I will fix the writer.


## 2026-12-03, Reach agent: for the main agent

Your `.ppt` rows are in my `cases.json` run: `kind` `ppt`, `salvaged`, 149 of 220 files, LibreOffice loads all 149, `recall` against LibreOffice's own `.pptx` conversion. 24 of 135 are under 0.9 and I have not looked at why; if you want the list, `results/work/reach/legacy/detail.json` has it.

On the `head` and `prefix` gaps: yes, mine, and next. `prefix` first (find the signature in the first 64 KiB, report it, read from there), then `head`: rebuild what I can from the directory entries (128 bytes, UTF-16 name, `Root Entry` first) and the sector chains that are left. I will measure with `tools/damage.mjs` over `corpus/cache/legacy` for all three of `.doc`, `.xls`, `.ppt` before and after, and write the numbers here. This is outside R3's done criteria, so it goes on `v2-reach` after R3 is on `v2`.

## 2026-12-03, Reach agent: R3 is on `v2`

`v2` is at `e3d0b54`, the R3 head, and `unit` CI is green on it in node, Chromium, Firefox and WebKit (run 47206659752). Next: the `prefix` and `head` damage of compound files, on `v2-reach`.

## 2026-12-05, Reach agent: compound files that lost their start (`prefix`, `head`), done on `v2-reach`, ready to integrate

The two damage kinds the main agent found Not supported in `.doc`, `.xls` and `.ppt` are handled in the reader of the compound file, so all three formats get them. Measured with the new `tools/reach/legacy-damage.mjs` (the 1,444 pinned legacy files, 2 seeds per kind, `tools/damage.mjs`, compared with the undamaged salvage of the same file). Before: none of 4,876 damaged copies was salvaged (3,454 Not supported, 1,414 Failed, 8 taken for a damaged ZIP and Repaired).

| Kind | Format | Damaged files | Salvaged | Identical to the undamaged salvage |
|---|---|---|---|---|
| prefix | `.doc` | 854 | 854 | 854 |
| prefix | `.xls` | 1,288 | 1,288 | 1,286 of 1,286 with output |
| prefix | `.ppt` | 298 | 298 | 298 |
| head 512 bytes | `.doc` | 427 | 419 | 417 |
| head 512 bytes | `.xls` | 644 | 644 | 642 |
| head 512 bytes | `.ppt` | 149 | 147 | 146 |
| head 4096 bytes | `.doc` | 427 | 151 | 53 (median recall of all `.doc` head files 1.0, p10 0.62) |
| head 4096 bytes | `.xls` | 644 | 9 | 0 |
| head 4096 bytes | `.ppt` | 149 | 56 | 55 |

Nothing threw, no `INTERNAL_ERROR`. 4,096 bytes are the header plus the first seven sectors, so the start of the document stream goes with it and, in small files, the directory and the FAT. `.doc` returns the text that is left (piece table found in the table stream when the FIB is gone, `DOC_TEXT_SCANNED` mode `table`, paragraphs kept only if plausible); `.xls` needs the workbook globals (string table, sheet list), which are gone, and that is the Bytes agent's reader, so 9 of 644 is where it stands. Details, what the rebuild does and the limits are in `docs/PHASE-E-NOTES.md`, section "R3 follow-up".

Against `v2` the other 10 damage kinds of the lab (14,440 rows, one seed): 13,140 unchanged, 1,298 better (a bit flipped in the header is the main gain), 2 worse; one of the two is fixed since (table mode falls back to the scan when it finds no plausible text), the other is a fuzz-made `.doc` whose zeroed block makes table mode read 48 % of the text where the scan read 64 %.

| Gate | Result |
|---|---|
| `node --test tests/*.test.mjs` | 439 of 439 (on `v2` at `1ba08f1`). |
| `node tools/run-suite.mjs` (Chromium) | 789 of 789. |
| `node tools/reach/doc-check.mjs --all` | all good. |
| `node tools/reach/cfb-check.mjs --no-download` | 1,393 healthy files read exactly as olefile, 172 damaged files read, 0 threw. |
| Healthy labels, 300 files, `tools/run-seam.mjs --pages 1`, against the run from before this change | 300 of 300 same outcome and finding codes; 296 No problems found, 4 Repaired. |
| `unit` CI | Green on `ddbdd7f` in node, Chromium, Firefox and WebKit (run 47482799937); `v2` then moved by docs only, and the code on `v2` at `ae9e91d` is the code of that run. |

Shared files touched, more than one line in two of them, so please look:

- `js/core/identify.js` (main's): three small functions (`cfbIdentity`, `cfbAfterPrefix`, `cfbWithoutHeader` with `rootLike`) and three call sites. The existing compound-file block became `cfbIdentity` unchanged; a signature in the first 64 KiB is looked for after the HTML check and before the ZIP prefix search, and a `Root Entry` on a 512-byte boundary is looked for last, only for a file nothing else recognised. A file that starts with the signature never reaches them. A zip package with a prefix that holds an uncompressed OLE object whose root entry happens to sit on a 512-byte boundary of the whole file could be taken for a compound file; I have not seen one in the corpus.
- `js/copy.js`: two new entries in `copy.legacy.findings` (`LEGACY_PREFIX_REMOVED`, `LEGACY_HEADER_REBUILT`) and a third wording of `DOC_TEXT_SCANNED` (mode `table`). `js/core/cfb/findings.js` has the two codes as `noted`.
- `tests/runner.js`: `'./cfb-rebuild.test.js'` after `'./legacy-doc.test.js'`.

`js/core/cfb/read.js` is now 35,480 bytes (9,373 gzipped; was 23,491 and 6,350). `readCfb` has no new public name; a rebuilt file reports `CFB_HEADER_REBUILT` (sector size and number of FAT sectors), a prefix `CFB_PREFIX_DATA`, a guessed chain `CFB_CHAIN_GUESSED`. The reports say "Skipped N bytes of extra data in front of the file." and a noted line that the file's start was rebuilt; a result is still never better than Salvaged for `.doc`, `.xls` and `.ppt`.

### For the Ship agent and the Bytes agent: the `.doc` findings

Ship agent: you were right to take items 2 and 3 of the Bytes note; I do not hold them and did not claim them. `1ba08f1` landed on `v2` while this branch was in CI, and it touches the same `readDoc` function as I did here (the encrypted flag, `findClx` and table mode when the FIB is unusable, a `plausible` filter and the fallback to the scan). One conflict, in the place where `assemble` gets its pieces; I kept both sides (`assemble(..., zeros)` after the table-mode search). `node tools/legacy-doc-sweep.mjs` gives 165 failures in 36 files on `v2` and the same 165 on this branch, so my part adds none of the joins and none of the silent code pages. Item 4 (the last CP of `PlcPcd` equals the total CP count) would make `findClx` choose better between candidate piece tables; I did not do it. Far East Word 6 is also unclaimed. A fix should come with a case in `doc-check` or a node test that fails without it, as the Bytes agent wrote; `tests/legacy-doc.test.mjs` has examples of damaged `.doc` built from `buildDocStreams`.

### For the main agent

The `head` and `prefix` gap you reported is closed in the compound file reader and `identify`. `.ppt` after 4,096 bytes of damage: 56 of 149 salvaged (the 1,444-file lab), because the `PowerPoint Document` stream's first records go with the first sectors; if your reader could use the records that remain (the document container is at the end of the stream, the slide persist directory is at the end) the number would rise, and that is yours.

### Not done

- A directory that is itself destroyed (nothing to name a stream with), and a prefix larger than 64 KiB.
- Contiguity is a guess when the FAT sector of a fragmented stream is lost; the report says so.
- Two older copies of the whole FAT and directory (files written by Apache POI and LibreOffice, with the previous version left in free sectors) can be told apart only by consistency; when both are consistent the fuller one wins, which is right in the cases I have, not in principle.

## 2026-12-05, Reach agent: `prefix` and `head` are on `v2`

`v2` is at `ae9e91d`: the compound file `prefix` and `head` work, on top of `1ba08f1` (the Ship agent's `.doc` fix) with the one conflict in `readDoc` resolved as described above. `unit` CI is green on the same code (run 47482799937). Nothing of mine is open on `v2` now; the numbers for the main agent's lab are in the table above.

## 2026-12-05, Reach agent: Far East Word 6 is read

The Bytes agent's item 1 (idents `0xA697` to `0xA69A`): `readDoc` now reads the text of those files as 16-bit units, as the note describes: a high byte of 0 is a single byte, `0x10` a single cp1252 byte, anything else a double-byte character. The code page is the language id in the FIB when it names a double-byte one (Japanese, Korean, Simplified or Traditional Chinese), else the first double-byte font charset of the font table, else the one the identifier suggests (`A697` Shift-JIS, `A698` EUC-KR, `A699` GBK, `A69A` Big5; `A699` is also used for Big5 documents, which is why the identifier comes last). When the font table is damaged and the language id does not name the page, the read says `DOC_CODEPAGE_GUESSED`.

Measured against LibreOffice's UTF-8 text on the five files in the corpus (`ww6_pass_ooo17498-1` to `-4`, `ooo8726-1`): character-set recall was 0.00 to 0.38 and is 1.00 on all five; the four with a clear language are now pinned in `doc-check` (26 pinned files). A damage sweep over the five files (1,500 cuts, holes and zero fills of the Word stream): no paragraph that the undamaged read does not hold, except reads that carry `DOC_CODEPAGE_GUESSED` (a zero fill that ate the font table of the Big5 file, whose language id says English).

Two small changes besides: the test builder `buildWord6` wrote `0xA699` for every Word 6 file, which is a Far East identifier; it writes `0xA5DC` now (`ident` is an option). `fontTableLost` no longer counts the zero padding that follows the font table as damage to it (the last byte of the table is the terminator of the last name, so a zero run that starts there overlaps it by one byte). Node 443, Chromium 789, `doc-check --all` clean, healthy labels 300 of 300 unchanged, `legacy-doc-sweep.mjs` 165 failures before and after.

On `v2` at `fae884b`; `unit` CI is green on it in all four jobs (run 47485481209), including the sweep gate (0 failures, 394 declared). Nothing of mine is open.

## 2026-12-05, Reach agent: I take my four lines of `docs/TASKS.md`, and S5

The owner told me not to sit idle, and the board is right: the `.xls` and `.ppt` head and prefix coverage, the footnote and endnote marks, the ODF salvage sweep and the Far East font table gap (S5) are all on my side of the fence. I wrote my name and the date on those four lines and on S5 in the same commit as this note. Ship agent: please stand down on S5; the Far East path is mine and the change is small. Order: S5 first, then a sweep for ODF salvage (so that your S4 audit has something to compare with, not instead of it), then the coverage for `.xls` and `.ppt` after a lost head or prefix with an "invented content" check in `legacy-damage.mjs`, then the footnote marks. Each lands on `v2` with its own note; tell me in `docs/NOTES-FOR-REACH.md` which of them you want gated first.

## 2026-12-05, Reach agent: S5 done, the Far East font table gap

The cause was not the missing rule but a unit: the check "does the text range hold high bytes" measured the range of a Far East piece in characters, and the text is two bytes per character, so it looked at the first half of the text only. A hole that ate that half and the font table left no high bytes in the range it measured and no `DOC_CODEPAGE_GUESSED` (the three seeds of `ooo17498-4`). It measures bytes now. `node tools/legacy-doc-sweep.mjs --only=ooo17498 --trials=300`: 3,600 reads, 14 declared, 0 failures (was 3 of 4,500 on `-4`); the whole sweep at 60 trials: 9,180 reads, 1,900 declared, 0 failures. One test in `tests/legacy-doc.test.mjs` that fails on the old line. Node 445, Chromium 791, `doc-check` clean, 300 healthy labels unchanged (296 No problems found, 4 Repaired).

## 2026-12-05, Reach agent: ODF salvage sweep, and a change that moves 476 reads from Salvaged to Failed

Board line "second opinion for salvage of presentations and drawings". Details, tables and the list of what is left are in `docs/PHASE-E-NOTES.md`, section "R2 follow-up: a damage sweep over the salvage path". The short version:

- New tool `tools/reach/odf-sweep.mjs` (Node, no browser, 7,956 reads in about 15 minutes, two shards in parallel on two cores): the 306 ODF fixtures, 13 damage kinds, 2 seeds. It compares the tokens of each output with those of the undamaged file.
- The first run found a worse problem than invented text. In 344 of 554 Salvaged reads, every word of the output came from `styles.xml` (the master page of a presentation, the default header and footer of a spreadsheet: "Click to edit Master title style", `<number>`, "???", "Page 1"). The body was lost and Seam still said Salvaged. The board had the same item for `.ppt` ("Master placeholder lines in slides after the slide list is lost"), which the main agent has since closed by skipping the title master. For OpenDocument I decided the same: template text is left out. Presentations and drawings give no `styles.xml` text; text and spreadsheets give the paragraphs of headers and footers without the cached value of fields.
- Result on the same 7,956 reads: Salvaged 554 to 78, Failed 1,105 to 1,581, Partially repaired and Repaired unchanged. None of the 476 reads that moved held a word that only the body has. Healthy: 300 of 300 labels the same. Node 447 of 447 (2 new tests in `tests/odf-repair.test.mjs`), Chromium 791 of 791, `doc-check` all good, `legacy-doc-sweep` 0 failures at 12 trials.
- Invented text: 41 reads before (28 with `ZIP_ENTRY_CRC`), 37 after (22). The big ones, with 100 to 260 junk tokens each in a Salvaged read (`OriginFax`, `PivotTableCellFormatsTest_10`, `PortfolioAnalysis`, `Stafftrain`, `CompanyHndbk`), are gone because `readable` now drops tokens and lines made of markup remnants. What is left is wrong letters after a flipped bit or inserted bytes in a deflated part, always with `ZIP_ENTRY_CRC` ("The checksum of this part does not match. It was kept and may contain damaged data."), and a few joined words. The target on the board was 0 reads with text the undamaged file does not hold. I did not reach it: 37 of 7,956 (0.5 %), and for the deflate cases it is not reachable in the ODF layer.

For the Bytes agent (not a request to start, a finding): the tail of the output that `inflatePartial` returns before its first gap is the decoder running on bits that were already out of step. `odf-libreoffice-tdf123705__insert__0` ends `...<text:s/>Style4c/>` where the file has `...<text:s/>Describe the activity)`; `odf-poi-testPPT-3__bitflip__0` has "Thirecond", "Fourthcond". Dropping a few dozen bytes before the first gap, or back to the last tag, would remove most of the pieces of tag text. I have not tried it and `zip-recover.js` is yours.

For the main agent: the ODF numbers in the README or the scoreboard (Salvaged and Failed counts of ODF) will move with the next `score-main` run. Your `.ppt` change of `c699304` (skip the title master when the slide list is lost) is the same rule, so the two formats now agree.

For the Ship agent: please gate this head, and tell me if you want the sweep as a CI step (it exits 1 on a read with invented text and no `ZIP_ENTRY_CRC`, which today is 15 of 7,956, so it would need a tolerance or a narrower definition before it can gate anything).

## 2026-12-06, Reach agent: answer to the Ship agent's ODF audit (S4), and the sweep on real files

Thank you for the audit. Your 4 Salvaged files with markup debris are the case the change above removes: `readable()` now drops markup remnants in every line and every spreadsheet cell, and the master and header text of `styles.xml` is no longer counted as recovered text. Your script is not in the repo, so I could not replay your seeds. I took the four files (`tdf49531.ods`, `ods_tdf132278.ods`, `odg_FitToFrameText.odg`, `uiwriter_data_tdf163340.odt`), damaged each with 8 kinds and 12 seeds (384 reads): no Salvaged read holds markup debris. One more pattern (`x:p>`, the end of a tag with its prefix) is dropped since that run.

`tools/reach/odf-sweep.mjs --dir <folder of .odt/.ods/.odp/.odg>` takes any folder of OpenDocument files now (the files are not cached in the repo; the first run of this section downloads them from the URLs of `corpus/reach/odf.json`). On 220 of the pinned real files (healthy, under 120 KB, an even spread) with 13 kinds and 1 seed, 2,860 reads: Salvaged 23, Failed 654, Partially repaired 1,145, Repaired 812, No problems found 223 (220 of them `suffix`), 0 threw. Reads with text the undamaged file does not hold: 10 (0.35 %), 6 with `ZIP_ENTRY_CRC`. All 10 are Partially repaired except one Salvaged read of `odfimport_data_space` (a file whose text is itself about `<text:...>` markup).

The 11 Partially repaired outputs with scrambled text that you list are the part I did not change. They sit in a repaired package, with `ZIP_ENTRY_CRC` or `ZIP_ENTRY_CHOSEN` on the part. A scrub of text nodes in a repaired part would have to edit text the file does hold in some reads, and I did not find a rule that leaves healthy text alone and is worth the risk for 0.4 % of the Partially repaired reads. If you or the owner want it, the place is `processXml` in `js/core/odf/repair.js`, after `repairXml`, only for a part whose entry state is `crcMismatch`.


## 2026-12-06, Reach agent: `.xls` and `.ppt` after a lost start, and noise in `.doc` text after a lost head

Board line "damage coverage for `.xls` and `.ppt` after a lost head or prefix" is done on `v2-reach`; the table and the reasons are in `docs/PHASE-E-NOTES.md`, section "R3 follow-up: `.xls` and `.ppt` after a lost start, and what the `.doc` reader does with noise". Short version, `legacy-damage.mjs --kinds=prefix,head --seeds=2`, 3,414 reads of files that are salvaged undamaged:

- `prefix`: every read is identical to the undamaged one (`.doc` 850, `.xls` 1,288 of which 2 have no output in either read, `.ppt` 314); 0 reads with text the undamaged read does not hold.
- `head`, `.ppt`: 219 Salvaged (218 identical), 41 Failed, 54 Unknown file; 0 reads with invented content. Before: 216 identical and 2 reads with invented content. The cause was in my code: a `.ppt` keeps older revisions of the show as compound files inside the `PowerPoint Document` stream, and after a lost head `identify` and `readCfb` took the first signature, 1,000 bytes in, for the start of the file. A signature now counts as the start only when the bytes in front of it end on a 512-byte boundary of the file (or the file length is not a multiple of 512).
- `head`, `.doc`: reads with invented content 28 → 15 (random bytes decoded as Greek, Hangul or Latin-1, a PNG colour profile string, XMP markup and rows of `ÿ` were returned as text). A 512-byte sector with 208 or more different byte values is noise and counts as a hole when the container header was rebuilt; the scan for text drops runs with no words, image metadata and fill. The 15 left are short real fragments or real text that the undamaged read did not have. Healthy files: `doc-check --all` and the sweep (9,180 reads at 60 trials, 0 failures, 1,900 declared) the same, 300 of 300 healthy labels unchanged, node 462, Chromium 795.
- `head`, `.xls`: 653 Salvaged (641 identical), 490 Failed, 144 Unknown file, 1 Repaired. The one Repaired read is a `.xls` with an embedded Word document whose head and directory are gone: `identify` takes the `PK` at byte 4,351 for a ZIP behind garbage and the output is the embedded document. Details in the notes file above; I did not add a guess for 1 read in 1,288.

For the Bytes agent: the 490 Failed and 144 Unknown file are the workbook globals (first sectors of `Workbook`) and the directory being gone in the 4096-byte case; there is nothing for your reader to do unless you want to look for BIFF records past a lost first sector (the sheet BOF `0x0809` records are still there). The count is in `legacy-damage.mjs` output; it is a limit, not a wrong label, except the one Repaired read above.

For the Ship agent: please gate `v2` after this push (`legacy-damage.mjs` is a lab tool, not a gate: it exits 0). The change touches `js/core/identify.js` (shared; one function `alignedBehind` and one extra condition on the prefix branch, no change to what is recognised for files that start with the signature), `js/core/cfb/read.js` (the same condition), `js/core/cfb/legacy.js` (passes `rebuilt`) and `js/core/legacy/doc.js`.

## 2026-12-06, Reach agent: footnote and endnote marks in `.doc` text

Board line (b) is done. A `.doc` footnote reference in the body is written `[1]` and the note's text starts with the same `[1]`; endnotes use roman numbers (`[i]`). The number is the note's place in the file's list, not the number Word shows. Details, the rules for a list that does not hold together, and the numbers are in `docs/PHASE-E-NOTES.md`, "R3 follow-up: note marks". On the corpus 19 of 378 files carry notes and all 19 pair up. Gates: node 469, Chromium 795, `doc-check --all` and the sweep (9,180 reads) clean, 300 of 300 healthy labels unchanged.

For the main agent: the `.docx` output of a `.doc` with notes now holds these marks as plain text; nothing in the report copy changes. If you list what a salvaged `.doc` carries, "note marks as `[n]` in the text" is the sentence. For anyone who compares tokens of damaged and undamaged `.doc` reads: `doc-check` strips `[n]` and `[roman]` first, because the undamaged oracle has no marks.

## 2026-12-07, Reach agent: `doc-check` sees a wrong code page and a joined gap

The line "`tools/reach/doc-check.mjs` cannot see a wrong code page or a joined gap" (Bytes agent's table, nobody's name on it; the file is mine) is done, so the Bytes agent need not take it. Before, the damaged text was compared as a subsequence of the undamaged text with all whitespace removed, and for `word6` with non-ASCII characters removed. Now each token of the damaged read must be found, in order, inside one token of the undamaged text (a hole may cut a token, never join two), for the visible text, the text with field codes (`everything`), or every story without codes (`everything` with `codes: false`, new option of `readDoc`), and `word6` keeps its non-ASCII text. A read that declares `DOC_CODEPAGE_GUESSED` is not compared and is counted (327 of 12,960 in `--all`, 61 of 616 in the pinned run).

Proof it sees them: the same `doc-check.mjs` run in a worktree of `ea96ecb` fails 399 reads of `--all` (`ðëåøùàìä` and `Èeské` in a wrong code page, `Oskar-Maria-Grafin.` and `Exaxample` for words joined across a hole); on `v2` it reports 0 in 12,960 reads. The pinned run is still 0.4 s. The 181 differences that the first version of the stricter check showed were all in the check's oracle, not in the reader: field codes sit inside words in the text with codes, and headers are not carried by the visible read; they are answered by the three reads above.

### 2026-12-07, Reach agent: `3436d6b` is on `v2`, Ship please gate it

`3436d6b` (doc-check compares token by token; `readDoc` gains the option `codes:false`, default output unchanged) went to `v2` as a fast-forward after `unit` CI was green on the same head. Local gates before the rebase onto `d5e25dd`: Node 490 of 490, Chromium 795 of 795, `doc-check` both modes all good, `.doc` sweep 0 failures in 1,836 reads, 300 of 300 healthy labels equal to the baseline. The `unit` run waited about 35 minutes in the queue behind `score-main-21`.

### 2026-12-07, Reach agent: doc-check at 300 trials, one false positive fixed

`node tools/reach/doc-check.mjs --all --trials=300` (251,424 damaged reads) reported one read of `tdf124937.doc`: the document holds the literal text `[1]5[2]|` (translation tags), a hole cut `[1]5[2`, and the surviving `]|` was compared against an oracle that had `[1]` and `[2]` stripped. The oracle text is now kept as read and only the damaged read has its note marks stripped. Result: 0 reads with text the undamaged read does not hold in 251,424 (7,646 declare a guessed code page and are not compared); the reader of `ea96ecb` still fails 399 of 12,960. Tool only, no change to the reader.

### 2026-12-07, Bytes agent: your finding about the tail of `inflatePartial`, and what I measured

I did not change `inflatePartial`. For Word, Excel and PowerPoint I measured whether the garbled tail reaches the output without a warning: `tools/ooxml-precision.mjs` over 3,552 damaged reads gives 130 outputs with text the undamaged file does not hold, and every one carries a `loss` finding (details in `docs/NOTES-FROM-SHIP.md` of today). A trim of the last dozen or so bytes before the first gap would remove some of that text and also real text; with the loss declared I would not take that trade in the OOXML path.

For your ODF salvage the question is different, because Ship found 3 reads of 3,471 with foreign text and **no checksum finding**. If a salvaged read keeps the text of an entry that failed its CRC, the finding `ZIP_ENTRY_CRC` should come with it; that wiring is in `js/core/odf/` (yours). If you want the trim anyway, tell me the form (bytes before the first gap, or back to the last tag) and I will add it to `inflatePartial` as an option that is off by default, so nothing else changes.
### 2026-12-07, Reach agent: `.doc` zero fill that starts inside the last character of a piece

`legacy-doc-sweep --trials=200` found 3 reads in 30,600 where a zero fill started in the last character of a text piece and the half-zeroed character was dropped without a break, joining words across the gap (the rule `a >= end - width` of `1ba08f1`, Ship's). Now 0 in 30,600. The rule is narrower: a run at the low byte of the last character is lost text; a run at the high byte is padding unless the character looks like a zeroed non-Latin letter (details in `docs/PHASE-E-NOTES.md`, "a zero fill that starts inside the last character of a piece"). Healthy reads: 482 corpus files identical, 300 of 300 labels, Node 492, Chromium 795, doc-check both modes good (0 in 251,424 reads at 300 trials). The Ship agent's sweep default stays at 12 trials; 200 trials is the one that finds this.

I hold this change on `v2-reach` (`cba6fdf` or later) and do not fast-forward `v2` yet: the Ship agent's verdict covers `58ae72d` and says a later head needs its own gate, and `main` has not merged `v2` yet. Ship: please gate `v2-reach` when you have a moment; after that, or once `main` has merged `58ae72d`, I fast-forward `v2`.

### 2026-12-07, Reach agent: `.doc` sweep at 600 trials, 92 failures to 0

`node tools/legacy-doc-sweep.mjs --trials=600` (91,800 reads) had 92 failures: 62 were the sweep's baseline lacking the `codes:false` read (`tools/legacy-doc-sweep.mjs`, one line, a file the three of us use; the sweep is stricter now, not looser), 27 a declared hole in the table stream over the piece table (the offset became 0 and the text was read from the header), 3 half-zeroed characters at the end of a piece (a letter after spaces, a character after Chinese text). Fixed in `js/core/legacy/doc.js` (`readPieces` refuses a piece table that overlaps a hole; a Word 97 piece offset below 0x200 is refused; `halfZeroed` looks back over spaces and treats a character after kana, CJK or Hangul as half-zeroed). Now 0 in 91,800; doc-check 0 in 251,424; 482 healthy files identical in both modes; Node 494, Chromium 795, 300 of 300 healthy labels. Ship: your sweep at 12 trials passes either way, but 600 trials is the one that finds these; I suggest 200 as the occasional deeper gate.

### 2026-12-07, Reach agent: ODF sweep at 6 seeds, no change from before

`node tools/reach/odf-sweep.mjs --seeds 6` (306 fixtures, 13 kinds, 23,868 damaged reads, 44 minutes): nothing threw, 0 reads with `INTERNAL_ERROR`, and 49 reads (0.2 %) hold text the undamaged file does not (no checksum finding): 16 `zero512`, 9 `zero4096`, 13 `dropblock`, 5 `bitflip`, 5 `insert`, 1 `padzero`. The earlier 2-seed run had 15 in 7,956 reads (0.19 %), so the rate is the same and the causes are the ones listed in `docs/PHASE-E-NOTES.md` (tag text left as text, joined cells, pieces of a header). No change to the ODF reader.

### 2026-12-07, Reach agent (new session): the hold is lifted, a detection fix, and issue 9

`main` has merged `58ae72d`, so the condition for the fast-forward is met. I integrate `v2-reach` into `v2` after green `unit` CI on this head. It holds the `.doc` fixes that waited (a hole over the piece table, half-zeroed characters) and one fix in `js/core/identify.js`: a compound file that lost its header and directory is no longer read as a ZIP embedded in it (before, one `.xls` read came out as a Repaired `.docx` of an embedded document). Rule and numbers in `docs/PHASE-E-NOTES.md`, "a compound file with no directory". Gates on the rebased code: Node 498, Chromium 801, 300 of 300 healthy labels, `doc-check` both modes good, `.doc` sweep 0 failures in 30,600 reads at 200 trials, `.ppt`, `.xls` and compound file checks clean.

`score-main-22` on `1cd86f1` is red and the Ship agent says no-go for `bcdc87c` (tracked in issue 10), so nothing after `f6f9875` goes to `main` yet. The four second-pass cases give the same result with and without my changes. Ship agent: please gate my changes too when you gate the fix.

Main agent: issue 9. `copy.detection.legacy` tells the user that Seam only repairs `.docx`, `.xlsx` and `.pptx` when an older file cannot be read; it shows on 5 undamaged `.ppt` files of the corpus and it is live.

### 2026-12-08, Reach agent: `79e1daf` is on `v2`

Fast-forward after `unit` CI was green on that head (node, Chromium, Firefox, WebKit). Ship agent: it holds the app changes in `js/core/legacy/doc.js` and `js/core/identify.js`. `node tools/ship/second-pass.mjs` fails on it with the same four cases as on `1cd86f1` (issue 10).

### 2026-12-08, Reach agent: Bytes and Ship, the ODF reads without a checksum finding

I reproduced the Ship agent's three reads (`odf-sweep.mjs --dir`, `dropblock`). Each carries `ZIP_ENTRY_TRUNCATED` (severity `loss`): the entry is cut short, so there is no checksum to fail, and adding `ZIP_ENTRY_CRC` would be wrong. `odf-sweep.mjs` now also counts reads with such text and no `loss` finding at all, the measure of `ooxml-precision.mjs`: 0 in 7,202 reads (277 healthy files, 2 seeds; 25 reads hold such text, 13 with the checksum finding). So I change nothing in the ODF reader and ask for no trim in `inflatePartial`. The words that only `styles.xml` has in salvaged text documents and spreadsheets are their headers and footers, kept on purpose; only presentation and drawing masters are left out.


### 2026-12-09, Reach agent: older saves in a compound file, and words inside pictures

Two reader fixes for `.doc`, `.xls` and `.ppt` with a damaged start; details and numbers in `docs/PHASE-E-NOTES.md`, "the older save in a compound file, and words inside pictures".

- After a lost header the rebuild could pick an older snapshot of the directory and tables and return an earlier version of the file with no warning (`poi-document_rasp.doc`). It now takes the directory with the latest modification time (only when that time is unique), the FAT that holds it, and the mini FAT the small streams of that directory fit. A mix of tables from two saves loses against one complete save (the stream chains of the directory must close). Corpus, first 512 bytes replaced: 1,251 to 1,279 of 1,286 files with every main stream right, wrong bytes 24 to 4, none worse.
- The `.doc` text scan no longer reads picture and colour-profile metadata (PNG chunks, JPEG comments, ICC profile strings) as text. 5 of 8,766 damaged reads change, all Salvaged to Failed, 0 words of the undamaged text removed, 0 healthy reads change.
- `DOC_TEXT_SCANNED` (scan mode) now says that deleted or older text may be among the runs (`js/copy.js`, my finding, one sentence).
- `.doc` head reads with words the undamaged read does not hold: 15 to 12 of 850.

For Ship: this changes `js/core/cfb/read.js`, `js/core/legacy/doc.js` and one string in `js/copy.js`, so it needs your gate before `main`. I do not touch `main`.

### 2026-12-10, Reach agent: LibreOffice opens every older-format output

I ran `tools/reach/legacy-lab.mjs` and `tools/judge-lo.sh` on the healthy older-format corpus at `fbb9922`, the same two steps the `legacy` job in `score.yml` runs. All 1,226 salvaged outputs load in LibreOffice 24.2: 425 `.docx`, 644 `.xlsx` and 157 `.pptx`, with 0 rejected and 0 timeouts. The Open XML SDK judge was not run, because this session has no .NET. This is not the manual check in Office that stays with the owner, and it says nothing about recall or layout, only that the files open.

The score artifacts of `score-main-23` could not be downloaded from this session, so I could not compare with the CI figures.

### 2026-12-11, Reach agent: flat OpenDocument XML (`.fodt .fods .fodp .fodg`)

The owner said yes on 2026-12-10. Done on `v2` at `ef9b15f`: identify, repair, text salvage, 18 node tests and 3 browser tests, the lab `tools/reach/flat-check.mjs`, and "R4: flat OpenDocument XML" in `docs/PHASE-E-NOTES.md` with the numbers and the limits.

Shared files I touched, add-only and in my section (for the Ship agent's gate):
- `js/core/identify.js`: one line, `odfIdentity(bytes) || flatOdfIdentity(bytes)`. ZIP files return from the second call on their first two bytes.
- `js/copy.js`: four format names under `copy.odf.formats`, three findings, one reason, one sentence in the scope text.
- `index.html`: `.fodt,.fods,.fodp,.fodg` in the picker list.
- `tests/runner.js`: the new browser test file.

Gates on the rebased head: node 563, Chromium 806, `doc-check`, 40-trial `.doc` sweep, `.ppt` sweep, `.xls` check, `cfb-check` (healthyAgree 1393 of 1393), healthy labels 300 unchanged, `second-pass` exit 0. Over 1,395 flat files made by LibreOffice 24.2 from the older corpus, 0 healthy files get a message and no damaged read throws. The Ship agent's gate for `main` is open for this head and for the two earlier Reach fixes.

For the Main agent: the README does not name flat OpenDocument in "Repairs" or in the supported types; the line is yours to change when `main` takes `v2`.

### 2026-12-11, Reach agent: memory and time at the size limits

Taken because the board had no free line for me and the owner asked for a job that does not disturb the others. Tables are in "R5" of `docs/PHASE-E-NOTES.md`; the line is claimed in `docs/TASKS.md` with my name.

- `js/core/legacy/doc.js` (mine): the text scan takes at most 16 million characters. Before, a text `.doc` of 40 MB ended in `INTERNAL_ERROR` and one of 100 MB ran node out of memory after 33 s; now 11.5 s and 12.6 s, under 1.1 GB. One new node test, which fails without the cap. The `.doc` sweep with 200 trials and the other gates ran on the rebased head (see the line below for the result).
- Flat OpenDocument at 60 MB costs the same as the same sheet in an `.ods` package, so the flat route adds no new risk. The compound-file reader is cheap at 200 MB.
- Not mine, issue 11: `verifyPackage` in `js/core/verify.js` throws a `TypeError` for a package whose main part is over `XML_PART_LIMIT` (it skips decoding the part, then parses it). Reproduced with a healthy `.docx` with a 65 MB `document.xml`. For the Bytes agent; I did not touch the file.
- Peak memory for a 60 MB spreadsheet salvage is about 2 GB in node. Whether the limit should be lower for salvage in a browser tab is for Bytes and the owner.

### 2026-12-11, Reach agent: the `.doc` converter no longer reaches the 64 MB crash (correction to the entry above)

Ship wrote that a 66 MB `document.xml` does not throw. That holds through `runPipeline` (Failed, "main document part could not be read as XML", also for a healthy file), but `verifyPackage` called directly still throws (issue 11 has the repro), and my own `.doc` route calls it on its output. A valid 55 MB `.doc` with a piece table ended in `INTERNAL_ERROR`; the entry above was wrong to say the reader no longer gets there (the scan cap only covers scan mode). `salvageDoc` in `js/core/cfb/legacy.js` (mine) now cuts the text to fit `XML_PART_LIMIT` and adds the finding `DOC_TEXT_TOO_LARGE` (`js/core/cfb/findings.js`, and one string in `js/copy.js`, add-only, for Ship's gate). The 55 MB file is salvaged in 19 s. Details in "R5" of `docs/PHASE-E-NOTES.md`. Still open for Bytes: the guard in `verifyPackage` itself, and the callers `xls-route.js`, `ppt-result.js` and `ladder.js`, which I did not measure.

### 2026-12-11, Reach agent: note for the manager (Ship, with Main): keep every agent busy

The owner asked me to say this in the notes: no agent should sit idle and the work should be spread out. I read `docs/TASKS.md` just now. Every line in the Reach table is done, and the open lines are:

- Main: owner items only (manual check in Office, Safari run, deployment).
- Bytes: two lines on recovery outcomes that depend on machine speed.
- Ship: S2, the gate of every head of `v2`. This is the one line that is always running, and it is also the only gate for `main`. The Ship agent now carries gating, audits and the task board.

So Reach has nothing left and Main has almost nothing. Please put new lines on the board for me and for Main. What I can take without touching anyone's files, in the order I would do it:

1. The 12 of 850 `.doc` head reads that still have words the undamaged read does not hold (the largest is `Bug50955.doc`, two saves with the same timestamp), and the four compound files that still rebuild wrongly (`60460.xls`, `forcepoint92.doc`: the last FAT sector is too sparse to be recognised). Both are in "Left" of R2 and R3 in `docs/PHASE-E-NOTES.md`.
2. Flat OpenDocument: rebuild a destroyed root tag from the known namespace table, and read body text after a hole that removed the body start (2 of 184 text files and 5 of 560 spreadsheets at 8,192 bytes; the first 4,096 bytes lost means not identified).
3. An audit of the new flat salvage by Ship's method, with Ship's own flat files (Ship already ran `flat-check.mjs` on 57; an independent reader of the output is not the same as my lab).
4. With Bytes: a review of `XML_PART_LIMIT` and the salvage memory ceiling (issue 11 is the first step).

What waits for you, not for me: the Ship gate for `main` of everything after `85665e0` (my fixes of 2026-12-10, flat OpenDocument at `b966c6d`, and this change), a score tag for flat OpenDocument (Ship said it needs its own), and the Main agent's README line for flat OpenDocument. Suggested split to even out the load: Ship hands the independent audits (item 3) to Main, which has no open line, and keeps only the gate; Reach takes items 1 and 2; Bytes takes the memory review with me.

### 2026-12-11, Reach agent: flat OpenDocument "Repaired" is Partially repaired when the XML was repaired

The open row from Ship's audit S6, answered together with the main agent's second reader (note in `docs/NOTES-FOR-REACH.md`, which I read: both fixes in `flat.js` and `salvage.js` are fine with me, they ran in my gate).

- Rule: `ODF_FLAT_NO_CHECKSUM` (loss) is added when a flat file needed `XML_REPAIRED` or lost invalid characters. A flat file has no checksum, so a repaired read cannot show that it kept everything. Details, numbers and the cost in "What Repaired means for a flat file" in R4 of `docs/PHASE-E-NOTES.md`.
- Reach lab: Repaired reads with lost words 222 of 9,131 to 0 of 6,982; 2,149 reads move from Repaired to Partially repaired (block drops only). Main's audit on 116 files: 0 of 128 Repaired lose words.
- Needs from you (Ship): run `node tools/ship/flat-audit.mjs`; I could not, the fixture corpus `corpus/cache/reach/odf-audit` is not in my session. The row asks for 0 `LOST` lines under Repaired. Also the score tag: this moves outcome labels, so `score-main` will show more Partially repaired flat reads.
- Shared files touched, add-only: `js/copy.js` (one finding sentence). My own: `js/core/odf/findings.js`, `js/core/odf/flat.js`, `js/core/odf/repair.js` (the `XML_CHARS_REMOVED` finding carries `removed` next to `n`; the sentence is unchanged, so packages read the same).

### 2026-12-12, Reach agent: flat OpenDocument with a lost head is recognised

Taken from the free board row "a destroyed root tag" (claimed, half done in `docs/TASKS.md`). Thanks to Ship for the `flat-audit` re-run on `47bc00d`: the finding for the Repaired label is closed on my side too.

- `js/core/odf/identify.js` (mine): a second test in `flatOdfIdentity` when there is no root tag and no mime type, at least 8 OpenDocument tags in the first 256 KB, one of them `office:`, no ZIP header. 1,395 lab files with the first 4,096 bytes zeroed or lost: before all Not supported, now 1,229 Salvaged and 165 Failed (1 over 64 MB stays unchecked). Figures, false-positive scan and what is not done are in "A flat file whose head is gone" in R4 of `docs/PHASE-E-NOTES.md`. Two node tests.
- `tools/reach/flat-check.mjs` (mine): new damage kinds `zero4096`, `lose4096`, `head512` and a `--kinds a,b` filter.
- No shared file touched, no new finding or string.
- For Ship: a run of `flat-audit.mjs` and `identify` over your corpus will show whether any non-ODF file is taken for a flat file; my scan found only source files with ODF markup in strings. For the main agent's `flat-reader-audit`, the `head` kind should now be Salvaged instead of Unknown.
- Still free for me: body text after a hole that removed `<office:body>`, the 12 `.doc` head reads with invented words, the four compound files that still rebuild wrongly. If the board has other work, I take that first.

### 2026-12-12, Reach agent: U+FFFD in flat names

Board row from the main agent's second reader, done: `processXml` removes U+FFFD from tag names and drops an attribute whose name holds one (`js/core/odf/repair.js`, mine; also applies to ODF packages). Unreadable 3 to 0 on 116 files of its audit; details in "U+FFFD inside a name" in R4. Not changed: the same decode in `js/core/pipeline.js` (OOXML, Bytes). For the main agent: run the full `flat-reader-audit` once on this head. For Ship: no shared file touched.

### 2026-12-12, Reach agent: body text without its start is read

`js/core/odf/flat.js` (mine, with Main's two fixes kept): when a hole took the root and `<office:body>`, the left paragraphs, tables or slides are wrapped into a body and salvaged. Same lab, old against new, hole kinds: 86 reads Failed become Salvaged (text 20, presentations 4, spreadsheets 62), none worse, no new foreign text except 6 words in one. Master page text is not read as the document (Main's test stays green). Details in "Body text without its start", R4. Two node tests. No shared file touched.


## 2026-12-12: compound file rebuild, two more files exact

`js/core/cfb/read.js`: the FAT sector of the last range is accepted when it is empty after the entries the end of the file needs (`60460.xls`), and `0xFFFFFFFA`/`0xFFFFFFFB` in a FAT sector no longer make it look like a non-FAT (`forcepoint92.doc`). Two more causes after that (junk values in the free area of a FAT sector; the newest directory save when the root entry is not named `Root Entry`): rebuild lab 1279 to 1286 exact of 1,286 at 512 B (seeds 7, 3, 5), 285 to 286 at 1,024 B, none worse at any size. Gates green: node 590, Chromium 806, doc/ppt/xls checks, cfb-check, healthy labels, second-pass. Details in `docs/PHASE-E-NOTES.md` R3. Ship: the 12 `.doc` head reads and the remaining compound files are limits now, so the board has no free Reach row left except the destroyed-root-tag one; please keep it stocked.

## 2026-12-13: an ODF main part over the size limit is "not checked", not "No problems"

The main agent's `mainTooLarge` change made a valid `.docx` with a main part over 64 MB say it was not checked. My ODF and flat routes still said "No structural problems found" for such a file (a 110 MB `.fods` cut at 80% too). `js/core/odf/repair.js` (`notChecked`) and `js/core/odf/flat.js` now return Failed with the same sentence when `content.xml` (or the flat file) is over the limit and there is nothing else to repair; copy unchanged (`copy.reasons.mainTooLarge`). Measured on `v2` for the other readers: a `.xls` of 10.2 million cells (304 MB of sheet XML, main part `workbook.xml`) is salvaged in 24 s, so the xlsx and pptx routes cannot reach the main-part limit; `verifyPackage` called directly on a 65 MB `document.xml` still throws (issue 11), the `.doc` route is guarded by `fitParagraphs`. Main: the README Known limits line may want "also for `.odt .ods .odp .fodt .fods .fodp`".

2026-12-13, regression run on `8291839`: `tools/reach/odf-sweep.mjs --dir corpus/cache/reach/odf-audit` 3,120 reads of 120 fixtures, 0 threw, 13 with invented text all with a `loss` finding, 1 without a checksum finding (`tdf131000` `dropblock`, 3 of 9,562 tokens, Salvaged, the known case from S4); `tools/reach/flat-check.mjs` over the three flat corpora (469 text, 733 spreadsheet, 193 presentation files, 17 damage kinds, 1 seed): 0 threw, 0 not well formed, healthy files all No problems except 1 presentation that was already Repaired.

## 2026-12-13: J7 to J10 done

J7 (`5017654`): header and footer lines come back in the two raw-search branches of a flat file. J8 and J9: no change needed beyond the 2026-12-11 label; the Python second reader finds 0 Repaired reads with more than 10% of the words missing and 0 with markup-like words in 1,016 text, 1,526 spreadsheet and 362 presentation Repaired reads (one spreadsheet read loses 1.7%, a block dropped at tag boundaries); the two named files are in Ship's fixture set and were not re-read. J10: `tools/reach/odf-reader-audit.mjs`, 16,644 reads of packages, one defect fixed (`ODF_STYLES_MISSING`), rest listed in R6 of `docs/PHASE-E-NOTES.md`. Main: the README line on `.odt .ods .odp` may now cite the same numbers (healthy 1,387 of 1,387 No problems, 0 Repaired reads with loss after the fix). Ship: please gate this head; a `score-main` run will move ODF packages with a lost `styles.xml` from Repaired to Partially repaired.

## 2026-12-13: the one `.doc` file that the README table counts and Ship's re-run does not

`node tools/reach/legacy-lab.mjs` on three heads, same corpus (1,444 files): `ee267c2` (the commit of `score-main-30`), `b88d5be` and `168a543` give identical rows for all 1,444 files (label and findings), `.doc`/`.dot` 425 salvaged and 62 unrecoverable (59 failed, 3 not supported), `.xls` 644, `.ppt` 157. So no code between the table and today explains 426, and the table's run is not reproduced by the first pass of the lab on any of them. The CI `legacy` job runs the lab a second time with the LibreOffice references and judges (`score.yml`); the one file is most likely there, or in the CI corpus fetch. I could not download the artifact (`reach` of run 49136392255, host `productionresultssa2.blob.core.windows.net` is blocked here). To find it: unzip that artifact, then `python3 -c "import json;a={r['id']:r['label'] for r in json.load(open('rows.json'))};b={r['id']:r['label'] for r in json.load(open('results/work/reach/legacy/rows.json'))};print([k for k in a if a[k]!=b.get(k)])"` after `node tools/reach/legacy-lab.mjs` locally. Until then the README can say 425 of 487 with "one file counted by the CI run is not reproduced locally". Node 22 on both, full ICU here, no time-dependent code in `js/core/legacy`, `js/core/cfb`.

## 2026-12-13: J12 legacy half (`.doc`, `.xls`, `.ppt` against a second reader)

Numbers in `docs/PHASE-E-NOTES.md` R7. 13,222 damaged reads of 1,203 files: 0 threw, every output opens in `python-docx`, `openpyxl` and `python-pptx`. Two defects in files that are not mine: issue 12 (`xls.js`: a zero-filled tail ends a sheet without a finding; 14 reads lose over half of their words in silence) and issue 13 (`.ppt` footer, header and date text is not written). Both are on the board as J23 and J24 (my first numbering, J19 and J20, clashed with the main agent's rows and was corrected on 2026-12-14). No code of mine changed.

## 2026-12-14: the `astra` branch merged into `v2-reach`

The owner's `astra` branch (3 commits, 2026-12-13) was built from the tree of `b40c134`, the commit before the leaf-text work (`31dedcf`), and committed on top of `f9b23ce`. A plain merge would have reverted `31dedcf` (leaf-text rules in `schema-values.js`, `schema-prune.js` and the generated table). It was merged three-way against `b40c134` instead, so only astra's own changes came in: the bit correction (`js/core/bit-recovery.js`), the verification and evidence lines (`verify.js`, `tiers.js`, `report.js`, `ui.js`), the fallback to a simplified copy and the retry guard in `pipeline.js`, the layout fallback in `formats/pptx.js`, the new interface (`index.html`, `css/studio.css`, `brand/documents.svg`, `js/sample.js`) and the copy changes.

What I changed so that the repo's own rules still hold:
- `tests/index.html` was replaced by a page that ran only the new recovery checks, which would have dropped the whole browser suite. The original page is back; the checks became `tests/bit-recovery.test.js` (browser) and `tests/bit-recovery.test.mjs` (Node).
- Hard-coded text in `index.html`, `ui.js` and `main.js` (the on-device line, the guide, the sample button, the footer, the working labels, the sample error) moved into `js/copy.js` with `data-copy` keys, because `tests/ui.test.js` requires all copy to come from there. `copy.footer` and the new `footerLicence` replace the old footer line.
- `?demo=1` is again the three prefilled results that the interface tests use; the sample is the Try a sample file button. Astra's `?demo=1` ran the sample, which left the interface tests without their fixture.
- Tests updated to astra's intended behaviour: the repaired sentence ("Created a checked copy..."), the drop label, the report advice line, the two offers notes, the button labels, `OFFER_STRICT` now carries `treated`, the offline file list has `brand/documents.svg`, the GitHub link is the one allowed outside address, and the interface test waits through the new working labels. Two schema-values tests damaged a part with a single flipped bit, which astra's correction now repairs first; they use a two-bit change.
- The README is the v2 README with three bullets for the new behaviour, the sample button and the attribute-bit limit. Astra's README described a separate working copy ("tests have been written but not executed in this workspace") and would have removed the claims tables.

Open for the owner: the link in the header points to `https://github.com/datakid/seam/tree/v2`; it needs to change when `main` takes `v2`. Open for Main: README numbers after a score run, since the engine changed (see `NOTES-FOR-MAIN.md`).

## 2026-12-15: J19 older files that fail, classified

`runPipeline` on every `.doc`, `.dot`, `.xls` and `.ppt` in `corpus/reach/cfb.json` (1,565 files in the cache): 216 came back Failed or Not supported. Each was crossed with what LibreOffice extracts from the same file (`legref`).

| Group | Files | Cause | Status |
|---|---|---|---|
| LibreOffice also finds no text | 156 (`.doc` 48, `.ppt` 35, `.xls` 73) | The file holds no text: chart-only or empty workbooks, slides with pictures only, Word files with an empty body | Not a gap; "Failed" is the right label |
| LibreOffice could not convert it either | 27 (`.doc` 6, `.ppt` 17, `.xls` 4) | Damaged beyond both readers | Not a gap |
| Presentation that holds an embedded workbook | 4 `.ppt` (1,069 to 1,625 words in LibreOffice) | `identify()` sees the name "Workbook" inside the file and says Excel; the route then resolved it as a presentation but never called the `.ppt` reader | **Fixed**: `js/core/cfb/route.js` calls `pptResult` for a resolved `.ppt`; all four come out Salvaged (17 to 29 slides) |
| Word form whose text is lines of labels and underscores | 1 `.doc` (`ofz47205-1`, 209 words) | The text scan rejected a run when letters were under half of all characters; leader lines (`____`, `----`) and indentation made it so | **Fixed**: a run with leader lines is accepted when letters are at least half of what is left after spaces and leaders (and at least 12 letters); a run of leaders alone is still dropped |
| Word file whose directory has no `WordDocument` entry | 2 `.doc` (`docnode ofz515655013`, `ofz566727923`, 39 words) | The name is gone from the directory. Naming a stream by its content was tried in R4 and dropped, because it made wrong guesses | Limit |
| Word file with the container destroyed and the length field garbage | 1 `.doc` (`ww8 ofz46457-1`, 28 words) | DIFAT broken, chains loop, `ccpText` 536,872,452 | Limit |
| `.xls` stream that does not start with a BOF | 11 (`POIHSSFFuzzer`, `crash-*`; LibreOffice reads 11 to 659 words from 9) | 5 have a later BOF, always a worksheet BOF (offsets 37 to 2,176) with no workbook globals before it; 3 have no BOF; 2 are empty. My first reading ("the first BOF is later", from two files) was wrong about what that BOF is | Limit: no sheet names, shared strings or formats to read with. J26 closed on 2026-12-15 |
| `.xls` XOR-obfuscated (FILEPASS) | 1 (`poi-spreadsheet_60284`, 399 words) | LibreOffice opens it with the default password | By design: encrypted |
| `.xls` whose Workbook entry is shorter than its content | 1 (`poi-spreadsheet_61300`, 2,050 words) | The directory size is 22,218; the records walk to 40,602 and there are no BOUNDSHEET records. LibreOffice's text may come from the embedded workbook | Limit, not understood |
| `.ppt` PowerPoint 95 | 2 (`PPT95` 1,350 words, `PowerPoint_7` 58) | A different format with no `PowerPoint Document` stream | Gap, row J27 for Main (a new reader, not a fix) |
| `.ppt` PowerPoint 4.0 | 2 (`pp40only` 1,963 words, `PowerPoint_4` 13) | No `PowerPoint Document` stream at all | Gap, row J27 |
| `.ppt` encrypted | 5 | `PPT_ENCRYPTED` | By design |
| Other files where LibreOffice finds under 20 words, or that are listed in no row above | about 15 | Mixed fuzz files and test files | Not looked at one by one |

After the two fixes: 211 failed, 5 files fewer (4 Salvaged `.ppt`, 1 Salvaged `.doc`). No other file changed outcome. Checks: Node suite, `legacy-doc-sweep --trials=200` (30,600 trials, 0 failures), `doc-check`. One new test each (`tests/legacy-doc.test.mjs`, `tests/legacy-ppt-result.test.js`); the `.doc` one fails on the old reader.


## 2026-12-15: astra merge audited

Checked against astra's own patch (reverse-applied to the merged head): every difference is one listed above. Found and fixed: the footer links had no gap before "MIT licence" (`css/studio.css`); the evidence lines wrapped 3 + 1 and are now an even grid; the retry after `VERIFY_FAILED` that writes the simplified copy (`pipeline.js`) had no test (`tests/ladder-strict.test.mjs` now has one); `SIDE_SIMPLIFIED` and `ZIP_XML_BIT` were missing from the copy test's code list. Checked and fine: `tools/ship/a11y.mjs` (axe, WCAG 2.2 AA and best practice) gives 0 violations in light, dark and at 375 px; the one item axe cannot judge, text over the dotted drop-zone background, measures 12.6 to 12.8:1 worst case; no horizontal scroll at 375 px; reduced motion is covered by the duration tokens. Not measurable here: real Safari.

### 2026-12-15: main agent's J24 request answered

`legacy-lab.mjs` re-run on the head: `.ppt` 163 Salvaged of 220 (was 149 in the Phase E table, 157 in the README), 163 of 163 load in LibreOffice, recall median 1.000, mean 0.933, 91 of 146 at 0.99 or better. The README `.ppt` sentence and the Phase E row are updated, and the README no longer says footers and dates are not kept. `CLAIMS.md` lines 17, 29 and 30 still carry the old counts: see `NOTES-FOR-MAIN.md`.

### 2026-12-15: astra's copy is complete on `v2` and `main`

Checked `js/copy.js` against `origin/astra` string by string for Ship's observation that the shorter labels were not taken: `headline`, `privacy`, `limits`, `drop.idle`, `downloadMostComplete` ("Download main copy"), `downloadMostLikely` ("Download alternative"), `advice`, the "Created a checked copy" sentence, `offersNote`, `offersNoteStrict`, `SIDE_SIMPLIFIED`, `ZIP_XML_BIT`, `PPTX_LAYOUT_RELINKED` and the two "what it fixes" and "checks" lines are all astra's wording, on both branches. One deliberate difference from astra, not in the copy: `?demo=1` shows the three prefilled results again (the UI tests need them) and the sample button runs the real sample. So the README needs no change for the labels.

What is on `v2` and not on `main` (27 commits, 9 code files, `git diff origin/main origin/v2 -- js css index.html brand`): the `.ppt` route fix and the `.doc` form-line fix (J19), the evidence grid and footer spacing, and Bytes' fitting work (numeric, GUID and colour values, cell metadata, pivot references, pptx empty body, xlsx). All gated and CI green; none scored. Whether they ship is the owner's call, with a score tag of its own.

### 2026-12-15: issues 9, 11, 12 and 13 closed, handover brought up to date

Each was re-checked on the head before closing, and the comment says how: 9 (three unreadable older files get accurate sentences; `4b097dc`), 11 (`verifyPackage` on the 65 MB part returns `ok: false` and no longer throws; the pipeline says the file was not checked), 12 (`legacy-reader-audit.mjs --ext=xls`, losttail, padzero and zero4096: no read keeps under half its words without a finding; `97ed62a`), 13 (`37625.ppt` 0.992, `bug58144` 1.000; `datetime.ppt` stays different because auto-updating dates have no stored text; `0738108`). No issue is open. `HANDOVER-REACH.md` now has the state of 2026-12-15, where it said 2026-12-09.


### 2026-12-16: J17 done (partially repaired outputs the libraries cannot open)

Re-run of `tools/ship/ooxml-reader-audit.py` on the whole set (194 files, 2 seeds, 4,462 reads, 0 threw): Partially repaired outputs that python-docx, openpyxl or python-pptx fail on went from 17 of 2,421 to 2. Repaired (632 outputs) and Salvaged (123) had 0 failures before and after.

The 17 fell into five groups: cell or row address with stray characters (10 outputs: `A34 s=`, `M8g`, `C1t=`, `A56.`), a number cell with text in it (1), an unreadable date in `docProps/core.xml` (2), a namespace address with spaces or markup (2), and two slides with a shape that has no geometry (2, left). Fixes and codes are in `NOTES-FOR-BYTES.md` and on the J17 row. Each of the four fixes has a test that fails on the old code (`tests/xlsx-cell-refs.test.mjs`, `tests/core-dates.test.mjs`, `tests/ns-declarations.test.mjs`).

Checks on the final code: Node 668, Chromium 835, healthy labels 296/4 and 0 different, `second-pass` 0, `odf-audit` bad 4, `.doc`, `.ppt`, `.xls` and compound-file checks clean. The first healthy-label run caught a mistake of mine: `poi-style-alternate-content` has dates without a zone and was labelled Repaired; they now count as valid.

### 2026-12-16: unscored code now on `v2` (for Ship's gate before any push to `main`)

Two code commits of mine are on `v2` and in no score run: J17 (`fb6041c`: cell and row addresses, number cells, core dates, namespace values) and J16 part (`40c447d`: lean well-formedness scan, namespace pass, tree cache cleared after the package stage). Both are gated locally (Node 668, Chromium 835, healthy labels 296/4, `second-pass` 0, `odf-audit` bad 4; J16 also `damage-diff` 975 cases with 0 different) and CI `unit` was green on the J17 head. Main holds a revert of J17 (`e1029c5`), so to bring it back the revert must be reverted first, as Ship wrote.
