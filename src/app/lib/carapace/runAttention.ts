import { useEffect, useRef } from 'react'
import { useAppStore } from '@/app/store/useAppStore'
import { formatDuration, runFraction } from '@/app/lib/carapace/runProgress'

export const percent = (f: number | null) => (f === null ? '' : `${Math.floor(f * 100)}%`)

/** While a run goes on: its percent in the tab title when the tab is hidden; a notification when it ends while hidden (permission
 * is asked when a run starts, once). */
export function useRunAttention() {
  const run = useAppStore((s) => s.carapaceRun)
  const baseTitle = useRef<string | null>(null)
  const previous = useRef(run.status)
  useEffect(() => {
    if (baseTitle.current === null) baseTitle.current = document.title
    const base = baseTitle.current
    const f = run.status === 'running' && run.progress ? runFraction(run.progress) : null
    const apply = () => { document.title = f !== null && document.hidden ? `(${percent(f)}) ${base}` : base }
    apply()
    document.addEventListener('visibilitychange', apply)
    return () => document.removeEventListener('visibilitychange', apply)
  }, [run.status, run.progress])
  useEffect(() => {
    const was = previous.current
    previous.current = run.status
    if (was !== 'running' || run.status === 'running') return
    if (!document.hidden || typeof Notification === 'undefined' || Notification.permission !== 'granted') return
    const body = run.status === 'done' ? `Finished in ${formatDuration(run.progress?.record?.elapsed ?? 0)}.` : run.status === 'cancelled' ? 'Cancelled.' : `Failed: ${run.error ?? ''}`
    new Notification('PySees run', { body, tag: 'pysees-run' })
  }, [run.status, run.progress, run.error])
}

/** Asks for notification permission once, from the Run click (a user gesture). */
export function askRunNotifications() {
  if (typeof Notification === 'undefined' || Notification.permission !== 'default') return
  try { if (localStorage.getItem('pysees.askedNotifications')) return; localStorage.setItem('pysees.askedNotifications', '1') } catch { /* no storage */ }
  void Notification.requestPermission()
}
