// Opening a demo: read the file, parse it in the worker, find the server's own files (and fetch the
// missing ones), load the map, models and sounds.
// Optional parts (map, models, sound) that fail are reported in their areas; the demo still opens.
// Steps 1-4 can be cancelled (Cancel, or opening another demo). Steps 5-6 switch the one viewer
// over to the new demo, so they cannot be cancelled and run for one load at a time. No demo is
// opened while an export runs (a video, or demo files): it takes everything from the open demo.
import type { DemoEntry, GameAudioApi, MapModel } from '../contract/modules.ts';
import type { DemoTimeline } from '../contract/types.ts';
import { takeDamaged } from '../core/damaged.ts';
import { demoIdOf } from '../core/demoid.ts';
import { SIDECAR_BYTES } from '../core/sidecar.ts';
import { LoadingDialog } from '../ui/loading.ts';
import { errorText, formatBytes } from '../ui/dom.ts';
import { messageBox } from '../ui/widgets.ts';
import type { StudioApp } from './app.ts';
import { DEMO_GONE, downloadDemo, fetchDemoSidecar } from './api.ts';
import { loadModule } from './modules.ts';
import { demoAt } from './sample.ts';
import { readInterp } from './netcvars.ts';
import { dropDamaged, prepareServerFiles, reportNote, settleReport, type ServerFilesReport } from './serverfiles.ts';

/** sidecar: a "<name>.studio.json" dropped together with the demo file. */
export type DemoSource = { kind: 'server'; entry: DemoEntry } | { kind: 'file'; file: File; sidecar?: File };

/** What a file is that does not start like a demo of Counter-Strike 1.6. */
function whatItIs(bytes: Uint8Array): string {
  const start = String.fromCharCode(...bytes.subarray(0, 8));
  if (!start) return 'is empty.';
  if (/^(?:HL2DEMO|PBDEMS2)/.test(start)) return 'is a demo of a newer Counter-Strike (Source, CS:GO or CS2). The program opens demos of Counter-Strike 1.6.';
  if (/^(?:PK\x03\x04|Rar!|7z\xbc\xaf|BZh|\x1f\x8b|\xfd7zXZ)/.test(start)) return 'is a packed file. Unpack it first, then open the .dem that is in it.';
  return 'is not a demo of Counter-Strike 1.6.';
}

/** The edits file next to the demo, as JSON (null when there is none or it cannot be read). */
async function readSidecar(src: DemoSource): Promise<unknown> {
  try {
    if (src.kind === 'server') return await fetchDemoSidecar(src.entry.path);
    if (!src.sidecar) return null;
    if (src.sidecar.size > SIDECAR_BYTES) throw new Error('it is too large');
    return JSON.parse(await src.sidecar.text());
  } catch (err) {
    console.warn('[studio] the edits file next to the demo could not be read', err);
    return null;
  }
}

/** A demo that was dropped or picked. */
async function readDropped(file: File): Promise<Uint8Array> {
  try {
    return new Uint8Array(await file.arrayBuffer());
  } catch (err) {
    console.warn('[studio] the demo file cannot be read', err);
    // (the page keeps the place of the file, not the file: it can have been moved, or written to by the game)
    throw new Error((err as Error)?.name === 'NotFoundError' ? DEMO_GONE : 'The demo file has changed or cannot be read. Open it again with "Open Demo...".');
  }
}

/** How opening a demo ended. `cancelled`: the person pressed Cancel, or another demo took its place. */
export type OpenResult = 'open' | 'cancelled' | 'failed';

let current: { cancel: () => void } | null = null;
/** The window of the last demo that could not be opened, while it is still there. */
let lastError: LoadingDialog | null = null;
/** "Wait for the export to finish.", while it is there. */
let waitBox: Promise<unknown> | null = null;
/** Windows about the open demo that close when another one begins to open. */
const aboutOpenDemo = new Set<() => void>();
/** Resolves when the load that is switching the viewer over (steps 5-6) has finished. */
let switching: Promise<void> = Promise.resolve();

