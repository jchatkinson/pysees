import { useMemo, useState, type ReactNode } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/app/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/app/components/ui/select'
import { Input } from '@/app/components/ui/input'
import { Label } from '@/app/components/ui/label'
import { Checkbox } from '@/app/components/ui/checkbox'
import { Button } from '@/app/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/app/components/ui/tooltip'
import { ArrowLeft, ChevronRight, FileInput, FilePlus, FolderOpen } from 'lucide-react'
import { IMPORT_ACCEPT, OPEN_ACCEPT, pickFiles } from '@/app/lib/fileActions'
import { runOp, useAppStore } from '@/app/store/useAppStore'
import { UNIT_PRESETS } from '@/app/lib/units/units'
import { canImport, initParamsOf, readImportFiles } from '@/app/lib/project/open'
import { ImportPreviewBody, type ImportPreview } from '@/app/components/ImportScriptDialog'
import {
  PRECAST_WALL_DEFAULTS,
  towerSize,
  TOWER_DEFAULTS,
  type TowerParams,
  type CantileverParams,
  type FrameParams,
} from '@/app/lib/templates'

import momentCurvatureImg from '@/app/assets/templates/momentCurvature.png'
import cantileverImg from '@/app/assets/templates/cantilever.png'
import frame2dImg from '@/app/assets/templates/frame2d.png'
import frame3dImg from '@/app/assets/templates/frame3d.png'
import plateImg from '@/app/assets/templates/plate.png'
import precastWallImg from '@/app/assets/templates/precastWall.png'
import gridImg from '@/app/assets/templates/grid.png'
import towerImg from '@/app/assets/templates/tower.png'
import studBuildingImg from '@/app/assets/templates/studBuilding.png'
import rowhouseImg from '@/app/assets/templates/rowhouse.png'
import matFoundationImg from '@/app/assets/templates/matFoundation.png'
import studTestsImg from '@/app/assets/templates/studTests.png'
import precastFrameImg from '@/app/assets/templates/precastFrame.png'
import spreadFootingsImg from '@/app/assets/templates/spreadFootings.png'
import coreFootingImg from '@/app/assets/templates/coreFooting.png'
import strapFootingImg from '@/app/assets/templates/strapFooting.png'
import wallFootingImg from '@/app/assets/templates/wallFooting.png'
import beamImg from '@/app/assets/templates/beam.png'
import cbfImg from '@/app/assets/templates/cbf.png'
import ebfImg from '@/app/assets/templates/ebf.png'
import flatPlateImg from '@/app/assets/templates/flatPlate.png'
import irregularSlabImg from '@/app/assets/templates/irregularSlab.png'
import { beamProblems, BEAM_DEFAULTS, type BeamParams } from '@/app/lib/beamTemplate'
import { bracedFrameProblems, CBF_DEFAULTS, CONFIGURATIONS, EBF_DEFAULTS, type BracedFrameParams } from '@/app/lib/bracedFrame'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/app/components/ui/collapsible'
import { WALL_FOOTING_DEFAULTS, type WallFootingParams } from '@/app/lib/footingTemplate'
import { StudBuildingForm } from '@/app/components/StudBuildingForm'
import { GridTemplateForm } from '@/app/components/GridTemplateForm'
import { ROWHOUSE_PDF } from '@/app/lib/rowhouseTemplate'
import { putPdf } from '@/app/lib/underlays/fileStore'
import type { StudBuildingParams } from '@/app/types/model'

const NO_UNITS = 'none'

type Choice = 'new' | 'load' | 'grid' | 'momentCurvature' | 'cantilever' | 'frame' | 'frame3d' | 'plate' | 'precastWall' | 'tower' | 'studBuilding' | 'rowhouse' | 'studTests' | 'matFoundation' | 'precastFrame' | 'spreadFootings' | 'coreFooting' | 'strapFooting' | 'wallFooting' | 'beam' | 'cbf' | 'ebf' | 'flatPlate' | 'irregularSlab'

interface CardProps {
  title: string
  description: string
  image?: string
  icon?: ReactNode
  onClick?: () => void
  disabled?: boolean
}

/** Spans typed as "6, 8, 6" (commas, spaces or semicolons). */
const parseSpans = (t: string) => t.split(/[\s,;]+/).filter(Boolean).map(Number)

/** The template gallery, in collapsible sections. */
const TEMPLATE_SECTIONS: { title: string; cards: { choice: Choice; title: string; description: string; image: string }[] }[] = [
  { title: 'Basic', cards: [
    { choice: 'grid', title: 'Grid only', description: 'An empty model on grid lines and story levels you set up, ready to draw on.', image: gridImg },
    { choice: 'cantilever', title: 'Cantilever Column', description: 'Single column of n elements in y, fixed base.', image: cantileverImg },
    { choice: 'momentCurvature', title: 'Moment-Curvature', description: 'Two-node zerolength with fiber section (300×500mm, 4 Ø20 bars).', image: momentCurvatureImg },
    { choice: 'beam', title: 'Multi-span beam', description: 'A continuous beam: spans, overhangs, supports, section and loads (with pattern live load) set in a form.', image: beamImg },
    { choice: 'plate', title: 'Plate', description: 'Cantilever slab of shell elements (Z up) under self-weight and pressure.', image: plateImg },
  ] },
  { title: 'Frames', cards: [
    { choice: 'frame', title: '2D Frame', description: 'Story-bay grid with columns and beams.', image: frame2dImg },
    { choice: 'frame3d', title: '3D Frame', description: 'Story-bay grid in X and Y (Z up), elastic members, fixed base.', image: frame3dImg },
    { choice: 'cbf', title: 'Concentrically braced frame', description: 'Chevron, V, X or single-diagonal steel bracing in the bays you pick, yielding braces, gravity then a pushover.', image: cbfImg },
    { choice: 'ebf', title: 'Eccentrically braced frame', description: 'Split-K or D-braced steel frame with a link of the length you set, gravity then a pushover.', image: ebfImg },
  ] },
  { title: 'Wood-Frame', cards: [
    { choice: 'studBuilding', title: 'Stud-wall building', description: 'Multistorey light-frame box with floors, openings, anchorage and lateral loads.', image: studBuildingImg },
    { choice: 'rowhouse', title: 'BC Rowhouse', description: 'Two-unit, two-storey wood-frame rowhouse from a real drawing set, with its plans as underlays.', image: rowhouseImg },
    { choice: 'studTests', title: 'Stud-wall load paths', description: 'Twenty-two framing scenarios side by side (posts, headers, girders, transfers, waterfalls, a skewed room, a wall on cantilevered joists, a four-wall junction, joists between studs) to check against hand takedowns.', image: studTestsImg },
  ] },
  { title: 'Precast', cards: [
    { choice: 'precastWall', title: 'Precast Wall', description: 'Panels joined by vertical connectors, on a bearing, dowel and friction base.', image: precastWallImg },
    { choice: 'precastFrame', title: 'Precast portal frame', description: 'Columns cantilevered from socket foundations carrying beams pinned on corbels, under roof, snow and wind.', image: precastFrameImg },
  ] },
  { title: 'Concrete', cards: [
    { choice: 'flatPlate', title: 'Flat plate', description: 'One storey of columns under a slab drawn as one area object, meshed when the model runs.', image: flatPlateImg },
    { choice: 'irregularSlab', title: 'Irregular slab', description: 'An 8 in. two-way slab about 112 × 93 ft with stepped and skewed edges, blade columns and a stair core, traced from a real floor plan.', image: irregularSlabImg },
    { choice: 'tower', title: 'Tower', description: 'Large flat-slab building: frame plus meshed shell slabs at every level. A stress test.', image: towerImg },
  ] },
  { title: 'Foundations', cards: [
    { choice: 'matFoundation', title: 'Mat foundation', description: 'A combined mat on compression-only soil springs with a C-shaped shear wall core on a thicker pad, a strap beam to a column on its own footing, and an overturning case that lifts one edge.', image: matFoundationImg },
    { choice: 'spreadFootings', title: 'Spread footings', description: 'A one-storey frame on nine pad footings on compression-only soil; a lateral load rocks them.', image: spreadFootingsImg },
    { choice: 'coreFooting', title: 'Core on a footing', description: 'Two C-shaped shear walls on one large footing; wind overturns the core and lifts the windward side.', image: coreFootingImg },
    { choice: 'strapFooting', title: 'Strap footing', description: 'An exterior column at the edge of its pad, strapped to the interior column\'s pad to keep it level.', image: strapFootingImg },
    { choice: 'wallFooting', title: 'Wall on a pad footing', description: 'A planar wall on its footing on soil springs, with wall, footing, soil and loads set in a form.', image: wallFootingImg },
  ] },
]

