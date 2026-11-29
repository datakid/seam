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
