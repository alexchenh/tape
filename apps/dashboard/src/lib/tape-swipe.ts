import { useRef, type MouseEvent, type PointerEvent } from 'react';

/** Past this many pixels a touch is a swipe, not a tap on a quote. */
const SLOP = 6;
/** What a glide keeps of its speed after one millisecond, and the speed in pixels per millisecond at which it stops. */
const FRICTION = 0.995;
const SLOWEST = 0.05;

/** Where a looping animation stands after its tape is pushed `dx` pixels: a push to the left is time going forward. */
export const pushedTime = (time: number, dx: number, width: number, duration: number) => (((time - dx / width * duration) % duration) + duration) % duration;

function push(tape: HTMLElement, dx: number) {
  for (const reel of tape.querySelectorAll('ul')) for (const animation of reel.getAnimations()) {
    const duration = Number(animation.effect?.getComputedTiming().duration);
    if (duration && reel.offsetWidth) animation.currentTime = pushedTime(Number(animation.currentTime), dx, reel.offsetWidth, duration);
  }
}

/**
 * Lets a finger move a looping tape either way, gliding a little after a flick. The tape's own animation is only held and
 * moved, so it carries on from wherever it was left. The element is `data-held` while a finger or a glide has it.
 */
export function useTapeSwipe() {
  const drag = useRef<{ id: number; x: number; at: number; speed: number; travelled: number } | null>(null);
  const glide = useRef(0);
  // A click that ends a swipe, or that only stops a glide, opens nothing.
  const swallow = useRef(false);
  const letGo = (tape: HTMLElement) => { glide.current = 0; delete tape.dataset.held; };
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      swallow.current = glide.current !== 0;
      cancelAnimationFrame(glide.current);
      glide.current = 0;
      if (event.pointerType === 'mouse') return;
      drag.current = { id: event.pointerId, x: event.clientX, at: event.timeStamp, speed: 0, travelled: 0 };
      event.currentTarget.dataset.held = '';
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const held = drag.current;
      if (held?.id !== event.pointerId) return;
      const dx = event.clientX - held.x;
      held.speed = dx / Math.max(event.timeStamp - held.at, 1);
      held.travelled += Math.abs(dx);
      held.x = event.clientX;
      held.at = event.timeStamp;
      if (held.travelled > SLOP) swallow.current = true;
      push(event.currentTarget, dx);
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      const held = drag.current, tape = event.currentTarget;
      if (held?.id !== event.pointerId) return;
      drag.current = null;
      // A finger that rested before lifting is not a flick.
      let speed = held.travelled > SLOP && event.timeStamp - held.at < 80 ? held.speed : 0;
      let last = performance.now();
      const step = (now: number) => {
        const passed = Math.max(now - last, 0);
        last = now;
        push(tape, speed * passed);
        speed *= FRICTION ** passed;
        if (Math.abs(speed) > SLOWEST && tape.isConnected) glide.current = requestAnimationFrame(step);
        else letGo(tape);
      };
      if (Math.abs(speed) > SLOWEST) glide.current = requestAnimationFrame(step);
      else letGo(tape);
    },
    // The page took the gesture, to scroll up or down.
    onPointerCancel: (event: PointerEvent<HTMLElement>) => { drag.current = null; letGo(event.currentTarget); },
    onClickCapture: (event: MouseEvent<HTMLElement>) => {
      if (!swallow.current) return;
      swallow.current = false;
      event.preventDefault();
      event.stopPropagation();
    }
  };
}
