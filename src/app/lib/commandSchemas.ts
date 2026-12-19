import type { AnalysisCommand } from '@/app/types/analysisCommands'
import type { Model, ModelEntityKind } from '@/app/types/model'
import type { ArgDef, ArgLen, SchemaContext } from '@/app/types/schema'
import { GENERATED_COMMAND_SCHEMAS } from '@/app/generated/commandSchemas.generated'
import type { GeneratedArgDef } from '@/app/generated/commandSchemas.generated'
import { domainForFn, PATTERN_CHILD_FNS, SECTION_CHILD_FNS, type CommandDomain } from '@/app/lib/commandDomain'
import type { ModelWrite } from '@/app/lib/modelWrite'
import { orientProblem } from '@/app/lib/orient'
import { isStudWall } from '@/app/lib/studWalls'
import { encodeArgs } from '@/app/lib/commands/grammar'
import { elementArgs, elementByType, elementNodeCount, isShell } from '@/app/lib/commands/tables'
import { pyLiteral } from '@/app/lib/commands/print'
import { ELE_LOAD_TYPES, eleLoadKind, wallLoadArgs, wallLoadSpec } from '@/app/lib/shells'
import { tagQuantities, USAGE_KEY, type MaterialUsage } from '@/app/lib/units/quantities'

export type SchemaResult =
  | { target: 'model'; write: ModelWrite }
  | { target: 'analysis'; command: AnalysisCommand }

export interface CommandSchema {
  cmd: string
  fn: string
  label: string
  domain: CommandDomain
  description?: string
  ndmFilter?: number[]
  args: ArgDef[]
  optional: ArgDef[]
  /** Only ever insertable as a child of a Fiber Section ('section') or a Pattern ('pattern'); hidden from the main add-command list. */
  childOnly?: 'section' | 'pattern'
  create: (values: Record<string, unknown>, model: Model, existingId?: number) => SchemaResult
}

function num(v: unknown, fallback = 0) {
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

function nums(v: unknown) {
  return Array.isArray(v) ? v.map((x) => num(x)) : []
}

function ints(v: unknown) {
  return nums(v).map((x) => Math.trunc(x))
}

/** Element args that are tags, not magnitudes. */
const INT_ARGS = new Set(['matTag', 'transfTag', 'integrationTag', 'secTag'])

function titleCase(s: string) {
  return s.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()).trim()
}

function vec(name: string, label: string, length: number | 'ndm' | 'ndf', defaultValue: number[]): ArgDef {
  return { kind: 'vec', name, label, length, defaultValue }
}

function genericArgToken(arg: ArgDef): string {
  if (arg.kind === 'flag') return `[${arg.flag}]`
  return arg.name
}

/**
 * A schema-shape signature like `beamIntegration(type, *args)` rather than one
 * concrete overload's literal args — used as the search-result subtitle since a
 * single overload (e.g. the 'CompositeSimpson' args) would be misleading for a
 * command whose args vary by the chosen type/`choice` arg.
 */
function genericSignature(fn: string, args: ArgDef[], optional: ArgDef[]): string {
  const parts: string[] = []
  let branched = false
  for (const arg of args) {
    parts.push(genericArgToken(arg))
    if (arg.kind === 'choice' && Object.values(arg.yields).some((sub) => sub.length > 0)) {
      branched = true
      break
    }
  }
  if (branched) {
    parts.push('*args')
  } else {
    for (const arg of optional) parts.push(`[${genericArgToken(arg)}]`)
  }
  return `${fn}(${parts.join(', ')})`
}

// ─── V1 (hand-curated) model schemas: node / fix / mass / element ────────────

function nodeArgsFromGenerated(): ArgDef[] {
  return [vec('coords', 'Coordinates', 'ndm', [0, 0, 0])]
}

function fixArgsFromGenerated(): ArgDef[] {
  return [{ kind: 'idlist', name: 'nodeId', label: 'Node ID(s)' }, vec('dofs', 'DOF Fix Flags (0/1)', 'ndf', [1, 1, 1, 0, 0, 0])]
}

function massArgs(): ArgDef[] {
  return [{ kind: 'idlist', name: 'nodeId', label: 'Node ID(s)' }, vec('values', 'Mass Values', 'ndf', [0, 0, 0, 0, 0, 0])]
}

