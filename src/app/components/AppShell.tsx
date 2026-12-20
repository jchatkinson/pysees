import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from '@/app/components/ui/resizable'
import { useEffect } from 'react'
import { UI_THEMES } from '@/app/lib/sceneStyle'
import { Ribbon } from '@/app/components/ribbon/Ribbon'
import { ActionBar } from '@/app/components/ActionBar'
import { ModelPanel } from '@/app/components/ModelPanel'
import { AnalysisPanel } from '@/app/components/AnalysisPanel'
import { ReportPanel } from '@/app/components/ReportPanel'
import { CommandForm } from '@/app/components/CommandForm'
import { DrawOptions } from '@/app/components/DrawOptions'
import { ResultsPanel } from '@/app/components/ResultsPanel'
import { Viewport } from '@/app/components/Viewport'
import { InitModal } from '@/app/components/InitModal'
import { OpenFromUrl } from '@/app/components/OpenFromUrl'
import { GridlinesDialog } from '@/app/components/GridlinesDialog'
import { UnderlaysDialog } from '@/app/components/UnderlaysDialog'
import { UnitsDialog } from '@/app/components/UnitsDialog'
import { useRunAttention } from '@/app/lib/carapace/runAttention'
import { RunsDialog } from '@/app/components/RunsDialog'
import { AgentQuestions } from '@/app/components/Agent'
import { CompanionPairing } from '@/app/components/Companion'
import { RunOptionsDialog } from '@/app/components/RunOptionsDialog'
import { CombosDialog } from '@/app/components/CombosDialog'
import { ModelTablesDialog } from '@/app/components/ModelTablesDialog'
import { MassSourceDialog } from '@/app/components/MassSourceDialog'
import { EditDialog } from '@/app/components/EditDialog'
import { CommandPalette } from '@/app/components/ribbon/CommandPalette'
import { FileDialogs } from '@/app/components/ribbon/FileDialogs'
import { ShortcutsDialog } from '@/app/components/ribbon/ShortcutsDialog'
import { SceneStyleDialog } from '@/app/components/SceneStyleDialog'
import { SectionBoxDialog } from '@/app/components/SectionBoxDialog'
import { MaterialDialog } from '@/app/components/MaterialDialog'
import { SectionDialog } from '@/app/components/sections/SectionDialog'
import { Button } from '@/app/components/ui/button'
import { useAppStore } from '@/app/store/useAppStore'

function ConnectedUnitsDialog() {
  const open = useAppStore((s) => s.unitsDialogOpen)
  const setOpen = useAppStore((s) => s.setUnitsDialogOpen)
  return <UnitsDialog open={open} onOpenChange={setOpen} />
}

function LeftPanel() {
  const activePanel = useAppStore((s) => s.activePanel)
  const setActivePanel = useAppStore((s) => s.setActivePanel)
  return (
    <div className="flex flex-col h-full">
      <div className="flex border-b shrink-0">
        {([['model', 'Model'], ['analysis', 'Analysis'], ['report', 'Report']] as const).map(([id, label]) => (
          <Button key={id} variant="ghost" className={`flex-1 h-7 rounded-none text-[11px] ${activePanel === id ? 'bg-accent text-accent-foreground' : ''}`} onClick={() => setActivePanel(id)}>{label}</Button>
        ))}
      </div>
      <div className="flex-1 min-h-0">
        {activePanel === 'model' ? <ModelPanel /> : activePanel === 'analysis' ? <AnalysisPanel /> : <ReportPanel />}
      </div>
    </div>
  )
}

function RightPanel() {
  const activeRightPanel = useAppStore((s) => s.activeRightPanel)
  const setActiveRightPanel = useAppStore((s) => s.setActiveRightPanel)
  // A draw tool's options take the command form's place until the tool is put down.
  const drawing = useAppStore((s) => s.activeTool !== 'select' && Boolean(s.model.config))
  return (
    <div className="flex flex-col h-full">
      <div className="flex border-b shrink-0">
        <Button
          variant="ghost"
          className={`flex-1 h-7 rounded-none text-[11px] ${activeRightPanel === 'command' ? 'bg-accent text-accent-foreground' : ''}`}
          onClick={() => setActiveRightPanel('command')}
        >
          {drawing ? 'Draw' : 'Command'}
        </Button>
        <Button
          variant="ghost"
          className={`flex-1 h-7 rounded-none text-[11px] ${activeRightPanel === 'results' ? 'bg-accent text-accent-foreground' : ''}`}
          onClick={() => setActiveRightPanel('results')}
        >
          Results
        </Button>
      </div>
      <div className="flex-1 min-h-0">
        {activeRightPanel === 'results' ? <ResultsPanel /> : drawing ? <DrawOptions /> : <CommandForm />}
      </div>
    </div>
  )
}

/** View › Appearance's interface theme (`lib/sceneStyle.ts` `UI_THEMES`) on the page root while the studio is open; the marketing pages stay light. */
function useUiTheme() {
  const id = useAppStore((s) => s.sceneStyle.ui ?? 'light')
  useEffect(() => {
    const t = UI_THEMES[id] ?? UI_THEMES.light, root = document.documentElement
    root.classList.toggle('dark', t.dark)
    for (const [k, v] of Object.entries(t.vars)) root.style.setProperty(k, v)
    return () => { root.classList.remove('dark'); for (const k of Object.keys(t.vars)) root.style.removeProperty(k) }
  }, [id])
}

export function AppShell() {
  useUiTheme()
  useRunAttention()
  return (
    <div className="flex flex-col h-screen overflow-hidden">
      <InitModal />
      <OpenFromUrl />
      <GridlinesDialog />
      <UnderlaysDialog />
      <ConnectedUnitsDialog />
      <CombosDialog />
      <RunsDialog />
      <CompanionPairing />
      <AgentQuestions />
      <RunOptionsDialog />
      <ModelTablesDialog />
      <MassSourceDialog />
      <EditDialog />
      <CommandPalette />
      <FileDialogs />
      <ShortcutsDialog />
      <SceneStyleDialog />
      <SectionBoxDialog />
      <MaterialDialog />
      <SectionDialog />
      <Ribbon />
      <div className="flex-1 min-h-0 overflow-hidden">
        <ResizablePanelGroup orientation="horizontal">
          <ResizablePanel defaultSize="20%">
            <LeftPanel />
          </ResizablePanel>
          <ResizableHandle withHandle />
          <ResizablePanel defaultSize="55%">
            <Viewport />
          </ResizablePanel>
          <ResizableHandle withHandle />
          <ResizablePanel defaultSize="25%">
            <RightPanel />
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
      <ActionBar />
    </div>
  )
}
