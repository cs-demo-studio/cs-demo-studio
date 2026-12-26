// Bridge between the app page and the program (folder pickers, version, updates, closing, reports).
// The page reads it as window.kzds (see src/app/desktop.ts).
const { contextBridge, ipcRenderer } = require('electron');

// What the page wants to do before the window closes. The answer is null when all of it worked,
// else the first reason why not.
const saves = [];
/** A reason in words. One that cannot be made into a text must not keep the answer back: without an
 *  answer the program closes after a moment and does not say that nothing was saved. */
const why = (reason) => { try { return String(reason?.message || reason); } catch { return ''; } };
ipcRenderer.on('kzds:save', async (_ev, id) => {
  const done = await Promise.allSettled(saves.map(async (save) => save()));
  const bad = done.find((r) => r.status === 'rejected');
  ipcRenderer.send('kzds:saved', id, bad ? why(bad.reason) : null);
});

contextBridge.exposeInMainWorld('kzds', {
  version: process.argv.find((a) => a.startsWith('--kzds-version='))?.slice(15) ?? '',
  pickFolder: (start) => ipcRenderer.invoke('kzds:pickFolder', start),
  pickFile: (filters) => ipcRenderer.invoke('kzds:pickFile', filters),
  checkForUpdates: () => ipcRenderer.invoke('kzds:checkForUpdates'),
  downloadUpdate: () => ipcRenderer.send('kzds:downloadUpdate'),
  installUpdate: () => ipcRenderer.send('kzds:installUpdate'),
  getSplash: () => ipcRenderer.invoke('kzds:getSplash'),
  setSplash: (on) => ipcRenderer.send('kzds:setSplash', on),
  getUpdateStatus: () => ipcRenderer.invoke('kzds:updateStatus'),
  onUpdate: (cb) => {
    const fn = (_ev, s) => cb(s);
    ipcRenderer.on('kzds:update', fn);
    return () => ipcRenderer.removeListener('kzds:update', fn);
  },
  openExternal: (url) => ipcRenderer.send('kzds:openExternal', url),
  onBeforeClose: (save) => { saves.push(save); ipcRenderer.send('kzds:wantsSave'); },
  setBusy: (busy) => ipcRenderer.send('kzds:busy', busy),
  getReport: (page) => ipcRenderer.invoke('kzds:report', page),
  openLogFolder: () => ipcRenderer.send('kzds:openLogFolder'),
});

// window.close() in a page ends the window without its "close" event, and so without saving; here
// it does what the X of the window does.
contextBridge.executeInMainWorld({
  func: (close) => { window.close = () => { close(); }; },
  args: [() => ipcRenderer.send('kzds:close')],
});
