// @vitest-environment happy-dom
// A New issue being written is kept on this device (audit F03): a reload, a crash or a stray close does not lose it.
// It is offered back when New issue opens again, cleared when the issue is made or the draft is discarded, and kept
// per home, workspace and person, so it never shows in another workspace or to someone else on the same browser. Two
// tabs each keep their own, a draft still open in another tab is not offered, and one draft is never restored into two
// dialogs, with Web Locks or without them.
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { getFunctionName, type FunctionReference } from 'convex/server';
import { WorkspaceContext, type WorkspaceData } from '../src/shell/workspace';
import type { Perms } from '../src/shell/access';
import type { Id } from '../convex/_generated/dataModel';
import {
  DRAFT_MAX_AGE,
  DRAFTS_KEPT,
  MOVED,
  MOVED_AWAY,
  OPEN_ELSEWHERE,
  TOO_LONG_TO_KEEP,
  draftPrefix,
  forgetIssueDrafts,
  heldDrafts,
  holdDraft,
  listDrafts,
  lockName,
  saveDraft,
  takeDraft,
  type IssueDraft,
  type Locks,
} from '../src/issues/newIssueDraft';

const backend = vi.hoisted(() => ({
  home: 'local',
  create: vi.fn<(args: Record<string, unknown>) => Promise<{ id: string; key: string }>>(async () => ({
    id: 'i1',
    key: 'LAU-1',
  })),
  /** Who can be assigned; undefined while they load. */
  people: [{ id: 'm2', name: 'Ada Lovelace', kind: 'human' }] as
    { id: string; name: string; kind: string }[] | undefined,
  /** Issues by id, as `issues:get` answers: null for one deleted or out of sight. */
  issues: {} as Record<string, { issue: { projectId: string } } | null>,
}));
vi.mock('../src/backend/react', () => ({
  useQuery: (ref: FunctionReference<'query'>, args: unknown) => {
    if (args === 'skip') return undefined;
    const name = getFunctionName(ref);
    if (name === 'members:mentionable') return backend.people;
    if (name === 'issues:get') return backend.issues[(args as { issueId: string }).issueId];
    return undefined;
  },
  useMutation: () => backend.create,
  useAction: () => vi.fn(),
  useConvex: () => ({ refresh: vi.fn(), homeId: backend.home }),
}));
vi.mock('../src/lib/reportError', () => ({ reportClientError: vi.fn() }));

const { NewIssueDialog } = await import('../src/issues/NewIssue');

/** Web Locks as a browser keeps them: a lock is held until its holder lets go, `ifAvailable` gets null while another
 *  holds it, and `query` lists what is held. One of these is shared by every tab of a browser. */
function fakeLocks() {
  const held = new Set<string>();
  const locks: Locks = {
    request: async (name, options, hold) => {
      if (options.ifAvailable && held.has(name)) return hold(null);
      held.add(name);
      try {
        return await hold({ name });
      } finally {
        held.delete(name);
      }
    },
    query: async () => ({ held: [...held].map((name) => ({ name })) }),
  };
  return { locks, held };
}

const FULL: Perms = { chat: 'edit', issues: 'edit', docs: 'edit', boards: 'edit', agents: 'edit' };
const workspaceOf = (workspaceId: string, memberId: string) =>
  ({
    workspace: { _id: workspaceId, name: 'Verify', color: '#888888' },
    me: { _id: memberId, kind: 'human', role: 'owner' },
    perms: FULL,
    projects: [
      { project: { _id: 'p1', name: 'Launch', color: '#4f46e5' }, perms: FULL },
      { project: { _id: 'p2', name: 'Ops', color: '#4f46e5' }, perms: FULL },
    ],
    channels: [],
    folders: [{ _id: 'f1', projectId: 'p1', name: 'Venues', order: 0 }],
  }) as unknown as WorkspaceData;

const draft = (more: Partial<IssueDraft> = {}): IssueDraft => ({
  savedAt: Date.now(),
  projectId: 'p1',
  title: 'Book the venue',
  description: '',
  status: 'todo',
  priority: 0,
  assigneeId: null,
  due: '',
  folderId: null,
  labels: [],
  label: '',
  parent: null,
  ...more,
});

