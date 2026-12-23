import { useSyncExternalStore } from "react"

// The exact opposite of Tailwind's `md`, which the sidebar is shown by. In pixels the two disagree when someone's default font is not 16px,
// and between them there would be no navigation at all.
const QUERY = "(min-width: 48rem)"

function subscribe(onChange: () => void) {
  const mql = window.matchMedia(QUERY)
  mql.addEventListener("change", onChange)
  return () => mql.removeEventListener("change", onChange)
}

export function useIsMobile() {
  return useSyncExternalStore(subscribe, () => !window.matchMedia(QUERY).matches, () => false)
}
