import { useState, type ReactNode } from 'react';
import { Info, TriangleAlert, X } from 'lucide-react';
import { Alert, AlertAction, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { CHAT_COPY } from '@/private-slots';

/** Kept for this visit only, so that a reload says it again. */
const dismissed = new Set<string>();
/** Call on leaving Full access, so that coming back to it says it again. */
export const rearmFullAccessWarning = () => { dismissed.clear(); };

function ModeBanner({ id, icon, text, destructive = false }: { id: string; icon: ReactNode; text: string; destructive?: boolean }) {
  const [shown, setShown] = useState(() => !dismissed.has(id));
  if (!shown) return null;
  const label = destructive ? 'Dismiss warning' : 'Dismiss note';
  // shadcn keeps room for a wider button and balances the lines on a phone, which left the text in a narrow column.
  return <Alert variant={destructive ? 'destructive' : 'default'} className="has-data-[slot=alert-action]:pr-11">
    {icon}
    <AlertDescription className="text-pretty">{text}</AlertDescription>
    <AlertAction><Button type="button" variant="ghost" size="icon-sm" aria-label={label} title={label} onClick={() => { dismissed.add(id); setShown(false); }}><X /></Button></AlertAction>
  </Alert>;
}

/** What Full access means, above the message box until it is dismissed. The red mode button stays after that. */
export const FullAccessBanner = () => <ModeBanner id="full-access" destructive icon={<TriangleAlert />} text={CHAT_COPY.fullAccessWarning} />;

/** Why Full access still asks in this chat. Auto needs no such note: it runs the same changes either way. */
export const OutsideContentBanner = ({ chatId }: { chatId: string }) => <ModeBanner id={'outside ' + chatId} icon={<Info />} text={CHAT_COPY.outsideContent} />;
