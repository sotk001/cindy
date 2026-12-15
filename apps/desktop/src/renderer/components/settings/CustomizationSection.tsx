import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDownToLine } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { SettingsCard, SettingsNotice, SettingsRow, SettingsSection } from '@/components/ui/settings-rows';
import { emitRefresh } from '@/lib/sessionsBus';
import type { OfficialHistorySyncResult } from '../../../shared/officialHistorySync';
import { customizationSettings } from './CustomizationSection.settings-search';

export function CustomizationSection() {
  const { t } = useTranslation();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<OfficialHistorySyncResult | null>(null);
  const running = useRef(false);

  async function sync() {
    if (running.current) return;
    running.current = true;
    setConfirming(false);
    setResult(null);
    setPending(true);
    try {
      const next = await window.electronAPI.localDb.maintenance.syncOfficialHistory();
      setResult(next);
      if (next.status === 'done' && next.messages) emitRefresh();
    } catch {
      setResult({ status: 'failed' });
    } finally {
      running.current = false;
      setPending(false);
    }
  }

  return (
    <div role="tabpanel" id={customizationSettings.customization.targetId} aria-labelledby="settings-tab-customization">
      <SettingsSection variant="page" title={t(customizationSettings.customization.titleKey)}>
        <SettingsCard id={customizationSettings.sync.targetId}>
          <SettingsRow
            title={t(customizationSettings.sync.titleKey)}
            hint={t('settings.customization.hint')}
            trailing={
              <Button size="sm" disabled={pending} aria-busy={pending} onClick={() => setConfirming(true)}>
                <ArrowDownToLine size={14} aria-hidden />
                {pending ? t('settings.customization.pending') : t('settings.customization.sync')}
              </Button>
            }
          />
        </SettingsCard>
        {result && (
          <SettingsNotice tone={result.status === 'done' ? 'info' : 'error'}>
            {result.status === 'done' ? (
              <div role="status">
                {result.messages ? t('settings.customization.done', { sessions: result.sessions, messages: result.messages })
                  : t('settings.customization.current')}
                {result.skipped > 0 && <p>{t('settings.customization.skipped', { skipped: result.skipped })}</p>}
              </div>
            ) : t('settings.customization.' + result.status)}
          </SettingsNotice>
        )}
      </SettingsSection>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('settings.customization.confirmTitle')}
        description={t('settings.customization.confirmBody')}
        confirmText={t('settings.customization.sync')}
        onConfirm={() => void sync()}
      />
    </div>
  );
}
