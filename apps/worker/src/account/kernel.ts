const UNAVAILABLE = 'The marketplace account connection is not part of the public build.';

export type AccountBrowser = { sessionId: string; liveViewUrl: string };

/** The connected account as it looked when it was connected. Null means it was not read. */
export type AccountSummary = {
  idTail: string | null;
  balance: string | null;
  sales: number | null;
  orders: number | null;
  sessionExpiresAt: string | null;
};

export async function openAccountBrowser(_token: string, _profileName?: string, _idleSeconds = 1800): Promise<AccountBrowser> { throw new Error(UNAVAILABLE); }
export async function saveAccountProfile(_token: string, _sessionId: string, _profileName: string): Promise<void> { throw new Error(UNAVAILABLE); }
export async function inspectAccountBrowser(_token: string, _sessionId: string): Promise<'signed_in' | 'signed_out' | 'unconfirmed'> { throw new Error(UNAVAILABLE); }
export async function readAccountSummary(_token: string, _sessionId: string): Promise<AccountSummary | null> { throw new Error(UNAVAILABLE); }
export async function closeAccountBrowser(_token: string, _sessionId: string): Promise<boolean> { throw new Error(UNAVAILABLE); }
export async function accountLiveView(_token: string, _sessionId: string): Promise<string> { throw new Error(UNAVAILABLE); }
