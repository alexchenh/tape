import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Settings2 } from 'lucide-react';
import { toast } from 'sonner';
import { DeleteButton } from '@/components/chat/delete-button';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/components/ui/item';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { getJson } from '@/lib/api';
import { sendJson, type ChatOptions } from '@/lib/chat';
import { cn } from '@/lib/utils';

type Memory = { id: string; content: string };
type Skill = { id: string; name: string; description: string; body: string; enabled: boolean };
type Server = { id: string; name: string; url: string; readTools: string[]; enabled: boolean; hasToken: boolean };

/** What the chat carries between conversations, and the servers it can call. */
export function ChatSettings({ options }: { options: ChatOptions }) {
  return <Sheet>
    <SheetTrigger render={<Button variant="outline" title="Customize" />}><Settings2 /><span className="max-sm:sr-only">Customize</span></SheetTrigger>
    <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
      <SheetHeader>
        <SheetTitle>Customize</SheetTitle>
        {!options.researchConfigured && <SheetDescription>Web research is off.</SheetDescription>}
      </SheetHeader>
      <Tabs defaultValue="instructions" className="min-h-0 flex-1 flex-col px-4 pb-4">
        <TabsList className="h-8 w-full">
          <TabsTrigger value="instructions">Instructions</TabsTrigger>
          <TabsTrigger value="memory">Memory</TabsTrigger>
          <TabsTrigger value="skills">Skills</TabsTrigger>
          <TabsTrigger value="servers">Servers</TabsTrigger>
        </TabsList>
        <TabsContent value="instructions" className="min-h-0 overflow-y-auto p-1"><Instructions options={options} /></TabsContent>
        <TabsContent value="memory" className="min-h-0 overflow-y-auto p-1"><Memories /></TabsContent>
        <TabsContent value="skills" className="min-h-0 overflow-y-auto p-1"><Skills /></TabsContent>
        <TabsContent value="servers" className="min-h-0 overflow-y-auto p-1"><Servers /></TabsContent>
      </Tabs>
    </SheetContent>
  </Sheet>;
}

function Instructions({ options }: { options: ChatOptions }) {
  const client = useQueryClient();
  const [text, setText] = useState(options.settings.instructions);
  const save = useMutation({
    mutationFn: () => sendJson('PUT', '/api/chat/settings', { ...options.settings, instructions: text }),
    onSuccess: () => { toast.success('Instructions saved'); void client.invalidateQueries({ queryKey: ['chat', 'options'] }); }
  });
  return <form onSubmit={(event) => { event.preventDefault(); save.mutate(); }}>
    <FieldGroup>
      <Field data-invalid={!!save.error}>
        <FieldLabel htmlFor="chat-instructions">Instructions</FieldLabel>
        <Textarea id="chat-instructions" name="instructions" autoComplete="off" rows={8} className="min-h-40" maxLength={4000} value={text} onChange={(event) => { setText(event.target.value); save.reset(); }}
          aria-invalid={!!save.error} aria-describedby={save.error ? 'chat-instructions-error' : 'chat-instructions-help'} />
        {save.error ? <FieldError id="chat-instructions-error">{save.error.message}</FieldError> : <FieldDescription id="chat-instructions-help">Sent with every message. For example, the ticket type you care about.</FieldDescription>}
      </Field>
      <Button type="submit" className="self-end" disabled={save.isPending || text === options.settings.instructions}>{save.isPending ? 'Saving…' : 'Save'}</Button>
    </FieldGroup>
  </form>;
}

