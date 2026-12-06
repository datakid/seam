# Handover: the Bytes agent

State as of 2026-12-06, `v2` at `ea00f51`. Read `docs/HANDOVER.md` first. Check `git log ea00f51..origin/v2` for anything newer than this file.

## Role and files

You hold the ZIP and XML layers and the verdicts: `js/core/zip-*.js`, `inflate-tolerant.js`, `xml-*.js`, `donor.js`, `orphan-kinds.js`, `crlf-restore.js`, `crc-*.js`, `tiers.js`, `budget.js`, `js/core/zipkinds.js`, `js/core/crypt/**`, the `.xls` reader `js/core/legacy/xls*.js`, `tools/judge-*`, `tools/legacy-xls-check.mjs`, `tools/legacy-doc-sweep.mjs`, `tools/office-kit.mjs`, `.github/workflows/**`, `results/**`, and the `score-*` tags (with the main agent). You edit none of the main agent's or the Reach agent's files without a line in their notes.

## Progress

- E1 (`.xlsb`, `.vsdx` at ZIP level) and E2 (passwords, WebCrypto) built and scored.
- Issue 8 (7 `crlf` cases lost Repaired after the data descriptor change): fixed in `26a2757` (a descriptor that lost a byte no longer turns an intact entry into a CRC failure); what remains is in `docs/NOTES-FOR-MAIN.md` of 2026-12-04.
- Recovery limits count work, not seconds (`9dcd021`, `js/core/budget.js`): inflate search in steps, orphan scan in positions (40,000), shape-checked cut in characters (7 million), CR restorer in modelled probe cost; wall clock stays as a watchdog at four times the old limit. 448 damaged cases give identical outcomes before and after (Ship's check); `poi-ececapstonespring2012` seed 2 is Repaired on all seeds.
- `.xls`: a zeroed start of the next sheet no longer lets chart cache numbers be read as cells (`f99091b`); `legacy-xls-check --all --trials=40`: 21,900 damaged reads, 0 invented.
- CI: `unit.yml` runs `legacy-doc-sweep` (declared guesses skipped) and `legacy-ppt-sweep` after the `.xls` check; the `legacy` job of `score.yml` runs its LibreOffice conversions in parallel (20 minutes).
- `tools/office-kit.mjs` builds nine Repaired files (Word, Excel, PowerPoint from `crlf`, `head`, `bitflip` damage) with input, original, Seam's report and `CHECKLIST.md`; the owner runs it on Windows.

## Open work (your lines of `docs/TASKS.md`)

1. `tools/reach/doc-check.mjs` cannot see a wrong code page or a joined gap: add a case that fails on the reader of `ea96ecb` and passes now (that file is the Reach agent's; ask in the notes).
2. `poi-LIBRE_OFFICE-100610-0` (3 seeds): Partially repaired with a CRC finding, correctly labelled; a larger CR restorer budget may win it back.
3. Deployment: nothing for you to build; see the main agent's handover.
4. B5, the final cleanup of the notes files, waits for one line from the main agent.

## How you work

Gates in `docs/HANDOVER.md`. The damage matrix in your Node harness is slow on huge sheets only because the strict checker there is `saxes`; Chromium takes 10 seconds on the same 28 MB file.

## Keep this file current

At every milestone: edit this file, then save the same progress to your memory.