let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
let tab: ReturnType<typeof fakeLocks>;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  backend.home = 'local';
  backend.create.mockReset();
  backend.create.mockResolvedValue({ id: 'i1', key: 'LAU-1' });
  backend.issues = {};
  backend.people = [{ id: 'm2', name: 'Ada Lovelace', kind: 'human' }];
  tab = fakeLocks();
  Object.defineProperty(navigator, 'locks', { value: tab.locks, configurable: true });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await act(() => root.unmount());
  host.remove();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

type Defaults = Parameters<typeof NewIssueDialog>[0]['defaults'];

/** The dialog as it is drawn, as `memberId` in `workspaceId`, opened in `projectId`. */
const dialog = ({
  open = true,
  workspaceId = 'w1',
  memberId = 'm1',
  projectId = 'p1',
  defaults,
}: { open?: boolean; workspaceId?: string; memberId?: string; projectId?: string; defaults?: Defaults } = {}) =>
  createElement(
    MemoryRouter,
    null,
    createElement(
      WorkspaceContext,
      { value: workspaceOf(workspaceId, memberId) },
      createElement(NewIssueDialog, { projectId: projectId as Id<'projects'>, open, onOpenChange: () => {}, defaults }),
    ),
  );

/** Shows the dialog and waits for the offer's check against the locks. */
async function show(options: Parameters<typeof dialog>[0] = {}) {
  await act(async () => root.render(dialog(options)));
  await act(async () => {});
}

/** A second dialog in its own root, as another tab of the same browser would open it. */
function otherTab() {
  const el = document.body.appendChild(document.createElement('div'));
  const r = createRoot(el);
  return {
    el,
    show: async (options: Parameters<typeof dialog>[0] = {}) => {
      await act(async () => r.render(dialog(options)));
      await act(async () => {});
    },
    close: async () => {
      await act(() => r.unmount());
      el.remove();
    },
  };
}

/** What a browser tells the other tabs when an entry changes. Here every dialog shares one window, so it is sent. */
async function storageEvent(key: string, newValue: string | null) {
  await act(async () => {
    window.dispatchEvent(new StorageEvent('storage', { key, newValue, storageArea: localStorage }));
  });
}

/** A reload: the page and its dialog go, and with them this tab's locks. */
async function reload() {
  await act(() => root.unmount());
  root = createRoot(host);
}

const titleField = () => document.querySelector<HTMLInputElement>('#issue-title')!;
const descField = () => document.querySelector<HTMLTextAreaElement>('#issue-desc')!;
const offer = () => document.querySelector('[data-slot=issue-draft-offer]');
const offers = () => [...document.querySelectorAll('[data-slot=issue-draft-offer]')];
const button = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === name);
const kept = () =>
  Object.keys(localStorage).filter((k) => k.includes('issueDraft') && localStorage.getItem(k) !== MOVED);
const createButton = () =>
  [...document.querySelectorAll<HTMLButtonElement>('button[type=submit]')].find((b) =>
    b.textContent?.startsWith('Create issue'),
  );
const buttonsIn = (el: Element, name: string) =>
  [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === name);

async function type(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** This browser's storage, full: it reads and removes, and refuses every write. */
function fullStorage() {
  const real = localStorage;
  return {
    getItem: (k: string) => real.getItem(k),
    setItem: () => {
      throw new DOMException('Full', 'QuotaExceededError');
    },
    removeItem: (k: string) => real.removeItem(k),
    key: (i: number) => real.key(i),
    get length() {
      return real.length;
    },
  } as unknown as Storage;
}

/** Presses a button, and waits for what it set going (Restore takes a lock first). */
async function press(name: string, within?: Element) {
  const b = within ? buttonsIn(within, name) : button(name);
  expect(b, `no ${name} button`).toBeTruthy();
  await act(async () => b!.click());
  await act(async () => {});
}

async function createIt() {
  await act(async () => {
    titleField().dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true }),
    );
  });
}