/** A list that loads, fails, is empty or has rows. */
function Listed<T>({ query, rows, empty, children }: { query: { error: Error | null }; rows: T[] | undefined; empty: string; children: (row: T) => React.ReactNode }) {
  if (query.error) return <p role="alert" className="text-sm text-destructive">{query.error.message}</p>;
  if (!rows) return <Skeleton className="h-14" />;
  if (!rows.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return <ItemGroup className="gap-2">{rows.map(children)}</ItemGroup>;
}

function useChatMutation<V>(key: string, mutationFn: (value: V) => Promise<unknown>, done: string, after?: () => void) {
  const client = useQueryClient();
  return useMutation({ mutationFn, onSuccess: () => { toast.success(done); after?.(); void client.invalidateQueries({ queryKey: ['chat', key] }); }, onError: () => {} });
}

function Memories() {
  const query = useQuery({ queryKey: ['chat', 'memories'], queryFn: () => getJson<{ memories: Memory[] }>('/api/chat/memories') });
  const [content, setContent] = useState('');
  const add = useChatMutation('memories', () => sendJson('POST', '/api/chat/memories', { content: content.trim() }), 'Memory saved', () => setContent(''));
  const remove = useChatMutation('memories', (id: string) => sendJson('DELETE', '/api/chat/memories/' + id), 'Memory deleted');
  return <div className="space-y-4">
    <form onSubmit={(event) => { event.preventDefault(); if (content.trim()) add.mutate(undefined); }}>
      <Field data-invalid={!!add.error}>
        <FieldLabel htmlFor="chat-memory">Something to remember</FieldLabel>
        <div className="flex gap-2">
          <Input id="chat-memory" name="memory" autoComplete="off" maxLength={500} value={content} onChange={(event) => { setContent(event.target.value); add.reset(); }} aria-invalid={!!add.error} aria-describedby={add.error ? 'chat-memory-error' : undefined} />
          <Button type="submit" disabled={add.isPending || !content.trim()}><Plus />Add</Button>
        </div>
        {add.error && <FieldError id="chat-memory-error">{add.error.message}</FieldError>}
      </Field>
    </form>
    {remove.error && <p role="alert" className="text-sm text-destructive">{remove.error.message}</p>}
    <Listed query={query} rows={query.data?.memories} empty="Nothing yet. You can also ask the chat to remember something.">
      {(memory) => <Item key={memory.id} variant="outline" size="sm">
        <ItemContent className="min-w-0"><ItemTitle className="wrap-break-word">{memory.content}</ItemTitle></ItemContent>
        <ItemActions><DeleteButton label={'Delete memory: ' + memory.content} title="Delete this memory?" description="The chat stops using it from your next message." pending={remove.isPending} onConfirm={() => remove.mutate(memory.id)} /></ItemActions>
      </Item>}
    </Listed>
  </div>;
}

const NO_SKILL = { name: '', description: '', body: '' };

function Skills() {
  const query = useQuery({ queryKey: ['chat', 'skills'], queryFn: () => getJson<{ skills: Skill[] }>('/api/chat/skills') });
  const [form, setForm] = useState(NO_SKILL);
  const [opened, setOpened] = useState<string>();
  const close = () => { setForm(NO_SKILL); setOpened(undefined); };
  const put = (skill: Omit<Skill, 'id'>) => sendJson('PUT', '/api/chat/skills', skill);
  const save = useChatMutation('skills', put, 'Skill saved', close);
  // Its own mutation, so switching a skill on or off leaves the form as it is.
  const toggle = useChatMutation('skills', put, 'Skill saved');
  const remove = useChatMutation('skills', (id: string) => sendJson('DELETE', '/api/chat/skills/' + id), 'Skill deleted');
  const set = (key: keyof typeof NO_SKILL) => (event: { target: { value: string } }) => { setForm({ ...form, [key]: event.target.value }); save.reset(); };
  const complete = !!(form.name && form.description.trim() && form.body.trim());
  const editing = query.data?.skills.find((skill) => skill.id === opened);
  const edit = (skill: Skill) => { setForm({ name: skill.name, description: skill.description, body: skill.body }); setOpened(skill.id); save.reset(); };
  const enabled = () => query.data?.skills.find((skill) => skill.name === form.name)?.enabled ?? true;
  return <div className="space-y-4">
    <Listed query={query} rows={query.data?.skills} empty="No skills yet. A skill is a set of steps the chat loads when a question calls for it.">
      {(skill) => <Item key={skill.id} variant="outline" size="sm" className={cn('cursor-pointer hover:bg-muted', editing?.id === skill.id && 'border-ring')} onClick={() => edit(skill)}>
        <ItemContent className="min-w-0">
          <ItemTitle><button type="button" aria-label={'Edit ' + skill.name} onClick={(event) => { event.stopPropagation(); edit(skill); }}>{skill.name}</button></ItemTitle>
          <ItemDescription>{skill.description}</ItemDescription>
        </ItemContent>
        <ItemActions>
          <div onClick={(event) => event.stopPropagation()}><Switch aria-label={'Use ' + skill.name} checked={skill.enabled} disabled={toggle.isPending} onCheckedChange={(enabled) => toggle.mutate({ name: skill.name, description: skill.description, body: skill.body, enabled })} /></div>
          <DeleteButton label={'Delete ' + skill.name} title={`Delete ${skill.name}?`} description="Its steps are removed for good." pending={remove.isPending} onConfirm={() => remove.mutate(skill.id, { onSuccess: () => { if (opened === skill.id) close(); } })} />
        </ItemActions>
      </Item>}
    </Listed>
    {(remove.error ?? toggle.error) && <p role="alert" className="text-sm text-destructive">{(remove.error ?? toggle.error)?.message}</p>}
    <form onSubmit={(event) => { event.preventDefault(); if (complete) save.mutate({ ...form, enabled: enabled() }); }}>
      <FieldSet>
        <FieldLegend variant="label">{editing ? 'Edit ' + editing.name : 'New skill'}</FieldLegend>
      <FieldGroup>
        <Field><FieldLabel htmlFor="skill-name">Name</FieldLabel>
          <Input id="skill-name" name="skill-name" autoComplete="off" maxLength={24} placeholder="weekly-review" pattern="[a-z0-9][a-z0-9\-]*" value={form.name} onChange={set('name')} readOnly={!!editing} />
          <FieldDescription>{editing ? 'To rename it, save a new skill and delete this one.' : 'Lower case letters, digits and hyphens. An existing name replaces that skill.'}</FieldDescription></Field>
        <Field><FieldLabel htmlFor="skill-description">When to use it</FieldLabel>
          <Input id="skill-description" name="skill-description" autoComplete="off" maxLength={200} value={form.description} onChange={set('description')} /></Field>
        <Field data-invalid={!!save.error}><FieldLabel htmlFor="skill-body">Steps</FieldLabel>
          <Textarea id="skill-body" name="skill-body" autoComplete="off" rows={6} maxLength={8000} value={form.body} onChange={set('body')} aria-invalid={!!save.error} aria-describedby={save.error ? 'skill-error' : undefined} />
          {save.error && <FieldError id="skill-error">{save.error.message}</FieldError>}</Field>
        <div className="flex justify-end gap-2">
          {editing && <Button type="button" variant="outline" onClick={() => { close(); save.reset(); }}>Cancel</Button>}
          <Button type="submit" disabled={save.isPending || !complete}>{save.isPending ? 'Saving…' : 'Save'}</Button>
        </div>
      </FieldGroup>
      </FieldSet>
    </form>
  </div>;
}

/** The tools one server offers, each waiting for a click unless switched on here. */
function ServerTools({ server, onChange, busy }: { server: Server; onChange: (readTools: string[]) => void; busy: boolean }) {
  const query = useQuery({ queryKey: ['chat', 'server-tools', server.id], queryFn: () => getJson<{ tools: Array<{ name: string; description: string }> }>(`/api/chat/servers/${server.id}/tools`) });
  return <div className="space-y-2">
    <p className="text-xs text-muted-foreground">Switch on a tool only if it just reads. Anything off waits for your click.</p>
    <Listed query={query} rows={query.data?.tools} empty="This server offers no tools.">
      {(tool) => <Item key={tool.name} variant="muted" size="sm">
        <ItemContent className="min-w-0"><ItemTitle className="wrap-anywhere">{tool.name}</ItemTitle>{tool.description && <ItemDescription>{tool.description}</ItemDescription>}</ItemContent>
        <ItemActions><Switch aria-label={tool.name + ' runs without a click'} checked={server.readTools.includes(tool.name)} disabled={busy}
          onCheckedChange={(on) => onChange(on ? [...server.readTools, tool.name] : server.readTools.filter((name) => name !== tool.name))} /></ItemActions>
      </Item>}
    </Listed>
  </div>;
}

const NO_SERVER = { name: '', url: '', token: '' };

function Servers() {
  const query = useQuery({ queryKey: ['chat', 'servers'], queryFn: () => getJson<{ servers: Server[] }>('/api/chat/servers') });
  const [form, setForm] = useState(NO_SERVER);
  const [open, setOpen] = useState<string | null>(null);
  const add = useChatMutation('servers', () => sendJson('POST', '/api/chat/servers', { name: form.name, url: form.url.trim(), ...(form.token && { token: form.token }) }), 'Server added', () => setForm(NO_SERVER));
  const update = useChatMutation('servers', (server: Server) => sendJson('PATCH', '/api/chat/servers/' + server.id, { readTools: server.readTools, enabled: server.enabled }), 'Server updated');
  const remove = useChatMutation('servers', (id: string) => sendJson('DELETE', '/api/chat/servers/' + id), 'Server removed');
  const set = (key: keyof typeof NO_SERVER) => (event: { target: { value: string } }) => { setForm({ ...form, [key]: event.target.value }); add.reset(); };
  const submit = (event: FormEvent) => { event.preventDefault(); if (form.name && form.url.trim()) add.mutate(undefined); };
  return <div className="space-y-4">
    <Alert><AlertTitle>A server sees what the chat sends it</AlertTitle><AlertDescription>Add only MCP servers you trust. While one is switched on, every change waits for your click, in any mode.</AlertDescription></Alert>
    {(update.error ?? remove.error) && <p role="alert" className="text-sm text-destructive">{(update.error ?? remove.error)!.message}</p>}
    <Listed query={query} rows={query.data?.servers} empty="No servers yet.">
      {(server) => <div key={server.id} className="space-y-2">
        <Item variant="outline" size="sm">
          <ItemContent className="min-w-0"><ItemTitle>{server.name}</ItemTitle><ItemDescription className="wrap-anywhere">{server.url}{server.hasToken ? ' · token saved' : ''}</ItemDescription></ItemContent>
          <ItemActions>
            <Button variant="outline" size="sm" aria-expanded={open === server.id} onClick={() => setOpen(open === server.id ? null : server.id)}>Tools</Button>
            <Switch aria-label={'Use ' + server.name} checked={server.enabled} disabled={update.isPending} onCheckedChange={(enabled) => update.mutate({ ...server, enabled })} />
            <DeleteButton label={'Delete ' + server.name} title={`Delete ${server.name}?`} description="Its saved token and tool switches are removed. Past conversations stay." pending={remove.isPending} onConfirm={() => remove.mutate(server.id)} />
          </ItemActions>
        </Item>
        {open === server.id && <ServerTools server={server} busy={update.isPending} onChange={(readTools) => update.mutate({ ...server, readTools })} />}
      </div>}
    </Listed>
    <form onSubmit={submit}>
      <FieldSet>
        <FieldLegend variant="label">New server</FieldLegend>
      <FieldGroup>
        <Field><FieldLabel htmlFor="server-name">Name</FieldLabel><Input id="server-name" name="server-name" autoComplete="off" maxLength={24} placeholder="docs" pattern="[a-z0-9][a-z0-9\-]*" value={form.name} onChange={set('name')} /></Field>
        <Field data-invalid={!!add.error}><FieldLabel htmlFor="server-url">Address</FieldLabel>
          <Input id="server-url" name="server-url" type="url" autoComplete="off" maxLength={500} placeholder="https://example.com/mcp" value={form.url} onChange={set('url')} aria-invalid={!!add.error} aria-describedby={add.error ? 'server-error' : undefined} />
          {add.error && <FieldError id="server-error">{add.error.message}</FieldError>}</Field>
        <Field><FieldLabel htmlFor="server-token">Access token</FieldLabel><Input id="server-token" name="server-token" type="password" autoComplete="off" maxLength={2000} value={form.token} onChange={set('token')} />
          <FieldDescription>Optional. It is stored encrypted and never shown again.</FieldDescription></Field>
        <Button type="submit" className="self-end" disabled={add.isPending || !form.name || !form.url.trim()}>{add.isPending ? 'Adding…' : 'Add server'}</Button>
      </FieldGroup>
      </FieldSet>
    </form>
  </div>;
}
