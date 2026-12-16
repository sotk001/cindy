import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { createBetterSqliteDatabase } from '../localDb/betterSqliteFactory.js';
import type { OriginalFile, SourceSession } from './types.js';

function requireMatch(matched: unknown): asserts matched {
  if (!matched) throw Error('Original record unavailable or changed');
}

function inspect(file: string, protectedRoots: string[]) {
  requireMatch(path.isAbsolute(file) && !file.startsWith('\\\\') && !file.startsWith('//'));
  const stat = fs.lstatSync(file);
  requireMatch(stat.isFile() && stat.nlink === 1);
  const real = fs.realpathSync.native(file);
  if (path.relative(file, real)) {
    requireMatch(process.platform === 'win32' && file.includes('~'));
    for (let dir = path.dirname(file); dir !== path.dirname(dir); dir = path.dirname(dir)) {
      requireMatch(fs.lstatSync(dir).isDirectory());
    }
  }
  for (const root of protectedRoots) {
    const rel = path.relative(root, real);
    requireMatch(path.isAbsolute(rel) || rel.startsWith('..' + path.sep));
  }
  return stat;
}

export function originalRecordFolders(sessions: SourceSession[], officialDatabase?: string) {
  const folders = new Map<string, { folder: string; file: string; source: SourceSession['source'] }>();
  for (const session of sessions) {
    const file = session.source === 'cindy-official' ? officialDatabase
      : session.originalFiles?.[0]?.file ?? session.originalDatabase;
    if (!file || !path.isAbsolute(file)) continue;
    const folder = path.dirname(file);
    const key = process.platform === 'win32' ? folder.toLowerCase() : folder;
    if (!folders.has(key)) folders.set(key, { folder, file, source: session.source });
  }
  return [...folders.values()];
}

export function revealOriginalRecord(file: string, reveal: (file: string) => void) {
  inspect(file, []);
  reveal(file);
}

function checkFile(original: OriginalFile, protectedRoots: string[]) {
  const stat = inspect(original.file, protectedRoots);
  requireMatch(stat.dev === original.dev && stat.ino === original.ino && stat.size === original.size && stat.mtimeMs === original.mtimeMs);
}

function databaseRevision(file: string, scannedAt: number, protectedRoots: string[]) {
  if (fs.lstatSync(file + '-shm', { throwIfNoEntry: false })) inspect(file + '-shm', protectedRoots);
  return JSON.stringify(['', '-wal', '-journal'].map(suffix => {
    if (suffix && !fs.lstatSync(file + suffix, { throwIfNoEntry: false })) return null;
    const st = inspect(file + suffix, protectedRoots);
    requireMatch(st.mtimeMs < scannedAt + 1);
    return [st.dev, st.ino, st.size, st.mtimeMs];
  }));
}

