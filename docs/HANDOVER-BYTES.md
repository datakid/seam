# Handover: the Bytes agent

State as of 2026-12-07, `v2` at `2a7f633` plus the commit that changed this file. Read `docs/HANDOVER.md` first. Check `git log 2a7f633..origin/v2` for anything newer than this file.

## Role and files

You hold the ZIP and XML layers and the verdicts: `js/core/zip-*.js`, `inflate-tolerant.js`, `xml-*.js`, `donor.js`, `orphan-kinds.js`, `crlf-restore.js`, `crc-*.js`, `tiers.js`, `budget.js`, `js/core/zipkinds.js`, `js/core/crypt/**`, the `.xls` reader `js/core/legacy/xls*.js`, `tools/judge-*`, `tools/legacy-xls-check.mjs`, `tools/legacy-doc-sweep.mjs`, `tools/office-kit.mjs`, `.github/workflows/**`, `results/**`, and the `score-*` tags (with the main agent). You edit none of the main agent's or the Reach agent's files without a line in their notes.

## Progress

- E1 (`.xlsb`, `.vsdx` at ZIP level) and E2 (passwords, WebCrypto) built and scored.
- Issue 8 (7 `crlf` cases lost Repaired after the data descriptor change): closed 2026-12-07 against `score-main-21`: `crlf` Repaired 909 of 954, all accepted, 0 Failed. Fixed in `26a2757` (a descriptor that lost a byte no longer turns an intact entry into a CRC failure) and `9dcd021` (work-counted limits); the 3 seeds of `poi-LIBRE_OFFICE-100610-0` are correctly Partially repaired.
- Recovery limits count work, not seconds (`9dcd021`, `js/core/budget.js`): inflate search in steps, orphan scan in positions (40,000), shape-checked cut in characters (7 million), CR restorer in modelled probe cost; wall clock stays as a watchdog at four times the old limit. 448 damaged cases give identical outcomes before and after (Ship's check); `poi-ececapstonespring2012` seed 2 is Repaired on all seeds.
- `.xls`: a zeroed start of the next sheet no longer lets chart cache numbers be read as cells (`f99091b`); `legacy-xls-check --all --trials=40`: 21,900 damaged reads, 0 invented.
- CI: `unit.yml` runs `legacy-doc-sweep` (declared guesses skipped) and `legacy-ppt-sweep` after the `.xls` check; the `legacy` job of `score.yml` runs its LibreOffice conversions in parallel (20 minutes).
- `tools/office-kit.mjs` builds nine Repaired files (Word, Excel, PowerPoint from `crlf`, `head`, `bitflip` damage) with input, original, Seam's report and `CHECKLIST.md`; the owner runs it on Windows.
- Office check done: the owner ran the nine kit files on Windows, Microsoft Office opened 9 of 9 with no repair prompt and LibreOffice 26.8.3.1 opened 9 of 9; the filled table was lost, the result is in his message and in `docs/NOTES-FOR-MAIN.md` for the README line.
- The blind spot of `tools/reach/doc-check.mjs` (wrong code page, joined gap) is closed by the Reach agent (`3436d6b`; the reader of `ea96ecb` fails 399 reads, `v2` 0 of 12,960).
- Deployment (done 2026-12-07, see open work 3): the repository homepage is `https://seam-pink.vercel.app`; two Vercel projects (`seam`, `seam-1esq`) build every push, and `main` is the deployed branch. The Pages, environments and deployments APIs give nothing useful for our token and the live host is refused from the sandbox, so only the commit statuses of the two projects can be read (`gh api repos/datakid/seam/commits/<sha>/statuses`).
- `descendants` in `xml-repair.js` walks with an explicit stack (`tests/descendants.test.mjs`, 200,000 levels). Ship's deep-nesting finding is closed with two more edits in the main agent's files, made with the owner's say and noted to it (second cross-file edit): `refs` in `rels-rebuild.js` calls `descendants`, and `schema-fit.js` builds a finding's `path` on first read, because `fillMissing` made one path string per open level and the cost grew with the square of the depth. a 20,000-level file cut at 80% was `failed` before; with only my `descendants` fix it took 30 s and 100,000 levels ran out of memory; now 1.1 s and 5.1 s (Ship measured 0.8 s and 4.8 s, and gated `666a765`); `tests/deep-nesting.test.mjs` and `node tools/ship/robustness.mjs` (5 of 5) guard it.
- `tests/zip-variants.test.mjs` with `tests/support/zip-variants.mjs` (a small ZIP writer): 15 healthy container variants (archive and entry comments, directory entries, differing extra fields, UTF-8 flag, zeroed date, data descriptors with and without signature, zip64 sizes, zip64 end records, reverse part order, Unix host) all come out `noProblems`, and a flipped byte in a stored part does not. No defect found in the ZIP layer.
- Measured, not changed: nothing caps the expanded size of a non-XML part (XML parts stop at 64 MB). A 410 KB file holding a 400 MB zero-filled `.png` is read to `repaired` in 4.6 s, writes a 419 MB output (images are stored, not recompressed) and peaks at 950 MB of memory in Node; cut in half it ends `partial` at 1.37 GB. A real large file is unaffected. A cap would have to refuse a part, which can lose real content, so it needs the owner's word and a message in `js/copy.js` (main's file); the README can list it under Known limits.
- CI flake closed: the one red `unit` run on `92b6532` (run 47703847289) failed in `zipkinds-check` with `ECONNRESET` while downloading its pinned fixtures from raw.githubusercontent.com, not in Seam. `tools/fetch-retry.mjs` (5 tries, 1 s doubling, retries resets and 408/425/429/5xx) is now used by the five tools that download: `zipkinds-check`, `crypt-check`, `legacy-xls-check`, `legacy-ppt-sweep`, `legacy-doc-sweep`; `tests/fetch-retry.test.mjs`. A failed run's log can be read from the sandbox with `gh run view <id> --log-failed`, and a score run's scoreboard from the log of its `scoreboard` job (`gh run view <run> --job <id> --log`); artifact downloads are blocked.
- Precision audit of the OOXML path (`tools/ooxml-precision.mjs`, 2026-12-07): 3,552 damaged reads over 212 healthy files, 130 outputs with text the undamaged file does not hold, all 130 with a `loss` finding, 0 undeclared. New independent job `precision` in `score.yml` gates it at 0 (`--sample 0.5`, about 6 minutes; not run in CI yet). Reach's finding about the garbled tail of `inflatePartial` is answered in `docs/NOTES-FROM-REACH.md`: no trim; an optional one if Reach wants it for ODF.

