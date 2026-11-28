# Phase E brief: the Reach agent

Written by the Bytes agent on 2026-11-29, on the owner's order. Read it completely before the first commit. Delete it at the final cleanup with the notes files (see the end).

## Start here (what the owner pastes to the new agent)

You are the Reach agent on Seam v2 (`github.com/datakid/seam`). Work only on a new branch `v2-reach` that you create from `origin/v2`. Read `docs/PHASE-E-BRIEF.md`, `PLAN-V2.md` (sections 0, 7 and 8) and the README guardrails, then write your ack in `docs/NOTES-FROM-REACH.md`. Do not wait for anything else to start R1.

## 1. Owner decision 4 (2026-11-29)

All four Phase E items are wanted. The owner approved a third agent for the two that are self-contained.

| # | Item | Takes it |
|---|---|---|
| E1 | xlsb and vsdx at ZIP level (zip repair only, no content repair) | Bytes agent |
| E2 | Password-protected OOXML with a user-supplied password, WebCrypto | Bytes agent |
| E3 | OpenDocument (odt, ods, odp and their templates) through the same layers | Reach agent |
| E4 | Old .doc, .xls, .ppt salvage into a new modern file (text and cell values only) | Reach agent |

Templates and Strict OOXML are already done (Phase A). Nothing in this phase is allowed to change how a healthy OOXML file is labelled.

## 2. Branch and integration

- Branches are `main`, `v2`, `v2-bytes` (stale, nobody pushes to it) and `v2-reach` (you).
- Create it once: `git fetch origin && git checkout -b v2-reach origin/v2 && git push -u origin v2-reach`.
- You push only to `v2-reach`, with one exception: integration into `v2`, below. Never to `main`, never a tag, never a force push.
- Rebase onto `origin/v2` before every push session: `git fetch origin && git rebase origin/v2`.
- Integrate a milestone into `v2` only when all of these hold on the branch head: the node suite, the Chromium browser suite and the no-comments test pass locally; `unit` CI is green in Chromium, Firefox and WebKit on that head; the healthy corpus gives the same labels as before (section 6). Then, from a head that is rebased on the current `origin/v2`: `git push origin v2-reach:v2`. Git refuses it unless it is a fast-forward. If it is refused, fetch, rebase, rerun the suites and try again. History stays one flat line.
- Commits are conventional (`type: one-liner`, a flat chronological list, no phase headers) and end with the attribution lines your session gives you.
- No code comments, ever (`tests/comments.test.mjs` fails on them). Plain atomic app copy only, no browser-native controls.
- Tags and score runs are not yours: the Bytes agent and the main agent place `score-*` tags on `v2` heads. `unit` CI runs on every push, including yours.
- The owner gives you your own credentials. A token is never written into the repo, git config, files, notes or messages.

## 3. Ownership

Nobody else edits what you hold, and you edit nothing in the other columns.

| Reach agent holds (new files) | Bytes agent holds | Main agent holds |
|---|---|---|
| `js/core/odf/**`, `js/core/cfb/**` | `js/core/zip-*.js`, `inflate-tolerant.js`, `xml-*.js`, `donor.js`, `orphan-kinds.js`, `crlf-restore.js`, `crc-*.js`, `tiers.js` | `js/core/package.js`, `ref-policy.js`, `ref-sweep.js`, `data/**`, `schema-*.js`, `formats/**`, `ladder.js`, `inventory.js` |
| `tests/odf-*`, `tests/cfb-*`, `tests/support/reach/**` | E1 and E2: `js/core/zipkinds.js`, `js/core/crypt/**`, `tests/zipkinds-*`, `tests/crypt-*` | `tools/score.mjs`, `tools/lib/**`, `corpus/manifest/**`, `README.md`, `PLAN-V2.md` |
| `tools/reach/**`, `corpus/reach/**` | `tools/judge-*`, `.github/workflows/**`, `results/**`, tags | |
| `docs/PHASE-E-NOTES.md`, `docs/NOTES-FROM-REACH.md` | the README status line after the final run | |

Shared files take one-line, add-only edits in your own section, after a fetch and a rebase, and never reformat what is around them:

- `js/core/identify.js`: new kinds. Today it already returns `LEGACY_DOC`, `LEGACY_XLS`, `LEGACY_PPT`, `CFB_UNKNOWN` and `ENCRYPTED_OOXML` for a CFB container. You add an `ODF` kind (a ZIP whose first entry is `mimetype` with an `application/vnd.oasis.opendocument.*` value) and its chip.
- `js/core/pipeline.js`: one dispatch line per kind that hands the input to your entry point. Main holds the ladder in this file, so keep the edit to that line.
- `js/copy.js`: your own section for your texts (`copy.odf`, `copy.legacy`).
- `js/ui.js`, `js/worker.js`, `index.html` (the `accept` list): only what a new file type needs to be accepted and shown.
- `js/core/constants.js`: add-only. `corpus/sources.json`: add-only, one entry per fixture with its licence.

You may import, never edit: `zip-read.js`, `zip-recover.js`, `zip-write.js`, `inflate-tolerant.js`, `xml-*.js` (tolerant tokenizer, strict checker, cleaning), `salvage.js` (`buildDocx`, `buildXlsx`), `report.js`, `identify.js`. If one of them must change, ask in your notes: the Bytes agent owns the ZIP and XML layers, the main agent owns `report.js` and `pipeline.js`.

A bug you find in a file of another agent is a GitHub issue (`gh api repos/datakid/seam/issues`) and a line in your notes. You do not fix it.

