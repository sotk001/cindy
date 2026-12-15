import { ownerScopedPath } from '../ownerContext.js';
import { desktopMakerLogger } from './logger-adapter.js';
import { createOverrideSettingsFile } from './override-settings-file.js';

const store = createOverrideSettingsFile<{ direct: string[] }>({
  filePath: () => ownerScopedPath('provider-proxy-prefs.json'),
  defaults: { direct: [] },
  normalize(raw: unknown) {
    const ids = raw && typeof raw === 'object' && 'direct' in raw ? raw.direct : undefined;
    return { direct: Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string' && !!id && id.length <= 256) : [] };
  },
  log: desktopMakerLogger.child('provider-proxy'),
  label: 'provider-proxy',
  maxBytes: 256 * 1024,
});

export function readProviderProxyMode(providerId: string): 'system' | 'direct' {
  store.invalidateIfChanged(500);
  return store.read().direct.includes(providerId) ? 'direct' : 'system';
}

export function setProviderProxyMode(providerId: string, mode: 'system' | 'direct') {
  store.invalidateIfChanged();
  const direct = new Set(store.readStrict().direct);
  if (mode === 'direct') direct.add(providerId);
  else direct.delete(providerId);
  store.writePatch({ direct: [...direct] });
}
