// Copying the text of a field.
import { desktop } from '../app/desktop.ts';

/** False: the text is selected, but the clipboard could not be reached. (The page itself only reaches it while its window has
 *  the keyboard, so the installed program does it.) */
export async function copyText(box: HTMLInputElement | HTMLTextAreaElement): Promise<boolean> {
  const d = desktop();
  if (d?.copy && await d.copy(box.value).catch(() => false)) return true;
  try {
    await navigator.clipboard.writeText(box.value);
    return true;
  } catch {
    box.focus();
    box.select();
    return document.execCommand('copy');
  }
}
