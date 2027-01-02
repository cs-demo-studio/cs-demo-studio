// The graphics that tell what a clip is about: the pause with the situation ("1 v 4": who is left on both sides, with what), the
// same picture with the result, the map from above with everybody on it, and the line of faces that says who is left. Only
// things of the game itself: the digits and weapon icons of its HUD, the pictures of its team menu, its red and blue, and the
// letters of its kill list. They come from the person's own game folder, and what is missing there is left out.
//
// Everything is worked out from the demo time and the seconds of video since the pause began, never from a clock, so the
// preview and every export draw the same. Sizes are in units of a picture with 1080 lines (or 1080 columns when it stands
// upright).
import type { DemoTimeline } from '../contract/types.ts';
import { aboveAngle, aboveAt, type AboveView } from '../clips/above.ts';
import { keptCanvas, onCanvasBack } from '../core/canvas.ts';
import { clockAt, fighterAt, hasLeft, inOrder, killsText, resultAt, situationAt, type Clock, type Fallen, type Fighter, type Side } from './situation.ts';
import type { HudSprites } from './sprites.ts';

type Ctx = CanvasRenderingContext2D;
type Image_ = HTMLCanvasElement;

/** The colours of the HUD, of the two teams in the kill list, and of the program's own light text. */
const AMBER = 'rgb(255 160 0)', RED = 'rgb(255 64 64)', BLUE = 'rgb(153 204 255)', LIGHT = 'rgb(216 222 211)', GREY = 'rgb(141 149 138)', GREEN = 'rgb(64 224 64)';
const COLOR: Record<Side, string> = { T: RED, CT: BLUE };
const RGB_OF: Record<Side, string> = { T: '255 64 64', CT: '153 204 255' };
const FONT = 'Verdana, Tahoma, sans-serif';

/** The pictures of the team menu (gfx/vgui/<name>.tga). The Terrorists look to the right in them, the others to the left. */
const SIDE_PICTURES: Record<Side, readonly string[]> = { T: ['terror', 'leet', 'arctic', 'guerilla'], CT: ['urban', 'gsg9', 'sas', 'gign'] };
export const CLASS_PICTURES: readonly string[] = [...SIDE_PICTURES.T, ...SIDE_PICTURES.CT];
/** Where the face is in them, as shares of the picture's width and height. */
const FACE: Record<string, [number, number]> = {
  terror: [0.43, 0.13], leet: [0.72, 0.13], arctic: [0.48, 0.13], guerilla: [0.72, 0.14], urban: [0.6, 0.13], gsg9: [0.42, 0.13], sas: [0.53, 0.14], gign: [0.57, 0.14],
};

export interface AboveOptions {
  time: number;
  slot: number;
  view: AboveView;
  /** Demo seconds per second of video. */
  speed: number;
  /** 0..1 how much of the writing is there: it goes while the camera comes down to the player. */
  words: number;
  /** The line of faces shows who was alive at this demo time (undefined: when his side lost somebody last). */
  since: number | undefined;
  /** A clock that runs evenly (seconds of video): the planted bomb beeps by it. */
  clock: number;
}

