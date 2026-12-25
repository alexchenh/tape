import { useCallback, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDownIcon, CopyIcon } from 'lucide-react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { TOKEN_SCOPE_SUFFIX } from '@/private-slots';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Item, ItemContent, ItemDescription, ItemTitle } from '@/components/ui/item';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { DataTable, type Compact, type TableFeatures } from '@/components/data-table';
import type { ColumnDef } from '@tanstack/react-table';
import { AgentLogo } from '@/components/agent-logos';
import { buildAgentPrompt } from '@/lib/agent-prompt';
import { buildAgentPromptMenu, type AgentPromptTarget } from '@/lib/agent-links';
import pluralize from 'pluralize';

type Token = { id: string; name: string; createdAt: string; lastUsedAt: string | null };
type Fresh = Token & { token: string };
type App = { id: string; name: string; redirectHost: string | null; connectedAt: string };
const MAX_TOKENS = 5;
const when = (value: string | null) => value ? new Date(value).toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Never';

const ERRORS: Record<string, string> = {
  token_limit: 'You can have 5 tokens. Revoke one to create another.',
  invalid_name: 'Give the token a name of up to 60 characters.',
  viewer_auth_required: 'Your session expired. Reload to sign in.'
};

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = useCallback(async (key: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(key); window.setTimeout(() => setCopied((current) => current === key ? null : current), 2000); return true; } catch { setCopied(null); return false; }
  }, []);
  return { copied, copy };
}

const NO_TOKENS: Token[] = [];
const NO_APPS: App[] = [];
const APP_FOLD = { host: '@max-xl/table:hidden' };
const TOKEN_FOLD = { created: '@max-xl/table:hidden' };

async function fetchTokens(): Promise<Token[]> {
  const response = await fetch('/api/tokens', { cache: 'no-store' });
  if (!response.ok) throw new Error();
  return ((await response.json()) as { tokens: Token[] }).tokens;
}

async function fetchApps(): Promise<{ apps: App[]; available: boolean }> {
  const response = await fetch('/api/oauth/grants', { cache: 'no-store' });
  if (!response.ok) throw new Error();
  return await response.json() as { apps: App[]; available: boolean };
}

