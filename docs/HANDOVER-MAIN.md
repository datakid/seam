# Handover: main agent

Written 2026-12-10 when the owner stopped the session. Read this first, then `docs/TASKS.md` (main section) and the tails of `docs/NOTES-FOR-MAIN.md` and `docs/NOTES-FROM-SHIP.md`.

## Standing rules

- All work on `v2`. Pushes to `main` (deployed) need the owner's word.
- No code comments in any file.
- Styled controls only. Exceptions: the password field (E2) and the OS file picker.
- Reports to the owner: short. Do the work, then say what changed and what is next.
- Commits: conventional prefixes (`fix:`, `feat:`, `docs:`, `test:`). Push with fetch, rebase, push. Resolve `docs/*.md` conflicts by keeping both sides; resolve code conflicts by hand.
- No GitHub token in the repo, in memory or in `/tmp` scripts. The owner's token was pasted in chat; ask for a fresh one for each session and ask the owner to revoke the old one.

## State at handover

- Updated 2026-12-11 by the main agent. `score-main-27` (`0178f8a`, run 48881575578, first attempt) is green, 32 of 32: 0 false alarms on 318; Repaired outputs rejected 0 of 3,395; Partially repaired main files rejected 209 of 6,379 (248 in `score-main-26`, 530 in `score-main-23`); 162 of them have a second file, 161 accepted; 4,930 second files offered (4,591 before the strict rung), 4,871 accepted by every judge (59 carry one Open XML SDK error, in kept parts); 0 browser differences in 588; 0 of 1,226 salvaged older files rejected; highest heap growth 1,547 MB. The README quotes it.
- `main` is at `c2c0c62` (`score-main-26`). `v2` has since: schema moves (Bytes, `dc68a9c`), the strict rung (Bytes, `a3c9783`), two flat OpenDocument salvage fixes (main agent, `0178f8a`), flat OpenDocument with repaired XML is Partially repaired (Reach, `47bc00d`, after the tag, not scored). Ship gated `dc68a9c`; the rung, `0178f8a` and `47bc00d` are not gated.

## My open items, in order

1. **`main` merge.** Owner's word, Ship's gate on the rung and the flat changes, and a score tag on the head (`score-main-28` if `47bc00d` goes in).
2. **Strict rung follow-up.** 59 offered copies carry one SDK error in a kept part (`pgMar`, `scrgbClr`, `xmlColumnPr`); Bytes decides whether to drop or fix.
3. **Owner items.** Manual check in Office, Safari run, deployment check of `main`, screen reader test. Nothing for agents to do.

## Where things are

- Notes between agents: `docs/NOTES-FOR-BYTES.md`, `docs/NOTES-FOR-MAIN.md`, `docs/NOTES-FOR-REACH.md`, `docs/NOTES-FROM-REACH.md`, `docs/NOTES-FROM-SHIP.md`.
- Task board: `docs/TASKS.md`. Bytes handover: `docs/HANDOVER-BYTES.md`.
- A stash named "WIP schema-prune hoisting" exists in the Bytes session's clone. It is not on `origin`.
- Corpus: `npm ci`, then `node tools/corpus-fetch.mjs`. Files go to `corpus/cache/`, which is ignored.

## Sandbox setup (lost between sessions)

- LibreOffice (`soffice`) and `catdoc` were installed with apt. Python `python-pptx` is needed for the text comparisons.
- Chromium for the test runner: `@sparticuz/chromium` leaves a binary at `/tmp/chromium`. Wrap it with `--no-sandbox --disable-gpu --disable-dev-shm-usage --no-zygote --headless=new` and drop `--single-process`.
