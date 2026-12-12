import * as carapace from '@/app/carapace/wasm/carapace_wasm.js'

type Wasm = typeof carapace

let ready = false
let wasmModule: Promise<Wasm> | null = null
/** The Carapace wasm on the main thread (area meshing, material preview, building expansion); analysis runs in a worker instead. The
 * studio awaits it before it opens (`App.tsx`), so the synchronous `carapaceWasmSync` works from then on. */
export function loadCarapaceWasm(): Promise<Wasm> {
  wasmModule ??= carapace.default().then(() => { ready = true; return carapace })
  return wasmModule
}

/** Loads the wasm from its bytes (tests, Node). */
export function initCarapaceWasmSync(module: BufferSource) {
  if (!ready) { carapace.initSync({ module }); ready = true }
  return carapace
}

/** The loaded wasm, for code that must stay synchronous (`withAutoMesh`). */
export function carapaceWasmSync(): Wasm {
  if (!ready) throw new Error('The Carapace wasm is not loaded yet (await loadCarapaceWasm() first).')
  return carapace
}
