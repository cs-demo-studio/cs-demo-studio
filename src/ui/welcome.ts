// The window of the first start: something to watch right away, the way to the person's own demos, and where
// the game is. While Counter-Strike 1.6 is not found it comes up at every start and says what to do about it.
import type { DemoEntry, ServerApiClient, StudioConfig } from '../contract/modules.ts';
import { desktop } from '../app/desktop.ts';
import { SAMPLE_LOOP, SAMPLE_PICTURE, SAMPLE_TEXT } from '../app/sample.ts';
import { GAME_PAGE } from '../core/links.ts';
import { APP_NAME } from '../core/product.ts';
import { errorText, formatDate, h, setText } from './dom.ts';
import { button, Dialog } from './widgets.ts';

/** What the person wants next: the sample match, the list of demos, the Settings window (a browser has no window
 *  for picking a folder), or nothing. `game`: another game folder is in use now, and the page has to load again. */
export type WelcomeChoice = 'sample' | 'demos' | 'settings' | 'game' | 'closed';

/** In the storage of the page: "open" from the first start until the person has been through the window with
 *  the game, then "done". It stays open when the page loads again with another game folder, and when the
 *  program is closed in between. */
const KEY = 'kzds.welcome';

/** The program is new here. (Versions before 3.2 kept everything in the storage of the page.) */
function isNew(cfg: Pick<StudioConfig, 'firstStart'> | null): boolean {
  try {
    const state = localStorage.getItem(KEY);
    return state ? state === 'open' : !!cfg?.firstStart && localStorage.length === 0;
  } catch { return false; }
}

/** Whether the window comes up by itself: as long as there is no game, and at the first start. */
export function welcomeWaits(cfg: Pick<StudioConfig, 'gameFound' | 'firstStart'> | null): boolean {
  return cfg?.gameFound === false || isNew(cfg);
}

function note(state: 'open' | 'done'): void {
  try { localStorage.setItem(KEY, state); } catch { /* storage off */ }
}

/** The line about the person's demos. */
export function demosText(demos: readonly DemoEntry[]): string {
  if (!demos.length) return 'None on this PC yet. "Open a demo..." also has demos from web sites. To record your own, type "record name" in the game\'s console, and "stop" at the end.';
  const newest = formatDate(Math.max(...demos.map((d) => d.mtime))).slice(0, 10);
  return demos.length === 1 ? `1 on this PC, from ${newest}.` : `${demos.length} on this PC, the newest from ${newest}.`;
}

/** Opens the window. Resolves with what the person chose, when it is closed. `whenDemoOpens` calls what it is
 *  given when a demo begins to open (one was dropped on the program), and answers what takes that back. */