function elementArgsFromGenerated(): ArgDef[] {
  return [
    { kind: 'choice', name: 'eleType', label: 'Element Type', options: ['Truss', 'ElasticBeamColumn', 'ElasticTimoshenkoBeamColumn', 'DispBeamColumn', 'ShellMITC4', 'ShellDKGT', 'ASDShellT3', 'zeroLength', 'zeroLengthSection', 'FiberWall'], defaultValue: 'Truss', yields: {
      Truss: [
        { kind: 'vec', name: 'nodes', label: 'Node IDs', length: 2, defaultValue: [1, 2], nodeSync: true },
        { kind: 'float', name: 'A', label: 'Area (A)', defaultValue: 1, required: true },
        { kind: 'int', name: 'matTag', label: 'Material Tag', required: true },
      ],
      ElasticBeamColumn: [
        { kind: 'vec', name: 'nodes', label: 'Node IDs', length: 2, defaultValue: [1, 2], nodeSync: true },
        { kind: 'float', name: 'A', label: 'Area (A)', defaultValue: 1, required: true },
        { kind: 'float', name: 'E', label: "Young's Modulus (E)", defaultValue: 1, required: true },
        { kind: 'float', name: 'G', label: 'Shear Modulus (G)', defaultValue: 1, required: true, ndm: 3 },
        { kind: 'float', name: 'J', label: 'Torsional Constant (J)', defaultValue: 1, required: true, ndm: 3 },
        { kind: 'float', name: 'Iy', label: 'Moment of Inertia (Iy)', defaultValue: 1, required: true, ndm: 3 },
        { kind: 'float', name: 'Iz', label: 'Moment of Inertia (Iz)', defaultValue: 1, required: true },
        { kind: 'int', name: 'transfTag', label: 'Transformation Tag', required: true },
        { kind: 'flag', flag: '-mass', args: [{ kind: 'float', name: 'mass', label: 'Mass per unit length' }] },
        { kind: 'flag', flag: '-release', ndm: 2, args: [{ kind: 'int', name: 'release', label: 'Moment release', description: '0 none, 1 end i, 2 end j, 3 both ends (pinned).' }] },
        { kind: 'flag', flag: '-releasez', ndm: 3, args: [{ kind: 'int', name: 'releasez', label: 'Moment release about local z', description: '0 none, 1 end i, 2 end j, 3 both ends.' }] },
        { kind: 'flag', flag: '-releasey', ndm: 3, args: [{ kind: 'int', name: 'releasey', label: 'Moment release about local y', description: '0 none, 1 end i, 2 end j, 3 both ends.' }] },
      ],
      ElasticTimoshenkoBeamColumn: [
        { kind: 'vec', name: 'nodes', label: 'Node IDs', length: 2, defaultValue: [1, 2], nodeSync: true },
        { kind: 'float', name: 'E', label: "Young's Modulus (E)", defaultValue: 1, required: true },
        { kind: 'float', name: 'G', label: 'Shear Modulus (G)', defaultValue: 1, required: true },
        { kind: 'float', name: 'A', label: 'Area (A)', defaultValue: 1, required: true },
        { kind: 'float', name: 'J', label: 'Torsional Constant (J)', defaultValue: 1, required: true, ndm: 3 },
        { kind: 'float', name: 'Iy', label: 'Moment of Inertia (Iy)', defaultValue: 1, required: true, ndm: 3 },
        { kind: 'float', name: 'Iz', label: 'Moment of Inertia (Iz)', defaultValue: 1, required: true },
        { kind: 'float', name: 'Avy', label: 'Shear Area along local y (Avy)', defaultValue: 1, required: true },
        { kind: 'float', name: 'Avz', label: 'Shear Area along local z (Avz)', defaultValue: 1, required: true, ndm: 3 },
        { kind: 'int', name: 'transfTag', label: 'Transformation Tag', required: true, description: 'Only its local axes are used: OpenSees\' Timoshenko beam ignores PDelta/Corotational geometry and joint offsets.' },
        { kind: 'flag', flag: '-mass', args: [{ kind: 'float', name: 'mass', label: 'Mass per unit length' }] },
        { kind: 'flag', flag: '-geomNonlinear', label: 'P-Delta stiffness (-geomNonlinear)', defaultValue: false, args: [] },
      ],
      DispBeamColumn: [
        { kind: 'vec', name: 'nodes', label: 'Node IDs', length: 2, defaultValue: [1, 2], nodeSync: true },
        { kind: 'int', name: 'transfTag', label: 'Transformation Tag', required: true },
        { kind: 'int', name: 'integrationTag', label: 'Beam Integration Tag', required: true },
        { kind: 'flag', flag: '-mass', args: [{ kind: 'float', name: 'mass', label: 'Mass per unit length' }] },
      ],
      ShellMITC4: [
        { kind: 'vec', name: 'nodes', label: 'Node IDs (counter-clockwise, normal by the right-hand rule)', length: 4, defaultValue: [1, 2, 3, 4], nodeSync: true },
        { kind: 'int', name: 'secTag', label: 'Section Tag', required: true, description: 'An ElasticMembranePlateSection. Shells need a 3D model.' },
      ],
      ShellDKGT: [
        { kind: 'vec', name: 'nodes', label: 'Node IDs (counter-clockwise, normal by the right-hand rule)', length: 3, defaultValue: [1, 2, 3], nodeSync: true },
        { kind: 'int', name: 'secTag', label: 'Section Tag', required: true, description: 'An ElasticMembranePlateSection. Shells need a 3D model.' },
      ],
      ASDShellT3: [
        { kind: 'vec', name: 'nodes', label: 'Node IDs (counter-clockwise, normal by the right-hand rule)', length: 3, defaultValue: [1, 2, 3], nodeSync: true },
        { kind: 'int', name: 'secTag', label: 'Section Tag', required: true, description: 'An ElasticMembranePlateSection. Shells need a 3D model. Unlike ShellDKGT, this triangle has transverse shear (MITC3).' },
        { kind: 'flag', flag: '-reducedIntegration', label: 'Reduced integration (-reducedIntegration)', defaultValue: false, description: 'One point with a drilling stabilization, as OpenSees. The default full integration is more accurate; use this only to match an existing model.', args: [] },
        { kind: 'flag', flag: '-local', label: 'Local x axis (-local)', defaultValue: false, description: 'A vector projected onto the shell plane as local x (the axes of the recorded resultants). Without it, local x is the edge from node 1 to node 2.', args: [
          { kind: 'vec', name: 'local', label: 'x1 x2 x3', length: 3, defaultValue: [1, 0, 0] },
        ] },
      ],
      zeroLength: [
        { kind: 'vec', name: 'nodes', label: 'Node IDs', length: 2, defaultValue: [1, 2], nodeSync: true },
        { kind: 'vec', name: 'mat', label: 'Material tags (-mat)', length: 'dynamic', defaultValue: [1] },
        { kind: 'vec', name: 'dir', label: 'Directions (-dir): 1 ux, 2 uy, 3 rz (3D: 4 rx, 5 ry, 6 rz)', length: 'dynamic', defaultValue: [1] },
        { kind: 'flag', flag: '-orient', label: 'Custom local axes (-orient)', defaultValue: false, description: 'OpenSees -orient. 2D: x1 x2 x3 (local x; local y is x turned 90° counter-clockwise). 3D: x1 x2 x3 yp1 yp2 yp3. Without this, local axes are the global axes.', args: [
          { kind: 'vec', name: 'orient', label: '2D: x1 x2 x3 — 3D: x1 x2 x3 yp1 yp2 yp3', length: 'dynamic', defaultValue: [1, 0, 0] },
        ] },
      ],
      zeroLengthSection: [
        { kind: 'vec', name: 'nodes', label: 'Node IDs', length: 2, defaultValue: [1, 2], nodeSync: true },
        { kind: 'int', name: 'secTag', label: 'Section Tag', required: true },
        { kind: 'flag', flag: '-orient', label: 'Custom local axes (-orient)', defaultValue: false, description: 'OpenSees -orient. 2D: x1 x2 x3 (local x; local y is x turned 90° counter-clockwise). 3D: x1 x2 x3 yp1 yp2 yp3 (local z = x × yp). Without this, local axes are the global axes.', args: [
          { kind: 'vec', name: 'orient', label: '2D: x1 x2 x3 — 3D: x1 x2 x3 yp1 yp2 yp3', length: 'dynamic', defaultValue: [1, 0, 0] },
        ] },
      ],
      // Carapace-only (`lib/fiberWalls.ts`): a Perform-3D style shear-wall panel.
      FiberWall: [
        { kind: 'vec', name: 'nodes', label: 'Node IDs (bottom left, bottom right, top right, top left)', length: 4, defaultValue: [1, 2, 3, 4], nodeSync: true },
        { kind: 'int', name: 'secTag', label: 'Section Tag', required: true, description: 'A Fiber section across the panel: y from its centre toward the second node, z 0. Fiber walls need a 3D model and are Carapace-only.' },
        { kind: 'float', name: 'Gt', label: 'Shear modulus × shear thickness', required: true },
        { kind: 'float', name: 'Et', label: 'Horizontal modulus × transverse thickness', required: true },
        { kind: 'float', name: 'tb', label: 'Out-of-plane bending thickness', required: true },
        { kind: 'float', name: 'Eoop', label: 'Out-of-plane modulus', required: true },
        { kind: 'float', name: 'tt', label: 'Out-of-plane torsion thickness', required: true },
        { kind: 'float', name: 'nu', label: 'Out-of-plane Poisson ratio', defaultValue: 0.2 },
        { kind: 'flag', flag: '-pDelta', label: 'P-delta (-pDelta)', defaultValue: false, description: 'The panel\'s axial force on the sway of its top edge (leaning-column form).', args: [] },
      ],
    } },
  ]
}

