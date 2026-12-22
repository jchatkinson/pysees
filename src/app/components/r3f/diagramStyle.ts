import type { SceneLabelStyle } from './SceneLabels'

/** Force diagrams of members and walls (their colours: `lib/sceneStyle.ts`). */
export const DIAGRAM_LINE_PX = 1.5
export const DIAGRAM_LABEL_STYLE: SceneLabelStyle = { size: 9, color: '#0f172a', anchor: 'center', box: { fill: 'rgba(255,255,255,0.85)', stroke: 'transparent', padX: 3, height: 14, radius: 2 }, lift: 32 }
