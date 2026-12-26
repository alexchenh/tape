import { TapeLogo } from '@/components/tape-logo';
import { TextLink } from '@/components/text-link';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export type LegalDocument = { title: string; updated: string; sections: Array<{ heading: string; body: string[]; list?: string[] }> };

/** A deployment's own terms and privacy text, and where to write about either. */
export type Legal = { contact: string; terms: LegalDocument; privacy: LegalDocument };

/** Terms or privacy, readable without an account. */
export function LegalPage({ document: text, contact }: { document: LegalDocument; contact: string }) {
  return <div className="flex min-h-svh flex-col items-center gap-6 bg-muted p-6 text-foreground md:p-10">
    {/* link-ok: the logo */}
    <a href="/" aria-label="Tape home" className="rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"><TapeLogo className="size-14" /></a>
    <Card className="w-full max-w-2xl">
      <CardHeader>
        <CardTitle role="heading" aria-level={1} className="text-2xl">{text.title}</CardTitle>
        <CardDescription>Last updated {text.updated}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6 text-sm leading-relaxed">
        {text.sections.map((section) => <section key={section.heading} className="flex flex-col gap-2">
          {/* oxlint-disable-next-line react/forbid-elements -- a section of a written document */}
          <h2 className="text-base font-semibold">{section.heading}</h2>
          {section.body.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
          {section.list && <ul className="flex list-disc flex-col gap-1 pl-5">{section.list.map((item) => <li key={item}>{item}</li>)}</ul>}
        </section>)}
        <section className="flex flex-col gap-2">
          {/* oxlint-disable-next-line react/forbid-elements -- a section of a written document */}
          <h2 className="text-base font-semibold">Contact</h2>
          <p>Write to <TextLink href={'mailto:' + contact}>{contact}</TextLink>.</p>
        </section>
      </CardContent>
    </Card>
    <p className="text-sm text-muted-foreground"><TextLink href="/terms">Terms</TextLink> · <TextLink href="/privacy">Privacy Policy</TextLink> · <TextLink href="/">Sign in</TextLink></p>
  </div>;
}
