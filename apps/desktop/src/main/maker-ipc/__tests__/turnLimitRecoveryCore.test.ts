import { describe, expect, it, vi } from 'vitest';
import type { AgentInputProjection } from '../../../shared/agentInputQueue.js';
import { resetTurnLimitContext, type TurnLimitReset } from '../turnLimitRecoveryCore.js';

function fixture(patch: Partial<AgentInputProjection> = {}) {
  const state: AgentInputProjection = { sessionId: 'target', pendingQueue: [], steeringQueueClientIds: [],
    queuePaused: false, queueExpanded: false, queueInteractionLocks: [], queueEditLocks: [], queueAbortPending: false,
    error: null, recovery: null, errorRetryText: null, credentialSwitchWait: null, ...patch };
  const rebuild = vi.fn<Parameters<typeof resetTurnLimitContext>[1]['rebuild']>(async (_id, guard, options) => {
    guard(); options.onHandoff('history', 'history');
  });
  const request: TurnLimitReset = { targetSessionId: 'target', inputClientId: 'input', expectedGeneration: 1, allowIdle: true };
  const ports = { assertCurrent: vi.fn(), busy: vi.fn(() => false), projection: () => state, rebuild };
  return { state, request, ports, rebuild };
}

describe('turn limit reset core', () => {
  it('requires explicit idle opt-in and passes the latest input to the existing non-sending rebuild', async () => {
    const { request, ports, rebuild } = fixture();
    expect(await resetTurnLimitContext({ ...request, allowIdle: false }, ports)).toBe(false);
    expect(rebuild).not.toHaveBeenCalled();
    expect(await resetTurnLimitContext(request, ports)).toBe(true);
    expect(rebuild).toHaveBeenCalledWith('target', expect.any(Function), {
      userClientId: 'input', turnLimit: 'continue', onHandoff: expect.any(Function),
    });
  });

  it.each<Partial<AgentInputProjection>>([
    { turnInProgress: true }, { queuePaused: true }, { queueInteractionLocks: ['interaction'] },
    { queueEditLocks: ['edit'] }, { continuationInFlightClientId: 'pending' },
    { error: 'other-error' }, { tailRecovery: { id: 'stopped', action: 'continue' } },
  ])('leaves active or unresolved work untouched for %j', async patch => {
    const { request, ports, rebuild } = fixture(patch);
    expect(await resetTurnLimitContext(request, ports)).toBe(false);
    expect(rebuild).not.toHaveBeenCalled();
  });

  it('rechecks the queue and account state immediately before the rebuild commits', async () => {
    const { state, request, ports, rebuild } = fixture();
    rebuild.mockImplementationOnce(async (_id, guard) => { state.turnInProgress = true; guard(); });
    expect(await resetTurnLimitContext(request, ports)).toBe(false);
    state.turnInProgress = false;
    ports.busy.mockReturnValue(true);
    expect(await resetTurnLimitContext(request, ports)).toBe(false);
    expect(rebuild).toHaveBeenCalledOnce();
  });

  it('requires the existing error identity for the original recovery path', async () => {
    const { request, ports, rebuild } = fixture({ error: 'session_turn_limit_exceeded',
      errorPersistId: 'error', tailRecovery: { id: 'failure', action: 'retry', targetClientId: 'input' },
      recovery: { kind: 'active-turn', item: { clientId: 'input', createOpts: { agentKind: 'codex', workingDir: '/repo' } } as never } });
    expect(await resetTurnLimitContext({ ...request, allowIdle: false }, ports)).toBe(false);
    expect(await resetTurnLimitContext({ ...request, allowIdle: false, errorClientId: 'error' }, ports)).toBe(true);
    expect(rebuild).toHaveBeenCalledOnce();
  });
});
