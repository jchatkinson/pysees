import { X } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/app/components/ui/card'
import { Button } from '@/app/components/ui/button'
import { useAppStore } from '@/app/store/useAppStore'
import { sectionName } from '@/app/lib/editor/properties'
import { SectionResponsePanel } from '@/app/components/sections/SectionResponsePanel'

/** A floating panel over the viewport with a saved fiber section's moment–curvature or axial response (`sectionPreviewId`). */
export function SectionPreviewOverlay() {
  const id = useAppStore((s) => s.sectionPreviewId)
  const model = useAppStore((s) => s.model)
  const setId = useAppStore((s) => s.setSectionPreviewId)
  const section = id === null ? undefined : model.sections.get(id)
  if (!section || section.secType !== 'Fiber') return null
  return (
    <div className="absolute bottom-3 left-3 z-40 w-[520px] max-w-[calc(100%-1.5rem)] max-h-[calc(100%-1.5rem)] overflow-y-auto">
      <Card className="shadow-lg">
        <CardHeader className="pb-2">
          <div className="flex items-center gap-2">
            <CardTitle className="text-sm">Section Preview · {sectionName(model, section.id)}</CardTitle>
            <Button size="icon" variant="ghost" className="ml-auto size-6" aria-label="Close section preview" onClick={() => setId(null)}><X className="size-3.5" /></Button>
          </div>
        </CardHeader>
        <CardContent><SectionResponsePanel key={section.id} children={section.children} /></CardContent>
      </Card>
    </div>
  )
}
