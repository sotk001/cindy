import path from 'node:path';
import type { OfficialHistoryAction, OfficialHistorySyncResult } from '../../shared/officialHistorySync.js';
import type { ImportScanResult, SourceSession } from './types.js';

type OfficialHistoryHandler = (action: OfficialHistoryAction) => Promise<OfficialHistorySyncResult>;
let handle: OfficialHistoryHandler | undefined;

export function installOfficialHistoryImport(handler: OfficialHistoryHandler) {
  handle = handler;
}

export function isOfficialHistoryKey(key: string) {
  return key.startsWith('cindy-official:');
}

export function officialHistoryDatabase(appData: string | null, ownerId: string | null | undefined) {
  if (!appData || !ownerId || path.win32.basename(ownerId) !== ownerId || ownerId.includes(':')) return undefined;
  return path.join(appData, 'Cindy', 'cindy-' + ownerId + '.db');
}

export async function scanOfficialHistory(): Promise<{
  summary: ImportScanResult['officialHistory'];
  sessions: SourceSession[];
}> {
  const result = await handle?.({ action: 'scan' });
  if (!result || result.status === 'unavailable') return { summary: undefined, sessions: [] };
  if (result.status !== 'scanned') {
    return { summary: { status: result.status === 'done' ? 'failed' : result.status, skipped: 0, current: 0 }, sessions: [] };
  }
  return {
    summary: { status: 'scanned', skipped: result.skipped, current: result.current },
    sessions: result.candidates.map(({ id, revision, ...data }) => ({
      ...data, source: 'cindy-official', sourceSessionId: id, locator: revision, dialogue: data.cwd === null,
    })),
  };
}

export async function importOfficialHistory(sessionId: string) {
  return handle?.({ action: 'import', sessionId });
}

export async function deleteOfficialOriginals(sessions: SourceSession[]) {
  const originals = sessions.map(s => ({ id: s.sourceSessionId, revision: s.locator }));
  const result = await handle?.({ action: 'delete', originals });
  return result?.status === 'done' ? result.sessions : 0;
}
