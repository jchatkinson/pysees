// Every test file gets the Carapace wasm loaded, as the studio has before it opens (`withAutoMesh` calls it synchronously).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { initCarapaceWasmSync } from '@/app/lib/carapace/wasm'

initCarapaceWasmSync(readFileSync(join(process.cwd(), 'src/app/carapace/wasm/carapace_wasm_bg.wasm')))