function Card({ title, description, image, icon, onClick, disabled }: CardProps) {
  return (
    <button
      className={[
        'group border rounded-sm p-2 text-left w-full h-full flex transition-colors',
        icon ? 'flex-row items-center gap-3' : 'flex-col justify-start',
        disabled ? 'opacity-50 cursor-not-allowed' : 'hover:bg-accent hover:text-accent-foreground cursor-pointer',
      ].join(' ')}
      onClick={disabled ? undefined : onClick}
      disabled={disabled}
    >
      {icon && <span className="shrink-0 text-muted-foreground group-hover:text-accent-foreground [&>svg]:size-10 [&>svg]:stroke-[1.25]">{icon}</span>}
      {image && <img src={image} alt="" className="bg-muted rounded-sm aspect-[2/1] w-full mb-1.5 object-cover" />}
      <span className="min-w-0">
        <p className={image ? 'text-xs font-medium' : 'text-sm font-medium'}>{title}</p>
        <p className={`${image ? 'text-[11px] line-clamp-2' : 'text-xs'} text-muted-foreground leading-snug group-hover:text-accent-foreground`} title={description}>{description}</p>
      </span>
    </button>
  )
}

/** Mounted only while there's no model, so every "New Model" starts again at the first step with fresh template fields. */
export function InitModal() {
  const hasModel = useAppStore((s) => Boolean(s.model.config))
  return hasModel ? null : <InitDialog />
}