/** A demo is being opened right now. */
export function demoIsLoading(): boolean { return current !== null; }

/** `close` is called when a demo begins to open, also when it is the same one again. Answers what takes
 *  that back. */
export function whenDemoOpens(close: () => void): () => void {
  aboutOpenDemo.add(close);
  return () => { aboutOpenDemo.delete(close); };
}

/** The open demo waits while another one is being picked (the Open Demo window is there), and goes on when
 *  none was. */
export function waitWhilePicking(app: Pick<StudioApp, 'state' | 'play' | 'pause'>): { onShown: () => void; onClosed: (chosen: boolean) => void } {
  let wasPlaying = false;
  return {
    onShown: () => { wasPlaying = app.state.playing; app.pause(); },
    onClosed: (chosen) => { if (wasPlaying && !chosen) app.play(); wasPlaying = false; },
  };
}

/** Wait until no other load is in steps 5-6; call the returned function when done. */
async function viewerTurn(): Promise<() => void> {
  const prev = switching;
  let release!: () => void;
  switching = new Promise<void>((r) => { release = r; });
  await prev;
  return release;
}

/** An export needs the open demo to the end. One window says so, however many demos were dropped. */
function sayWait(): 'failed' {
  waitBox ??= messageBox('Open Demo', 'Wait for the export to finish.').finally(() => { waitBox = null; });
  return 'failed';
}

/** Whether an export is running: a video (from the sound mix to the last frame), or demo files. */
async function exportBusy(app: StudioApp): Promise<boolean> {
  if (app.exporting()) return true;
  try {
    // the module instance the Highlights panel exports with
    const exporter = await import('../clips/exporter.ts');
    return exporter.exportRunning();
  } catch {
    return false; // the Highlights module did not load, so nothing can be exporting
  }
}

/** The open demo as something openDemo can open again; null when none is open or the demo list no
 *  longer has it. */
export async function sourceOfOpen(app: StudioApp): Promise<DemoSource | null> {
  if (app.demoFile) return { kind: 'file', file: app.demoFile };
  const path = app.timeline ? app.state.demoPath : null;
  if (!path) return null;
  const entry = await demoAt(app.api, path);
  return entry && { kind: 'server', entry };
}

/** Loads the open demo once more. Its edits are saved and come back with it. */
export async function reopenDemo(app: StudioApp): Promise<OpenResult> {
  try {
    const src = await sourceOfOpen(app);
    if (src) return await openDemo(app, src);
  } catch (err) {
    console.warn('[studio] the demo could not be found again', err);
  }
  void messageBox('Open Demo', DEMO_GONE);
  return 'failed';
}

