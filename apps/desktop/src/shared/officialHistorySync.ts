export type OfficialHistorySyncResult =
  | { status: 'done'; sessions: number; messages: number; skipped: number }
  | { status: 'missing' | 'busy' | 'unavailable' | 'failed' };
