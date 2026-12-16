// SPDX-License-Identifier: AGPL-3.0-or-later
/** Mục cài đặt + lối tắt menu của bundle Extension. */
import type { SettingsItem } from '@/composables/use-settings-nav';

export const eeSettingsItems: Record<string, SettingsItem[]> = {
  customer: [
    { id: 'lead-pool', label: 'Lead Pool (chia lead)', icon: 'mdi-gift-outline', route: '/settings/crm/lead-pool', permission: 'admin', resource: 'settings', aliases: ['lead pool', 'nhận lead', 'chia lead', 'kho lead', 'nhận khách'] },
  ],
  channels: [
    { id: 'facebook-leads', label: 'Facebook Lead Ads', icon: 'mdi-facebook', route: '/settings/channels/facebook', permission: 'admin', resource: 'settings', aliases: ['facebook', 'lead ads', 'form quảng cáo', 'fb'] },
  ],
};

export interface TopNavShortcut {
  to: string;
  title: string;
  icon: string;
  resource: string;
}

export const eeTopNavShortcuts: TopNavShortcut[] = [
  { to: '/settings/crm/lead-pool', title: 'Lead Pool', icon: 'mdi-gift-outline', resource: 'settings' },
  { to: '/settings/channels/facebook', title: 'Facebook Lead Ads', icon: 'mdi-facebook', resource: 'settings' },
];
