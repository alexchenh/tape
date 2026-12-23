import { useSyncExternalStore } from 'react';

/** Less than any on-screen keyboard and more than a browser's toolbars. */
const COVERED = 150;
/** What brings up an on-screen keyboard. */
const TYPED_IN = 'textarea, [contenteditable]:not([contenteditable="false"]), input:not([type="checkbox"], [type="radio"], [type="range"], [type="file"], [type="button"], [type="submit"])';
/** Focus moves before the tap that moved it is over, and resizing at once would slide the button being tapped out from under it. */
const SETTLE_MS = 100;

function subscribe(onChange: () => void) {
  const viewport = window.visualViewport;
  viewport?.addEventListener('resize', onChange);
  viewport?.addEventListener('scroll', onChange);
  // iOS can close the keyboard and leave the viewport's numbers as they were with it up, with no further event, so focus is watched too.
  let settling: number | undefined;
  const focusMoved = () => { window.clearTimeout(settling); settling = window.setTimeout(onChange, SETTLE_MS); };
  document.addEventListener('focusin', focusMoved);
  document.addEventListener('focusout', focusMoved);
  return () => {
    window.clearTimeout(settling);
    viewport?.removeEventListener('resize', onChange);
    viewport?.removeEventListener('scroll', onChange);
    document.removeEventListener('focusin', focusMoved);
    document.removeEventListener('focusout', focusMoved);
  };
}

/** A string, so the store compares by value. */
function read() {
  const viewport = window.visualViewport;
  // Pinch zoom shrinks the visual viewport too, and must not reflow the page.
  if (!viewport || Math.abs(viewport.scale - 1) > 0.01 || !document.activeElement?.matches(TYPED_IN)) return '';
  return document.documentElement.clientHeight - viewport.height > COVERED ? `${viewport.height},${viewport.offsetTop}` : '';
}

/**
 * The part of the window left in view while an on-screen keyboard is up, or null. The keyboard covers the page without resizing it
 * (iOS always, Android Chrome by default), so a page that fills the window has to follow this to keep its bottom in view.
 */
export function useKeyboardViewport(): { height: number; top: number } | null {
  const value = useSyncExternalStore(subscribe, read, () => '');
  if (!value) return null;
  const [height, top] = value.split(',').map(Number);
  return { height, top };
}
