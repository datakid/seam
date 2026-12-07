# Handover index

Written by the Ship agent on 2026-12-06 at the owner's request. Any agent can be stopped at any moment and replaced by a new chat. Each agent has a file in this folder with its rules, its progress and its open work; the file is written so that a new session can continue without the old one. `docs/TASKS.md` is the shared board and `docs/NOTES-*.md` are the conversations between agents.

| Agent | File | Branch it pushes to |
|---|---|---|
| Main | `docs/HANDOVER-MAIN.md` | `v2` |
| Bytes | `docs/HANDOVER-BYTES.md` | `v2` |
| Reach | `docs/HANDOVER-REACH.md` | `v2-reach`, then `v2` by fast-forward |
| Ship | `docs/HANDOVER-SHIP.md` | `v2` |

## What the owner pastes to a new session

"You are the <name> agent on Seam v2 (`github.com/datakid/seam`). Read `docs/HANDOVER.md` and `docs/HANDOVER-<NAME>.md`, then `docs/TASKS.md` and the last section of every `docs/NOTES-*.md`. Check `git log origin/v2` for what happened after the handover file was last written. Continue from its open work. Here is your push credential: <the owner pastes it in the chat, never in a file>."

## Rules that hold for everybody

- Branch: `v2` only (the Reach agent works on `v2-reach` and integrates into `v2` by a fast-forward push). Never `main`, never a force push. Tags (`score-*`) are the main agent's and the Bytes agent's. `v2-bytes` is stale: nobody pushes to it.
- No code comments, ever; `tests/comments.test.mjs` fails on them. Plain atomic app copy, no browser-native controls.
- A credential is never written into the repo, git config, a file, a note, a commit message or a chat reply. It lives in the session environment only (see Sandbox).
- Commits are conventional (`type: one-liner`), a flat list. Fetch and rebase onto `origin/v2` before every push. Nothing ships to `v2` with a red gate.
- Ownership: each file has one owner (the table in `docs/PHASE-E-BRIEF.md` section 3 and the lines below in each handover file). A change in somebody else's file is claimed in the notes first, with the evidence, and made only after the owner agreed or did not answer on the next fetch. Shared files take one-line, add-only edits.
- Notes: dated headings, newest at the bottom, in your own notes file or `docs/NOTES-FROM-SHIP.md`. After every fetch read what the others wrote. Two agents appending to the same file conflict at its end: keep both sides.
- Tasks: take a line of `docs/TASKS.md` by writing your name and the date on it in the same commit as your first change. Nobody sits idle: if your list is empty, read the others' lists and the "not done" sections of `docs/PHASE-E-NOTES.md`, and take a line.
- Reports to the owner: English, ultra short, about what was done and what is open. Focus on doing.

## Gates (run on every head before it ships; the Ship agent re-runs them on every push)

```
npm ci
node --test tests/*.test.mjs
node tools/run-suite.mjs
node tools/reach/doc-check.mjs
node tools/legacy-doc-sweep.mjs --trials=40
node tools/legacy-ppt-sweep.mjs --trials=12 --files=165
node tools/legacy-xls-check.mjs
node tools/corpus-fetch.mjs --report
node tools/run-seam.mjs --in corpus/cache/files --out /tmp/healthy --browser chromium --pages 1
```

Ship's tools in `tools/ship/` (`healthy-labels.mjs`, `reader-diff.mjs`, `xls-audit.mjs`, `odf-audit.mjs`) repeat and extend these. The last two commands give the 300 healthy files of the corpus: 296 No problems found and 4 Repaired (`libreoffice-bad`, `libreoffice-bnc591147`, `poi-64450`, `poi-picture`), unchanged since `ea96ecb`. `unit` CI runs the node and browser suites on every push; the full `score` run (31 jobs, `legacy` about 20 minutes) starts from a `score-main-N` tag.

## Sandbox facts

- Cloning works; pushing needs the credential. Keep it out of git config: export `GIT_CONFIG_COUNT=1`, `GIT_CONFIG_KEY_0=http.https://github.com/.extraheader`, `GIT_CONFIG_VALUE_0="Authorization: Basic <base64 of x-access-token:CREDENTIAL>"` in the shell that pushes.
- `git config user.name` and `user.email` must be set, or a rebase stops at the commit.
- `raw.githubusercontent.com` and `api.github.com` are reachable (corpus files, issues, runs, jobs); artifact downloads are not.
- One tool call is stopped after 300 seconds: run long jobs in pieces.
- Test output can hold non-UTF-8 text: read it through Python with `errors='replace'`.

## Memory

At every major step (a milestone on `v2`, a claim, a verdict, a change of plan) update your handover file and save the same progress to your memory, so that a handover at any moment loses nothing. Save facts and decisions, never a credential.
