// The pictures of a video, from the demo into the video encoder, in order and none of them black.
//
// A picture is drawn, kept as a VideoFrame, and handed to the encoder only when the graphics card has said
// that it is done with it and is still there after that (./card.ts). That costs no time, because the next
// pictures are drawn meanwhile.
//
// When the card goes away, the pictures that were not handed over yet are thrown away, the export waits for
// the card, and goes on with the first of them. When the whole graphics process was started again the encoder
// is dead too: a new one goes on with the first picture that has not come out of the old one, in the same file.
import type { FrameSource } from '../contract/modules.ts';
import { Card, CARD_GONE_MESSAGE, CardLost } from './card.ts';
import { EncoderError, type H264Encoder } from './mp4/webcodecs.ts';
import { pause, Patience, turn, untilAborted } from './wait.ts';

/** The encoder died together with the graphics card, and its video cannot be gone on with: all of it has to
 *  be made again. */
export class StartOver extends Error {
  constructor() { super(CARD_GONE_MESSAGE); }
}

export interface PicturesOptions {
  source: Pick<FrameSource, 'draw'>;
  /** Where the pictures are drawn. */
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  fps: number;
  /** How many there are. */
  frames: number;
  card: Card;
  /** Makes the encoder for the pictures from `first` on; `check` ends its waiting by throwing. */
  encoder(first: number, check: () => void): H264Encoder;
  /** Throws when the export has to end: it was cancelled, the disk is full, another demo was opened. */
  check(): void;
  /** Resolves when the file can take more. */
  room(): Promise<void>;
  signal?: AbortSignal;
  drawn?(canvas: HTMLCanvasElement, index: number): void;
  progress(done: number): void;
  /** The graphics card is away and is waited for. */
  waiting(): void;
}

/** Pictures the card may be busy with while the next one is drawn. */
const MAX_WAITING = 4;
/** A card that is there but has not finished one picture for this long is no use either. */
const DONE_MS = 60_000;
/** How often the card may go away without the video getting any further. */
const MAX_TRIES = 3;
/** An encoder can say that it failed a moment before the page hears that the card is gone. */
export const NEWS_MS = 1_000;
/** The graphics card's encoder went down with the graphics process twice in a row before it had given this
 *  many pictures: then it is what takes the card away, and the third time would be the last one. */
const EARLY = 120;

interface Drawn { index: number; frame: VideoFrame; mark: WebGLSync | null; done: boolean }

/** Returns how many pictures came out of the encoder. */
export async function encodePictures(o: PicturesOptions): Promise<number> {
  const { card, canvas } = o;
  let next = 0;
  let waiting: Drawn[] = [];
  const check = (): void => {
    o.check();
    if (card.gone) throw new CardLost();
  };
  const drop = (): void => {
    for (const w of waiting) w.frame.close();
    waiting = [];
  };

  const draw = (index: number): Drawn => {
    o.source.draw(o.ctx, canvas.width, canvas.height, index / o.fps);
    if (card.gone) throw new CardLost();
    o.drawn?.(canvas, index);
    let frame: VideoFrame;
    // (a canvas that was just taken away cannot be made a frame of)
    try { frame = encoder.picture(canvas, index); } catch (err) { console.warn('[export] a picture could not be taken', err); throw new CardLost(); }
    return { index, frame, mark: card.mark(), done: false };
  };

  /** Hands over what the card is done with. Waits while it has too much to do, with `all` until nothing is
   *  left. */
  const handOver = async (all: boolean): Promise<void> => {
    const patience = new Patience(DONE_MS);
    for (let round = 0, handed = 0; ; round++) {
      await (round < 4 ? turn() : pause(2));
      check();
      while (waiting[0]?.done) {
        const w = waiting.shift()!;
        handed++;
        await encoder.encode(w.frame, w.index);
      }
      // (what is done now goes to the encoder a turn later, if the card is still there then)
      for (const w of waiting) if (!w.done && !(w.done = card.passed(w.mark))) break;
      if (waiting.length < (all ? 1 : MAX_WAITING)) return;
      if (patience.over(handed)) throw new Error(CARD_GONE_MESSAGE);
    }
  };

  /** Whether the card is to blame for `err`. */
  const cardFailed = async (err: unknown): Promise<boolean> => {
    if (err instanceof CardLost) { await card.goes(NEWS_MS); return true; }
    return err instanceof EncoderError && (card.restarted || await card.goes(NEWS_MS));
  };

  /** (An encoder that is made while the card is away would be dead from the start.) */
  const newEncoder = async (first: number): Promise<H264Encoder> => {
    while (card.gone) { o.waiting(); await card.back(o.signal); }
    card.restarted = false;
    return o.encoder(first, check);
  };

  let encoder = await newEncoder(0);
  let best = 0, tries = 0, before = 0, early = 0;
  try {
    for (;;) {
      try {
        while (next < o.frames) {
          check();
          waiting.push(draw(next));
          next++;
          await handOver(false);
          await untilAborted(o.room(), o.signal);
          o.progress(next);
        }
        await handOver(true);
        await encoder.flush();
        return before + encoder.outputs;
      } catch (err) {
        if (o.signal?.aborted || !(await cardFailed(err))) throw err;
        const from = waiting[0]?.index ?? next;
        drop();
        if (from > best) { best = from; tries = 0; }
        if (++tries > MAX_TRIES) throw new Error(CARD_GONE_MESSAGE);
        console.warn(`[export] the graphics card went away at picture ${from}`);
        o.waiting();
        await card.back(o.signal);
        next = from;
        if (card.restarted || encoder.error) {
          early = encoder.outputs < EARLY ? early + 1 : 0;
          if (encoder.hardware && early > 1) throw new EncoderError('The video encoder failed: the graphics card restarted under it twice');
          if (!encoder.inOrder) throw new StartOver();
          next = encoder.first + encoder.outputs;
          before += encoder.outputs;
          encoder.close();
          console.warn(`[export] going on with a new encoder at picture ${next}`);
          encoder = await newEncoder(next);
        }
      }
    }
  } finally {
    drop();
    encoder.close();
  }
}
