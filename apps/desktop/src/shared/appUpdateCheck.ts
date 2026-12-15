export type CheckForUpdateResult =
  | 'ready'
  | 'manifest_failed'
  | 'download_failed'
  | 'manual_download'
  | 'idle';

export type ManualUpdateCheckResponse =
  | { result: CheckForUpdateResult | 'downloading' }
  | { result: 'channel_version'; version: string };
