import { afterEach, expect, it, vi } from 'vitest';
import { createOutboundTransport } from '../outbound-fetch.js';
import {
  applyProviderProxyMode,
  directProviderRequest,
  setProviderProxyModeReader,
  withProviderProxyMode,
} from '../providerProxyPolicy.js';

afterEach(() => setProviderProxyModeReader(() => 'system'));

it('keeps routes and concurrent requests independent for providers sharing a host', async () => {
  const upstream = 'https://example.test/v1';
  const route = { upstreamOverride: upstream };
  const resolveProxy = vi.fn(() => null);
  const transport = createOutboundTransport(resolveProxy, { warn: vi.fn(), debug: vi.fn() });
  try {
    expect(applyProviderProxyMode('one', route)).toBe(route);
    setProviderProxyModeReader(id => id === 'one' ? 'direct' : 'system');
    expect(applyProviderProxyMode('one', route)?.directConnection).toBe(true);
    expect(applyProviderProxyMode('two', route)).toBe(route);
    const fetchRoute = async () => {
      await Promise.resolve();
      await transport.resolveOutboundDispatcher(upstream);
      return directProviderRequest();
    };
    expect(await Promise.all([withProviderProxyMode('one', fetchRoute), withProviderProxyMode('two', fetchRoute)]))
      .toEqual([true, false]);
    expect(resolveProxy).toHaveBeenCalledOnce();
    setProviderProxyModeReader(() => 'system');
    expect(await withProviderProxyMode('one', fetchRoute)).toBe(false);
    expect(resolveProxy).toHaveBeenCalledTimes(2);
  } finally {
    await transport.resetOutboundFetchStateForTest();
  }
});
