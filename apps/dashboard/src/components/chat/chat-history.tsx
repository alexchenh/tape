import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { History, Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/components/ui/item';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { getJson } from '@/lib/api';
import { sendJson, type Conversation } from '@/lib/chat';
import { forgetDrafts } from '@/lib/chat-drafts';
import { navigate } from '@/lib/router';
import { cn } from '@/lib/utils';

/** Saved conversations. */
export function ChatHistory({ currentId, onDeletedCurrent }: { currentId: string; onDeletedCurrent: () => void }) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState<Conversation | null>(null);
  const list = useQuery({ queryKey: ['chat', 'conversations'], queryFn: () => getJson<{ conversations: Conversation[] }>('/api/chat/conversations'), enabled: open });
  const remove = useMutation({
    mutationFn: (id: string) => sendJson('DELETE', '/api/chat/conversations/' + id),
    onSuccess: (_, id) => {
      toast.success('Conversation deleted.');
      setDeleting(null);
      client.removeQueries({ queryKey: ['chat', 'conversation', id] });
      forgetDrafts(id);
      void client.invalidateQueries({ queryKey: ['chat', 'conversations'] });
      void client.invalidateQueries({ queryKey: ['chat', 'suggestions'] });
      if (id === currentId) onDeletedCurrent();
    }
  });
  const [search, setSearch] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null);
  const rename = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) => sendJson('PATCH', '/api/chat/conversations/' + id, { title }),
    onSuccess: () => { setRenaming(null); void client.invalidateQueries({ queryKey: ['chat', 'conversations'] }); }
  });
  const all = list.data?.conversations;
  const conversations = all?.filter((conversation) => conversation.title.toLowerCase().includes(search.trim().toLowerCase()));
  return <Sheet open={open} onOpenChange={setOpen}>
    <SheetTrigger render={<Button variant="outline" title="History" />}><History /><span className="max-sm:sr-only">History</span></SheetTrigger>
    <SheetContent>
      <SheetHeader><SheetTitle>History</SheetTitle></SheetHeader>
      {!!all?.length && <div className="px-4">
        <Input type="search" name="conversation-search" aria-label="Search conversations" placeholder="Search by title" autoComplete="off" value={search} onChange={(event) => setSearch(event.target.value)} />
      </div>}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {list.error ? <p role="alert" className="text-sm text-destructive">{list.error.message}</p>
          : !conversations ? <div className="space-y-2"><Skeleton className="h-14" /><Skeleton className="h-14" /></div>
            : conversations.length === 0 ? <Empty><EmptyHeader><EmptyTitle>{all?.length ? 'No matches' : 'No conversations yet'}</EmptyTitle><EmptyDescription>{all?.length ? 'No title has those words.' : 'They are saved here once you send a message.'}</EmptyDescription></EmptyHeader></Empty>
              : <ItemGroup className="gap-2">{conversations.map((conversation) => <Item key={conversation.id} variant="outline" size="sm" className={cn('cursor-pointer hover:bg-muted', conversation.id === currentId && 'bg-muted')} onClick={() => { setOpen(false); navigate('/chat/' + conversation.id); }}>
                <ItemContent className="min-w-0">
                  {/* link-ok: the whole row opens the chat, and this is its keyboard way in */}
                  <ItemTitle className="line-clamp-1"><a href={'/chat/' + conversation.id} aria-current={conversation.id === currentId ? 'page' : undefined} onClick={(event) => { event.stopPropagation(); setOpen(false); }}>{conversation.title}</a></ItemTitle>
                  <ItemDescription>{new Date(conversation.updatedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</ItemDescription>
                </ItemContent>
                <ItemActions className="gap-0"><Button variant="ghost" size="icon-sm" aria-label={'Rename ' + conversation.title} title="Rename" onClick={(event) => { event.stopPropagation(); rename.reset(); setRenaming({ id: conversation.id, title: conversation.title }); }}><Pencil /></Button><Button variant="ghost" size="icon-sm" aria-label={'Delete ' + conversation.title} title="Delete" onClick={(event) => { event.stopPropagation(); remove.reset(); setDeleting(conversation); }}><Trash2 /></Button></ItemActions>
              </Item>)}</ItemGroup>}
      </div>
    </SheetContent>
    <Dialog open={!!renaming} onOpenChange={(next) => { if (!next) setRenaming(null); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Rename conversation</DialogTitle></DialogHeader>
        <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); if (renaming?.title.trim()) rename.mutate({ id: renaming.id, title: renaming.title.trim() }); }}>
          <Field>
            <FieldLabel htmlFor="conversation-title">Title</FieldLabel>
            <Input id="conversation-title" name="title" autoComplete="off" maxLength={80} required value={renaming?.title ?? ''} onChange={(event) => setRenaming((current) => current && { ...current, title: event.target.value })} />
          </Field>
          {rename.error && <p role="alert" className="text-sm text-destructive">{rename.error.message}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setRenaming(null)}>Cancel</Button>
            <Button type="submit" disabled={rename.isPending || !renaming?.title.trim()}>{rename.isPending ? 'Saving…' : 'Save'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    <AlertDialog open={!!deleting} onOpenChange={(next) => { if (!next) setDeleting(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>Delete this conversation?</AlertDialogTitle><AlertDialogDescription>“{deleting?.title}” and its traces are removed. Changes it already made stay.</AlertDialogDescription></AlertDialogHeader>
        {remove.error && <p role="alert" className="text-sm text-destructive">{remove.error.message}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" disabled={remove.isPending} onClick={() => deleting && remove.mutate(deleting.id)}>{remove.isPending ? 'Deleting…' : 'Delete'}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </Sheet>;
}
