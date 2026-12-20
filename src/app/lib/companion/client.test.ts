import { describe, expect, it } from 'vitest'
import buildInfo from '@/app/carapace/wasm/build-info.json'
import { engineMismatch } from './client'
import type { CompanionInfo } from './protocol'

const info = (carapace: Partial<NonNullable<CompanionInfo['carapace']>> | null): CompanionInfo => ({
  name: 'pysees-mcp', version: '0', protocol: 1, roles: ['runner'], root: '/r', cores: 8, maxRuns: 1,
  carapace: carapace && { path: '/c', release: null, commit: null, engineVersion: '0', storeVersion: 1, features: ['store'], ...carapace },
})

describe('engine match', () => {
  const wasm = buildInfo as { release: string | null; commit: string | null }
  it('needs the bundled wasm’s release, or for development builds its commit', () => {
    expect(engineMismatch(null)).toMatch(/No companion/)
    expect(engineMismatch(info(null))).toBeTruthy()
    if (wasm.release) {
      expect(engineMismatch(info({ release: wasm.release }))).toBeNull()
      expect(engineMismatch(info({ release: 'v0.0.0' }))).toMatch(/needs/)
    } else {
      expect(engineMismatch(info({ commit: wasm.commit }))).toBeNull()
      expect(engineMismatch(info({ commit: 'f'.repeat(40) }))).toMatch(/Rebuild/)
      expect(engineMismatch(info({ release: 'v1.0.0' }))).toMatch(/development/)
      expect(engineMismatch(info({ commit: wasm.commit, storeVersion: 2 }))).toMatch(/store version/)
    }
  })
})
