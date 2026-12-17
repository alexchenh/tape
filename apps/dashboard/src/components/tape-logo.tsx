import type { SVGProps } from 'react';

export function TapeLogo(props: SVGProps<SVGSVGElement>) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
    <rect x="2.5" y="5" width="19" height="14" rx="4" strokeWidth="1.75" />
    <circle cx="8" cy="12" r="2.4" stroke="none" style={{ fill: 'var(--chart-1)' }} />
    <circle cx="16" cy="12" r="2.4" stroke="none" style={{ fill: 'var(--chart-2)' }} />
    <path d="M10.6 12l.9-1.6 1.2 3.2.9-1.6" strokeWidth="1.5" />
  </svg>;
}
