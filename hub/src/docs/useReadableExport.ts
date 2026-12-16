import { useCallback } from 'react';
import { useConvex } from 'convex/react';
import { toast } from 'sonner';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { fileId } from '@/knowledge/attachments';
import { readableMarkdown, type ExportBlock } from './markdownExport';

/** An image's bytes as a `data:` address: read through the same signed link the page shows it with. */
export async function imageAsData(url: string, resolve: (storageId: Id<'_storage'>) => Promise<string | undefined>) {
  const storageId = fileId(url);
  const link = storageId ? await resolve(storageId) : undefined;
  if (!link) return undefined;
  const response = await fetch(new URL(link, location.href));
  if (!response.ok) return undefined;
  const blob = await response.blob();
  if (!blob.type.startsWith('image/')) return undefined;
  return new Promise<string | undefined>((done) => {
    const reader = new FileReader();
    reader.onload = () => done(typeof reader.result === 'string' ? reader.result : undefined);
    reader.onerror = () => done(undefined);
    reader.readAsDataURL(blob);
  });
}

/** What leaving files out of the Markdown is called, for the warning. */
export function leftOutMessage(left: number) {
  return left === 1
    ? 'One file could not be put in the Markdown. Its name is there instead.'
    : `${left} files could not be put in the Markdown. Their names are there instead.`;
}

/**
 * `exportPage` for Download Markdown and Copy as Markdown: the same answer, with `markdown` written for a person
 * (markdownExport.ts) instead of the page's stored form. Download JSON keeps calling `exportPage` itself.
 */
export function useReadableExport<T extends { markdown: string; blocks: unknown[] }>(
  exportPage: (args: { docId: Id<'docs'> }) => Promise<T>,
) {
  const backend = useConvex();
  return useCallback(
    async (args: { docId: Id<'docs'> }): Promise<T> => {
      const exported = await exportPage(args);
      const resolve = async (storageId: Id<'_storage'>) =>
        (await backend.query(api.filesAccess.read, { storageId }))?.url ?? undefined;
      const { markdown, left } = await readableMarkdown(exported.blocks as ExportBlock[], {
        origin: location.origin,
        image: (url) => imageAsData(url, resolve),
      });
      if (left) toast.warning(leftOutMessage(left));
      return { ...exported, markdown };
    },
    [backend, exportPage],
  );
}
