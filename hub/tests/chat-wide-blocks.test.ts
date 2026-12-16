// @vitest-environment happy-dom
// A code block or table in a message (src/chat/Wide.tsx). It is a named group, never a landmark: a feed with two code
// blocks held two "Code block" regions, which axe refuses (landmark-unique, QH-19). It says nothing about scrolling
// (spec 6.1), and it is a Tab stop only while it is wider than the message, so a keyboard can scroll it.
import { act, createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, test, vi } from 'vitest';
import { MarkdownRich } from '../src/chat/MarkdownRich';
import { IssueKeyLink } from '../src/chat/IssueKeyLink';
import { overflows } from '../src/chat/overflows';

const BODY = '```\nconst a = 1;\n```\n\n```\nconst b = 2;\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |';
const html = (body: string) => renderToStaticMarkup(h(MemoryRouter, null, h(MarkdownRich, { body })));

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
  delete (HTMLElement.prototype as { scrollWidth?: number }).scrollWidth;
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
});

test('code blocks and tables are named groups, not landmarks, with no scroll line', () => {
  const out = html(BODY);
  expect(out.match(/role="group" aria-label="Code block"/g)).toHaveLength(2);
  expect(out).toContain('role="group" aria-label="Table"');
  expect(out).not.toContain('role="region"');
  expect(out).not.toContain('horizontally');
  // Not measured yet: not a Tab stop.
  expect(out).not.toContain('tabindex');
});

test('a block is a Tab stop only while its content is wider than it, measured again when an edit lengthens a line', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let width = 400;
  // happy-dom lays nothing out: the block is as wide as `width` says, in a 400 px message.
  Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get: () => width });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 400 });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const render = (body: string) => act(async () => root.render(h(MemoryRouter, null, h(MarkdownRich, { body }))));
  await render(BODY);
  const blocks = () => [...host.querySelectorAll('[role="group"]')];
  expect(blocks()).toHaveLength(3);
  expect(blocks().every((b) => !b.hasAttribute('tabindex'))).toBe(true);

  // The same blocks, one line now longer: the box keeps its size, so only the new content can say so.
  width = 900;
  await render(BODY.replace('const a = 1;', 'const a = "a line long enough to run past the edge of the message";'));
  expect(blocks()).toHaveLength(3);
  expect(blocks().every((b) => b.getAttribute('tabindex') === '0')).toBe(true);
  expect(host.textContent).not.toContain('horizontally');
  await act(async () => root.unmount());
});

test('only content wider than its box counts as overflowing', () => {
  expect(overflows({ scrollWidth: 600, clientWidth: 400 })).toBe(true);
  expect(overflows({ scrollWidth: 400, clientWidth: 400 })).toBe(false);
  // Sub-pixel rounding gives a 1 px difference on a box that fits.
  expect(overflows({ scrollWidth: 401, clientWidth: 400 })).toBe(false);
});

test('a link in a message is underlined in text-3 in both themes, not only told apart by colour (QH-20)', () => {
  const out = html('See https://example.com/plan and [the brief](https://example.com/brief).');
  const links = out.match(/<a [^>]*>/g) ?? [];
  expect(links).toHaveLength(2);
  for (const a of links) {
    expect(a).toContain('underline');
    expect(a).toContain('decoration-subtle-foreground');
    expect(a).not.toContain('decoration-border-strong');
    expect(a).toContain('rel="noreferrer noopener"');
  }
  // An issue key in a message is a link too, marked the same way.
  const key = renderToStaticMarkup(h(MemoryRouter, null, h(IssueKeyLink, { workspaceId: 'w1', issue: { key: 'KS-12', current: 'KS-12', issueId: 'i1', projectId: 'p1', title: 'Venue', status: 'todo' } })));
  expect(key).toContain('decoration-subtle-foreground');
});
