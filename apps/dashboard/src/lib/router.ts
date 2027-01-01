import { EXTRA_ADMIN, EXTRA_EVENT_TABS, EXTRA_PATHS, EXTRA_SETTINGS, MOVED_PATHS } from '../private-paths.ts';
import { lastChat } from './chat-resume.ts';

export { EXTRA_ADMIN, EXTRA_EVENT_TABS, EXTRA_PATHS };
/** Read by the table audit. */
export { EXTRA_FLAGS, EXTRA_TABLES } from '../private-paths.ts';

export const SETTINGS_SECTIONS = ['profile', ...EXTRA_SETTINGS, 'collection', 'agent-access', 'appearance', 'users', 'health', 'audit-log', 'data', ...EXTRA_ADMIN] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** The URL of a settings page. */
export const settingsHref = (section: SettingsSection) => '/settings/' + section;

/** Where the connections that used to be on the Account page are: a build's first extra tab, else Profile. */
const connectionSection = (): SettingsSection => (EXTRA_SETTINGS as readonly SettingsSection[])[0] ?? 'profile';

/** Where an old address now lives: the address to show instead, or null when the path is current. */
export const movedPath = (pathname: string) => {
  const path = pathname.replace(/\/+$/, '');
  if (path === '/agent-access') return settingsHref('agent-access');
  // The admin pages were in the sidebar. Emails already sent link to them.
  if (path === '/admin/users') return settingsHref('users');
  if (path === '/audit') return settingsHref('audit-log');
  if (path === '/account') return settingsHref('profile');
  if (Object.hasOwn(MOVED_PATHS, path)) return MOVED_PATHS[path];
  // Expiry emails from the removed Settings connection link here.
  return path === '/settings/crowdvolt' ? settingsHref(connectionSection()) : null;
};

export type WelcomeScreen = 'name' | 'events' | 'setup';

/** A welcome screen's URL. A preview walks the same screens without saving the name or the picks. */
export const welcomeHref = (step: WelcomeScreen, preview?: boolean) => (step === 'events' ? '/welcome' : '/welcome/' + step) + (preview ? '?preview=1' : '');

export type Route = { page: 'home' } | { page: 'welcome'; step: WelcomeScreen; preview?: true } | { page: 'events'; adding?: boolean } | { page: 'alerts' } | { page: 'chat'; conversationId?: string } | { page: 'event'; eventId: string; observationId?: string; ticketType?: string; join?: true } | { page: 'extra'; path: string } | { page: 'settings'; section: SettingsSection; table?: string } | { page: 'notfound' } | { page: 'authorize' } | { page: 'shared'; eventId: string; shareRef?: string };

/** Parses a path like /events/:id/:snapshot?ticketType=… into a route. Unknown paths show the home page. */
export function parseLocation(pathname: string, search = ''): Route {
  const parts = pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] === 'agent-access' && parts.length === 1) return { page: 'settings', section: 'agent-access' };
  if (parts[0] === 'settings' && parts[1] === 'crowdvolt' && parts.length === 2) return { page: 'settings', section: connectionSection() };
  if (parts[0] === 'account') return parts.length === 1 ? { page: 'settings', section: 'profile' } : { page: 'notfound' };
  if (parts[0] === 'settings') {
    if (parts.length === 1) return { page: 'settings', section: 'profile' };
    const section = SETTINGS_SECTIONS.find((item) => item === parts[1]);
    if (!section || parts.length !== 2) return { page: 'notfound' };
    const table = section === 'data' && new URLSearchParams(search).get('table');
    return { page: 'settings', section, ...(table && { table }) };
  }
  // What a new person sees after their name. It has its own screens, outside the dashboard shell.
  if (parts[0] === 'welcome') {
    const preview = new URLSearchParams(search).get('preview') === '1' ? { preview: true as const } : {};
    if (parts.length === 1) return { page: 'welcome', step: 'events', ...preview };
    // The name screen is shown by itself to a new sign-up, so only a preview has an address for it.
    const step = parts[1] === 'setup' ? 'setup' : parts[1] === 'name' && preview.preview ? 'name' : null;
    return parts.length === 2 && step ? { page: 'welcome', step, ...preview } : { page: 'notfound' };
  }
  if (parts.length === 1 && EXTRA_PATHS.includes(parts[0])) return { page: 'extra', path: parts[0] };
  if (parts[0] === 'alerts' && parts.length === 1) return { page: 'alerts' };
  if (parts[0] === 'chat' && parts.length <= 2) return { page: 'chat', ...(parts[1] && { conversationId: parts[1] }) };
  if (parts[0] === 'audit' && parts.length === 1) return { page: 'settings', section: 'audit-log' };
  if (parts[0] === 'admin' && parts[1] === 'users' && parts.length === 2) return { page: 'settings', section: 'users' };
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
  // Chat, reached from another page, goes back to the conversation left a moment ago. Asked for from chat itself, it is a new one.
  const last = href === '/chat' && !window.location.pathname.startsWith('/chat') ? lastChat() : null;
  const to = last ? '/chat/' + last : href;
  if (replace) window.history.replaceState(null, '', to); else window.history.pushState(null, '', to);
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
