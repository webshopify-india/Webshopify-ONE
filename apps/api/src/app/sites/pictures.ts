import { BadRequestException, HttpException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawn } from 'node:child_process';
import path from 'node:path';

export interface MadePicture {
  width: number;
  height: number;
  file: Buffer;
}

/** At the same time; each takes one processor and, for a large photo, some 60 MB for a third of a second. */
const AT_ONCE = 2;
const WAITING_MOST = 8;
const LONGEST_MS = 10_000;
const ANSWER_MOST = 4 * 1024 * 1024;

/**
 * Makes the sizes of a picture with the program `apps/pictures` (Rust, ADR-051): one run for each picture, in a process of
 * its own, so that no file a stranger made is ever read inside the API.
 */
@Injectable()
export class Pictures {
  private readonly log = new Logger('Pictures');
  private readonly program: string;
  private running = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(config: ConfigService) {
    this.program = config.get<string>('PICTURES_BIN') || path.resolve(process.cwd(), 'dist/apps/pictures/pictures');
  }

  async make(file: unknown, sizes: readonly string[]): Promise<MadePicture[]> {
    if (!Buffer.isBuffer(file) || file.length === 0) throw new BadRequestException({ message: 'Send a picture: JPEG, PNG or WebP', code: 'PICTURE_UNKNOWN' });
    if (this.running >= AT_ONCE) {
      if (this.waiting.length >= WAITING_MOST) throw new HttpException({ message: 'Many pictures are being made right now', code: 'PICTURES_BUSY' }, 503);
      // The place is handed over, not given back and taken again.
      await new Promise<void>((next) => this.waiting.push(next));
    } else this.running += 1;
    try {
      return unpacked(await this.run(file, sizes), sizes.length);
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.running -= 1;
    }
  }

  private run(file: Buffer, sizes: readonly string[]): Promise<Buffer> {
    return new Promise((done, reject) => {
      // Nothing of this process's settings is passed on: no password is where a stranger's file is read.
      const child = spawn(this.program, [...sizes], { env: {}, stdio: ['pipe', 'pipe', 'pipe'], timeout: LONGEST_MS, killSignal: 'SIGKILL' });
      const out: Buffer[] = [];
      let size = 0;
      let said = '';
      const away = (why: string) => {
        this.log.error({ message: 'a picture could not be made', why });
        reject(new HttpException({ message: 'Pictures cannot be made right now', code: 'PICTURES_AWAY' }, 503));
      };
      child.on('error', (error) => away(error.message));
      child.stdout.on('data', (part: Buffer) => {
        size += part.length;
        if (size > ANSWER_MOST) child.kill('SIGKILL');
        else out.push(part);
      });
      child.stderr.on('data', (part: Buffer) => (said = (said + part.toString()).slice(0, 500)));
      // It may end before it has read everything.
      child.stdin.on('error', () => undefined);
      child.on('close', (code, signal) => {
        if (code === 0) return done(Buffer.concat(out));
        if (code === 2) return reject(new BadRequestException({ message: 'Not a picture that can be read: JPEG, PNG or WebP', code: 'PICTURE_UNKNOWN' }));
        if (code === 3) return reject(new BadRequestException({ message: 'The picture is too large', code: 'PICTURE_TOO_LARGE' }));
        away(`ended with ${code ?? signal}: ${said}`);
      });
      child.stdin.end(file);
    });
  }
}

/** Width, height and length, each in 32 bits, then the file; once for each size. */
export function unpacked(all: Buffer, count: number): MadePicture[] {
  const made: MadePicture[] = [];
  let at = 0;
  for (let i = 0; i < count; i++) {
    const [width, height, length] = [0, 4, 8].map((n) => all.readUInt32LE(at + n)) as [number, number, number];
    at += 12;
    if (at + length > all.length) throw new Error('the picture program broke off');
    made.push({ width, height, file: all.subarray(at, at + length) });
    at += length;
  }
  return made;
}
