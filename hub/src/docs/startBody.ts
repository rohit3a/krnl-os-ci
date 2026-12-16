import type { DocumentEditor } from './databaseBlock';

/**
 * Enter in a page's title starts the body (F10). The caret goes into a new empty paragraph at the top of the page,
 * so what is typed next is never joined to a heading, a list or a table that was there first. An empty paragraph
 * already at the top is used as it is, so pressing Enter twice adds nothing.
 */
export function startBody(editor: DocumentEditor) {
  const first = editor.document[0];
  const empty =
    first?.type === 'paragraph' &&
    Array.isArray(first.content) &&
    first.content.length === 0 &&
    first.children.length === 0;
  if (first && !empty) editor.insertBlocks([{ type: 'paragraph' }], first, 'before');
  const top = editor.document[0];
  if (top) editor.setTextCursorPosition(top, 'start');
  editor.focus();
}
