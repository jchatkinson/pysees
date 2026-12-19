# OPFS results-store spike

Phase 1's spike for `docs/native-run-and-bridge-plan.md`: can browser runs write the planned results store to OPFS, and how does it
compare with today's IndexedDB path? Run 2026-12-19. Code: `spikes/opfs-store/` (a static page and a classic worker, no build).

## How to run it

```bash
python3 -m http.server 8765 --bind 127.0.0.1 -d spikes/opfs-store
```

Open `http://localhost:8765/?auto=1` (add `&columns=100000&steps=1000` for the larger case), wait for "Done", then **Copy results**.
**Delete spike data** removes the OPFS files and the IndexedDB database it made.

What it does, in workers:

- **Features**: OPFS, sync access handles in each mode (`readwrite`, `read-only`, `readwrite-unsafe`), two handles on one file, quota.
- **Live read**: a writer pauses partway through a run while holding its sync handles. Another worker then tries `getFile()` + `slice`,
  and a sync handle in each mode. This is done once with the writer on a default handle and once on `readwrite-unsafe`.
- **OPFS write**: the planned layout in JS: f32 row chunks (~16 MB), 64-column tiles, per-column summaries over every step, a step
  table, one flush at the end.
- **OPFS read**: random frames (sync handle and `File.slice`), sequential playback, a 10-column history from the tiles, extents from the
  summary, and a check that tile values equal frame values.
- **IndexedDB write and read**: today's path (f64 rows in ~1 MB blocks, posted to a storage worker, relaxed-durability puts,
  `blockTimes`), with its frame lookup, column scan (`queryColumns`) and full extents scan (`queryRunExtents`).

Synthetic data (smooth sines per column) stands in for the solver; its generation time is measured and taken out of the writer numbers.

## Results: Chrome 159, Windows (16 threads, 32 GB)

| | 20,000 columns × 2,000 steps | 100,000 columns × 1,000 steps |
|---|---|---|
| Data written | OPFS 306 MB (f32 frames + tiles), IDB 305 MB (f64 rows) | OPFS 767 MB, IDB 763 MB |
| OPFS writer per step, all included | 0.71 ms | 1.95 ms |
| ↳ summaries / transpose / writes / final flush | 131 / 212 / 117 / 919 ms total | 217 / 483 / 504 / 719 ms total |
| **Frame, random** | OPFS 0.022 ms (sync), 0.97 ms (`File.slice`); IDB 1.75 ms | OPFS 0.064 ms, 1.15 ms; IDB 2.0 ms |
| Playback, sequential | 61,700 frames/s | 20,300 frames/s |
| **10-column history** | OPFS 0.8 ms (78 KB read); IDB 445 ms (every block) | OPFS 3.8 ms (39 KB); IDB 955 ms |
| **Extents** | OPFS 3.9 ms (summary); IDB 509 ms (scan) | OPFS 7.5 ms; IDB 1,073 ms |
| Tiles equal frames | yes | yes |

Features: OPFS, sync handles in all three modes, and `storage.estimate()` (10 GB quota offered) are all available. A second default
handle on an open file fails with `NoModificationAllowedError`, as specified.

Live reads while a writer holds its files:

| Reader tries | Writer on default handle | Writer on `readwrite-unsafe` |
|---|---|---|
| `getFile()` + `slice` | **works**, and sees data written but not yet flushed (1,048,000 bytes = the 262 rows written) | works |
| sync handle, default or `read-only` | `NoModificationAllowedError` | `NoModificationAllowedError` |
| sync handle, `readwrite-unsafe` | `NoModificationAllowedError` | **works** |

## What it shows

- **Reads are the win, by two to three orders of magnitude.** Histories and extents go from a full scan (0.4–1 s here, growing with the
  run) to a few milliseconds that grow only with what is read. A frame is ~80× faster through a sync handle. `File.slice` is ~1 ms, about
  what IndexedDB gives today.
- **Writing isn't the bottleneck.** 0.7–2 ms per step at 20k–100k columns, in plain JS. A nonlinear step on a model that size costs far
  more. Transposing tiles and updating summaries are the main CPU parts and should be cheaper in Rust. The one large item is the final
  `flush()` (0.7–0.9 s): the real writer should flush at stage ends, not per chunk.
- **The write-throughput comparison with IndexedDB isn't like for like.** IndexedDB commits in the storage worker while the writer is
  still generating data, so its "writer time" understates its cost. The writer times above are not a reason to prefer either path.
- **Live reads in the browser: answered for Chrome.** The results worker can read a running store through `getFile()` + `File.slice` while
  the solver worker keeps its sync handles. It needs no message relay through the writer, no per-stage files and no `readwrite-unsafe`. The
  catch is ~1 ms per read, versus ~0.02–0.06 ms for a sync handle. So during a run the results worker uses `File.slice`, and after the run
  it opens sync handles.
- **Disk use doubles for the same precision.** Frames plus tiles at f32 take the same space as today's f64 rows. At f64 they would take
  twice as much. This is the cost of fast histories; the recording interval is what controls it.

## Still open

- **Firefox and Safari.** They haven't been run yet. Firefox (111+) and Safari (16.4+) are believed to support sync access handles, but
  whether `getFile()` sees another worker's unflushed writes, and how much quota each grants, needs the page run there. Run it as above
  and add the copied results to this doc.
- **A slow disk.** These numbers are from one machine with a fast disk.
- **Compression.** lz4 isn't tried yet (plan Phase 2).
- **Running beside a real solver.** The spike generates synthetic data; real interference between the solver and the writer, including
  wasm memory, comes with the Rust writer.

## Decision

The planned store works in Chrome as designed, and it's much faster to read than today's path at every size tried. Live reads go through
`File.slice`. Proceed with Phase 1, subject to the Firefox and Safari runs not showing a blocker. If one does, the fallback for a run in
progress is to send reads through the writer's worker.
