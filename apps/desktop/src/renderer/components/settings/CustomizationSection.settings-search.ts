import { TAB_LABEL_KEY } from '@/lib/tabLabels';
import { defineSettings, type SettingsSearchModule } from './settingsSearchTypes';

export const customizationSettings = defineSettings({
  customization: {
    id: 'customization',
    tab: 'customization',
    targetId: 'settings-panel-customization',
    titleKey: TAB_LABEL_KEY.customization,
    sectionKey: TAB_LABEL_KEY.customization,
  },
  sync: {
    id: 'customization.sync',
    tab: 'customization',
    targetId: 'settings-search-target-customization-sync',
    titleKey: 'settings.customization.syncTitle',
    descriptionKey: 'settings.customization.hint',
    sectionKey: TAB_LABEL_KEY.customization,
  },
});

export default {
  id: 'customization',
  order: -1,
  entries: Object.values(customizationSettings),
} satisfies SettingsSearchModule;
