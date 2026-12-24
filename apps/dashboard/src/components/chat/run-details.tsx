import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, RotateCcw, ThumbsDown, ThumbsUp } from 'lucide-react';
import pluralize from 'pluralize';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { copyText } from '@/components/chat/message-parts';
import { toolName } from '@/components/chat/tool-names';
import { Button } from '@/components/ui/button';
import { Field, FieldError } from '@/components/ui/field';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Textarea } from '@/components/ui/textarea';
import { Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceDescription, TraceLine, TraceTitle } from '@/components/ui/trace';
import { getJson } from '@/lib/api';
import { effortLabel, sendJson, type ChatModel, type ChatRun, type Effort, type RunStep } from '@/lib/chat';

const duration = (ms: number | null) => ms === null ? '' : ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + 's';
const dollars = (value: number | null) => value === null ? '' : value < 0.01 ? '$' + value.toFixed(4) : '$' + value.toFixed(2);
const count = (value: number) => value.toLocaleString();

function stepText(step: RunStep) {
  if (step.kind === 'note') return { title: step.text, detail: '' };
  if (step.kind === 'tool') return { title: toolName(step.name) + (step.ok ? '' : ' (failed)'), detail: duration(step.ms) };
  return { title: 'Model', detail: `${duration(step.ms)} · ${count(step.inputTokens)} in (${count(step.cachedTokens)} cached), ${count(step.outputTokens)} out` };
}

const feedbackPath = (runId: string) => `/api/chat/runs/${encodeURIComponent(runId)}/feedback`;

/** The optional words after a rating. Closing it keeps the rating. */
function FeedbackNote({ runId, value, busy, onSent }: { runId: string; value: 1 | -1; busy: boolean; onSent: () => void }) {
  const [note, setNote] = useState('');
  const me = useQuery({ queryKey: ['me'], queryFn: () => getJson<{ role?: 'admin' | 'member' }>('/api/me') });
  const send = useMutation({
    mutationFn: () => sendJson('POST', feedbackPath(runId), { value, note: note.trim() }),
    onSuccess: () => { toast.success('Feedback sent.'); onSent(); }
  });
  const errorId = `feedback-error-${runId}`;
  const submit = (event: FormEvent) => { event.preventDefault(); if (note.trim()) send.mutate(); };
  return <form onSubmit={submit} className="flex flex-col gap-2">
    <Field data-invalid={!!send.error}>
      <Textarea name="feedback-note" aria-label="Feedback" autoComplete="off" rows={3} maxLength={2000} value={note}
        placeholder={value > 0 ? 'What was good? (optional)' : 'What went wrong? (optional)'}
        onChange={(event) => setNote(event.target.value)} aria-invalid={!!send.error} aria-describedby={send.error ? errorId : undefined} />
      {send.error && <FieldError id={errorId}>{send.error.message}</FieldError>}
    </Field>
    <div className="flex items-center justify-between gap-2">
      {/* An admin's note goes nowhere but to themselves. */}
      <p className="text-xs text-muted-foreground">{me.data?.role === 'member' ? 'Shares your question and this answer.' : ''}</p>
      <Button type="submit" size="sm" disabled={busy || send.isPending || !note.trim()}>{send.isPending ? 'Sending…' : 'Send'}</Button>
    </div>
  </form>;
}

/** What one answer took: each model call and tool, its time, tokens and estimated cost. With it, what can be done with the answer. */
export function RunDetails({ run, model, text, onRetry }: { run: ChatRun; model: ChatModel | undefined; text: string; onRetry?: () => void }) {
  const modelLabel = model?.label ?? run.model;
  const client = useQueryClient();
  const rate = useMutation({
    mutationFn: (value: 1 | -1 | 0) => sendJson('POST', feedbackPath(run.id), { value }),
    onSettled: () => client.invalidateQueries({ queryKey: ['chat', 'conversation'] })
  });
  const [noting, setNoting] = useState<1 | -1 | null>(null);
  const press = (value: 1 | -1) => {
    const removing = run.feedback === value;
    rate.mutate(removing ? 0 : value);
    setNoting(removing ? null : value);
  };
  const calls = run.steps.filter((step) => step.kind === 'model').length;
  return <div className="flex flex-wrap items-start gap-2">
    {/* With four buttons a phone has no room beside the model’s name, so they drop under it. */}
    <Trace className="min-w-0 flex-1 basis-64 pt-1">
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine>
            <TraceTitle>{modelLabel}</TraceTitle>
            <TraceDescription>{[duration(run.durationMs), dollars(run.costUsd)].filter(Boolean).join(' · ')}</TraceDescription>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent className="max-w-xl space-y-2 text-xs">
          <p>{run.mode[0].toUpperCase() + run.mode.slice(1)} mode, thinking {effortLabel(run.effort as Effort, model).toLowerCase()}, {pluralize('model call', calls, true)}</p>
          <ol className="space-y-1">{run.steps.map((step, index) => { const { title, detail } = stepText(step); return <li key={index} className="flex flex-wrap justify-between gap-x-4"><span className="text-foreground">{title}</span><span className="tabular-nums">{detail}</span></li>; })}</ol>
          {run.error && <p className="text-destructive">{run.error}</p>}
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
    <div className="flex shrink-0">
      {text && <Button variant="ghost" size="icon-sm" aria-label="Copy answer" title="Copy" onClick={() => copyText(text)}><Copy /></Button>}
      {onRetry && <Button variant="ghost" size="icon-sm" aria-label="Try again" title="Try again" onClick={onRetry}><RotateCcw /></Button>}
      {([[1, ThumbsUp, 'Good answer'], [-1, ThumbsDown, 'Bad answer']] as const).map(([value, Icon, label]) =>
        // The press rates, so the popover only listens for being closed.
        <Popover key={value} open={noting === value} onOpenChange={(open) => { if (!open) setNoting(null); }}>
          <PopoverTrigger render={<Button variant={run.feedback === value ? 'secondary' : 'ghost'} size="icon-sm" aria-label={label} title={label} aria-pressed={run.feedback === value} disabled={rate.isPending} focusableWhenDisabled onClick={() => press(value)} />}>
            <Icon className={run.feedback === value ? 'fill-current' : undefined} />
          </PopoverTrigger>
          <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
            <FeedbackNote runId={run.id} value={value} busy={rate.isPending} onSent={() => setNoting(null)} />
          </PopoverContent>
        </Popover>)}
    </div>
  </div>;
}
