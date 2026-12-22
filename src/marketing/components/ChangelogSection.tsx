import type { ReactNode } from 'react'
import { Button } from '@/app/components/ui/button'
import { Badge } from '@/app/components/ui/badge'
import { ChevronDown } from 'lucide-react'
import { Link } from 'react-router-dom'

type ChangelogItem = {
  version: string
  date: string
  title: string
  subtitle: string
  content: ReactNode
  new: string[]
  updates: string[]
  bugs: string[]
}

const CHANGELOG_ITEMS: ChangelogItem[] = [
  {
    version: 'v0.15.0',
    date: 'December 22, 2026',
    title: 'Wall Force Diagrams and a Section Box You Can Drag',
    subtitle: 'See wall forces in the model, without the mesh in the way, and cut the view with the mouse.',
    content: (
      <>
        <p>Pick P, V2, V3, T, M2 or M3 and every wall now draws that force up its centreline, story by story. Point at a wall to read all six at its bottom and top. Walls and floors fade to thin outlines behind the diagrams, and their mesh is hidden.</p>
        <p>The section box is now in the scene. Turn it on with <strong>Box</strong> in the View tab and drag the arrow on any face: the model is cut there as you drag. Hold Shift to slide the whole box, for example to move a slice along a building.</p>
      </>
    ),
    new: [
      'Force diagrams for walls: P, V2, V3, T, M2 and M3 up each wall, with their own size setting',
      'Point at a wall with a force shown to see its forces at the bottom and top',
      'A section box with a drag arrow on each face, which can also be fitted to the selection',
    ],
    updates: [
      'The section box cuts objects at its faces instead of hiding every object that isn\'t fully inside',
      'Walls and floors fade behind force diagrams, without their mesh',
      'The Analysis mesh button works after a run too, and mesh lines inside walls and floors are thin',
      'The largest and smallest values shown with a force include the walls',
    ],
    bugs: [
      'Floors for diaphragm and mass only stay visible after a run',
      'ETABS walls with both a pier and a spandrel label keep their pier name, so the whole pier adds up',
      'A failed browser run says why, instead of "[object Object]"',
    ],
  },
  {
    version: 'v0.14.0',
    date: 'December 22, 2026',
    title: 'Wall Forces and Lighter Floors',
    subtitle: 'One set of forces per wall, floors that only tie a story together, and much faster response spectrum runs.',
    content: (
      <>
        <p>Each wall now reports a single P, V2, V3, T, M2 and M3 at its bottom and top. The Walls table in the Results tab lists them story by story for any case or combination, and Reactions draws a supported wall's base forces as one result instead of one per mesh node. Walls with the same label on a story act as one, so the pier labels of an imported ETABS model carry over.</p>
        <p>A floor area can be set to <strong>Diaphragm and mass only</strong>. It makes the rigid diaphragm, adds its mass and sends its gravity load to the walls and beams around it, one way or two way, without being meshed into shells. Imported ETABS membrane floors on a rigid diaphragm use it, which makes a typical building model many times smaller.</p>
        <p>Response spectrum cases share one eigenvalue solution, and their results take much less memory. Large buildings with many spectrum cases that used to run out of browser memory can now finish.</p>
        <p><strong>If you use disabled analyses:</strong> a static analysis that lists its load patterns now applies only those. Patterns used only by disabled analyses, or by none, are left out of runs and exported scripts. Earlier versions added them to the first static analysis.</p>
      </>
    ),
    new: [
      'Walls in the Results tab: P, V2, V3, T, M2 and M3 per wall and story, with a supported wall\'s reactions drawn as one',
      'Diaphragm and mass only: floors without shells that carry their mass and gravity load, one way or two way',
      'Enable all and Disable all in the Analysis panel',
    ],
    updates: [
      'Response spectrum cases on one model reuse its modes instead of solving them again, and use far less memory',
      'Member forces are named P, V2, V3, T, M2 and M3',
      'A static analysis that lists its load patterns applies only those: patterns used by disabled analyses, or by none, are left out of runs and exported scripts',
      'ETABS import: membrane floors on a rigid diaphragm aren\'t meshed, and torsional end releases and cardinal points follow ETABS',
      'Models load with the Model panel collapsed',
    ],
    bugs: [
      'Reaction totals no longer count story loads on rigid diaphragms twice',
      'Section cuts of a response spectrum case, or a combination with one, give the net force across the cut',
      'This case only is right for a static case after a response spectrum case',
      'Exported Tcl scripts with 2D zero-length elements run in OpenSees',
      'A force-based beam whose section fails to converge or fully yields fails the step instead of continuing or stopping the run',
      'Run options opens right away on large models',
      'Grid bubbles close together no longer flicker',
    ],
  },
  {
    version: 'v0.13.0',
    date: 'December 21, 2026',
    title: 'Import Your ETABS Models',
    subtitle: 'File › Import reads an ETABS .e2k file into a complete PySees project.',
    content: (
      <>
        <p>Export your building from ETABS as an .e2k text file, choose it in File › Import, and PySees rebuilds it: stories, grids, walls, floors, frames, supports, load patterns, the mass source, linear static, modal and response spectrum cases, and load combinations. Before anything is replaced, the preview counts what was read and lists everything that was approximated or skipped.</p>
        <p>Three ETABS behaviours come with it. A rigid diaphragm holds every node of its floor's mesh, not just the drawn corners. Seismic and wind user loads act at each floor's centre of mass. Floors with one-way load distribution send their area loads to the walls and beams along the span. You can see these loads in the viewport and under Assignments.</p>
        <p>This is a first version. Code-generated lateral loads, code spectra, accidental eccentricity and P-Delta aren't imported yet, and large buildings can make very large meshes. Check periods and base reactions against ETABS before relying on an imported model.</p>
      </>
    ),
    new: [
      'File › Import reads ETABS .e2k files',
      'Import in the New Model dialog, next to New and Load',
      'Rigid floor diaphragms over a floor\'s whole mesh, story loads at the centre of mass, and one-way floor loads on their supports',
      'Case name on static and response spectrum blocks, shown in the results and load combinations',
    ],
    updates: [
      'Assignments lists a floor\'s rigid diaphragm, story loads and line loads',
      'Native and Agent are always in the status bar: greyed out while not connected, with Reconnect, how to start pysees-mcp and a box for its pairing link',
      'Disconnecting pysees-mcp keeps the pairing, so reconnecting takes one click',
      'The status bar keeps the last run\'s progress and diagnostics after it ends, even while you edit the model',
    ],
    bugs: [
      'Saved projects that combine shell stiffness modifiers with a mass source open again',
      'Opening the Studio in a second tab no longer makes the browser forget its pysees-mcp pairing',
      'Pre-flight warnings no longer disappear when a run finishes',
      'Very large meshes no longer fail when rigid diaphragms are prepared for a run',
    ],
  },
  {
    version: 'v0.12.0',
    date: 'December 21, 2026',
    title: 'Earthquakes That Finish, and Why Steps Struggle',
    subtitle: 'Time histories recover from failed steps, and PySees shows what went wrong, where, and what it cost.',
    content: (
      <>
        <p>An earthquake block no longer stops at the first step that fails to converge. It retries the step with Newton, Krylov–Newton and a line search, then takes it in smaller pieces that halve on failure and grow back once they succeed. Later steps carry on at the size that worked instead of starting over, so a hard stretch of a record costs far less. You can switch it off with the block's Recover failed steps setting. Exported OpenSees scripts include the same recovery loop.</p>
        <p>While a run is going, the progress card shows a step being recovered: which attempt it is on, the piece size and how long the step has taken so far. It also shows how many steps needed recovery, the last failure and the slowest step, and Cancel takes effect within one attempt. Afterwards, Results › Convergence shows every step's cost coloured by what went wrong (diverging, oscillating, stalling, slow or singular), each failed attempt's iterations, and how much time each algorithm spent on steps it solved and on attempts that failed.</p>
        <p>For more detail, set Results › Options › Convergence diagnostics to High (about 10% slower). PySees then names the nodes that moved most in each failed attempt and the elements most likely to blame, lists the most nonlinear elements at the shown step, and can colour the deformed shape by hardening, flat branch or softening. Before a run, PySees warns about common causes of trouble: massless nodes held only by nonlinear elements, very stiff penalty springs, and flat post-yield branches. Each warning has Select to find the nodes and elements in the model.</p>
      </>
    ),
    new: [
      'Earthquake recovery: fallback algorithms, then smaller pieces whose size carries from step to step, with a cap on failed attempts',
      'Live recovery status in the progress card: the step being recovered, the piece size, steps recovered, the last failure and the slowest step',
      'Results › Convergence: step-cost timeline coloured by verdict, each failed attempt\'s iterations, totals by algorithm',
      'Results › Options › Convergence diagnostics: High names the nodes and elements behind each failure and shows the most nonlinear elements',
      'Nonlinearity overlay: deformed members coloured by hardening, flat branch or softening (colours in View › Appearance)',
      'Pre-flight warnings before a run, each with Select',
      'Local axes (Edit tab) turns 3D members about their length, by an angle or a vecxz',
    ],
    updates: [
      'KrylovNewton behaves as in OpenSees (the tangent is formed once per step)',
      'Exported OpenSees scripts include the earthquake recovery loop',
    ],
    bugs: [
      'Joints of staged elements are drawn where they connect instead of leaving a gap in the deformed shape',
    ],
  },
  {
    version: 'v0.11.0',
    date: 'December 14, 2026',
    title: 'Themes, Contours and a Tidier Studio',
    subtitle: 'Dark and light presets, contour lines with a readout, and the viewport styled your way.',
    content: (
      <>
        <p>View › Appearance gathers every colour, opacity and size the viewport draws with in one dialog. Pick a preset, Light, Dark, One Dark, Solarized Light or Solarized Dark, to set the interface and the scene together, then adjust any colour, the text size of labels or the size of symbols such as supports, nodes and reaction arrows. Your choices are kept in your browser and don't change the model.</p>
        <p>Shell contours default to the classic FEM rainbow, with turbo, viridis, a diverging blue–red map and others in Appearance. Turn on Contour lines to draw iso-lines at a round interval, such as every 2.5 kN·m/m, chosen in the units you're viewing. With Values on, pointing at a shell shows the value under the cursor.</p>
      </>
    ),
    new: [
      'View › Appearance: theme presets, interface theme, scene colours and opacities, text size and symbol size',
      'Contour colour maps: classic FEM rainbow (default), soft rainbow, turbo, viridis, blue–red and greyscale',
      'Contour lines at a round interval, shown in the contour legend',
      'Contour value under the pointer when Values is on',
      'Results › Display › Edges hides shell and area edges on the displaced shape',
      'Mode shapes: step through modes with the playback buttons, or pick one from a list with its period',
      'Wood frame results (Overall, Segments, Members) now cover joist floors as well as stud walls, including what each floor puts on its supports',
    ],
    updates: [
      'Shell and area edges on the displaced shape are a thin grey, so contours read through them; members stay blue',
      'Joist moment and shear are drawn along each joist (parabolic moment, linear shear) instead of as a constant',
      'The toolbar scrolls without a scrollbar: hover or click the arrows at its edges, or use the mouse wheel',
      'The contour legend shows its range in display units',
    ],
    bugs: [
      'Results › Modes and Deformed switch to the right case instead of snapping back',
      'Window and door openings keep their width when jack studs are added',
    ],
  },
  {
    version: 'v0.10.0',
    date: 'December 12, 2026',
    title: 'Free Meshing and Shear-Deformable Triangles',
    subtitle: 'Areas mesh in any direction, and their triangles now carry transverse shear.',
    content: (
      <>
        <p>An area can now be meshed three ways. Grid lays aligned quads along the plane's axes, as before. Free fills the area with well-shaped triangles in any direction, so skew edges, angled walls and round openings mesh cleanly. Auto picks grid when every edge is along the axes and free otherwise; areas you draw now start on auto. Where areas meet, the two meshes share their nodes whichever method each one uses.</p>
        <p>Triangles in area meshes and from Mesh shells are now ASDShellT3, which includes transverse shear like the MITC4 quads beside it, so thick plates such as mats and transfer slabs are modelled properly. This changes the results of existing models whose areas mesh into triangles, by more the thicker the plate. To keep the previous element, set an area's triangles to ShellDKGT in its properties (or pick it in Mesh shells); it is fine for thin plates.</p>
      </>
    ),
    new: [
      'Free and auto area meshing, alongside grid',
      'Choice of triangle element for areas and Mesh shells: ASDShellT3 (default) or ShellDKGT',
    ],
    updates: [
      'Area and shell meshing now run in the Carapace engine, with the same meshes as before',
      'Mesh triangles default to ASDShellT3 instead of ShellDKGT; results of models with area triangles change, more for thick plates',
      'Newton with line search follows OpenSees\' line search, so models using it may converge in a different number of iterations, with slightly different results',
    ],
    bugs: [],
  },
  {
    version: 'v0.9.0',
    date: 'December 3, 2026',
    title: 'Slabs, Soil and Section Cuts',
    subtitle: 'Draw a slab as one outline, put it on soil, and slice through the results.',
    content: (
      <>
        <p>You can now draw a slab or wall as a single area (any outline, with openings) and PySees meshes it when the model runs. Areas that meet share their mesh lines, and beams and columns that touch them are split to match, so floor plates no longer need to be meshed by hand.</p>
        <p>For foundations, areas, shells and beams can sit on soil springs (compression-only for lift-off), with a bearing pressure contour in the results. The results also gain load combinations and envelopes, section cuts drawn in the viewport, and a member detail panel for forces and deflection along any beam. Several new templates cover foundations, braced frames and slabs.</p>
      </>
    ),
    new: [
      'Area objects: draw a slab or wall outline (openings included) and it is meshed for you when the model runs',
      'Soil springs on areas, shells and members, with a bearing pressure contour',
      'Load combinations and envelopes, plus an NBC 2020 combination generator',
      'Section cuts: draw a line in a plan or elevation and get the forces across it, plotted over every step',
      'Member detail panel: N, V, M and deflection along a beam-column',
      'Draw walls in plan from a line, and place columns at any point (no grid needed)',
      'Copy / replicate to the stories you pick',
      'New templates: mat foundation, spread footings, core on a footing, strap footing, wall footing, precast portal frame, multi-span beam, braced frames, flat plate and an irregular slab traced from a real floor plan',
      'Right-click menu in the viewport, select by type, property, material or story',
      'Assignments panel listing the loads, supports and springs on the selection',
      'Mesh selected shells (n × n or a target size), merge shells into an area, or explode one back out',
      'A verification page comparing every solver case against OpenSees',
    ],
    updates: [
      'Every ribbon command has a hotkey and a key tip (tap Alt), and you can repeat the last action with Ctrl+.',
      'Looped playback eases back to the first step instead of jumping',
      'Hovering a shell shows its results; contours work on area models, including displacement contours',
      'Stud walls: move and resize openings in the viewport, interior posts',
      'Joist floors: TJI and custom joists, joists at any angle as elements, and an error when load would be lost',
      'The template picker is grouped into sections, with pictures for each',
      'Run with F5 and clear results from the Results tab',
    ],
    bugs: [
      'Selecting an area with openings no longer draws stray lines from its corner to the openings',
      'Tower template beams now bend about their strong axis under gravity',
      'Tiny round-off values in the member detail panel show as zero',
    ],
  },
  {
    version: 'v0.8.0',
    date: 'November 25, 2026',
    title: 'Light-Frame Wood',
    subtitle: 'Stud walls, joist floors and diaphragms, drawn over the drawing set.',
    content: (
      <>
        <p>PySees now models wood-frame buildings in the built-in solver. Draw stud walls in a story plan with their lumber framing, openings, headers and sheathing; each pier end is held down to whatever is below it. Joist floors take area loads down to the walls and beams under them, overhangs included, and diaphragms tie each level together.</p>
        <p>Trace over PDF drawing sheets placed under each plan, then walk through the result with the new fly mode. The BC Rowhouse template, a two-unit rowhouse from a real drawing set, shows it all together.</p>
      </>
    ),
    new: [
      'Stud walls: lumber framing (CSA O86 / NDS), openings with headers, O86 sheathing, hold-downs, wall loads',
      'Joist floors of any outline, bearing on stud walls and beams, with a load takedown table',
      'Rigid and flexible diaphragms assigned per level from the selection',
      'Stud-wall results: pier chord forces and the axial force in every stud, post, jack and cripple',
      'PDF underlays: import sheets at their printed scale, calibrate, align and crop',
      'BC Rowhouse and Grid only templates',
      'Fly mode (Shift+F): move through the model with W A S D and look around with the mouse',
      'Extruded view of wall framing and floor joists',
    ],
    updates: [
      'Labels (grid bubbles, levels, IDs, values, reactions) are drawn in the scene, hidden behind the model, and stay fast with thousands of them',
      'Beams and joists in the extruded view hang from their top face, and elastic members show their real proportions',
      'Grid and level lines are crisp at any zoom',
      'Documentation for the ribbon, views, drawing and editing tools, stud walls, joist floors and underlays, with new screenshots',
      'The New Model dialog fits any window: the templates and long forms scroll, and the buttons stay in view',
    ],
    bugs: [
      'Several nodal loads on the same node and direction now add up instead of the last one replacing the others',
      'Joist floors with notched outlines no longer lose a sliver of load at the corners',
      'Grid and level lines no longer flicker against floors in the same plane',
      'Grid only: story heights given in other units (12 ft in a kip-in model) no longer show rounding noise',
      'The joist floor card counts the strips that bear on beams',
    ],
  },
  {
    version: 'v0.7.0',
    date: 'November 24, 2026',
    title: 'Drawing and Editing',
    subtitle: 'A ribbon toolbar, story plans and elevations, and tools to draw and edit in the viewport.',
    content: (
      <>
        <p>Studio has a new ribbon in place of the menus, with a command palette (Ctrl+K) to find any command. Look at a model in 3D, one story at a time in plan, or along a grid line in elevation, and draw members, beams, columns, shells and supports directly on the grids.</p>
        <p>Move, copy, mirror, divide and merge what you select, reassign properties and supports from the selection panel, and switch on the extruded view to see members at their section shape. Multi-point constraints now run in the built-in solver, and large models draw and record much faster.</p>
      </>
    ),
    new: [
      'Ribbon toolbar and command palette',
      'Story plan and grid elevation views, with the story above shown as outlines',
      'Drawing tools: frame members (with typed lengths), quick beams and columns, shells, supports, on every story at once',
      'Move, copy, mirror, divide and merge; assign nodal and member loads; isolate the selection',
      'Extruded view of member sections and shell thickness',
      'Support reactions in the results viewport',
      'Precast Wall template with zero-length connectors and Coulomb friction',
      'Shell stiffness modifiers for cracked slabs and walls',
      'Tower template for large models',
    ],
    updates: [
      'Multi-point constraints (equalDOF, rigidLink, rigidDiaphragm) run in the built-in solver',
      'Faster drawing and recording for large models',
    ],
    bugs: ['Fixed running out of memory after a large run', 'Fiber sections not drawn about their centroid now respond as in OpenSees'],
  },
  {
    version: 'v0.6.0',
    date: 'October 12, 2026',
    title: 'Projects and Docs',
    subtitle: 'Save and reopen whole projects, and read the documentation.',
    content: (
      <>
        <p>Projects save as an annotated OpenSeesPy script: run it in OpenSees as is, or open it in PySees to get the whole project back, including the analysis, grids, levels and saved plots.</p>
        <p>The new documentation covers building a model, running analyses and reading results.</p>
      </>
    ),
    new: ['Save and open projects as annotated .py scripts', 'Documentation site with search', 'AISC shapes and steel and concrete fiber section templates', 'Earthquake analysis block with Rayleigh damping'],
    updates: ['Results show their maximum and minimum', 'More uniaxial materials wired to the solver'],
    bugs: ['Fixed result storage for every analysis case'],
  },
  {
    version: 'v0.5.0',
    date: 'October 9, 2026',
    title: '3D Models and Shells',
    subtitle: 'Model and review 3D frames and shell structures.',
    content: (
      <>
        <p>PySees now handles 3D models (Z-up) alongside 2D, including 4- and 3-node shell elements with nodal, self-weight and pressure loads.</p>
        <p>Beam local axes follow the OpenSees vecxz rule, and loads, deformed shapes and force diagrams all use them. Shell stress resultants are drawn as contours.</p>
      </>
    ),
    new: ['3D models with ShellMITC4 and ShellDKGT elements', '3D force diagrams (Vy/Vz, Mz/My, torque) in member local axes', 'Shell stress contours in the results viewport', 'Click to select elements in the scene', '3D starter template'],
    updates: [],
    bugs: [],
  },
  {
    version: 'v0.4.0',
    date: 'October 6, 2026',
    title: 'Analysis in the Browser',
    subtitle: 'Run models in the browser, view results, and move scripts in and out.',
    content: (
      <>
        <p>Models now analyze directly in your browser with a built-in solver (see <Link to="/carapace" className="underline">Carapace</Link>). Runs happen in a background worker and results are stored locally, so there is no server and no local OpenSees install.</p>
        <p>Scripts round trip: export OpenSeesPy (or import an existing script) and compare, since the solver is tested against real OpenSees on shared models.</p>
      </>
    ),
    new: ['In-browser static (including pushover), eigen and transient analysis', 'Deformed shape, animation and element force diagrams', 'Plot overlay, filterable data tables and saved Report plots', 'Analysis blocks with drag-and-drop ordering and multiple load cases', 'Import OpenSeesPy and Tcl scripts into the editor', 'Fiber section preview and editor'],
    updates: ['Retired the local agent; no local OpenSees connection is needed anymore', 'Removed recorder-file import in favor of in-browser results'],
    bugs: [],
  },
  {
    version: 'v0.3.0',
    date: 'March 9, 2026',
    title: 'Live Material Previews',
    subtitle: 'Chart the response of a uniaxial material under a load protocol.',
    content: (
      <>
        <p>Added a dedicated Material Preview overlay for uniaxial materials. Generate a simple load protocol or use your own, and chart the response of your material definition.</p>
        <p>The preview now runs entirely in the browser on the built-in solver, so there is nothing to install.</p>
      </>
    ),
    new: ['Material Preview panel that runs in the browser', 'Load Protocol builder: monotonic, cyclic, and custom strain lists', 'Hysteresis replay controls: Animate and scrub slider to investigate material hysteresis.'],
    updates: [],
    bugs: [],
  },
  {
    version: 'v0.2.0',
    date: 'March 8, 2026',
    title: 'Landing + Route Split',
    subtitle: 'New marketing route structure with dedicated studio entry point.',
    content: (
      <>
        <p>The base route now serves a landing page and the modeling app runs at <code>/studio</code>.</p>
        <p>Navigation scaffolds are in place for feature storytelling and change visibility.</p>
      </>
    ),
    new: ['Dedicated landing page at /', 'Studio route moved to /studio', 'Scaffold routes: /about, /contact, /signup, /login'],
    updates: ['Hero section uses real app screenshots', 'Top navigation includes Features, Change Log, About, Contact'],
    bugs: ['Fixed route fallthrough issue for scaffold pages'],
  },
  {
    version: 'v0.1.0',
    date: 'March 7, 2026',
    title: 'V1 Pipeline Scaffold',
    subtitle: 'Command-history-driven model state and app shell scaffolding.',
    content: (
      <>
        <p>Initial app shell and model editing flow were scaffolded for end-to-end iteration.</p>
        <p>Core focus remains command replay, export-ready script generation, and viewport parity.</p>
      </>
    ),
    new: ['App shell with model workspace layout', 'History-oriented modeling flow scaffolds', 'Initial command form and viewport integration'],
    updates: ['State/replay foundations for deterministic model rebuilds', 'UI structure aligned with TopBar, HistoryPanel, CommandForm, ActionBar'],
    bugs: ['Early layout/interaction edge cases still under active hardening'],
  },
]

