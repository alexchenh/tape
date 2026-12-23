import { X } from 'lucide-react';
import { Attachment, AttachmentAction, AttachmentActions, AttachmentGroup, AttachmentMedia, AttachmentTrigger } from '@/components/ui/attachment';
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

/** The pictures on a message. With `onRemove` they are still being written; without it, each opens larger. */
export function Pictures({ urls, onRemove, className }: { urls: string[]; onRemove?: (index: number) => void; className?: string }) {
  return <AttachmentGroup className={cn('w-full', className)}>
    {urls.map((url, index) => <Attachment key={index} orientation="vertical">
      <AttachmentMedia variant="image"><img src={url} alt={`Picture ${index + 1}`} /></AttachmentMedia>
      {onRemove
        ? <AttachmentActions><AttachmentAction type="button" variant="secondary" aria-label={`Remove picture ${index + 1}`} title="Remove" onClick={() => onRemove(index)}><X /></AttachmentAction></AttachmentActions>
        : <Dialog>
          <DialogTrigger render={<AttachmentTrigger aria-label={`Open picture ${index + 1}`} />} />
          <DialogContent className="sm:max-w-2xl">
            <DialogTitle>Picture {index + 1}</DialogTitle>
            <img src={url} alt="" className="max-h-[70dvh] w-full rounded-lg object-contain" />
          </DialogContent>
        </Dialog>}
    </Attachment>)}
  </AttachmentGroup>;
}
