import type { CounterHello } from '@webshopify-one/contracts';
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import path from 'node:path';

/** Locks a secret away so that a copy of the file is of no use on another computer or to another person (Windows: DPAPI). */
export interface Vault {
  seal(text: string): string;
  open(sealed: string): string;
}

/** Which shop's counter this is, beside the stores of bills: the store that belongs to it is found by its id. */
export interface Account {
  server: string;
  terminalId: string;
  /** Sealed: what this counter proves itself with. */
  token: string;
  key: string;
  /** The shop's second place for bills the cloud does not have yet (ADR-028). */
  copyTo?: string;
  /** The cloud has said that this counter was removed: it makes no more bills. */
  removed?: boolean;
  /** Sealed: who may stand here, with the hashes of their PINs. They are not in `hello` on the disk. */
  people?: string;
  /** What the cloud last said of the shop; null until it has said it once. */
  hello: CounterHello | null;
}

const fileIn = (folder: string) => path.join(folder, 'account.json');

export function readAccount(folder: string): Account | null {
  return existsSync(fileIn(folder)) ? (JSON.parse(readFileSync(fileIn(folder), 'utf8')) as Account) : null;
}

/** Whole or not at all, and on the disk before it is said to be kept: the code that made it works only once. */
export function writeAccount(folder: string, account: Account): void {
  const beside = `${fileIn(folder)}.new`;
  const file = openSync(beside, 'w', 0o600);
  try {
    writeSync(file, JSON.stringify(account));
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
  renameSync(beside, fileIn(folder));
}