const V1_MODEL_SCHEMAS: CommandSchema[] = [
  {
    cmd: 'ADD_NODE',
    fn: 'node',
    label: 'Node',
    domain: 'model',
    description: 'Add a node at given coordinates',
    args: nodeArgsFromGenerated(),
    optional: [],
    create: (values, model, existingId) => ({
      target: 'model',
      write: { kind: 'node', entity: { id: existingId ?? model.nextIds.node, coords: nums(values.coords) } },
    }),
  },
  {
    cmd: 'FIX',
    fn: 'fix',
    label: 'Fix Node',
    domain: 'model',
    description: "Restrain a node's degrees of freedom",
    args: fixArgsFromGenerated(),
    optional: [],
    create: (values) => {
      const flags = ints(values.dofs)
      const dofs = flags.map((flag, idx) => (flag ? idx + 1 : 0)).filter(Boolean)
      return { target: 'model', write: { kind: 'fix', entity: { nodeId: Math.trunc(num(values.nodeId, 1)), dofs } } }
    },
  },
  {
    cmd: 'MASS',
    fn: 'mass',
    label: 'Nodal Mass',
    domain: 'model',
    description: 'Assign mass to a node',
    args: massArgs(),
    optional: [],
    create: (values) => ({
      target: 'model',
      write: { kind: 'mass', entity: { nodeId: Math.trunc(num(values.nodeId, 1)), values: nums(values.values) } },
    }),
  },
  {
    cmd: 'ADD_ELEMENT',
    fn: 'element',
    label: 'Element',
    domain: 'model',
    description: 'Add an element connecting nodes',
    args: elementArgsFromGenerated(),
    optional: [],
    create: (values, model, existingId) => {
      const eleType = String(values.eleType ?? 'Truss')
      const spec = elementByType(eleType)
      // The arg layout (which args, in which order, per ndm) is the one script import / export uses.
      const args: Record<string, unknown> = Object.fromEntries((spec ? elementArgs(spec, model.config?.ndm ?? 2) : []).map((k) => [k, INT_ARGS.has(k) ? Math.trunc(num(values[k])) : num(values[k], k === 'A' ? 1 : 0)]))
      if (values['-orient']) args.orient = nums(values.orient)
      if (eleType === 'ElasticTimoshenkoBeamColumn') {
        if (values['-mass'] && Number.isFinite(Number(values.mass)) && values.mass !== '') args.mass = Number(values.mass)
        if (values['-geomNonlinear'] === true) args.geomNonlinear = true
      }
      if (eleType === 'FiberWall' && values['-pDelta'] === true) args.pDelta = true
      if (eleType === 'ASDShellT3') {
        if (values['-reducedIntegration'] === true) args.reducedIntegration = true
        if (values['-local']) args.local = nums(values.local)
      }
      if (eleType === 'zeroLength') {
        args.mat = ints(values.mat)
        args.dir = ints(values.dir)
        // PySees-only Coulomb friction (not an OpenSees argument): the form edits it, and an edit must not drop it.
        if (values.friction !== undefined && values.friction !== null) args.friction = values.friction
      }
      return {
        target: 'model',
        write: { kind: 'element', entity: { id: existingId ?? model.nextIds.element, eleType, nodes: ints(values.nodes), args } },
      }
    },
  },
]

// ─── Pattern children: load / eleLoad / sp ───────────────────────────────────

