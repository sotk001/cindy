import type Database from 'better-sqlite3';
import type { OfficialHistoryAction, OfficialHistoryCandidate, OfficialHistorySyncResult } from '../../../../shared/officialHistorySync';

export type OfficialHistoryRequest = OfficialHistoryAction & {
  ownerId: string;
  appData: string;
};

interface SourceSession {
  id: string;
  title: string;
  working_dir: string | null;
  project_dir: string | null;
  workspace_kind: string;
  model: string;
  agent_kind: string;
  status: string;
  created_at: number;
  updated_at: number;
  user_send_at: number | null;
  archived_at: number | null;
}

interface SourceMessage {
  id: string;
  role: string;
  content: string;
  created_at: number;
  agent_kind: string | null;
}

export function syncOfficialHistory(
  db: Database.Database,
  input: OfficialHistoryRequest,
  fs: typeof import('node:fs'),
  path: typeof import('node:path'),
  nativeBinding?: string,
  assertCommit?: () => void,
): OfficialHistorySyncResult {
  const { ownerId, appData } = input;
  if (!ownerId || path.win32.basename(ownerId) !== ownerId || /[:\/\\\x00]/.test(ownerId) || !path.isAbsolute(appData)) {
    return { status: 'unavailable' };
  }
  const name = 'cindy-' + ownerId + '.db';
  const origin = path.join(appData, 'Cindy');
  const source = path.join(origin, name);
  const destination = path.join(appData, 'CindyPro', name);
  const regular = (file: string) => {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    return stat?.isFile() && stat.nlink === 1;
  };
  let reader: Database.Database | undefined;
  try {
    if (path.resolve(db.name) !== destination || !regular(destination) ||
        !fs.lstatSync(path.dirname(destination)).isDirectory()) return { status: 'unavailable' };
    if (!fs.existsSync(source)) return { status: 'missing' };
    if (!fs.lstatSync(origin).isDirectory() || !regular(source) ||
        ['-wal', '-shm', '-journal'].some(suffix => fs.existsSync(source + suffix) && !regular(source + suffix))) {
      return { status: 'unavailable' };
    }
    const Sqlite = db.constructor as typeof Database;
    const official = new Sqlite(source, {
      readonly: true, fileMustExist: true, timeout: 1500, ...(nativeBinding ? { nativeBinding } : {}),
    });
    reader = official;
    official.pragma('trusted_schema = OFF');
    official.pragma('query_only = ON');
    const scanning = input.action === 'scan';
    if (!scanning && (input.action !== 'import' || !input.sessionId)) return { status: 'unavailable' };
    const chats = official.prepare<[string | null, string | null], SourceSession>(
      `SELECT id, title, working_dir, project_dir, workspace_kind, model, agent_kind, status,
         created_at, updated_at, user_send_at, archived_at FROM sessions
       WHERE (? IS NULL OR id = ?) AND source = 'desktop' AND status IN ('active', 'archived')
         AND workspace_kind IN ('project', 'dialogue') AND hidden_at IS NULL AND cleared_at IS NULL
         AND (active_turn_started_at IS NULL OR active_turn_started_at <= last_turn_ended_at)
         AND orca_role IS NULL AND parent_session_id IS NULL`,
    );
    const messageFilter = `FROM messages WHERE session_id = ? AND rewind_at IS NULL AND role IN ('user', 'assistant')`;
    const transcript = official.prepare<[string], SourceMessage>(
      `SELECT id, role, content, created_at, agent_kind ${messageFilter} ORDER BY created_at, rowid`,
    );
    const existing = db.prepare<[string], { blocked: number }>(
      `SELECT (status = 'deleted' OR hidden_at IS NOT NULL OR cleared_at IS NOT NULL OR active_turn_started_at IS NOT NULL
         OR EXISTS (SELECT 1 FROM messages m WHERE m.session_id = sessions.id
           AND (substr(m.client_id, 1, 12) != 'cindypro-in-' OR m.rewind_at IS NOT NULL))) AS blocked
       FROM sessions WHERE id = ?`,
    );
    if (scanning) {
      const sizes = official.prepare<[string], { id: string; bytes: number }>(
        `SELECT id, length(CAST(content AS BLOB)) AS bytes ${messageFilter}`,
      );
      const previous = db.prepare<[string], { client_id: string }>('SELECT client_id FROM messages WHERE session_id = ?');
      return official.transaction((): OfficialHistorySyncResult => {
        const candidates: OfficialHistoryCandidate[] = [];
        let skipped = 0;
        let current = 0;
        for (const chat of chats.iterate(null, null)) {
          const id = 'cindypro-in-' + chat.id;
          const prior = existing.get(id);
          if (prior?.blocked) {
            skipped++;
            continue;
          }
          const known = prior ? new Set(previous.all(id).map(row => row.client_id)) : null;
          let newMessages = 0;
          let sizeBytes = 0;
          for (const message of sizes.iterate(chat.id)) {
            if (known?.has('cindypro-in-' + message.id)) continue;
            newMessages++;
            sizeBytes += message.bytes;
          }
          if (!newMessages) {
            if (prior) current++;
            continue;
          }
          candidates.push({
            id: chat.id, title: chat.title ?? '', archived: chat.status === 'archived',
            cwd: chat.workspace_kind === 'project' ? chat.working_dir ?? chat.project_dir : null,
            createdAt: chat.created_at, updatedAt: chat.updated_at, newMessages, sizeBytes,
          });
        }
        return { status: 'scanned', candidates, skipped, current };
      })();
    }
    const insertSession = db.prepare(`INSERT INTO sessions
      (id, title, working_dir, project_dir, workspace_kind, model, agent_kind, status, permission_mode, source,
       created_at, updated_at, user_send_at, archived_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ask', 'desktop', ?, ?, ?, ?)`);
    const insertMessage = db.prepare(`INSERT INTO messages (id, session_id, client_id, role, content, created_at, agent_kind)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(session_id, client_id) DO NOTHING`);
    const refresh = db.prepare(`UPDATE sessions SET list_preview = NULL, list_preview_role = NULL, list_message_count = NULL,
      updated_at = max(updated_at, ?), user_send_at = max(coalesce(user_send_at, 0), coalesce(?, 0)) WHERE id = ?`);
    const copy = db.transaction((): OfficialHistorySyncResult => {
      let sessions = 0;
      let messages = 0;
      let skipped = 0;
      for (const chat of chats.iterate(input.sessionId, input.sessionId)) {
        const id = 'cindypro-in-' + chat.id;
        const prior = existing.get(id);
        if (prior?.blocked) {
          skipped++;
          continue;
        }
        let added = 0;
        for (const message of transcript.iterate(chat.id)) {
          if (!prior && !added) {
            const project = chat.workspace_kind === 'project';
            insertSession.run(id, chat.title, project ? chat.working_dir : null, project ? chat.project_dir : null,
              chat.workspace_kind, chat.model, chat.agent_kind, chat.status, chat.created_at,
              chat.updated_at, chat.user_send_at, chat.archived_at);
            sessions++;
          }
          const key = 'cindypro-in-' + message.id;
          added += insertMessage.run(key, id, key, message.role, message.content, message.created_at, message.agent_kind).changes;
        }
        if (prior && added) refresh.run(chat.updated_at, chat.user_send_at, id);
        messages += added;
      }
      assertCommit?.();
      return { status: 'done', sessions, messages, skipped };
    });
    return official.transaction(() => copy.immediate())();
  } catch (error) {
    const code = (error as { code?: string }).code;
    return { status: code === 'SQLITE_BUSY' || code === 'SQLITE_LOCKED' ? 'busy' : 'failed' };
  } finally {
    reader?.close();
  }
}
