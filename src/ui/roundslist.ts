// "Rounds" box: every round with score, winner, reason and the watched player's kills.
import type { StudioApp } from '../app/app.ts';
import type { RoundInfo } from '../contract/types.ts';
import { jumpToRound } from '../app/nav.ts';
import { killLabel } from '../app/stats.ts';
import { formatClock } from '../core/goldsrc.ts';
import { h } from './dom.ts';
import { gameStrings, localize } from './gameres.ts';
import { badge } from './roundkills.ts';
import { ListView } from './widgets.ts';

/** How a round ended, short enough for the list. The game's own sentence, "Counter-Terrorists Win!", is in the
 *  tooltip. */
const RESULTS: Record<string, string> = {
  '#Terrorists_Win': 'Terrorists win', '#Target_Bombed': 'Bombed', '#Hostages_Not_Rescued': 'Not rescued',
  '#VIP_Assassinated': 'VIP killed', '#VIP_Not_Escaped': 'VIP stopped', '#Terrorists_Escaped': 'Ts escaped',
  '#CTs_Win': 'CTs win', '#Bomb_Defused': 'Bomb defused', '#Target_Saved': 'Target saved', '#All_Hostages_Rescued': 'All rescued',
  '#VIP_Escaped': 'VIP escaped', '#CTs_PreventEscape': 'No escape', '#Escaping_Terrorists_Neutralized': 'No escape',
  '#Terrorists_Not_Escaped': 'No escape', '#Round_Draw': 'Draw', '#Game_will_restart_in': 'Game restart',
};

export function roundName(r: RoundInfo): string {
  return r.warmup || !r.liveNumber ? 'warmup' : String(r.liveNumber);
}

export class RoundsList {
  readonly el: HTMLElement;
  private app: StudioApp;
  private list: ListView<RoundInfo>;
  private strings: Map<string, string> | null = null;
  private key = '';
  private cur = -2;
  private kills = new Map<number, { n: number; hs: number }>();

  constructor(app: StudioApp) {
    this.app = app;
    this.list = new ListView<RoundInfo>([
      { key: 'n', title: 'Round', width: 50, value: (r) => (r.warmup || !r.liveNumber ? 'W' : String(r.liveNumber)), sort: (r) => r.number,
        title_: (r) => (r.warmup || !r.liveNumber ? 'Warmup or knife round (before the match went live)' : '') },
      {
        key: 'score', title: 'T : CT', width: 50, align: 'center',
        value: (r) => (r.warmup ? '' : h('span', null, h('span.team-t', null, String(r.scoreT)), ' : ', h('span.team-ct', null, String(r.scoreCT)))),
      },
      {
        key: 'reason', title: 'Result',
        value: (r) => {
          const text = RESULTS[r.reason] ?? this.reason(r);
          return r.winner ? h('span', { class: r.winner === 'T' ? 'team-t' : r.winner === 'CT' ? 'team-ct' : null }, text) : h('span.vg-label-dim', null, text || 'no result');
        },
        title_: (r) => this.reasonTitle(r),
      },
      {
        key: 'k', title: 'Kills', width: 58, align: 'right',
        value: (r) => {
          const k = this.kills.get(r.number);
          if (!k || !k.n) return '';
          const b = badge(killLabel(k.n));
          return b ? h('span', null, String(k.n), ' ', b) : String(k.n);
        },
        title_: (r) => {
          const k = this.kills.get(r.number);
          return k && k.n ? `${k.n} kill${k.n > 1 ? 's' : ''}, ${k.hs} headshot${k.hs === 1 ? '' : 's'} by the watched player` : '';
        },
        sort: (r) => this.kills.get(r.number)?.n ?? 0,
      },
    ], {
      onSelect: (r) => { if (r) jumpToRound(app, r.number); },
      rowClass: (r) => (r.warmup ? 'is-dim' : ''),
      emptyText: 'No demo open.',
      sortKey: 'n',
    });
    this.list.el.classList.add('rounds-list');
    this.el = h('div.rounds', null, this.list.el);
    gameStrings(app.fs).then((m) => { this.strings = m; this.key = ''; this.refresh(); }, () => {});
    app.on('timeline', () => this.refresh());
    app.on('state', () => this.refresh());
    app.on('tick', () => this.follow());
  }

  private reason(r: RoundInfo): string {
    if (!r.reason) return '';
    return localize(this.strings, r.reason);
  }

  private reasonTitle(r: RoundInfo): string {
    const said = this.reason(r);
    const parts = [`${said}${said ? (/[.!?]$/.test(said) ? ' ' : '. ') : ''}Round ${roundName(r)} (${r.number} in the demo)`];
    parts.push(`length ${formatClock(r.endTime - r.freezeEndTime)}`);
    if (r.bombPlantTime !== null) parts.push(`bomb planted at ${formatClock(r.bombPlantTime - r.freezeEndTime)}`);
    return parts.join(', ');
  }

  private refresh(): void {
    const app = this.app, tl = app.timeline, st = app.stats;
    const key = `${tl ? tl.info.fileName + tl.info.endTime : ''}|${app.state.watched}|${!!this.strings}`;
    if (key === this.key) return;
    this.key = key;
    this.cur = -2;
    this.kills.clear();
    if (!tl || !st) { this.list.setRows([]); return; }
    for (const r of st.rounds) {
      const ks = st.killsInRound(app.state.watched, r.number);
      this.kills.set(r.number, { n: ks.length, hs: ks.filter((k) => k.headshot).length });
    }
    this.list.setRows(st.rounds);
  }

  private follow(): void {
    const st = this.app.stats;
    if (!st || this.app.state.screen !== 'clips') return;
    const r = st.roundAt(this.app.shownTime());
    const n = r ? r.number : -1;
    if (n === this.cur) return;
    this.cur = n;
    this.list.highlight((row) => row.number === n);
  }
}
