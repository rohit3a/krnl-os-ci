// Download Markdown writes Markdown a person can open anywhere (F13): a table is a GFM table, an image travels
// inside the file, a link to another page has no machine address in it, and Import reads it back as it left.
import { describe, expect, test } from 'vitest';
import { blocksToMarkdown, markdownToBlocks } from '../convex/lib/blocknote';
import { internalDocTargets } from '../convex/lib/knowledge';
import { readableMarkdown, relativePageLink, type ExportBlock } from '../src/docs/markdownExport';
import { placeImages, takeInlineImages, withoutPendingImages } from '../src/knowledge/importImages';

const ORIGIN = 'http://127.0.0.1:47000';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const text = (value: string, styles: Record<string, boolean> = {}) => ({ type: 'text', text: value, styles });
const cell = (value: string, textAlignment = 'left') => ({
  type: 'tableCell',
  content: value ? [text(value)] : [],
  props: { backgroundColor: 'default', textColor: 'default', textAlignment, colspan: 1, rowspan: 1 },
});

/** The page from the finding: a page link, an image and a table made in the editor (no header row). */
const page: ExportBlock[] = [
  { id: 'h', type: 'heading', props: { level: 2, textColor: 'default' }, content: [text('Next steps')], children: [] },
  {
    id: 'p',
    type: 'paragraph',
    props: { textAlignment: 'left' },
    content: [
      text('See '),
      { type: 'link', href: `${ORIGIN}/w/ws1/p/proj1/docs/doc2`, content: [text('Brand guidelines')] },
      text(' first.'),
    ],
    children: [],
  },
  {
    id: 'i',
    type: 'image',
    props: { url: 'atlas://file/kg2038kx88qftw1xnys9m4dc1zh863hq', name: 'banner.png', caption: '', showPreview: true },
    children: [],
  },
  {
    id: 't',
    type: 'table',
    props: { textColor: 'default' },
    content: {
      type: 'tableContent',
      columnWidths: [null, null, null],
      rows: [
        { cells: [cell('Task'), cell('Owner'), cell('')] },
        {
          cells: [
            cell('Venue | shortlist'),
            cell(''),
            {
              type: 'tableCell',
              content: [
                text('Ask '),
                { type: 'mention', props: { memberId: 'k57038kx7rvk6w9cjnyanyxa6qn8cp8a', name: 'Alex Tester' } },
                text(' today', { bold: true }),
              ],
              props: { textAlignment: 'left' },
            },
          ],
        },
      ],
    },
    children: [],
  },
];

const image = async (url: string) => (url === 'atlas://file/kg2038kx88qftw1xnys9m4dc1zh863hq' ? PNG : undefined);

describe('readable Markdown', () => {
  test('the page from the finding: no atlas-block, a table, the image inside, a link from the root', async () => {
    const { markdown, left } = await readableMarkdown(page, { origin: ORIGIN, image });
    expect(markdown).not.toContain('atlas-block');
    expect(markdown).not.toContain('atlas://');
    expect(markdown).not.toContain('127.0.0.1');
    expect(markdown).toBe(
      [
        '## Next steps',
        '',
        'See [Brand guidelines](/w/ws1/p/proj1/docs/doc2) first.',
        '',
        `![](${PNG} "banner.png")`,
        '',
        '| Task | Owner |   |',
        '| --- | --- | --- |',
        '| Venue \\| shortlist |   | Ask [@Alex Tester](mention:k57038kx7rvk6w9cjnyanyxa6qn8cp8a) **today** |',
        '',
      ].join('\n'),
    );
    expect(left).toBe(0);
  });

  test('the stored form of the same page is the lossless fence a person cannot read', () => {
    // What Download Markdown wrote before: the reason for this module.
    expect(blocksToMarkdown(page)).toContain('```atlas-block');
  });

  test('an image whose bytes cannot be read is named, and counted for the warning', async () => {
    const { markdown, left } = await readableMarkdown(page, { origin: ORIGIN, image: async () => undefined });
    expect(markdown).toContain('*Image not included: banner.png*');
    expect(left).toBe(1);
  });

  test('a web image keeps its address; a file other than an image is named, not inlined', async () => {
    const { markdown, left } = await readableMarkdown(
      [
        { type: 'image', props: { url: 'https://example.com/a.png', caption: 'The mark', name: 'a.png' } },
        { type: 'file', props: { url: 'atlas://file/abc', name: 'budget.xlsx' } },
        { type: 'file', props: { url: 'https://example.com/plan.pdf', name: 'plan.pdf' } },
      ],
      { origin: ORIGIN, image },
    );
    expect(markdown.split('\n\n')).toEqual([
      '![The mark](https://example.com/a.png "a.png")',
      '*File not included: budget.xlsx*',
      '[plan.pdf](https://example.com/plan.pdf)\n',
    ]);
    expect(left).toBe(1);
  });

  test("a database view links to the database from the root; a live app page is named", async () => {
    const { markdown } = await readableMarkdown(
      [
        { type: 'databaseView', props: { databaseName: 'Venues', viewName: 'Table', url: '/w/ws1/p/p1/databases/db1?view=v1' } },
        { type: 'appPage', props: { pageId: 'ap1' } },
      ],
      { origin: ORIGIN },
    );
    expect(markdown).toBe('[Venues · Table](/w/ws1/p/p1/databases/db1?view=v1)\n\n*Not included: an app page*\n');
  });

  test('headings, lists, checks, quotes, code and styles read as Markdown', async () => {
    const { markdown } = await readableMarkdown(
      [
        { type: 'heading', props: { level: 1 }, content: [text('Title')] },
        { type: 'bulletListItem', content: [text('one')], children: [{ type: 'bulletListItem', content: [text('inner')] }] },
        { type: 'bulletListItem', content: [text('two')] },
        { type: 'numberedListItem', content: [text('first')] },
        { type: 'numberedListItem', content: [text('second')] },
        { type: 'checkListItem', props: { checked: true }, content: [text('done')] },
        { type: 'quote', content: [text('Said once')] },
        { type: 'codeBlock', props: { language: 'ts' }, content: [text('const a = `b`;')] },
        { type: 'paragraph', content: [text('bold', { bold: true }), text(' and '), text('code', { code: true }), text(' and '), text('gone', { strike: true })] },
        { type: 'paragraph', content: [] },
        { type: 'divider' },
        { type: 'paragraph', content: [text('# not a heading, 1. not a list')] },
      ],
      { origin: ORIGIN },
    );
    expect(markdown).toBe(
      [
        '# Title',
        '',
        '- one',
        '  - inner',
        '- two',
        '',
        '1. first',
        '2. second',
        '',
        '- [x] done',
        '',
        '> Said once',
        '',
        '```ts',
        'const a = `b`;',
        '```',
        '',
        '**bold** and `code` and ~~gone~~',
        '',
        '---',
        '',
        '\\# not a heading, 1. not a list',
        '',
      ].join('\n'),
    );
  });

  test('only links into this app lose their address; the desktop app counts at any loopback port', () => {
    expect(relativePageLink('http://127.0.0.1:51234/w/ws1/docs/doc9', 'http://127.0.0.1:47000')).toBe('/w/ws1/docs/doc9');
    expect(relativePageLink('https://os.krnl.studio/w/ws1/p/p1/docs/doc9#b1', 'https://os.krnl.studio')).toBe('/w/ws1/p/p1/docs/doc9#b1');
    expect(relativePageLink('https://example.com/w/ws1/docs/doc9', 'https://os.krnl.studio')).toBe('https://example.com/w/ws1/docs/doc9');
    expect(relativePageLink('https://os.krnl.studio/pricing', 'https://os.krnl.studio')).toBe('https://os.krnl.studio/pricing');
    expect(relativePageLink('mailto:a@example.com', 'https://os.krnl.studio')).toBe('mailto:a@example.com');
  });
});

