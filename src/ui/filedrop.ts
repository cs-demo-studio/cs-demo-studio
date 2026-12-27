// Files dragged from Explorer onto the window: when to show the line that says what a drop does, and what was
// dropped.

/** What was dropped on the window: the files, and whether there were folders, which cannot be read here. */
export function droppedFiles(drop: Pick<DataTransfer, 'files' | 'items'> | null): { files: File[]; folders: boolean } {
  const kinds = [...(drop?.items ?? [])].filter((i) => i.kind === 'file').map((i) => !!i.webkitGetAsEntry?.()?.isDirectory);
  return { files: [...(drop?.files ?? [])].filter((_, k) => !kinds[k]), folders: kinds.includes(true) };
}

/** So many milliseconds after the last "dragover" the files are gone again. It comes every 50 while they are here. */
const GONE = 500;

/**
 * Tells `over` while files are dragged over the window, and `drop` what was dropped. That they have left is not
 * heard reliably: something that goes away under the pointer, like a button of an export that ends, is never
 * "left", and a count of enter and leave stays wrong for good.
 */
export function watchFileDrops(over: (on: boolean) => void, drop: (what: DataTransfer) => void): void {
  let gone: ReturnType<typeof setTimeout> | undefined;
  const show = (on: boolean): void => {
    clearTimeout(gone);
    if (on) gone = setTimeout(() => over(false), GONE);
    over(on);
  };
  const files = (ev: DragEvent): DataTransfer | null => (ev.dataTransfer?.types.includes('Files') ? ev.dataTransfer : null);
  window.addEventListener('dragover', (ev) => {
    const d = files(ev);
    if (!d) return;
    ev.preventDefault();
    d.dropEffect = 'copy';
    show(true);
  });
  window.addEventListener('drop', (ev) => {
    const d = files(ev);
    if (!d) return;
    ev.preventDefault();
    show(false);
    drop(d);
  });
}
