import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Quote } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useExternalEffect } from '@/lib/effects';

type Picked = { text: string; top: number; left: number };

const HEIGHT = 36;
const between = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

/** The selected words and where the button goes, when the selection is inside one message's text. */
function picked(): Picked | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0), start = range.startContainer;
  const quotable = (start instanceof Element ? start : start.parentElement)?.closest('[data-quotable]');
  if (!quotable) return null;
  if (!quotable.contains(range.endContainer)) {
    // A triple click ends the selection just past the paragraph, outside the message. Nothing else may be in it.
    const inside = range.cloneRange();
    inside.setEnd(quotable, quotable.childNodes.length);
    if (inside.toString().trim() !== range.toString().trim()) return null;
  }
  const text = selection.toString().trim();
  const rect = range.getBoundingClientRect();
  const frame = quotable.closest('[data-slot=message-scroller-viewport]')?.getBoundingClientRect();
  if (!text || (frame && (rect.bottom < frame.top || rect.top > frame.bottom))) return null;
  // A phone puts its own Copy menu above a selection, so ours goes under it, clear of the drag handles.
  const touch = window.matchMedia('(pointer: coarse)').matches;
  const above = rect.top - HEIGHT - 4;
  const top = touch ? rect.bottom + 16 : above < (frame?.top ?? 0) ? rect.bottom + 4 : above;
  return { text, top: between(top, 8, window.innerHeight - HEIGHT - 8), left: between(rect.left + rect.width / 2, 72, window.innerWidth - 72) };
}

/** “Add to chat” beside text selected in the conversation. */
export function QuoteSelection({ onQuote }: { onQuote: (text: string) => void }) {
  const [shown, setShown] = useState<Picked | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  // Pressing the button can clear the selection before the click lands, so it stays put while pressed.
  const pressed = useRef(false);

  useExternalEffect(() => {
    let dragging = false, release: number | undefined;
    const update = () => { if (!pressed.current) setShown(dragging ? null : picked()); };
    const down = (event: PointerEvent) => {
      if (bar.current?.contains(event.target as Node) || event.pointerType !== 'mouse') return;
      dragging = true;
      setShown(null);
    };
    const up = () => {
      dragging = false;
      window.clearTimeout(release);
      // The click that follows comes first, and a click that clears the selection has done so by then.
      release = window.setTimeout(() => { pressed.current = false; update(); }, 200);
    };
    document.addEventListener('selectionchange', update);
    document.addEventListener('pointerdown', down);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
    window.addEventListener('scroll', update, true);
    window.addEventListener('resize', update);
    return () => {
      window.clearTimeout(release);
      document.removeEventListener('selectionchange', update);
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      window.removeEventListener('scroll', update, true);
      window.removeEventListener('resize', update);
    };
  }, [], 'Follows the browser’s text selection, which React does not own.');

  if (!shown) return null;
  const add = () => {
    pressed.current = false;
    window.getSelection()?.removeAllRanges();
    setShown(null);
    onQuote(shown.text);
  };
  return createPortal(<div ref={bar} className="fixed z-50 -translate-x-1/2 rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10 select-none" style={{ top: shown.top, left: shown.left }}>
    <Button variant="ghost" onPointerDown={(event) => { event.preventDefault(); pressed.current = true; }} onClick={add}><Quote data-icon="inline-start" />Add to chat</Button>
  </div>, document.body);
}