function deleteRows(db: Database.Database, session: SourceSession) {
  const id = session.sourceSessionId;
  const loc = JSON.parse(session.locator);
  const run = (sql: string, value = id) => db.prepare(sql).run(value).changes;
  const table = (name: string) => db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
  switch (session.source) {
    case 'codex': {
      requireMatch(session.originalFiles?.length && loc.threadId.toLowerCase() === id);
      const row = db.prepare('SELECT rollout_path FROM threads WHERE id = ?').get(loc.threadId) as { rollout_path: string } | undefined;
      requireMatch(row && session.originalFiles.some(f => !path.relative(f.file, row.rollout_path) || !path.relative(f.file, row.rollout_path + '.zst')));
      if (table('thread_spawn_edges')) {
        requireMatch(!db.prepare('SELECT 1 FROM thread_spawn_edges WHERE parent_thread_id = ?').get(loc.threadId));
      }
      if (table('thread_dynamic_tools')) run('DELETE FROM thread_dynamic_tools WHERE thread_id = ?', loc.threadId);
      requireMatch(run('DELETE FROM threads WHERE id = ?', loc.threadId) === 1);
      break;
    }
    case 'opencode': {
      requireMatch(loc.id === id && loc.kind === 'db');
      const v2 = loc.table === 'v2';
      const root = v2 ? 'session_v2' : 'session';
      if (db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get(root, 'parent_id')) {
        requireMatch(!db.prepare('SELECT 1 FROM ' + root + ' WHERE parent_id = ?').get(id));
      }
      if (v2) {
        if (table('session_part')) run('DELETE FROM session_part WHERE message_id IN (SELECT id FROM session_message WHERE session_id = ?)');
        run('DELETE FROM session_message WHERE session_id = ?');
      } else {
        run('DELETE FROM part WHERE session_id = ?');
        run('DELETE FROM message WHERE session_id = ?');
      }
      requireMatch(run('DELETE FROM ' + root + ' WHERE id = ?') === 1);
      break;
    }
    case 'goose':
      requireMatch(loc.id === id && run('DELETE FROM messages WHERE session_id = ?') > 0);
      requireMatch(run('DELETE FROM sessions WHERE id = ?') === 1);
      break;
    case 'cursor':
      requireMatch(loc.composerId === id && !id.includes(':'));
      run("DELETE FROM cursorDiskKV WHERE instr(key, ?) = 1", 'bubbleId:' + id + ':');
      requireMatch(run('DELETE FROM cursorDiskKV WHERE key = ?', 'composerData:' + id) === 1);
      break;
    case 't3':
      requireMatch(run('DELETE FROM orchestration_v2_projection_turn_items WHERE thread_id = ?', loc.threadId) > 0);
      if (table('provider_session_runtime')) run('DELETE FROM provider_session_runtime WHERE thread_id = ?', loc.threadId);
      requireMatch(run('DELETE FROM orchestration_v2_projection_threads WHERE thread_id = ? AND deleted_at IS NULL', loc.threadId) === 1);
      break;
    case 'orca':
      requireMatch(['sessions', 'agent_sessions', 'chat_sessions', 'threads'].includes(loc.sessionTable));
      requireMatch(['messages', 'session_messages', 'agent_messages', 'events', 'journal_entries', 'turn_items'].includes(loc.messageTable));
      requireMatch(['id', 'session_id', 'thread_id'].includes(loc.sessionIdCol));
      requireMatch(['session_id', 'thread_id', 'agent_session_id'].includes(loc.msgSessionFk));
      requireMatch(run('DELETE FROM ' + loc.messageTable + ' WHERE ' + loc.msgSessionFk + ' = ?', loc.sessionId) > 0);
      requireMatch(run('DELETE FROM ' + loc.sessionTable + ' WHERE ' + loc.sessionIdCol + ' = ?', loc.sessionId) === 1);
      break;
    default:
      throw Error('Unsupported record format');
  }
}

export function planOriginalRemoval(sessions: SourceSession[], scannedAt: number, protectedRoots: string[]) {
  protectedRoots = protectedRoots.map(dir => fs.existsSync(dir) ? fs.realpathSync.native(dir) : dir);
  const groups = new Map<string, { revision: string; items: SourceSession[] }>();
  const seen = new Set<string>();
  for (const session of sessions) {
    const file = session.originalDatabase;
    requireMatch(session.originalFiles?.length || file);
    for (const original of session.originalFiles ?? []) {
      checkFile(original, protectedRoots);
      requireMatch(!seen.has(original.file));
      seen.add(original.file);
    }
    const key = file ?? session.originalFiles![0].file;
    let group = groups.get(key);
    if (!group) {
      group = { revision: file ? databaseRevision(file, scannedAt, protectedRoots) : '', items: [] };
      groups.set(key, group);
    }
    group.items.push(session);
  }
  return (assertCurrent: () => void) => {
    let deleted = 0;
    for (const { revision, items } of groups.values()) {
      const database = items[0].originalDatabase;
      const files = items.flatMap(item => item.originalFiles ?? []);
      let db: Database.Database | undefined;
      try {
        assertCurrent();
        const removeFiles = () => {
          for (const file of files) checkFile(file, protectedRoots);
          for (const file of files) fs.unlinkSync(file.file);
        };
        if (database) {
          requireMatch(revision === databaseRevision(database, scannedAt, protectedRoots));
          const handle = createBetterSqliteDatabase(database, { fileMustExist: true, timeout: 200 });
          db = handle;
          handle.pragma('trusted_schema = OFF');
          handle.pragma('foreign_keys = ON');
          handle.transaction(() => {
            for (const item of items) deleteRows(handle, item);
            assertCurrent();
            removeFiles();
          }).immediate();
        } else {
          removeFiles();
        }
        deleted += items.length;
      } catch {
        assertCurrent();
      } finally {
        db?.close();
      }
    }
    return deleted;
  };
}
