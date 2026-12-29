// Demo downloads as lines, one for each: how far it is with a bar and Stop, and once it has ended "Open
// it", "Choose..." when the person has to say which download it is, or why it did not work. The Open Demo
// window shows them while it is open, else the main window does, under its top bar.
import { h, setText } from './dom.ts';
import { button, ProgressBar } from './widgets.ts';

export interface DownloadLine {
  /** Tells one download from another. */
  key: string;
  text: string;
  /** 0 to 1 while it runs. */
  progress?: number;
  stop?: () => void;
  /** The demo is there: opens it. */
  open?: () => void;
  /** The program cannot tell which download it is: asks the person. */
  choose?: () => void;
  /** Takes the line away. */
  close?: () => void;
}

/** What a line has besides its text; another line is made when that changes. */
const partsOf = (l: DownloadLine): string => [l.progress !== undefined, !!l.stop, !!l.open, !!l.choose, !!l.close].join();

export class DownloadLines {
  readonly el: HTMLElement;
  private rows = new Map<string, { row: HTMLElement; text: HTMLElement; bar: ProgressBar | null; parts: string; line: DownloadLine }>();

  constructor() { this.el = h('div.download-lines', { hidden: true }); }

  /** Shows these lines and no others. A line that stays keeps its buttons, so a click is not lost while
   *  another download goes on. */
  show(lines: DownloadLine[]): void {
    for (const [key, r] of [...this.rows]) {
      const l = lines.find((x) => x.key === key);
      if (l && partsOf(l) === r.parts) continue;
      r.row.remove();
      this.rows.delete(key);
    }
    lines.forEach((line, i) => {
      let r = this.rows.get(line.key);
      if (!r) {
        r = this.make(line);
        this.rows.set(line.key, r);
        const next = this.el.children[i];
        if (next) this.el.insertBefore(r.row, next); else this.el.append(r.row);
      }
      r.line = line;
      setText(r.text, line.text);
      r.bar?.set(line.progress ?? 0);
    });
    this.el.hidden = !lines.length;
  }

  private make(line: DownloadLine) {
    const text = h('span', null, line.text);
    const bar = line.progress === undefined ? null : new ProgressBar();
    const row = h('div.download-line', null, text, bar?.el);
    const r = { row, text, bar, parts: partsOf(line), line };
    if (line.stop) row.append(button('Stop', () => r.line.stop?.(), { title: 'Stop this download' }));
    if (line.open) row.append(button('Open it', () => r.line.open?.(), { title: 'Open this demo in place of the open one' }));
    if (line.choose) row.append(button('Choose...', () => r.line.choose?.(), { title: 'Say which download on the page is this demo' }));
    if (line.close) row.append(button('x', () => r.line.close?.(), { title: 'Close this line' }));
    return r;
  }
}
