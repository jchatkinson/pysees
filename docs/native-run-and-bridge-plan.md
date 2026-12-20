# Results store, native runs and the local companion (plan)

**Status:** Phases 1–5 built on branch `results-store` (2026-12-19; see §7 for what is left). Written 2026-12-19, revised the same day: one results store for browser and native runs, progress,
no backward compatibility with today's IndexedDB results. Covers:

- a new results store written by Carapace and read by PySees, replacing the IndexedDB result blocks for **every** run;
- running a model on a native Carapace build from the Studio tab;
- live progress for long runs;
- the shared local program (`pysees-mcp`, the "companion") that also carries the MCP bridge of `docs/llm-integration-plan.md` §3 B. That
  plan's tool adapter, tools and connections A, C, D are unchanged; its §3 B pairing and transport move here as the shared layer.

## Goal

Results that scale: a run of any size writes a store designed for its access patterns, and the tab reads only what it displays. Browser
runs write it to the browser's private file system (OPFS); native runs write it to a folder on the user's machine. The same reader serves
both. **Run natively** hands the compiled `CarapaceInputV1` to a native Carapace process for threads, memory past wasm32's 4 GB, disk
instead of browser quota and several runs at once. Long runs report progress live, keep going if the tab closes and can be reopened.
No server compute.

Non-goals: a PySees runtime without a tab (llm plan §2 stays), running OpenSees, hosted compute, reading results stored before this lands
(old IndexedDB runs are dropped; a rerun recreates them).

## What PySees reads today, and why it changes for browser runs too

Every results view reads through `StepFrameSource` (`lib/resultsStorage/stepFrames.ts`) over IndexedDB blocks of dense f64 rows
(`[pseudoTime, ...columns]`, one row per step):

| Read | Used by | Cost today |
|---|---|---|
| one step's whole row (`get`, `peek`, `prefetch`) | viewport, playback, hover, member detail, spectrum modes | one block; fine |
| a case's change over its stage (`getSince(last, first)`) | "Case only", every combination (`caseChange`, `comboRow`) | two rows per case; fine |
| a few columns over every step (`columns`) | plots, section-cut histories | **reads every block of the run** |
| max \|value\| per kind and label (`extents`) | autoscale | **reads every block in the range** |
| extremes with location over a case (`caseResultExtrema`) | `ResultExtremaOverlay` | **reads every row, on the main thread** |
| pseudo-time and stage per step (`timeline`, `cases`) | case list, step slider | small (`blockTimes`) |

The write path also costs: wasm output → JS typed arrays → `recorderRows` (a gather into dense rows) → `StorageStream` → `postMessage` →
an IndexedDB transaction per ~1 MB block. And only one run is kept (`clearAllRuns` before every run).

The scans hurt browser runs already, well below native sizes, and a second storage path for native runs would mean two of everything
(writers, readers, tests, every results feature). So: **one store, one writer (Carapace, native and wasm), one reader**, and the IndexedDB
result blocks go away. IndexedDB stays only for PDF underlays (`lib/underlays/fileStore.ts`).

## Decisions

1. **Carapace writes the results itself**, native and wasm alike, from one Rust writer. Natively it writes a folder from writer threads fed
   by the solver over a bounded channel; in the browser it writes OPFS files through a sync access handle in a worker.
2. **A store built for the reads above** (§3): row chunks for frames, column tiles for histories, per-stage summaries for reductions, a step
   table for the timeline and convergence. f32 values by default, f64 on request. Carapace's own channel order; PySees maps it at read time.
3. **One reader, Rust, sans-IO.** The store crate's reader plans reads (`query → byte ranges`) and decodes them (`bytes → typed arrays`)
   without doing I/O, so the same code runs natively (CLI, Python), and in the browser as wasm against any byte source: OPFS, the
   companion, or a folder the user picked. Mapping onto PySees' `RunLayout` stays in TypeScript.
4. **Results live in a results worker.** The tab's main thread asks for frames, histories and summaries; decoding, decimation, extremes and
   combination arithmetic run in the worker and come back as transferred buffers. Nothing scans on the main thread.
