import type { SVGProps } from 'react';

/** The brand colors: the light-theme ask blue and the dark-theme bid orange. They are fixed on purpose and do not follow the theme tokens, so the logo looks the same in every place it appears (favicon, social image, emails). */
export const ASK_BLUE = '#1d5fe2';
export const BID_ORANGE = '#ff9044';

export function TapeLogo(props: SVGProps<SVGSVGElement>) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
    <rect x="2.5" y="5" width="19" height="14" rx="4" strokeWidth="1.75" />
    <circle cx="8" cy="12" r="2.4" stroke="none" style={{ fill: ASK_BLUE }} />
    <circle cx="16" cy="12" r="2.4" stroke="none" style={{ fill: BID_ORANGE }} />
    <path d="M10.6 12l.9-1.6 1.2 3.2.9-1.6" strokeWidth="1.5" />
  </svg>;
}
