import { AsyncLocalStorage } from 'node:async_hooks';
import type { RoutingDecision } from '@cindy/anthropic-compat-proxy';

const direct = new AsyncLocalStorage<boolean>();
let readMode: (providerId: string) => 'direct' | 'system' = () => 'system';

export function setProviderProxyModeReader(reader: typeof readMode): void {
  readMode = reader;
}

export function providerUsesDirectConnection(providerId?: string | null): boolean {
  return !!providerId && readMode(providerId) === 'direct';
}

export function directProviderRequest(): boolean {
  return direct.getStore() === true;
}

export function withProviderProxyMode<T>(providerId: string | null | undefined, run: () => T): T {
  return providerId ? direct.run(providerUsesDirectConnection(providerId), run) : run();
}

export function applyProviderProxyMode(providerId: string | null | undefined, route: RoutingDecision | null): RoutingDecision | null {
  if (!providerUsesDirectConnection(providerId)) return route;
  const handler = route?.localHandler;
  return handler
    ? { ...route, localHandler: request => direct.run(true, () => handler(request)) }
    : { ...route, directConnection: true };
}
