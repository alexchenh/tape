import { cn } from "cn"

/**
 * Tape's loading mark: a reel from the cassette, turning. shadcn's Spinner with its icon swapped, on the same grid and stroke
 * as the other icons. It holds still for reduced motion.
 */
function Spinner({ className, ...props }: React.ComponentProps<"svg">) {
  return (
    <svg data-slot="spinner" role="status" aria-label="Loading" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={cn("size-4 animate-spin motion-reduce:animate-none", className)} {...props}>
      <circle cx="12" cy="12" r="10" />
      <circle cx="12" cy="12" r="3" />
      <path d="M12 9V2M14.6 13.5l6.06 3.5M9.4 13.5l-6.06 3.5" />
    </svg>
  )
}

export { Spinner }
