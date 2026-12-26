// The text of "Report a problem..." in Settings, and the lines every log starts with: what the
// program, Windows and the graphics card are. It is made to be read by the person before it is sent.
import os from 'node:os';

export interface ProgramFacts {
  name: string;
  version: string;
  kind: 'installed' | 'portable copy' | 'from source' | 'test run';
}

/** The lines about the program and the PC. */
export function programLines(p: ProgramFacts): string[] {
  const build = os.release();
  // Windows 11 still calls itself "Windows 10" in some places; its build numbers begin at 22000
  const windows = Number(build.split('.')[2]) >= 22000 ? os.version().replace('Windows 10', 'Windows 11') : os.version();
  const cpu = os.cpus()[0]?.model.replace(/\s+/g, ' ').trim();
  return [
    `${p.name} ${p.version} (${p.kind})`,
    `Windows: ${windows} ${build}, ${os.arch()}`,
    `Memory: ${(os.totalmem() / 1024 ** 3).toFixed(1)} GB (${(os.freemem() / 1024 ** 3).toFixed(1)} GB free)`,
    `Processor: ${cpu ? `${cpu}, ` : ''}${os.availableParallelism()} threads`,
  ];
}

/** Always there on Windows, next to the real card or alone when there is no driver for one. */
const SOFTWARE_CARD = 0x1414;
const FEATURES = ['webgl', 'gpu_compositing', 'rasterization', 'video_encode', 'video_decode'];

/** The lines about the graphics card, from Electron's app.getGPUInfo('basic') and
 *  app.getGPUFeatureStatus(). Both are taken as they come: a missing part is left out. */
export function graphicsLines(info: unknown, features: unknown): string[] {
  const devices = (info as { gpuDevice?: unknown } | null)?.gpuDevice;
  type Card = { vendorId?: number; deviceId?: number; deviceString?: string; driverVersion?: string };
  const all = (Array.isArray(devices) ? devices : []).filter((d): d is Card => !!d && typeof d === 'object');
  const real = all.filter((d) => d.vendorId !== SOFTWARE_CARD);
  const hex = (n: unknown) => `0x${Number(n ?? 0).toString(16)}`;
  const cards = (real.length ? real : all).map((d) => {
    const name = d.deviceString?.trim() || `vendor ${hex(d.vendorId)}, device ${hex(d.deviceId)}`;
    return d.driverVersion ? `${name}, driver ${d.driverVersion}` : name;
  });
  const f = features && typeof features === 'object' ? features as Record<string, unknown> : {};
  const known = FEATURES.filter((k) => typeof f[k] === 'string').map((k) => `${k} ${String(f[k])}`);
  return [
    `Graphics card: ${cards.length ? cards.join('; ') : 'not known'}`,
    ...(known.length ? [`Graphics features: ${known.join(', ')}`] : []),
  ];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Folders below C:\Users that belong to nobody. */
const SHARED = /^(public|default|default user|all users|<user>)$/i;

/** Takes the Windows user name out of the paths in a text: the folder below C:\Users whatever its
 *  name is (also the short form ADMINI~1), and the user's own name as a folder anywhere else. */
export function userNameFilter(home = os.homedir(), user = userName()): (text: string) => string {
  const slash = String.raw`(?:[\\/]|%5C|%2F)`;
  const users = `${slash}(?:Users|Documents and Settings)${slash}+`;
  const hide = (all: string, start: string, name: string) => (SHARED.test(name) ? all : `${start}<user>`);
  // the whole folder name, which can have spaces in it
  const folder = new RegExp(`(${users})([^\\\\/:*?"<>|\\r\\n%]+)(?=${slash})`, 'gi');
  // a path that ends with it: up to the next space
  const last = new RegExp(`(${users})([^\\\\/:*?"<>|\\s%]+)`, 'gi');
  const names = new Set([home.split(/[\\/]/).filter(Boolean).pop() ?? '', user].filter((n) => n && !SHARED.test(n)));
  for (const n of [...names]) try { names.add(encodeURIComponent(n)); } catch { /* a name with half a character in it */ }
  const own = [...names].map((n) => new RegExp(`(${slash})${escape(n)}(?=${slash}|["'\`<>|:*?,;()\\[\\]\\s]|$)`, 'gim'));
  return (text) => {
    let t = text.replace(folder, hide);
    for (const re of own) t = t.replace(re, '$1<user>');
    return t.replace(last, hide);
  };
}

function userName(): string {
  try { return os.userInfo().username; } catch { return ''; }
}

/** What the page knows about itself, as a few short lines. */
function pageLines(page: unknown): string[] {
  return (Array.isArray(page) ? page : []).filter((l): l is string => typeof l === 'string' && !!l.trim())
    .slice(0, 20).map((l) => l.replace(/\s+/g, ' ').trim().slice(0, 300));
}

/** How many lines of the log a report ends with, and how much of a long one is shown. */
export const REPORT_LINES = 60;
const REPORT_LINE_CHARS = 500;

export function reportText(about: string[], page: unknown, log: string[], hideUserName = userNameFilter()): string {
  const lines = log.slice(-REPORT_LINES).map((l) => (l.length > REPORT_LINE_CHARS ? `${l.slice(0, REPORT_LINE_CHARS)}...` : l));
  return hideUserName([...about, ...pageLines(page), '', `Last ${lines.length} lines of the log:`, ...lines].join('\n'));
}
