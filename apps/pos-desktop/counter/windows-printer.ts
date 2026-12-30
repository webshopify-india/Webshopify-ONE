import { setTimeout as pause } from 'node:timers/promises';
import type { Printer } from './printer';

/**
 * A printer installed in Windows, however it is connected. The receipt goes into its queue as it is, past what the
 * driver would draw, so that knife, drawer and the printer's own letters work (ADR-025). Windows then says what became
 * of it: only a receipt that has left the queue went to the printer.
 */
const PATIENCE_MS = 5_000;
/** A long picture on a slow line: as long as Windows says it is printing and names no trouble. */
const PRINTING_MS = 30_000;

const LOCAL_AND_CONNECTED = 2 | 4;
const DRIVER_IS_XPS = 2;
const DELETE_JOB = 5;
const STATUS = { error: 0x2, deleting: 0x4, printing: 0x10, offline: 0x20, noPaper: 0x40, printed: 0x80, deleted: 0x100, blocked: 0x200, needsPerson: 0x400, complete: 0x1000 };
const TROUBLE = STATUS.error | STATUS.offline | STATUS.noPaper | STATUS.blocked | STATUS.needsPerson;

type Handle = bigint;
type Spooler = Awaited<ReturnType<typeof load>>;
let loaded: ReturnType<typeof load> | null = null;
const spooler = () => (loaded ??= load());

/** Windows' own functions. None of them runs on the thread that answers the window: Microsoft warns that they may take long. */
async function load() {
  const { default: koffi } = await import('koffi');
  const dll = koffi.load('winspool.drv');
  const text = 'const char16_t *';
  const job = koffi.struct('JOB_INFO_1W', { JobId: 'uint32_t', pPrinterName: text, pMachineName: text, pUserName: text, pDocument: text, pDatatype: text, pStatus: text, Status: 'uint32_t', Priority: 'uint32_t', Position: 'uint32_t', TotalPages: 'uint32_t', PagesPrinted: 'uint32_t', Submitted: koffi.array('uint16_t', 8) });
  const printer = koffi.struct('PRINTER_INFO_4W', { pPrinterName: text, pServerName: text, Attributes: 'uint32_t' });
  const driver = koffi.struct('DRIVER_INFO_8W', {
    cVersion: 'uint32_t', pName: text, pEnvironment: text, pDriverPath: text, pDataFile: text, pConfigFile: text, pHelpFile: text, pDependentFiles: text, pMonitorName: text, pDefaultDataType: text, pszzPreviousNames: text,
    ftDriverDate: koffi.array('uint32_t', 2), dwlDriverVersion: 'uint64_t', pszMfgName: text, pszOEMUrl: text, pszHardwareID: text, pszProvider: text, pszPrintProcessor: text, pszVendorSetup: text, pszzColorProfiles: text, pszInfPath: text,
    dwPrinterDriverAttributes: 'uint32_t', pszzCoreDriverDependencies: text, ftMinInboxDriverVerDate: koffi.array('uint32_t', 2), dwlMinInboxDriverVerVersion: 'uint64_t',
  });
  koffi.struct('DOC_INFO_1W', { pDocName: text, pOutputFile: text, pDatatype: text });

  const call = (declaration: string) => {
    const fn = dll.func(declaration);
    return (...args: unknown[]) => new Promise<number>((resolve, reject) => fn.async(...args, (error: Error | null, result: number) => (error ? reject(error) : resolve(result))));
  };
  const enumPrinters = call('int EnumPrintersW(uint32_t flags, const char16_t *name, uint32_t level, void *out, uint32_t size, _Out_ uint32_t *needed, _Out_ uint32_t *count)');
  const enumJobs = call('int EnumJobsW(void *printer, uint32_t first, uint32_t most, uint32_t level, void *out, uint32_t size, _Out_ uint32_t *needed, _Out_ uint32_t *count)');
  const getDriver = call('int GetPrinterDriverW(void *printer, const char16_t *environment, uint32_t level, void *out, uint32_t size, _Out_ uint32_t *needed)');

  /** Asks how much room an answer needs, then asks again with that room. It may have grown in between. */
  async function answer<T>(what: string, ask: (out: bigint | null, size: number, needed: number[], count: number[]) => Promise<number>, read: (out: bigint, count: number) => T): Promise<T> {
    let [out, size]: [bigint | null, number] = [null, 0];
    try {
      for (let i = 0; i < 5; i++) {
        const [needed, count] = [[0], [0]];
        if (await ask(out, size, needed, count)) return read(out ?? 0n, count[0]);
        if (needed[0] <= size) break;
        if (out !== null) koffi.free(out);
        [out, size] = [koffi.alloc('uint8_t', needed[0]) as bigint, needed[0]];
      }
      throw new Error(`Windows does not say: ${what}`);
    } finally {
      if (out !== null) koffi.free(out);
    }
  }

  return {
    open: call('int OpenPrinterW(const char16_t *name, _Out_ void **printer, void *defaults)'),
    close: call('int ClosePrinter(void *printer)'),
    startDoc: call('uint32_t StartDocPrinterW(void *printer, uint32_t level, const DOC_INFO_1W *doc)'),
    startPage: call('int StartPagePrinter(void *printer)'),
    write: call('int WritePrinter(void *printer, const uint8_t *bytes, uint32_t count, _Out_ uint32_t *written)'),
    endPage: call('int EndPagePrinter(void *printer)'),
    endDoc: call('int EndDocPrinter(void *printer)'),
    setJob: call('int SetJobW(void *printer, uint32_t job, uint32_t level, void *info, uint32_t command)'),
    printers: () =>
      answer('the printers', (out, size, needed, count) => enumPrinters(LOCAL_AND_CONNECTED, null, 4, out, size, needed, count), (out, n) => (n === 0 ? [] : (koffi.decode(out, printer, n) as Array<{ pPrinterName: string }>).map((p) => p.pPrinterName))),
    /** The state of one job; null once it has left the queue. */
    job: (handle: Handle, id: number) =>
      answer('the queue', (out, size, needed, count) => enumJobs(handle, 0, 1_000, 1, out, size, needed, count), (out, n) => (n === 0 ? null : ((koffi.decode(out, job, n) as Array<{ JobId: number; Status: number }>).find((j) => j.JobId === id)?.Status ?? null))),
    isXps: (handle: Handle) =>
      answer('the driver', (out, size, needed) => getDriver(handle, null, 8, out, size, needed), (out) => ((koffi.decode(out, driver) as { dwPrinterDriverAttributes: number }).dwPrinterDriverAttributes & DRIVER_IS_XPS) !== 0),
  };
}

