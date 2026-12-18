import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { syncOfficialHistory } from '../opHandlers/officialHistorySync';
import { listPendingMigrations, runMigrationReplay } from '../../migrationRunner';
import { loadSqliteVec, supportsBundledSqliteVec } from '../../__tests__/sqliteVecTestUtils';
import { tx } from '../opHandlers/tx';

function profile(appData: string, app: string) {
  const dir = path.join(appData, app);
  fs.mkdirSync(dir);
  const db = new Database(path.join(dir, 'cindy-local-v1.db'));
  db.pragma('journal_mode = WAL');
  db.exec(`
    CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT, working_dir TEXT, project_dir TEXT,
      workspace_kind TEXT DEFAULT 'project', model TEXT DEFAULT 'example', agent_kind TEXT DEFAULT 'cc',
      source TEXT DEFAULT 'desktop', status TEXT DEFAULT 'active', active_turn_started_at INTEGER, last_turn_ended_at INTEGER,
      orca_role TEXT, parent_session_id TEXT, permission_mode TEXT, sdk_session_id TEXT, archived_at INTEGER,
      created_at INTEGER DEFAULT 1, updated_at INTEGER DEFAULT 1, user_send_at INTEGER, hidden_at INTEGER,
      cleared_at INTEGER, list_preview TEXT, list_preview_role TEXT, list_message_count INTEGER);
    CREATE TABLE messages (id TEXT PRIMARY KEY, session_id TEXT REFERENCES sessions(id), client_id TEXT,
      role TEXT, content TEXT, created_at INTEGER DEFAULT 1, agent_kind TEXT, rewind_at INTEGER,
      UNIQUE(session_id, client_id));
  `);
  return db;
}

it.runIf(supportsBundledSqliteVec)('imports a chat from schema 178 into the current schema through the worker', () => {
  const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'cindypro-replay-'));
  const drizzleDir = path.resolve(__dirname, '../../../../..', 'drizzle');
  const databases: Database.Database[] = [];
  try {
    for (const app of ['Cindy', 'CindyPro']) {
      fs.mkdirSync(path.join(appData, app));
      const db = new Database(path.join(appData, app, 'cindy-local-v1.db'));
      databases.push(db);
      loadSqliteVec(db);
      const migrations = listPendingMigrations(drizzleDir, -1);
      const pending = app === 'Cindy' ? migrations.filter(m => m.seq <= 178) : migrations;
      runMigrationReplay(db, { drizzleDir, pending });
    }
    databases[0].exec(`INSERT INTO sessions (id,title,created_at,updated_at) VALUES ('chat','Test',1,1);
      INSERT INTO messages (id,client_id,session_id,role,content,created_at) VALUES ('m','c','chat','user','hello',1)`);
    expect(tx(databases[1], { name: 'officialHistory.sync', args: { appData, ownerId: 'local-v1', action: 'import', sessionId: 'chat' } }))
      .toEqual({ status: 'done', sessions: 1, messages: 1, skipped: 0 });
    databases[0].exec("INSERT INTO messages (id,client_id,session_id,role,content,created_at) VALUES ('n','n','chat','assistant','later',2)");
    const input = { appData, ownerId: 'local-v1' };
    const result = syncOfficialHistory(databases[1], { ...input, action: 'scan' }, fs, path);
    if (result.status !== 'scanned') throw Error('scan failed');
    const vec = path.resolve(__dirname, '../../../../..', 'native', 'sqlite-vec', process.platform + '-' + process.arch,
      process.platform === 'win32' ? 'vec0.dll' : process.platform === 'darwin' ? 'vec0.dylib' : 'vec0.so');
    expect(syncOfficialHistory(databases[1], { ...input, action: 'delete', originals: result.candidates }, fs, path, undefined, undefined, vec))
      .toEqual({ status: 'done', sessions: 1, messages: 2, skipped: 0 });
    expect(databases[0].prepare('SELECT id FROM sessions').all()).toEqual([]);
    expect(databases[1].prepare('SELECT content FROM messages').pluck().all()).toEqual(['hello']);
  } finally {
    databases.forEach(db => db.close());
    fs.rmSync(appData, { recursive: true, force: true });
  }
});

