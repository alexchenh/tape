const SIDEBAR_OPEN_KEY = 'sidebar-open';

/** Reads the saved desktop sidebar state. Missing or invalid values use the open default. */
export function readSidebarOpen(): boolean {
  try {
    const value = window.localStorage.getItem(SIDEBAR_OPEN_KEY);
    return value === '1' ? true : value === '0' ? false : true;
  } catch {
    return true;
  }
}

/** Saves the desktop sidebar state when storage is available. */
export function writeSidebarOpen(open: boolean): void {
  try {
    window.localStorage.setItem(SIDEBAR_OPEN_KEY, open ? '1' : '0');
  } catch {
    // Storage may be unavailable; keep the in-memory choice for this page session.
  }
}