export interface PauseOptions {
  time: number;
  slot: number;
  /** Seconds of video since it began, and how many there are. */
  into: number;
  seconds: number;
  /** It shows how it ended, of what began at this demo time (CountsFrom in src/clips/plan.ts). */
  since?: number;
  asked?: boolean;
  shown?: readonly { start: number; end: number }[];
}

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));
const out3 = (x: number): number => 1 - (1 - clamp01(x)) ** 3;
const mix = (a: number, b: number, u: number): number => a + (b - a) * u;
export const clockText = (seconds: number): string => { const s = Math.max(0, Math.floor(seconds + 1e-6)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export class StoryGraphics {
  private sprites: HudSprites;
  private pictures: ReadonlyMap<string, Image_>;
  private localize: (token: string) => string;
  private icons = new Map<string, Image_ | null>();
  private greys = new Map<string, Image_ | null>();

  constructor(sprites: HudSprites, pictures: ReadonlyMap<string, Image_>, localize: (token: string) => string) {
    this.sprites = sprites;
    this.pictures = pictures;
    this.localize = localize;
    // (the graphics card has started anew: what the signs were made from is empty as well, so all of them are made once more)
    onCanvasBack(() => { this.icons.clear(); this.greys.clear(); });
  }

  // ---------------------------------------------------------------- small things

  /** A sprite of the HUD in one colour. The digits are made larger once and get a hard edge, as letters have: on a pause they
   *  are ten times their size. */
  private icon(name: string, color: string): Image_ | null {
    const key = `${name} ${color}`, known = this.icons.get(key);
    if (known !== undefined) return known;
    const def = this.sprites.def(name), plain = def ? this.sprites.extract(def, [255, 255, 255]) : null, digit = name.startsWith('number_'), k = digit ? 8 : 4;
    const made = plain && keptCanvas(plain.width * k, plain.height * k, (g) => {
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = 'high';
      g.drawImage(plain, 0, 0, plain.width * k, plain.height * k);
      if (digit) {
        const img = g.getImageData(0, 0, plain.width * k, plain.height * k), d = img.data;
        for (let i = 3; i < d.length; i += 4) d[i] = Math.max(0, Math.min(255, ((d[i] - 70) * 255) / 90));
        g.putImageData(img, 0, 0);
      }
      g.globalCompositeOperation = 'source-in';
      g.fillStyle = color;
      g.fillRect(0, 0, plain.width * k, plain.height * k);
    });
    this.icons.set(key, made ?? null);
    return made ?? null;
  }

  private picture(f: Fighter): { image: Image_; name: string } | null {
    const name = SIDE_PICTURES[f.team].includes(f.model) && this.pictures.has(f.model) ? f.model : SIDE_PICTURES[f.team][0], image = this.pictures.get(name);
    return image ? { image, name } : null;
  }

  private grey(name: string): Image_ | null {
    let c = this.greys.get(name);
    if (c === undefined) {
      const from = this.pictures.get(name);
      c = from ? keptCanvas(from.width, from.height, (g) => { g.filter = 'grayscale(1) brightness(.42)'; g.drawImage(from, 0, 0); }) ?? null : null;
      this.greys.set(name, c);
    }
    return c;
  }

  /** Draws an image `h` high; `align` is the share of it left of x. Returns its width. */
  private put(g: Ctx, image: Image_ | null, x: number, y: number, h: number, align = 0, alpha = 1, shadow = 2): number {
    if (!image || alpha <= 0) return 0;
    const w = (image.width * h) / image.height;
    g.save();
    g.globalAlpha *= alpha;
    if (shadow) { const k = g.getTransform().a; g.shadowColor = 'rgba(0,0,0,.85)'; g.shadowOffsetX = g.shadowOffsetY = shadow * k; g.shadowBlur = 0; }
    g.drawImage(image, x - w * align, y, w, h);
    g.restore();
    return w;
  }

  private text(g: Ctx, s: string, x: number, y: number, size: number, color: string, align: 'left' | 'center' | 'right' = 'left', alpha = 1): number {
    if (!s || alpha <= 0) return 0;
    const by = Math.max(2, size / 14);
    g.save();
    g.globalAlpha *= alpha;
    g.font = `bold ${size}px ${FONT}`;
    g.textAlign = align;
    g.textBaseline = 'alphabetic';
    g.fillStyle = 'rgba(0,0,0,.9)';
    g.fillText(s, x + by, y + by);
    g.fillStyle = color;
    g.fillText(s, x, y);
    const w = g.measureText(s).width;
    g.restore();
    return w;
  }

  private width(g: Ctx, t: string, px: number): number { g.font = `bold ${px}px ${FONT}`; return g.measureText(t).width; }

  /** A name that has to fit: smaller, down to two thirds (`least`), and then cut. */
  private fitted(g: Ctx, s: string, size: number, most: number, least = 0.66): { text: string; size: number } {
    const width = (t: string, px: number): number => this.width(g, t, px), w = width(s, size);
    if (w <= most) return { text: s, size };
    const small = Math.max((size * most) / w, size * least);
    let t = s;
    while (t.length > 1 && width(t === s ? t : `${t}...`, small) > most) t = [...t].slice(0, -1).join('');
    return { text: t === s ? s : `${t}...`, size: small };
  }

  /** Numbers in the digits of the HUD, other signs in the letters of the kill list. Returns the width. */
  private digits(g: Ctx, s: string, x: number, y: number, h: number, color: string, align = 0, gap = 0.1, shadow = 3): number {
    const parts = [...s].map((c) => ({ c, image: /\d/.test(c) ? this.icon(`number_${c}`, color) : null, w: /\d/.test(c) ? h * 0.8 : c === ':' ? h * 0.34 : h * 0.62 }));
    const w = parts.reduce((n, p) => n + p.w, 0) + (parts.length - 1) * h * gap;
    let X = x - w * align;
    for (const p of parts) {
      if (p.image) this.put(g, p.image, X, y, h, 0, 1, shadow);
      else if (p.c === ':') {
        for (const [by, fill] of [[shadow, 'rgba(0,0,0,.85)'], [0, color]] as const) { g.fillStyle = fill; for (const k of [0.3, 0.68]) g.fillRect(X + p.w / 2 - h * 0.05 + by, y + h * k + by, h * 0.1, h * 0.1); }
      } else this.text(g, p.c, X + p.w / 2, y + h * (/\d/.test(p.c) ? 0.92 : 0.75), h * (/\d/.test(p.c) ? 1.1 : 0.66), color, 'center');
      X += p.w + h * gap;
    }
    return w;
  }

  private weapon(name: string | null): string | null {
    if (!name) return null;
    for (const n of [`d_${name}`, name === 'hegrenade' ? 'd_grenade' : '']) if (n && this.sprites.has(n)) return n;
    return null;
  }

  /** The room a picture has: 1080 units on its shorter side. */
  private begin(g: Ctx, w: number, h: number): { W: number; H: number } {
    const k = Math.min(w, h) / 1080;
    g.scale(k, k);
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = 'high';
    return { W: w / k, H: h / k };
  }

  private clock(g: Ctx, c: Clock, x: number, y: number, h: number): void {
    const color = c.bomb ? RED : AMBER, w = this.digits(g, clockText(c.left), x, y, h, color, 1);
    this.put(g, this.icon(c.bomb ? 'c4' : 'stopwatch', color), x - w - h * 0.35, y - h * 0.04, h * 1.08, 1, 1, 3);
  }

  // ---------------------------------------------------------------- the pause

  /** Darkens the picture that is there and draws the situation over it, or how it ended. */
  pause(g: Ctx, w: number, h: number, tl: DemoTimeline, o: PauseOptions): void {
    const end = o.since === undefined ? null : resultAt(tl, o.slot, o.since, o.time, o.shown, o.asked), s = end?.before ?? situationAt(tl, o.slot, o.time);
    if (!s) return;
    g.save();
    const { W, H } = this.begin(g, w, h), t = o.into, leave = end ? 1 : clamp01((o.seconds - t) / 0.2), come = out3(t / 0.22) * leave;
    g.globalCompositeOperation = 'saturation';
    g.fillStyle = `rgba(128,128,128,${0.4 * come})`;
    g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = `rgba(0,0,0,${0.56 * come})`;
    g.fillRect(0, 0, W, H);
    g.globalAlpha = leave;
    const upright = H > W * 1.2;
    // (upright there is a row for each side, and the number between them)
    const ours = [s.me, ...s.mates], theirs = s.enemies, standing = ours.length - (s.dead ? 1 : 0), band = upright ? { y: H * 0.27, h: H * 0.46 } : { y: 392, h: 400 };
    const open = out3(t / 0.28);
    g.fillStyle = 'rgba(0,0,0,.62)';
    g.fillRect(0, band.y + (band.h / 2) * (1 - open), W, band.h * open);
    const even = !upright && ours.length > 2, size = upright ? 300 : even ? 380 : 430, me = end?.me ?? s.me;
    const first = upright ? band.y + 372 : band.y + band.h, second = upright ? band.y + band.h : first;
    const wide = (n: number, most: number): number => (n > 1 ? Math.min(most / (n - 1), 230) : 0);
    // from the middle of the picture outwards: whoever is nearest to the others stands in front. (With many of his own the number
    // stands in the middle of the picture, and each side has the same room)
    const gap = wide(ours.length, W * (upright ? 0.36 : even ? 0.29 : 0.13));
    const spotsOurs = ours.map((_, i) => (even ? W * 0.355 : upright ? W * (ours.length > 2 ? 0.42 : 0.3) : Math.max(170, W * 0.168) + (ours.length - 1) * gap * 0.5) - i * gap);
    const reach = wide(theirs.length, W * (upright ? 0.66 : even ? 0.29 : 0.34)), middle = W * (upright ? 0.54 : 0.752);
    const spotsTheirs = theirs.map((_, i) => (even ? W * 0.645 + i * reach : middle + (i - (theirs.length - 1) / 2) * reach));
    const stand = (f: Fighter, x: number, feet: number, from: number, at: number, fallen: Fallen | null, dies: number): void => {
      const p = this.picture(f);
      if (!p) return;
      const u = out3((t - at) / 0.34), X = mix(x + from, x, u), gone = fallen ? clamp01((t - dies) / 0.12) : 0;
      this.put(g, p.image, X, feet - size, size, 0.5, clamp01(u * 4) * (1 - gone), 0);
      if (gone) this.put(g, this.grey(p.name), X, feet - size, size, 0.5, gone, 0);
    };
    const dies = (i: number): number => 0.75 + i * 0.16, mine = end?.fallen.get(s.me.slot) ?? s.dead;
    for (let i = ours.length - 1; i >= 0; i--) stand(ours[i], spotsOurs[i], first, -W * 0.4, 0.1 + i * 0.07, i ? end?.fallen.get(ours[i].slot) ?? null : mine, s.dead ? -1 : 0.7);
    for (let i = theirs.length - 1; i >= 0; i--) stand(theirs[i], spotsTheirs[i], second, W * 0.4, 0.3 + i * 0.09, end?.fallen.get(theirs[i].slot) ?? null, dies(i));
    // so many against so many
    const pop = out3((t - 0.42) / 0.22), big = (upright ? 190 : (even ? 116 : 196) * Math.min(1, Math.max(0.7, W / 1920))) * mix(1.35, 1, pop), number = `${standing}v${theirs.length}`;
    g.save();
    g.globalAlpha *= clamp01((t - 0.42) * 7);
    if (upright) this.digits(g, number, W * 0.74, band.y + 190 - big / 2, big * 0.8, AMBER, 0.5, 0.12, 6);
    else this.digits(g, number, W * (even ? 0.5 : ours.length > 1 ? 0.42 : 0.38), band.y + band.h / 2 - 30 - big / 2, big, AMBER, 0.5, 0.14, 6);
    g.restore();
    // who it is, and with what
    g.save();
    g.globalAlpha *= clamp01((t - 0.75) * 5);
    const column = (n: number, gap: number): number => (n > 1 ? gap - 10 : 420);
    /** What stands under a name: the health and the gun, beside each other when that fits for everybody on that side, else one
     *  under the other. */
    const under1 = (f: Fighter) => { const gun = this.weapon(f.weapon), icon = gun ? this.icon(gun, AMBER) : null, hp = f.health === null ? '' : String(f.health); return { icon, iw: icon ? (icon.width * 32) / icon.height : 0, hp, nw: hp ? 40 + hp.length * 27 : 0 }; };
    const stacked = (side: readonly Fighter[], room: number): boolean => side.some((f) => { const { iw, nw } = under1(f); return !!iw && !!nw && nw + 18 + iw > room + 8; });
    const label = (f: Fighter, x: number, y: number, room: number, fallen: Fallen | null, two: boolean, size = 34, span?: [number, number]): void => {
      // (not over the edge of the picture either)
      const most = Math.min(room, 2 * Math.min(x - 12, W - 12 - x)), name = this.fitted(g, f.name, size, span ? span[1] - span[0] : most, size < 34 ? 1 : undefined);
      // (the name of the clip's own player has all the room up to the others: when it is long it moves over)
      const half = span ? this.width(g, name.text, name.size) / 2 : 0;
      this.text(g, name.text, span ? Math.min(span[1] - half, Math.max(span[0] + half, x)) : x, y, name.size, fallen ? GREY : COLOR[f.team], 'center');
      if (fallen?.left) return;
      if (fallen) {
        const icon = this.icon(this.weapon(fallen.weapon) ?? 'd_skull', AMBER), hs = fallen.headshot ? this.icon('d_headshot', AMBER) : null;
        const share = (i: Image_ | null): number => (i ? i.width / i.height : 0), h = Math.min(32, (most - 8) / Math.max(0.1, share(icon) + share(hs))), iw = share(icon) * h, hw = hs ? share(hs) * h + 8 : 0;
        this.put(g, icon, x - (iw + hw) / 2, y + 36 - h / 2, h);
        this.put(g, hs, x - (iw + hw) / 2 + iw + 8, y + 36 - h / 2, h);
        return;
      }
      const { icon, iw, hp, nw } = under1(f), both = nw && iw && !two ? nw + 18 + iw : nw || iw, k = Math.min(1, (room - 4) / Math.max(1, nw)), one = two || !iw ? k : 1;
      // (by itself, or under the health, the gun gets smaller when the players stand closer together than it is wide)
      const small = two || !nw ? Math.min(1, (room + 8) / Math.max(1, iw)) : 1;
      let X = x - (both * one) / 2, Y = y + 20;
      if (nw) { this.put(g, this.icon('cross', AMBER), X, Y, 32 * one); this.digits(g, hp, X + 40 * one, Y, 30 * one, AMBER, 0, 0.1, 2); if (two && iw) { X = x - (iw * small) / 2; Y += 42; } else X += nw + 18; }
      this.put(g, icon, nw ? X : x - (iw * small) / 2, Y, 32 * small);
      const carried = f.bomb ? this.icon('c4', GREEN) : f.kit ? this.icon('defuser', GREEN) : null;
      this.put(g, carried, x, Y + 44, 50, 0.5);
    };
    const under = (feet: number): number => feet + 52;
    const room = column(upright ? 1 : ours.length, gap), other = column(theirs.length, reach), two = stacked(upright || room <= 116 ? [me] : [me, ...ours.slice(1)], room), two2 = stacked(theirs, other);
    /** Names that have to get smaller do so together: on one side they are all of one size. */
    const sizeOf = (side: readonly Fighter[], most: number): number => Math.min(34, ...side.map((f) => this.fitted(g, f.name, 34, most).size));
    const span: [number, number] = upright ? [12, W - 12] : [ours.length > 1 && room > 116 ? spotsOurs[1] + room / 2 + 12 : 12, (theirs.length ? spotsTheirs[0] - Math.min(other, 420) / 2 : W) - 24];
    label(me, spotsOurs[0], under(first), ours.length > 1 && !upright ? Math.max(room, 150) : room, mine, two, 40, span);
    // (the others of his side stand there without their names when those have no room)
    const small = sizeOf(ours.slice(1), room), theirSize = sizeOf(theirs, other);
    if (!upright && room > 116) ours.slice(1).forEach((f, i) => label(f, spotsOurs[i + 1], under(first), room, end?.fallen.get(f.slot) ?? null, two, small));
    theirs.forEach((f, i) => label(f, spotsTheirs[i], under(second), other, end && t > dies(i) ? end.fallen.get(f.slot) ?? null : null, two2, theirSize));
    g.restore();
    this.head(g, W, s.map, s.round, end ? end.score : s.score, end ? null : s.clock, clamp01((t - 0.3) * 5), upright);
    if (end) {
      const y = upright ? H * 0.2 : 268, words = killsText(end.kills, end.run);
      this.text(g, end.reason ? this.localize(end.reason) : '', W / 2, y, 64, AMBER, 'center', clamp01((t - 0.3) * 5));
      const said = this.fitted(g, words, 42, W * 0.9);
      this.text(g, said.text, W / 2, y + 70, said.size, LIGHT, 'center', clamp01((t - 0.9 - theirs.length * 0.12) * 5));
    }
    g.restore();
  }

  /** The score, the round and the map, and the clock. */
  private head(g: Ctx, W: number, map: string, round: number | null, score: Record<Side, number> | null, clock: Clock | null, alpha: number, upright: boolean): void {
    g.save();
    g.globalAlpha *= alpha;
    let x = 64;
    const y = 100, size = upright ? 30 : 34;
    if (score) {
      x += this.text(g, `Terrorists ${score.T}`, x, y, size, RED) + 16;
      x += this.text(g, ':', x, y, size, LIGHT) + 16;
      this.text(g, `${score.CT} Counter-Terrorists`, x, y, size, BLUE);
    }
    this.text(g, `${round ? `Round ${round} on ` : ''}${map}`, 64, score ? 148 : y, 26, LIGHT);
    if (clock) this.clock(g, clock, W - 64, upright ? 176 : 64, 46);
    g.restore();
  }

  // ---------------------------------------------------------------- the map from above

  above(g: Ctx, w: number, h: number, tl: DemoTimeline, o: AboveOptions): void {
    const me = fighterAt(tl, o.slot, o.time, false), sample = tl.sample(o.time);
    if (!me) return;
    g.save();
    const { W, H } = this.begin(g, w, h), spot = (p: readonly number[]) => aboveAt(o.view, [p[0], p[1], p[2]], W, H);
    const living = [...tl.aliveAt('T', o.time), ...tl.aliveAt('CT', o.time)].flatMap((s) => fighterAt(tl, s, o.time, false) ?? []), shown = living.filter((f) => f.at);
    // the way they came: some seconds, more of them when it goes fast
    const back = Math.min(9, 4 * Math.max(1, Math.sqrt(o.speed))), from = Math.max(o.time - back, tl.roundAt(o.time)?.freezeEndTime ?? -Infinity), steps = 36;
    g.lineCap = 'round';
    for (const f of shown) {
      const way: { x: number; y: number }[] = [];
      for (let i = 0; i <= steps && from < o.time; i++) { const p = tl.playerAt(f.slot, o.time - ((o.time - from) * i) / steps); if (!p?.present || !p.alive) break; way.push(spot(p.origin)); }
      g.lineWidth = f.slot === o.slot ? 7 : 5;
      for (let i = 1; i < way.length; i++) {
        g.strokeStyle = `rgb(${RGB_OF[f.team]} / ${0.6 * (1 - i / way.length)})`;
        g.beginPath(); g.moveTo(way[i - 1].x, way[i - 1].y); g.lineTo(way[i].x, way[i].y); g.stroke();
      }
    }
    // the planted bomb beeps
    const bomb = sample.entities.find((e) => /(^|\/)w_c4\.mdl$/i.test(e.model)), clock = clockAt(tl, o.time);
    if (bomb) {
      const at = spot(bomb.origin), beat = ((o.clock % 1) + 1) % 1;
      g.strokeStyle = `rgb(255 64 64 / ${0.9 * (1 - beat)})`;
      g.lineWidth = 4;
      g.beginPath(); g.arc(at.x, at.y, 26 + beat * 46, 0, 7); g.stroke();
      this.put(g, this.icon('c4', beat < 0.3 ? RED : AMBER), at.x, at.y - 24, 48, 0.5, 1, 3);
    }
    // who fell there since the picture began to matter: a cross for some seconds (nobody of the round before)
    const round = tl.roundAt(o.time)?.number;
    for (const k of tl.kills) {
      const age = o.time - k.time, p = k.round === round && age >= 0 && age < 12 ? tl.playerAt(k.victim, k.time - 0.05) : null, team = p?.present ? tl.teamAt(k.victim, k.time - 0.05) : null;
      if (!p || (team !== 'T' && team !== 'CT')) continue;
      const at = spot(p.origin);
      g.strokeStyle = `rgb(${RGB_OF[team]} / ${0.85 * clamp01((12 - age) / 4)})`;
      g.lineWidth = 6;
      for (const d of [-1, 1]) { g.beginPath(); g.moveTo(at.x - 12, at.y - 12 * d); g.lineTo(at.x + 12, at.y + 12 * d); g.stroke(); }
    }
    for (const f of [...shown].sort((a, b) => Number(a.slot === o.slot) - Number(b.slot === o.slot))) {
      const { x, y } = spot(f.at!), his = f.slot === o.slot, a = aboveAngle(o.view, f.yaw), far = his ? 190 : 150, look = g.createRadialGradient(x, y, 8, x, y, far);
      look.addColorStop(0, `rgb(${RGB_OF[f.team]} / .6)`);
      look.addColorStop(1, `rgb(${RGB_OF[f.team]} / 0)`);
      g.fillStyle = look;
      g.beginPath(); g.moveTo(x, y); g.arc(x, y, far, a - 0.5, a + 0.5); g.closePath(); g.fill();
      g.fillStyle = COLOR[f.team];
      g.strokeStyle = 'rgba(0,0,0,.9)';
      g.lineWidth = 5;
      g.beginPath(); g.arc(x, y, his ? 15 : 12, 0, 7); g.stroke(); g.fill();
      if (his) { g.strokeStyle = '#fff'; g.lineWidth = 4; g.beginPath(); g.arc(x, y, 26, 0, 7); g.stroke(); }
    }
    g.globalAlpha = clamp01(o.words);
    if (o.words > 0) {
      // (who is out of the picture while it comes down has no name there either)
      this.names(g, W, H, shown.map((f) => ({ f, his: f.slot === o.slot, ...spot(f.at!) })).filter((p) => p.x > -10 && p.x < W + 10 && p.y > -10 && p.y < H + 10));
      const planted = !!bomb || !!clock?.bomb, unseen = living.length - shown.length;
      const words = planted ? 'Bomb planted' : me.bomb ? `${me.name} has the bomb` : '', said = this.fitted(g, words, 58, W * 0.8);
      this.text(g, said.text, W / 2, H - 70, said.size, AMBER, 'center');
      if (unseen > 0) this.text(g, `${unseen} of the players ${unseen === 1 ? 'is' : 'are'} not in this recording here`, W / 2, H - 26, 26, LIGHT, 'center');
      if (o.speed > 1.5) {
        for (const d of [0, 32]) for (const [by, fill] of [[3, 'rgba(0,0,0,.85)'], [0, '#fff']] as const) { g.fillStyle = fill; g.beginPath(); g.moveTo(54 + d + by, 34 + by); g.lineTo(84 + d + by, 55 + by); g.lineTo(54 + d + by, 76 + by); g.fill(); }
        this.text(g, `${Math.round(o.speed)}x`, 138, 72, 42, '#fff');
      }
      if (clock) this.clock(g, clock, W - 50, 32, 50);
      this.faces(g, W, H > W * 1.2, tl, o.slot, o.time, o.since);
    }
    g.restore();
  }

  /** The names beside the players. Where two would lie on each other they go apart, evenly as the players move. */
  private names(g: Ctx, W: number, H: number, list: { f: Fighter; his: boolean; x: number; y: number }[]): void {
    const boxes = list.map(({ f, his, x, y }) => {
      const size = his ? 34 : 29, name = this.fitted(g, f.name, size, 340);
      g.font = `bold ${name.size}px ${FONT}`;
      const nw = g.measureText(name.text).width, hp = f.health === null ? '' : String(f.health), gun = f.bomb ? 46 : 0, w = nw + (hp ? 12 + hp.length * size * 0.68 : 0) + gun, left = x + 36 + w > W - 16;
      return { f, name, nw, hp, size, w, h: size + 8, x: left ? x - 36 - w : x + 36, y: y - size / 2 };
    }).sort((a, b) => a.y - b.y || a.f.slot - b.f.slot);
    for (let round = 0; round < 12; round++) {
      for (let i = 0; i < boxes.length; i++) {
        for (let k = i + 1; k < boxes.length; k++) {
          const a = boxes[i], b = boxes[k], over = a.y + a.h - b.y;
          if (over <= 0 || b.y + b.h <= a.y || a.x + a.w < b.x - 6 || b.x + b.w < a.x - 6) continue;
          a.y -= over / 2;
          b.y += over / 2;
        }
      }
    }
    for (const b of boxes) {
      const y = Math.min(H - b.h - 8, Math.max(8, b.y));
      this.text(g, b.name.text, b.x, y + b.size * 0.86, b.name.size, COLOR[b.f.team]);
      if (b.hp) this.digits(g, b.hp, b.x + b.nw + 12, y + b.size * 0.13, b.size * 0.76, AMBER, 0, 0.1, 2);
      if (b.f.bomb) this.put(g, this.icon('c4', GREEN), b.x + b.w - 38, y - 2, 38);
    }
  }

  // ---------------------------------------------------------------- who is left

  /** The line on top of the picture: the faces of both sides, and a skull on everybody who has fallen in this round. */
  left(g: Ctx, w: number, h: number, tl: DemoTimeline, o: { time: number; slot: number; since: number }): void {
    g.save();
    const { W, H } = this.begin(g, w, h);
    this.faces(g, W, H > W * 1.2, tl, o.slot, o.time, o.since);
    g.restore();
  }

  private faces(g: Ctx, W: number, upright: boolean, tl: DemoTimeline, slot: number, time: number, since?: number): void {
    const team = tl.teamAt(slot, time), round = tl.roundAt(time);
    if ((team !== 'T' && team !== 'CT') || !round) return;
    const start = Math.max(since ?? beginOf(tl, slot, time), round.startTime), side = (t: Side): Fighter[] => tl.aliveAt(t, start).flatMap((s) => fighterAt(tl, s, start, false) ?? []);
    const alive = new Set([...tl.aliveAt('T', time), ...tl.aliveAt('CT', time)]), fell = new Map(tl.kills.filter((k) => k.time > start && k.time <= time && k.round === round.number).map((k) => [k.victim, k.time]));
    // (his side with him next to the others)
    const ours = side(team).sort((a, b) => Number(a.slot === slot) - Number(b.slot === slot) || a.slot - b.slot), theirs = inOrder(side(team === 'T' ? 'CT' : 'T'), tl, start);
    // (they end above the first line of the kill feed, which begins at a fifteenth of the height. In an upright picture there is no room
    // for them between the radar and the kill feed: there they stand under both. In a larger team they get smaller: upright they stay
    // in the picture, else between the radar and the clock of the map)
    const most = upright ? 74 : 62, size = Math.min(most, ((W - (upright ? 24 : 560)) * 74) / ((ours.length + theirs.length) * 84 + 50)), k = size / 74, gap = 10 * k, total = (ours.length + theirs.length) * (size + gap) - 2 * gap + 70 * k;
    let x = W / 2 - total / 2;
    const y = upright ? 210 : 8, one = (f: Fighter): void => {
      // (somebody the bomb took is gone without a kill, and so is somebody who has left: that one has not fallen)
      const p = this.picture(f), left = !alive.has(f.slot) && !fell.has(f.slot) && hasLeft(tl, f.slot, start, time), at = fell.get(f.slot) ?? (alive.has(f.slot) ? undefined : time - 1), [fx, fy] = FACE[p?.name ?? ''] ?? [0.5, 0.13], image = p && (at === undefined ? p.image : this.grey(p.name));
      g.save();
      g.beginPath(); g.rect(x, y, size, size); g.clip();
      g.fillStyle = 'rgba(0,0,0,.6)';
      g.fillRect(x, y, size, size);
      if (image) { const iw = (300 * size) / most, ih = (iw * image.height) / image.width; g.drawImage(image, x - iw * fx + size / 2, y - ih * fy + size / 2, iw, ih); }
      g.restore();
      if (at !== undefined && !left) { const tall = 34 * k * mix(1.8, 1, out3((time - at) / 0.25)); this.put(g, this.icon('d_skull', RED), x + size / 2, y + size / 2 - tall / 2, tall, 0.5, clamp01((time - at) * 10)); }
      x += size + gap;
    };
    ours.forEach(one);
    this.text(g, 'v', x - gap + 35 * k, y + 52 * k, 40 * k, LIGHT, 'center');
    x += 70 * k - gap;
    theirs.forEach(one);
  }
}

/** When what the line of faces shows began: the last moment before `time` at which his side lost somebody, else the start of the round. */
function beginOf(tl: DemoTimeline, slot: number, time: number): number {
  const team = tl.teamAt(slot, time), round = tl.roundAt(time);
  let at = round?.startTime ?? 0;
  for (const k of tl.kills) if (k.round === round?.number && k.time <= time && k.victim !== slot && tl.teamAt(k.victim, k.time - 0.01) === team) at = k.time + 0.01;
  return at;
}
