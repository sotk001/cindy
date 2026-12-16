import { BrowserWindow, dialog, ipcMain, Menu, shell, type MenuItemConstructorOptions } from 'electron';

import { getActiveAppSession, isAppSessionBoundaryPending } from '../appSessionState.js';
import { t } from '../i18n.desktop.js';
import { isHostClientMode } from '../host-client-mode.js';
import { deleteLocalOriginals } from './deleteOriginalsCore.js';
import { throwIpcError } from '../utils/ipcValidate.js';
import { assertTrustedAppRendererEvent } from '../security/trustedAppRenderer.js';
import { isOfficialHistoryKey, officialHistoryDatabase } from './officialHistory.js';
import { originalRecordFolders, revealOriginalRecord } from './originalStorageCore.js';
import {
  cancelImport,
  importJob,
  latestImportJob,
  beginImportRecovery, recoverInterruptedImports,
  relocateImportedSession,
  startImport,
  whileImportsIdle,
} from './executor.js';
import { registerSessionImportRemoteResource } from './remoteResource.js';
import { invalidateImportScan, resolveLocalOriginals, scanImportSources } from './scan.js';
import * as desktopRuntime from './sessionImportRuntime.desktop.js';
import { captureImportRequest, installImportRuntime } from './sessionImportOwnership.js';
import { SESSION_IMPORT_KEY_RE, type ImportJobView, type ImportScanResult } from './types.js';

installImportRuntime(desktopRuntime);

const MAX_KEYS = 5000;

function keysOf(request: unknown): string[] {
  const raw = (request as { keys?: unknown } | null)?.keys;
  if (!Array.isArray(raw)) throwIpcError('INVALID_PARAMS', 'keys must be an array');
  const keys = raw.filter((k): k is string => typeof k === 'string' && SESSION_IMPORT_KEY_RE.test(k));
  if (keys.length === 0) throwIpcError('INVALID_PARAMS', 'no valid keys');
  if (keys.length > MAX_KEYS) throwIpcError('INVALID_PARAMS', 'too many keys');
  return keys;
}

function chooseOriginalAction(win: BrowserWindow, folders: ReturnType<typeof originalRecordFolders>, label: (id: string) => string) {
  return new Promise<'delete' | 'cancel' | number>(resolve => {
    const open: MenuItemConstructorOptions = { label: t('settings.sessionImport.openFolder'), enabled: folders.length > 0 };
    if (folders.length > 1) {
      open.submenu = folders.map(({ source, folder }, index) => ({
        label: (label(source) + '  ·  ' + folder).replaceAll('&', '&&'), click: () => resolve(index),
      }));
    } else {
      open.click = () => resolve(0);
    }
    Menu.buildFromTemplate([
      open,
      { type: 'separator' },
      { label: t('settings.sessionImport.remove.confirm'), click: () => resolve('delete') },
    ]).popup({ window: win, callback: () => setImmediate(() => resolve('cancel')) });
  });
}

