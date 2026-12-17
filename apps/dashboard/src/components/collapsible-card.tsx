import type { ReactNode } from 'react';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { Card, CardContent } from '@/components/ui/card';

/** A card that shows its title and a one-line summary, and opens to reveal the rest. Closed unless `defaultOpen`. */
export function CollapsibleCard({ title, summary, defaultOpen = false, className, children }: { title: ReactNode; summary?: ReactNode; defaultOpen?: boolean; className?: string; children: ReactNode }) {
  return <Card>
    <CardContent>
      <Accordion defaultValue={defaultOpen ? ['card'] : []}>
        <AccordionItem value="card" className="border-b-0">
          <AccordionTrigger className="items-center py-0 hover:no-underline">
            <span className="flex min-w-0 flex-col gap-1">
              <span className="flex items-center gap-2 text-base">{title}</span>
              {summary && <span className="text-sm font-normal text-muted-foreground">{summary}</span>}
            </span>
          </AccordionTrigger>
          <AccordionContent className={className ?? 'pt-4'}>{children}</AccordionContent>
        </AccordionItem>
      </Accordion>
    </CardContent>
  </Card>;
}
