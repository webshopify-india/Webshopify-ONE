import { app, BrowserWindow, dialog, ipcMain, protocol, safeStorage, session, type IpcMainInvokeEvent } from 'electron';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { given, openCounter } from '../counter/counter';

/** The counter in Electron: serves the window from its own files and passes its questions on. */
// Under this name Windows keeps the program's shortcut and window together; the installer gives the same.
app.setAppUserModelId('in.webshopify.one.counter');
const dataDir = given('data');
if (dataDir) app.setPath('userData', path.resolve(dataDir));

const WINDOW_FILES = path.join(__dirname, '../window');
const ORIGIN = 'app://counter';
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ico': 'image/x-icon' };

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

/** The window's files, under a policy that lets it load nothing from anywhere else and run no script but its own. */
async function serve(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const name = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
  const file = path.resolve(WINDOW_FILES, name);
  if (url.host !== 'counter' || request.method !== 'GET' || !file.startsWith(WINDOW_FILES + path.sep)) return new Response(null, { status: 404 });
  try {
    const body = await readFile(file);
    const nonce = randomBytes(16).toString('base64');
    const html = name === 'index.html';
    return new Response(html ? body.toString().replaceAll('WSO_CSP_NONCE_PLACEHOLDER', nonce) : new Uint8Array(body), {
      headers: {
        'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
        // The files keep their names from one version to the next, and an update must show at once.
        'cache-control': 'no-store',
        ...(html ? { 'content-security-policy': `default-src 'none'; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'nonce-${nonce}'; font-src 'self'; img-src 'self' data:; base-uri 'self'; form-action 'none'` } : {}),
      },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}

async function start() {
  // Linux is for tests only, on machines without a keyring; on Windows the secret is sealed for this person on this computer.
  if (process.platform === 'linux') safeStorage.setUsePlainTextEncryption(true);
  const vault = safeStorage.isEncryptionAvailable() ? { seal: (text: string) => safeStorage.encryptString(text).toString('base64'), open: (sealed: string) => safeStorage.decryptString(Buffer.from(sealed, 'base64')) } : null;
  // An installer may bring the recogniser's files along; from the project's folder they are named at the start.
  const voiceFolder = app.isPackaged ? path.join(process.resourcesPath, 'voice') : given('voice');
  const counter = openCounter(app.getPath('userData'), {
    vault,
    askFolder: async () => {
      const chosen = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
      return chosen.canceled ? null : (chosen.filePaths[0] ?? null);
    },
    page: {
      print: () => new Promise((done) => BrowserWindow.getAllWindows()[0]?.webContents.print({ printBackground: false, pageSize: 'A4' }, (went) => done(went))),
      pdf: async (name) => {
        const window = BrowserWindow.getAllWindows()[0];
        if (!window) return false;
        const chosen = await dialog.showSaveDialog(window, { defaultPath: path.join(app.getPath('documents'), `${name}.pdf`), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
        if (chosen.canceled || !chosen.filePath) return false;
        await writeFile(chosen.filePath, await window.webContents.printToPDF({ printBackground: false, preferCSSPageSize: true, pageSize: 'A4' }));
        return true;
      },
    },
    voice: voiceFolder ? { folder: path.resolve(voiceFolder), program: path.join(__dirname, 'voice-program.cjs') } : null,
    version: app.isPackaged ? app.getVersion() : 'dev',
    // Installed, it has a few made-up goods to try it with until it joins a shop, and nobody sets its clock from outside.
    ...(app.isPackaged ? { demo: 100 } : { demo: Number(given('demo') ?? 0), clock: Number(given('clock') ?? 0) }),
  });
  app.on('will-quit', () => counter.close());

  protocol.handle('app', serve);
  // The microphone, for the counter's own window and only where it can find items by voice; nothing else, and never a camera.
  session.defaultSession.setPermissionRequestHandler((contents, permission, answer, details) => {
    const kinds = 'mediaTypes' in details ? details.mediaTypes : undefined;
    answer(permission === 'media' && counter.hears() && contents.getURL().startsWith(`${ORIGIN}/`) && kinds?.length === 1 && kinds[0] === 'audio');
  });
  for (const [name, answer] of Object.entries(counter.answers)) {
    ipcMain.handle(`counter:${name}`, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
      // The whole beginning of the address: Node gives no origin for a scheme of our own.
      if (!event.senderFrame?.url.startsWith(`${ORIGIN}/`)) throw new Error('asked from outside the counter');
      return answer(...args);
    });
  }

  const window = new BrowserWindow({
    width: 1366, height: 768, minWidth: 1024, minHeight: 640, show: false, autoHideMenuBar: true, backgroundColor: '#f8fafc',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  window.removeMenu();
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.once('ready-to-show', () => window.show());
  await window.loadURL(`${ORIGIN}/`);
}

// One counter, one program: a second start brings the first to the front.
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => BrowserWindow.getAllWindows()[0]?.focus());
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(start).catch((error) => {
    console.error(error);
    app.exit(1);
  });
}
