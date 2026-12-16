/**
 * Download Markdown and Copy as Markdown (F13). The page's stored Markdown keeps rich blocks as `atlas-block` JSON
 * so agents can write them back exactly (convex/lib/blocknote.ts). A person needs plain Markdown instead: a table is
 * a table, an image travels inside the file, and a link to another page does not name this computer's port.
 *
 * - A table is a GFM table. Its first row is the header, as Markdown needs one.
 * - An image is a `data:` address inside the file, so the file shows it when it is opened alone, mailed or moved.
 *   A file beside the .md would be lost as soon as the .md travels without it. The image's name rides as the
 *   link's title, which Import reads back (src/knowledge/importImages.ts).
 * - A link to a page of this workspace is written from the root (`/w/.../docs/...`), without the address it was
 *   made on: the desktop app's port changes every launch. Import records it as a page link again.
 * - A mention stays `[@Name](mention:id)`, which reads as the name and comes back as the mention.
 * - Colours and alignment are dropped; anything with no Markdown form keeps its text.
 *
 * Markdown read back by Import (convex/lib/blocknote.ts `markdownToBlocks`, and krnl-docs in the core) gives the
 * same blocks, but for what Markdown cannot say: a table's header row, colours, and a file other than an image.
 */

type Inline = {
  type: string;
  text?: string;
  styles?: Record<string, unknown>;
  href?: string;
  content?: Inline[] | string;
  props?: Record<string, unknown>;
};
export type ExportBlock = {
  id?: string;
  type: string;
  props?: Record<string, unknown>;
  content?: unknown;
  children?: ExportBlock[];
};

export type MarkdownOptions = {
  /** The app's own address, which a page link drops. */
  origin: string;
  /** An image's bytes as a `data:` address, or undefined when they cannot be read. */
  image?: (url: string) => Promise<string | undefined>;
};

export type ReadableMarkdown = {
  markdown: string;
  /** Images and files whose bytes are not in the file: what a person should be told. */
  left: number;
};

const MEDIA = new Set(['image', 'video', 'audio', 'file']);
const LISTS = new Set(['bulletListItem', 'numberedListItem', 'checkListItem', 'toggleListItem']);

const text = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value) : '');

