import { Progress as ProgressPrimitive } from "@base-ui/react/progress"
import { cn } from "@/app/lib/utils"

/** A bar; `value` null shows it indeterminate. */
function Progress({ className, children, value, ...props }: ProgressPrimitive.Root.Props) {
  return (
    <ProgressPrimitive.Root value={value} data-slot="progress" className={cn("flex flex-wrap gap-3", className)} {...props}>
      {children}
      <ProgressPrimitive.Track data-slot="progress-track" className="relative h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <ProgressPrimitive.Indicator data-slot="progress-indicator" className="h-full bg-primary transition-all" />
      </ProgressPrimitive.Track>
    </ProgressPrimitive.Root>
  )
}

export { Progress }
