// The cards of a pause in every shape of a picture and for every number of players: no name runs into the next one or over the edge, on
// one side all names are of one size, and none gets too small to be read. A surface that only writes down where things go.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { KillEvent } from '../src/contract/types.ts';
import { fakeTimeline, kill, round } from './fake-match.ts';

/** About what a letter of Verdana Bold takes, as a share of its height. */
const LETTER = 0.72;
interface Written { text: string; x0: number; x1: number; y: number; size: number; color: string }
interface Drawn { x0: number; x1: number; y0: number; y1: number; w: number }
class Surface {
  texts: Written[] = []; images: Drawn[] = []; rects: Drawn[] = [];
  font = '10px x'; textAlign = 'left'; fillStyle: unknown = ''; globalAlpha = 1;
  private k = 1;
  private get px(): number { return Number(/([\d.]+)px/.exec(this.font)![1]); }
  save(): void {} restore(): void {} fillRect(): void {} beginPath(): void {} clip(): void {} arc(): void {} moveTo(): void {} lineTo(): void {} closePath(): void {} fill(): void {} stroke(): void {} putImageData(): void {}
  rect(x: number, y: number, w: number, h: number): void { this.rects.push({ x0: x, x1: x + w, y0: y, y1: y + h, w }); }
  scale(k: number): void { this.k = k; }
  getTransform(): { a: number } { return { a: this.k }; }
  getImageData(): { data: Uint8ClampedArray } { return { data: new Uint8ClampedArray(4) }; }
  createRadialGradient(): { addColorStop(): void } { return { addColorStop() {} }; }
  measureText(s: string): { width: number } { return { width: [...s].length * this.px * LETTER }; }
  fillText(text: string, x: number, y: number): void {
    const w = this.measureText(text).width, x0 = this.textAlign === 'center' ? x - w / 2 : this.textAlign === 'right' ? x - w : x;
    if (!String(this.fillStyle).startsWith('rgba(0,0,0')) this.texts.push({ text, x0, x1: x0 + w, y, size: this.px, color: String(this.fillStyle) });
  }
  drawImage(_i: unknown, x: number, y: number, w: number, h: number): void { if (this.globalAlpha > 0) this.images.push({ x0: x, x1: x + w, y0: y, y1: y + h, w }); }
}
const canvas = (width = 2, height = 2) => ({ width, height, getContext: () => new Surface(), addEventListener() {} });
(globalThis as unknown as { document: unknown }).document = { createElement: () => canvas() };
const { StoryGraphics } = await import('../src/hud/story.ts');
// (the sizes of the game's own: digits 20 x 24, weapons 48 x 16, the headshot sign 36 x 16)
const sprites = { has: () => true, def: (name: string) => ({ name }), extract: ({ name }: { name: string }) => (/^number_/.test(name) ? canvas(20, 24) : name === 'd_headshot' ? canvas(36, 16) : /^d_/.test(name) ? canvas(48, 16) : canvas(24, 24)) };
const pictures = new Map(['terror', 'urban'].map((n) => [n, canvas(150, 256)]));
const story = new StoryGraphics(sprites as never, pictures as never, (t) => t);

const LONG = ['-= MARSHMALLOW | the one =-', 'NIGHTJAR WITH A VERY LONG NAME!', 'x', 'Otis of the seven seas 12345', 'kestrel'];
/** Player 1 with so many of his team against so many; all of the others fall by a headshot after the pause. */
function match(ours: number, theirs: number, name: (slot: number) => string) {
  const gone = [...[2, 3, 4, 5].slice(0, 5 - ours), ...[6, 7, 8, 9, 10].slice(0, 5 - theirs)], left = [6, 7, 8, 9, 10].slice(5 - theirs);
  const kills: KillEvent[] = [...gone.map((v, i) => kill(210 + i / 10, v > 5 ? 2 : 6, v)), ...left.map((v, i) => kill(240 + i, 1, v, { headshot: true }))].sort((a, b) => a.time - b.time);
  const tl = fakeTimeline({ rounds: [round({ number: 1, liveNumber: 1, endTime: 250, scoreT: 1, scoreCT: 0 })], kills, healthAt: () => 100, state: () => ({ weapon: 'ak47' }), clockAt: () => ({ round: null, phase: 'live', secondsLeft: 88 }) });
  tl.nameAt = name as never;
  return tl;
}
const SHAPES: [number, number][] = [[1920, 1080], [1440, 1080], [1080, 1920], [2560, 1080], [3840, 2160]];

