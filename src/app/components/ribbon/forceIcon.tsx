import { forwardRef } from 'react'
import type { LucideIcon, LucideProps } from 'lucide-react'

/** A member force's symbol as a ribbon icon: its letter, with the local axis as a subscript (P, V2, V3, T, M2, M3). */
export function forceIcon(letter: string, axis = ''): LucideIcon {
  const Icon = forwardRef<SVGSVGElement, LucideProps>(({ className }, ref) => (
    <svg ref={ref} viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <text x="12" y="18.5" textAnchor="middle" fontSize="20" fontWeight="600">{letter}{axis && <tspan dy="4" fontSize="14">{axis}</tspan>}</text>
    </svg>
  ))
  Icon.displayName = `ForceIcon${letter}${axis}`
  return Icon as LucideIcon
}
