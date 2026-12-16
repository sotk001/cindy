import path from 'node:path';
import type { DeleteImportOriginalsRequest, DeleteImportOriginalsResult } from '../../shared/sessionImport.js';
import { deleteOfficialOriginals } from './officialHistory.js';
import { planOriginalRemoval } from './originalStorageCore.js';
import { invalidateImportScan, resolveLocalOriginals } from './scan.js';
import { captureImportRequest, importRuntime } from './sessionImportOwnership.js';
import type { ImportSourceId, SourceSession } from './types.js';

export interface OriginalDeletionPrompt {
  target: string | null;
  group: boolean;
  count: number;
  sources: Map<ImportSourceId, { label: string; count: number }>;
}

export async function deleteLocalOriginals(
  sender: object,
  request: DeleteImportOriginalsRequest,
  confirm: (prompt: OriginalDeletionPrompt) => Promise<boolean>,
): Promise<DeleteImportOriginalsResult> {
  const { keys, group, token } = request;
  const view = resolveLocalOriginals(sender, token, keys);
  if (!view || (!group && keys.length !== 1)) return { status: 'changed' };
  const { preSend } = captureImportRequest();
  const { userData, appData } = importRuntime().scanPaths();
  const protectedRoots = [userData, ...(appData ? [path.join(appData, 'Cindy'), path.join(appData, 'CindyPro')] : [])]
    .filter((root): root is string => !!root);
  const sources: OriginalDeletionPrompt['sources'] = new Map();
  const official: SourceSession[] = [];
  const external: SourceSession[] = [];
  for (const item of view.items) {
    const session = view.sessions.get(item.key);
    if (!session || item.hidden === 'cindy' || session.unsupportedVersion || session.ranByCindy) return { status: 'changed' };
    const entry = sources.get(item.source) ?? { label: view.sources.find(s => s.id === item.source)?.label ?? item.source, count: 0 };
    entry.count++;
    sources.set(item.source, entry);
    if (item.source === 'cindy-official') official.push(session);
    else external.push(session);
  }
  let remove: ReturnType<typeof planOriginalRemoval>;
  try {
    remove = planOriginalRemoval(external, view.scannedAt, protectedRoots);
  } catch {
    return { status: 'changed' };
  }
  const first = view.items[0];
  const target = group ? first.groupPath || first.groupName : first.title;
  if (!await confirm({ target, group, count: keys.length, sources })) return { status: 'cancelled' };
  preSend();
  if (!resolveLocalOriginals(sender, token, keys)) return { status: 'changed' };
  invalidateImportScan();
  try {
    let deleted = 0;
    if (official.length) {
      deleted = await deleteOfficialOriginals(official);
      if (!deleted) return { status: 'changed' };
    }
    deleted += remove(preSend);
    return { status: 'done', deleted, skipped: keys.length - deleted };
  } finally {
    invalidateImportScan();
  }
}
