export interface OfficialHistoryCandidate {
  id: string;
  title: string;
  cwd: string | null;
  createdAt: number;
  updatedAt: number;
  archived: boolean;
  sizeBytes: number;
  newMessages: number;
}

export type OfficialHistoryAction = { action: 'scan' } | { action: 'import'; sessionId: string };

export type OfficialHistorySyncResult =
  | { status: 'scanned'; candidates: OfficialHistoryCandidate[]; skipped: number; current: number }
  | { status: 'done'; sessions: number; messages: number; skipped: number }
  | { status: 'missing' | 'busy' | 'unavailable' | 'failed' };
