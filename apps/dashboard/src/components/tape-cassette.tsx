import { cn } from '@/lib/utils';

/** One reel. While it turns it has a gap, so that it is seen to. */
function Reel({ x, playing, delay }: { x: number; playing: boolean; delay?: string }) {
  return <circle cx={x} cy="10" r="2.25" strokeDasharray={playing ? '10.6 3.5' : undefined} className={playing ? 'origin-center animate-spin transform-fill motion-reduce:animate-none' : undefined} style={playing ? { animationDuration: '1.6s', animationDelay: delay } : undefined} />;
}

/**
 * The chat's mark for thinking: a cassette drawn like the other icons (their grid, stroke, size and the text's color). Its reels
 * turn while the model is thinking, except for reduced motion.
 */
export function TapeCassette({ playing = false, className }: { playing?: boolean; className?: string }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-slot="tape-cassette" className={cn('size-4 shrink-0', className)}>
    <rect x="2" y="4" width="20" height="16" rx="2" />
    <path d="M6 20l1.5-4h9l1.5 4" />
    <Reel x={8} playing={playing} />
    <Reel x={16} playing={playing} delay="-1.2s" />
  </svg>;
}
