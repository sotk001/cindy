export interface OfficialHistoryCandidate {
  id: string;
  title: string;
  cwd: string | null;
  createdAt: number;
  updatedAt: number;
  archived: boolean;
  sizeBytes: number;
  newMessages: number;
  revision: string;
}

export type OfficialHistoryAction =
  | { action: 'scan' }
  | { action: 'import'; sessionId: string }
  | { action: 'delete'; originals: Array<{ id: string; revision: string }> };

export type OfficialHistorySyncResult =
  | { status: 'scanned'; candidates: OfficialHistoryCandidate[]; skipped: number; current: number }
  | { status: 'done'; sessions: number; messages: number; skipped: number }
  | { status: 'missing' | 'busy' | 'unavailable' | 'failed' };
