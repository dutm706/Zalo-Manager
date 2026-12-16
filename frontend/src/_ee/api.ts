// SPDX-License-Identifier: AGPL-3.0-or-later
/** API client cho Automation / Marketing / Lead Pool / Facebook Lead Ads. */
import { api } from '@/api/index';

const d = <T>(p: Promise<{ data: T }>) => p.then((r) => r.data);

// ── Tra cứu dùng chung ──
export interface Nick { id: string; displayName: string | null; status: string; archivedAt?: string | null }
export interface NamedItem { id: string; name: string; color?: string | null }
export const lookups = {
  nicks: () => d<Nick[]>(api.get('/zalo-accounts')).then((l) => l.filter((n) => !n.archivedAt)),
  statuses: () => d<{ statuses: NamedItem[] }>(api.get('/settings/statuses')).then((r) => r.statuses ?? []),
  tags: () => d<{ tags: NamedItem[] }>(api.get('/tags', { params: { scope: 'crm', limit: 500 } })).then((r) => r.tags ?? []),
  lists: () => d<{ lists: NamedItem[] }>(api.get('/customer-lists', { params: { status: 'active', limit: 500 } })).then((r) => r.lists ?? []),
  users: () => d<{ users: Array<{ id: string; fullName: string }> }>(api.get('/users')).then((r) => r.users ?? []),
};

// ── Khối ──
export type BlockItem =
  | { type: 'text'; text: string; variants?: string[]; styles?: unknown[] }
  | { type: 'image' | 'video' | 'file'; url: string; caption?: string; mediaAssetId?: string; filename?: string; thumbnailUrl?: string }
  | { type: 'album'; items: Array<{ url: string; caption?: string; mediaAssetId?: string }> };

export interface BlockRow {
  id: string; name: string; actionType: string; content: { items?: BlockItem[]; statusId?: string; [k: string]: unknown };
  folderId: string | null; folder?: { id: string; name: string; visibility: string } | null;
  usageCount: number; lastUsedAt: string | null; updatedAt: string; createdBy?: { fullName: string } | null;
}
export interface FolderRow { id: string; name: string; visibility: 'public' | 'private'; blockCount: number }

export const blocksApi = {
  list: (params: Record<string, string | undefined> = {}) => d<BlockRow[]>(api.get('/automation/blocks', { params })),
  get: (id: string) => d<BlockRow>(api.get(`/automation/blocks/${id}`)),
  create: (b: Partial<BlockRow>) => d<BlockRow>(api.post('/automation/blocks', b)),
  update: (id: string, b: Partial<BlockRow>) => d<BlockRow>(api.patch(`/automation/blocks/${id}`, b)),
  duplicate: (id: string) => d<BlockRow>(api.post(`/automation/blocks/${id}/duplicate`)),
  archive: (id: string) => d(api.delete(`/automation/blocks/${id}`)),
  preview: (id: string, contactId?: string, nickId?: string) =>
    d<{ ok: boolean; resolved?: Array<{ messageType: string; payload: any }>; error?: string; detail?: string }>(api.post(`/automation/blocks/${id}/preview`, { contactId, nickId })),
  folders: () => d<FolderRow[]>(api.get('/automation/block-folders')),
  createFolder: (name: string, visibility: string) => d<FolderRow>(api.post('/automation/block-folders', { name, visibility })),
  updateFolder: (id: string, b: Partial<FolderRow>) => d(api.patch(`/automation/block-folders/${id}`, b)),
  deleteFolder: (id: string) => d(api.delete(`/automation/block-folders/${id}`)),
};

// ── Chuỗi + phiên ──
export interface SequenceRules { hourStart: number; hourEnd: number; gapMinSec: number; gapMaxSec: number; onReply: 'stop' | 'pause' | 'continue'; pauseHours: number }
export interface SequenceStep { id?: string; blockId: string | null; delayMinutes: number; jitterMinutes: number; block?: { id: string; name: string; archivedAt: string | null } | null }
export interface SequenceRow {
  id: string; name: string; description: string | null; enabled: boolean; rules: SequenceRules;
  stepCount?: number; activeSessions?: number; enrolledCount: number; completedCount: number; failedCount: number; replyCountCached: number;
  sequenceSteps?: SequenceStep[]; updatedAt: string;
}
export const sequencesApi = {
  list: () => d<SequenceRow[]>(api.get('/automation/sequences')),
  get: (id: string) => d<SequenceRow>(api.get(`/automation/sequences/${id}`)),
  create: (b: unknown) => d<SequenceRow>(api.post('/automation/sequences', b)),
  update: (id: string, b: unknown) => d<SequenceRow>(api.patch(`/automation/sequences/${id}`, b)),
  remove: (id: string) => d(api.delete(`/automation/sequences/${id}`)),
  enroll: (id: string, contactIds: string[], nickId?: string) => d<Record<string, number>>(api.post(`/automation/sequences/${id}/enroll`, { contactIds, nickId })),
};

