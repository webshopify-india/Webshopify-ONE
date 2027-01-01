import { Readable } from 'node:stream';
import { crc32, createDeflateRaw } from 'node:zlib';

export interface ZipEntry {
  name: string;
  /** Its text, or its bytes where it is no text, a piece at a time, asked for only when the pieces before it have gone out. */
  text: () => AsyncIterable<string | Buffer> | Iterable<string | Buffer>;
}

/** Beyond this a zip needs a longer form of its fields, which this one does not write. */
const MOST = 0xffff_ffff;

/**
 * A zip that is made while it is sent: nothing of it is on a disk, and no more of it in memory than the piece under way.
 * Sizes follow each file, as they are not known before; the list of the files is the last thing in it, so that a download
 * that broke off is no zip.
 */
export async function* zipped(entries: AsyncIterable<ZipEntry> | Iterable<ZipEntry>, limit = MOST): AsyncGenerator<Buffer> {
  const index: Buffer[] = [];
  let offset = 0, count = 0;
  const day = new Date(), date = ((day.getUTCFullYear() - 1980) << 9) | ((day.getUTCMonth() + 1) << 5) | day.getUTCDate();
  for await (const entry of entries) {
    const path = Buffer.from(entry.name, 'utf8'), at = offset;
    // Version, flags (sizes follow, name in UTF-8), deflate, time, date.
    const head = Buffer.alloc(10);
    head.writeUInt16LE(20, 0); head.writeUInt16LE(0x0808, 2); head.writeUInt16LE(8, 4); head.writeUInt16LE(date, 8);
    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), head, Buffer.alloc(12), u16(path.length), u16(0), path]);
    yield local;
    let sum = 0, raw = 0, packed = 0;
    const plain = async function* () {
      for await (const piece of entry.text()) {
        const bytes = typeof piece === 'string' ? Buffer.from(piece, 'utf8') : piece;
        sum = crc32(bytes, sum);
        raw += bytes.length;
        yield bytes;
      }
    };
    const source = Readable.from(plain()), deflate = createDeflateRaw();
    source.on('error', (error) => deflate.destroy(error));
    try {
      for await (const piece of source.pipe(deflate) as AsyncIterable<Buffer>) {
        packed += piece.length;
        yield piece;
      }
    } finally {
      source.destroy();
      deflate.destroy();
    }
    const sizes = Buffer.concat([u32(sum), u32(packed), u32(raw)]);
    yield Buffer.concat([Buffer.from([0x50, 0x4b, 7, 8]), sizes]);
    offset += local.length + packed + 16;
    if (offset > limit || raw > limit) throw new Error('more than a zip of this kind can hold');
    index.push(Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), head, sizes, u16(path.length), Buffer.alloc(12), u32(at), path]));
    count++;
  }
  const list = Buffer.concat(index);
  yield Buffer.concat([list, Buffer.from([0x50, 0x4b, 5, 6]), Buffer.alloc(4), u16(count), u16(count), u32(list.length), u32(offset), u16(0)]);
}

function u16(n: number): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
}
function u32(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
}
