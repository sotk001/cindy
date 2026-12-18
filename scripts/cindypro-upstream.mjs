import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const pin = new URL('../config/cindypro-upstream.json', import.meta.url);
const git = (...args) => execFileSync('git', args, {
  cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024,
}).trim();

const upstream = 'refs/remotes/upstream/main';
const merging = existsSync(git('rev-parse', '--path-format=absolute', '--git-path', 'MERGE_HEAD'));
const commit = merging ? git('rev-parse', 'MERGE_HEAD') : git('merge-base', 'HEAD', upstream);
if (git('merge-base', commit, upstream) !== commit) throw new Error('Merge target is outside upstream/main');
if (existsSync(pin)) {
  const previous = JSON.parse(readFileSync(pin, 'utf8')).commit;
  if (git('merge-base', previous, commit) !== previous) throw new Error('Upstream history diverged');
}
if (git('ls-files', '-u')) throw new Error('Resolve and stage merge conflicts first');
const workflows = git('ls-files', '.github/workflows/', '.github/dependabot.yml', '.github/dependabot.yaml');
if (workflows !== '.github/workflows/cindypro-windows.yml') {
  throw new Error('Review upstream workflows and move them to .github/disabled/ before committing');
}

const tags = new Map();
for (const line of git('ls-remote', '--tags', 'upstream', 'v*').split('\n')) {
  const match = line.match(/^([a-f0-9]{40})\s+refs\/tags\/v(\d+\.\d+\.\d+(?:-[\w.-]+)?)(?:\^\{\})?$/);
  if (!match) continue;
  const [, sha, version] = match;
  if (!tags.has(sha) || !version.includes('-')) tags.set(sha, version);
}
const history = git('rev-list', '--first-parent', commit).split(/\r?\n/);
const version = tags.get(history.find(sha => tags.has(sha)));
if (!version) throw new Error('No official version tag found in the merged history');
writeFileSync(pin, JSON.stringify({ commit, version }, null, 2) + '\n');
writeFileSync(new URL('../UPSTREAM.md', import.meta.url), [
  '# CindyPro 官方合并记录',
  '',
  '- 官方分支 [makecindy/cindy · main](https://github.com/makecindy/cindy/tree/main)',
  '- 合并时记录的版本 v' + version,
  '- 已合入提交 [' + commit + '](https://github.com/makecindy/cindy/commit/' + commit + ')',
  '',
  '重新克隆后，以此提交为基准，按[升级说明](docs/cindypro-upgrade.md)继续合并。',
  '',
].join('\n'));
console.log('CindyPro ' + version + ' (' + commit + ')');
