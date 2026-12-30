import type { AgentInputProjection } from '../../shared/agentInputQueue.js';

export interface TurnLimitReset {
  targetSessionId: string;
  inputClientId: string;
  errorClientId?: string;
  allowIdle?: boolean;
  expectedGeneration: number;
}

export interface TurnLimitRetry {
  sourceClientId: string;
  continuing: boolean;
}

export function isSessionTurnLimitError(input: unknown): boolean {
  let current = input;
  for (let depth = 0; depth < 6; depth++) {
    if (typeof current === 'string') {
      if (current === 'session_turn_limit_exceeded') return true;
      if (current.length > 65536) return false;
      try { current = JSON.parse(current); } catch { return false; }
    } else if (current && typeof current === 'object' && !Array.isArray(current)) {
      const data = current as Record<string, unknown>;
      if (data.code !== undefined) return data.code === 'session_turn_limit_exceeded';
      current = data.error ?? data.message;
    } else return false;
  }
  return false;
}

export async function resetTurnLimitContext(request: TurnLimitReset, ports: {
  assertCurrent(): void;
  busy(): boolean;
  projection(): AgentInputProjection;
  rebuild(id: string, assertCurrent: () => void, options: {
    userClientId: string; turnLimit: 'continue'; onHandoff(full: string, forRetry: string): void;
  }): Promise<void>;
}): Promise<boolean> {
  const { targetSessionId, inputClientId, errorClientId } = request;
  const initial = ports.projection();
  const failure = initial.tailRecovery?.id;
  const idle = request.allowIdle === true && !errorClientId && !initial.error;
  const ready = (state: AgentInputProjection) => {
    ports.assertCurrent();
    if (state.sessionId !== targetSessionId || !inputClientId) return false;
    if (idle) {
      if (state.error || state.recovery || state.tailRecovery || state.continuationInFlightClientId) return false;
    } else {
      if (!errorClientId || !failure || state.tailRecovery?.id !== failure ||
          !isSessionTurnLimitError(state.error) || (state.errorPersistId && state.errorPersistId !== errorClientId) ||
          state.recovery?.kind !== 'active-turn' || state.recovery.item.clientId !== inputClientId) return false;
      const item = state.recovery.item;
      if (item.sharedTaskAuthor || item.peerInbox || item.createOpts.remoteHostId) return false;
    }
    return !state.turnInProgress &&
      !state.pendingQueue.length && !state.queuePaused && !state.queueAbortPending && !state.queueInteractionLocks.length &&
      !state.queueEditLocks.length && !state.steeringQueueClientIds.length && !state.credentialSwitchWait &&
      !state.autoResumePending && !state.usageLimitWait && !state.networkRecoveryWait && !ports.busy();
  };
  if (!ready(initial)) return false;
  const changed = new Error('Turn limit reset superseded');
  let committed = false;
  try {
    await ports.rebuild(targetSessionId, () => {
      if (!ready(ports.projection())) throw changed;
    }, { userClientId: inputClientId, turnLimit: 'continue', onHandoff: () => { committed = true; } });
  } catch (error) {
    if (error === changed) return false;
    throw error;
  }
  return committed;
}
