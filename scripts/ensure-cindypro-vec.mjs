import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, rename, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const path = 'apps/desktop/native/sqlite-vec/win32-x64/vec0.dll';
const target = process.argv[2] ? resolve(process.argv[2]) : fileURLToPath(new URL('../' + path, import.meta.url));
const expected = 'fcf98662a7ad9dce394b96a88f91032047823831b951c76636787c312a6476e6';
const size = 289280;
const valid = bytes => bytes?.length === size && createHash('sha256').update(bytes).digest('hex') === expected;
const current = await readFile(target).catch(error => {
  if (error.code !== 'ENOENT') throw error;
  return null;
});
if (!valid(current)) {
  if (process.argv[2] || (current && !current.toString('ascii').replaceAll('\r', '').startsWith(
    'version https://git-lfs.github.com/spec/v1\noid sha256:' + expected + '\nsize ' + size + '\n',
  ))) throw new Error('Unexpected sqlite-vec binary or LFS pointer. Refusing to overwrite it.');
  const commit = '54ffd4e01b091f05c0d189f141ffbc2d2ce95b85';
  const response = await fetch('https://media.githubusercontent.com/media/makecindy/cindy/' + commit + '/' + path, {
    signal: AbortSignal.timeout(60000),
  });
  if (!response.ok) throw new Error('sqlite-vec download failed, HTTP ' + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!valid(bytes)) throw new Error('sqlite-vec integrity check failed');
  await mkdir(dirname(target), { recursive: true });
  const temp = target + '.' + process.pid + '.tmp';
  await writeFile(temp, bytes, { flag: 'wx' });
  try {
    await rename(temp, target);
  } finally {
    await rm(temp, { force: true });
  }
}
console.log('Verified sqlite-vec 0.1.9 win32-x64 SHA256 ' + expected);
