// What the program tells a person once, and never again: a small file in the data folder remembers it.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { APP_NAME, OLD_APP_NAME } from '../src/core/product.ts';

export interface Message { message: string; detail: string }

/** What there is to say at this start about the program's name and its data folder `folder`; `other` is a
 *  second folder with settings and edits (server/names.ts). */
export function newsOf(folder: string, other: string | null): { id: string; text: Message }[] {
  const news: { id: string; text: Message }[] = [];
  if (path.basename(folder) === OLD_APP_NAME) {
    news.push({ id: 'new name', text: {
      message: `${OLD_APP_NAME} is now called ${APP_NAME}.`,
      detail: 'Your settings, edits and videos are where they were.\n\nIf it is pinned to your taskbar, pin it once more to get the new name and picture there too.',
    } });
  }
  if (other) {
    news.push({ id: `other folder: ${other}`, text: {
      message: 'There are two folders with settings and edits.',
      detail: `The program uses this one:\n${folder}\n\nThis one is from before it had its new name, and it is not used:\n${other}\n\nIf you miss edits or settings, close the program and give the first folder another name. The program then uses the other one.`,
    } });
  }
  return news;
}

/** The ones that were not said yet. A file that cannot be read says nothing was. */
export function notSaid<T extends { id: string }>(file: string, news: T[]): T[] {
  let said: unknown = [];
  try { said = JSON.parse(readFileSync(file, 'utf8')); } catch { /* the first time */ }
  return news.filter((n) => !(Array.isArray(said) && said.includes(n.id)));
}

export function rememberSaid(file: string, id: string): void {
  let said: unknown = [];
  try { said = JSON.parse(readFileSync(file, 'utf8')); } catch { /* the first time */ }
  try { writeFileSync(file, JSON.stringify([...Array.isArray(said) ? said : [], id])); } catch (err) { console.warn('[start] it will be said again:', err); }
}