function InitDialog() {
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const pickFile = async (accept: string) => {
    const files = await pickFiles(accept)
    if (!files) return
    const read = await readImportFiles(files)
    if ('error' in read) return window.alert(read.error)
    setPreview(read)
    select('load')
  }

  const [step, setStep] = useState<1 | 2>(1)
  const [choice, setChoice] = useState<Choice | null>(null)

  // New model
  const [ndm, setNdm] = useState<2 | 3>(3)
  const [ndf, setNdf] = useState(6)
  const [unitPreset, setUnitPreset] = useState<string>('kip-in-s')

  // Cantilever
  const [cantN, setCantN] = useState(10)
  const [cantH, setCantH] = useState(5.0)
  const [cantEle, setCantEle] = useState<CantileverParams['eleType']>('elasticBeamColumn')

  // 2D Frame
  const [stories, setStories] = useState(3)
  const [storyH, setStoryH] = useState(3.0)
  const [bays, setBays] = useState(2)
  const [bayW, setBayW] = useState(5.0)
  const [frameEle, setFrameEle] = useState<FrameParams['eleType']>('elasticBeamColumn')
  const [frameBase, setFrameBase] = useState<FrameParams['base']>('fixed')

  // 3D Frame
  const [stories3, setStories3] = useState(3)
  const [storyH3, setStoryH3] = useState(3.0)
  const [baysX, setBaysX] = useState(2)
  const [bayX, setBayX] = useState(5.0)
  const [baysY, setBaysY] = useState(2)
  const [bayY, setBayY] = useState(5.0)

  // Plate
  const [plateNx, setPlateNx] = useState(8)
  const [plateNy, setPlateNy] = useState(4)
  const [plateLx, setPlateLx] = useState(4.0)
  const [plateLy, setPlateLy] = useState(2.0)
  const [plateH, setPlateH] = useState(0.2)

  // Precast wall (the form shows kN and kN/mm; the template takes N and N/m)
  const [wallPanels, setWallPanels] = useState(PRECAST_WALL_DEFAULTS.panels)
  const [wallWidth, setWallWidth] = useState(PRECAST_WALL_DEFAULTS.panelWidth)
  const [wallHeight, setWallHeight] = useState(PRECAST_WALL_DEFAULTS.panelHeight)
  const [wallThickness, setWallThickness] = useState(PRECAST_WALL_DEFAULTS.thickness)
  const [wallStories, setWallStories] = useState(PRECAST_WALL_DEFAULTS.storyHeights.map((h) => Number(h.toFixed(3))).join(', '))
  const [wallConnectors, setWallConnectors] = useState(PRECAST_WALL_DEFAULTS.connectorsPerJoint)
  const [wallKv, setWallKv] = useState(PRECAST_WALL_DEFAULTS.Kv / 1e6) // kN/mm
  const [wallFy, setWallFy] = useState(PRECAST_WALL_DEFAULTS.Fy / 1e3) // kN
  const [wallB, setWallB] = useState(PRECAST_WALL_DEFAULTS.b)
  const [wallFriction, setWallFriction] = useState(PRECAST_WALL_DEFAULTS.friction)
  const [wallMu, setWallMu] = useState(PRECAST_WALL_DEFAULTS.mu)
  // Reinforcement (percent of the gross area) and the base dowels (kN, kN/mm): the two bars at an end of the assembly, and at an interior edge.
  const [wallWebRho, setWallWebRho] = useState(PRECAST_WALL_DEFAULTS.wallRho * 100)
  const [wallBoundaryRho, setWallBoundaryRho] = useState(PRECAST_WALL_DEFAULTS.boundaryRho * 100)
  const [wallSpliceRho, setWallSpliceRho] = useState(PRECAST_WALL_DEFAULTS.spliceRho * 100)
  const [wallBoundaryRatio, setWallBoundaryRatio] = useState(PRECAST_WALL_DEFAULTS.boundaryRatio * 100)
  const [dowelEnd, setDowelEnd] = useState({ Fy: PRECAST_WALL_DEFAULTS.dowelEnd.Fy / 1e3, K: PRECAST_WALL_DEFAULTS.dowelEnd.K / 1e6, b: PRECAST_WALL_DEFAULTS.dowelEnd.b })
  const [dowelJoint, setDowelJoint] = useState({ Fy: PRECAST_WALL_DEFAULTS.dowelJoint.Fy / 1e3, K: PRECAST_WALL_DEFAULTS.dowelJoint.K / 1e6, b: PRECAST_WALL_DEFAULTS.dowelJoint.b })

  const [studBusy, setStudBusy] = useState(false)
  const [studError, setStudError] = useState('')
  function createStudBuilding(params: StudBuildingParams) {
    setStudError('')
    try {
      const r = runOp('template.apply', { name: 'studBuilding', params })
      if (r.diagnostics?.length) setStudError(r.diagnostics[0].message)
    } catch (e) { setStudError(e instanceof Error ? e.message : String(e)) }
  }

  // BC Rowhouse: the model, then its drawing sheets as underlays (the model is still made when the PDF can't be fetched or stored).
  async function createRowhouse() {
    setStudBusy(true); setStudError('')
    let file: string | null = null
    try {
      const res = await fetch(ROWHOUSE_PDF.url)
      if (res.ok) file = await putPdf(await res.arrayBuffer(), ROWHOUSE_PDF.fileName)
    } catch { file = null }
    setStudBusy(false)
    runOp('template.apply', { name: 'rowhouse', sheets: file })
  }

  // Tower (the stress-test model)
  const [tower, setTower] = useState<TowerParams>(TOWER_DEFAULTS)
  const towerFields: [Exclude<keyof TowerParams, 'core' | 'areas'>, string, number, number][] = [
    ['stories', 'Stories', 1, 1], ['storyH', 'Story height (m)', 0.1, 0.5], ['baysX', 'Bays in X', 1, 1], ['bayX', 'Bay width in X (m)', 0.1, 0.5],
    ['baysY', 'Bays in Y', 1, 1], ['bayY', 'Bay width in Y (m)', 0.1, 0.5], ['mesh', 'Slab elements per bay side', 1, 1],
  ]
  const towerCount = useMemo(() => towerSize(tower), [tower])

  // Wall on a pad footing
  const [wallFooting, setWallFooting] = useState<WallFootingParams>(WALL_FOOTING_DEFAULTS)
  const wallFootingFields: [Exclude<keyof WallFootingParams, 'compressionOnly'>, string, number, number][] = [
    ['wallLength', 'Wall length (m)', 0.5, 0.5], ['wallHeight', 'Wall height (m)', 0.5, 0.5], ['wallThickness', 'Wall thickness (m)', 0.1, 0.05],
    ['footingLength', 'Footing length (m)', 0.5, 0.5], ['footingWidth', 'Footing width (m)', 0.5, 0.25], ['footingThickness', 'Footing thickness (m)', 0.2, 0.1],
    ['meshSize', 'Mesh size (m)', 0.05, 0.05], ['ks', 'Subgrade modulus ks (MN/m³)', 1, 5], ['dead', 'Dead load on top (kN/m)', 0, 10],
    ['live', 'Live load on top (kN/m)', 0, 10], ['lateral', 'Lateral load at the top (kN)', 0, 25],
  ]

  // Multi-span beam
  const [beam, setBeam] = useState<BeamParams>(BEAM_DEFAULTS)
  const [beamSpans, setBeamSpans] = useState(BEAM_DEFAULTS.spans.join(', '))
  const beamFields: [Exclude<keyof BeamParams, 'spans' | 'ends' | 'patternLive'>, string, number, number][] = [
    ['leftOverhang', 'Left overhang (m)', 0, 0.5], ['rightOverhang', 'Right overhang (m)', 0, 0.5], ['E', 'E (GPa)', 1, 5], ['I', 'I (10⁶ mm⁴)', 1, 10],
    ['A', 'A (mm²)', 100, 500], ['elementsPerSpan', 'Elements per span', 1, 1], ['dead', 'Dead load (kN/m)', 0, 1], ['live', 'Live load (kN/m)', 0, 1],
    ['point', 'Point load (kN)', 0, 5], ['pointAt', 'Point load at x (m)', 0, 0.5],
  ]
  const beamErrors = beamProblems({ ...beam, spans: parseSpans(beamSpans) })

  // Braced frames
  const [braced, setBraced] = useState<{ cbf: BracedFrameParams; ebf: BracedFrameParams }>({ cbf: CBF_DEFAULTS, ebf: EBF_DEFAULTS })
  const bracedFields: [keyof BracedFrameParams, string, number, number][] = [
    ['stories', 'Stories', 1, 1], ['storyH', 'Story height (m)', 1, 0.1], ['bays', 'Bays', 1, 1], ['bayW', 'Bay width (m)', 1, 0.5],
    ['braceArea', 'Brace area (mm²)', 100, 500], ['drift', 'Pushover roof drift (%)', 0.1, 0.25],
  ]
  const setBracedParam = (kind: 'cbf' | 'ebf', patch: Partial<BracedFrameParams>) => setBraced((b) => ({ ...b, [kind]: { ...b[kind], ...patch } }))

  function select(c: Choice) {
    setChoice(c)
    setStep(2)
  }

  function handleCreate() {
    if (choice === 'new') runOp('project.init', { ndm, ndf, units: UNIT_PRESETS.find((p) => p.id === unitPreset)?.units })
    else if (choice === 'momentCurvature') runOp('template.apply', { name: 'momentCurvature' })
    else if (choice === 'cantilever') runOp('template.apply', { name: 'cantilever', params: { n: cantN, h: cantH, eleType: cantEle } })
    else if (choice === 'frame') runOp('template.apply', { name: 'frame', params: { stories, storyH, bays, bayW, eleType: frameEle, base: frameBase } })
    else if (choice === 'frame3d') runOp('template.apply', { name: 'frame3d', params: { stories: stories3, storyH: storyH3, baysX, bayX, baysY, bayY } })
    else if (choice === 'plate') runOp('template.apply', { name: 'plate', params: { nx: plateNx, ny: plateNy, lx: plateLx, ly: plateLy, h: plateH } })
    else if (choice === 'precastWall') {
      const storyHeights = wallStories.split(/[\s,;]+/).map(Number).filter((h) => Number.isFinite(h) && h > 0)
      runOp('template.apply', { name: 'precastWall', params: {
        panels: wallPanels, panelWidth: wallWidth, panelHeight: wallHeight, thickness: wallThickness, ...(storyHeights.length ? { storyHeights } : {}),
        connectorsPerJoint: wallConnectors, Kv: wallKv * 1e6, Fy: wallFy * 1e3, b: wallB, friction: wallFriction, mu: wallMu,
        wallRho: wallWebRho / 100, boundaryRho: wallBoundaryRho / 100, spliceRho: wallSpliceRho / 100, boundaryRatio: wallBoundaryRatio / 100,
        dowelEnd: { Fy: dowelEnd.Fy * 1e3, K: dowelEnd.K * 1e6, b: dowelEnd.b }, dowelJoint: { Fy: dowelJoint.Fy * 1e3, K: dowelJoint.K * 1e6, b: dowelJoint.b },
      } })
    } else if (choice === 'rowhouse') void createRowhouse()
    else if (choice === 'studTests') runOp('template.apply', { name: 'studTests' })
    else if (choice === 'matFoundation') runOp('template.apply', { name: 'matFoundation' })
    else if (choice === 'precastFrame' || choice === 'spreadFootings' || choice === 'coreFooting' || choice === 'strapFooting') runOp('template.apply', { name: choice })
    else if (choice === 'wallFooting') runOp('template.apply', { name: 'wallFooting', params: wallFooting })
    else if (choice === 'beam') runOp('template.apply', { name: 'beam', params: { ...beam, spans: parseSpans(beamSpans) } })
    else if (choice === 'cbf' || choice === 'ebf') runOp('template.apply', { name: 'bracedFrame', params: braced[choice] })
    else if (choice === 'flatPlate') runOp('template.apply', { name: 'flatPlate' })
    else if (choice === 'irregularSlab') runOp('template.apply', { name: 'irregularSlab' })
    else if (choice === 'tower') runOp('template.apply', { name: 'tower', params: tower })
  }

  function handleLoad() {
    const r = preview?.result
    if (!r) return
    if (r.project) runOp('project.open', { doc: r.project, fileName: preview.fileName })
    else runOp('project.init', initParamsOf(r))
  }

  const step2Title: Record<Choice, string> = {
    load: preview?.result.project ? 'Open Project' : 'Import Model',
    new: 'New Model',
    grid: 'Grid only',
    momentCurvature: 'Moment-Curvature',
    cantilever: 'Cantilever Column',
    frame: '2D Frame',
    frame3d: '3D Frame',
    plate: 'Plate',
    precastWall: 'Precast Wall',
    tower: 'Tower',
    studBuilding: 'Stud-wall building',
    rowhouse: 'BC Rowhouse',
    studTests: 'Stud-wall load paths',
    matFoundation: 'Mat foundation on soil springs',
    precastFrame: 'Precast portal frame',
    spreadFootings: 'Spread footings',
    coreFooting: 'Core on a footing',
    strapFooting: 'Strap footing',
    wallFooting: 'Wall on a pad footing',
    beam: 'Multi-span beam',
    cbf: 'Concentrically braced frame',
    ebf: 'Eccentrically braced frame',
    flatPlate: 'Flat plate',
    irregularSlab: 'Irregular slab',
  }

  return (
    <Dialog
      open
      onOpenChange={(_open, eventDetails) => {
        if (eventDetails.reason === 'outside-press' || eventDetails.reason === 'focus-out') eventDetails.cancel()
      }}
    >
      {/* At most 75% of the screen, centred; the template gallery is wider (4 per row), the forms after it stay narrow. */}
      <DialogContent className={`flex max-h-[75dvh] flex-col ${step === 1 ? 'sm:max-w-[min(75vw,64rem)]' : 'sm:max-w-lg'}`}>
        {step === 1 && (
          <>
            <DialogHeader>
              <DialogTitle>PySees</DialogTitle>
            </DialogHeader>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Card title="New" description="Start from scratch with custom ndm/ndf." icon={<FilePlus />} onClick={() => select('new')} />
              <Card title="Load" description="Open a saved project (.py)." icon={<FolderOpen />} onClick={() => void pickFile(OPEN_ACCEPT)} />
              <Card title="Import" description="From ETABS (.e2k), Perform-3D (ECHO.txt) or an OpenSees script (.tcl, .py)." icon={<FileInput />} onClick={() => void pickFile(IMPORT_ACCEPT)} />
            </div>
            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide pt-1">Templates</p>
            {/* The templates scroll; the header and New / Load / Import stay in view however short the window. */}
            <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 pb-1">
            {TEMPLATE_SECTIONS.map((section) => (
              <Collapsible key={section.title} defaultOpen className="pb-2">
                <CollapsibleTrigger className="group flex w-full items-center gap-1 py-1 text-left text-xs font-medium text-muted-foreground hover:text-foreground">
                  <ChevronRight className="size-3.5 transition-transform group-data-[panel-open]:rotate-90" />
                  {section.title}<span className="font-normal">· {section.cards.length}</span>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className="grid grid-cols-2 gap-2 pt-1 sm:grid-cols-4">
                    {section.cards.map((c) => <Card key={c.choice} title={c.title} description={c.description} image={c.image} onClick={() => select(c.choice)} />)}
                  </div>
                </CollapsibleContent>
              </Collapsible>
            ))}
            </div>
          </>
        )}

        {step === 2 && choice && (
          <>
            <DialogHeader>
              <div className="flex items-center gap-2">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button variant="ghost" size="icon-sm" aria-label="Back" onClick={() => setStep(1)}>
                        <ArrowLeft />
                      </Button>
                    }
                  />
                  <TooltipContent>Back</TooltipContent>
                </Tooltip>
                <DialogTitle>{step2Title[choice]}</DialogTitle>
              </div>
            </DialogHeader>

            {/* A long form scrolls between the header and the Create / Open button. */}
            <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">

            {choice === 'load' && preview && (
              <div className="grid gap-3 py-2">
                <p className="text-sm font-medium">{preview.fileName}</p>
                <ImportPreviewBody preview={preview} replacing={false} />
              </div>
            )}

            {choice === 'new' && (
              <div className="grid gap-4 py-2">
                <div className="grid gap-1.5">
                  <Label>Dimensions (ndm)</Label>
                  <Select
                    value={String(ndm)}
                    onValueChange={(v) => { const n = Number(v) as 2 | 3; setNdm(n); setNdf(n === 2 ? 3 : 6) }}
                  >
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="2">2D</SelectItem>
                      <SelectItem value="3">3D</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-1.5">
                  <Label>Units (fixed for the model)</Label>
                  <Select value={unitPreset} onValueChange={(v) => setUnitPreset(v ?? NO_UNITS)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {UNIT_PRESETS.map((p) => <SelectItem key={p.id} value={p.id}>{p.label}</SelectItem>)}
                      <SelectItem value={NO_UNITS}>None (plain numbers)</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] text-muted-foreground">Analysis is unitless: every value you enter must be in this one consistent system. Display units can be changed later (Edit › Units).</p>
                </div>
                <div className="grid gap-1.5">
                  <Label>DOFs per node (ndf)</Label>
                  <Input
                    type="number"
                    value={ndf}
                    min={1}
                    max={6}
                    onChange={(e) => setNdf(Math.max(1, Math.min(6, Number(e.target.value))))}
                  />
                </div>
              </div>
            )}

            {choice === 'momentCurvature' && (
              <div className="py-2 text-sm text-muted-foreground space-y-1">
                <p>Creates a 2D model (ndm=2, ndf=3) with:</p>
                <ul className="list-disc list-inside space-y-0.5">
                  <li>2 nodes at the origin (zerolength element)</li>
                  <li>Fixed end at node 1</li>
                  <li>Steel01 — Fy=400 MPa, E=200 GPa, b=0.01</li>
                  <li>Concrete01 — fpc=−30 MPa, epsu=0.006</li>
                  <li>Fiber section: 300×500 mm, 4×Ø20 mm corner bars (40 mm cover)</li>
                </ul>
              </div>
            )}

            {choice === 'cantilever' && (
              <div className="grid gap-4 py-2">
                <div className="grid grid-cols-2 gap-3">
                  <div className="grid gap-1.5">
                    <Label>Elements (n)</Label>
                    <Input type="number" value={cantN} min={1} onChange={(e) => setCantN(Math.max(1, Number(e.target.value)))} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Height (m)</Label>
                    <Input type="number" value={cantH} min={0.1} step={0.5} onChange={(e) => setCantH(Math.max(0.1, Number(e.target.value)))} />
                  </div>
                </div>
                <div className="grid gap-1.5">
                  <Label>Element type</Label>
                  <Select value={cantEle} onValueChange={(v) => setCantEle(v as CantileverParams['eleType'])}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="elasticBeamColumn">elasticBeamColumn</SelectItem>
                      <SelectItem value="dispBeamColumn">dispBeamColumn (RC fiber)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}

            {choice === 'frame' && (
              <div className="grid gap-4 py-2">
                <div className="grid grid-cols-2 gap-3">
                  <div className="grid gap-1.5">
                    <Label>Stories</Label>
                    <Input type="number" value={stories} min={1} onChange={(e) => setStories(Math.max(1, Number(e.target.value)))} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Story height (m)</Label>
                    <Input type="number" value={storyH} min={0.1} step={0.5} onChange={(e) => setStoryH(Math.max(0.1, Number(e.target.value)))} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Bays</Label>
                    <Input type="number" value={bays} min={1} onChange={(e) => setBays(Math.max(1, Number(e.target.value)))} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Bay width (m)</Label>
                    <Input type="number" value={bayW} min={0.1} step={0.5} onChange={(e) => setBayW(Math.max(0.1, Number(e.target.value)))} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="grid gap-1.5">
                    <Label>Element type</Label>
                    <Select value={frameEle} onValueChange={(v) => setFrameEle(v as FrameParams['eleType'])}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="elasticBeamColumn">elasticBeamColumn</SelectItem>
                        <SelectItem value="dispBeamColumn">dispBeamColumn (RC fiber)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Base condition</Label>
                    <Select value={frameBase} onValueChange={(v) => setFrameBase(v as FrameParams['base'])}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="fixed">Fixed</SelectItem>
                        <SelectItem value="pinned">Pinned</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </div>
            )}

            {choice === 'frame3d' && (
              <div className="grid gap-4 py-2">
                <div className="grid grid-cols-2 gap-3">
                  <div className="grid gap-1.5">
                    <Label>Stories</Label>
                    <Input type="number" value={stories3} min={1} onChange={(e) => setStories3(Math.max(1, Number(e.target.value)))} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Story height (m)</Label>
                    <Input type="number" value={storyH3} min={0.1} step={0.5} onChange={(e) => setStoryH3(Math.max(0.1, Number(e.target.value)))} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Bays in X</Label>
                    <Input type="number" value={baysX} min={1} onChange={(e) => setBaysX(Math.max(1, Number(e.target.value)))} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Bay width in X (m)</Label>
                    <Input type="number" value={bayX} min={0.1} step={0.5} onChange={(e) => setBayX(Math.max(0.1, Number(e.target.value)))} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Bays in Y</Label>
                    <Input type="number" value={baysY} min={1} onChange={(e) => setBaysY(Math.max(1, Number(e.target.value)))} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Bay width in Y (m)</Label>
                    <Input type="number" value={bayY} min={0.1} step={0.5} onChange={(e) => setBayY(Math.max(0.1, Number(e.target.value)))} />
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">3D model (ndm=3, ndf=6), Z up.</p>
              </div>
            )}

            {choice === 'plate' && (
              <div className="grid gap-4 py-2">
                <div className="grid grid-cols-2 gap-3">
                  <div className="grid gap-1.5">
                    <Label>Elements in X</Label>
                    <Input type="number" value={plateNx} min={1} onChange={(e) => setPlateNx(Math.max(1, Math.trunc(Number(e.target.value))))} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Elements in Y</Label>
                    <Input type="number" value={plateNy} min={1} onChange={(e) => setPlateNy(Math.max(1, Math.trunc(Number(e.target.value))))} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Length in X (m)</Label>
                    <Input type="number" value={plateLx} min={0.1} step={0.5} onChange={(e) => setPlateLx(Math.max(0.1, Number(e.target.value)))} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Width in Y (m)</Label>
                    <Input type="number" value={plateLy} min={0.1} step={0.5} onChange={(e) => setPlateLy(Math.max(0.1, Number(e.target.value)))} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Thickness (m)</Label>
                    <Input type="number" value={plateH} min={0.01} step={0.05} onChange={(e) => setPlateH(Math.max(0.01, Number(e.target.value)))} />
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">3D model (ndm=3, ndf=6), Z up, clamped along x = 0. Four-node MITC4 shells.</p>
              </div>
            )}

            {choice === 'tower' && (
              <div className="grid gap-4 py-2">
                <div className="grid grid-cols-2 gap-3">
                  {towerFields.map(([key, label, min, step]) => (
                    <div key={key} className="grid gap-1.5">
                      <Label>{label}</Label>
                      <Input type="number" value={tower[key]} min={min} step={step} onChange={(e) => { const v = Math.max(min, Number(e.target.value)); setTower((t) => ({ ...t, [key]: step === 1 ? Math.trunc(v) : v })) }} />
                    </div>
                  ))}
                </div>
                <Label className="flex items-center gap-2 font-normal"><Checkbox checked={tower.core !== false} onCheckedChange={(c) => setTower((t) => ({ ...t, core: !!c }))} />Concrete core: two C-shaped shear walls with coupling beams</Label>
                <Label className="flex items-center gap-2 font-normal"><Checkbox checked={!!tower.areas} onCheckedChange={(c) => setTower((t) => ({ ...t, areas: !!c }))} />Slabs and walls as area objects, meshed when the model runs</Label>
                <p className="text-xs text-muted-foreground">
                  3D model (ndm=3, ndf=6), Z up: 600×600 columns, 400×700 beams on every gridline, a 200 mm ShellMITC4 slab per level under self-weight
                  and 3.5 kPa. The core (when the plan has a bay to spare on every side of it) sits at the plan centre: 300 mm elastic shell walls, a shaft
                  with no slab, and 400×800 coupling beams across the opening between the Cs at every floor. Eigen (6 modes) then gravity. {towerCount.nodes.toLocaleString()} nodes, {towerCount.elements.toLocaleString()} elements,
                  {' '}{towerCount.dofs.toLocaleString()} DOFs.
                </p>
              </div>
            )}

            {choice === 'precastWall' && (
              <div className="grid gap-4 py-2">
                <div className="grid grid-cols-3 gap-3">
                  <div className="grid gap-1.5">
                    <Label>Panels</Label>
                    <Input type="number" value={wallPanels} min={1} onChange={(e) => setWallPanels(Math.max(1, Math.trunc(Number(e.target.value))))} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Panel width (m)</Label>
                    <Input type="number" value={wallWidth} min={0.5} step={0.1} onChange={(e) => setWallWidth(Math.max(0.5, Number(e.target.value)))} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Panel height (m)</Label>
                    <Input type="number" value={wallHeight} min={2} step={0.5} onChange={(e) => setWallHeight(Math.max(2, Number(e.target.value)))} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Thickness (m)</Label>
                    <Input type="number" value={wallThickness} min={0.05} step={0.01} onChange={(e) => setWallThickness(Math.max(0.05, Number(e.target.value)))} />
                  </div>
                  <div className="grid gap-1.5 col-span-2">
                    <Label>Story heights (m), bottom up</Label>
                    <Input value={wallStories} onChange={(e) => setWallStories(e.target.value)} placeholder="4.27, 3.66, 3.66" />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Connectors per joint</Label>
                    <Input type="number" value={wallConnectors} min={1} onChange={(e) => setWallConnectors(Math.max(1, Math.trunc(Number(e.target.value))))} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Connector Kv (kN/mm)</Label>
                    <Input type="number" value={wallKv} min={0.001} step={10} onChange={(e) => setWallKv(Math.max(0.001, Number(e.target.value)))} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Connector Fy (kN)</Label>
                    <Input type="number" value={wallFy} min={1} step={10} onChange={(e) => setWallFy(Math.max(1, Number(e.target.value)))} />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Post-yield ratio</Label>
                    <Input type="number" value={wallB} min={0} max={1} step={0.001} onChange={(e) => setWallB(Math.min(1, Math.max(0, Number(e.target.value))))} />
                  </div>
                </div>
                <div className="grid gap-1.5">
                  <Label className="text-xs font-medium">Reinforcement (% of gross area)</Label>
                  <div className="grid grid-cols-4 gap-3">
                    <div className="grid gap-1.5">
                      <Label>Web</Label>
                      <Input type="number" value={wallWebRho} min={0} max={20} step={0.05} onChange={(e) => setWallWebRho(Math.min(20, Math.max(0, Number(e.target.value))))} />
                    </div>
                    <div className="grid gap-1.5">
                      <Label>Boundary</Label>
                      <Input type="number" value={wallBoundaryRho} min={0} max={20} step={0.1} onChange={(e) => setWallBoundaryRho(Math.min(20, Math.max(0, Number(e.target.value))))} />
                    </div>
                    <div className="grid gap-1.5">
                      <Label>Splice extra</Label>
                      <Input type="number" value={wallSpliceRho} min={0} max={20} step={0.05} onChange={(e) => setWallSpliceRho(Math.min(20, Math.max(0, Number(e.target.value))))} />
                    </div>
                    <div className="grid gap-1.5">
                      <Label>Boundary length (%)</Label>
                      <Input type="number" value={wallBoundaryRatio} min={1} max={50} step={1} onChange={(e) => setWallBoundaryRatio(Math.min(50, Math.max(1, Number(e.target.value))))} />
                    </div>
                  </div>
                </div>
                <div className="grid gap-1.5">
                  <Label className="text-xs font-medium">Base dowels, 1 ft from each panel edge</Label>
                  {([['End of the assembly', dowelEnd, setDowelEnd], ['Interior edge', dowelJoint, setDowelJoint]] as const).map(([name, dowel, set]) => (
                    <div key={name} className="grid grid-cols-4 gap-3 items-end">
                      <span className="text-xs text-muted-foreground pb-2">{name}</span>
                      <div className="grid gap-1.5">
                        <Label>Yield (kN)</Label>
                        <Input type="number" value={dowel.Fy} min={0.1} step={10} onChange={(e) => set({ ...dowel, Fy: Math.max(0.1, Number(e.target.value)) })} />
                      </div>
                      <div className="grid gap-1.5">
                        <Label>Stiffness (kN/mm)</Label>
                        <Input type="number" value={dowel.K} min={0.1} step={10} onChange={(e) => set({ ...dowel, K: Math.max(0.1, Number(e.target.value)) })} />
                      </div>
                      <div className="grid gap-1.5">
                        <Label>Hardening</Label>
                        <Input type="number" value={dowel.b} min={0} max={1} step={0.005} onChange={(e) => set({ ...dowel, b: Math.min(1, Math.max(0, Number(e.target.value))) })} />
                      </div>
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-3 gap-3 items-end">
                  <label className="flex items-center gap-2 text-sm col-span-2">
                    <input type="checkbox" checked={wallFriction} onChange={(e) => setWallFriction(e.target.checked)} />
                    Base shear by friction on the bearings
                  </label>
                  <div className="grid gap-1.5">
                    <Label>Friction coefficient</Label>
                    <Input type="number" value={wallMu} min={0} step={0.05} disabled={!wallFriction} onChange={(e) => setWallMu(Math.max(0, Number(e.target.value)))} />
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">
                  2D model (ndm=2, ndf=3), the paper's four-panel benchmark. Panels are fiber beam columns, joined by Steel02 shear connectors and standing on compression-only bearings, Steel02 dowels and a stabilizing shear spring. Other values (concrete and steel strengths, bearings, gravity, lateral pattern) take the paper's values and are editable in the model.
                  Friction runs in Carapace only; an exported script carries it as a warning, so turn it off for a model that runs the same in OpenSees.
                </p>
              </div>
            )}

            {choice === 'grid' && <GridTemplateForm />}

            {choice === 'rowhouse' && (
              <div className="grid gap-2 py-1 text-sm">
                <p>The CMHC Housing Design Catalogue's BC rowhouse (sheets A101–A103, S101–S103): two units on grids 1–5 / A–D, in N, mm.</p>
                <ul className="list-disc pl-5 text-xs text-muted-foreground space-y-1">
                  <li>20 stud walls (2x6 SPF @ 400, 12.5 mm ply) with the drawings' windows and doors, including the interior bearing walls by the stairs, held down to the foundation, the wall below or the cantilever.</li>
                  <li>Second floor framed as on S102: a 610 mm cantilever backing onto (5) and (3) 2x12 beams, east–west joists to the interior walls, open stair voids; roof framing east–west. Rigid diaphragms at both levels.</li>
                  <li>Dead, live and snow area loads, then an equivalent static earthquake in X (Y has factor 0).</li>
                  <li>Plans as underlays on each level (structural sheets hidden; turn them on in Underlays).</li>
                  <li>Not modelled yet: two-sided shear walls (SW2-B), the gable roof and wall self-weight.</li>
                </ul>
                {studError && <p className="text-xs text-destructive">{studError}</p>}
              </div>
            )}

            {choice === 'beam' && (
              <div className="grid gap-4 py-2">
                <div className="grid gap-1.5">
                  <Label>Spans (m, between supports)</Label>
                  <Input value={beamSpans} onChange={(e) => setBeamSpans(e.target.value)} placeholder="6, 8, 6" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  {beamFields.map(([key, label, min, step]) => (
                    <div key={key} className="grid gap-1.5">
                      <Label>{label}</Label>
                      <Input type="number" value={beam[key]} min={min} step={step} onChange={(e) => setBeam((b) => ({ ...b, [key]: Math.max(min, Number(e.target.value)) }))} />
                    </div>
                  ))}
                  <div className="grid gap-1.5">
                    <Label>End supports</Label>
                    <Select items={[{ value: 'pinned', label: 'Pinned and rollers' }, { value: 'fixed', label: 'Fixed ends' }]} value={beam.ends} onValueChange={(v) => v && setBeam((b) => ({ ...b, ends: v as BeamParams['ends'] }))}>
                      <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="pinned">Pinned and rollers</SelectItem><SelectItem value="fixed">Fixed ends</SelectItem></SelectContent>
                    </Select>
                  </div>
                </div>
                <Label className="flex items-center gap-2 font-normal"><Checkbox checked={beam.patternLive} onCheckedChange={(c) => setBeam((b) => ({ ...b, patternLive: !!c }))} />Pattern live load (alternate spans as two more cases)</Label>
                {beamErrors.map((m) => <p key={m} className="text-xs text-destructive">{m}</p>)}
                <p className="text-xs text-muted-foreground">2D (N, m): elastic elements, pinned at the first support and on rollers at the others (or fixed at both ends). Each load case runs as its own held static stage, so the Results ribbon's case list and "Case only" show them one at a time and Combos adds them up.</p>
              </div>
            )}

            {(choice === 'cbf' || choice === 'ebf') && (() => {
              const kind = choice, b = braced[kind], problems = bracedFrameProblems(b)
              return (
                <div className="grid gap-4 py-2">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="col-span-2 grid gap-1.5">
                      <Label>Configuration</Label>
                      <Select items={CONFIGURATIONS[kind]} value={b.configuration} onValueChange={(v) => v && setBracedParam(kind, { configuration: v as BracedFrameParams['configuration'] })}>
                        <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                        <SelectContent>{CONFIGURATIONS[kind].map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    {bracedFields.map(([key, label, min, step]) => (
                      <div key={key} className="grid gap-1.5">
                        <Label>{label}</Label>
                        <Input type="number" value={b[key] as number} min={min} step={step} onChange={(e) => { const v = Math.max(min, Number(e.target.value)); setBracedParam(kind, { [key]: step === 1 ? Math.trunc(v) : v }) }} />
                      </div>
                    ))}
                    {kind === 'ebf' && (
                      <div className="grid gap-1.5">
                        <Label>Link length (m)</Label>
                        <Input type="number" value={b.linkLength} min={0.2} step={0.1} onChange={(e) => setBracedParam(kind, { linkLength: Math.max(0.2, Number(e.target.value)) })} />
                      </div>
                    )}
                    <div className="grid gap-1.5">
                      <Label>Braced bays</Label>
                      <Select items={[{ value: 'middle', label: 'Middle' }, { value: 'ends', label: 'End bays' }, { value: 'all', label: 'All' }]} value={b.bracedBays} onValueChange={(v) => v && setBracedParam(kind, { bracedBays: v as BracedFrameParams['bracedBays'] })}>
                        <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                        <SelectContent><SelectItem value="middle">Middle</SelectItem><SelectItem value="ends">End bays</SelectItem><SelectItem value="all">All</SelectItem></SelectContent>
                      </Select>
                    </div>
                  </div>
                  <Label className="flex items-center gap-2 font-normal"><Checkbox checked={b.yielding} onCheckedChange={(c) => setBracedParam(kind, { yielding: !!c })} />Yielding braces (Steel02, 350 MPa); otherwise elastic</Label>
                  {problems.map((m) => <p key={m} className="text-xs text-destructive">{m}</p>)}
                  <p className="text-xs text-muted-foreground">
                    2D (N, m): W360×110 columns fixed at the base and W460×74 beams (elastic), braces as trusses. {kind === 'ebf' ? 'The link is an elastic segment of the beam between the brace ends (its shear yielding is not modelled). ' : ''}Dead and live on the beams are held, then a pushover with an inverted-triangle load to the roof drift.
                  </p>
                </div>
              )
            })()}

            {choice === 'wallFooting' && (
              <div className="grid gap-4 py-2">
                <div className="grid grid-cols-2 gap-3">
                  {wallFootingFields.map(([key, label, min, step]) => (
                    <div key={key} className="grid gap-1.5">
                      <Label>{label}</Label>
                      <Input type="number" value={wallFooting[key]} min={min} step={step} onChange={(e) => setWallFooting((p) => ({ ...p, [key]: Math.max(min, Number(e.target.value)) }))} />
                    </div>
                  ))}
                </div>
                <Label className="flex items-center gap-2 font-normal"><Checkbox checked={wallFooting.compressionOnly} onCheckedChange={(c) => setWallFooting((p) => ({ ...p, compressionOnly: !!c }))} />Compression-only soil (the footing can lift off)</Label>
                <p className="text-xs text-muted-foreground">
                  3D model (N, m, Z up): the wall is an area in the X–Z plane, centred on the footing (an area on soil springs); both are meshed when the model runs at the
                  mesh size, sharing nodes along the wall's base. A beam along the wall top spreads the line loads; the lateral load acts in the wall's plane at one end of
                  the top. Sliding springs hold the footing in plan. Dead and live are held, then the lateral load: see Contour › Bearing pressure.
                </p>
              </div>
            )}

            {(choice === 'precastFrame' || choice === 'spreadFootings' || choice === 'coreFooting' || choice === 'strapFooting' || choice === 'flatPlate' || choice === 'irregularSlab') && (
              <div className="grid gap-2 py-1 text-sm">
                <p>{TEMPLATE_SECTIONS.flatMap((g) => g.cards).find((c) => c.choice === choice)?.description}</p>
                <ul className="list-disc pl-5 text-xs text-muted-foreground space-y-1">
                  {choice === 'precastFrame' && <>
                    <li>2D (N, m): three 12 m bays, 7 m precast columns fixed in socket foundations, 0.5 × 1.0 m beams on corbels.</li>
                    <li>Each beam end has its own node tied to the column top in X and Y (equalDOF 1 2), so the beams are pinned: no moment reaches the columns.</li>
                    <li>Dead (double tees and topping 4 kPa over an 8 m bay, plus the beams) and snow are held, then wind at the column tops; the columns resist it as cantilevers.</li>
                  </>}
                  {choice === 'spreadFootings' && <>
                    <li>3D (N, m): a 2 × 2-bay, 4 m one-storey frame on nine square pad footings (2.2 m, 3.0 m under the interior column), 0.6 m thick.</li>
                    <li>Each footing is an area object on compression-only soil springs (ks = 30 MN/m³), meshed at 0.4 m when the model runs; sliding springs at each column base hold the frame in plan.</li>
                    <li>Gravity is held, then 180 kN per column in X rocks the footings: their windward edges lift. See Contour › Bearing pressure.</li>
                  </>}
                  {choice === 'coreFooting' && <>
                    <li>3D (N, m): two C-shaped 0.3 m walls, 12 m tall (an area per leg), on a 12 × 10 × 1.5 m footing on compression-only springs (ks = 30 MN/m³), meshed at 0.5 m.</li>
                    <li>Top beams carry 6 MN dead and 1.5 MN live from the floors; coupling beams span the 2 m opening between the Cs.</li>
                    <li>Gravity is held, then 2.4 MN of wind at the top overturns the core: the windward part of the footing lifts and the pressure piles up under the leeward edge.</li>
                  </>}
                  {choice === 'irregularSlab' && <>
                    <li>3D (kip, ft): one 8 in. slab area object (stepped and skewed edges, openings for the stair and the elevator shafts), meshed at 2 ft when the model runs; gridlines 1–10 and E–Q.</li>
                    <li>23 columns below it, 10 ft with fixed bases: mostly 12 in. blade columns 48–90 in. long, a few 16–30 in. rectangles and a 20 in. round one.</li>
                    <li>A 28 × 25 ft stair core of 12 in. walls up to the slab, with a middle wall between the stair and the elevators, the side walls cut by 7 ft 2 in. doors. Dead (self-weight and 25 psf) is held, then live (40 psf).</li>
                  </>}
                  {choice === 'flatPlate' && <>
                    <li>3D (N, m): 3 × 3 bays of 7 m, 4 m columns (fixed bases) and drop beams on the gridlines, under a 200 mm slab.</li>
                    <li>The slab is one area object with a 1.75 m mesh size; the beams and columns split where its mesh meets them when the model runs (View › Analysis shows it).</li>
                    <li>Eigen (6 modes), then gravity (self-weight and 3.5 kPa).</li>
                  </>}
                  {choice === 'strapFooting' && <>
                    <li>3D (N, m): an exterior column on the property line at the edge of its 2.5 × 3 m pad, strapped (0.6 × 1.2 m beam) to the interior column's 3 × 3 m pad 7 m away.</li>
                    <li>Both pads are 0.7 m area objects on compression-only springs (ks = 30 MN/m³), meshed at 0.25 m; the strap lies on them and bears on nothing between them.</li>
                    <li>Dead and live are held, then a little wind. Compare the exterior pad's bearing pressure with and without the strap (delete it and run again).</li>
                  </>}
                </ul>
              </div>
            )}

            {choice === 'matFoundation' && (
              <div className="grid gap-2 py-1 text-sm">
                <p>A combined mat foundation on Winkler soil springs, in N, m (3D, Z up), to try the area objects and soil springs.</p>
                <ul className="list-disc pl-5 text-xs text-muted-foreground space-y-1">
                  <li>Mat: one 30 × 20 × 1.2 m area object; core pad: a 6 × 6 × 2.0 m area in the mat's opening. Both on compression-only springs, ks = 20 MN/m³ along their normal, meshed at 1 m when the model runs (View › Analysis shows the mesh and the springs).</li>
                  <li>Fourteen 0.6 m columns, 4 m tall, on a 6 × 7 m grid (gridlines 1–5, A–C), and a core on the pad: two C-shaped 0.3 m walls (an area per leg) facing each other across a 2 m opening, with top and coupling beams carrying the core's 9 MN dead load.</li>
                  <li>Gridline 6: an exterior column on a 4 × 4 × 0.8 m pad footing (an area on the same springs), tied to the mat by a 0.6 × 1.2 m strap beam on line springs (ks × 0.6 m, compression only) up to the footing, meshed at compile into 0.5 m pieces.</li>
                  <li>Corner node springs along X and Y (100 MN/m) hold the mat in plan.</li>
                  <li>Dead and live are held, then Overturning (6 MN up on line 1, 6 MN down on line 5, 300 kN per column and 2 MN on the core in X) lifts the west edge off the soil. Look at Contour › Bearing pressure, the deformed shape, and the strap in the member detail panel.</li>
                </ul>
              </div>
            )}

            {choice === 'studTests' && (
              <div className="grid gap-2 py-1 text-sm">
                <p>A test rig of common light-frame conditions, side by side along X on grid A (grid lines T1–T22 mark each scenario), in N, mm.</p>
                <ul className="list-disc pl-5 text-xs text-muted-foreground space-y-1">
                  <li>T1 three-storey wall, T2 window and door, T3 post under a beam, T4 post onto a header, T5 misaligned studs, T6 point load between studs (direct and beam top plate), T7 girder on an end post, T8 interior bearing wall under a continuous floor, T9 wall on a transfer beam, T10 offset openings, T11 gravity and wind, T12–T14 waterfalls (two point loads down a stack of headers: even, uneven, between studs), T15 trapezoid room with a skewed bearing wall, T16 wall on cantilevered joists (joist elements), T17 wall partly on a beam, T18 transfer beam with a point load, T19 shorter wall in the stack with wind (uplift onto a header), T20 opening mid-stack, T21 four walls at a common post, T22 joists between studs (attach points on the top plate).</li>
                  <li>2x6 S-P-F at 400, direct top plates, O86 bearing; walls braced out of plane at their tops.</li>
                  <li>Dead and Live run with the sheathing uninstalled (gravity down the framing, as a hand takedown), then the sheathing is installed and Wind runs. View stud and post forces in the axial view's Members mode.</li>
                </ul>
              </div>
            )}

            {choice === 'studBuilding' && <>{studError && <p className="text-xs text-destructive">{studError}</p>}<StudBuildingForm busy={studBusy} onCreate={createStudBuilding} /></>}

            </div>

            {choice !== 'studBuilding' && choice !== 'grid' && <div className="flex justify-end">
              {choice === 'load'
                ? <Button disabled={!preview || !canImport(preview.result)} onClick={handleLoad}>{preview?.result.project ? 'Open' : 'Import'}</Button>
                : <Button disabled={studBusy || (choice === 'beam' && beamErrors.length > 0) || ((choice === 'cbf' || choice === 'ebf') && bracedFrameProblems(braced[choice]).length > 0)} onClick={handleCreate}>Create Model</Button>}
            </div>}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