export interface CareSessionRow {
  id: string; state: string; closedReason: string | null; openedAt: string; closedAt: string | null;
  nextStepIdx: number | null; nextRunAt: string | null; pausedUntil: string | null; lastReplyAt: string | null;
  contact: { id: string; fullName: string | null; crmName: string | null; phone: string | null } | null;
  nick: { id: string; displayName: string | null } | null;
  sequence: { id: string; name: string; stepCount: number } | null;
}
export const sessionsApi = {
  list: (params: Record<string, string | number | undefined>) => d<{ total: number; items: CareSessionRow[] }>(api.get('/automation/care-sessions', { params })),
  events: (id: string) => d<Array<{ id: string; eventType: string; payload: any; createdAt: string }>>(api.get(`/automation/care-sessions/${id}/events`)),
  close: (id: string) => d(api.post(`/automation/care-sessions/${id}/close`)),
  pause: (id: string, hours: number) => d(api.post(`/automation/care-sessions/${id}/pause`, { hours })),
  resume: (id: string) => d(api.post(`/automation/care-sessions/${id}/resume`)),
  automationEvents: (params: Record<string, string | number | undefined>) =>
    d<Array<{ id: string; eventType: string; summary: string | null; eventPriority: string; category: string | null; createdAt: string; contactId: string | null }>>(api.get('/automation/events', { params })),
};

// ── Trigger ──
export interface TriggerRow {
  id: string; name: string; eventType: string; enabled: boolean; sequenceId: string | null; sequence?: { id: string; name: string } | null;
  eventFilter: { nickIds?: string[]; keywords?: string[]; matchMode?: string; listId?: string | null; allowReenter?: boolean } | null;
  sequenceStartDelaySeconds: number | null; closeConditions: { onStatusIds?: string[] } | null; enrolled: number; active: number;
}
export const triggersApi = {
  list: () => d<TriggerRow[]>(api.get('/automation/triggers')),
  create: (b: unknown) => d<TriggerRow>(api.post('/automation/triggers', b)),
  update: (id: string, b: unknown) => d<TriggerRow>(api.patch(`/automation/triggers/${id}`, b)),
  remove: (id: string) => d(api.delete(`/automation/triggers/${id}`)),
};

// ── Chiến dịch ──
export interface Segment { contactIds?: string[]; listIds: string[]; statusIds: string[]; tagIds: string[]; nickIds: string[]; onlyFriends: boolean; excludeContactedDays: number; allContacts: boolean }
export interface Pacing { hourStart: number; hourEnd: number; gapMinSec: number; gapMaxSec: number; maxPerNickPerHour: number }
export interface BroadcastRow {
  id: string; name: string; description: string | null; blockId: string; blockName?: string | null; state: string;
  segmentSpec: Segment; pacing: Pacing; scheduleKind: 'now' | 'scheduled' | 'recurring'; scheduledAt: string | null;
  recurringSpec: { kind: 'daily' | 'weekly'; time: string; weekdays: number[] } | null;
  totalRecipients: number; sentCount: number; failedCount: number; startedAt: string | null; completedAt: string | null; createdAt: string;
  runNo?: number; workerStats?: { lastError?: string } | null;
}
export interface BroadcastDetail extends BroadcastRow {
  block: { id: string; name: string } | null;
  statusCounts: Record<string, number>;
  perNick: Array<{ nickId: string; name: string | null; status: string; counts: Record<string, number> }>;
}
export interface AudiencePreview { matched: number; reachable: number; unreachable: number; perNick: Array<{ nickId: string; name: string | null; status: string; count: number }> }
export const broadcastsApi = {
  list: () => d<BroadcastRow[]>(api.get('/marketing/broadcasts')),
  get: (id: string) => d<BroadcastDetail>(api.get(`/marketing/broadcasts/${id}`)),
  recipients: (id: string, params: Record<string, string | number | undefined>) =>
    d<{ total: number; items: Array<{ id: string; status: string; error: string | null; sentAt: string | null; nickId: string; contact: { fullName: string | null; crmName: string | null; phone: string | null } | null }> }>(api.get(`/marketing/broadcasts/${id}/recipients`, { params })),
  preview: (segmentSpec: Segment) => d<AudiencePreview>(api.post('/marketing/broadcasts/preview-audience', { segmentSpec }, { timeout: 120_000 })),
  create: (b: unknown) => d<BroadcastRow>(api.post('/marketing/broadcasts', b)),
  update: (id: string, b: unknown) => d<BroadcastRow>(api.patch(`/marketing/broadcasts/${id}`, b)),
  remove: (id: string) => d(api.delete(`/marketing/broadcasts/${id}`)),
  duplicate: (id: string) => d<BroadcastRow>(api.post(`/marketing/broadcasts/${id}/duplicate`)),
  action: (id: string, action: 'start' | 'pause' | 'resume' | 'cancel') => d<any>(api.post(`/marketing/broadcasts/${id}/${action}`, {}, { timeout: 120_000 })),
  workers: () => d<Array<{ nickId: string; processed: number; lastActionAt: string | null; nextAllowedAt: string | null; lastError: string | null }>>(api.get('/marketing/nick-workers')),
};