/** The names of the printers this Windows knows; null where there is no Windows. */
export async function installedPrinters(): Promise<string[] | null> {
  return process.platform === 'win32' ? (await (await spooler()).printers()).sort((a, b) => a.localeCompare(b)) : null;
}

export function windowsPrinter(name: string): Printer {
  return {
    async send(bytes) {
      if (process.platform !== 'win32') throw new Error('this is not Windows');
      const w = await spooler();
      const out: [Handle | null] = [null];
      if (!(await w.open(name, out, null)) || out[0] === null) throw new Error(`Windows knows no printer ${name}`);
      const handle = out[0];
      try {
        const id = await hand(w, handle, bytes);
        await gone(w, handle, id);
      } finally {
        await w.close(handle);
      }
    },
  };
}

/** Into the queue, as one job. */
async function hand(w: Spooler, handle: Handle, bytes: Uint8Array): Promise<number> {
  // Drivers of the newer kind drop what is called RAW (Microsoft KB 2779300).
  const id = await w.startDoc(handle, 1, { pDocName: 'Webshopify One', pOutputFile: null, pDatatype: (await w.isXps(handle)) ? 'XPS_PASS' : 'RAW' });
  if (id === 0) throw new Error('Windows did not take the receipt');
  let whole = false;
  try {
    if (await w.startPage(handle)) {
      const written = [0];
      whole = (await w.write(handle, bytes, bytes.length, written)) !== 0 && written[0] === bytes.length;
      whole = (await w.endPage(handle)) !== 0 && whole;
    }
    if (!whole) await w.setJob(handle, id, 0, null, DELETE_JOB);
  } finally {
    whole = (await w.endDoc(handle)) !== 0 && whole;
  }
  if (!whole) throw new Error('Windows took only a part of the receipt');
  return id;
}

/** Waits until the job has left the queue. One that stays is taken out: it must not come later, beside the receipt F9 brings. */
async function gone(w: Spooler, handle: Handle, id: number): Promise<void> {
  const from = performance.now();
  for (;;) {
    const status = await w.job(handle, id);
    if (status === null || status & (STATUS.printed | STATUS.complete)) return;
    if (status & (STATUS.deleting | STATUS.deleted)) throw new Error('the receipt was taken out of the queue');
    const waited = performance.now() - from;
    if (waited > (status & STATUS.printing && !(status & TROUBLE) ? PRINTING_MS : PATIENCE_MS)) {
      await w.setJob(handle, id, 0, null, DELETE_JOB);
      throw new Error(`the receipt stays in the queue (${status.toString(16)})`);
    }
    await pause(50);
  }
}
