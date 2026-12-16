// @vitest-environment happy-dom
// A half-written chat message is kept on this device (src/chat/drafts.ts), as a page keeps its unsaved typing: a
// reload brings it back to the box it was typed in, and to no other channel, thread, workspace, home or person.
// Sending clears it; a send that fails keeps it. Asking a question that mentions no one says so in the box.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('../src/backend/react', () => ({
  // Ids shaped like the server's: a mention token only takes ids of 10 or more letters and digits.
  useQuery: () => [
    { id: 'kd7asha00000000001', name: 'Asha', kind: 'human' },
    { id: 'kd7bilal0000000002', name: 'Bilal', kind: 'human' },
  ],
}));
vi.mock('../src/shell/workspace', () => ({ useWorkspace: () => ({ workspace: { _id: 'w1' } }) }));
vi.mock('../src/agents/useRunAvailability', () => ({ useRunAvailability: () => undefined, useNoRun: () => undefined }));
vi.mock('../src/attachments/useUploads', () => ({
  useAttachLimits: () => null,
  useUploads: () => ({ busy: false, failed: false, ready: [], clear: () => {} }),
  useFileDrop: () => ({ over: false }),
}));
vi.mock('../src/attachments/AttachUI', () => ({ AttachButton: () => null, UploadTray: () => null }));

const { Composer } = await import('../src/chat/Composer');
const { chatDraftKey, channelDrafts, clearChatDraft, readChatDraft, writeChatDraft } = await import('../src/chat/drafts');

const DAY = 24 * 60 * 60 * 1000;
let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
});

const area = () => host.querySelector('textarea')!;
const type = (value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(area(), value);
    area().setSelectionRange(value.length, value.length);
    area().dispatchEvent(new Event('input', { bubbles: true }));
  });
const enter = () => act(async () => void area().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
const open = (draft: string | undefined, onSend: () => Promise<unknown> = async () => {}) =>
  act(async () => root.render(createElement(Composer, { key: draft ?? 'none', placeholder: 'Message #design', onSend, draft })));
/** The page goes (a reload, a crash) and comes back. */
const reload = async (draft: string) => {
  await act(async () => root.unmount());
  root = createRoot(host);
  await open(draft);
};

describe('where a draft is kept', () => {
  test('one key per member, channel and thread, behind the home it was typed in', () => {
    const local = chatDraftKey('local', 'me1', 'c1');
    expect(local).toBe('atlas.unsaved.chat.me1.c1');
    expect(chatDraftKey('local', 'me1', 'c1', 't1')).toBe('atlas.unsaved.chat.me1.c1.t1');
    // Another person (a member is one person in one workspace), channel or home is another key.
    const keys = [local, chatDraftKey('local', 'me2', 'c1'), chatDraftKey('local', 'me1', 'c2'), chatDraftKey('studio', 'me1', 'c1')];
    expect(new Set(keys).size).toBe(4);
    expect(chatDraftKey('studio', 'me1', 'c1')).toBe('krnl.home.studio:atlas.unsaved.chat.me1.c1');
  });

  test('an empty box keeps nothing, and a draft older than 30 days or unreadable is dropped', () => {
    const key = chatDraftKey('local', 'me1', 'c1');
    const now = Date.UTC(2026, 11, 16);
    writeChatDraft(key, { text: 'Venue shortlist', question: true, mentions: [], unsent: [] }, now);
    expect(readChatDraft(key, now + DAY)).toMatchObject({ text: 'Venue shortlist', question: true, savedAt: now });
    expect(readChatDraft(key, now + 31 * DAY)).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();

    writeChatDraft(key, { text: 'Venue shortlist', question: false, mentions: [], unsent: [] }, now);
    writeChatDraft(key, { text: '   ', question: false, mentions: [], unsent: [] }, now);
    expect(localStorage.getItem(key)).toBeNull();

    localStorage.setItem(key, '{"text": 3}');
    expect(readChatDraft(key, now)).toBeNull();
    localStorage.setItem(key, 'not json');
    expect(readChatDraft(key, now)).toBeNull();
  });

  test("a channel's drafts are its own box and its threads, never a channel whose id starts the same", () => {
    const now = Date.now();
    const d = (text: string) => ({ text, question: false, mentions: [], unsent: [] });
    writeChatDraft(chatDraftKey('local', 'me1', 'c1'), d('main'), now);
    writeChatDraft(chatDraftKey('local', 'me1', 'c1', 't1'), d('thread'), now);
    writeChatDraft(chatDraftKey('local', 'me1', 'c10'), d('other channel'), now);
    writeChatDraft(chatDraftKey('local', 'me2', 'c1'), d('other person'), now);
    expect(channelDrafts('local', 'me1', 'c1', now).map((x) => x.draft.text).sort()).toEqual(['main', 'thread']);
    for (const { key } of channelDrafts('local', 'me1', 'c1', now)) clearChatDraft(key);
    expect(channelDrafts('local', 'me1', 'c1', now)).toEqual([]);
    expect(channelDrafts('local', 'me1', 'c10', now)).toHaveLength(1);
  });
});

describe('the chat box keeps its draft', () => {
  const design = 'atlas.unsaved.chat.me1.c-design';

  test('a reload brings back what was typed, in that box only', async () => {
    await open(design);
    await type('Half a thought about the venue');
    await reload(design);
    expect(area().value).toBe('Half a thought about the venue');

    // Another channel, or another person's box for this one, starts empty.
    await open('atlas.unsaved.chat.me1.c-general');
    expect(area().value).toBe('');
    await open('atlas.unsaved.chat.me2.c-design');
    expect(area().value).toBe('');
    // A box with no draft key (an edit, a comment) keeps nothing.
    await open(undefined);
    expect(area().value).toBe('');
    expect(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))).toEqual([design]);
  });

  test('sending clears it', async () => {
    const onSend = vi.fn(async () => {});
    await open(design, onSend);
    await type('Booked the hall');
    await enter();
    expect(onSend).toHaveBeenCalledWith('Booked the hall', { needsReply: false, files: [] });
    expect(localStorage.getItem(design)).toBeNull();
    await reload(design);
    expect(area().value).toBe('');
  });

  test('a send that fails keeps it, to come back after a reload', async () => {
    await open(design, async () => {
      throw new Error('offline');
    });
    await type('Booked the hall');
    await enter();
    expect(area().value).toBe('Booked the hall');
    await reload(design);
    expect(area().value).toBe('Booked the hall');
  });

  test('a failed send set aside while a new draft is typed comes back too', async () => {
    let fail: (e: Error) => void = () => {};
    await open(design, () => new Promise((_, reject) => (fail = reject)));
    await type('First message');
    await enter();
    await type('Second, still typing');
    await act(async () => fail(new Error('offline')));
    expect(host.textContent).toContain('Not sent: First message');
    await reload(design);
    expect(area().value).toBe('Second, still typing');
    expect(host.textContent).toContain('Not sent: First message');
  });
});

describe('asking a question that mentions no one', () => {
  test('the box says so before it is sent, and stops once someone is mentioned', async () => {
    await open(undefined);
    await type('Who owns the venue?');
    expect(host.querySelector('[data-unasked]')).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Ask"]')!.click());
    expect(host.querySelector('[data-unasked]')?.textContent).toContain('No one mentioned');

    await type('Who owns the venue? @');
    await act(async () => void area().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(area().value).toContain('@Asha');
    expect(host.querySelector('[data-unasked]')).toBeNull();
  });
});
