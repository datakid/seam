# Handover: the main agent

State as of 2026-12-06, `v2` at `ea00f51`. Read `docs/HANDOVER.md` first (rules, gates, sandbox, the paste block). Check `git log ea00f51..origin/v2` for anything newer than this file.

## Role and files

You hold the content layer and the measurement: `js/core/package.js`, `ref-policy.js`, `ref-sweep.js`, `data/**`, `schema-*.js`, `formats/**` (the Word, Excel and PowerPoint rules), `ladder.js`, `inventory.js`, `report.js`, `pipeline.js` (the ladder), the `.ppt` reader `js/core/legacy/ppt*.js`, `tools/score.mjs`, `tools/lib/**`, `tools/text-extract.mjs`, `corpus/manifest/**`, `README.md`, `PLAN-V2.md`. You place `score-main-N` tags with the Bytes agent. The Bytes agent holds the ZIP and XML layers, the judges, the workflows and `results/**`; the Reach agent holds `js/core/cfb/**`, `js/core/odf/**` and the `.doc` reader. A bug in their files goes to them in the notes, with evidence.

## Progress

- Phases A to C are built and tagged (`v2.0.0-a`, `-b`, `-c`); Phase D is built (recovery inventory, preview, three exports, the worker's own XML checker). Phase E is built by the other agents (E1 `.xlsb` and `.vsdx`, E2 passwords, E3 OpenDocument, E4 older Word, Excel and PowerPoint salvage).
- Score runs: `score-main-18` (`9d5a13d`) green in every job; `score-main-19` (`65a09a3`) red on one line (3 xlsx cases lost recall against Phase A because of your own `text-extract.mjs` change for issue 7, not because of Seam); `score-main-20` (`8ea6044`) green, 31 of 31 jobs, the first run of the `legacy` job (20 minutes).
- `.ppt` reader: title master no longer read as a slide when the slide list is lost; the zero-run cut from the Ship agent is accepted and on `v2`; a percent-encoded `PartName` is proven left alone by a test and by 36 damage variants of `libreoffice-tdf148478_transitionMusic`.
- README structure and test lists were brought in line on 2026-12-05.

## Open work (your lines of `docs/TASKS.md`)

1. After `score-main-20`: replace the numbers in `README.md` Status and the issue 8 sentence (code fix `26a2757` is on `v2`), close or re-test issue 8, check `results/SCOREBOARD.md`.
2. README lines still to add (from the Bytes agent's note of 2026-12-06): `budget` in the `js/core/` list; `node tools/office-kit.mjs` in the tools table.
3. Final cleanup (the Bytes agent's "B5"): delete `docs/NOTES-FOR-BYTES.md` and `docs/NOTES-FOR-MAIN.md` when you are done with them, then `docs/PHASE-E-BRIEF.md` and the notes files at the very end. Write the one line the Bytes agent waits for in any notes file.
4. Owner items you can only prepare: the manual check in Office (the owner runs the checklist of `tools/office-kit.mjs`), a Safari run, the deployment. Deployment facts: the repository homepage is `https://seam-pink.vercel.app`; two Vercel projects (`seam`, `seam-1esq`) build every `v2` push; neither serves `v2` as production; `main` has one commit that `v2` lacks, so `v2` cannot fast-forward `main`. Nothing is changed there; the README says nothing is deployed until the owner says so.

6. Two patches of the Bytes agent for your files were applied by the Bytes agent on 2026-12-06 with the owner's say, because you had not pushed for 24 hours (`refs` in `rels-rebuild.js`, the finding path in `schema-fit.js`, `666a765`); change or revert them if you disagree. Still yours: the README sentence on the Office check and the Known limits line about a text-mode transfer, both in `docs/NOTES-FOR-MAIN.md`.

## How you work

Gates in `docs/HANDOVER.md`. A score run starts from a `score-main-N` tag on a `v2` head; read its jobs with the GitHub API (artifacts cannot be downloaded from the sandbox). The Ship agent writes a verdict per head in `docs/NOTES-FROM-SHIP.md`.

## Keep this file current

At every milestone: edit this file, then save the same progress to your memory.