describe('Import reads an export back', () => {
  test('the same blocks come back, the page link is still a page link, and the image becomes a file again', async () => {
    const { markdown } = await readableMarkdown(page, { origin: ORIGIN, image });
    const taken = takeInlineImages(markdown);
    expect(taken.images).toHaveLength(1);
    expect(taken.images[0].file.name).toBe('banner.png');
    expect(taken.images[0].file.type).toBe('image/png');
    expect(withoutPendingImages(taken.markdown)).not.toContain('![');
    const placed = placeImages(taken.markdown, new Map([[taken.images[0].marker, 'atlas://file/newfile1']]));
    const back = markdownToBlocks(placed);
    expect(back.map((b) => b.type)).toEqual(['heading', 'paragraph', 'image', 'table']);
    expect(back[0].content).toEqual([text('Next steps')]);
    expect(back[1].content).toEqual([
      text('See '),
      { type: 'link', href: '/w/ws1/p/proj1/docs/doc2', content: [text('Brand guidelines')] },
      text(' first.'),
    ]);
    expect([...internalDocTargets(placed)]).toEqual(['doc2']);
    expect(back[2].props).toEqual({ url: 'atlas://file/newfile1', caption: '' });
    const rows = (back[3].content as { rows: { cells: unknown[] }[] }).rows;
    expect(rows.map((r) => r.cells)).toEqual([
      [[text('Task')], [text('Owner')], []],
      [
        [text('Venue | shortlist')],
        [],
        [text('Ask '), { type: 'mention', props: { memberId: 'k57038kx7rvk6w9cjnyanyxa6qn8cp8a', name: 'Alex Tester' } }, text(' '), text('today', { bold: true })],
      ],
    ]);
  });

  test('lists, quotes and code come back as they left', async () => {
    const blocks: ExportBlock[] = [
      { type: 'bulletListItem', content: [text('one')], children: [{ type: 'bulletListItem', content: [text('inner')] }] },
      { type: 'numberedListItem', content: [text('first')] },
      { type: 'checkListItem', props: { checked: false }, content: [text('to do')] },
      { type: 'quote', content: [text('Said once')] },
      { type: 'codeBlock', props: { language: 'ts' }, content: [text('let x = 1;\nlet y = 2;')] },
    ];
    const back = markdownToBlocks((await readableMarkdown(blocks, { origin: ORIGIN })).markdown);
    expect(back.map((b) => b.type)).toEqual(['bulletListItem', 'numberedListItem', 'checkListItem', 'quote', 'codeBlock']);
    expect(back[0].children?.[0]).toMatchObject({ type: 'bulletListItem', content: [text('inner')] });
    expect(back[4]).toMatchObject({ props: { language: 'ts' }, content: 'let x = 1;\nlet y = 2;' });
  });

  test('a data image that does not decode is left as it was', () => {
    const broken = '![x](data:image/png;base64,!!!!)';
    expect(takeInlineImages(broken)).toEqual({ markdown: broken, images: [] });
  });
});