const PATTERN_CHILD_SCHEMAS: CommandSchema[] = [
  {
    cmd: 'PATTERN_CHILD:load',
    fn: 'load',
    label: 'Nodal Load',
    domain: 'model',
    childOnly: 'pattern',
    description: 'Apply a load to a node under this pattern',
    args: [{ kind: 'idlist', name: 'nodeId', label: 'Node ID(s)' }, vec('values', 'Load Values', 'ndf', [0, 0, 0, 0, 0, 0])],
    optional: [],
    create: (values) => ({
      target: 'model',
      write: {
        kind: 'patternChild',
        patternId: Math.trunc(num(values.patternId)),
        child: { kind: 'load', args: { nodeTag: Math.trunc(num(values.nodeId, 1)), values: nums(values.values) } },
        childIndex: typeof values.childIndex === 'number' ? values.childIndex : undefined,
      },
    }),
  },
  {
    cmd: 'PATTERN_CHILD:sp',
    fn: 'sp',
    label: 'Imposed Motion (sp)',
    domain: 'model',
    childOnly: 'pattern',
    description: 'Prescribe a displacement at a node DOF under this pattern',
    args: [
      { kind: 'int', name: 'nodeTag', label: 'Node Tag', required: true },
      { kind: 'int', name: 'dof', label: 'DOF', required: true },
      { kind: 'float', name: 'value', label: 'Value', required: true },
    ],
    optional: [],
    create: (values) => ({
      target: 'model',
      write: {
        kind: 'patternChild',
        patternId: Math.trunc(num(values.patternId)),
        child: { kind: 'sp', args: { nodeTag: Math.trunc(num(values.nodeTag)), dof: Math.trunc(num(values.dof)), value: num(values.value) } },
        childIndex: typeof values.childIndex === 'number' ? values.childIndex : undefined,
      },
    }),
  },
  {
    cmd: 'PATTERN_CHILD:eleLoad',
    fn: 'eleLoad',
    label: 'Element Load',
    domain: 'model',
    childOnly: 'pattern',
    description: 'Apply a load to elements under this pattern: a uniform beam load (force/length, element local axes), or a shell pressure or self-weight',
    args: [
      { kind: 'idlist', name: 'eleTags', label: 'Element Tag(s)' },
      { kind: 'choice', name: 'loadType', label: 'Load type', options: [...ELE_LOAD_TYPES], defaultValue: ELE_LOAD_TYPES[0], yields: {
        [ELE_LOAD_TYPES[0]]: [
          { kind: 'float', name: 'wx', label: 'wx (axial)', defaultValue: 0 },
          { kind: 'float', name: 'wy', label: 'wy (local y)', defaultValue: 0 },
          { kind: 'float', name: 'wz', label: 'wz (local z, 3D)', defaultValue: 0 },
        ],
        [ELE_LOAD_TYPES[1]]: [
          { kind: 'float', name: 'pressure', label: 'Pressure (force/area)', defaultValue: 0, description: 'Positive along the shell normal (right-hand rule from the node order). Exported to OpenSees as equivalent nodal loads.' },
        ],
        [ELE_LOAD_TYPES[2]]: [
          { kind: 'float', name: 'bx', label: 'bx (global X)', defaultValue: 0, description: 'Body acceleration: the force per area is rho·h times it, so gravity is (0, 0, -g) in a Z-up model.' },
          { kind: 'float', name: 'by', label: 'by (global Y)', defaultValue: 0 },
          { kind: 'float', name: 'bz', label: 'bz (global Z)', defaultValue: 0 },
        ],
        [ELE_LOAD_TYPES[3]]: [
          { kind: 'float', name: 'x', label: 'x (along the wall)', defaultValue: 0, description: 'Carapace-only stud-wall load on the top row, at wall-local x from the start corner.' },
          { kind: 'float', name: 'fx', label: 'fx (along the wall)', defaultValue: 0 },
          { kind: 'float', name: 'fy', label: 'fy (up the wall)', defaultValue: 0, description: 'Negative is down.' },
        ],
        [ELE_LOAD_TYPES[4]]: [
          { kind: 'float', name: 'x0', label: 'x0', defaultValue: 0, description: 'Carapace-only stud-wall load along the top row from x0 to x1, varying linearly.' },
          { kind: 'float', name: 'x1', label: 'x1', defaultValue: 0 },
          { kind: 'float', name: 'wx0', label: 'wx at x0 (along)', defaultValue: 0 },
          { kind: 'float', name: 'wx1', label: 'wx at x1 (along)', defaultValue: 0 },
          { kind: 'float', name: 'wy0', label: 'wy at x0 (up)', defaultValue: 0, description: 'Negative is down.' },
          { kind: 'float', name: 'wy1', label: 'wy at x1 (up)', defaultValue: 0 },
        ],
      } },
    ],
    optional: [],
    create: (values) => {
      const loadType = String(values.loadType ?? ELE_LOAD_TYPES[0])
      const eleTags = ints(values.eleTags)
      const args: Record<string, unknown> = loadType === ELE_LOAD_TYPES[3] || loadType === ELE_LOAD_TYPES[4]
        ? wallLoadArgs(eleTags, wallLoadSpec({ ...values, loadType }))
        : loadType === ELE_LOAD_TYPES[1]
        ? { eleTags, loadType, pressure: num(values.pressure) }
        : loadType === ELE_LOAD_TYPES[2]
          ? { eleTags, loadType, bx: num(values.bx), by: num(values.by), bz: num(values.bz) }
          : { eleTags, wx: num(values.wx), wy: num(values.wy), wz: num(values.wz) }
      return {
        target: 'model',
        write: { kind: 'patternChild', patternId: Math.trunc(num(values.patternId)), child: { kind: 'eleLoad', args }, childIndex: typeof values.childIndex === 'number' ? values.childIndex : undefined },
      }
    },
  },
]


const V1_FNS = new Set<string>(['node', 'fix', 'mass', 'element'])
const CHILD_FNS = new Set<string>([...PATTERN_CHILD_FNS, ...SECTION_CHILD_FNS])

function mapGeneratedArg(arg: GeneratedArgDef): ArgDef {
  if (arg.kind === 'choice') {
    const yields: Record<string, ArgDef[]> = {}
    for (const [key, value] of Object.entries(arg.yields)) yields[key] = value.map(mapGeneratedArg)
    return { kind: 'choice', name: arg.name, label: titleCase(arg.name), ndm: arg.ndm, options: arg.options, yields, defaultValue: arg.defaultValue, description: arg.description, required: arg.required, defaultSource: arg.defaultSource }
  }
  if (arg.kind === 'vec') {
    const length: ArgLen = typeof arg.length === 'object' || arg.length === 'dynamic' || arg.length === 'ndm' || arg.length === 'ndf' ? arg.length : Number(arg.length)
    return { kind: 'vec', name: arg.name, label: titleCase(arg.name), ndm: arg.ndm, length, defaultValue: arg.defaultValue ?? [], description: arg.description, required: arg.required, defaultSource: arg.defaultSource }
  }
  if (arg.kind === 'str') {
    const strDefault = arg.literal ?? (typeof arg.defaultValue === 'string' || typeof arg.defaultValue === 'number' ? arg.defaultValue : '')
    return { kind: arg.kind, name: arg.name, label: titleCase(arg.name), ndm: arg.ndm, word: arg.word, defaultValue: strDefault, description: arg.description, required: arg.required, defaultSource: arg.defaultSource }
  }
  return { kind: arg.kind, name: arg.name, label: titleCase(arg.name), ndm: arg.ndm, defaultValue: typeof arg.defaultValue === 'number' ? arg.defaultValue : undefined, description: arg.description, required: arg.required, defaultSource: arg.defaultSource }
}

/** Generic entity-kind for model-domain fns that get a dedicated Model map; everything else lands in `misc`. */
const MODEL_ENTITY_KIND_BY_FN: Partial<Record<string, ModelWrite['kind']>> = {
  uniaxialMaterial: 'material',
  nDMaterial: 'material',
  section: 'section',
  geomTransf: 'geomTransf',
  beamIntegration: 'beamIntegration',
  equalDOF: 'mpConstraint',
  equalDOF_Mixed: 'mpConstraint',
  rigidDiaphragm: 'mpConstraint',
  rigidLink: 'mpConstraint',
  region: 'region',
  timeSeries: 'timeSeries',
  pattern: 'pattern',
}

