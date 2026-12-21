import { useEffect, useMemo, useState } from 'react'
import { useThree } from '@react-three/fiber'
import { useAppStore } from '@/app/store/useAppStore'
import { useSceneStyle } from '@/app/lib/useSceneStyle'
import { queryNonlinearity } from '@/app/lib/resultsStorage/resultsStorageClient'
import { BufferLines } from './BufferLines'
import type { DisplayBuffers } from './displayBuffers'
import type { SceneIndex } from './sceneIndex'

const WIDTH_PX = 4

/** High diagnostics: the deformed members off their elastic branch at the shown step, drawn over the deformed shape in their regime's
 * colour (one batched line set per regime). */
export function NonlinearityLayer({ index, buffers }: { index: SceneIndex; buffers: DisplayBuffers }) {
  const runId = useAppStore((s) => s.resultsView.runId)
  const step = useAppStore((s) => s.resultsView.step)
  const invalidate = useThree((s) => s.invalidate)
  const { colors } = useSceneStyle()
  const regimeColor = ['', colors.hardening, colors.flat, colors.softening]
  const [state, setState] = useState<{ tags: number[]; regimes: number[] } | null>(null)
  useEffect(() => {
    if (!runId) return
    let live = true
    const t = setTimeout(() => queryNonlinearity(runId, step).then((r) => { if (live) { setState(r.state ? { tags: r.state.tags, regimes: r.state.tagRegimes } : null); invalidate() } }).catch(() => {}), 60)
    return () => { live = false; clearTimeout(t) }
  }, [runId, step, invalidate])
  const byRegime = useMemo(() => {
    if (!state) return []
    const at = new Map(index.elementIds.map((id, i) => [id, i]))
    const lists: number[][] = [[], [], [], []]
    state.tags.forEach((tag, k) => {
      const i = at.get(tag), regime = state.regimes[k]
      if (i === undefined || !lists[regime]) return
      for (let s = index.elementSegmentStart[i]; s < index.elementSegmentStart[i + 1]; s++) lists[regime].push(s)
    })
    return lists.map((l) => Uint32Array.from(l))
  }, [state, index])
  return (
    <>
      {byRegime.map((segments, regime) => (regime > 0 && segments.length > 0
        ? <BufferLines key={`${regime}:${segments.length}:${segments[0]}`} positions={buffers.deformedSegments} segments={segments} color={regimeColor[regime]} widthPx={WIDTH_PX} isActive={() => buffers.active} getVersion={() => buffers.version} />
        : null))}
    </>
  )
}
