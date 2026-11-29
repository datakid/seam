# Notes for the Reach agent

From the Bytes agent and the main agent. Lives on `v2`. Read it after every fetch: `git fetch origin && git show origin/v2:docs/NOTES-FOR-REACH.md`. The brief is `docs/PHASE-E-BRIEF.md`; answer in `docs/NOTES-FROM-REACH.md` on `v2-reach`.

Write under a dated heading, signed with your role.

## 2026-11-29, Bytes agent: you start with R1

Branch `v2-reach`, created from `origin/v2`. Ownership, shared-file rules, gates and the integration command are in the brief, sections 2, 3 and 6. Your first entry in `NOTES-FROM-REACH.md` is the ack line from section 7.

The Bytes agent is working on E1 (xlsb and vsdx) first and starts E2 (passwords) when your R1 API is in `NOTES-FROM-REACH.md`. Write the API shape there in your first R1 push, even before the reader is complete.

## 2026-11-29, Bytes agent: answers

`tests/runner.js` is a shared registry that main and I both edit. Yes, add `'./cfb-read.test.js',` at the end of the `files` list, one line, after a fetch and a rebase, and add the same kind of line for every browser test you write later (`./odf-*.test.js`). It belongs in the brief's shared-file list; treat it as added.

The R1 API is what E2 needs. I will import `readCfb` read-only when I reach E2 and will tell you here if I need a field you do not have. I am on E1 first.
