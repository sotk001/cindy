import { requestUpdateBannerReveal } from '@/hooks/useUpdateBannerDismiss';
import { toast } from '@/lib/toast';

type Translate = (key: string, options?: { version: string }) => string;

export async function checkForUpdateWithToast(t: Translate): Promise<void> {
  const response = await window.electronAPI.checkForUpdate();
  switch (response.result) {
    case 'channel_version':
      toast.info(t('titleBar.updateCheckToast.channelVersion', { version: response.version }));
      break;
    case 'idle':
      toast.success(t('titleBar.updateCheckToast.alreadyLatest'));
      break;
    case 'downloading':
      requestUpdateBannerReveal();
      toast.warning(t('titleBar.updateCheckToast.downloading'));
      break;
    case 'ready':
      requestUpdateBannerReveal();
      toast.success(t('titleBar.updateCheckToast.ready'));
      break;
    case 'manifest_failed':
      toast.error(t('titleBar.updateCheckToast.manifestFailed'));
      break;
    case 'download_failed':
      toast.error(t('titleBar.updateCheckToast.downloadFailed'));
      break;
    case 'manual_download':
      toast.warning(t('titleBar.updateCheckToast.manualDownload'));
      break;
  }
}
