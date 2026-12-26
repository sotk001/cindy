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
