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

describe('update notice', () => {
  it('compares versions numerically', async () => {
    const { older, updateNotice } = await import('./latest')
    expect(older('0.1.9', '0.1.10')).toBe(true)
    expect(older('0.2.0', '0.1.10')).toBe(false)
    expect(older('0.1.1', '0.1.1')).toBe(false)
    expect(updateNotice('0.1.1', '0.1.2')).toMatch(/0\.1\.2 is available/)
    expect(updateNotice('0.1.2', '0.1.2')).toBeNull()
    expect(updateNotice(undefined, '0.1.2')).toBeNull()
  })
})