function idKindForModelWriteKind(kind: ModelWrite['kind']): ModelEntityKind {
  switch (kind) {
    case 'material': return 'material'
    case 'section': return 'section'
    case 'geomTransf': return 'geomTransf'
    case 'beamIntegration': return 'beamIntegration'
    case 'mpConstraint': return 'mpConstraint'
    case 'region': return 'region'
    case 'timeSeries': return 'timeSeries'
    case 'pattern': return 'pattern'
    default: return 'misc'
  }
}

/** Walks the (possibly choice-nested) arg tree using the current values bag to find the entity's own tag field, if any. */
function resolveTagArgName(args: ArgDef[], values: Record<string, unknown>): string | null {
  for (const arg of args) {
    if (arg.kind === 'int') {
      const lower = arg.name.toLowerCase()
      if (lower.endsWith('tag') && !lower.includes('node') && !lower.includes('ele')) return arg.name
    }
    if (arg.kind === 'flag' && values[arg.flag]) {
      const nested = resolveTagArgName(arg.args, values)
      if (nested) return nested
    }
    if (arg.kind === 'choice') {
      const selected = String(values[arg.name] ?? arg.defaultValue ?? arg.options[0] ?? '')
      const nested = resolveTagArgName(arg.yields[selected] ?? [], values)
      if (nested) return nested
    }
  }
  return null
}

/** Reads the top-level choice's currently-selected option (the "type" string: matType/secType/transfType/...), if any. */
function resolveTypeValue(fn: string, args: ArgDef[], values: Record<string, unknown>): string {
  const choice = args.find((a): a is Extract<ArgDef, { kind: 'choice' }> => a.kind === 'choice')
  if (!choice) return fn
  return String(values[choice.name] ?? choice.defaultValue ?? choice.options[0] ?? fn)
}

const GENERATED_SCHEMAS: CommandSchema[] = GENERATED_COMMAND_SCHEMAS
  .filter((schema) => !V1_FNS.has(schema.fn) && !CHILD_FNS.has(schema.fn))
  .map((schema) => {
    const args = schema.args.map(mapGeneratedArg)
    const optional = schema.optional.map(mapGeneratedArg)
    const domain = domainForFn(schema.fn)
    return {
      cmd: `OPS:${schema.fn}`,
      fn: schema.fn,
      label: titleCase(schema.label || schema.fn),
      domain,
      description: genericSignature(schema.fn, args, optional),
      args,
      optional,
      create: (values, model, existingId): SchemaResult => {
        if (domain !== 'model') {
          return { target: 'analysis', command: { type: 'ANALYSIS_OPS', fn: schema.fn, values } }
        }
        const kind = MODEL_ENTITY_KIND_BY_FN[schema.fn] ?? 'misc'
        const idKind = idKindForModelWriteKind(kind)
        const tagArgName = resolveTagArgName([...args, ...optional], values)
        let id: number
        if (existingId !== undefined) {
          id = existingId
        } else if (tagArgName) {
          const raw = Number(values[tagArgName])
          id = Number.isFinite(raw) && raw > 0 ? Math.trunc(raw) : model.nextIds[idKind]
        } else {
          id = model.nextIds[idKind]
        }
        if (tagArgName) values = { ...values, [tagArgName]: id }
        const typeValue = resolveTypeValue(schema.fn, args, values)

        if (kind === 'material') {
          const { [USAGE_KEY]: usage, ...args } = values
          const forceDeformation = schema.fn === 'uniaxialMaterial' && usage === 'force-deformation'
          return { target: 'model', write: { kind: 'material', entity: { id, kind: schema.fn === 'nDMaterial' ? 'nD' : 'uniaxial', matType: typeValue, args, ...(forceDeformation ? { usage: 'force-deformation' as MaterialUsage } : {}) } } }
        }
        if (kind === 'section') return { target: 'model', write: { kind: 'section', entity: { id, secType: typeValue, args: values, children: [] } } }
        if (kind === 'geomTransf') return { target: 'model', write: { kind: 'geomTransf', entity: { id, transfType: typeValue, args: values } } }
        if (kind === 'beamIntegration') return { target: 'model', write: { kind: 'beamIntegration', entity: { id, intType: typeValue, args: values } } }
        if (kind === 'mpConstraint') return { target: 'model', write: { kind: 'mpConstraint', entity: { id, kind: schema.fn as 'equalDOF' | 'equalDOF_Mixed' | 'rigidDiaphragm' | 'rigidLink', args: values } } }
        if (kind === 'region') return { target: 'model', write: { kind: 'region', entity: { id, args: values } } }
        if (kind === 'timeSeries') return { target: 'model', write: { kind: 'timeSeries', entity: { id, tsType: typeValue, args: values } } }
        if (kind === 'pattern') return { target: 'model', write: { kind: 'pattern', entity: { id, patternType: typeValue, args: values, children: [] } } }
        return { target: 'model', write: { kind: 'misc', entity: { id, fn: schema.fn, args: values } } }
      },
    }
  })

/** An arg list as one model dimension sees it: args tagged for the other dimension are dropped and the tag is stripped. */
function resolveArgs(args: ArgDef[], ndm: number): ArgDef[] {
  return args.filter((a) => a.ndm === undefined || a.ndm === ndm).map((a) => {
    const arg = { ...a } as ArgDef
    delete arg.ndm
    if (arg.kind === 'choice') arg.yields = Object.fromEntries(Object.entries(arg.yields).map(([k, v]) => [k, resolveArgs(v, ndm)]))
    else if (arg.kind === 'flag') arg.args = resolveArgs(arg.args, ndm)
    return arg
  })
}

const schemasByNdm = new Map<number, CommandSchema[]>()

/** Every command's schema for a model dimension, with ndm-specific args resolved. Memoized so a schema keeps its identity between renders. */
export function getAvailableSchemas(ndm: number): CommandSchema[] {
  let list = schemasByNdm.get(ndm)
  if (!list) {
    list = [...V1_MODEL_SCHEMAS, ...GENERATED_SCHEMAS]
      .filter((schema) => !schema.ndmFilter || schema.ndmFilter.includes(ndm))
      .map((schema) => ({ ...schema, args: tagQuantities(schema.fn, resolveArgs(schema.args, ndm)), optional: tagQuantities(schema.fn, resolveArgs(schema.optional, ndm)) }))
    schemasByNdm.set(ndm, list)
  }
  return list
}

