import type { ComponentProps } from 'react'
import { cn } from '@/app/lib/utils'
import { Input } from '@/app/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupText } from '@/app/components/ui/input-group'
import type { Category, UnitContext } from '@/app/lib/units/units'

/** A text field for a quantity typed in display units, the unit shown inside it as the schema forms show it (nothing extra in a unitless
 * model, or with no category). `unit` overrides the shown text (e.g. `°`). The caller converts with `toDisplay` / `parse`. */
export function UnitInput({ units, cat, unit, className, ...props }: { units: UnitContext; cat?: Category | null; unit?: string } & ComponentProps<'input'>) {
  const sym = unit ?? (cat && units.active ? units.symbol(cat) : '')
  if (!sym) return <Input className={cn('h-6 text-xs', className)} {...props} />
  return (
    <InputGroup className={cn('h-6', className)}>
      <InputGroupInput className="h-6 text-xs" inputMode="decimal" {...props} />
      <InputGroupAddon align="inline-end"><InputGroupText className="text-[10px]">{sym}</InputGroupText></InputGroupAddon>
    </InputGroup>
  )
}
