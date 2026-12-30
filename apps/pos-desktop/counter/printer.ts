import { open } from 'node:fs/promises';
import { connect } from 'node:net';

/** Where receipts go. The one place that knows how a printer is reached (ADR-002); a Windows printer queue comes here. */
export interface Printer {
  /** Resolves when every byte was handed over, which is not yet a printed receipt: no paper is not noticed here. Rejects when it was not. */
  send(bytes: Uint8Array): Promise<void>;
}

const PATIENCE_MS = 5_000;

/** A printer on the network, port 9100 unless another is named. */
function overNetwork(host: string, port: number): Printer {
  return {
    send: (bytes) =>
      new Promise((resolve, reject) => {
        const socket = connect({ host, port });
        // Switched off or out of paper, some printers neither refuse nor read.
        // One that has read all and only keeps the line open has the receipt.
        socket.setTimeout(PATIENCE_MS, () => (socket.writableFinished ? socket.destroy() : socket.destroy(new Error('the printer does not answer'))));
        socket.once('error', reject);
        socket.once('connect', () => socket.end(bytes));
        socket.once('close', (failed) => (failed ? undefined : resolve()));
        socket.resume();
      }),
  };
}

/** A device file (`/dev/usb/lp0`) or, for tests, any file: receipts one after the other. */
function toFile(path: string): Printer {
  return {
    async send(bytes) {
      const file = await open(path, 'a');
      try {
        await file.writeFile(bytes);
      } finally {
        await file.close();
      }
    },
  };
}

/** `tcp:192.168.1.50`, `tcp:192.168.1.50:9100` or `file:/dev/usb/lp0`; one receipt at a time. */
export function printerAt(address: string): Printer {
  const [, kind, rest] = /^(tcp|file):(.+)$/.exec(address) ?? [];
  let printer: Printer;
  if (kind === 'file') printer = toFile(rest);
  else {
    const [, host, port] = /^([^:]+)(?::(\d{1,5}))?$/.exec(rest ?? '') ?? [];
    if (kind !== 'tcp' || !host) throw new Error(`not a printer: ${address}`);
    printer = overNetwork(host, Number(port ?? 9100));
  }
  let last: Promise<unknown> = Promise.resolve();
  return {
    send(bytes) {
      const mine = last.then(() => printer.send(bytes));
      last = mine.catch(() => undefined);
      return mine;
    },
  };
}
