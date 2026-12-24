import type { ReactNode } from 'react';
import { Eye } from 'lucide-react';
import { TapeLogo } from '@/components/tape-logo';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

/** The frame around each welcome screen: the header, and one column under it. */
export function WelcomeFrame({ preview, children }: { preview?: boolean; children: ReactNode }) {
  return <div className="flex min-h-svh flex-col">
    {/* Solid and pinned, like the app's own header: iOS 26 blurs the top of an installed app without such a bar. */}
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b bg-background px-4">
      <TapeLogo className="size-7" /><span className="text-lg font-semibold tracking-tight">Tape</span>
      {preview && <Button variant="outline" size="sm" className="ml-auto" render={<a href="/settings/users" />}>Exit preview</Button>}
    </header>
    <main className="mx-auto flex w-full max-w-md flex-col gap-4 px-4 pt-8 pb-[max(2rem,env(safe-area-inset-bottom))] sm:pt-12">
      {preview && <Alert>
        <Eye />
        <AlertTitle>Preview</AlertTitle>
        <AlertDescription>Your name and picks aren’t saved. Search is real, and adds what you choose.</AlertDescription>
      </Alert>}
      {children}
    </main>
  </div>;
}

/** "Step 2 of 3", where the questionnaire puts its progress. It keeps its line while the count is unknown, so nothing under it moves. */
export const STEP_CLASS = 'min-h-[1lh] text-xs font-medium text-muted-foreground tabular-nums';
export const stepLabel = (step: number, steps: number | null) => steps === null ? '' : `Step ${step} of ${steps}`;

/** A welcome screen's heading. The same one on every step. */
export const HEADING_CLASS = 'text-2xl font-semibold tracking-tight text-balance';
