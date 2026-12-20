import { useEffect, useState } from 'react'
import { StepFrameSource } from './stepFrames'
import { useAppStore } from '@/app/store/useAppStore'

// The panel and the scene both need the current run's source; share one instance per runId and `resultsEpoch` (bumped when a run is
// shown again: a run still being written has grown since its source opened).
let current: { key: string; promise: Promise<StepFrameSource | null> } | null = null

function sourceFor(runId: string, epoch: number): Promise<StepFrameSource | null> {
  const key = `${runId}#${epoch}`
  if (current?.key !== key) {
    const entry = { key, promise: StepFrameSource.open(runId) }
    current = entry
    // A run not stored yet is not remembered, so a later call retries.
    entry.promise.then((source) => { if (!source && current === entry) current = null }, () => { if (current === entry) current = null })
  }
  return current.promise
}

/** The run's step-frame source once its layout has loaded; null while loading or when `runId` is null/unknown. */
export function useResultsSource(runId: string | null): StepFrameSource | null {
  const [loaded, setLoaded] = useState<{ runId: string; source: StepFrameSource | null } | null>(null)
  const epoch = useAppStore((s) => s.resultsEpoch)
  useEffect(() => {
    if (!runId) return
    let live = true
    sourceFor(runId, epoch).then((source) => { if (live) setLoaded({ runId, source }) }).catch(() => { if (live) setLoaded({ runId, source: null }) })
    return () => { live = false }
  }, [runId, epoch])
  return loaded && loaded.runId === runId ? loaded.source : null
}