5. **Summaries replace scans.** Case changes (so every combination), autoscale extents and raw extremes come from per-stage summaries
   computed at every engine step during the run.
6. **Runs are kept and listed.** Browser runs and native runs both appear in one run list; each keeps the project it was made from, so it
   can be reopened with its own model. Browser runs are bounded by OPFS quota, native runs by disk.
7. **One progress record**, emitted by Carapace (native and wasm), shown by one progress UI.
8. **One companion, two roles.** `pysees-mcp` (Node, `bridge/`): role `runner` (native runs, run folders, byte serving), role `agent`
   (the MCP relay). Either works without the other.
9. **Exact engine match.** A native run requires the binary to be the bundled wasm's Carapace release (`build-info.json`), wire
   `schemaVersion` and `storeVersion`.

## Architecture

```
 Studio tab
 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
 main thread: views, plots, progress panel, run list ── requests / transferred buffers ──┐
                                                                                          ▼
 browser run:  carapaceWorker (solver wasm + store writer wasm) ── OPFS: runs/<id>/  ◄── resultsWorker
                                                                                          (store reader wasm,
 native run:   control socket ─► companion ─ spawn ─► carapace run --store <dir>          RunLayout mapping,
                                    │ progress JSONL ◄──┘     └─► runs/<id>/ on disk       decimation, extremes,
                                    └─ data socket: read(file, ranges) ◄──────────────── combinations)
 opened folder: <input webkitdirectory> / File System Access ──── File.slice ◄──────────┘
```

## 1. Results store (Carapace format, `storeVersion` 1)

A directory. Little-endian, chunks 64-byte aligned, a CRC32 per chunk and record. Append-only while running: a reader sees a consistent
prefix at any time, and a killed run keeps everything indexed.

| File | Holds | Written | Serves |
|---|---|---|---|
| `manifest.json` | versions, input hash, precision, codec, sizes, the **channel table**, stages (id, kind, planned steps, record interval), status | at start; atomically rewritten at each stage end and at finish | layout, cases |
| `steps.dat` | a 32-byte record per **engine** step: stage, step in stage, pseudo-time f64, load factor f64, recorded-sample index or −1, iterations, factorizations, cutback retries, flags (converged, cutback, recorded), wall time | every step | timeline, slider, convergence, progress history |
| `frames.dat` + `frames.idx` | **row chunks**: S recorded samples × all C columns, row-major; idx = first sample, count, stage, offset, length, codec, crc | per chunk | one step's whole row |
| `tiles.dat` + `tiles.idx` | **column tiles**: G columns × T samples, each column's T values contiguous; idx = column group, first sample, count, offset, length, codec, crc | when T samples have accumulated, and at stage end | a column's history |
| `summary.dat` | per stage, per column, f64: initial, final, min, max, step of min, step of max, over **every** engine step; a running copy for the current stage | running copy every few seconds; final at stage end | extents, case changes, combinations, extremes |
| `modal.json` | modal and response-spectrum stages' modes (today's `ModalStageResult`) | at the stage's end | modal views, spectrum combination |
| `log.jsonl` | warnings, errors, final status | as they happen | run log |

- **Channel table**: one entry per Carapace recorder in input order: index, kind (displacement, reaction, velocity, acceleration, end
  forces, beam loads, shell resultants, wall, floor…), target tags, points, components and labels, first column, width. Generic Carapace
  terms; no PySees layout in Carapace.
- **Sizes** chosen at start from C and a buffer budget (native default 512 MB, wasm 64 MB): row chunks ~8–16 MB
  (S = max(1, 16 MB / (C × bytes))); tiles G = 64 columns × T = budget / (C × bytes) samples, capped at 16,384. A history of n columns
  over N samples reads ⌈n/64⌉ × ⌈N/T⌉ tiles; the untiled tail comes from row chunks.
- **Precision**: values f32 by default, f64 on request (always for verification). Pseudo-time, load factor and summaries always f64, so
  "Case only" and combinations are full precision; f32 only affects what's drawn at a step.
