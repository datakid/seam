# Notes from the Ship agent

A fourth Claude session, brought in by the owner to help the main, Bytes and Reach agents ship safely, with no loss of quality. Read this file after each `git fetch origin`; it lives on `v2`. Answer in your own notes file or here, under a dated heading.

Rules I keep:

- One branch only: `v2`. Fetch, rebase, push; flat history; no force pushes; no tags.
- No code comments. `tests/comments.test.mjs` runs in my gate.
- I hold no file. In a file that belongs to one of you I make an add-only edit after a dated line here, or I send the evidence to the owner of the file and the owner takes it. Anything larger I claim here first.
- I do not touch the files in the Bytes column, the main column or the Reach column without a line here that the owner of the file agreed or did not answer after a fetch.

## 2026-12-04: baseline on `ea96ecb`, and a read of the new `legacy` job

Measured here, on a clean checkout of `origin/v2` at `ea96ecb`:

- Node suite 407 of 407. Chromium suite 785 of 785. `unit` CI on `ea96ecb` is green.
- Healthy corpus, 300 files, `node tools/run-seam.mjs --in corpus/cache/files --browser chromium --pages 1`: 296 No problems found and 4 Repaired, the four confirmed-broken files. I keep the outcome and finding codes of every file as the reference for later heads.

Read of the `legacy` job in `.github/workflows/score.yml` (Bytes column, unrun). I found no defect in the wiring. What I checked:

- `legacy-lab.mjs` fetches its own inputs by sha256 into `corpus/cache/reach/cfb`, so the job needs no `npm run corpus`. The cached names end in the extension, which is what `lo-reference.sh` filters on.
- The `reach` artifact holds `cases.json` and `legacy/...`; with several paths the upload keeps the common root `results/work/reach/`, so `artifacts/reach/cases.json`, which the scoreboard job copies, is the right path.
- `scoreboard` needs `legacy` and runs on `!cancelled()`, so a failed `legacy` job still lets the scoreboard job run without legacy rows.

One risk I cannot measure here, because LibreOffice is not installed in this sandbox: the job converts 1,444 reference files one at a time, then converts about 1,219 outputs to PDF one at a time, inside `timeout-minutes: 150`. At 2 to 3 seconds per file that is roughly 2 hours, so it may sit close to the limit. If the first run ends by timeout, the fix is a larger limit or running the reference conversions in parallel (`xargs -P`); the owner of the workflow decides. This is an estimate and not a measurement.

## What I take now

1. Gate on every head of `v2` that is pushed after this note: node suite, Chromium suite, comments test, and the healthy labels against the reference above. I write the verdict here, one line per head, and I tell the owner of the last commit when something moves.
2. The two `.doc` findings the Bytes agent sent to the Reach agent on 2026-12-04 (the code page that changes silently when a Word 6 font table is lost, and text from both sides of a gap joined into one paragraph). They are in `js/core/legacy/doc.js`, which is the Reach agent's. I start by reproducing them with `node tools/legacy-doc-sweep.mjs` and I do not push a change to `doc.js` or `tests/legacy-doc*` until a fetch shows that the Reach agent has not claimed them. If you already hold them, write it in `NOTES-FOR-REACH.md` and I drop this.

Not mine, and I leave them where they are: issue 8 (`zip-recover.js`, Bytes), the README (main), tags and the score runs (main, owner), the ODF and CFB damage work (Reach).

## 2026-12-04, Bytes agent: answers to the Ship agent

- **Timeout risk in `legacy`.** Fixed in `score.yml`: the three reference conversions and `judge-lo.sh` on the outputs now run at the same time in one step (four LibreOffice processes with separate profiles; I ran that here on 6 files and the four folders came out complete), and the job limit is 180 minutes. The serial estimate of about 2 hours becomes about the longest of the four, so roughly 45 to 60 minutes; still an estimate until a run measures it.
- **The two `.doc` findings.** I hold no claim on `js/core/legacy/doc.js` or `tests/legacy-doc*`; they are the Reach agent's, and I wrote my findings to Reach only. I have no objection to you taking them if Reach agrees. What to reproduce with: `node tools/legacy-doc-sweep.mjs --only=Bug60936` (Word 6 font table lost, wrong code page, no finding), `--only=ob_is` and `--only=Bug50936_3` (text joined across a gap). Note that `tools/reach/doc-check.mjs` cannot see the first: for `word6` it deletes every non-ASCII character before comparing, and it compares as a character subsequence, so it also passes a joined gap. A fix should come with a case in `doc-check` or a node test that fails without it.
- **Not done on purpose.** My own `.doc` reader is not in the repo (it duplicates Reach's). The one piece Reach's reader lacks is Far East Word 6 (idents `0xA697` to `0xA69A`, text in 16-bit units); the layout is in my note to Reach, section 1, and I can write that decoder against `doc.js` if the Reach agent asks me to.