describe('CindyPro local history import', () => {
  let appData: string;
  let source: Database.Database;
  let target: Database.Database;
  const run = (ownerId = 'local-v1') => syncOfficialHistory(target, { appData, ownerId, action: 'import', sessionId: 'a' }, fs, path);
  const scan = () => syncOfficialHistory(target, { appData, ownerId: 'local-v1', action: 'scan' }, fs, path);
  const count = () => target.prepare('SELECT COUNT(*) FROM messages').pluck().get();
  const append = () => source.exec("INSERT INTO messages(id,client_id,session_id,role,content) VALUES('3','3','a','assistant','new')");

  beforeEach(() => {
    appData = fs.mkdtempSync(path.join(os.tmpdir(), 'cindypro-history-'));
    source = profile(appData, 'Cindy');
    target = profile(appData, 'CindyPro');
    source.exec(`
      INSERT INTO sessions(id,title,working_dir,permission_mode,sdk_session_id) VALUES ('a','One','D:/work','auto','external');
      INSERT INTO messages(id,client_id,session_id,role,content) VALUES
        ('1','1','a','user','hello'), ('2','2','a','assistant','world'), ('4','4','a','tool_use','ignored');
    `);
  });
  afterEach(() => {
    source.close();
    target.close();
    fs.rmSync(appData, { recursive: true, force: true });
  });

  it('reads WAL, preserves local records and copies only new messages on retry', () => {
    target.exec("INSERT INTO sessions(id,title) VALUES ('a','local')");
    const before = source.pragma('data_version', { simple: true });
    expect(run()).toEqual({ status: 'done', sessions: 1, messages: 2, skipped: 0 });
    expect(source.pragma('data_version', { simple: true })).toBe(before);
    expect(target.prepare('SELECT title FROM sessions WHERE id = ?').pluck().get('a')).toBe('local');
    expect(target.prepare("SELECT * FROM sessions WHERE title = 'One'").get()).toMatchObject({
      working_dir: 'D:/work', permission_mode: 'ask', sdk_session_id: null,
    });
    expect(run()).toMatchObject({ sessions: 0, messages: 0 });
    append();
    expect(run()).toMatchObject({ sessions: 0, messages: 1 });
    expect(count()).toBe(3);
  });

  it('syncs completed turns with retained start times and waits for the next turn to end', () => {
    source.exec('UPDATE sessions SET active_turn_started_at=10, last_turn_ended_at=20');
    expect(run()).toEqual({ status: 'done', sessions: 1, messages: 2, skipped: 0 });
    source.exec('UPDATE sessions SET active_turn_started_at=30');
    append();
    expect(run()).toMatchObject({ sessions: 0, messages: 0 });
    source.exec('UPDATE sessions SET last_turn_ended_at=30');
    expect(run()).toMatchObject({ sessions: 0, messages: 1 });
    expect(run()).toMatchObject({ sessions: 0, messages: 0 });
    expect(count()).toBe(3);
  });

  it('lists only pending messages and copies only the selected task', () => {
    source.exec(`INSERT INTO sessions(id,title) VALUES('b','Two');
      INSERT INTO messages(id,client_id,session_id,role,content) VALUES ('5','5','b','user','other');`);
    expect(scan()).toMatchObject({ status: 'scanned', candidates: [
      { id: 'a', newMessages: 2, sizeBytes: 10 }, { id: 'b', newMessages: 1 },
    ] });
    expect(count()).toBe(0);
    expect(run()).toMatchObject({ sessions: 1, messages: 2 });
    expect(scan()).toMatchObject({ current: 1, candidates: [{ id: 'b' }] });
    append();
    expect(scan()).toMatchObject({ candidates: [{ id: 'a', newMessages: 1 }, { id: 'b' }] });
    expect(run()).toMatchObject({ sessions: 0, messages: 1 });
    expect(count()).toBe(3);
  });

  it('does not mix two branches of a continued chat', () => {
    run();
    target.exec("INSERT INTO messages(id,client_id,session_id,role,content) SELECT 'mine','mine',id,'user','local' FROM sessions");
    append();
    expect(run()).toEqual({ status: 'done', sessions: 0, messages: 0, skipped: 1 });
    expect(scan()).toMatchObject({ status: 'scanned', candidates: [], skipped: 1 });
    expect(count()).toBe(3);
  });

  it('removes only the complete original, preserving the imported copy and other originals', () => {
    run();
    append();
    source.exec("INSERT INTO sessions(id,title) VALUES ('b','Other')");
    const result = scan();
    if (result.status !== 'scanned') throw Error('scan failed');
    expect(syncOfficialHistory(target, { appData, ownerId: 'local-v1', action: 'delete', originals: result.candidates }, fs, path))
      .toEqual({ status: 'done', sessions: 1, messages: 4, skipped: 0 });
    expect(source.prepare('SELECT id FROM sessions').pluck().all()).toEqual(['b']);
    expect(source.prepare('SELECT id FROM messages').all()).toEqual([]);
    expect(count()).toBe(2);
  });

  it('keeps a changed or newly active original and rolls back if ownership changes', () => {
    const result = scan();
    if (result.status !== 'scanned') throw Error('scan failed');
    const request = { appData, ownerId: 'local-v1', action: 'delete' as const, originals: result.candidates };
    expect(syncOfficialHistory(target, request, fs, path, undefined, () => { throw Error('owner changed'); })).toEqual({ status: 'failed' });
    source.exec('UPDATE sessions SET active_turn_started_at=1');
    expect(syncOfficialHistory(target, request, fs, path)).toEqual({ status: 'failed' });
    source.exec('UPDATE sessions SET active_turn_started_at=NULL');
    append();
    expect(syncOfficialHistory(target, request, fs, path)).toEqual({ status: 'failed' });
    expect(source.prepare('SELECT count(*) FROM messages').pluck().get()).toBe(4);
  });

  it.each(["status='deleted'", 'hidden_at=2', 'active_turn_started_at=1', "source='scheduler'", 'cleared_at=3'])(
    'ignores source rows with %s', clause => {
      source.exec('UPDATE sessions SET ' + clause);
      expect(run()).toMatchObject({ sessions: 0, messages: 0 });
    },
  );

  it('rejects a different owner, wrong target profile and missing source', () => {
    expect(run('other')).toEqual({ status: 'unavailable' });
    expect(run('../local-v1')).toEqual({ status: 'unavailable' });
    expect(syncOfficialHistory(source, { appData, ownerId: 'local-v1', action: 'scan' }, fs, path)).toEqual({ status: 'unavailable' });
    source.close();
    fs.renameSync(path.join(appData, 'Cindy'), path.join(appData, 'other'));
    expect(run()).toEqual({ status: 'missing' });
    expect(fs.existsSync(path.join(appData, 'Cindy'))).toBe(false);
  });

  it('rolls back on a failed insert and allows retry', () => {
    target.exec("CREATE TRIGGER reject BEFORE INSERT ON messages WHEN new.role='assistant' BEGIN SELECT RAISE(ABORT,'failed'); END");
    expect(run()).toEqual({ status: 'failed' });
    expect(count()).toBe(0);
    expect(target.prepare('SELECT * FROM sessions').all()).toEqual([]);
    target.exec('DROP TRIGGER reject');
    expect(run()).toMatchObject({ sessions: 1, messages: 2 });
  });
});
