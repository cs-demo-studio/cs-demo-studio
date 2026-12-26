// Much of the work is taken away a few minutes after it was done, by mistake or not, and the program is closed: undo is
// gone then, and no ordinary earlier version was due yet. With the real project, store and local server, every way
// the screens have for it, in one go and step by step.  node test/edits-taken-away.test.ts
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { A, B, C, close, D, E, editScreen, newDemo, olderOnDisk, onDisk, restartServer, start, wait, type Program } from './edits-fixtures.ts';

after(close);

/** Does something with each of a list; `step` is called after each. */
type Way = (x: Program, step: () => Promise<void>) => Promise<void>;
const each = async <T>(list: readonly T[], what: (one: T) => unknown, step: () => Promise<void>): Promise<void> => { for (const one of [...list]) { what(one); await step(); } };
const inMovie = ({ p }: Program) => [...new Set(p.items().map((it) => it.clipId))];

const BUILDS: Record<string, Way> = {
  'raw clips': ({ p }, step) => each([A, B, C, D, E], (id) => p.keep(id, true), step),
  'clips with effects, speeds, transitions and markers': async (x, step) => {
    const { p } = x;
    await each([C, A, D], (id) => p.keep(id, true), step);
    await editScreen(x);
    for (const it of p.items()) {
      p.sel = { kind: 'item', id: it.id };
      await each(['xray', 'fov', 'blur'] as const, (type) => { p.sel = { kind: 'item', id: it.id }; p.addEffect(type); }, step);
      p.addSpeedPointAt(it.id, it.start + 1);
      p.setTransition(it.id, 'fade');
      p.seekItem(it.id, it.start + 2);
      p.addMarkerAtPlayhead();
      p.commit();
      await step();
    }
  },
  // (the last state is worth more than the one with a clip more in it)
  'a movie that was a clip fuller at first': async ({ p }, step) => {
    await each([A, B, C, D, E], (id) => p.keep(id, true), step);
    p.keep(B, false);
    await step();
    await each([[3, 0], [2, 1]], ([from, to]) => p.moveItem(p.items()[from].id, to), step);
    await each(p.items(), (it) => { p.trimItem(it.id, 'end', it.end - 1); p.commit(); }, step);
  },
  'clips of one\'s own': ({ p }, step) => each([10, 30, 50, 70], (t) => p.addManual(t, t + 6), step),
  'rough cuts': ({ p }, step) => each(p.all(), (h) => { p.trimClip(h, h.start - 1, h.end + 1); p.commit(); }, step),
  'clips that were thrown away': ({ p }, step) => each([A, B, C, D, E], (id) => p.discard(id, true), step),
};

const LOSSES: Record<string, Way> = {
  'untick every clip': (x, step) => each(inMovie(x), (id) => x.p.keep(id, false), step),
  'delete every piece': ({ p }, step) => each(p.items(), (it) => p.removeItem(it.id), step),
  'throw every clip away': (x, step) => each(inMovie(x), (id) => x.p.discard(id, true), step),
  'start every clip over, then untick it': async (x, step) => { await each(inMovie(x), (id) => x.p.startOver(id), step); await each(inMovie(x), (id) => x.p.keep(id, false), step); },
  'remove the clips of one\'s own': ({ p }, step) => each(p.all().filter((h) => h.kind === 'manual'), (h) => p.removeManual(h.id), step),
  'take the trims back': ({ p }, step) => each(p.all(), (h) => p.resetClip(h), step),
  'bring back what was thrown away': ({ p }, step) => each(p.all().filter((h) => p.isDiscarded(h.id)), (h) => p.discard(h.id, false), step),
  'undo everything': async ({ p }, step) => { while (p.canUndo()) { p.undo(); await step(); } },
};

/** What a record holds of the user's work. */
const work = ({ movie, drafts, trims, manual, discarded }: ReturnType<typeof onDisk>) => ({ movie, drafts, trims, manual, discarded });
const size = (w: ReturnType<typeof work>): number => [w.movie.items, ...Object.values(w.drafts) as unknown[][], Object.keys(w.trims), w.manual, w.discarded].reduce((n, l) => n + l.length, 0);

for (const [what, build] of Object.entries(BUILDS)) {
  test(`${what}: the last state is an earlier version when much of it goes, and there are two at most`, async () => {
    let gone = 0;
    for (const [how, lose] of Object.entries(LOSSES)) {
      for (const slowly of [false, true]) {
        const demo = await newDemo(), key = demo.id!.key, x = start(), say = `${how}, ${slowly ? 'step by step' : 'in one go'}`;
        await restartServer(key);
        await x.open(demo, { path: 'C:\\demos\\match.dem' });
        await build(x, () => x.p.flush());
        await x.p.flush();
        const full = work(onDisk(key));
        assert.deepEqual(olderOnDisk(key), [], `nothing was kept so far (${say})`);
        await lose(x, slowly ? () => x.p.flush() : async () => {});
        await x.p.saveForClose();
        await wait(0);
        const left = work(onDisk(key));
        if (size(left) >= size(full) / 2 && left.movie.items.length >= full.movie.items.length / 2) continue;
        gone++;
        const kept = olderOnDisk(key).map((r) => JSON.stringify(work(r)));
        assert.ok(kept.includes(JSON.stringify(full)), say);
        assert.ok(kept.length <= 2, `${kept.length} versions: ${say}`);
      }
    }
    assert.ok(gone >= 4, `${gone} of the ways take much away`);
  });
}