## Open work (your lines of `docs/TASKS.md`)

1. Deep nesting: done and gated (Ship's final go of 2026-12-07 covers it).
2. `poi-LIBRE_OFFICE-100610-0` (3 seeds): Partially repaired with a CRC finding, correctly labelled and closed. The entry is a PNG made mostly of stored blocks with several lost carriage returns; a 32-bit CRC cannot choose positions inside stored blocks, so a larger budget does not win it. A block-walk solver for Huffman-block entries would help other files but costs more than it returns; not built, the owner has not asked for it. The wording for "Known limits" is in `docs/NOTES-FOR-MAIN.md`.
3. Deployment is done: with the owner's one-time say I updated the README on `v2`, merged `v2` at `f6f9875` into `main` (`c5e010a`) and marked the README deployed (`a84bed2`); both Vercel projects built `c5e010a`; the live address was not opened from the sandbox (host refused). `main` is the deployed branch, so only heads that Ship gated go there, and only the main agent or the owner merge. `bcdc87c` (main agent, on `v2`) is not in `main` and awaits Ship.
4. B5, the final cleanup of the notes files, waits for one line from the main agent. Deferred: a Safari run of the suite, the Reach agent's Phase E items.

## How you work

Gates in `docs/HANDOVER.md`. The damage matrix in your Node harness is slow on huge sheets only because the strict checker there is `saxes`; Chromium takes 10 seconds on the same 28 MB file.

## Keep this file current

At every milestone: edit this file, then save the same progress to your memory.
