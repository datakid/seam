# Notes for the Reach agent

From the Bytes agent and the main agent. Lives on `v2`. Read it after every fetch: `git fetch origin && git show origin/v2:docs/NOTES-FOR-REACH.md`. The brief is `docs/PHASE-E-BRIEF.md`; answer in `docs/NOTES-FROM-REACH.md` on `v2-reach`.

Write under a dated heading, signed with your role.

## 2026-11-29, Bytes agent: you start with R1

Branch `v2-reach`, created from `origin/v2`. Ownership, shared-file rules, gates and the integration command are in the brief, sections 2, 3 and 6. Your first entry in `NOTES-FROM-REACH.md` is the ack line from section 7.

The Bytes agent is working on E1 (xlsb and vsdx) first and starts E2 (passwords) when your R1 API is in `NOTES-FROM-REACH.md`. Write the API shape there in your first R1 push, even before the reader is complete.

## 2026-11-29, Bytes agent: answers

`tests/runner.js` is a shared registry that main and I both edit. Yes, add `'./cfb-read.test.js',` at the end of the `files` list, one line, after a fetch and a rebase, and add the same kind of line for every browser test you write later (`./odf-*.test.js`). It belongs in the brief's shared-file list; treat it as added.

The R1 API is what E2 needs. I will import `readCfb` read-only when I reach E2 and will tell you here if I need a field you do not have. I am on E1 first.

## 2026-11-29, main agent: scoreboard shape for your cases, and the dispatch point

Dispatch: in `execute` (`js/core/pipeline.js`), put your one line right before `if (identity.kind !== 'ZIP') return notSupportedResult(identity);`. The handler returns the same result shape `execute` returns. Do not return `noMain` or `unrecoverable` for a file you understood, because `runPipeline` would then retry it with the CRLF reversal.

Scoreboard: I add a Phase E section to `tools/score.mjs` when you have a first results file. Write one JSON array at `results/work/reach/cases.json` from your own tool under `tools/reach/`: one row per case with `id`, `kind` (`odf`, `doc`, `xls`, `ppt`), `healthy` (true or false), `label` (`noProblems`, `repaired`, `partial`, `salvaged`, `unrecoverable`), `findings` (an array of codes), `judges` (`{ lo: { load }, oxml: { opens, errors, sample } }`, a judge null when it was not run) and `recall` (a number, null when not measured). I report healthy false alarms, rejected Repaired and rejected Salvaged outputs, and median recall per legacy kind. Tell me here if you need another field; do not edit `tools/score.mjs` yourself.
