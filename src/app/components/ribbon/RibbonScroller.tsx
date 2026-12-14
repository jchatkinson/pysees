import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/app/lib/utils'

/** Pixels per frame an edge button scrolls while hovered. */
const HOVER_SPEED = 9

/**
 * The ribbon's row of groups when it is wider than the window: no native scrollbar, but a slim position bar along the bottom (while the
 * pointer is over the ribbon) and a chevron at each edge with more beyond it, which scrolls while hovered (a click jumps most of a width).
 * The wheel scrolls it sideways.
 */
export function RibbonScroller({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [s, setS] = useState({ left: false, right: false, at: 0, size: 1 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => {
      const max = el.scrollWidth - el.clientWidth
      const next = { left: el.scrollLeft > 1, right: el.scrollLeft < max - 1, at: el.scrollLeft / el.scrollWidth, size: el.clientWidth / el.scrollWidth }
      setS((p) => (p.left === next.left && p.right === next.right && Math.abs(p.at - next.at) < 1e-4 && Math.abs(p.size - next.size) < 1e-4 ? p : next))
    }
    const wheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
      el.scrollLeft += e.deltaY
      e.preventDefault()
    }
    const ro = new ResizeObserver(update)
    ro.observe(el)
    for (const c of Array.from(el.children)) ro.observe(c)
    el.addEventListener('scroll', update, { passive: true })
    el.addEventListener('wheel', wheel, { passive: false })
    update()
    return () => { ro.disconnect(); el.removeEventListener('scroll', update); el.removeEventListener('wheel', wheel) }
  }, [children])

  return (
    <div className="group/scroll relative min-w-0">
      <div ref={ref} className="flex items-stretch overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">{children}</div>
      {s.left && <EdgeButton target={ref} dir={-1} />}
      {s.right && <EdgeButton target={ref} dir={1} />}
      {(s.left || s.right) && <div className="pointer-events-none absolute bottom-0 h-[3px] rounded-full bg-foreground/25 opacity-0 transition-opacity group-hover/scroll:opacity-100" style={{ left: `${s.at * 100}%`, width: `${s.size * 100}%` }} />}
    </div>
  )
}

/** A chevron at one edge of the scroller: hovering it scrolls toward that edge each frame until the pointer leaves; a click jumps most of a width. */
function EdgeButton({ target, dir }: { target: RefObject<HTMLDivElement | null>; dir: -1 | 1 }) {
  const frame = useRef(0)
  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  const glide = () => {
    cancelAnimationFrame(frame.current)
    const step = () => { const el = target.current; if (!el) return; el.scrollLeft += dir * HOVER_SPEED; frame.current = requestAnimationFrame(step) }
    frame.current = requestAnimationFrame(step)
  }
  const stop = () => cancelAnimationFrame(frame.current)
  const jump = () => { const el = target.current; if (el) el.scrollBy({ left: dir * el.clientWidth * 0.7, behavior: 'smooth' }) }
  return (
    <button type="button" tabIndex={-1} aria-label={dir < 0 ? 'Scroll toolbar left' : 'Scroll toolbar right'}
      className={cn('absolute inset-y-0 z-10 flex w-6 items-center justify-center text-muted-foreground hover:text-foreground', dir < 0 ? 'left-0 bg-gradient-to-r' : 'right-0 bg-gradient-to-l', 'from-background via-background/90 to-transparent')}
      onPointerEnter={glide} onPointerLeave={stop} onClick={jump}>
      {dir < 0 ? <ChevronLeft className="size-4" /> : <ChevronRight className="size-4" />}
    </button>
  )
}
