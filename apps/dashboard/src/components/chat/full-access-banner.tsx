import { useState } from 'react';
import { TriangleAlert, X } from 'lucide-react';
import { Alert, AlertAction, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { CHAT_COPY } from '@/private-slots';

/** Kept for this visit only, so that a reload says it again. */
let dismissed = false;
/** Call on leaving Full access, so that coming back to it says it again. */
export const rearmFullAccessWarning = () => { dismissed = false; };

/** What Full access means, above the conversation until it is dismissed. The red mode button stays after that. */
export function FullAccessBanner() {
  const [shown, setShown] = useState(() => !dismissed);
  if (!shown) return null;
  return <Alert variant="destructive">
    <TriangleAlert />
    <AlertDescription>{CHAT_COPY.fullAccessWarning}</AlertDescription>
    <AlertAction><Button type="button" variant="ghost" size="icon-sm" aria-label="Dismiss warning" title="Dismiss warning" onClick={() => { dismissed = true; setShown(false); }}><X /></Button></AlertAction>
  </Alert>;
}
