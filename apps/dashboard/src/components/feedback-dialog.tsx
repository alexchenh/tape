import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Textarea } from '@/components/ui/textarea';

export function FeedbackDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [feedback, setFeedback] = useState('');
  const [sending, setSending] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function sendFeedback(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = feedback.trim();
    if (!message || sending) return;
    setSending(true);
    setFeedbackError(null);
    try {
      const response = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message }),
        signal: AbortSignal.timeout(15000)
      });
      if (!response.ok) {
        setFeedbackError(response.status === 429 ? 'You’ve sent a few messages. Try again later.' : 'Couldn’t send your feedback. Try again later.');
        return;
      }
      setSent(true);
      setFeedback('');
    } catch {
      setFeedbackError('Couldn’t reach the server. Check your connection and try again.');
    } finally {
      setSending(false);
    }
  }

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent showCloseButton={false}>
      <DialogHeader>
        <DialogTitle>Send feedback</DialogTitle>
      </DialogHeader>
      {sent ? <p role="status" className="text-sm text-muted-foreground">Thanks. Your feedback was sent.</p> : <form id="feedback-form" onSubmit={sendFeedback} className="grid gap-4">
        <Field data-invalid={!!feedbackError}>
          <FieldLabel htmlFor="feedback-message">Feedback</FieldLabel>
          <Textarea id="feedback-message" value={feedback} onChange={(event) => { setFeedback(event.target.value.slice(0, 2000)); setFeedbackError(null); }} placeholder="What should we know?" rows={5} maxLength={2000} autoFocus disabled={sending} aria-invalid={!!feedbackError} aria-describedby={feedbackError ? 'feedback-message-error' : undefined} />
          {feedbackError && <FieldError id="feedback-message-error">{feedbackError}</FieldError>}
          <p className="text-xs text-muted-foreground">{feedback.length}/2000 characters</p>
        </Field>
      </form>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => { onOpenChange(false); }} disabled={sending}>{sent ? 'Close' : 'Cancel'}</Button>
        {!sent && <Button type="submit" form="feedback-form" disabled={sending || !feedback.trim()}>{sending ? 'Sending…' : 'Send feedback'}</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
