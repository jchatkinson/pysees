# Results store benchmarks (plan Phase 2)

Measured 2026-12-19 on the dev machine (WSL2, 8 cores), Carapace `44094ce` (dev build), Node 22 for wasm.

Model: the 3D frame template, 12 stories, 4 × 4 bays, its whole analysis (modal, gravity, earthquake cut to 1000 steps, reset,
gravity, pushover), whole-model recorders with velocities and accelerations: **16,800 columns, 1,115 recorded samples**. Rerun with:

```bash
PERF=1 DUMP=frame12.json npx vitest run src/app/lib/perf/store.perf.test.ts --silent=false
```

```bash
carapace run --store out frame12.json
```

## Writing

| Run | Time | Results | Peak memory |
|---|---|---|---|
| wasm, samples gathered into rows (the old path, before any IndexedDB write) | 18.9 s | 143 MB as f64 rows | — |
| wasm, store f32 | 20.0 s | 147 MB | — |
| wasm, store f64 | 20.3 s | ~290 MB | — |
| native, `run` (JSON report) | 14.1 s | report in memory | 1.13 GB |
| native, `run --store` f32 | 14.8 s | 147 MB on disk | 148 MB |
| native, `run --store` f32, `--threads 0` | 14.2 s | 147 MB | 152 MB |
| native, `run --store --record-every 4` | 13.9 s | 40 MB | — |

- The store costs about 5% of the solve, in wasm and natively. The old path's IndexedDB writes (`docs/opfs-spike.md`) are not in the
  first row, so the store is cheaper than what it replaced.
- Natively, the store keeps memory flat: the JSON report held every sample (1.1 GB); the store writer holds its buffer only.
- Size is about 2 × columns × samples × 4 bytes in f32 (frames and tiles both hold every value): `frames.dat` and `tiles.dat` 75 MB
  each, summaries 3 MB, the rest under 0.2 MB.
- Threads barely matter on this elastic frame (assembly and the solve are small per step); a nonlinear model is still to measure.

## Reading (wasm store, f32, from memory)

| Read | Time |
|---|---|
| one step's block | 1.1 ms |
| 10-column history over the run | 6.1 ms |
| extents, whole run (summaries) | 2.3 ms |
| extents, half the earthquake stage (scan of frames) | 94 ms |
| a case change (stage ends from the summary) | 0.3 ms |

From OPFS, the spike measured about 1 ms more per read (`File.slice`).

## Decisions

- **f32 by default** stays: half the size, no measurable write cost difference, summaries and pseudo-time stay f64.
- **Chunk and tile sizes** stay (8 MB chunks, 64-column tiles, tiles up to 16,384 samples): every read but a partial-stage scan is a few
  milliseconds.
- **Compression (lz4)**: not measured yet. Frames and tiles doubling the size is the cost to beat; worth measuring on a nonlinear model.
- **Partial-stage extents** scan frames (94 ms here, linear in the range): fine for now; scanning tiles of only the needed columns would
  be the fix if it shows up.

Not measured: a larger model (towerTemplate with shells), a nonlinear model, the browser end to end through OPFS.
