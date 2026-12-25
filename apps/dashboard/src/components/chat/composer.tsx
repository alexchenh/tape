import { useRef, useState, type Ref } from 'react';
import { ArrowUp, ChevronDown, CornerDownRight, Paperclip, Quote, Square, X } from 'lucide-react';
import { toast } from 'sonner';
import { Pictures } from '@/components/chat/pictures';
import { Attachment, AttachmentAction, AttachmentActions, AttachmentContent, AttachmentMedia } from '@/components/ui/attachment';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@/components/ui/input-group';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Spinner } from '@/components/ui/spinner';
import { effortLabel, MODE_LABELS, type ChatMode, type ChatOptions, type Effort } from '@/lib/chat';
import type { Outgoing } from '@/lib/chat-drafts';
import { MAX_PICTURES, shrinkPicture } from '@/lib/chat-images';
import { withQuote } from '@/lib/chat-quote';
import { useExternalEffect } from '@/lib/effects';

export type Choices = { mode: ChatMode; model: string; effort: Effort };

/** Whether ⌘ or Ctrl is down, wherever the focus is. */
function useModifierHeld() {
  const [held, setHeld] = useState(false);
  useExternalEffect(() => {
    const read = (event: KeyboardEvent) => setHeld(event.metaKey || event.ctrlKey);
    // A key let go in another window sends no keyup here.
    const clear = () => setHeld(false);
    window.addEventListener('keydown', read);
    window.addEventListener('keyup', read);
    window.addEventListener('blur', clear);
    return () => {
      window.removeEventListener('keydown', read);
      window.removeEventListener('keyup', read);
      window.removeEventListener('blur', clear);
    };
  }, [], 'listens to keys on the window');
  return held;
}