export function registerSessionImportIpc(): void {
  invalidateImportScan();
  registerSessionImportRemoteResource();

  ipcMain.handle('local-db:session-import:scan', async (event, request?: { force?: unknown; includeOfficial?: unknown; forSettings?: unknown }): Promise<ImportScanResult> => {
    const official = request?.includeOfficial === true;
    const local = request?.forSettings === true && !isHostClientMode();
    if (official || local) assertTrustedAppRendererEvent(event);
    beginImportRecovery();
    return scanImportSources(request?.force === true, official, local ? event.sender : undefined);
  });

  ipcMain.handle('dialog:session-import-originals-menu', async (event, request?: { token?: unknown; group?: unknown; keys?: unknown }) => {
    assertTrustedAppRendererEvent(event);
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || isHostClientMode()) throwIpcError('PRECONDITION_FAILED', 'Local desktop required');
    const keys = keysOf(request);
    if (typeof request?.token !== 'string' || typeof request.group !== 'boolean' || !Array.isArray(request.keys) || keys.length !== request.keys.length) {
      throwIpcError('INVALID_PARAMS', 'Invalid selection');
    }
    const selection = { token: request.token, group: request.group, keys };
    const view = resolveLocalOriginals(event.sender, selection.token, keys);
    if (!view || (!selection.group && keys.length !== 1) || isAppSessionBoundaryPending()) return { status: 'changed' };
    const sessions = view.items.map(item => view.sessions.get(item.key)!);
    const officialDb = officialHistoryDatabase(desktopRuntime.scanPaths().appData, getActiveAppSession().dataOwnerId);
    const folders = originalRecordFolders(sessions, officialDb);
    const action = await chooseOriginalAction(win, folders, id => id === 'cindy-official'
      ? t('settings.sessionImport.official.name') : view.sources.find(s => s.id === id)?.label ?? id);
    if (action === 'cancel' || win.isDestroyed()) return { status: 'cancelled' };
    assertTrustedAppRendererEvent(event);
    if (isHostClientMode() || isAppSessionBoundaryPending() || !resolveLocalOriginals(event.sender, selection.token, keys)) {
      return { status: 'changed' };
    }
    if (action !== 'delete') {
      try {
        revealOriginalRecord(folders[action].file, file => shell.showItemInFolder(file));
        return { status: 'opened' };
      } catch {
        return { status: 'open-failed' };
      }
    }
    const result = await whileImportsIdle(() => deleteLocalOriginals(event.sender, selection, async prompt => {
      const labels = [...prompt.sources].map(([id, entry]) =>
        (id === 'cindy-official' ? t('settings.sessionImport.official.name') : entry.label) + ' × ' + entry.count);
      const name = prompt.target || (prompt.group ? t('settings.sessionImport.dialogue') : t('settings.sessionImport.untitled'));
      const { response } = await dialog.showMessageBox(win, {
        type: 'warning', noLink: true, defaultId: 0, cancelId: 0,
        title: t('settings.sessionImport.title'),
        message: t('settings.sessionImport.remove.title').replace('{{total}}', String(prompt.count)),
        detail: [name.replace(/[\x00-\x1f\u202a-\u202e]/g, ' ').slice(0, 180), labels.join(' · '),
          prompt.group ? t('settings.sessionImport.remove.group') : '', t('settings.sessionImport.remove.warning')].filter(Boolean).join('\n\n'),
        buttons: [t('settings.sessionImport.confirm.cancel'), t('settings.sessionImport.remove.confirm')],
      });
      if (response !== 1 || win.isDestroyed()) return false;
      assertTrustedAppRendererEvent(event);
      return true;
    }));
    return result ?? { status: 'busy' };
  });

  ipcMain.handle('local-db:session-import:start', async (event, request: unknown): Promise<ImportJobView> => {
    const keys = keysOf(request);
    const official = keys.some(isOfficialHistoryKey);
    if (official) assertTrustedAppRendererEvent(event);
    return startImport(keys, { allowOfficial: official });
  });

  ipcMain.handle('local-db:session-import:status', async (_e, request?: { requestId?: unknown }): Promise<ImportJobView | null> => {
    const captured = captureImportRequest();
    await recoverInterruptedImports();
    captured.preSend();
    const id = typeof request?.requestId === 'string' ? request.requestId : null;
    return id ? importJob(id) : latestImportJob();
  });

  ipcMain.handle('local-db:session-import:cancel', async (_e, request: { requestId?: unknown }): Promise<boolean> => {
    if (typeof request?.requestId !== 'string') throwIpcError('INVALID_PARAMS', 'requestId is required');
    return cancelImport(request.requestId);
  });

  ipcMain.handle('local-db:session-import:relocate', async (_e, request: { sessionId?: unknown; workingDir?: unknown }) => {
    if (typeof request?.sessionId !== 'string' || typeof request?.workingDir !== 'string') {
      throwIpcError('INVALID_PARAMS', 'sessionId and workingDir are required');
    }
    await relocateImportedSession(request.sessionId, request.workingDir);
    return { ok: true };
  });
}