// ── Lead Pool ──
export interface LeadContact {
  id: string; fullName: string | null; crmName: string | null; phone: string | null; gender: string | null; source: string | null;
  leadScore: number; lastInteractionAt: string | null; notes: string | null; statusRef: { name: string; color: string | null } | null;
  conversations: Array<{ id: string; zaloAccountId: string }>;
}
export interface LeadRequestRow { id: string; source: string; requestedAt: string; expiresAt: string; contact: LeadContact }
export interface LeadMe {
  enabled: boolean; canRequest: boolean; reason: string | null; usedToday: number; limit: number; cooldownUntil: string | null;
  pendingNoteLeadId: string | null; noteMinLength: number; greetings: string[]; activeLeads: LeadRequestRow[];
}
export const leadPoolApi = {
  me: () => d<LeadMe>(api.get('/lead-pool/me')),
  request: () => d<LeadRequestRow>(api.post('/lead-pool/request')),
  note: (id: string, content: string) => d(api.post(`/lead-pool/requests/${id}/note`, { content })),
  giveBack: (id: string) => d(api.post(`/lead-pool/requests/${id}/return`)),
  config: () => d<Record<string, any>>(api.get('/lead-pool/config')),
  saveConfig: (b: Record<string, unknown>) => d(api.put('/lead-pool/config', b)),
  stats: () => d<Array<{ userId: string; fullName: string; today: number; holding: number }>>(api.get('/lead-pool/stats')),
  distributions: (params: Record<string, string | number | undefined>) => d<{ total: number; items: any[] }>(api.get('/lead-pool/distributions', { params })),
  bonus: (userId: string, count: number, reason: string) => d(api.post('/lead-pool/bonus', { userId, count, reason })),
};

// ── Facebook Lead Ads ──
export const facebookApi = {
  config: () => d<{ appId: string | null; hasSecret: boolean; webhookVerifyToken: string | null; webhookUrl: string }>(api.get('/integrations/facebook/config')),
  saveConfig: (b: { appId?: string; appSecret?: string; webhookVerifyToken?: string }) => d(api.put('/integrations/facebook/config', b)),
  connect: (userAccessToken: string) => d<Array<{ id: string; pageName: string; status: string; lastError: string | null }>>(api.post('/integrations/facebook/pages/connect', { userAccessToken }, { timeout: 60_000 })),
  pages: () => d<Array<{ id: string; pageId: string; pageName: string; status: string; lastError: string | null; _count: { mappings: number } }>>(api.get('/integrations/facebook/pages')),
  removePage: (id: string) => d(api.delete(`/integrations/facebook/pages/${id}`)),
  forms: (pageConnId: string) => d<Array<{ id: string; name: string; status: string; leads_count?: number; questions?: Array<{ key: string; label: string; type: string }> }>>(api.get(`/integrations/facebook/pages/${pageConnId}/forms`)),
  mappings: () => d<Array<{ id: string; formId: string; formName: string; enabled: boolean; fieldMap: Record<string, string>; pageConnection: { pageName: string }; customerList: { id: string; name: string } }>>(api.get('/integrations/facebook/mappings')),
  saveMapping: (b: unknown) => d(api.post('/integrations/facebook/mappings', b)),
  updateMapping: (id: string, b: unknown) => d(api.patch(`/integrations/facebook/mappings/${id}`, b)),
  removeMapping: (id: string) => d(api.delete(`/integrations/facebook/mappings/${id}`)),
  sync: (id: string) => d<{ fetched: number; created: number }>(api.post(`/integrations/facebook/mappings/${id}/sync`, {}, { timeout: 120_000 })),
  events: (status?: string) => d<Array<{ id: string; leadgenId: string; createdAt: string; processedAt: string | null; error: string | null; name: string | null; phone: string | null; campaign: string | null }>>(api.get('/integrations/facebook/events', { params: { status } })),
  retry: (id: string) => d<{ processedAt: string | null; error: string | null }>(api.post(`/integrations/facebook/events/${id}/retry`)),
  listSales: (listId: string) => d<{ leadNotifyEnabled: boolean; shareableToPool: boolean; sales: Array<{ userId: string; weight: number; enabled: boolean; user: { fullName: string } }> }>(api.get(`/integrations/facebook/lists/${listId}/sales`)),
  saveListSales: (listId: string, b: unknown) => d(api.put(`/integrations/facebook/lists/${listId}/sales`, b)),
};

export const errMsg = (e: any, fallback = 'Có lỗi xảy ra') => e?.response?.data?.error || e?.response?.data?.detail || e?.message || fallback;
