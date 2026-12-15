import { pluginEngineKeyFromProviderId, pluginEngineSettingsPath } from '../../../shared/pluginEngines';

export const PROVIDER_SELECT_PARAM = 'selectProvider';

export const PROVIDER_SHARE_MANAGE_PARAM = 'shareProvider';

export const PROVIDER_SHARE_RECEIVED_PARAM = 'receivedShare';

export function providerShareManagePath(providerId: string): string {
  const params = new URLSearchParams({ tab: 'providers', [PROVIDER_SHARE_MANAGE_PARAM]: providerId });
  return `/settings?${params.toString()}`;
}

export function providersSettingsPath(target?: { shareId: string } | { providerId: string }): string {
  const params = new URLSearchParams({ tab: 'providers' });
  if (target && 'shareId' in target) {
    params.set(PROVIDER_SHARE_RECEIVED_PARAM, target.shareId);
  } else if (target?.providerId) {
    const engineKey = pluginEngineKeyFromProviderId(target.providerId);
    if (engineKey) return pluginEngineSettingsPath(engineKey);
    params.set(PROVIDER_SELECT_PARAM, target.providerId);
  }
  return `/settings?${params.toString()}`;
}