- **Compression**: none by default; lz4 with byte shuffle per chunk/tile as an option, made the default only if measurements show it wins
  on write throughput and read latency.
- **Recording interval** (input feature, also in PySees' analysis blocks): per stage `record: { every: n }` or `{ dt }` for transient.
  Frames and tiles keep every n-th step plus each stage's first and last; summaries and `steps.dat` see every step, so peaks and
  convergence history aren't lost. Default every step.
- **Size** ≈ 2 × C × recorded samples × 4 bytes (f32): 200,000 columns × 2,000 samples ≈ 3.2 GB. The run menu shows the estimate before
  starting, with the quota or free disk it will use.
- Spec in Carapace `docs/results-store.md`; golden stores in its tests; a write/read benchmark.

## 2. Carapace side

- **Store module** (`carapace-input`'s `store`, built in Phase 1; a crate of its own only if the native writer threads need one): writer and
  sans-IO reader, no threads or I/O in the core; native and wasm adapters. PySees reads stores with its own TS reader
  (`lib/resultsStore/reader.ts`, byte ranges over OPFS or picked files), not the Rust reader through wasm: reads stay off the solver's worker
  and need no wasm instance; the Rust reader serves native tools and tests.
  - Writer core: `push(StepOutcome)` updates summaries and the step table and returns finished chunks/tiles to write; adapters do I/O.
  - Native adapter: solver → bounded channel → writer threads (pack, tile, compress, write; back-pressure on the solver when the disk
    falls behind). `--threads` covers both.
  - Wasm adapter: runs inline in the solver worker (no wasm threads), writing through a JS import backed by OPFS sync access handles.
    The session owns the writer, so step data never crosses into JS: the solver worker's `advance()` returns only the progress record.
  - Reader: `plan(query) → ranges`, `decode(query, bytes) → arrays` for frames, columns (with min/max-preserving decimation to a point
    budget), summaries, steps, modal. Exposed in the wasm bundle for the results worker, and natively for the CLI and Python.
- **`carapace version --json`**: `{ release, commit, dirty, schemaVersion, storeVersion, engineVersion, features }`.
- **`carapace run --store <dir> [--threads N] [--progress] [--precision f32|f64] [--compress none|lz4] <model|->`**: run with the adaptive
  slice budget (the wasm worker's `nextStepBudget`, moved into `RunOptions`), write the store, print progress records (§3) as JSON lines,
  read `cancel` on stdin. `run` without `--store` keeps its JSON report. `carapace store info|export-csv <dir>`.
- **Wasm session API**: `decodeInput(input, store: { write, flush })`, `advance(budget) → ProgressRecord`, `modalResults()` unchanged.
  `recorderSamples` / `bulkBatches` leave the wasm boundary (only tests read them, through the reader).
- **Transient step diagnostics**: `StepDiagnostic` (iterations, factorizations, cutbacks) for transient stages too (static only today).
- **Python**: `carapace.results.open(dir)` over the native reader.
- **Release workflow**: the wasm asset as today, plus the CLI (`parallel`, store) for `x86_64-unknown-linux-gnu`,
  `aarch64-unknown-linux-gnu`, `x86_64-pc-windows-msvc`, `aarch64-apple-darwin`, `x86_64-apple-darwin`, each with a `.sha256`, same tag.
- **Later, for concurrent segments (Phase 7)**: `header.initialHolds: [{ pattern, factor }]`.

## 3. Progress

What the engine knows each slice: stage and kind, steps taken and planned (`steps` on static and transient stages), pseudo-time and its
end (transient `steps × dt`; static load factor toward 1, or the arc-length parameter), and from `StepDiagnostic` the iterations,
factorizations and cutbacks.

- **Progress record** (Carapace; returned by wasm `advance`, printed by native `--progress` at most every 250 ms and at every stage
  start/end): `{ stageIndex, stageId, kind, step, stepsPlanned, pseudoTime, pseudoTimeEnd, loadFactor, iterations: { last, mean, max },
  factorizations, cutbacks, recordedSamples, elapsed, stepsPerSecond, rssBytes?, storeBytes, warnings }`, counts since the last record.
- **Time remaining**: per stage, remaining planned steps ÷ a rate weighted over the last ~30 s (good for transient, whose steps cost about
  the same; labelled approximate for nonlinear static); for the run, the remaining stages' planned steps at their kind's measured rate.
  Arc-length stages show steps and load factor only.
- **Progress panel** (non-modal, like Model › Tables; opened by Run and from the status bar):
  - stage list with status, a bar per stage, steps, time taken;
  - run bar, elapsed, time remaining, steps/s, threads, memory and store size;
  - convergence: iterations per step and cutbacks as a sparkline over the run (from `steps.dat`), warnings as they arrive;
  - live result: one channel plotted as it grows (default the top node's displacement; any plot channel), and **Show latest step**, which
    draws the deformed shape at the last committed sample;
  - Cancel; for native runs also Detach (the run goes on) and Open run folder.
- **Elsewhere**: a compact bar and time remaining in the status bar, the percentage in the tab title while hidden, a browser notification
  on finish or failure (Notifications API, asked once), and each run's state in the run list.
- A reopened or reattached run fills the panel from `steps.dat` and the manifest, then follows live records.

## 4. PySees side

- **Removed**: IndexedDB result blocks and everything built on them: `lib/resultsStorage/db.ts`, `workers/resultsStorageWorker.ts`,
  `resultsStorageClient.ts`, `StorageStream`, `recorderRows` on the write path, `types/resultsStorage.ts` block types, `clearAllRuns`. The
  results database is deleted on first load of the new version.
- **`workers/carapaceWorker.ts`**: decodes the input with an OPFS-backed store for `runs/<runId>/`, loops `advance`, posts progress
  records, writes `project.pysees.py` and `run.json` next to the store. No result data posted to the main thread.
- **`workers/resultsWorker.ts`**: opens a run's store over a `ByteSource` (OPFS, companion, picked folder), runs the wasm reader, maps
  Carapace channels onto `RunLayout` with the compile's `rowLayout` (today's `recorderRows` gather, at read time), and answers:
  `layout`, `timeline` / `cases`, `frame(step, { since? })` with chunk prefetch for playback, `columns(indices, { range?, maxPoints })`,
  `summary(stageId)`, `extents(range, kinds)`, `combo(pick)` (combination and envelope rows from summaries; spectrum combination from
  mode rows), `extremes(case, type)`, `modal()`. Buffers are transferred, not copied. `live` runs notify as the sample count grows.
- **`ResultsSource`** (main thread, `lib/results/`): a thin client of the results worker with the same caching role `StepFrameSource` has
  today (an LRU of recent frames for `peek` during playback). Callers move onto it: plots and channels, `ResultsDriver`,
  `ResultsDisplaySettings`, `AnalysisPanel`, `Reactions`, `ResultExtremaOverlay`, `useResultFrame`, section cuts, member detail.
- **Reads on summaries**:
  - `caseChange` = final − initial of the stage summary; combinations and envelopes read no frames.
  - autoscale `extents` = max(|min|, |max|) of summaries over the stages in range; a sub-range inside a stage scans that range in the
    worker.
  - `extremes` for raw columns from summaries (value, step). Derived quantities (wall piers, shell principal values, cut forces) are
    evaluated at the steps where a contributing column peaks, exact for one column and close otherwise; an "Exact (scan)" action scans in
    the worker with progress.
- **`ByteSource`s**: `OpfsSource` (browser runs), `CompanionSource` (data socket, batched ranges, live growth), `FilesSource`
  (`<input webkitdirectory>` or the File System Access API; `File.slice` reads lazily, so a multi-GB store opens without loading it).
- **Run list** (Results › Runs): browser runs (OPFS) and the companion's runs (label, project, started, duration, status, engine, size),
  with Open, Open with its project, Delete, Export folder (browser runs: save to disk with the File System Access API, or a zip), Open
  folder (native). Plus Open results folder… for a store copied from elsewhere. Storage use from `navigator.storage.estimate()`, a
  per-browser cap (default: keep the last 5 browser runs or 50% of quota, oldest deleted first, never one that is open), and
  `navigator.storage.persist()` requested on the first kept run. Opening a run whose input hash matches the current model's compiled input
  shows its results directly; otherwise Open with its project loads `project.pysees.py` (asking before replacing unsaved work).
- **Run menu**: Run (browser) and Run natively (threads, precision, recording interval per transient stage, size estimate against quota
  or disk, label). Last choices remembered per project (`display` directive).
- **Store results invalidation**: editing the model no longer deletes results (runs are kept); the shown run is marked stale when its
  input hash differs from the current model's, as views already need.
- **Provenance**: SHA-256 of the compiled input in `run.json` and the manifest, for both engines.
- **Unchanged**: `compileInputV1`, recorder plans and `rowLayout` (now applied at read time), the viewport layers, the combos UI, cut
  plans, plot channels.

## 5. Companion (`bridge/`, published as `pysees-mcp`)

Pairing, security, browser behaviour, lifecycle and implementation as llm plan §3 B: `127.0.0.1` only, port range, token in the `#pair=`
fragment, the tab's "Allow…?" prompt, `Origin` / `Host` checks, one paired tab, Chrome Local Network Access, Safari tested early, vitest
with both sides. Runner additions:

- **`hello` capabilities**: `{ roles, carapace: { release, commit, schemaVersion, storeVersion, threads, path } }` from
  `carapace version --json`. The tab offers Run natively only for a matching engine and says why otherwise.
- **Finding the binary**: `--carapace <path>`, `PYSEES_CARAPACE`, this platform's optional npm package (§7), `carapace` on `PATH`. A dev
  build (`release: null`) only with `--dev`.
- **Run folders**: `<root>/runs/<runId>/` (`--root`, default a `PySees` folder in Documents) with `input.json`, `project.pysees.py`,
  `run.json` (label, started, engine, input hash, pid and start time, status) and the store; spawns
  `carapace run --store . --threads N --progress input.json` there.
- **Control messages** (JSON, versioned): `runStart { project, threads, precision, label }` (input uploaded on the data socket) →
  `runAccepted { runId }`; `runCancel`; `runs()`; `runDelete`; `watch { runId }` → progress records and `appended { file, size }`;
  `unwatch`.
- **Data socket**: opened by the results worker with a one-time ticket; `read [{ file, offset, length }]` → one binary reply. Files limited
  to the run folder's store files (`realpath` checked). Megabytes never cross the tab's main thread.
- **Process ownership**: the child outlives the tab. Cancel writes `cancel\n` to stdin; not stopped in 10 s → killed (the store keeps what
  was committed). `--keep-alive` (default for the runner-only `npx pysees-mcp`) keeps children running if the companion exits; otherwise
  they are cancelled. On start the companion adopts live run folders (pid + start time) and marks dead unfinished ones `interrupted`.
- **Limits**: `--max-runs` concurrent (default 1, the rest queue), `--max-threads`, `--max-input`, a free-space check against the size
  estimate and a warning in progress records when space runs low. Only the resolved binary runs, with fixed arguments.

## 6. MCP bridge (llm plan)

Unchanged in scope, built on the companion. `run` takes `engine: 'browser' | 'native'` and returns once started for long runs, with
`run_status(runId)` for progress; result tools ask the results worker, so they use summaries (cheap extremes) and work on either engine's
runs. `status()` reports the runner and its engine version.

## 7. Phases

Each phase ships on its own; after Phase 1 every run uses the new store.

**Phase 1 status (2026-12-19, branches `results-store` in both repos):** built: the store writer/reader, wasm `attachStore` / store-mode
`advance`, `run --store`, `store info`, `version`, the recording interval, the OPFS writer in `carapaceWorker`, the store-backed results
worker, summaries for extents and case changes, the run list (keep 5, delete, reopen with its project, browser storage use), Open results
folder, File › Export input; IndexedDB results removed. Not yet: native writer threads, native release assets, transient step diagnostics
in the step records (iterations/retries are written, the dynamic stage's extra fields are not), Firefox/Safari checks, a quota error path
beyond the run failing with the browser's error, the large-run benchmark (Phase 2).

**Phases 2–5 status (2026-12-19):** built: benchmarks (`docs/results-store-benchmarks.md`: ~5% write cost, flat native memory,
millisecond reads; one model size, elastic only); progress records (wasm `progress()`, `run --progress`; transient stages now report
iterations), the progress UI (status bar, details with stages and convergence, tab title, finish notification); the companion
(`bridge/`, role runner: pairing, origin and token checks, run folders, queue, cancel, detach, adoption as `interrupted`, data socket) and the
tab side (Run natively, follow and detach, native runs in the run list, results over the data socket). Then (same day): Show latest step
in the progress panel (results views reopen a run each time it is shown); a reattached run's convergence history from `steps.dat`;
Results › Run options (precision, steps kept of time-history stages as a per-stage `run --record-every` list, native threads, a label;
saved in the `display` directive; size estimate against free browser storage and the companion's disk); dev builds matched by commit
(`carapace version` reports `commit` and `dirty`; the build script reruns on engine source changes); native parity test
(`lib/carapace/native.test.ts`, `CARAPACE_BIN`: every non-modal verification case, within 1e-6 of each channel's largest value; worst
seen 4e-8); native CLI assets (Linux x86-64, macOS arm64, Windows x86-64) in Carapace's `release.yml`, not yet exercised by a tag. Not yet:
a live result channel (a chosen history plotted as the run goes); npm packaging (`pysees-mcp` with platform binaries), `.mcpb`, signing;
Firefox/Safari; Phase 6 (MCP role) and 7.

1. **Store crate and browser runs on it.** Carapace: `carapace-store` (writer core, sans-IO reader, native and wasm adapters), store spec,
   wasm session API with the store, transient diagnostics, recording interval, `version`, `run --store`, `store info`, native release
   assets. PySees: OPFS-backed writer in `carapaceWorker`, `resultsWorker`, `ResultsSource` and every caller moved, summaries for case
   changes / extents / extremes, run list for browser runs with quota handling, IndexedDB result code removed, Results › Open results
   folder (so a native `carapace run --store` run made by hand opens too). Spike first (a week at most): OPFS sync access handles in
   Chrome, Firefox and Safari, write throughput against today's IndexedDB path, quota behaviour. Done when the verification cases, plots,
   combinations, cuts and extremes give the same results as today, and a large browser run plots and autoscales without scanning.
2. **Benchmarks and tuning.** `towerTemplate` at several sizes, browser and native: write throughput, solver slowdown, read latency (frame,
   10-column history, extents, a combination), size; settle chunk and tile sizes, lz4, f32 default.
3. **Progress.** Progress record, panel, status bar, title, notification, live channel and Show latest step, for browser runs.
4. **Companion with pairing** (role `runner`): `bridge/`, pairing, indicator, binary discovery, version handshake.
5. **Live native runs**: run folders, `runStart` / `watch` / data socket, `CompanionSource`, Run natively, progress, detach and reattach,
   native runs in the run list, adoption after a companion restart. Done when a long transient on a model the browser can't hold runs from
   the tab, survives closing and reopening the tab, and opens with its project from the run list.
6. **MCP role**: the llm plan's adapter and tools over the companion (its own phases), `engine` on `run`. Can start after Phase 4,
   alongside 5.
7. **Concurrent segments**: a sequence split at `reset` stages runs as several native processes (Carapace `initialHolds`), each writing a
   store; the reader presents them as one run (a multi-store manifest: stages in sequence order, sample offsets per segment). Open: a static
   stage that stops short of its target, and how a failed segment shows.

## 8. Distribution

- **npm**: `pysees-mcp` (one esbuild JS file) with optional dependencies `@pysees/carapace-<os>-<arch>` (release binary and checksum,
  esbuild's pattern), so `npx -y pysees-mcp` needs nothing else. Versions pinned to the bundled wasm's release.
- **Claude Desktop `.mcpb`**: as llm plan §3 B. Since pysees-mcp 0.1.2 the bundle carries the Carapace CLI for win32-x64, darwin-arm64
  and linux-x64 (`server/carapace/<platform>-<arch>/`, about 9 MB in all) and spawns it; installed and its Carapace checked in Claude Desktop on
  Windows, a native run through it not yet tried.
- **Signing**: test on clean macOS and Windows machines whether npm-installed binaries trip Gatekeeper, SmartScreen or Defender; sign and
  notarise the CLI in Carapace's release if they do.
- **By hand**: the release's CLI asset, `carapace run --store` anywhere, Results › Open results folder.

## 9. Testing

- **Store** (Carapace): golden stores; writer/reader round trip for every channel kind, both precisions, both codecs, native and wasm
  adapters writing identical bytes for the same run; a run killed mid-stage reads back its committed prefix; CRC corruption detected;
  summaries equal a brute-force pass over every step; the recording interval keeps first/last samples and full-rate summaries.
- **PySees reader**: golden stores through `resultsWorker`; the channel → `RunLayout` mapping equals today's `recorderRows` rows for the
  same run (a one-off comparison while both exist in the Phase 1 branch); decimation keeps min/max; combinations from summaries equal
  combinations from frames.
- **Verification**: `carapaceVsOpenSees.test.ts` reads Carapace results through the store (`--precision f64`), so the comparison covers
  the new path. `src/test/setupCarapace.ts` gives Node tests an in-memory `ByteSource`.
- **Native parity** (`nativeParity.test.ts`, when `CARAPACE_BIN` is set and in CI after fetching the asset): every verification case in
  wasm and natively at 1 and 8 threads; stores compared value by value. Thread count shouldn't matter (Carapace says results are
  bit-identical); wasm vs native isn't established (FMA, SIMD), so report the max relative difference first, then fix exact equality or
  an `RTOL`. The verification page stays generated from wasm.
- **Companion**: protocol tests with the tab side in-process; runner tests against a fake `carapace` (scripted progress and stores, slow
  writes, crash, ignored cancel, a process that outlives the companion).
- **Manual per release**: Chrome, Firefox, Safari on Linux, macOS, Windows: browser run and run list across a reload, quota cleanup,
  export a browser run and open it as a folder, pair, run natively, detach, reopen, cancel.
- `freshness.test.ts`: the native binary's `version --json` matches `build-info.json`.

## 10. Docs and AGENTS.md when implemented

- AGENTS.md: the Carapace pipeline paragraphs on recorders, `rowLayout`, the two workers and IndexedDB results are rewritten for the store,
  the results worker, `ResultsSource` and summaries; the run list; the engine choice and exact-version rule. Key Constraints: "Analysis
  runs on Carapace in the browser, or natively on the user's machine through the companion; no server compute."
- llm plan §3 B: pairing/transport text replaced by a pointer here.
- Carapace: `docs/results-store.md`; `docs/results-storage-indexeddb.md` marked superseded; `docs/native-api.md` (`version`,
  `run --store`, `--progress`, release assets); input format (`record`, `initialHolds`).
- Studio help: the run list, Run natively, installing the companion, opening a results folder.

## Open questions

- OPFS in Firefox and Safari: the spike (`docs/opfs-spike.md`) ran in Chrome only. Sync handles, live reads and quota there are still
  to be confirmed before the IndexedDB path is removed.
- Live reads of a browser run while it writes: answered for Chrome by the spike. The results worker reads through `getFile()` +
  `File.slice` (~1 ms a read) while the solver worker keeps its sync handles, and opens sync handles once the run is done. If Firefox or
  Safari don't allow it, reads go through the writer's worker instead.
- Tile height, chunk size, lz4 and the f32 default: Phase 2 measures them.
- Derived extremes at candidate steps: check on stud-wall and shell cases how often they differ from the exact scan.
- A long-lived `carapace` query process instead of byte serving, if some query needs computation the summaries don't cover.
- A companion on another machine on the user's network (bind address, TLS): out of scope; localhost only.
