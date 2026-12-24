import { useId, useRef, type PointerEvent } from 'react';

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

function Reel({ x }: { x: number }) {
  // The ring turns with its spokes, which keeps the middle of what turns at the middle of the reel.
  return <g className="origin-center animate-spin transform-fill motion-reduce:animate-none" style={{ animationDuration: '6s' }}>
    <circle cx={x} cy="30" r="11" />
    <circle cx={x} cy="30" r="3.5" />
    <path d={`M${x} 26.5V19M${x + 3.03} 31.75l6.5 3.75M${x - 3.03} 31.75l-6.5 3.75`} />
  </g>;
}

/** The empty chat's cassette: its reels turn and a price line runs between them. A pointer over it winds it forward a little. */
export function ChatTape() {
  const clip = useId();
  const run = useMotor();
  const wind = (rate: number) => (event: PointerEvent<SVGSVGElement>) => { run(event.currentTarget, rate); };
  return <svg viewBox="0 0 120 76" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-slot="chat-tape"
    onPointerEnter={wind(1.75)} onPointerLeave={wind(1)} onPointerCancel={wind(1)}
    className="h-auto w-36 touch-manipulation text-muted-foreground/70 transition-colors duration-1000 ease-out select-none hover:text-foreground hover:duration-700">
    <rect x="1" y="1" width="118" height="74" rx="12" />
    <rect x="12" y="13" width="96" height="34" rx="17" />
    <path d="M28 75l6-15h52l6 15" />
    <Reel x={30} />
    <Reel x={90} />
    <clipPath id={clip}><rect x="46" y="18" width="28" height="24" /></clipPath>
    <g clipPath={`url(#${clip})`}>
      <path className="animate-tape-feed motion-reduce:animate-none" d={`M46 30${WAVE}${WAVE}`} />
    </g>
  </svg>;
}
