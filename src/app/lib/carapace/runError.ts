/** Carapace's run errors as sentences: its error objects (`{ kind, step, node, … }`, JSON or thrown) with node indices given as the
 * model's node tags (`nodeTags[i]` is the tag of input node i). */
export function runErrorText(e: unknown, nodeTags: readonly number[] = [], stages: readonly string[] = []): string {
  let v: unknown = e
  if (v instanceof Error) v = v.message
  if (typeof v === 'string') { const t = v.replace(/^Error:\s*/, ''); try { v = JSON.parse(t) } catch { return t } }
  if (!v || typeof v !== 'object') return String(v)
  const o = v as Record<string, unknown>
  const inner = (o.error ?? o.cause ?? o.detail) as unknown
  const kind = String(o.kind ?? o.type ?? '')
  if (!kind && inner !== undefined) return runErrorText(inner, nodeTags, stages)
  const words = kind.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()
  const parts: string[] = []
  if (typeof o.node === 'number') parts.push(`node ${nodeTags[o.node] ?? `#${o.node}`}`)
  if (typeof o.dof === 'number') parts.push(`DOF ${o.dof + 1}`)
  if (typeof o.element === 'number') parts.push(`element #${o.element} of the input`)
  if (o.stage !== undefined) parts.push(`stage ${typeof o.stage === 'number' ? stages[o.stage] ?? o.stage : o.stage}`)
  if (typeof o.step === 'number') parts.push(`step ${o.step}`)
  for (const [k, x] of Object.entries(o)) if (!['kind', 'type', 'node', 'dof', 'element', 'stage', 'step'].includes(k) && (typeof x === 'string' || typeof x === 'number')) parts.push(`${k} ${x}`)
  const hint = kind === 'failedToConverge' ? ' Check supports and units (a mechanism or a modulus in the wrong units), or use more steps, another algorithm or a looser tolerance.'
    : kind === 'massOnConstrainedDof' ? ' Mass sits on a DOF a constraint moves (a rigid diaphragm slave): put it on the master node.'
    : kind === 'singular' || /singular/i.test(kind) ? ' The stiffness is singular: a node or DOF nothing restrains.' : ''
  return `${words ? words[0].toUpperCase() + words.slice(1) : 'Run failed'}${parts.length ? ` (${parts.join(', ')})` : ''}.${hint}`
}