export function showWelcome(api: ServerApiClient, cfg: StudioConfig, whenDemoOpens: (close: () => void) => () => void): Promise<WelcomeChoice> {
  return new Promise((resolve) => {
    let found = cfg.gameFound !== false, over = false;
    const dlg = new Dialog(found ? APP_NAME : 'Counter-Strike 1.6', { width: 668, onClose: () => finish('closed') });
    const finish = (choice: WelcomeChoice): void => {
      if (over) return;
      over = true;
      forget();
      window.removeEventListener('focus', onFocus);
      dlg.close();
      if (found && choice !== 'game') note('done');
      resolve(choice);
    };
    if (isNew(cfg)) note('open');
    const forget = whenDemoOpens(() => finish('closed'));

    // ---------------------------------------------------------------- the game
    const problem = h('div.welcome-problem', { role: 'status' });
    /** One search after the other. */
    let searching: Promise<void> | null = null, picking = false;
    /** Looks for the game in or near this folder, or everywhere. `asked`: a person waits for the answer. */
    const look = async (dir?: string, asked = true): Promise<void> => {
      while (searching) await searching;
      if (over) return;
      if (asked) setText(problem, 'Looking for the game...');
      searching = (async () => {
        try {
          const now = await api.findGame({ dir, quick: !asked });
          if (over) return;
          if (now.gameFound !== false && (!found || now.gameDir !== cfg.gameDir)) { found = true; finish('game'); return; }
          if (asked) setText(problem, found ? '' : 'It is still not found. Choose the folder yourself.');
        } catch (err) {
          if (asked) setText(problem, errorText(err));
        } finally { searching = null; }
      })();
      await searching;
    };
    const choose = async (): Promise<void> => {
      const d = desktop();
      if (!d) { finish('settings'); return; }
      if (picking) return;
      picking = true;
      try {
        const dir = await d.pickFolder(found ? cfg.gameDir : undefined, 'The folder with "cstrike" in it');
        if (dir) await look(dir);
      } finally { picking = false; }
    };
    // Somebody who installs the game meanwhile comes back to this window. (So does somebody who has picked a
    // folder, and that is the one to look in.)
    const onFocus = (): void => { if (!found && !picking && !searching) void look(undefined, false); };
    window.addEventListener('focus', onFocus);

    // ---------------------------------------------------------------- what is in it
    const picture = h('picture', null,
      h('source', { media: '(prefers-reduced-motion: reduce)', srcset: SAMPLE_PICTURE }),
      h('img', { src: SAMPLE_LOOP, width: 320, height: 180, alt: 'Two kills with the Deagle, through the player\'s eyes and from the side' }));
    const row = (label: string, text: (Node | string)[], action: HTMLElement | null): HTMLElement => h('div.welcome-row', { class: action ? null : 'is-wide' },
      h('div.vg-label', null, label), h('div', null, ...text), action);
    const main = (head: string, text: string, ...more: HTMLElement[]): HTMLElement => {
      more.at(-1)!.classList.add('is-next-step');
      return h('div.welcome-main', null, h('div.welcome-head', null, head), h('div', null, text), ...more);
    };

    if (found) {
      const play = () => finish('sample');
      const demos = h('div', null, 'Looking for demos...');
      api.demos().then((list) => setText(demos, demosText(list)), (err: unknown) => setText(demos, errorText(err)));
      dlg.body.insertBefore(h('div.welcome', null,
        h('div.welcome-top', null,
          h('button.welcome-picture', { type: 'button', title: 'Watch the sample match', tabIndex: -1, onclick: play }, picture),
          main('Sample match', SAMPLE_TEXT, button('Watch the sample match', play, { isDefault: true }))),
        row('Your demos', [demos], button('Open a demo...', () => finish('demos'))),
        row('Your game', [h('div.welcome-path', null, cfg.gameDir), problem,
          h('div.vg-label-dim', null, 'The program takes the maps, models and sounds for your demos from there. It only reads them and never starts the game.')],
        button('Another folder...', () => void choose())),
      ), dlg.buttons);
      dlg.buttons.append(button('Close', () => finish('closed'), { cls: 'dlg-btn' }));
    } else {
      const was = cfg.missingGameDir;
      dlg.body.insertBefore(h('div.welcome', null,
        h('div.welcome-top', null,
          h('div.welcome-picture', null, picture),
          main('Counter-Strike 1.6 was not found', was
            ? `It is not in ${was} any more. If the game was moved, choose its new folder. If that drive is not connected, connect it and press "Look again".`
            : 'A demo is not a video: it only says who did what and where. The program draws it with the maps, models and sounds of your own game, so without the game the picture is black and there is no sound. It only reads the files of the game.',
          problem, button('Choose the game folder...', () => void choose(), { isDefault: true }))),
        row('Which folder?', ['The one with "cstrike" in it. To see where that is, right-click the icon you start the game with, then "Open file location". In Steam: right-click Counter-Strike, "Manage", "Browse local files". Then choose that folder here.'], null),
        row('No game yet?', ['Steam has it as "Counter-Strike", without a number. Counter-Strike 2 has other files and does not work. When it is installed, come back to this window: the program looks for it again.'],
          button('Steam page...', () => { const d = desktop(); if (d) d.openExternal(GAME_PAGE); else window.open(GAME_PAGE, '_blank', 'noopener'); })),
      ), dlg.buttons);
      dlg.buttons.append(button('Look again', () => void look(), { cls: 'dlg-btn' }), button('Go on without the game', () => finish('closed'), { cls: 'dlg-btn' }));
    }
    dlg.open();
  });
}