describe('in the dialog', () => {
  test('what was typed survives a reload and is offered back, then restored and made', async () => {
    await show();
    expect(offer()).toBeNull();
    await type(titleField(), 'Draft the launch announcement');
    await type(descField(), 'A short post for the blog.');
    expect(kept()).toHaveLength(1);

    await reload();
    await show();
    // A fresh dialog, with the draft offered rather than poured in.
    expect(titleField().value).toBe('');
    expect(offer()?.textContent).toContain('Draft the launch announcement');

    await press('Restore');
    expect(titleField().value).toBe('Draft the launch announcement');
    expect(descField().value).toBe('A short post for the blog.');
    expect(offer()).toBeNull();
    // Still one draft: it became this dialog's own.
    expect(kept()).toHaveLength(1);

    await createIt();
    expect(backend.create).toHaveBeenCalledTimes(1);
    expect(backend.create.mock.calls[0][0]).toMatchObject({
      projectId: 'p1',
      title: 'Draft the launch announcement',
      description: 'A short post for the blog.',
    });
    // Made, so nothing is left to offer.
    expect(kept()).toHaveLength(0);
    await reload();
    await show();
    expect(offer()).toBeNull();
  });

  test('closing the dialog keeps the draft; Discard forgets it', async () => {
    await show();
    await type(titleField(), 'Fix the sign-in loop');
    await show({ open: false });
    expect(kept()).toHaveLength(1);

    await show();
    expect(offer()?.textContent).toContain('Fix the sign-in loop');
    await act(async () => button('Discard')!.click());
    expect(kept()).toHaveLength(0);
    // Undo takes Discard's place in the band, inside the dialog, with the focus: a keyboard reaches it there, where a
    // toast outside the dialog's focus trap could not be reached.
    expect(offer()?.textContent).toContain('Draft discarded');
    expect(document.activeElement).toBe(button('Undo'));
    await act(async () => button('Undo')!.click());
    expect(kept()).toHaveLength(1);
    expect(offer()?.textContent).toContain('Fix the sign-in loop');
    // Typing puts the band away.
    await type(titleField(), 'Something else');
    expect(offer()).toBeNull();
  });

  test('every pick is kept with the words, and comes back with them', async () => {
    localStorage.setItem(
      `${draftPrefix('local', 'w1', 'm1')}old`,
      JSON.stringify(
        draft({ priority: 2, status: 'in_progress', labels: ['launch'], label: 'press', due: '2026-12-24' }),
      ),
    );
    await show();
    await press('Restore');
    await createIt();
    expect(backend.create.mock.calls[0][0]).toMatchObject({
      projectId: 'p1',
      title: 'Book the venue',
      status: 'in_progress',
      priority: 2,
      dueDate: '2026-12-24',
      labels: ['launch', 'press'],
    });
  });

  test('a draft from another project goes back to that project', async () => {
    localStorage.setItem(`${draftPrefix('local', 'w1', 'm1')}old`, JSON.stringify(draft({ projectId: 'p2' })));
    await show({ projectId: 'p1' });
    expect(offer()?.textContent).toContain('in Ops');
    await press('Restore');
    expect(document.querySelector('[data-slot=dialog-title]')?.textContent).toBe('New issue in Ops');
    await createIt();
    expect(backend.create.mock.calls[0][0]).toMatchObject({ projectId: 'p2', title: 'Book the venue' });
  });

  test('a draft is never offered in another workspace, to another person or in another home', async () => {
    await show({ workspaceId: 'w1', memberId: 'm1' });
    await type(titleField(), 'Only for m1 in w1');
    await reload();

    await show({ workspaceId: 'w2', memberId: 'm1' });
    expect(offer()).toBeNull();
    await reload();
    // Someone else signed in on the same browser.
    await show({ workspaceId: 'w1', memberId: 'm9' });
    expect(offer()).toBeNull();
    await reload();
    backend.home = 'h2';
    await show({ workspaceId: 'w1', memberId: 'm1' });
    expect(offer()).toBeNull();
    await reload();

    backend.home = 'local';
    await show({ workspaceId: 'w1', memberId: 'm1' });
    expect(offer()?.textContent).toContain('Only for m1 in w1');
  });

  test('two tabs: each keeps its own, and one still open in the other tab is not offered', async () => {
    // The other tab is writing an issue now: its draft is kept and its lock held.
    const prefix = draftPrefix('local', 'w1', 'm1');
    saveDraft(prefix, 'other-tab', draft({ title: 'Written next door', savedAt: Date.now() - 1_000 }));
    tab.held.add(lockName(`${prefix}other-tab`));

    await show();
    expect(offer()).toBeNull();
    await type(titleField(), 'Written here');
    // Both are kept, neither over the other.
    expect(kept()).toHaveLength(2);
    expect(localStorage.getItem(`${prefix}other-tab`)).toContain('Written next door');
    // This dialog holds its own entry while it is open, and lets go when it closes.
    const mine = kept().find((k) => !k.endsWith('other-tab'))!;
    expect(tab.held.has(lockName(mine))).toBe(true);
    await show({ open: false });
    await vi.waitFor(() => expect(tab.held.has(lockName(mine))).toBe(false));

    // The other tab closes, or crashes: its lock goes. Here the newest is offered first, and once that is discarded,
    // the other tab's.
    tab.held.delete(lockName(`${prefix}other-tab`));
    await show();
    expect(offer()?.textContent).toContain('Written here');
    await act(async () => button('Discard')!.click());
    expect(offer()?.textContent).toContain('Draft discarded');
    await show({ open: false });
    await show();
    expect(offer()?.textContent).toContain('Written next door');
  });

  test('a dialog open in one tab keeps its draft from the dialog opened in another', async () => {
    await show();
    await type(titleField(), 'Tab one is writing this');

    // A second dialog, as another tab would open it, while the first is still open.
    const other = document.body.appendChild(document.createElement('div'));
    const otherRoot = createRoot(other);
    const second = (open: boolean) =>
      act(async () =>
        otherRoot.render(
          createElement(
            MemoryRouter,
            null,
            createElement(
              WorkspaceContext,
              { value: workspaceOf('w1', 'm1') },
              createElement(NewIssueDialog, { projectId: 'p1' as Id<'projects'>, open, onOpenChange: () => {} }),
            ),
          ),
        ),
      );
    await second(true);
    await act(async () => {});
    expect(document.querySelectorAll('[data-slot=issue-draft-offer]')).toHaveLength(0);

    // The first tab goes away without making it: the second offers it the next time it opens.
    await reload();
    await second(false);
    await second(true);
    await act(async () => {});
    expect(offer()?.textContent).toContain('Tab one is writing this');
    await act(() => otherRoot.unmount());
    other.remove();
  });

  test('the person, folder and parent kept in a draft come back while they are still there', async () => {
    backend.issues = { i7: { issue: { projectId: 'p1' } } };
    localStorage.setItem(
      `${draftPrefix('local', 'w1', 'm1')}old`,
      JSON.stringify(draft({ assigneeId: 'm2', folderId: 'f1', parent: { _id: 'i7', key: 'LAU-7' } })),
    );
    await show();
    await press('Restore');
    expect(document.querySelector('[data-slot=dialog-title]')?.textContent).toBe('New sub-issue of LAU-7');
    await createIt();
    expect(backend.create.mock.calls[0][0]).toMatchObject({ assigneeId: 'm2', folderId: 'f1', parentId: 'i7' });
  });

  test('what a draft can no longer reach is dropped on restore, so the issue is not refused', async () => {
    const prefix = draftPrefix('local', 'w1', 'm1');
    // A project this person can no longer file in, a folder and a parent there, someone who has left, a lost status.
    localStorage.setItem(
      `${prefix}old`,
      JSON.stringify(
        draft({
          projectId: 'p3',
          folderId: 'f9',
          parent: { _id: 'i8', key: 'OLD-8' },
          assigneeId: 'm-left',
          status: 'someday',
        }),
      ),
    );
    await show();
    await press('Restore');
    await createIt();
    const sent = backend.create.mock.calls[0][0];
    expect(sent).toMatchObject({ projectId: 'p1', status: 'todo', title: 'Book the venue' });
    expect(sent.folderId).toBeUndefined();
    expect(sent.parentId).toBeUndefined();
    expect(sent.assigneeId).toBeUndefined();
  });

  test('a parent deleted since the draft was kept is dropped, in the heading and the create call', async () => {
    backend.issues = { i7: null };
    localStorage.setItem(
      `${draftPrefix('local', 'w1', 'm1')}old`,
      JSON.stringify(draft({ parent: { _id: 'i7', key: 'LAU-7' } })),
    );
    await show();
    await press('Restore');
    expect(document.querySelector('[data-slot=dialog-title]')?.textContent).toBe('New issue');
    await createIt();
    expect(backend.create.mock.calls[0][0].parentId).toBeUndefined();
  });

  test('a create that fails keeps the draft', async () => {
    backend.create.mockRejectedValueOnce(new Error('Offline'));
    await show();
    await type(titleField(), 'Order the banners');
    await createIt();
    expect(backend.create).toHaveBeenCalledTimes(1);
    expect(kept()).toHaveLength(1);
    await reload();
    await show();
    expect(offer()?.textContent).toContain('Order the banners');
  });

  test('with Create more on, each issue made clears its draft and the next one keeps its own', async () => {
    // An older draft is offered, and this issue is typed afresh instead.
    saveDraft(draftPrefix('local', 'w1', 'm1'), 'older', draft({ title: 'Left from before' }));
    await show();
    expect(offer()?.textContent).toContain('Left from before');
    // The switch sits in its label. A click on its hidden checkbox is one toggle here; on the switch itself, the
    // label would pass the click on to the checkbox and toggle it back.
    const more = document.querySelector<HTMLElement>('[data-slot=switch]')!;
    const toggle = more.closest('label')?.querySelector<HTMLInputElement>('input[type=checkbox]') ?? more;
    await act(async () => toggle.click());
    expect(more.getAttribute('aria-checked')).toBe('true');
    await type(titleField(), 'First of many');
    expect(kept()).toHaveLength(2);
    await createIt();
    expect(backend.create).toHaveBeenCalledTimes(1);
    // Only the older draft is left, and the dialog, ready for the next issue, does not offer it again.
    expect(kept()).toHaveLength(1);
    expect(titleField().value).toBe('');
    expect(offer()).toBeNull();

    await type(titleField(), 'Second of many');
    expect(kept()).toHaveLength(2);
    expect(kept().some((k) => localStorage.getItem(k)?.includes('Second of many'))).toBe(true);
  });

  test('the offer is drawn with the dialog, before the locks answer, so nothing moves when it comes', async () => {
    saveDraft(draftPrefix('local', 'w1', 'm1'), 'old', draft({ title: 'Kept from before' }));
    // Locks that never answer: the offer is there all the same, from the first frame.
    Object.defineProperty(navigator, 'locks', {
      value: { ...tab.locks, query: () => new Promise(() => {}) },
      configurable: true,
    });
    await act(async () => root.render(dialog()));
    expect(offer()?.textContent).toContain('Kept from before');
  });

  test('Restore is refused while another tab holds the draft, and the draft stays where it is', async () => {
    const prefix = draftPrefix('local', 'w1', 'm1');
    saveDraft(prefix, 'x', draft({ title: 'Open next door' }));
    await show();
    expect(offer()?.textContent).toContain('Open next door');
    // Another tab takes it up after this dialog offered it.
    tab.held.add(lockName(`${prefix}x`));
    await press('Restore');
    expect(offer()?.textContent).toBe(OPEN_ELSEWHERE);
    expect(titleField().value).toBe('');
    expect(localStorage.getItem(`${prefix}x`)).toContain('Open next door');
    expect(kept()).toHaveLength(1);
  });

  test('two dialogs offered the same draft: the first to restore it has it, the second is told', async () => {
    const prefix = draftPrefix('local', 'w1', 'm1');
    saveDraft(prefix, 'x', draft({ title: 'Wanted twice' }));
    await show();
    const b = otherTab();
    await b.show();
    // Both were opened before either restored, so both offer it.
    expect(offers()).toHaveLength(2);
    await press('Restore', offers()[0]);
    expect(document.querySelectorAll<HTMLInputElement>('#issue-title')[0].value).toBe('Wanted twice');
    // The second has not heard yet: its Restore finds the draft moved.
    await press('Restore', offers()[0]);
    expect(offer()?.textContent).toBe(OPEN_ELSEWHERE);
    expect(document.querySelectorAll<HTMLInputElement>('#issue-title')[1].value).toBe('');
    // One copy, in the first dialog's own entry.
    expect(kept()).toHaveLength(1);
    expect(localStorage.getItem(kept()[0])).toContain('Wanted twice');
    await b.close();
  });

  test('an offer another tab restores meanwhile is taken away when this tab hears of it', async () => {
    const prefix = draftPrefix('local', 'w1', 'm1');
    saveDraft(prefix, 'x', draft({ title: 'Gone next door' }));
    await show();
    expect(offer()?.textContent).toContain('Gone next door');
    localStorage.setItem(`${prefix}x`, MOVED);
    await storageEvent(`${prefix}x`, MOVED);
    await act(async () => {});
    expect(offer()).toBeNull();
  });

  test('without Web Locks a draft still open here may be offered next door, but restoring it there takes it from here', async () => {
    Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });
    await show();
    await type(titleField(), 'Written in tab A');
    const mine = kept()[0];
    // Tab B cannot tell it is open here, so offers it, and restores it.
    const b = otherTab();
    await b.show();
    await press('Restore', offers()[0]);
    const fields = () => document.querySelectorAll<HTMLInputElement>('#issue-title');
    expect(fields()[1].value).toBe('Written in tab A');
    expect(localStorage.getItem(mine)).toBe(MOVED);
    // The browser tells tab A. It lets the draft go and says why, so the one issue is not kept, or made, twice.
    await storageEvent(mine, MOVED);
    expect(fields()[0].value).toBe('');
    expect(offer()?.textContent).toBe(MOVED_AWAY);
    expect(localStorage.getItem(mine)).toBeNull();
    // What tab A types next is a new draft: the old entry is not written back.
    await type(fields()[0], 'Something new in A');
    expect(localStorage.getItem(mine)).toBeNull();
    const withA = kept().filter((k) => localStorage.getItem(k)?.includes('Written in tab A'));
    expect(withA).toHaveLength(1);
    expect(kept()).toHaveLength(2);
    await b.close();
  });

  test('without Web Locks a draft discarded next door while open here is kept by its next change', async () => {
    Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });
    await show();
    await type(titleField(), 'Still writing');
    const mine = kept()[0];
    localStorage.removeItem(mine);
    await storageEvent(mine, null);
    // Nothing is taken from this dialog: a discard elsewhere makes no second copy.
    expect(titleField().value).toBe('Still writing');
    await type(titleField(), 'Still writing it');
    expect(localStorage.getItem(mine)).toContain('Still writing it');
  });

  test('a sub-issue dialog offers only drafts under the same issue, and keeps its parent', async () => {
    const prefix = draftPrefix('local', 'w1', 'm1');
    backend.issues = { i7: { issue: { projectId: 'p1' } }, i8: { issue: { projectId: 'p1' } } };
    saveDraft(prefix, 'plain', draft({ title: 'A plain issue', savedAt: Date.now() }));
    saveDraft(
      prefix,
      'other',
      draft({ title: 'Under LAU-8', parent: { _id: 'i8', key: 'LAU-8' }, savedAt: Date.now() - 1 }),
    );
    saveDraft(
      prefix,
      'same',
      draft({ title: 'Under LAU-7', parent: { _id: 'i7', key: 'LAU-7' }, savedAt: Date.now() - 2 }),
    );
    await show({ defaults: { parent: { _id: 'i7' as Id<'issues'>, key: 'LAU-7' } } });
    expect(offer()?.textContent).toContain('Under LAU-7');
    await press('Restore');
    expect(document.querySelector('[data-slot=dialog-title]')?.textContent).toBe('New sub-issue of LAU-7');
    await createIt();
    expect(backend.create.mock.calls[0][0]).toMatchObject({ title: 'Under LAU-7', parentId: 'i7' });
  });

  test('a dialog opened with a title or a description already in it offers no draft over it', async () => {
    saveDraft(draftPrefix('local', 'w1', 'm1'), 'old', draft({ title: 'Kept from before' }));
    await show({ defaults: { title: 'From a message' } });
    expect(offer()).toBeNull();
    expect(titleField().value).toBe('From a message');
    await show({ open: false });
    await show({ defaults: { description: 'Quoted text' } });
    expect(offer()).toBeNull();
    expect(descField().value).toBe('Quoted text');
  });

  test('an assignee kept in a draft is judged once the people have loaded, not dropped while they load', async () => {
    backend.people = undefined;
    localStorage.setItem(`${draftPrefix('local', 'w1', 'm1')}old`, JSON.stringify(draft({ assigneeId: 'm2' })));
    await show();
    await press('Restore');
    backend.people = [{ id: 'm2', name: 'Ada Lovelace', kind: 'human' }];
    await show();
    expect(document.querySelector('[aria-label="Assigned to Ada Lovelace. Change assignee"]')).not.toBeNull();
    await createIt();
    expect(backend.create.mock.calls[0][0]).toMatchObject({ assigneeId: 'm2' });
  });

  test('an assignee who has left is dropped once the people have loaded', async () => {
    backend.people = undefined;
    localStorage.setItem(`${draftPrefix('local', 'w1', 'm1')}old`, JSON.stringify(draft({ assigneeId: 'm-left' })));
    await show();
    await press('Restore');
    backend.people = [{ id: 'm2', name: 'Ada Lovelace', kind: 'human' }];
    await show();
    await createIt();
    expect(backend.create.mock.calls[0][0].assigneeId).toBeUndefined();
  });

  test('a save storage refuses is said in the dialog, and the older copy goes', async () => {
    await show();
    await type(titleField(), 'Short');
    expect(kept()).toHaveLength(1);
    expect(document.body.textContent).not.toContain(TOO_LONG_TO_KEEP);
    const real = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', { value: fullStorage(), configurable: true });
    try {
      await type(descField(), 'A description too long for what is left of the storage');
    } finally {
      if (real) Object.defineProperty(window, 'localStorage', real);
      else delete (window as { localStorage?: Storage }).localStorage;
    }
    expect(document.body.textContent).toContain(TOO_LONG_TO_KEEP);
    expect(kept()).toHaveLength(0);
  });

  test('a title or description longer than an issue keeps is not sent, and the dialog says by how much', async () => {
    await show();
    await type(titleField(), 'Fits');
    await type(descField(), 'x'.repeat(50_001));
    expect(document.body.textContent).toContain('The description is 1 character too long. An issue keeps 50,000.');
    expect(createButton()?.disabled).toBe(true);
    await createIt();
    expect(backend.create).not.toHaveBeenCalled();
    await type(descField(), 'x'.repeat(50_000));
    await type(titleField(), 't'.repeat(302));
    expect(document.body.textContent).toContain('The title is 2 characters too long. An issue keeps 300.');
    await type(titleField(), 't'.repeat(300));
    expect(createButton()?.disabled).toBe(false);
    await createIt();
    expect(backend.create).toHaveBeenCalledTimes(1);
    expect((backend.create.mock.calls[0][0].description as string).length).toBe(50_000);
  });

  test('the footer stays at the foot of a dialog too short for the form', async () => {
    await show();
    const footer = document.querySelector('[data-slot=new-issue-footer]')!;
    expect(footer.className).toMatch(/\bsticky\b/);
    expect(footer.className).toMatch(/\bbottom-0\b/);
    expect(footer.contains(createButton()!)).toBe(true);
    expect(footer.hasAttribute('data-toast-clear')).toBe(true);
  });
});