const TAGGED_PATTERN_CHILD_SCHEMAS = PATTERN_CHILD_SCHEMAS.map((schema) => ({ ...schema, args: tagQuantities(schema.fn, schema.args), optional: tagQuantities(schema.fn, schema.optional) }))
export function getPatternChildSchemas() {
  return TAGGED_PATTERN_CHILD_SCHEMAS
}

function docsUrlFromRstPath(path: string) {
  const htmlPath = path.replace(/\.rst$/i, '.html').replace(/^\/+/, '')
  return `https://openseespydoc.readthedocs.io/en/latest/${htmlPath}`
}

function normalizeToken(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function getUniaxialMaterialDocUrl(values?: Record<string, unknown>) {
  const matType = typeof values?.matType === 'string' ? values.matType.trim() : ''
  if (!matType) return docsUrlFromRstPath('src/uniaxialMaterial.rst')

  const generated = GENERATED_COMMAND_SCHEMAS.find((schema) => schema.fn === 'uniaxialMaterial')
  const examplePaths = (generated?.examples ?? []).map(([path]) => path)
  const pathByNormalizedBase = new Map<string, string>()
  for (const path of examplePaths) {
    const base = path.split('/').pop()?.replace(/\.rst$/i, '') ?? ''
    if (!base) continue
    pathByNormalizedBase.set(normalizeToken(base), path)
  }

  const aliases: Record<string, string> = {
    steel01: 'steel01',
    steel01thermal: 'steel01thermal',
    steel02: 'steel02',
    steel4: 'steel4',
    pipe: 'pipeMaterial',
  }

  const normalizedMatType = normalizeToken(matType)
  const aliasBase = aliases[normalizedMatType]
  if (aliasBase) {
    const aliasPath = pathByNormalizedBase.get(normalizeToken(aliasBase))
    if (aliasPath) return docsUrlFromRstPath(aliasPath)
  }
  const directPath = pathByNormalizedBase.get(normalizedMatType)
  if (directPath) return docsUrlFromRstPath(directPath)

  return `https://openseespydoc.readthedocs.io/en/latest/search.html?q=${encodeURIComponent(`uniaxialMaterial ${matType}`)}`
}

export function getCommandDocUrl(fn: string, values?: Record<string, unknown>) {
  if (fn === 'uniaxialMaterial') return getUniaxialMaterialDocUrl(values)
  const generated = GENERATED_COMMAND_SCHEMAS.find((schema) => schema.fn === fn)
  const sourcePath = generated?.examples[0]?.[0]
  if (sourcePath && sourcePath.endsWith('.rst')) {
    return docsUrlFromRstPath(sourcePath)
  }
  return `https://openseespydoc.readthedocs.io/en/latest/search.html?q=${encodeURIComponent(fn)}`
}

export function resolveArgLen(len: ArgLen, ctx: SchemaContext): number | 'dynamic' {
  if (len === 'ndm') return ctx.ndm
  if (len === 'ndf') return ctx.ndf
  if (len === 'dynamic' || typeof len === 'object') return 'dynamic' // a count-referenced length is only known once the count is
  return len
}

function defaultsForArg(arg: ArgDef, ctx: SchemaContext, out: Record<string, unknown>) {
  if (arg.kind === 'int' || arg.kind === 'float' || arg.kind === 'str') {
    if (arg.kind === 'str' && arg.name === 'literal') return
    if (arg.defaultValue !== undefined) out[arg.name] = arg.defaultValue
    else if (arg.kind === 'str') out[arg.name] = ''
    return
  }
  if (arg.kind === 'vec') {
    const len = resolveArgLen(arg.length, ctx)
    const seed = arg.defaultValue ?? []
    if (len === 'dynamic') {
      out[arg.name] = [...seed]
      return
    }
    out[arg.name] = Array.from({ length: len }, (_, idx) => seed[idx] ?? 0)
    return
  }
  if (arg.kind === 'flag') {
    out[arg.flag] = arg.defaultValue ?? false
    for (const child of arg.args) defaultsForArg(child, ctx, out)
    return
  }
  if (arg.kind === 'choice') {
    out[arg.name] = arg.defaultValue ?? arg.options[0] ?? ''
    for (const child of arg.yields[String(out[arg.name])] ?? []) defaultsForArg(child, ctx, out)
  }
  if (arg.kind === 'idlist') {
    out[arg.name] = arg.defaultValue ?? []
  }
}

export function initialValues(schema: CommandSchema, ctx: SchemaContext, model?: Model) {
  const out: Record<string, unknown> = {}
  for (const arg of schema.args) defaultsForArg(arg, ctx, out)
  for (const arg of schema.optional) defaultsForArg(arg, ctx, out)
  if (schema.fn === 'uniaxialMaterial' && (!Number.isFinite(Number(out.matTag)) || Number(out.matTag) <= 0)) out.matTag = model?.nextIds.material ?? 1
  return out
}

function hasRequiredArgValue(arg: ArgDef, values: Record<string, unknown>, ctx: SchemaContext): boolean {
  if (!arg.required) return true
  if (arg.kind === 'int' || arg.kind === 'float') {
    const value = values[arg.name]
    if (value === undefined || value === null || value === '') return false
    return Number.isFinite(Number(value))
  }
  if (arg.kind === 'str') {
    if (arg.name === 'literal') return true
    const value = values[arg.name]
    return typeof value === 'string' ? value.trim().length > 0 : value !== undefined && value !== null
  }
  if (arg.kind === 'vec') {
    const value = values[arg.name]
    if (!Array.isArray(value)) return false
    const len = resolveArgLen(arg.length, ctx)
    if (len === 'dynamic') return value.length > 0 && value.every((item) => Number.isFinite(Number(item)))
    if (value.length < len) return false
    return Array.from({ length: len }, (_, i) => Number.isFinite(Number(value[i]))).every(Boolean)
  }
  if (arg.kind === 'idlist') {
    const value = values[arg.name]
    return Array.isArray(value) && value.length > 0 && value.every((item) => Number.isFinite(Number(item)) && Number(item) > 0)
  }
  if (arg.kind === 'flag') {
    return Boolean(values[arg.flag])
  }
  if (arg.kind === 'choice') {
    const selected = String(values[arg.name] ?? arg.defaultValue ?? '')
    return selected.trim().length > 0
  }
  return true
}

function validateRequiredArgs(args: ArgDef[], values: Record<string, unknown>, ctx: SchemaContext): string | null {
  for (const arg of args) {
    if (!hasRequiredArgValue(arg, values, ctx)) {
      const name = arg.kind === 'flag' ? arg.flag : arg.name
      return `${arg.label ?? name} is required.`
    }
    if (arg.kind === 'flag' && Boolean(values[arg.flag])) {
      const nested = validateRequiredArgs(arg.args, values, ctx)
      if (nested) return nested
    }
    if (arg.kind === 'choice') {
      const selected = String(values[arg.name] ?? arg.defaultValue ?? '')
      const nested = validateRequiredArgs(arg.yields[selected] ?? [], values, ctx)
      if (nested) return nested
    }
  }
  return null
}

export function validateUniaxialMaterialValues(values: Record<string, unknown>, ctx: SchemaContext): string | null {
  const schema = getAvailableSchemas(ctx.ndm).find((s) => s.cmd === 'OPS:uniaxialMaterial')
  if (!schema) return null
  const choice = schema.args.find((a): a is Extract<ArgDef, { kind: 'choice' }> => a.kind === 'choice' && a.name === 'matType')
  if (!choice) return null
  const matType = String(values.matType ?? choice.defaultValue ?? choice.options[0] ?? '').trim()
  if (!matType) return 'Material type is required.'
  const yielded = choice.yields[matType] ?? []
  return validateRequiredArgs(yielded, values, ctx)
}

/** Validates a SchemaResult before it's written to the model/analysis history. */
export function validateSchemaResult(result: SchemaResult, model: Model, ctx: SchemaContext): string | null {
  if (result.target === 'analysis') {
    if (result.command.type === 'ANALYSIS_OPS' && result.command.fn === 'recorder') return null
    return null
  }
  const write = result.write
  if (write.kind === 'material' && write.entity.kind === 'uniaxial') {
    const error = validateUniaxialMaterialValues(write.entity.args, ctx)
    if (error) return error
  }
  if (write.kind === 'fix' && !model.nodes.has(write.entity.nodeId)) return `Node ${write.entity.nodeId} does not exist.`
  if (write.kind === 'mass' && !model.nodes.has(write.entity.nodeId)) return `Node ${write.entity.nodeId} does not exist.`
  if (write.kind === 'element') {
    // A stud wall (Carapace-only) connects its 4 corners and one node per chord station; a flexible diaphragm every grid point;
    const stations = write.entity.eleType === 'studWall' ? (write.entity.args.stations as unknown[] | undefined) : undefined
    const grid = write.entity.eleType === 'diaphragm' ? (write.entity.args.layout as { u?: unknown[]; v?: unknown[] } | undefined) : undefined
    // A joist floor's outline takes any number (three or more) of distinct nodes.
    // So does an area object's (`lib/areas.ts`).
    const floor = write.entity.eleType === 'joistFloor' || write.entity.eleType === 'area'
    if (floor && write.entity.nodes.length < 3) return `A ${write.entity.eleType === 'area' ? 'area' : 'joist floor'} needs at least three nodes.`
    if (write.entity.eleType === 'area' && ctx.ndm !== 3) return 'Area objects need a 3D model.'
    const count = floor ? write.entity.nodes.length : stations ? 4 + stations.length : grid ? (grid.u?.length ?? 0) * (grid.v?.length ?? 0) : elementNodeCount(elementByType(write.entity.eleType))
    if (write.entity.nodes.length !== count) return `${write.entity.eleType} connects ${count} nodes.`
    if (new Set(write.entity.nodes).size !== count) return 'Element nodes must be distinct.'
    if (isShell(write.entity.eleType)) {
      if (ctx.ndm !== 3) return 'Shell elements need a 3D model.'
      const section = model.sections.get(Number(write.entity.args.secTag))
      if (!section) return 'Section does not exist.'
      if (section.secType !== 'ElasticMembranePlateSection') return 'Shells take an ElasticMembranePlateSection.'
    }
    if (write.entity.nodes.some((id) => !model.nodes.has(id))) return 'Element references one or more missing nodes.'
    if (write.entity.eleType === 'zeroLengthSection' && !model.sections.has(Number(write.entity.args.secTag))) return 'Section does not exist.'
    if (write.entity.eleType === 'zeroLengthSection' && write.entity.args.orient !== undefined) {
      const problem = orientProblem(write.entity.args.orient, ctx.ndm)
      if (problem) return problem
    }
    if (write.entity.eleType === 'zeroLength') {
      const mats = Array.isArray(write.entity.args.mat) ? write.entity.args.mat.map(Number) : []
      const dirs = Array.isArray(write.entity.args.dir) ? write.entity.args.dir.map(Number) : []
      if (mats.length === 0) return 'A zeroLength element needs at least one material (-mat) and direction (-dir).'
      if (mats.length !== dirs.length) return `${mats.length} material(s) for ${dirs.length} direction(s): -mat and -dir must pair up.`
      const missing = mats.find((tag) => !model.materials.has(tag))
      if (missing !== undefined) return `Material ${missing} does not exist.`
      const bad = dirs.find((d) => !Number.isInteger(d) || d < 1 || d > ctx.ndf)
      if (bad !== undefined) return `Direction ${bad} is not between 1 and ${ctx.ndf}.`
      if (new Set(dirs).size !== dirs.length) return 'Each direction can have only one material.'
    }
    if (write.entity.eleType === 'DispBeamColumn' && !model.beamIntegrations.has(Number(write.entity.args.integrationTag))) return 'Beam integration does not exist.'
    if (write.entity.eleType === 'FiberWall') {
      if (ctx.ndm !== 3) return 'Fiber walls need a 3D model.'
      const section = model.sections.get(Number(write.entity.args.secTag))
      if (!section || section.secType !== 'Fiber') return 'A fiber wall takes a Fiber section.'
      if (['Gt', 'Et', 'tb', 'Eoop', 'tt'].some((k) => !(Number(write.entity.args[k]) > 0))) return 'A fiber wall needs positive Gt, Et, tb, Eoop and tt.'
    }
  }
  if (write.kind === 'geomTransf' && ctx.ndm === 3 && !(Array.isArray(write.entity.args.vecxz) && write.entity.args.vecxz.length === 3)) return '3D transformations need a vecxz (3 numbers).'
  if (write.kind === 'fix' && write.entity.dofs.length === 0) return 'Select at least one constrained DOF.'
  if (write.kind === 'patternChild' && !model.patterns.has(write.patternId)) return `Pattern ${write.patternId} does not exist.`
  if (write.kind === 'patternChild' && write.child.kind === 'eleLoad') {
    const tags = (write.child.args.eleTags as number[] | undefined) ?? []
    const missing = tags.find((tag) => !model.elements.has(tag))
    if (missing !== undefined) return `Element ${missing} does not exist.`
    const kind = eleLoadKind(write.child.args)
    const walls = tags.filter((tag) => isStudWall(model.elements.get(tag)!.eleType)).length
    if (kind === 'wall' ? walls < tags.length : walls > 0) return kind === 'wall' ? 'Wall loads apply to stud walls only.' : 'Stud walls take wall loads (Wall top point / Wall top line) only.'
    const shells = tags.filter((tag) => isShell(model.elements.get(tag)!.eleType)).length
    if (kind !== 'wall' && (kind === 'beam' ? shells > 0 : shells < tags.length)) return kind === 'beam' ? 'A uniform beam load does not apply to shell elements.' : 'Shell pressure and self-weight apply to shell elements only.'
  }
  if (write.kind === 'sectionChild' && !model.sections.has(write.sectionId)) return `Section ${write.sectionId} does not exist.`
  // Fibers, patches, layers and trusses take stress-strain laws; a force-deformation (spring) material never mixes in.
  const usesMaterial = write.kind === 'sectionChild' ? write.child.args.matTag : write.kind === 'element' && write.entity.eleType === 'Truss' ? write.entity.args.matTag : undefined
  if (usesMaterial !== undefined && model.materials.get(Number(usesMaterial))?.usage === 'force-deformation') return `Material ${Number(usesMaterial)} is a force-deformation (spring) material; this takes a stress–strain material.`
  return null
}

/** The underlying OpenSeesPy function name for a stored model entity (used to look up its schema for editing). */
export function fnForModelEntity(kind: ModelWrite['kind'], entity: unknown): string {
  switch (kind) {
    case 'node': return 'node'
    case 'fix': return 'fix'
    case 'mass': return 'mass'
    case 'element': return 'element'
    case 'material': return (entity as { kind: 'uniaxial' | 'nD' }).kind === 'nD' ? 'nDMaterial' : 'uniaxialMaterial'
    case 'section': return 'section'
    case 'geomTransf': return 'geomTransf'
    case 'beamIntegration': return 'beamIntegration'
    case 'mpConstraint': return (entity as { kind: string }).kind
    case 'region': return 'region'
    case 'timeSeries': return 'timeSeries'
    case 'pattern': return 'pattern'
    case 'misc': return (entity as { fn: string }).fn
    default: return kind
  }
}

/** Seeds a CommandFormBody's `initial` values from a stored model entity, for editing. */
export function modelEntityToValues(kind: ModelWrite['kind'], entity: unknown, ctx: SchemaContext): Record<string, unknown> {
  if (kind === 'node') return { coords: [...(entity as { coords: number[] }).coords] }
  if (kind === 'fix') {
    const e = entity as { nodeId: number; dofs: number[] }
    return { nodeId: [e.nodeId], dofs: Array.from({ length: ctx.ndf }, (_, i) => (e.dofs.includes(i + 1) ? 1 : 0)) }
  }
  if (kind === 'mass') {
    const e = entity as { nodeId: number; values: number[] }
    return { nodeId: [e.nodeId], values: Array.from({ length: ctx.ndf }, (_, i) => e.values[i] ?? 0) }
  }
  if (kind === 'element') {
    const e = entity as { eleType: string; nodes: number[]; args: Record<string, unknown> }
    return { eleType: e.eleType, nodes: [...e.nodes], ...e.args, ...(e.args.orient !== undefined ? { '-orient': true } : {}), ...(e.args.local !== undefined ? { '-local': true } : {}), ...(e.args.reducedIntegration === true ? { '-reducedIntegration': true } : {}) }
  }
  // Older/template-built entities may lack the schema's `type` discriminator in args; restore it so the form doesn't fall back to the schema default.
  if (kind === 'material') { const e = entity as { args: Record<string, unknown>; usage?: MaterialUsage }; return { ...e.args, ...(e.usage ? { [USAGE_KEY]: e.usage } : {}) } }
  if (kind === 'pattern') { const e = entity as { patternType: string; args: Record<string, unknown> }; return { type: e.patternType, ...e.args } }
  if (kind === 'timeSeries') { const e = entity as { tsType: string; args: Record<string, unknown> }; return { type: e.tsType, ...e.args } }
  const e = entity as { args: Record<string, unknown> }
  return { ...e.args }
}

export function getSchemaForFn(fn: string, ndm: number) {
  const schemas = getAvailableSchemas(ndm)
  return schemas.find((schema) => schema.fn === fn) ?? null
}

/** Live python-call preview for a schema using the form's current (or default) values. */
export function commandPreviewLine(schema: CommandSchema, values: Record<string, unknown>, ctx: SchemaContext, fallbackMatTag = 1): string {
  const args = encodeArgs([...schema.args, ...schema.optional], values, ctx, fallbackMatTag)
  return `${schema.fn}(${args.map(pyLiteral).join(', ')})`
}

export function buildUniaxialMaterialCallArgs(values: Record<string, unknown>, ctx: SchemaContext, fallbackMatTag: number) {
  const schema = getAvailableSchemas(ctx.ndm).find((s) => s.cmd === 'OPS:uniaxialMaterial')
  if (!schema) return null
  const choice = schema.args.find((a): a is Extract<ArgDef, { kind: 'choice' }> => a.kind === 'choice' && a.name === 'matType')
  if (!choice) return null
  const matType = String(values.matType ?? choice.defaultValue ?? choice.options[0] ?? '').trim()
  if (!matType) return null
  const yielded = choice.yields[matType] ?? []
  return [matType, ...encodeArgs(yielded, values, ctx, fallbackMatTag)]
}

/** Turns a schema-shaped fn + values bag into a rendered `ops.fn(...)` call — used by the script exporter and analysis blocks.
 * `values.__args`, when present (set by analysis blocks), is an exact positional arg list and bypasses schema lookup entirely. */
export function renderOpsCall(fn: string, values: Record<string, unknown>, ctx: SchemaContext, schemaOverride?: CommandSchema): string {
  const schema = schemaOverride ?? getSchemaForFn(fn, ctx.ndm)
  if (Array.isArray(values.__args) || !schema) {
    const raw = Array.isArray(values.__args) ? values.__args : Object.values(values)
    return `${fn}(${raw.filter((v): v is string | number => typeof v === 'string' || typeof v === 'number').map(pyLiteral).join(', ')})`
  }
  return commandPreviewLine(schema, values, ctx, Number(values.matTag) || 1)
}
