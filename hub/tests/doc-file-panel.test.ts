// An empty image, video, sound or file block shows the app's own panel (F43): a button that chooses a file, not the
// browser's "Choose File  No file chosen", and while it is open the blocks after it move down so it covers none.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { PANEL_GAP, roomBelow } from '../src/docs/filePanelRoom';

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8');

test('the blocks after the open panel move down by its height and a gap', () => {
  expect(roomBelow('2dc8b576-7c84-486d-ade9-2ac00ca98cf6', 151.2)).toBe(
    `.document-editor .bn-block-outer[data-id="2dc8b576-7c84-486d-ade9-2ac00ca98cf6"] { margin-bottom: ${152 + PANEL_GAP}px; }`,
  );
  // Before the panel is measured nothing moves.
  expect(roomBelow('a', 0)).toBe('');
  // An id cannot break out of the rule.
  expect(roomBelow('a"] { color: red } [x="', 10)).toBe('');
});

test("the editor uses the app's panel in place of BlockNote's, always below its block", () => {
  const render = read('docs/BlockNoteRender.tsx');
  expect(render).toContain('filePanel={false}');
  expect(render).toContain('<FilePanelController filePanel={DocumentFilePanel} floatingUIOptions={FILE_PANEL_BELOW} />');
  expect(render).not.toMatch(/flip\(/);
});

test("the panel's file field is hidden behind a Button, and the panel reserves its room", () => {
  const panel = read('docs/FilePanel.tsx');
  expect(panel).toMatch(/<Input\s+ref=\{picker\}\s+type="file"[\s\S]*?className="hidden"[\s\S]*?tabIndex=\{-1\}/);
  expect(panel).toMatch(/<Button variant="secondary" disabled=\{busy\} onClick=\{\(\) => picker\.current\?\.click\(\)\}>/);
  expect(panel).toContain('<style>{roomBelow(blockId, height)}</style>');
});
