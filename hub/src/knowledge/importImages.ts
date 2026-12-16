/**
 * Images a Markdown file carries inside itself, as `data:` addresses: what Download Markdown writes
 * (src/docs/markdownExport.ts), and what other tools write too. Import uploads each one to the new page and links
 * it as the page's own file, so the page comes back as it left rather than holding megabytes of text.
 */

/** `![caption](data:image/png;base64,... "name")`, with the title optional. */
const DATA_IMAGE =
  /!\[((?:[^\]\\\n]|\\.)*)\]\((data:image\/[A-Za-z0-9.+-]+;base64,[A-Za-z0-9+/=]+)(?:[ \t]+"((?:[^"\\\n]|\\.)*)")?\)/g;

export type InlineImage = { file: File; marker: string };

const EXTENSION: Record<string, string> = { jpeg: 'jpg', 'svg+xml': 'svg' };

function fileOf(dataUrl: string, name: string | undefined, index: number): File | undefined {
  const match = /^data:(image\/([A-Za-z0-9.+-]+));base64,(.*)$/.exec(dataUrl);
  if (!match) return undefined;
  let binary: string;
  try {
    binary = atob(match[3]);
  } catch {
    return undefined;
  }
  if (!binary.length) return undefined;
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  const extension = EXTENSION[match[2].toLowerCase()] ?? match[2].toLowerCase();
  return new File([bytes], name?.trim() || `image-${index + 1}.${extension}`, { type: match[1] });
}

/**
 * The file's Markdown with each inline image's address swapped for a marker, and the images as files. `place`
 * then puts each uploaded file's address where its marker is. An image that does not decode is left as it was.
 */
export function takeInlineImages(markdown: string): { markdown: string; images: InlineImage[] } {
  const images: InlineImage[] = [];
  const out = markdown.replace(DATA_IMAGE, (whole, alt: string, url: string, title: string | undefined) => {
    const name = title?.replace(/\\(.)/g, '$1');
    const file = fileOf(url, name, images.length);
    if (!file) return whole;
    const marker = `atlas-import-image-${images.length + 1}`;
    images.push({ file, marker });
    return `![${alt}](${marker}${title !== undefined ? ` "${title}"` : ''})`;
  });
  return { markdown: out, images };
}

/** The Markdown with each marker replaced by its uploaded address (`atlas://file/...`). */
export function placeImages(markdown: string, addresses: Map<string, string>): string {
  return markdown.replace(/\]\((atlas-import-image-\d+)(?=[ \t)])/g, (whole, marker: string) => {
    const address = addresses.get(marker);
    return address ? `](${address}` : whole;
  });
}

/** The Markdown with every image still waiting for its upload left out, for the first import of the page. */
export function withoutPendingImages(markdown: string): string {
  return markdown.replace(/!\[(?:[^\]\\\n]|\\.)*\]\(atlas-import-image-\d+(?:[ \t]+"(?:[^"\\\n]|\\.)*")?\)/g, '');
}