/** The message box, with the permission mode and the model beside it. While an answer is being written it stops it, and queues what is typed. */
export function Composer({ value, formRef, onText, onRemoveQuote, onPictures, onSubmit, answering, stopping, onStop, options, choices, onChoices, onSteer, onSendQueued }: {
  value: Outgoing; formRef: Ref<HTMLFormElement>; onText: (next: string) => void; onRemoveQuote: () => void; onPictures: (change: (current: string[]) => string[]) => void; onSubmit: () => void;
  answering: boolean; stopping: boolean; onStop: () => void;
  /** Send without waiting for the answer in progress: what is typed, or the message at the head of the queue when there is one. */
  onSteer: () => void; onSendQueued?: () => void;
  options: ChatOptions; choices: Choices; onChoices: (next: Choices) => void;
}) {
  const model = options.models.find((item) => item.id === choices.model) ?? options.models[0];
  const files = useRef<HTMLInputElement>(null);
  const [adding, setAdding] = useState(false);
  const { text, images, quote } = value;
  const unreadable = images.length > 0 && !model.vision;
  const ready = !!(text.trim() || images.length) && !unreadable && !adding;
  const sendLabel = answering ? 'Queue message' : 'Send';
  const submit = () => { if (ready) onSubmit(); };
  // What ⌘ or Ctrl with Enter does, and what the button does while either key is held.
  const steer = onSendQueued ?? (ready ? onSteer : undefined);
  const held = useModifierHeld();
  // A queued message goes first, so ⌘ Enter sends that and not what is typed.
  const steerHint = onSendQueued ? '⌘ Enter to send queued' : '⌘ Enter to steer';

  async function addPictures(chosen: Iterable<File>) {
    const pictures = [...chosen].filter((file) => file.type.startsWith('image/'));
    if (!pictures.length) return;
    if (!model.vision) { toast.error('This model can’t read pictures. Pick another one.'); return; }
    if (images.length + pictures.length > MAX_PICTURES) toast.error(`A message takes up to ${MAX_PICTURES} pictures.`);
    setAdding(true);
    const shrunk = await Promise.allSettled(pictures.slice(0, MAX_PICTURES).map(shrinkPicture));
    setAdding(false);
    if (shrunk.some((result) => result.status === 'rejected')) toast.error('Couldn’t read that picture. Try a PNG or JPEG.');
    const urls = shrunk.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
    onPictures((current) => [...current, ...urls].slice(0, MAX_PICTURES));
  }

  return <form ref={formRef} className="space-y-2" onSubmit={(event) => { event.preventDefault(); submit(); }}
    onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
    onDrop={(event) => { if (!event.dataTransfer.files.length) return; event.preventDefault(); void addPictures(event.dataTransfer.files); }}>
    <InputGroup>
      {(quote || images.length > 0 || adding) && <InputGroupAddon align="block-start" className="flex-col items-start">
        {quote && <Attachment size="sm" className="w-full flex-nowrap">
          <AttachmentMedia><Quote /></AttachmentMedia>
          <AttachmentContent><p className="line-clamp-2 font-normal">{quote.replace(/\n{2,}/g, ' … ')}</p></AttachmentContent>
          <AttachmentActions><AttachmentAction type="button" aria-label="Remove quote" title="Remove" onClick={onRemoveQuote}><X /></AttachmentAction></AttachmentActions>
        </Attachment>}
        <Pictures urls={images} onRemove={(index) => onPictures((current) => current.filter((_, position) => position !== index))} />
        {adding && <span className="flex items-center gap-2"><Spinner />Adding picture</span>}
      </InputGroupAddon>}
      {/* A quote is sent in the same message, so it counts against the same 8,000 characters. */}
      <InputGroupTextarea name="message" aria-label="Message" placeholder={answering ? 'Queue a follow-up' : 'Ask about your events and prices'} autoComplete="off" rows={2} maxLength={8000 - (quote ? withQuote(quote, '').length + 2 : 0)} value={text} className="max-h-48 min-h-10 md:min-h-16"
        onChange={(event) => onText(event.target.value)}
        onPaste={(event) => {
          if (!event.clipboardData.files.length) return;
          event.preventDefault();
          void addPictures(event.clipboardData.files);
        }}
        onKeyDown={(event) => {
          // While an input method is composing, these keys belong to it.
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            if (!event.metaKey && !event.ctrlKey) submit();
            // With ⌘ or Ctrl it does not wait. A held key must not empty the queue.
            else if (!event.repeat) steer?.();
          }
          else if (event.key === 'Escape' && answering) { event.preventDefault(); onStop(); }
        }} />
      <InputGroupAddon align="block-end" className="gap-1">
        {model.vision && <>
          <input ref={files} type="file" name="pictures" aria-label="Add pictures" autoComplete="off" accept="image/*" multiple hidden
            onChange={(event) => { void addPictures([...event.target.files ?? []]); event.target.value = ''; }} />
          <InputGroupButton size="icon-sm" className="text-foreground" aria-label="Add pictures" title="Add pictures" onClick={() => files.current?.click()}><Paperclip /></InputGroupButton>
        </>}
        <DropdownMenu>
          <DropdownMenuTrigger render={<InputGroupButton size="sm" variant={choices.mode === 'dangerously' ? 'destructive' : 'ghost'} className={choices.mode === 'dangerously' ? undefined : 'text-foreground'} aria-label={'Permission mode: ' + MODE_LABELS[choices.mode].label} />}>
            {MODE_LABELS[choices.mode].label}<ChevronDown data-icon="inline-end" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top" className="w-72">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Permission mode</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={choices.mode} onValueChange={(mode) => onChoices({ ...choices, mode: mode as ChatMode })}>
                {options.modes.map((mode) => <DropdownMenuRadioItem key={mode} value={mode} closeOnClick>
                  <span className="flex flex-col"><span>{MODE_LABELS[mode].label}</span><span className="text-xs text-muted-foreground">{MODE_LABELS[mode].description}</span></span>
                </DropdownMenuRadioItem>)}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger render={<InputGroupButton size="sm" className="min-w-0 shrink text-foreground" aria-label={`Model: ${model.label}, thinking ${effortLabel(choices.effort, model).toLowerCase()}`} />}>
            <span className="truncate">{model.label}</span>
            <span className="text-muted-foreground max-sm:hidden">{effortLabel(choices.effort, model)}</span>
            <ChevronDown data-icon="inline-end" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="top" className="w-56">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Model</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={model.id} onValueChange={(next) => {
                const picked = options.models.find((item) => item.id === next)!;
                onChoices({ ...choices, model: picked.id, effort: picked.efforts.includes(choices.effort) ? choices.effort : picked.defaultEffort });
              }}>
                {options.models.map((item) => <DropdownMenuRadioItem key={item.id} value={item.id}>{item.label}</DropdownMenuRadioItem>)}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>Thinking</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={choices.effort} onValueChange={(effort) => onChoices({ ...choices, effort: effort as Effort })}>
                {model.efforts.map((effort) => <DropdownMenuRadioItem key={effort} value={effort}>{effortLabel(effort, model)}</DropdownMenuRadioItem>)}
              </DropdownMenuRadioGroup>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <span className="ml-auto" />
        {answering && <Tooltip>
          <TooltipTrigger render={<InputGroupButton size="icon-sm" variant="outline" aria-label="Stop" disabled={stopping} focusableWhenDisabled onClick={onStop} />}>
            {stopping ? <Spinner /> : <Square className="fill-current" />}
          </TooltipTrigger>
          <TooltipContent>Stop (Esc)</TooltipContent>
        </Tooltip>}
        {/* Kept focusable while it can't send: a `disabled` button inside the group would grey out the whole message box. */}
        {/* The keys make two buttons, not one that changes type: a click must not end up submitting the form as well. */}
        {answering && held && steer
          ? <Tooltip key="steer">
            {/* icon-ok: Steer takes the send arrow's place, so it keeps an arrow. */}
            <TooltipTrigger render={<InputGroupButton size="sm" variant="default" onClick={steer} />}>
              <CornerDownRight data-icon="inline-start" />Steer
            </TooltipTrigger>
            <TooltipContent>{steerHint}</TooltipContent>
          </Tooltip>
          : (!answering || ready) && <Tooltip key="send">
            <TooltipTrigger render={<InputGroupButton type="submit" size="icon-sm" variant="default" className="aria-disabled:opacity-50" aria-label={sendLabel} disabled={!ready} focusableWhenDisabled />}>
              <ArrowUp />
            </TooltipTrigger>
            <TooltipContent>{answering ? steerHint : 'Send'}</TooltipContent>
          </Tooltip>}
      </InputGroupAddon>
    </InputGroup>
    {unreadable && <p role="alert" className="text-xs text-destructive">This model can’t read pictures. Pick another one, or remove them.</p>}
  </form>;
}
