// "Pictures per second" in the Settings dialog: kept with OK, not with Cancel, the close box or a
// folder that could not be saved (src/ui/picturerate.ts, src/ui/settings.ts, src/app/pictures.ts).
//   node test/picture-rate.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ServerApiClient, StudioConfig } from '../src/contract/modules.ts';
import { smallPage, SmallElement } from './small-dom.ts';

const store = new Map<string, string>();
(globalThis as unknown as Record<string, unknown>).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } };
(globalThis as unknown as Record<string, unknown>).fetch = async () => { throw new Error('no server here'); };
smallPage();
const { openSettings } = await import('../src/ui/settings.ts');
const { pictureRate, setPictureRate } = await import('../src/app/pictures.ts');

const config: StudioConfig = { gameDir: 'C:\\games\\hl', demoDirs: [], outputDir: 'C:\\videos', downloadDir: 'C:\\demos', fetchServerFiles: true };
/** The server's settings; `refuses` makes saving fail. */
const api = (refuses = false) => ({
  config: async () => ({ ...config }),
  saveConfig: async (patch: StudioConfig) => { if (refuses) throw new Error('This folder is not there.'); return { ...config, ...patch }; },
}) as unknown as ServerApiClient;

const body = () => (globalThis as unknown as { document: { body: SmallElement } }).document.body;
const turn = () => new Promise((r) => { setTimeout(r, 5); });
interface Shown { list: SmallElement; press(text: string): Promise<void>; closeBox(): Promise<void>; done: Promise<void> }
async function open(refuses = false): Promise<Shown> {
  const done = openSettings(api(refuses));
  await turn();
  const list = body().querySelector('select')!;
  return {
    list, done,
    press: async (text) => { body().querySelectorAll('.dlg-btn').find((b) => b.textContent === text)!.click(); await turn(); },
    closeBox: async () => { body().querySelector('.vg-frame-close')!.click(); await turn(); },
  };
}

test('it offers 30, 60, 120 and the speed of the screen, and starts at 60', async () => {
  const s = await open();
  assert.deepEqual(s.list.children.map((o) => [o.value, o.textContent]), [['30', '30'], ['60', '60'], ['120', '120'], ['0', 'As fast as the screen']]);
  assert.equal(s.list.value, '60');
  await s.press('OK');
  await s.done;
  assert.equal(pictureRate(), 60);
});

test('OK keeps the choice, and the dialog shows it the next time', async () => {
  for (const pick of ['30', '120', '0', '60']) {
    const s = await open();
    s.list.value = pick;
    await s.press('OK');
    await s.done;
    assert.equal(pictureRate(), Number(pick));
    assert.equal(store.get('studio.pictures'), pick);
    const again = await open();
    assert.equal(again.list.value, pick);
    await again.press('Cancel');
    await again.done;
  }
});

test('Cancel, the close box and settings that could not be saved keep the old one', async () => {
  setPictureRate(60);
  for (const how of ['Cancel', 'closeBox'] as const) {
    const s = await open();
    s.list.value = '30';
    if (how === 'Cancel') await s.press('Cancel'); else await s.closeBox();
    await s.done;
    assert.equal(pictureRate(), 60, how);
  }
  const s = await open(true);
  s.list.value = '30';
  await s.press('OK');
  assert.equal(pictureRate(), 60, 'the dialog is still open, with what went wrong');
  await s.press('Cancel');
  await s.done;
  assert.equal(pictureRate(), 60);
});
