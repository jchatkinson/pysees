import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/app/components/ui/alert-dialog'
import { runOp, useAppStore } from '@/app/store/useAppStore'
import { ImportScriptDialog } from '@/app/components/ImportScriptDialog'
import { initParamsOf } from '@/app/lib/project/open'

/**
 * The dialogs File commands open (`commands.ts`: fileNew, fileOpen, fileImport): confirm a new model, and preview a project or script
 * before it replaces the model. Mounted once in `AppShell`, so the commands work from hotkeys and the palette too.
 */
export function FileDialogs() {
  const model = useAppStore((s) => s.model)
  const preview = useAppStore((s) => s.importPreview)
  const setPreview = useAppStore((s) => s.setImportPreview)
  const confirmOpen = useAppStore((s) => s.newModelConfirmOpen)
  const setConfirmOpen = useAppStore((s) => s.setNewModelConfirmOpen)
  return (
    <>
      <ImportScriptDialog
        preview={preview}
        replacing={!!model.config && (model.nodes.size > 0 || model.elements.size > 0)}
        onCancel={() => setPreview(null)}
        onConfirm={(r) => { if (r.project) runOp('project.open', { doc: r.project, fileName: preview?.fileName }); else runOp('project.init', initParamsOf(r)); setPreview(null) }}
      />
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Start a new model?</AlertDialogTitle>
            <AlertDialogDescription>This clears the current model, history, and results. This cannot be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => { runOp('project.new'); setConfirmOpen(false) }}>New Model</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
