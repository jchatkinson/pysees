import { Button } from '@/app/components/ui/button'
import { Separator } from '@/app/components/ui/separator'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/app/components/ui/tooltip'
import { ZoomIn, ZoomOut, Maximize2, Box } from 'lucide-react'
import { useAppStore } from '@/app/store/useAppStore'
import { RunProgressStatus } from '@/app/components/RunProgress'
import { CompanionStatus } from '@/app/components/Companion'
import { AgentStatus } from '@/app/components/Agent'

export function ActionBar() {
  const requestViewportAction = useAppStore((s) => s.requestViewportAction)
  const status = useAppStore((s) => s.status)
  const orthographic = useAppStore((s) => s.orthographic)
  const setOrthographic = useAppStore((s) => s.setOrthographic)
  const viewMode = useAppStore((s) => s.viewMode)

  return (
    <footer className="h-9 border-t flex items-center px-3 gap-2 shrink-0 text-xs text-muted-foreground">
      <span className="flex-1 truncate">{status || 'Ready'}</span>
      <RunProgressStatus />
      <AgentStatus />
      <CompanionStatus />
      <Separator orientation="vertical" className="self-stretch" />
      <div className="flex items-center gap-0.5">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button variant="ghost" size="icon" className="size-7" aria-label="Zoom in" onClick={() => requestViewportAction('zoomIn')}>
                <ZoomIn className="size-3.5" />
              </Button>
            }
          />
          <TooltipContent>Zoom in</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button variant="ghost" size="icon" className="size-7" aria-label="Zoom out" onClick={() => requestViewportAction('zoomOut')}>
                <ZoomOut className="size-3.5" />
              </Button>
            }
          />
          <TooltipContent>Zoom out</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button variant="ghost" size="icon" className="size-7" aria-label="Fit to view" onClick={() => requestViewportAction('fit')}>
                <Maximize2 className="size-3.5" />
              </Button>
            }
          />
          <TooltipContent>Fit to view</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button variant={orthographic ? 'secondary' : 'ghost'} size="icon" className="size-7" aria-label="Toggle perspective / orthographic" disabled={viewMode.kind !== '3d'} onClick={() => setOrthographic(!orthographic)}>
                <Box className="size-3.5" />
              </Button>
            }
          />
          <TooltipContent>Toggle perspective / orthographic</TooltipContent>
        </Tooltip>
      </div>
      <Separator orientation="vertical" className="self-stretch" />
      <span className="font-mono text-[11px] tabular-nums">x: — &nbsp;y: — &nbsp;z: —</span>
    </footer>
  )
}
