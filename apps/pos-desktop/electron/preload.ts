import { contextBridge, ipcRenderer } from 'electron';
import { CHANNELS } from './contract';

/** Only these five questions reach the counter; the window has no other way out. */
contextBridge.exposeInMainWorld('counter', Object.fromEntries(CHANNELS.map((name) => [name, (...args: unknown[]) => ipcRenderer.invoke(`counter:${name}`, ...args)])));