/** Opens a demo in place of the open one. `signal` cancels it like the window's Cancel button. */
export async function openDemo(app: StudioApp, src: DemoSource, signal?: AbortSignal): Promise<OpenResult> {
  if (await exportBusy(app)) return sayWait();
  if (signal?.aborted) return 'cancelled';
  for (const close of [...aboutOpenDemo]) close();
  current?.cancel();
  lastError?.close();
  lastError = null;
  // the open demo would go on playing behind the window
  app.pause();
  const name = src.kind === 'server' ? src.entry.name : src.file.name;
  const abort = new AbortController();
  let cancelled = false;
  let committed = false;
  const dlg = new LoadingDialog(`Loading ${name}`, () => job.cancel());
  const job = {
    cancel: () => {
      // in steps 5-6 the load finishes; a newer load waits for it and then replaces it
      if (committed) return;
      cancelled = true;
      abort.abort();
      dlg.close();
    },
  };
  current = job;
  signal?.addEventListener('abort', job.cancel, { once: true });
  dlg.open();
  const STEPS = 6;
  const t0 = performance.now();

  let map: MapModel | null = null;
  try {
    // 1. the demo file
    let bytes: Uint8Array;
    if (src.kind === 'server') {
      dlg.set(`Reading the demo file (${formatBytes(src.entry.size)})...`, 0, 1, STEPS);
      bytes = await downloadDemo(src.entry.path, (n, total) => dlg.set(`Reading the demo file (${formatBytes(total)})...`, n / total, 1, STEPS), abort.signal);
    } else {
      dlg.set(`Reading ${name}...`, null, 1, STEPS);
      bytes = await readDropped(src.file);
    }
    if (cancelled) return 'cancelled';
    // only the magic here: a file that starts right but is too short is a cut-off demo (the parser says so)
    if (String.fromCharCode(...bytes.subarray(0, 6)) !== 'HLDEMO') throw new Error(`${name} ${whatItIs(bytes)}`);
    // what its saved edits are kept under: taken now, the bytes go to the worker next
    const demoId = await demoIdOf(bytes).catch((err: unknown) => { console.warn('[studio] the demo has no key; its edits are kept under its name', err); return null; });

    // 2. parse
    dlg.set('Parsing the demo...', 0, 2, STEPS);
    let demoMod;
    try {
      demoMod = await loadModule('demo');
    } catch (err) {
      throw new Error(`The demo cannot be read: ${errorText(err)}`);
    }
    const tl: DemoTimeline = await demoMod.parseDemoInWorker(bytes, {
      fileName: name,
      onProgress: (f) => { if (!cancelled) dlg.set('Parsing the demo...', f, 2, STEPS); },
      signal: abort.signal,
    });
    if (cancelled) return 'cancelled';
    console.info(`[studio] parsed ${name} in ${((performance.now() - t0) / 1000).toFixed(1)} s: map ${tl.info.mapName}, ` +
      `${tl.players.length} players, ${tl.rounds.length} rounds, ${tl.kills.length} kills, ${((tl.info.recordedEnd ?? tl.info.endTime) - tl.info.startTime).toFixed(0)} s` +
      `${tl.info.cutOff ? ', cut off' : ''}${tl.info.skippedBytes ? `, ${tl.info.skippedBytes} damaged bytes skipped` : ''}`);

    // other players are drawn as far behind as the viewer's own game draws them
    tl.setInterp?.(await readInterp(app.fs));

    // 3. the server's own files: found in the game folders, or fetched from the address in the demo
    // (without the game every file is missing, and most of them are the game's own)
    const skip = new AbortController(), noGame = !!app.problems.game;
    let serverFiles: ServerFilesReport = noGame ? { address: '', missing: [], fetched: [] } : await prepareServerFiles(tl, (text, f) => { if (!cancelled) dlg.set(text, f, 3, STEPS); }, abort.signal, {
      skip: skip.signal,
      fetching: (on) => dlg.offerSkip(on ? "Open the demo now. The game's own files stand in for the ones that are missing." : null, () => skip.abort()),
    });
    if (cancelled) return 'cancelled';
    // files that were not there for an earlier demo are asked for again
    await app.fs.forgetMissing?.();

    // 4. map
    let mapProblem: string | null = null;
    /** Files that turned out to be damaged. The fetched ones (`gone`) are deleted and are missing again. */
    const damaged: string[] = [], gone: string[] = [];
    const checkDamaged = async (): Promise<void> => {
      const found = takeDamaged(), r = await dropDamaged(tl, serverFiles, found);
      damaged.push(...found);
      gone.push(...r.gone);
      serverFiles = r.report;
      if (r.gone.length) await app.fs.forgetMissing?.(r.gone);
    };
    /** Why the map is not shown, and what to do about it. */
    const mapText = (): string | null => {
      const file = damaged.find((f) => /^maps\/.*\.bsp$/.test(f));
      if (!file) return mapProblem;
      const why = !gone.includes(file) ? `its file in the game folder is damaged. Put a good copy of ${file} there.`
        : serverFiles.address && serverFiles.missing.some((f) => f.path === file) ? `its file was damaged. Click "${reportNote(serverFiles)}" at the top and press "Try again" to get it once more.`
          : 'its file was damaged, and the demo names no address to get another one from.';
      return `Map ${tl.info.mapName} not shown: ${why}`;
    };
    takeDamaged(); // (noted for the demo before)
    dlg.set(`Loading the map ${tl.info.mapName}...`, 0, 4, STEPS);
    try {
      const mapMod = await loadModule('map');
      // lights the server has switched off stay dark: the patterns the demo starts with
      const lightStyles = new Map<number, string>();
      for (const s of tl.lightStyles ?? []) if (!lightStyles.has(s.style)) lightStyles.set(s.style, s.pattern);
      map = await mapMod.loadMap(app.fs, tl.info.mapName, (f) => { if (!cancelled) dlg.set(`Loading the map ${tl.info.mapName}...`, f, 4, STEPS); }, { lightStyles });
    } catch (err) {
      mapProblem = `Map ${tl.info.mapName} not shown: ${errorText(err)}`;
    }
    if (cancelled) { map?.dispose(); return 'cancelled'; }
    await checkDamaged();
    const mapStats = (map as (MapModel & { stats?: { missingTextures?: string[] } }) | null)?.stats;
    serverFiles = settleReport(serverFiles, { loaded: !!map, missingTextures: mapStats?.missingTextures?.length ?? 0 });
    if (mapProblem) dlg.warn(app.problems.game ?? mapText()!);
    // what was moving when the recording stopped goes on through this map
    tl.playOn?.(map);
    const sidecar = await readSidecar(src);
    if (cancelled) { map?.dispose(); return 'cancelled'; }

    // 5. switch the viewer over and preload the models (no Cancel from here on)
    const release = await viewerTurn();
    try {
      // (the next export of the render queue may have begun meanwhile)
      const busy = await exportBusy(app);
      if (cancelled || busy) {
        map?.dispose();
        dlg.close();
        return cancelled ? 'cancelled' : sayWait();
      }
      committed = true;
      dlg.lockCancel();
      app.closeDemo();
      app.problems.map = mapText();
      dlg.set('Loading player and weapon models...', null, 5, STEPS);
      try {
        app.viewer.setMap(map);
        await app.viewer.setTimeline(tl);
      } catch (err) {
        app.problems.models = `Models could not be loaded: ${errorText(err)}`;
        dlg.warn(app.problems.models);
      }

      // 6. sounds
      let audio: GameAudioApi | null = null;
      dlg.set('Loading sounds...', 0, 6, STEPS);
      try {
        const audioMod = await loadModule('audio');
        audio = new audioMod.GameAudio(app.fs, tl, map);
        await audio.preload((f) => dlg.set('Loading sounds...', f, 6, STEPS));
      } catch (err) {
        audio = null;
        app.problems.audio = `No game sound: ${errorText(err)}`;
      }

      await checkDamaged();
      app.problems.map = mapText();
      const demoPath = src.kind === 'server' ? src.entry.path : src.file.name;
      app.demoFile = src.kind === 'file' ? src.file : null;
      app.demoSidecar = sidecar;
      app.serverFiles = serverFiles;
      app.setDemo(tl, map, audio, demoPath, demoId);
    } finally {
      release();
    }
    dlg.close();
    console.info(`[studio] ${name} ready in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    return 'open';
  } catch (err) {
    if (!committed && (cancelled || (err as Error)?.name === 'AbortError')) return 'cancelled';
    console.error('[studio] opening the demo failed', err);
    dlg.fail(errorText(err));
    lastError = dlg;
    if (committed) { try { app.viewer.setMap(null); } catch { /* already failing */ } }
    map?.dispose();
    return 'failed';
  } finally {
    signal?.removeEventListener('abort', job.cancel);
    if (current === job) current = null;
  }
}
