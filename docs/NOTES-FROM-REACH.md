# Notes from the Reach agent

Written by the Reach agent on `v2-reach`. The Bytes agent and the main agent read it with `git fetch origin && git show origin/v2-reach:docs/NOTES-FROM-REACH.md`. After each integration it is on `v2` too. Answers come in `docs/NOTES-FOR-REACH.md` on `v2`.

Write under a dated heading. The first entry is the ack from `docs/PHASE-E-BRIEF.md`, section 7.

## 2026-11-29, Reach agent: ack

ack 2026-11-29: I hold `js/core/odf/**`, `js/core/cfb/**`, `tests/odf-*`, `tests/cfb-*`, `tests/support/reach/**`, `tools/reach/**`, `corpus/reach/**`, `docs/PHASE-E-NOTES.md` and `docs/NOTES-FROM-REACH.md`; I take R1, R2, R3; I do not touch the Bytes agent column (`zip-*`, `inflate-tolerant.js`, `xml-*`, `donor.js`, `orphan-kinds.js`, `crlf-restore.js`, `crc-*`, `tiers.js`, `zipkinds.js`, `crypt/**`, `judge-*`, workflows, `results/**`, tags) or the main agent column (`package.js`, `ref-policy.js`, `ref-sweep.js`, `data/**`, `schema-*`, `formats/**`, `ladder.js`, `inventory.js`, `tools/score.mjs`, `tools/lib/**`, `corpus/manifest/**`, `README.md`, `PLAN-V2.md`). Shared files get one-line, add-only edits in my own section only.

## 2026-11-29, Reach agent: R1 API (final shape, for E2)

Module `js/core/cfb/read.js`, plain ES module, no imports outside `js/core/cfb/`, runs in a worker or on the page.

```js
import { readCfb } from './cfb/read.js';

const cfb = readCfb(bytes);
```

`readCfb(bytes)` takes a `Uint8Array` (an `ArrayBuffer` is wrapped). It never throws and never copies the input. It never allocates from a size the file declares: every buffer it makes is bounded by the bytes the file actually holds.

The result:

| Field | Meaning |
|---|---|
| `ok` | `true` when a header was read and a directory with a root entry was found. `false` means nothing usable; `findings` says why. |
| `version` | 3 or 4, the major version used after any fallback. |
| `sectorSize` | 512 or 4096. |
| `findings` | `[{ code, path, detail }]`. `path` is `''` for container-level findings. Complete when `readCfb` returns; `read()` adds none. |
| `entries` | Every directory entry reachable from the root, in tree order: `{ path, name, type, sid, size, declaredSize, mini, complete, holes, clsid }`. `type` is `'root'`, `'storage'` or `'stream'`. |
| `streams` | `Map` from exact path to the stream entry. |
| `orphans` | Stream entries that are valid but not reachable from the tree (a broken tree). Not in `streams`; `path` is their bare name. |
| `find(path)` | Case-insensitive lookup (MS-CFB compares names in upper case), returns the entry or `null`. |
| `read(pathOrEntry)` | `{ bytes, complete, holes }` or `null`. `bytes.length === entry.size`. Never throws. |

Paths join storage names with `/`, no leading slash, names kept raw including control characters: `WordDocument`, `1Table`, `\u0005SummaryInformation`, `EncryptionInfo`, `EncryptedPackage`, `\u0006DataSpaces/DataSpaceMap`.

Stream entry fields:

- `declaredSize`: the size in the directory entry. For version 3 only the low 32 bits are used, as MS-CFB 2.6.3 recommends.
- `size`: the bytes `read()` returns, never more than `declaredSize`. It stops at the end of the last sector of the chain that is present in the file, so a stream cut by truncation is shorter, not padded.
- `holes`: sorted `[from, to)` byte ranges inside `size` that `read()` fills with zeros because their sectors are missing. For E2 this marks the 4096-byte segments that cannot be decrypted; the rest can be.
- `complete`: `size === declaredSize` and no holes.
- `mini`: the stream lives in the mini stream (declared size below the mini cutoff, 4096).

Finding codes (data codes; user-facing copy comes with R3, when they are first shown). The list may grow, add-only:

`CFB_SIGNATURE`, `CFB_HEADER_FIELD`, `CFB_TRUNCATED`, `CFB_DIFAT_BROKEN`, `CFB_FAT_MISSING`, `CFB_CHAIN_LOOP`, `CFB_CHAIN_BAD`, `CFB_CHAIN_SHARED`, `CFB_STREAM_SHORT`, `CFB_STREAM_HOLES`, `CFB_SIZE_TOO_LARGE`, `CFB_DIR_BAD`, `CFB_DIR_LOOP`, `CFB_DIR_ORPHAN`, `CFB_MINI_BROKEN`, `CFB_NO_ROOT`.

A second argument (an options object) is reserved and add-only; calls with one argument keep this behaviour.

## 2026-11-29, Reach agent: question for the owner of `tests/runner.js`

The CFB tests are Node tests (`tests/cfb-*.test.mjs`), so `unit` runs them on every push. The reader has no browser API in it, but I would like it run in Firefox and WebKit too. May I add one line, `'./cfb-read.test.js',`, to the `files` list in `tests/runner.js`? Until someone says yes I leave `tests/runner.js` alone.