test('the cards: everything inside the picture, no name on another one, one size on each side', () => {
  for (const [w, h] of SHAPES) for (let ours = 1; ours <= 5; ours++) for (let theirs = 1; theirs <= 5; theirs++) for (const long of [false, true]) for (const end of [false, true]) {
    const tl = match(ours, theirs, (slot) => (long ? LONG[slot % 5] : `p${slot}`)), g = new Surface(), what = `${ours}v${theirs} in ${w}x${h}${long ? ', long names' : ''}${end ? ', the end' : ''}`, W = w / (Math.min(w, h) / 1080);
    story.pause(g as never, w, h, tl, end ? { time: 251, slot: 1, into: 2.5, seconds: 3, since: 230, asked: true, shown: [{ start: 205, end: 251 }] } : { time: 230, slot: 1, into: 2.5, seconds: 3 });
    for (const t of g.texts) assert.ok(t.x0 >= -0.5 && t.x1 <= W + 0.5, `${what}: "${t.text}" goes from ${t.x0.toFixed(0)} to ${t.x1.toFixed(0)} of ${W}`);
    for (const i of g.images.filter((x) => x.y1 - x.y0 < 150)) assert.ok(i.x0 >= -1 && i.x1 <= W + 1, `${what}: a sign goes from ${i.x0.toFixed(0)} to ${i.x1.toFixed(0)} of ${W}`);
    // the names stand on one line for each side: under their players
    const lines = new Map<number, Written[]>();
    for (const t of g.texts.filter((x) => LONG.some((n) => n.startsWith(x.text.replace(/\.\.\.$/, ''))) || /^p\d+$/.test(x.text))) lines.set(t.y, [...lines.get(t.y) ?? [], t]);
    assert.ok([...lines.values()].flat().length >= theirs + 1, `${what}: the names are there`);
    for (const line of lines.values()) {
      line.sort((a, b) => a.x0 - b.x0);
      for (let i = 1; i < line.length; i++) assert.ok(line[i].x0 >= line[i - 1].x1, `${what}: "${line[i - 1].text}" runs into "${line[i].text}"`);
      for (const t of line) assert.ok(t.size >= 22, `${what}: "${t.text}" is ${t.size.toFixed(0)} high`);
    }
    // the name of the clip's own player is there in full: it has the room up to the others
    if (w / h > 1.7 && ours === 1) assert.ok(g.texts.some((t) => t.text === tl.nameAt(1, 0)), `${what}: ${g.texts.map((t) => t.text).join(' | ')}`);
    const theirsNow = g.texts.filter((t) => t.y === Math.max(...lines.keys())).filter((t) => t.x0 > W * (h > w ? 0 : 0.5));
    assert.equal(new Set(theirsNow.map((t) => t.size.toFixed(1))).size, 1, `${what}: ${theirsNow.map((t) => t.size.toFixed(1)).join(' ')}`);
  }
});

test('a player who has fallen already is not in the number', () => {
  const tl = match(1, 3, (slot) => `p${slot}`);
  (tl.kills as KillEvent[]).push(kill(239, 10, 1, { headshot: true, round: 1 })); tl.kills.sort((a, b) => a.time - b.time);
  const digits: string[] = [], own = (story as unknown as { digits(...a: unknown[]): number }).digits;
  (story as unknown as { digits: unknown }).digits = function (this: unknown, ...a: unknown[]): number { digits.push(String(a[1])); return own.apply(this, a as never); };
  story.pause(new Surface() as never, 1920, 1080, tl, { time: 239.5, slot: 1, into: 2, seconds: 3 });
  delete (story as unknown as { digits?: unknown }).digits;
  assert.ok(digits.includes('0v3'), digits.join(' '));
});

test('the line of faces is in the way of nothing: it ends above the kill feed, and upright it stands under the clock, the radar and the kill feed', () => {
  const view = { x: 500, y: 0, wide: 4000, ground: 0, turned: 0, down: 0 } as never;
  for (const [w, h] of SHAPES) {
    const tl = match(5, 5, (slot) => `p${slot}`), g = new Surface(), only = new Surface(), what = `${w}x${h}`, W = w / (Math.min(w, h) / 1080);
    story.above(g as never, w, h, tl, { time: 230, slot: 1, view, speed: 4, words: 1, clock: 0.5, since: 225 });
    story.left(only as never, w, h, tl, { time: 230, slot: 1, since: 225 });
    assert.equal(g.rects.length, 10, what); assert.deepEqual(only.rects, g.rects, `${what}: in the same place with and without the map`);
    for (const f of g.rects) assert.ok(f.x0 >= 0 && f.x1 <= W, `${what}: a face goes from ${f.x0.toFixed(0)} to ${f.x1.toFixed(0)}`);
    // the clock of the map: its digits are 50 high
    const clock = g.images.filter((i) => Math.abs(i.y1 - i.y0 - 50) < 5 && i.y0 < 60);
    assert.ok(clock.length >= 3, `${what}: the clock is there`);
    for (const f of g.rects) for (const c of clock) assert.ok(f.x1 <= c.x0 || f.x0 >= c.x1 || f.y0 >= c.y1, `${what}: a face lies on the clock`);
    // (upright the radar and the four lines of the kill feed go down to about 195. Else the radar is 230 wide and high, and the first
    // line of the kill feed begins at 72)
    if (h > w) assert.ok(g.rects.every((f) => f.y0 >= 200), `${what}: ${g.rects[0].y0}`);
    else assert.ok(g.rects.every((f) => f.y1 <= 72 && f.x0 >= 232), `${what}: down to ${g.rects[0].y1}, from ${g.rects[0].x0.toFixed(0)}`);
  }
});
