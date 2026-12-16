import { useRef, useState } from 'react';
import { useAction } from 'convex/react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Upload } from 'lucide-react';
import { api } from '../../convex/_generated/api';
import type { Doc, Id } from '../../convex/_generated/dataModel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { errorText } from '@/lib/errors';
import { conflictDocId, documentUrl, parseImportedDocument, readableError } from './document';
import { uploadDocumentAttachment } from './attachments';
import { placeImages, takeInlineImages, withoutPendingImages } from './importImages';
import { useAuth } from '@/auth';

type PendingImport = ReturnType<typeof parseImportedDocument> & {
  sourceId: string;
  sourceHash: string;
  filename: string;
};
type LatestDocument = { doc: Doc<'docs'>; revision: number; baseVersion: number; markdown: string };

type ImportTarget = { workspaceId: Id<'workspaces'>; projectId?: Id<'projects'>; folderId?: Id<'folders'> };

/** An Import button that opens the file picker: for a page with room for one. Knowledge puts Import in its "⋯". */
export function ImportDocument({ disabled, compact = false, ...target }: ImportTarget & { disabled?: boolean; compact?: boolean }) {
  const importer = useImportDocument(target);
  return (
    <>
      <Button variant="ghost" size="sm" disabled={disabled || importer.busy} onClick={importer.open} aria-label="Import document">
        {compact && <Upload />}
        <span className={compact ? 'max-sm:sr-only' : undefined}>{importer.busy ? 'Importing' : 'Import'}</span>
      </Button>
      {importer.element}
    </>
  );
}

/**
 * Importing a Markdown or JSON file as a page: `open()` shows the file picker, and `element` (render it once) holds the
 * hidden file field and the dialog that asks before replacing a page imported from the same file.
 */
export function useImportDocument({ workspaceId, projectId, folderId }: ImportTarget) {
  const input = useRef<HTMLInputElement>(null);
  const importDocument = useAction(api.knowledge.importDocument);
  const exportPage = useAction(api.knowledge.exportPage);
  const { getAccessToken } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<PendingImport | null>(null);
  const [latest, setLatest] = useState<LatestDocument | null>(null);
  const [message, setMessage] = useState('');

  const submit = async (file: PendingImport, version?: LatestDocument, copy = false) => {
    setBusy(true);
    setMessage('');
    try {
      const { filename: _filename, ...content } = file;
      const place = {
        workspaceId,
        projectId,
        folderId,
        ...content,
        ...(copy ? { sourceId: `${file.sourceId}:copy:${crypto.randomUUID()}` } : {}),
      };
      const versions = version ? { expectedRevision: version.revision, baseVersion: version.baseVersion } : {};
      const inline = content.markdown === undefined ? undefined : takeInlineImages(content.markdown);
      let result: Awaited<ReturnType<typeof importDocument>>;
      if (inline?.images.length) {
        // Images inside the file become the page's own files: the page is made without them, they are uploaded
        // to it, and then it is written again with each image in its place.
        const first = await importDocument({
          ...place,
          markdown: withoutPendingImages(inline.markdown),
          sourceHash: `${file.sourceHash}:images`,
          ...versions,
        });
        const addresses = new Map<string, string>();
        try {
          for (const image of inline.images) {
            const uploaded = await uploadDocumentAttachment(first.docId, image.file, getAccessToken);
            addresses.set(image.marker, `atlas://file/${uploaded.storageId}`);
          }
        } catch (error) {
          setPending(null);
          toast.error(`The page was imported without its images. ${readableError(error, errorText)}`);
          navigate(documentUrl({ _id: first.docId, workspaceId, projectId: version?.doc.projectId ?? projectId }));
          return;
        }
        result = await importDocument({
          ...place,
          markdown: placeImages(inline.markdown, addresses),
          expectedRevision: first.revision,
          baseVersion: first.baseVersion,
        });
      } else result = await importDocument({ ...place, ...versions });
      toast.success(result.changed ? 'Document imported as a draft' : 'This source is already up to date');
      setPending(null);
      navigate(documentUrl({ _id: result.docId, workspaceId, projectId: version?.doc.projectId ?? projectId }));
    } catch (error) {
      const existingId = conflictDocId(error);
      if (existingId) {
        setPending(file);
        setLatest(null);
        try {
          const current = (await exportPage({ docId: existingId })) as LatestDocument;
          setLatest(current);
          setMessage('The existing document changed. Review its latest content before replacing it.');
        } catch (readError) {
          setMessage(errorText(readError));
        }
      } else {
        const text = readableError(error, errorText);
        if (pending) setMessage(text);
        else toast.error(text);
      }
    } finally {
      setBusy(false);
    }
  };

  const element = (
    <>
      <Input
        ref={input}
        type="file"
        accept=".md,.markdown,.txt,.json"
        className="hidden"
        tabIndex={-1}
        aria-label="Import Markdown or JSON"
        onChange={async (event) => {
          const selected = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (!selected) return;
          // Markdown may carry its images inside it (Download Markdown does), so it may be larger.
          const limit = /\.(?:md|markdown)$/i.test(selected.name) ? 25 : 5;
          if (selected.size > limit * 1024 * 1024) {
            toast.error(`Choose a document smaller than ${limit} MB.`);
            return;
          }
          setBusy(true);
          try {
            const text = await selected.text();
            const content = parseImportedDocument(text, selected.name);
            const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
            const sourceHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(
              '',
            );
            await submit({
              ...content,
              filename: selected.name,
              sourceId: `file:${projectId ?? 'workspace'}:${selected.name}`,
              sourceHash,
            });
          } catch (error) {
            toast.error(readableError(error, errorText));
            setBusy(false);
          }
        }}
      />
      <Dialog
        open={pending !== null}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setPending(null);
            setLatest(null);
            setMessage('');
          }
        }}
      >
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>Review the existing document</DialogTitle>
            <DialogDescription>
              {pending?.filename} was imported before. Replacing it creates a revision and resets its review status to
              draft.
            </DialogDescription>
          </DialogHeader>
          {message && (
            <p role="status" className="text-base">
              {message}
            </p>
          )}
          {latest && (
            <div className="min-w-0 rounded-lg border p-3">
              <p className="font-medium break-words">{latest.doc.title}</p>
              <p className="mt-1 text-xs text-muted-foreground">Current revision {latest.revision}</p>
              <pre className="mt-3 max-h-56 overflow-auto whitespace-pre-wrap break-words font-sans text-base">
                {latest.markdown || 'No text preview is available for this document.'}
              </pre>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Formatting is kept when importing JSON. Linked attachments must be uploaded separately.
          </p>
          <DialogFooter>
            <Button variant="ghost" disabled={busy} onClick={() => setPending(null)}>
              Cancel
            </Button>
            <Button
              variant="secondary"
              disabled={busy || !pending}
              onClick={() => pending && void submit(pending, undefined, true)}
            >
              Import as a new page
            </Button>
            <Button
              variant="primary"
              disabled={busy || !pending || !latest}
              onClick={() => pending && latest && void submit(pending, latest)}
            >
              Replace existing page
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
  return { open: () => input.current?.click(), busy, element };
}
