import { useId, useRef, type ComponentProps, type PointerEvent, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** One turn of the price line: 28 wide, ending at the height it starts, so it can repeat without a seam. */
const WAVE = 'l4-3 3 4 4-11 5 19 3-12 4 5 5-2';

/** How briskly the motor answers, per second. It winds up in about a second and a half, and takes longer to coast back down. */
const WIND_UP = 3.4;
const COAST = 2.2;

/**
 * Eases the running animations to a new speed, like a tape motor with some weight. A critically damped spring gathers pace
 * from nothing and settles without a bump, and keeps its momentum when the pointer changes its mind halfway.
 * Changing the playback rate keeps everything where it is; changing the animations' duration would make them jump.
 */
function useMotor() {
  const motor = useRef({ rate: 1, pull: 0, target: 1, frame: 0 });
  return (svg: SVGSVGElement, target: number) => {
    const state = motor.current;
    state.target = target;
    if (state.frame) return;
    let last = performance.now();
    const step = (now: number) => {
      // A tab that was in the background comes back with one long frame, which would skip the ramp.
      const seconds = Math.min(Math.max(now - last, 0) / 1000, 0.05);
      last = now;
      const speed = state.target > 1 ? WIND_UP : COAST;
      const gap = state.rate - state.target;
      const carried = (state.pull + speed * gap) * seconds;
      const decay = Math.exp(-speed * seconds);
      state.pull = (state.pull - speed * carried) * decay;
      state.rate = state.target + (gap + carried) * decay;
      const settled = Math.abs(state.rate - state.target) < 0.005 && Math.abs(state.pull) < 0.01;
      if (settled) { state.rate = state.target; state.pull = 0; }
      for (const animation of svg.getAnimations({ subtree: true })) animation.updatePlaybackRate(state.rate);
      state.frame = settled ? 0 : requestAnimationFrame(step);
    };
    state.frame = requestAnimationFrame(step);
  };
}

function Reel({ x, turning }: { x: number; turning: boolean }) {
  // The ring turns with its spokes, which keeps the middle of what turns at the middle of the reel.
  return <g className={turning ? 'origin-center animate-spin transform-fill motion-reduce:animate-none' : undefined} style={turning ? { animationDuration: '6s' } : undefined}>
    <circle cx={x} cy="30" r="11" />
    <circle cx={x} cy="30" r="3.5" />
    <path d={`M${x} 26.5V19M${x + 3.03} 31.75l6.5 3.75M${x - 3.03} 31.75l-6.5 3.75`} />
  </g>;
}

/** The drawn cassette: shell, window and two reels in thin ink lines. What runs through the gap between the reels is the caller's. */
function Cassette({ turning = false, className, children, ...props }: ComponentProps<'svg'> & { turning?: boolean; children: ReactNode }) {
  const clip = useId();
  return <svg viewBox="0 0 120 76" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
    className={cn('h-auto select-none text-muted-foreground/70', className)} {...props}>
    <rect x="1" y="1" width="118" height="74" rx="12" />
    <rect x="12" y="13" width="96" height="34" rx="17" />
    <path d="M28 75l6-15h52l6 15" />
    <Reel x={30} turning={turning} />
    <Reel x={90} turning={turning} />
    <clipPath id={clip}><rect x="46" y="18" width="28" height="24" /></clipPath>
    <g clipPath={`url(#${clip})`}>{children}</g>
  </svg>;
}

/** The empty chat's and the sign-in card's cassette: its reels turn and a price line runs between them. A pointer over it winds it forward a little. */
export function TurningTape({ className }: { className?: string }) {
  const run = useMotor();
  const wind = (rate: number) => (event: PointerEvent<SVGSVGElement>) => { run(event.currentTarget, rate); };
  return <Cassette turning data-slot="turning-tape" onPointerEnter={wind(1.75)} onPointerLeave={wind(1)} onPointerCancel={wind(1)}
    className={cn('w-36 touch-manipulation transition-colors duration-1000 ease-out hover:text-foreground hover:duration-700', className)}>
    <path className="animate-tape-feed motion-reduce:animate-none" d={`M46 30${WAVE}${WAVE}`} />
  </Cassette>;
}

/** What the tape shows on an empty state: nothing recorded yet, or a price on its way to a target. */
const STILL_LINES = {
  flat: <path d="M46 30h28" />,
  // The price stops short of the dashed target, with a dot where it is now.
  target: <><path d="M46.5 22h27" strokeDasharray="2 3" /><path d="M47 39l5-3 4 2 5-6 4 2 5-5" /><circle cx="71" cy="28.6" r="1.6" fill="currentColor" /></>,
};

/** The cassette above an empty state. It holds still. */
export function StillTape({ line }: { line: keyof typeof STILL_LINES }) {
  return <Cassette data-slot="still-tape" className="w-28">{STILL_LINES[line]}</Cassette>;
}
