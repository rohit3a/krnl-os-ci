import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { filenameFromURL } from '@blocknote/core';
import { useBlockNoteEditor, type FilePanelProps } from '@blocknote/react';
import { Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SegmentedControl } from '@/components/ui/segmented';
import { errorText } from '@/lib/errors';
import type { DocumentEditor } from './databaseBlock';
import { roomBelow } from './filePanelRoom';

type BlockUpdate = Parameters<DocumentEditor['updateBlock']>[1];

/** What the panel calls each kind of file block. */
const KIND: Record<string, { a: string; noun: string }> = {
  image: { a: 'an image', noun: 'Image' },
  video: { a: 'a video', noun: 'Video' },
  audio: { a: 'a sound file', noun: 'Sound file' },
  file: { a: 'a file', noun: 'File' },
};

/**
 * An empty image, video, sound or file block's panel (F43): the app's own button to choose a file, never the
 * browser's "Choose File  No file chosen", and a field for a link. It opens under its block, and the blocks after
 * it move down while it is open, so it never covers them.
 */
export function DocumentFilePanel({ blockId }: FilePanelProps) {
  const editor = useBlockNoteEditor() as unknown as DocumentEditor;
  const block = editor.getBlock(blockId);
  const canUpload = editor.uploadFile !== undefined;
  const [tab, setTab] = useState<'upload' | 'link'>(canUpload ? 'upload' : 'link');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState('');
  const [link, setLink] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setHeight(el.getBoundingClientRect().height);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  if (!block) return null;
  const kind = KIND[block.type] ?? KIND.file;
  const accept = editor.schema.blockSpecs[block.type]?.implementation.meta?.fileBlockAccept?.join(',') || undefined;

  const upload = async (file: File) => {
    if (!editor.uploadFile) return;
    setBusy(true);
    setFailed('');
    try {
      const uploaded = await editor.uploadFile(file, blockId);
      if (!editor.getBlock(blockId)) return;
      const update = typeof uploaded === 'string' ? { props: { name: file.name, url: uploaded } } : uploaded;
      editor.updateBlock(blockId, update as BlockUpdate);
    } catch (error) {
      setFailed(errorText(error) || 'The file could not be uploaded. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const embed = (event: FormEvent) => {
    event.preventDefault();
    const url = link.trim();
    if (!url || !editor.getBlock(blockId)) return;
    editor.updateBlock(blockId, { props: { name: filenameFromURL(url), url } } as BlockUpdate);
  };

  return (
    <div
      ref={box}
      data-slot="file-panel"
      className="flex w-80 max-w-full flex-col gap-3 rounded-lg bg-popover p-3 text-popover-foreground shadow-float"
    >
      <style>{roomBelow(blockId, height)}</style>
      {canUpload && (
        <SegmentedControl
          block
          value={tab}
          onValueChange={(value) => {
            setTab(value);
            setFailed('');
          }}
          items={[
            { value: 'upload', label: 'Upload' },
            { value: 'link', label: 'Link' },
          ]}
          aria-label={`Add ${kind.a}`}
        />
      )}
      {tab === 'upload' ? (
        <>
          <Button variant="secondary" disabled={busy} onClick={() => picker.current?.click()}>
            <Upload aria-hidden />
            {busy ? 'Uploading' : `Choose ${kind.a}`}
          </Button>
          <Input
            ref={picker}
            type="file"
            accept={accept}
            className="hidden"
            tabIndex={-1}
            aria-label={`Upload ${kind.a}`}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void upload(file);
            }}
          />
        </>
      ) : (
        <form className="flex gap-2" onSubmit={embed}>
          <Input
            type="url"
            inputMode="url"
            value={link}
            onChange={(event) => setLink(event.target.value)}
            placeholder="https://"
            aria-label={`${kind.noun} link`}
            className="min-w-0 flex-1"
          />
          <Button type="submit" variant="primary" disabled={!link.trim()}>
            Add
          </Button>
        </form>
      )}
      {failed && (
        <p role="alert" className="text-xs text-destructive">
          {failed}
        </p>
      )}
    </div>
  );
}
