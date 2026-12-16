import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { SourceSession } from '../types';
import { originalRecordFolders, planOriginalRemoval, revealOriginalRecord } from '../originalStorageCore';
import { officialHistoryDatabase } from '../officialHistory';
import { originalFile } from '../sources/common';

let root: string;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'cindy-delete-')); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

function original(id: string): SourceSession {
  return { source: 'goose', sourceSessionId: id, title: id, cwd: null, createdAt: 1, updatedAt: 1,
    archived: false, sizeBytes: 1, locator: JSON.stringify({ id }) };
}

it('reveals the transcript or source database, never the project folder, and merges repeated folders', () => {
  const transcript = path.join(root, 'one.jsonl');
  const official = officialHistoryDatabase(root, 'local-v1')!;
  fs.writeFileSync(transcript, 'one');
  const item = { ...original('one'), cwd: path.join(root, 'project'), originalFiles: [originalFile(transcript, fs.statSync(transcript))] };
  const folders = originalRecordFolders([item, { ...original('two'), originalDatabase: path.join(root, 'sessions.db') },
    { ...original('three'), source: 'cindy-official' }], official);
  expect(folders.map(f => f.file)).toEqual([transcript, path.join(root, 'Cindy', 'cindy-local-v1.db')]);
  expect(officialHistoryDatabase(root, '../other')).toBeUndefined();
  const revealed: string[] = [];
  revealOriginalRecord(folders[0].file, file => revealed.push(file));
  expect(() => revealOriginalRecord(official, file => revealed.push(file))).toThrow();
  expect(revealed).toEqual([transcript]);
  expect(fs.readFileSync(transcript, 'utf8')).toBe('one');
});

it('protects a modified file, linked file and private profile even after confirmation', () => {
  const file = path.join(root, 'one.jsonl');
  fs.writeFileSync(file, 'one');
  const item = { ...original('one'), originalFiles: [originalFile(file, fs.statSync(file))] };
  expect(() => planOriginalRemoval([item], Date.now(), [root])).toThrow();
  const remove = planOriginalRemoval([item], Date.now(), []);
  fs.appendFileSync(file, ' changed');
  expect(remove(() => {})).toBe(0);
  fs.linkSync(file, path.join(root, 'other.jsonl'));
  item.originalFiles = [originalFile(file, fs.statSync(file))];
  expect(() => planOriginalRemoval([item], Date.now(), [])).toThrow();
  expect(fs.readFileSync(file, 'utf8')).toBe('one changed');
});

it('limits a database delete to the chosen task and rolls back a stale batch', () => {
  const database = path.join(root, 'sessions.db');
  const db = new Database(database);
  db.exec("CREATE TABLE sessions(id TEXT PRIMARY KEY); CREATE TABLE messages(session_id TEXT REFERENCES sessions(id)); INSERT INTO sessions VALUES ('a'),('b'); INSERT INTO messages VALUES ('a'),('b')");
  db.close();
  const task = (id: string) => ({ ...original(id), originalDatabase: database });
  expect(planOriginalRemoval([task('a'), task('missing')], Date.now(), [])(() => {})).toBe(0);
  expect(planOriginalRemoval([task('a')], Date.now(), [])(() => {})).toBe(1);
  const check = new Database(database, { readonly: true });
  try {
    expect(check.prepare('SELECT id FROM sessions').pluck().all()).toEqual(['b']);
    expect(check.prepare('SELECT session_id FROM messages').pluck().all()).toEqual(['b']);
  } finally { check.close(); }
});
