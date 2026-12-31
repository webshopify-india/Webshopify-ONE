import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

/** One number for all files of the program, by name and content, but for the uninstaller, which exists only once installed. Two builds with the same number are the same program. */
export function contents(folder) {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && !/^(Uninstall .*\.exe|uninstallerIcon\.ico)$/.test(f.name))
    .map((f) => path.join(f.parentPath, f.name))
    .map((f) => `${path.relative(folder, f).replaceAll('\\', '/')} ${createHash('sha256').update(readFileSync(f)).digest('hex')}`)
    .sort();
  return { files, number: createHash('sha256').update(files.join('\n')).digest('hex') };
}