describe('the store', () => {
  const prefix = draftPrefix('local', 'w1', 'm1');

  test('keys name the home, the workspace and the person; Local keeps the plain key', () => {
    expect(prefix).toBe('atlas.issueDraft.w1.m1.');
    expect(draftPrefix('h2', 'w1', 'm1')).toBe('krnl.home.h2:atlas.issueDraft.w1.m1.');
    expect(draftPrefix('local', 'w1', 'm2')).not.toBe(prefix);
  });

  test('newest first; blank, stale and unreadable entries are dropped; skipped ones are left alone', () => {
    const now = 10 * DRAFT_MAX_AGE;
    saveDraft(prefix, 'a', draft({ title: 'Older', savedAt: now - 2_000 }));
    saveDraft(prefix, 'b', draft({ title: 'Newer', savedAt: now - 1_000 }));
    saveDraft(prefix, 'mine', draft({ title: 'Mine', savedAt: now }));
    localStorage.setItem(`${prefix}stale`, JSON.stringify(draft({ savedAt: now - DRAFT_MAX_AGE - 1 })));
    localStorage.setItem(`${prefix}junk`, '{not json');
    localStorage.setItem(`${prefix}blank`, JSON.stringify(draft({ title: '  ', savedAt: now })));
    localStorage.setItem('atlas.issueDraft.w2.m1.x', JSON.stringify(draft({ savedAt: now })));

    expect(listDrafts(prefix, { skip: new Set(['mine']), now }).map((d) => d.draft.title)).toEqual(['Newer', 'Older']);
    expect(localStorage.getItem(`${prefix}stale`)).toBeNull();
    expect(localStorage.getItem(`${prefix}junk`)).toBeNull();
    expect(localStorage.getItem(`${prefix}blank`)).toBeNull();
    expect(localStorage.getItem(`${prefix}mine`)).not.toBeNull();
    expect(localStorage.getItem('atlas.issueDraft.w2.m1.x')).not.toBeNull();
  });

  test('saving a draft with nothing in it forgets the entry', () => {
    saveDraft(prefix, 'a', draft());
    expect(localStorage.getItem(`${prefix}a`)).not.toBeNull();
    saveDraft(prefix, 'a', draft({ title: '', labels: ['carried over'] }));
    expect(localStorage.getItem(`${prefix}a`)).toBeNull();
  });

  test('a held entry is known to be open until its holder lets go', async () => {
    const { locks } = fakeLocks();
    const release = holdDraft(prefix, 'a', locks);
    await Promise.resolve();
    expect([...(await heldDrafts(prefix, locks))]).toEqual(['a']);
    // Another workspace's lock is not this one's.
    holdDraft(draftPrefix('local', 'w2', 'm1'), 'b', locks);
    expect([...(await heldDrafts(prefix, locks))]).toEqual(['a']);
    release();
    await vi.waitFor(async () => expect([...(await heldDrafts(prefix, locks))]).toEqual([]));
  });

  test('a save that storage refuses says so', () => {
    const full = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('Full', 'QuotaExceededError');
      },
      removeItem: () => {},
      key: () => null,
      length: 0,
    };
    expect(saveDraft(prefix, 'a', draft(), full)).toBe(false);
    expect(saveDraft(prefix, 'a', draft())).toBe(true);
  });

  test('a refused save removes the older copy, so it is never offered as if it were the whole draft', () => {
    saveDraft(prefix, 'a', draft({ title: 'Short' }));
    expect(saveDraft(prefix, 'a', draft({ title: 'Short, then much longer' }), fullStorage())).toBe(false);
    expect(localStorage.getItem(`${prefix}a`)).toBeNull();
  });

  test('a description is kept up to what an issue holds, 50,000 characters', () => {
    saveDraft(prefix, 'a', draft({ description: 'x'.repeat(60_000) }));
    expect(listDrafts(prefix)[0].draft.description).toHaveLength(50_000);
  });

  test(`only the newest ${DRAFTS_KEPT} drafts are kept, never one an open dialog holds`, () => {
    const now = 10 * DRAFT_MAX_AGE;
    for (let i = 0; i < DRAFTS_KEPT + 3; i++)
      saveDraft(prefix, `d${i}`, draft({ title: `Draft ${i}`, savedAt: now - i }));
    const left = listDrafts(prefix, { skip: new Set(['d12']), now });
    // The newest ten are offered; the held one is kept besides them.
    expect(left).toHaveLength(DRAFTS_KEPT);
    expect(left.map((d) => d.id)).not.toContain('d10');
    expect(localStorage.getItem(`${prefix}d10`)).toBeNull();
    expect(localStorage.getItem(`${prefix}d11`)).toBeNull();
    // Held by an open dialog: kept, though it is the oldest.
    expect(localStorage.getItem(`${prefix}d12`)).not.toBeNull();
    // Read without pruning, nothing goes.
    saveDraft(prefix, 'd13', draft({ savedAt: now - 20 }));
    listDrafts(prefix, { now, prune: false });
    expect(localStorage.getItem(`${prefix}d13`)).not.toBeNull();
  });

  test('restoring moves a draft once: not while another dialog holds it, and not after another moved it', async () => {
    const { locks, held } = fakeLocks();
    saveDraft(prefix, 'x', draft({ title: 'Only once' }));
    held.add(lockName(`${prefix}x`));
    expect(await takeDraft(prefix, 'x', 'mine', (d) => d, locks)).toBe('elsewhere');
    expect(localStorage.getItem(`${prefix}x`)).toContain('Only once');
    held.clear();
    const first = await takeDraft(prefix, 'x', 'mine', (d) => d, locks);
    expect(first).toMatchObject({ kept: true, draft: { title: 'Only once' } });
    expect(localStorage.getItem(`${prefix}x`)).toBe(MOVED);
    expect(await takeDraft(prefix, 'x', 'theirs', (d) => d, locks)).toBe('elsewhere');
    // Without Web Locks the move is the same, and so is the second refusal.
    saveDraft(prefix, 'y', draft({ title: 'No locks' }));
    expect(await takeDraft(prefix, 'y', 'a', (d) => d, null)).toMatchObject({ kept: true });
    expect(await takeDraft(prefix, 'y', 'b', (d) => d, null)).toBe('elsewhere');
    expect(localStorage.getItem(`${prefix}b`)).toBeNull();
  });

  test('signing out forgets every issue draft, in every home, and nothing else', () => {
    saveDraft(prefix, 'a', draft());
    saveDraft(draftPrefix('h2', 'w1', 'm1'), 'b', draft());
    localStorage.setItem('atlas.issues.view', 'board');
    localStorage.setItem('krnl.home.h2:atlas.docDraft.d1', 'kept');
    forgetIssueDrafts();
    expect(Object.keys(localStorage).sort()).toEqual(['atlas.issues.view', 'krnl.home.h2:atlas.docDraft.d1']);
  });

  test('without Web Locks nothing is held and every draft is offered', async () => {
    expect(await heldDrafts(prefix, null)).toEqual(new Set());
    expect(() => holdDraft(prefix, 'a', null)()).not.toThrow();
  });
});