function ChangeGroup({ label, items, tone }: { label: string; items: string[]; tone: 'green' | 'blue' | 'amber' }) {
  const color = tone === 'green' ? 'bg-green-100 text-green-700' : tone === 'blue' ? 'bg-sky-100 text-sky-700' : 'bg-amber-100 text-amber-700'
  return (
    <details open className="group rounded-xl border border-slate-200 bg-slate-50/60">
      <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-2.5">
        <Badge className={`border-0 ${color}`}>{label}</Badge>
        <ChevronDown className="h-4 w-4 text-slate-400 transition-transform group-open:rotate-180" />
      </summary>
      <ul className="list-disc space-y-2 px-8 pb-4 text-sm text-slate-600 marker:text-slate-400">
        {items.map((item) => <li key={item}>{item}</li>)}
      </ul>
    </details>
  )
}

function TimelineItem({ item }: { item: ChangelogItem }) {
  return (
    <article className="relative flex justify-end gap-2 pb-10">
      <aside className="hidden w-36 shrink-0 flex-col items-end gap-2 pt-1 text-right text-xs text-slate-500 md:sticky md:top-20 md:flex md:self-start">
        <Badge className="h-6 rounded-md bg-slate-900 px-2 text-[11px] font-semibold text-white">{item.version}</Badge>
        <p>{item.date}</p>
      </aside>
      <div className="hidden w-5 flex-col items-center md:flex">
        <span className="sticky top-20 z-10 flex h-[18px] w-[18px] items-center justify-center rounded-full border border-slate-300 bg-slate-100 shadow-[0_0_0_2px_white]">
          <span className="h-2.5 w-2.5 rounded-full bg-slate-900" />
        </span>
        <span className="w-px flex-1 bg-slate-300" />
      </div>
      <div className="flex-1 rounded-2xl border border-slate-200 bg-white p-6 shadow-[0_1px_2px_rgba(15,23,42,0.06)]">
        <div className="mb-3 flex items-center gap-2 md:hidden">
          <Badge className="h-6 rounded-md bg-slate-900 px-2 text-[11px] font-semibold text-white">{item.version}</Badge>
          <p className="text-xs text-slate-500">{item.date}</p>
        </div>
        <h3 className="text-xl font-semibold tracking-tight text-slate-900">{item.title}</h3>
        <p className="mt-2 text-sm text-slate-600">{item.subtitle}</p>
        <div className="mt-4 space-y-2 text-sm text-slate-600">{item.content}</div>
        <div className="mt-5 space-y-3">
          {item.new.length > 0 && <ChangeGroup label="New" items={item.new} tone="green" />}
          {item.updates.length > 0 && <ChangeGroup label="Updates" items={item.updates} tone="blue" />}
          {item.bugs.length > 0 && <ChangeGroup label="Bug Fixes" items={item.bugs} tone="amber" />}
        </div>
      </div>
    </article>
  )
}

export function ChangelogSection() {
  return (
    <section id="changelog" className="border-t bg-slate-50">
      <div className="mx-auto w-full max-w-6xl px-4 py-14 md:px-6">
        <div className="mx-auto max-w-2xl text-center">
          <Badge variant="outline">Updates</Badge>
          <h2 className="mt-3 text-3xl font-semibold tracking-tight text-slate-900">Changelog</h2>
          <p className="mt-3 text-sm text-slate-600">See what is shipping in PySees as modeling and results workflows evolve.</p>
          <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
            <Button size="lg" render={<Link to="/studio">Open Studio</Link>} />
          </div>
        </div>
        <div className="relative mt-12">
          {CHANGELOG_ITEMS.map((item) => <TimelineItem key={`${item.version}-${item.title}`} item={item} />)}
        </div>
      </div>
    </section>
  )
}