export function AgentAccessPage({ isAdmin }: { isAdmin: boolean }) {
  const queryClient = useQueryClient();
  const disconnectButton = (app: App) => <Button size="sm" variant="outline" aria-label={'Disconnect ' + app.name} onClick={() => void disconnect(app)}>Disconnect</Button>;
  const revokeButton = (token: Token) => <Button size="sm" variant="outline" aria-label={'Revoke ' + token.name} onClick={() => void revoke(token)}>Revoke</Button>;
  const appColumns: ColumnDef<TableFeatures, App>[] = [
    { id: 'name', header: 'App', cell: ({ row }) => <span className="block min-w-32 font-medium wrap-anywhere">{row.original.name}<span className="hidden text-xs font-normal text-muted-foreground @max-xl/table:block">{row.original.redirectHost}</span></span> },
    { id: 'host', header: 'Sends access to', cell: ({ row }) => <span className="text-muted-foreground wrap-anywhere">{row.original.redirectHost ?? '—'}</span> },
    { id: 'connected', header: 'Connected', cell: ({ row }) => <span className="block min-w-24 text-muted-foreground">{when(row.original.connectedAt)}</span> },
    { id: 'actions', header: '', cell: ({ row }) => <div className="flex justify-end">{disconnectButton(row.original)}</div> }
  ];
  const compactApps: Compact<App> = { sorts: [], row: (app) => ({ title: app.name, details: [app.redirectHost, 'Connected ' + when(app.connectedAt)], action: disconnectButton(app) }) };
  const tokenColumns: ColumnDef<TableFeatures, Token>[] = [
    { id: 'name', header: 'Name', cell: ({ row }) => <span className="block min-w-32 font-medium wrap-anywhere">{row.original.name}<span className="hidden text-xs font-normal text-muted-foreground @max-xl/table:block">Created {when(row.original.createdAt)}</span></span> },
    { id: 'created', header: 'Created', cell: ({ row }) => <span className="block min-w-24 text-muted-foreground">{when(row.original.createdAt)}</span> },
    { id: 'used', header: 'Last used', cell: ({ row }) => <span className="block min-w-24 text-muted-foreground">{when(row.original.lastUsedAt)}</span> },
    { id: 'actions', header: '', cell: ({ row }) => <div className="flex justify-end">{revokeButton(row.original)}</div> }
  ];
  const compactTokens: Compact<Token> = { sorts: [], row: (token) => ({ title: token.name, details: ['Created ' + when(token.createdAt), 'Last used ' + when(token.lastUsedAt)], action: revokeButton(token) }) };
  const tokensQuery = useQuery({ queryKey: ['tokens'], queryFn: fetchTokens });
  const appsQuery = useQuery({ queryKey: ['oauth-grants'], queryFn: fetchApps });
  const [fresh, setFresh] = useState<Fresh | null>(null);
  const [name, setName] = useState('My agent');
  const [busy, setBusy] = useState(false);
  const [actionError, setError] = useState<string | null>(null);
  const { copied, copy } = useCopy();
  const tokens = tokensQuery.data ?? (tokensQuery.isError ? NO_TOKENS : null);
  const apps = appsQuery.data?.apps ?? (appsQuery.isError ? NO_APPS : null);
  const oauth = appsQuery.data?.available ?? false;
  const error = actionError ?? (tokensQuery.isError ? 'Couldn’t load your tokens. Try again.' : null);
  const load = () => queryClient.invalidateQueries({ queryKey: ['tokens'] });
  const loadApps = () => queryClient.invalidateQueries({ queryKey: ['oauth-grants'] });

  async function disconnect(app: App) {
    setError(null);
    try {
      const response = await fetch('/api/oauth/grants/' + encodeURIComponent(app.id), { method: 'DELETE' });
      if (!response.ok && response.status !== 404) throw new Error();
      await loadApps();
    } catch { setError('Couldn’t disconnect the app. Try again.'); }
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(null);
    try {
      const response = await fetch('/api/tokens', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
      const data = await response.json().catch(() => ({})) as Partial<Fresh> & { error?: string };
      if (!response.ok) { setError(ERRORS[data.error ?? ''] ?? 'Couldn’t create the token (' + response.status + ').'); return; }
      setFresh(data as Fresh);
      await load();
    } catch { setError('Couldn’t reach the server. Check your connection.'); } finally { setBusy(false); }
  }

  async function revoke(token: Token) {
    setError(null);
    try {
      const response = await fetch('/api/tokens/' + encodeURIComponent(token.id), { method: 'DELETE' });
      if (!response.ok) throw new Error();
      if (fresh?.id === token.id) setFresh(null);
      await load();
    } catch { setError('Couldn’t revoke the token. Try again.'); }
  }

  const prompt = buildAgentPrompt(window.location.origin, fresh?.token, oauth);
  const promptMenu = buildAgentPromptMenu(prompt, fresh !== null, window.location.origin);
  const serverUrl = window.location.origin + '/mcp';
  const full = (tokens?.length ?? 0) >= MAX_TOKENS;

  async function copyPrompt(notice?: string, text = prompt) {
    const didCopy = await copy('prompt', text);
    if (didCopy && notice) toast.success(notice);
  }

  function sendToAgent(target: AgentPromptTarget) {
    if (target.action.kind === 'open') {
      window.open(target.action.url, '_blank', 'noopener,noreferrer');
      return;
    }
    if (target.action.kind === 'copy-and-open') window.open(target.action.url, '_blank', 'noopener,noreferrer');
    const extra = target.action.kind === 'copy-and-open' ? target.action.copy : undefined;
    void copyPrompt(extra?.notice ?? `Copied. Paste it into ${target.name}.`, extra?.text);
  }

  return <section aria-labelledby="agent-access-heading" className="space-y-6">
    <h2 id="agent-access-heading" className="text-xl font-semibold tracking-tight">Agent access</h2>
    {error && <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</div>}

    <Card>
      <CardHeader>
        <CardTitle>Copy the MCP setup prompt</CardTitle>
        <CardDescription>{fresh ? 'Includes your new token. Paste it into your agent.' : oauth ? 'Paste it into your agent. It connects by sign-in, so no token is needed.' : 'Uses a YOUR_TOKEN placeholder. Create a token below to include a real one.'}</CardDescription>
        <CardAction>
          {promptMenu.kind === 'copy-only'
            ? <Button onClick={() => void copyPrompt()}>{copied === 'prompt' ? 'Copied' : 'Copy prompt'}</Button>
            : <DropdownMenu>
              <DropdownMenuTrigger render={<Button />}>
                <span aria-hidden="true" className="flex items-center -space-x-1">
                  {promptMenu.targets.filter((target) => target.id === 'claude' || target.id === 'chatgpt').map((target) => <AgentLogo key={target.id} target={target.id} size="trigger" />)}
                </span>
                Send to agent
                <ChevronDownIcon data-icon="inline-end" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuGroup>
                  {promptMenu.targets.map((target) => <DropdownMenuItem key={target.id} onClick={() => sendToAgent(target)}>
                    <AgentLogo target={target.id} />
                    <span>{target.name}</span>
                    <span className="ml-auto pl-6 text-xs text-muted-foreground">{target.kind}</span>
                  </DropdownMenuItem>)}
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuItem onClick={() => void copyPrompt('Copied.')}>
                    <CopyIcon data-icon="inline-start" />
                    {copied === 'prompt' ? 'Copied' : 'Copy prompt'}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>}
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-3">
        {promptMenu.kind === 'copy-only' && <p className="text-sm text-muted-foreground">Contains your token, so it can only be copied.</p>}
        {oauth && <div className="flex flex-wrap items-center gap-2"><Input readOnly value={serverUrl} aria-label="MCP server URL" className="max-w-md font-mono" onFocus={(event) => event.currentTarget.select()} /><Button type="button" variant="outline" onClick={() => void copy('url', serverUrl)}>{copied === 'url' ? 'Copied' : 'Copy server URL'}</Button></div>}
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle>Connected apps</CardTitle>
        <CardDescription>Apps you approved. Disconnecting stops one at once.</CardDescription>
        <CardAction><Badge variant="outline">{apps?.length ?? 0} connected</Badge></CardAction>
      </CardHeader>
      <CardContent>
        {apps === null ? <Skeleton className="h-10 w-full" /> : apps.length === 0
          ? <Item variant="outline"><ItemContent><ItemTitle>No apps connected</ItemTitle><ItemDescription>{oauth ? 'Add the server URL to your agent and approve access in your browser.' : 'Connecting by sign-in isn’t set up on this server. Use an API token.'}</ItemDescription></ItemContent></Item>
          : /* row-click-ok: a connected app has no page; the row holds Disconnect */ <DataTable columns={appColumns} compact={compactApps} fold={APP_FOLD} data={apps} empty="No apps connected." searchable={false} footer={false} pageSize={apps.length} />}
      </CardContent>
    </Card>

    <Card>
      <CardHeader>
        <CardTitle>Your API tokens</CardTitle>
        <CardDescription>For the CLI and scripts. A token acts as you{isAdmin ? ', including admin tools' : ''}{TOKEN_SCOPE_SUFFIX}</CardDescription>
        <CardAction><Badge variant="outline">{tokens?.length ?? 0} of {MAX_TOKENS}</Badge></CardAction>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={create} className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-sm font-medium">Token name
            <Input value={name} onChange={(event) => setName(event.target.value)} maxLength={60} required autoComplete="off" className="w-64 max-w-full" />
          </label>
          <Button type="submit" disabled={busy || full || !name.trim()}>{busy ? 'Creating…' : 'Create token'}</Button>
        </form>
        {full && <p className="text-sm text-muted-foreground">You have {pluralize('token', MAX_TOKENS, true)}. Revoke one to create another.</p>}
        {fresh && <Alert>
          <AlertTitle>Copy your token now</AlertTitle>
          <AlertDescription className="space-y-2">
            <span className="block">This is the only time Tape shows it. It’s included in the prompt above.</span>
            <span className="flex flex-wrap items-center gap-2">
              <Input readOnly value={fresh.token} aria-label="New token" className="max-w-md font-mono" onFocus={(event) => event.currentTarget.select()} />
              <Button type="button" variant="outline" onClick={() => void copy('token', fresh.token)}>{copied === 'token' ? 'Copied' : 'Copy token'}</Button>
            </span>
          </AlertDescription>
        </Alert>}
        {tokens === null ? <Skeleton className="h-10 w-full" /> : tokens.length === 0
          ? <Item variant="outline"><ItemContent><ItemTitle>No tokens yet</ItemTitle><ItemDescription>Create one with the form above to connect an agent.</ItemDescription></ItemContent></Item>
          : /* row-click-ok: a token has no page; the row holds Revoke */ <DataTable columns={tokenColumns} compact={compactTokens} fold={TOKEN_FOLD} data={tokens} empty="No tokens yet." searchable={false} footer={false} pageSize={tokens.length} />}
      </CardContent>
    </Card>
  </section>;
}
