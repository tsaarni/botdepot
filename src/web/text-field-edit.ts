/**
 * `replaceText`: change part of a text field the way typing does, so the browser's undo history and
 * React's `onChange` both see it.
 */

type TextField = HTMLTextAreaElement | HTMLInputElement;

/** Replace `[start, end)` of the field's value with `insert` and put the caret at `caret`. */
export function replaceText(
  el: TextField,
  start: number,
  end: number,
  insert: string,
  caret = start + insert.length,
): void {
  if (start !== end || insert) {
    el.focus();
    el.setSelectionRange(start, end);
    // `execCommand` is deprecated but is the only way to edit a field that keeps its undo history.
    const done = insert
      ? document.execCommand("insertText", false, insert)
      : document.execCommand("delete");
    if (!done) {
      el.setRangeText(insert, start, end, "end");
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }
  el.setSelectionRange(caret, caret);
}
