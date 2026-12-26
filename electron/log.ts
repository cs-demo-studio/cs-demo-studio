// The program's log: <data folder>\logs\studio.log, and studio.old.log with what was before it, at
// most 1 MB each. It takes the console of this process (the local server runs in it too), the
// warnings and errors of the page, and crashes. Lines are collected and written a few times a
// second. A disk that is full, slow or locked costs lines, never the program.
import { appendFileSync, mkdirSync, promises as fsp, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { format } from 'node:util';

export const LOG_BYTES = 1024 * 1024;
export type LogLevel = 'info' | 'warn' | 'error';

/** Lines are written together after this long. */
const WRITE_MS = 200;
/** One entry is cut after this many characters. */
const MAX_TEXT = 4000;
/** One write is at most this long. */
const MAX_WRITE = 256 * 1024;
/** More entries than this within BURST_MS are counted and left out. */
const BURST = 200;
const BURST_MS = 10_000;
/** A warning or an error that comes again within this time is only counted; the time grows with
 *  every round, so an error of every drawn picture does not push everything else out of the log. */
const REPEAT_MS = 10_000;
const REPEAT_MAX_MS = 60 * 60_000;
/** After a write that failed, the next one waits this long. */
const PAUSE_MS = 30_000;
/** Lines that wait in memory while nothing can be written. */
const MAX_WAITING = 2000;

export interface LogOptions {
  /** Largest size of each of the two files. */
  limit?: number;
  /** Applied to every entry before it is kept (the user name in paths). */
  clean?: (text: string) => string;
  /** Milliseconds that only go up, and the date for the line. Tests set both. */
  clock?: () => number;
  date?: () => Date;
}

interface Repeat { wait: number; until: number; left: number }
/** The text being written, and how long the file was before it (null: not begun). */
interface Writing { text: string; before: number | null }

const two = (n: number) => String(n).padStart(2, '0');
function stamp(d: Date): string {
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

export class StudioLog {
  /** The folder of the two files, once it is known. */
  folder: string | null = null;
  private limit: number;
  private clean: (text: string) => string;
  private clock: () => number;
  private date: () => Date;
  private waiting: string[] = [];
  private busy = false;
  private writing: Writing | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pausedUntil = 0;
  /** The last write failed: the newest lines are only in memory. */
  private broken = false;
  private recent: string[] = [];
  private head: string[] = [];
  private repeats = new Map<string, Repeat>();
  private burst = { from: -Infinity, count: 0, left: 0 };

  constructor(o: LogOptions = {}) {
    this.limit = o.limit ?? LOG_BYTES;
    this.clean = o.clean ?? ((t) => t);
    this.clock = o.clock ?? (() => performance.now());
    this.date = o.date ?? (() => new Date());
  }

  private get file(): string { return path.join(this.folder!, 'studio.log'); }
  private get oldFile(): string { return path.join(this.folder!, 'studio.old.log'); }

  /** Entries from before this call are written too. */
  open(folder: string): void {
    this.folder = folder;
    if (this.waiting.length) this.later();
  }

  /** What the log starts with: written now, and again at the top of every new file. */
  start(...lines: string[]): void {
    for (const l of lines) this.head.push(...this.add('[start] ' + l));
  }

  write(level: LogLevel, text: string): void {
    try {
      const now = this.clock();
      if (level !== 'info') {
        const more = this.again(text, now);
        if (more < 0) return;
        text = `${level === 'warn' ? 'warning' : 'ERROR'}: ${text}${more ? ` (and ${more} more times before this)` : ''}`;
      }
      if (now - this.burst.from >= BURST_MS) {
        this.noteBurst();
        this.burst = { from: now, count: 0, left: 0 };
      }
      if (++this.burst.count > BURST) { this.burst.left++; return; }
      this.add(text);
    } catch { /* an entry that cannot be written down is no reason to stop anything */ }
  }

  /** -1: leave it out, it has just been written. Else how often it was left out since then. */
  private again(text: string, now: number): number {
    text = text.slice(0, 1000);
    const r = this.repeats.get(text);
    if (!r) {
      if (this.repeats.size >= 200) this.repeats.delete(this.repeats.keys().next().value!);
      this.repeats.set(text, { wait: REPEAT_MS, until: now + REPEAT_MS, left: 0 });
      return 0;
    }
    if (now < r.until) { r.left++; return -1; }
    const left = r.left;
    r.wait = Math.min(REPEAT_MAX_MS, r.wait * 4);
    r.until = now + r.wait;
    r.left = 0;
    return left;
  }

  private noteBurst(): void {
    if (this.burst.left) this.add(`[log] ${this.burst.left} more lines came too fast and were left out`);
    this.burst.left = 0;
  }

  /** Writes down what was only counted so far. */
  private noteLeftOut(): void {
    this.noteBurst();
    for (const [text, r] of this.repeats) {
      if (!r.left) continue;
      this.add(`[log] ${r.left} more times: ${text.split('\n')[0].slice(0, 160)}`);
      r.left = 0;
    }
  }

  private add(text: string): string[] {
    let t = this.clean(text.slice(0, 4 * MAX_TEXT));
    if (t.length > MAX_TEXT) t = `${t.slice(0, MAX_TEXT)}... (cut, ${text.length} characters)`;
    const lines = t.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '?').trimEnd().split('\n')
      .map((l, i) => (i ? '    ' + l : `${stamp(this.date())} ${l}`));
    this.waiting.push(...lines);
    if (this.waiting.length > MAX_WAITING) this.waiting.splice(0, this.waiting.length - MAX_WAITING);
    this.recent.push(...lines);
    if (this.recent.length > 200) this.recent.splice(0, this.recent.length - 200);
    this.later();
    return lines;
  }

  // ---------------------------------------------------------------- the file

  private later(ms = WRITE_MS): void {
    if (this.timer || !this.folder) return;
    this.timer = setTimeout(() => { this.timer = null; void this.flush(); }, ms);
    this.timer.unref?.();
  }

  /** The next entries to write, as one text. */
  private take(): string {
    const max = Math.min(MAX_WRITE, this.limit);
    let n = 0, bytes = 0;
    while (n < this.waiting.length) {
      bytes += Buffer.byteLength(this.waiting[n]) + 1;
      if (n && bytes > max) break;
      n++;
    }
    return n ? this.waiting.splice(0, n).join('\n') + '\n' : '';
  }

  /** A file starts with what the program and the PC are. */
  private withHead(text: string): string {
    if (!this.head.length || text.includes(this.head[0])) return text;
    const head = this.head.join('\n') + '\n';
    return Buffer.byteLength(head) + Buffer.byteLength(text) <= this.limit ? head + text : text;
  }

  private async flush(): Promise<void> {
    if (this.busy || !this.waiting.length || !this.folder) return;
    const pause = this.pausedUntil - this.clock();
    if (pause > 0) { this.later(pause); return; }
    this.busy = true;
    try {
      await fsp.mkdir(this.folder, { recursive: true });
      let before = await fsp.stat(this.file).then((st) => st.size, () => 0);
      const w: Writing = this.writing = { text: this.take(), before: null };
      if (w.text) {
        if (before && before + Buffer.byteLength(w.text) > this.limit) {
          // another program can hold one of the two files: then the current one is started over
          await fsp.rename(this.file, this.oldFile).catch(() => fsp.writeFile(this.file, ''));
          before = 0;
        }
        if (!before) w.text = this.withHead(w.text);
        w.before = before;
        // unless flushSync() has written it in the meantime
        if (this.writing === w) await fsp.appendFile(this.file, w.text);
      }
      this.broken = false;
    } catch {
      this.broken = true;
      this.pausedUntil = this.clock() + PAUSE_MS;
    }
    this.writing = null;
    this.busy = false;
    if (this.waiting.length) this.later();
  }

  /** The program is ending: what was only counted so far, `last` as the last line, all of it now. */
  end(last?: string): void {
    try {
      this.noteLeftOut();
      if (last) this.add(last);
    } catch { /* then without them */ }
    this.flushSync();
  }

  /** Writes what waits at once: something has just gone wrong. What was only counted stays counted,
   *  so an error that comes again and again costs nothing here. A text whose writing has begun at
   *  that very moment is written as well: better twice than not at all. */
  flushSync(): void {
    if (!this.folder || (!this.waiting.length && !this.writing)) return;
    try {
      mkdirSync(this.folder, { recursive: true });
      const size = () => { try { return statSync(this.file).size; } catch { return 0; } };
      const w = this.writing;
      if (w && (w.before === null || size() < w.before + Buffer.byteLength(w.text))) {
        this.writing = null;
        appendFileSync(this.file, w.text);
      }
      while (this.waiting.length) {
        let text = this.take();
        const before = size();
        if (before && before + Buffer.byteLength(text) > this.limit) {
          try { renameSync(this.file, this.oldFile); } catch { writeFileSync(this.file, ''); }
          text = this.withHead(text);
        } else if (!before) text = this.withHead(text);
        appendFileSync(this.file, text);
      }
    } catch { /* nothing more can be done */ }
  }

  /** The last lines, across both files. */
  async lastLines(count: number): Promise<string[]> {
    this.noteLeftOut();
    const until = performance.now() + 1000;
    while ((this.busy || this.waiting.length) && this.folder && !this.broken && performance.now() < until) {
      void this.flush();
      await new Promise((r) => { setTimeout(r, 10); });
    }
    let lines: string[] = [];
    if (this.folder && !this.broken) {
      for (const f of [this.file, this.oldFile]) {
        if (lines.length >= count) break;
        const text = await fsp.readFile(f, 'utf8').catch(() => '');
        lines = [...text.split('\n').filter(Boolean).slice(lines.length - count), ...lines];
      }
    }
    return lines.length ? lines : this.recent.slice(-count);
  }
}

/** What the console prints for these values. One that cannot be made into a text is said to be that:
 *  writing something down must never be an error of its own. */
export function textOf(...a: unknown[]): string {
  try { return format(...a); } catch { /* one by one */ }
  return a.map((v) => { try { return format(v); } catch { return '(something that cannot be shown)'; } }).join(' ');
}

/** From now on everything this process prints goes into the log as well. */
export function logConsole(log: StudioLog, target: Console = console): void {
  for (const [name, level] of [['debug', 'info'], ['log', 'info'], ['info', 'info'], ['warn', 'warn'], ['error', 'error']] as const) {
    const print = target[name].bind(target) as (...a: unknown[]) => void;
    target[name] = (...a: unknown[]) => {
      try { print(...a); } catch { /* the console that started the program is gone */ }
      log.write(level, textOf(...a));
    };
  }
}