/** Web addresses are left as typed: GFM links them as they are, so an escape would become part of the address. */
const BARE_URL = /\b(?:https?:\/\/|www\.)[^\s<>]*[^\s<>.,:;"')\]*_~?!]/g;

function escapeText(value: string) {
  return value
    .replace(/([\\`*_~[\]#!<>|])/g, '\\$1')
    .replace(/&(?=#?\w+;)/g, '\\&')
    .replace(/(^|\n)(\d+)([.)])(?=\s)/g, '$1$2\\$3')
    .replace(/(^|\n)([-+])(?=\s)/g, '$1\\$2')
    .replace(/(^|\n)([=-]{3,})(?=\n|$)/g, '$1\\$2');
}

function escape(value: string) {
  let out = '';
  let at = 0;
  for (const match of value.matchAll(BARE_URL)) {
    out += escapeText(value.slice(at, match.index)) + match[0];
    at = match.index + match[0].length;
  }
  return out + escapeText(value.slice(at));
}

function codeSpan(value: string) {
  const fence = '`'.repeat(Math.max(1, ...Array.from(value.matchAll(/`+/g), (m) => m[0].length + 1)));
  const pad = value.startsWith('`') || value.endsWith('`') || /^ .+ $/.test(value) ? ' ' : '';
  return `${fence}${pad}${value}${pad}${fence}`;
}

/** A link's address in Markdown: angle brackets when it holds a space or a bracket. */
function destination(href: string) {
  return /[\s()<>]/.test(href) ? `<${href.replace(/[<>]/g, encodeURIComponent)}>` : href;
}

const APP_PATH = /^\/w\/[A-Za-z0-9_-]+(?:\/|$)/;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * A link into this app (a page, a database), from the root: `/w/<workspace>/docs/<page>`. A link made in the desktop
 * app names a loopback port that is gone after the next launch, so any loopback address counts as this app too.
 * Every other link is left as it is.
 */
export function relativePageLink(href: string, origin: string): string {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return href;
  }
  const own = url.origin === new URL(origin).origin || LOOPBACK.has(url.hostname);
  if (!own || !APP_PATH.test(url.pathname)) return href;
  return url.pathname + url.search + url.hash;
}

function inline(content: unknown, origin: string): string {
  if (typeof content === 'string') return escape(content);
  if (!Array.isArray(content)) return '';
  return (content as Inline[])
    .map((node) => {
      if (node.type === 'link') {
        const label = inline(node.content ?? [], origin) || escape(text(node.href));
        return `[${label}](${destination(relativePageLink(text(node.href), origin))})`;
      }
      if (node.type === 'mention') {
        const name = escape(text(node.props?.name));
        const id = text(node.props?.memberId);
        return /^[a-z0-9]{10,64}$/.test(id) ? `[@${name}](mention:${id})` : `@${name}`;
      }
      if (node.type !== 'text') return escape(text(node.text));
      const styles = node.styles ?? {};
      const raw = text(node.text);
      if (styles.code) return codeSpan(raw);
      let out = escape(raw);
      if (!out.trim()) return out;
      // Emphasis may not start or end on a space, so the spaces stay outside the marks.
      const lead = /^\s*/.exec(out)![0];
      const tail = /\s*$/.exec(out)![0];
      out = out.slice(lead.length, out.length - tail.length);
      if (styles.strike) out = `~~${out}~~`;
      if (styles.italic) out = `*${out}*`;
      if (styles.bold) out = `**${out}**`;
      return lead + out + tail;
    })
    .join('')
    .replace(/\n/g, '  \n');
}

type TableCell = { type?: string; content?: unknown; props?: Record<string, unknown> };
const ALIGN: Record<string, string> = { left: '---', center: ':---:', right: '---:' };

function table(block: ExportBlock, origin: string): string[] {
  const rows = ((block.content as { rows?: { cells: unknown[] }[] } | undefined)?.rows ?? []).map((row) =>
    row.cells.map((raw): TableCell => (Array.isArray(raw) ? { content: raw } : (raw as TableCell))),
  );
  const width = Math.max(0, ...rows.map((row) => row.length));
  if (!width) return [];
  const cell = (c: TableCell | undefined) =>
    // A line break inside a cell would end the row: GFM reads <br> as one.
    inline(c?.content ?? [], origin).replace(/ {2}\n/g, '<br>').trim() || ' ';
  const line = (cells: (TableCell | undefined)[]) =>
    `| ${Array.from({ length: width }, (_, i) => cell(cells[i])).join(' | ')} |`;
  const align = Array.from({ length: width }, (_, i) => ALIGN[text(rows[0]?.[i]?.props?.textAlignment)] ?? '---');
  return [line(rows[0] ?? []), `| ${align.join(' | ')} |`, ...rows.slice(1).map(line)];
}

type Rendered = { lines: string[]; list?: string };

function render(blocks: ExportBlock[], origin: string, images: Map<string, string | undefined>): string[] {
  const out: string[] = [];
  let previousList: string | undefined;
  let ordinal = 0;
  for (const block of blocks) {
    if (block.type === 'numberedListItem') {
      ordinal = previousList === 'numberedListItem' ? ordinal + 1 : Number(block.props?.start ?? 1) || 1;
    }
    const { lines, list } = one(block, origin, images, ordinal);
    if (!lines.length) {
      previousList = undefined;
      continue;
    }
    // Items of one list stay together; every other block is a paragraph of its own.
    if (out.length && !(list && list === previousList)) out.push('');
    out.push(...lines);
    previousList = list;
  }
  return out;
}

function one(block: ExportBlock, origin: string, images: Map<string, string | undefined>, ordinal: number): Rendered {
  const props = block.props ?? {};
  const kids = block.children ?? [];
  const nested = (indent: string) =>
    render(kids, origin, images).map((line) => (line ? indent + line : line));
  switch (block.type) {
    case 'heading': {
      const level = Math.min(6, Math.max(1, Number(props.level) || 1));
      return { lines: [`${'#'.repeat(level)} ${inline(block.content, origin)}`, ...flat(kids, origin, images)] };
    }
    case 'bulletListItem':
    case 'toggleListItem':
    case 'checkListItem':
    case 'numberedListItem': {
      const marker =
        block.type === 'numberedListItem'
          ? `${ordinal}.`
          : block.type === 'checkListItem'
            ? `- [${props.checked ? 'x' : ' '}]`
            : '-';
      const indent = ' '.repeat(block.type === 'numberedListItem' ? marker.length + 1 : 2);
      const [first = '', ...rest] = inline(block.content, origin).split('\n');
      const body = [`${marker} ${first}`, ...rest.map((line) => indent + line)];
      const below = nested(indent);
      // A list inside an item follows it at once; anything else needs a blank line to stay in the item.
      const tight = kids.every((k) => LISTS.has(k.type));
      return { lines: below.length ? [...body, ...(tight ? [] : ['']), ...below] : body, list: block.type };
    }
    case 'quote': {
      const inner = [...inline(block.content, origin).split('\n'), ...(kids.length ? ['', ...render(kids, origin, images)] : [])];
      return { lines: inner.map((line) => (line ? `> ${line}` : '>')) };
    }
    case 'codeBlock': {
      const code = Array.isArray(block.content)
        ? (block.content as Inline[]).map((c) => text(c.text)).join('')
        : text(block.content);
      const language = text(props.language);
      const fence = '`'.repeat(Math.max(3, ...Array.from(code.matchAll(/`+/g), (m) => m[0].length + 1)));
      return { lines: [`${fence}${language === 'text' ? '' : language}`, ...code.split('\n'), fence, ...flat(kids, origin, images)] };
    }
    case 'divider':
      return { lines: ['---'] };
    case 'table':
      return { lines: [...table(block, origin), ...flat(kids, origin, images)] };
    case 'paragraph': {
      const body = inline(block.content, origin);
      return { lines: [...(body ? body.split('\n') : []), ...flat(kids, origin, images)] };
    }
    default:
      if (MEDIA.has(block.type)) return { lines: media(block, origin, images) };
      return { lines: other(block, origin, images) };
  }
}

/** Children of a block Markdown cannot nest under (a paragraph, a heading): they follow it, a blank line apart. */
function flat(kids: ExportBlock[], origin: string, images: Map<string, string | undefined>) {
  const lines = render(kids, origin, images);
  return lines.length ? ['', ...lines] : [];
}

const quoteTitle = (value: string) => `"${value.replace(/["\\]/g, '\\$&').replace(/[\r\n]+/g, ' ')}"`;

function media(block: ExportBlock, origin: string, images: Map<string, string | undefined>): string[] {
  const props = block.props ?? {};
  const url = text(props.url);
  const name = text(props.name).replace(/[\r\n]+/g, ' ');
  const caption = text(props.caption).replace(/[\r\n]+/g, ' ');
  if (!url) return [];
  if (block.type === 'image') {
    const inside = images.get(url);
    const address = inside ?? (/^https?:\/\//i.test(url) ? url : undefined);
    if (address) return [`![${escape(caption)}](${destination(address)}${name ? ` ${quoteTitle(name)}` : ''})`];
    return [`*${escape(`Image not included: ${name || caption || 'an image'}`)}*`];
  }
  const label = escape(name || caption || url);
  if (/^https?:\/\//i.test(url)) return [`[${label}](${destination(relativePageLink(url, origin))})`];
  return [`*${escape(`File not included: ${name || caption || 'a file'}`)}*`];
}

/** A block of the app's own (a database view, an app page): a link to it when it has an address, else its text. */
function other(block: ExportBlock, origin: string, images: Map<string, string | undefined>): string[] {
  const props = block.props ?? {};
  const label = [text(props.databaseName), text(props.viewName)].filter(Boolean).join(' · ') || text(props.title) || text(props.name);
  const url = text(props.url);
  const lines: string[] = [];
  let href = '';
  try {
    href = url ? relativePageLink(new URL(url, origin).href, origin) : '';
  } catch {
    // An address that does not parse is left out; the label still says what was there.
  }
  if (href && label) lines.push(`[${escape(label)}](${destination(href)})`);
  else if (label) lines.push(escape(label));
  const body = Array.isArray(block.content) ? inline(block.content, origin) : '';
  if (body) lines.push(...(lines.length ? [''] : []), ...body.split('\n'));
  // A block with no text and no address (a live app page) is named, so the reader knows something was there.
  if (!lines.length) lines.push(`*${escape(`Not included: ${block.type === 'appPage' ? 'an app page' : 'a block'}`)}*`);
  return [...lines, ...flat(block.children ?? [], origin, images)];
}

function imageUrls(blocks: ExportBlock[], into = new Set<string>()) {
  for (const block of blocks) {
    const url = text(block.props?.url);
    if (block.type === 'image' && url && !/^https?:\/\//i.test(url) && !url.startsWith('data:')) into.add(url);
    if (block.type === 'image' && url.startsWith('data:')) into.add(url);
    imageUrls(block.children ?? [], into);
  }
  return into;
}

/** Counts the images and files that will not travel in the file. */
function countLeft(blocks: ExportBlock[], images: Map<string, string | undefined>): number {
  let left = 0;
  for (const block of blocks) {
    const url = text(block.props?.url);
    if (url && MEDIA.has(block.type) && !/^https?:\/\//i.test(url)) {
      if (block.type !== 'image' || !images.get(url)) left++;
    }
    left += countLeft(block.children ?? [], images);
  }
  return left;
}

/** The page as Markdown a person can open anywhere. Image bytes are read first, a few at a time. */
export async function readableMarkdown(blocks: ExportBlock[], options: MarkdownOptions): Promise<ReadableMarkdown> {
  const images = new Map<string, string | undefined>();
  const wanted = [...imageUrls(blocks)];
  for (let i = 0; i < wanted.length; i += 4) {
    await Promise.all(
      wanted.slice(i, i + 4).map(async (url) => {
        if (url.startsWith('data:')) return images.set(url, url);
        images.set(url, await options.image?.(url).catch(() => undefined));
      }),
    );
  }
  const markdown = render(blocks, options.origin, images).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return { markdown: markdown ? `${markdown}\n` : '', left: countLeft(blocks, images) };
}
