// SPDX-License-Identifier: AGPL-3.0-or-later
/** Route của bundle Extension (Marketing đầy đủ, Lead Pool, Facebook Lead Ads, báo cáo Automation). */
import './ee.css';
import type { RouteRecordRaw } from 'vue-router';

export const eeSettingsChildren: RouteRecordRaw[] = [
  { path: 'crm/lead-pool', name: 'Settings.LeadPool', component: () => import('./views/LeadPoolSettings.vue'), meta: { resource: 'settings' } },
  { path: 'channels/facebook', name: 'Settings.FacebookLeads', component: () => import('./views/FacebookLeadsSettings.vue'), meta: { resource: 'settings' } },
];

export const eeReportsChildren: RouteRecordRaw[] = [
  { path: 'automation', name: 'Reports.Automation', component: () => import('./views/AutomationReport.vue'), meta: { resource: 'trigger' } },
];

export const eeTopRoutes: RouteRecordRaw[] = [
  {
    path: '/marketing',
    component: () => import('./views/MarketingShell.vue'),
    meta: { requiresAuth: true },
    children: [
      { path: '', redirect: '/marketing/broadcasts' },
      { path: 'broadcasts', name: 'Mkt.Broadcasts', component: () => import('./views/BroadcastsView.vue'), meta: { requiresAuth: true, resource: 'broadcast' } },
      { path: 'broadcasts/:id', name: 'Mkt.BroadcastDetail', component: () => import('./views/BroadcastDetailView.vue'), meta: { requiresAuth: true, resource: 'broadcast' } },
      { path: 'sequences', name: 'Mkt.Sequences', component: () => import('./views/SequencesView.vue'), meta: { requiresAuth: true, resource: 'sequence' } },
      { path: 'triggers', name: 'Mkt.Triggers', component: () => import('./views/TriggersView.vue'), meta: { requiresAuth: true, resource: 'trigger' } },
      { path: 'care-sessions', name: 'Mkt.CareSessions', component: () => import('./views/CareSessionsView.vue'), meta: { requiresAuth: true, resource: 'care_session' } },
      { path: 'blocks', name: 'Mkt.Blocks', component: () => import('./views/BlocksView.vue'), meta: { requiresAuth: true, resource: 'block' } },
      { path: 'lists', name: 'Mkt.Lists', component: () => import('@/views/marketing/ListsView.vue'), meta: { requiresAuth: true, resource: 'customer_list' } },
      { path: 'lists/:id', name: 'Mkt.ListDetail', component: () => import('@/views/marketing/ListDetailView.vue'), meta: { requiresAuth: true, resource: 'customer_list' } },
      { path: 'group-scan', name: 'Mkt.GroupScan', component: () => import('@/views/GroupScanView.vue'), meta: { requiresAuth: true } },
    ],
  },
];
