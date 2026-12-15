import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('CindyPro packaging requires Windows x64');
}
const root = fileURLToPath(new URL('../', import.meta.url));
const env = { ...process.env, CINDY_PRO: '1', CINDY_AUTH_REGION: 'cn' };
const run = (...args) => execFileSync(process.execPath, args, { cwd: root, env, stdio: 'inherit' });

const baselineFile = new URL('../apps/desktop/drizzle/migration-baseline.json', import.meta.url);
const { runtimeSourceCommit } = JSON.parse(readFileSync(baselineFile, 'utf8'));
if (!/^[a-f0-9]{40}$/.test(runtimeSourceCommit)) throw new Error('Invalid SQLite migration baseline commit');
const ref = runtimeSourceCommit + '^{commit}';
if (spawnSync('git', ['cat-file', '-e', ref], { cwd: root, stdio: 'ignore' }).status !== 0) {
  console.log('==> Fetching SQLite migration baseline ' + runtimeSourceCommit);
  execFileSync('git', [
    'fetch', '--depth=1', '--filter=blob:none', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head',
    'https://github.com/makecindy/cindy.git', runtimeSourceCommit,
  ], { cwd: root, env, stdio: 'inherit' });
  execFileSync('git', ['cat-file', '-e', ref], { cwd: root, stdio: 'inherit' });
}

run('scripts/ensure-cindypro-vec.mjs');
run('apps/desktop/scripts/package-desktop.mjs', '--platform', 'win32', '--arch', 'x64', '--region', 'cn', '--no-sign');
run('scripts/ensure-cindypro-vec.mjs', 'apps/desktop/out/CindyPro-win32-x64/resources/app.asar.unpacked/native/sqlite-vec/win32-x64/vec0.dll');
