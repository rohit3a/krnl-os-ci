import { useLayoutEffect, useState, type ReactNode } from 'react';
import { overflows } from './overflows';

/**
 * A code block or table in a message. It scrolls sideways when its content is wider than the message, and only then
 * is it a Tab stop, so a keyboard can scroll it; a short snippet or a narrow table is not. It is a named group, not a
 * region: a feed with two code blocks would otherwise hold two landmarks of one name (QH-19). No line says it scrolls
 * (spec 6.1): the cut edge and the scroll bar do. A table that fits is only a table: around it a group would be read
 * out as "table, group, table". It is measured after layout, when its content changes (an edit can make a line
 * longer without the box changing size), when the box is resized and once the fonts have loaded.
 */
export function Wide({ kind, children }: { kind: 'code' | 'table'; children: ReactNode }) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    if (!el) return;
    let live = true;
    const check = () => live && setWide(overflows(el));
    check();
    // The mono font can arrive after the first measure and widen a line.
    void document.fonts?.ready.then(check);
    const changes = typeof MutationObserver === 'undefined' ? null : new MutationObserver(check);
    changes?.observe(el, { childList: true, subtree: true, characterData: true });
    const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(check);
    sizes?.observe(el);
    if (el.firstElementChild) sizes?.observe(el.firstElementChild);
    return () => {
      live = false;
      changes?.disconnect();
      sizes?.disconnect();
    };
  }, [el]);
  const scroll = { tabIndex: wide ? 0 : undefined };
  if (kind === 'code')
    return (
      <pre ref={setEl} {...scroll} role="group" aria-label="Code block">
        {children}
      </pre>
    );
  return (
    <div ref={setEl} className="scroll-box" {...scroll} {...(wide ? { role: 'group', 'aria-label': 'Table' } : {})}>
      <table>{children}</table>
    </div>
  );
}