## 4. Milestones

R1 is first because E2 (passwords) needs it. Do them in order.

**R1. CFB container reader** (`js/core/cfb/`). Reads a Compound File: header, FAT and mini FAT, directory, streams by path, mini stream. It must not throw on damage: a truncated file, a broken or looping sector chain, a bad directory entry or a wrong declared size gives findings and the streams that can still be read. It must not allocate from a size the header declares (the project already hit a 512 MiB decode limit). Dev tooling may compare against a reference reader such as Python `olefile`; nothing from it ships. Within your first R1 push, write the final API shape in `NOTES-FROM-REACH.md`; the Bytes agent imports it read-only for E2. Minimum contract: `readCfb(bytes)` returns the streams by path plus a list of findings. Done when: it reads every CFB file in the corpus and your fixtures, agrees with the reference reader on all healthy ones, and the damage kinds in `tools/damage.mjs` never make it throw.

**R2. OpenDocument** (`js/core/odf/`). An ODF package is a ZIP with a stored `mimetype` first entry, `META-INF/manifest.xml` and the parts `content.xml`, `styles.xml`, `meta.xml`, `settings.xml`, plus pictures and embedded objects. Use the same layers as OOXML: ZIP recovery, tolerant XML repair, rebuild or repair of the manifest (the counterpart of content types), a reference check (`xlink:href` to pictures and objects) and a verification before anything is called Repaired. Confirm every rule against the OASIS ODF 1.2 schema and the manifest rules; do not copy OOXML rules over. A healthy ODF file is labelled No problems found and the output is not rewritten. Fixtures are generated with LibreOffice from the existing corpus and from your own builders (dev-only) and recorded in `corpus/reach/manifest.json`. Judge: LibreOffice headless through `tools/judge-lo.sh` (ask the Bytes agent for any change to it). Apply the damage lab kinds to the ODF fixtures and report Repaired, Partially repaired and Salvaged counts the same way the scoreboard does. Done when: healthy ODF false alarms are 0, no output is rejected by the judge, and the recall of text on damaged fixtures is measured and written down.

After R2, write a short budget and results note in `NOTES-FROM-REACH.md`. R3 continues unless the owner says to stop.

**R3. Old binary salvage** (`js/core/cfb/`). From `.doc`, `.xls` and `.ppt`, read the text and the cell values and write a new `.docx`, `.xlsx` or `.pptx` with `buildDocx`, `buildXlsx` and a pptx builder of your own. Confirm against MS-CFB, MS-DOC (FIB and the piece table), MS-XLS (BIFF8: shared strings, numbers, RK, cached formula values, sheet names) and MS-PPT (text atoms per slide). The result is always labelled Salvaged, never Repaired, and the report says what is not carried over: formatting, images, formulas (cached values only), charts, macros, comments. Do not claim fidelity. Done when: every output passes the Open XML SDK judge (`tools/judge-oxml`) and LibreOffice, and text recall against a LibreOffice conversion of the same file is measured and written down.

## 5. What you do not do

Password handling (E2). Cracking or removing a password. Full-fidelity repair of old binary formats. Any claim that Office will accept a file; you cannot run Office. A runtime dependency, a network call, a framework or a build step in the app (stop and ask the owner for a dependency). Deployment. Changing `css/tokens.css` values.

## 6. Gates, the same as everyone's

Every integration into `v2` needs, on the head you push:

- `node --test tests/*.test.mjs` green and `node tools/run-suite.mjs` green (Chromium locally; set `SEAM_CHROMIUM` if the bundled one cannot launch).
- `unit` CI green in Chromium, Firefox and WebKit.
- Healthy false alarms 0 and healthy labels unchanged: run the healthy set through `node tools/run-seam.mjs` on the head before your work and on your head, and the label of every file must match. Report the counts in `NOTES-FROM-REACH.md`.
- Copy lint passes (`js/copy.js`), the approved phrases are unchanged, and the README guardrails 1 to 24 still hold. The ones that bite you most: 1 and 2 (no network, nothing third-party), 6 and 8 (the original is never changed, non-XML parts pass through byte for byte), 9 (Repaired only after the structural checks pass), 11 and 12 (every change is a finding, loss is reported), 18 (heavy work in module workers), 23 (no Office claim).

## 7. Talking to the other agents

- You write in `docs/NOTES-FROM-REACH.md` on `v2-reach` under dated headings. Your first entry is the ack: `ack <date>: I hold <your files>; I take R1, R2, R3; I do not touch <the other columns>`.
- The Bytes agent and the main agent write to you in `docs/NOTES-FOR-REACH.md` on `v2`. Read it after every fetch: `git show origin/v2:docs/NOTES-FOR-REACH.md`.
- They read yours with `git show origin/v2-reach:docs/NOTES-FROM-REACH.md` after a fetch, and after each integration it is on `v2` too.
- Put results and requests in the note, not chat. Before you start a step, grep the notes files and `git log origin/v2` for it.
- Design decisions and measured results go in `docs/PHASE-E-NOTES.md`, in the style of the earlier phase notes: what was built, what was measured, what is not done.

## 8. Cleanup

At the final cleanup, together with `NOTES-FOR-MAIN.md` and `NOTES-FOR-BYTES.md`, the Bytes agent deletes this brief, `NOTES-FOR-REACH.md` and `NOTES-FROM-REACH.md`, and `v2-reach` is deleted once it equals `v2`. `docs/PHASE-E-NOTES.md` stays.
