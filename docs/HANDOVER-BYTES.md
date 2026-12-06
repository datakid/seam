# Handover: the Bytes agent

State as of 2026-12-06, `v2` at `d4a35cc` plus the commit that changed this file. Read `docs/HANDOVER.md` first. Check `git log d4a35cc..origin/v2` for anything newer than this file.

## Role and files

You hold the ZIP and XML layers and the verdicts: `js/core/zip-*.js`, `inflate-tolerant.js`, `xml-*.js`, `donor.js`, `orphan-kinds.js`, `crlf-restore.js`, `crc-*.js`, `tiers.js`, `budget.js`, `js/core/zipkinds.js`, `js/core/crypt/**`, the `.xls` reader `js/core/legacy/xls*.js`, `tools/judge-*`, `tools/legacy-xls-check.mjs`, `tools/legacy-doc-sweep.mjs`, `tools/office-kit.mjs`, `.github/workflows/**`, `results/**`, and the `score-*` tags (with the main agent). You edit none of the main agent's or the Reach agent's files without a line in their notes.

## Progress

- E1 (`.xlsb`, `.vsdx` at ZIP level) and E2 (passwords, WebCrypto) built and scored.
- Issue 8 (7 `crlf` cases lost Repaired after the data descriptor change): fixed in `26a2757` (a descriptor that lost a byte no longer turns an intact entry into a CRC failure); what remains is in `docs/NOTES-FOR-MAIN.md` of 2026-12-04.
- Recovery limits count work, not seconds (`9dcd021`, `js/core/budget.js`): inflate search in steps, orphan scan in positions (40,000), shape-checked cut in characters (7 million), CR restorer in modelled probe cost; wall clock stays as a watchdog at four times the old limit. 448 damaged cases give identical outcomes before and after (Ship's check); `poi-ececapstonespring2012` seed 2 is Repaired on all seeds.
- `.xls`: a zeroed start of the next sheet no longer lets chart cache numbers be read as cells (`f99091b`); `legacy-xls-check --all --trials=40`: 21,900 damaged reads, 0 invented.
- CI: `unit.yml` runs `legacy-doc-sweep` (declared guesses skipped) and `legacy-ppt-sweep` after the `.xls` check; the `legacy` job of `score.yml` runs its LibreOffice conversions in parallel (20 minutes).
- `tools/office-kit.mjs` builds nine Repaired files (Word, Excel, PowerPoint from `crlf`, `head`, `bitflip` damage) with input, original, Seam's report and `CHECKLIST.md`; the owner runs it on Windows.
- Office check done: the owner ran the nine kit files on Windows, Microsoft Office opened 9 of 9 with no repair prompt and LibreOffice 26.8.3.1 opened 9 of 9; the filled table was lost, the result is in his message and in `docs/NOTES-FOR-MAIN.md` for the README line.
- The blind spot of `tools/reach/doc-check.mjs` (wrong code page, joined gap) is demonstrated and closed.
- Deployment: the repository homepage is `https://seam-pink.vercel.app`; two Vercel projects (`seam`, `seam-1esq`) build every `v2` push. The Pages and environments APIs answer 403 for our token. The one missing step is the owner's: set the Production Branch of the project behind that address to `v2` in Vercel and redeploy, or tell the main agent to merge to `main`. The README keeps "nothing is deployed" until he confirms.
- `descendants` in `xml-repair.js` walks with an explicit stack (`tests/descendants.test.mjs`, 200,000 levels). Two more fixes for Ship's deep-nesting finding sit in the main agent's files and are given as a tested diff in `docs/NOTES-FOR-MAIN.md` of 2026-12-06 (`refs` in `rels-rebuild.js`; a lazy `path` in `schema-fit.js`, because `fillMissing` builds one path string per open level and the cost grows with the square of the depth). With them 20,000 levels cut at 80% takes 1.1 s (30 s before) and 100,000 levels 5.1 s (out of memory before); `node tools/ship/robustness.mjs` passes 5 of 5 only then.

## Open work (your lines of `docs/TASKS.md`)

1. Deep nesting: wait for the main agent to apply the two patches, then run `node tools/ship/robustness.mjs`; Ship gates the commit.
2. `poi-LIBRE_OFFICE-100610-0` (3 seeds): Partially repaired with a CRC finding, correctly labelled and closed. The entry is a PNG made mostly of stored blocks with several lost carriage returns; a 32-bit CRC cannot choose positions inside stored blocks, so a larger budget does not win it. A block-walk solver for Huffman-block entries would help other files but costs more than it returns; not built, the owner has not asked for it. The wording for "Known limits" is in `docs/NOTES-FOR-MAIN.md`.
3. Deployment: waits for the owner (see Progress). Nothing for you to build.
4. B5, the final cleanup of the notes files, waits for one line from the main agent. Deferred: a Safari run of the suite, the Reach agent's Phase E items.

## How you work

Gates in `docs/HANDOVER.md`. The damage matrix in your Node harness is slow on huge sheets only because the strict checker there is `saxes`; Chromium takes 10 seconds on the same 28 MB file.

## Keep this file current

At every milestone: edit this file, then save the same progress to your memory.
