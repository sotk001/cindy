import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('CindyPro packaging requires Windows x64');
}
const root = fileURLToPath(new URL('../', import.meta.url));
const env = { ...process.env, CINDY_PRO: '1', CINDY_AUTH_REGION: 'cn' };
const run = (...args) => execFileSync(process.execPath, args, { cwd: root, env, stdio: 'inherit' });
run('scripts/ensure-cindypro-vec.mjs');
run('apps/desktop/scripts/package-desktop.mjs', '--platform', 'win32', '--arch', 'x64', '--region', 'cn', '--no-sign');
run('scripts/ensure-cindypro-vec.mjs', 'apps/desktop/out/CindyPro-win32-x64/resources/app.asar.unpacked/native/sqlite-vec/win32-x64/vec0.dll');
