import type { ArgDef } from '@/app/types/schema'
import type { Model } from '@/app/types/model'
import { makeUnitContext } from '@/app/lib/units/units'
import { resolveQty } from '@/app/lib/units/quantities'

/** An argument as tools describe it: name, type, unit in model units, default, and what it chooses between. */
export interface ArgDoc { name: string; type: string; unit?: string; default?: unknown; example?: unknown; note?: string; required?: boolean; description?: string; length?: unknown; options?: string[]; then?: Record<string, ArgDoc[]>; args?: ArgDoc[] }

/** Describes an argument list for a model (units resolved against its base units and dimension). */
export function describeArgs(args: ArgDef[], model: Model, ctx: { usage?: 'stress-strain' | 'force-deformation' } = {}): ArgDoc[] {
  const u = makeUnitContext(model.config?.units), ndm = model.config?.ndm ?? 3
  const unit = (a: ArgDef): string | undefined => {
    if (!('qty' in a) || !a.qty) return undefined
    const tags = Array.isArray(a.qty) ? a.qty : [a.qty]
    const cats = tags.map((t, i) => resolveQty(t, { ndm, usage: ctx.usage, dof: i + 1 }, i)).map((c) => (c ? u.symbol(c) || c : '1'))
    return [...new Set(cats)].join(' | ') || undefined
  }
  // A dimensioned default (Steel02's Fy 50, E0 200000) is a form placeholder in no particular units: shown as an example, not a value in model units.
  const dflt = (a: ArgDef, v: unknown) => (v === undefined ? {} : unit(a) && unit(a) !== '1' ? { example: v, note: 'placeholder, not in model units' } : { default: v })
  const common = (a: ArgDef) => ({ ...(a.required ? { required: true } : {}), ...(a.description ? { description: a.description } : {}) })
  return args.map((a): ArgDoc => {
    switch (a.kind) {
      case 'int': case 'float': case 'str': return { name: a.name, type: a.kind === 'float' ? 'number' : a.kind === 'int' ? 'integer' : 'string', ...(unit(a) ? { unit: unit(a) } : {}), ...dflt(a, a.defaultValue), ...common(a) }
      case 'vec': return { name: a.name, type: 'number[]', length: a.length, ...(unit(a) ? { unit: unit(a) } : {}), ...(a.defaultValue ? dflt(a, a.defaultValue) : {}), ...common(a) }
      case 'idlist': return { name: a.name, type: 'integer[]', ...(a.defaultValue ? { default: a.defaultValue } : {}), ...common(a) }
      case 'flag': return { name: a.flag, type: 'flag', ...(a.args.length ? { args: describeArgs(a.args, model, ctx) } : {}), ...common(a) }
      case 'choice': return { name: a.name, type: 'choice', options: a.options, ...(a.defaultValue !== undefined ? { default: a.defaultValue } : {}), then: Object.fromEntries(a.options.filter((o) => a.yields[o]?.length).map((o) => [o, describeArgs(a.yields[o], model, ctx)])), ...common(a) }
    }
  })
}

/** Default values of an argument list (choices followed into their default option), as a values bag. */
export function argDefaults(args: ArgDef[], out: Record<string, unknown> = {}): Record<string, unknown> {
  for (const a of args) {
    if (a.kind === 'flag') { if (a.defaultValue) out[a.flag] = true; continue }
    if (a.defaultValue !== undefined && !(a.name in out)) out[a.name] = a.defaultValue
    if (a.kind === 'choice') { const pick = (out[a.name] as string | undefined) ?? a.defaultValue; if (pick && a.yields[pick]) argDefaults(a.yields[pick], out) }
  }
  return out
}

/** Required arguments missing from a values bag (choices followed into the chosen option). */
export function missingArgs(args: ArgDef[], values: Record<string, unknown>): string[] {
  const out: string[] = []
  for (const a of args) {
    if (a.kind === 'flag') continue
    const v = values[a.name]
    if (a.required && (v === undefined || v === null || v === '')) out.push(a.name)
    if (a.kind === 'choice') { const pick = (v as string | undefined) ?? a.defaultValue; if (pick && a.yields[pick]) out.push(...missingArgs(a.yields[pick], values)) }
  }
  return out
}
