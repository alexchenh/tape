export type Route = { page: 'home' } | { page: 'events'; adding?: boolean } | { page: 'event'; eventId: string; observationId?: string; ticketType?: string; join?: true } | { page: 'account' } | { page: 'audit' } | { page: 'users' } | { page: 'authorize' } | { page: 'shared'; eventId: string; shareRef?: string };

/** Parses a path like /events/:id/:snapshot?ticketType=… into a route. Unknown paths show the home page. */
export function parseLocation(pathname: string, search = ''): Route {
  const parts = pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] === 'account' || parts[0] === 'agent-access') return { page: 'account' };
  if (parts[0] === 'audit' && parts.length === 1) return { page: 'audit' };
  if (parts[0] === 'admin' && parts[1] === 'users' && parts.length === 2) return { page: 'users' };
  // Where an MCP client sends the browser to approve a connection (OAuth). It has its own page, outside the dashboard shell.
  if (parts[0] === 'authorize' && parts.length === 1) return { page: 'authorize' };
  // A shared link. Signed-out visitors see a small preview here, and signed-in people are sent to the event.
  if (parts[0] === 'e' && parts[1] && parts.length === 2) {
    const params = new URLSearchParams(search);
    return { page: 'shared', eventId: parts[1], ...(params.has('ref') && { shareRef: params.get('ref') ?? '' }) };
  }
  if (parts[0] === 'events' && !parts[1]) return new URLSearchParams(search).get('track') === '1' ? { page: 'events', adding: true } : { page: 'events' };
  if (parts[0] === 'events' && parts[1]) {
    const params = new URLSearchParams(search);
    return { page: 'event', eventId: parts[1], observationId: parts[2], ticketType: params.get('ticketType') || undefined, ...(params.get('join') === '1' && { join: true as const }) };
  }
  return { page: 'home' };
}

/** The link people share for an event. */
export const shareHref = (eventId: string, ref?: string | null) => '/e/' + encodeURIComponent(eventId) + (ref == null ? '' : '?ref=' + encodeURIComponent(ref));

/** Where someone goes after signing up from a share link: the event, with a note to track it for them once they are in. */
export const joinHref = (eventId: string, ref?: string | null) => {
  const params = new URLSearchParams({ join: '1' });
  if (ref != null) params.set('ref', ref);
  return eventHref(eventId) + '?' + params.toString();
};

/** The Events page with the Add event form open. The Add event buttons go here. */
export const TRACK_EVENT_HREF = '/events?track=1';

export const eventHref = (eventId: string, observationId?: string, ticketType?: string | null) =>
  '/events/' + encodeURIComponent(eventId) + (observationId ? '/' + encodeURIComponent(observationId) : '') + (ticketType ? '?ticketType=' + encodeURIComponent(ticketType) : '');

/** Old links used #/path; map them to real paths. */
export function legacyHashPath(hash: string): string | null {
  if (!hash.startsWith('#/')) return null;
  return hash.slice(1) || '/';
}

export function navigate(href: string, replace = false) {
  if (replace) window.history.replaceState(null, '', href); else window.history.pushState(null, '', href);
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.scrollTo(0, 0);
}

/** Intercepts clicks on same-origin links so navigation stays client-side. Returns a cleanup function. */
export function interceptLinks() {
  const onClick = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = (event.target as Element | null)?.closest?.('a');
    if (!anchor || anchor.target || anchor.hasAttribute('download')) return;
    const url = new URL(anchor.href, window.location.href);
    if (url.origin !== window.location.origin || url.pathname.startsWith('/api/')) return;
    event.preventDefault();
    navigate(url.pathname + url.search);
  };
  document.addEventListener('click', onClick);
  return () => document.removeEventListener('click', onClick);
}
