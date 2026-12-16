<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Trigger: sự kiện (khách nhắn lần đầu, từ khoá, kết bạn, vào tệp…) tự đưa khách vào chuỗi chăm sóc. -->
<template>
  <div class="ee-page">
    <div class="ee-top">
      <div>
        <div class="ee-title">Trigger tự động</div>
        <div class="ee-sub">Khi sự kiện xảy ra, khách tự vào chuỗi chăm sóc đã chọn — mỗi khách chỉ vào 1 lần (trừ khi cho phép vào lại).</div>
      </div>
      <div class="ee-actions">
        <button v-if="auth.canAccess('trigger', 'create')" class="btn btn-primary btn-sm" @click="openEditor()"><v-icon size="16">mdi-plus</v-icon> Tạo trigger</button>
      </div>
    </div>

    <div class="ee-body">
      <div v-if="loading" class="ee-empty"><v-progress-circular indeterminate size="28" /></div>
      <div v-else-if="!rows.length" class="ee-empty"><v-icon size="40">mdi-lightning-bolt-outline</v-icon><div>Chưa có trigger nào</div></div>
      <div v-else class="ee-tbl-wrap">
        <table class="tbl">
          <thead><tr><th>Tên</th><th>Khi</th><th>Điều kiện</th><th>Vào chuỗi</th><th>Đã vào / Đang chạy</th><th>Bật</th><th /></tr></thead>
          <tbody>
            <tr v-for="t in rows" :key="t.id">
              <td class="cell-strong"><a class="ee-link" @click="openEditor(t)">{{ t.name }}</a></td>
              <td>{{ eventTitle(t.eventType) }}</td>
              <td class="ee-muted">{{ describeFilter(t) }}</td>
              <td>{{ t.sequence?.name ?? '—' }}<div v-if="t.sequenceStartDelaySeconds" class="ee-muted">trễ {{ t.sequenceStartDelaySeconds }}s</div></td>
              <td>{{ t.enrolled }} / {{ t.active }}</td>
              <td><v-switch :model-value="t.enabled" density="compact" hide-details color="primary" :disabled="!auth.canAccess('trigger', 'edit')" @update:model-value="toggle(t, !!$event)" /></td>
              <td class="ee-row-actions">
                <RouterLink class="btn btn-ghost btn-sm" :to="{ path: '/marketing/care-sessions', query: { triggerId: t.id } }">Phiên</RouterLink>
                <button class="btn btn-danger-soft btn-icon btn-sm" @click="remove(t)"><v-icon size="16">mdi-delete-outline</v-icon></button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <v-dialog v-model="ed.open" max-width="640" scrollable>
      <v-card>
        <v-card-title>{{ ed.id ? 'Sửa trigger' : 'Tạo trigger' }}</v-card-title>
        <v-card-text class="d-flex flex-column ga-3">
          <v-text-field v-model="ed.name" label="Tên trigger" density="compact" variant="outlined" hide-details />
          <v-select v-model="ed.eventType" :items="TRIGGER_EVENTS" item-title="title" item-value="value" label="Khi nào" density="compact" variant="outlined" :disabled="!!ed.id" persistent-hint :hint="TRIGGER_EVENTS.find((e) => e.value === ed.eventType)?.hint" />
          <v-combobox v-if="ed.eventType === 'keyword_match'" v-model="ed.keywords" label="Từ khoá (Enter để thêm)" multiple chips closable-chips density="compact" variant="outlined" hide-details />
          <v-btn-toggle v-if="ed.eventType === 'keyword_match'" v-model="ed.matchMode" mandatory density="compact" divided variant="outlined">
            <v-btn value="contains">Tin chứa từ khoá</v-btn><v-btn value="exact">Tin đúng bằng từ khoá</v-btn>
          </v-btn-toggle>
          <v-select v-if="ed.eventType === 'customer_list_entry_created'" v-model="ed.listId" :items="lists" item-title="name" item-value="id" label="Tệp khách hàng" clearable density="compact" variant="outlined" hide-details />
          <v-select v-model="ed.nickIds" :items="nickOptions" label="Chỉ áp dụng cho nick (để trống = mọi nick)" multiple chips closable-chips density="compact" variant="outlined" hide-details />
          <v-select v-model="ed.sequenceId" :items="sequences" item-title="name" item-value="id" label="Đưa khách vào chuỗi" density="compact" variant="outlined" hide-details />
          <div class="ee-grid-2">
            <v-text-field v-model.number="ed.startDelaySeconds" type="number" min="0" label="Trễ trước bước 1 (giây)" density="compact" variant="outlined" hide-details />
            <v-switch v-model="ed.allowReenter" label="Cho phép khách vào lại sau khi phiên kết thúc" density="compact" hide-details color="primary" />
          </div>
          <v-select v-model="ed.closeOnStatusIds" :items="statuses" item-title="name" item-value="id" label="Tự đóng phiên khi khách chuyển sang trạng thái" multiple chips closable-chips density="compact" variant="outlined" hide-details />
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <button class="btn btn-ghost btn-sm" @click="ed.open = false">Huỷ</button>
          <button class="btn btn-primary btn-sm" :disabled="saving" @click="save">Lưu</button>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useAuthStore } from '@/stores/auth';
import { useToast } from '@/composables/use-toast';
import { errMsg, lookups, sequencesApi, triggersApi, type NamedItem, type Nick, type SequenceRow, type TriggerRow } from '../api';
import { TRIGGER_EVENTS, eventTitle } from '../labels';

const auth = useAuthStore();
const toast = useToast();
const rows = ref<TriggerRow[]>([]);
const sequences = ref<SequenceRow[]>([]);
const nicks = ref<Nick[]>([]);
const lists = ref<NamedItem[]>([]);
const statuses = ref<NamedItem[]>([]);
const loading = ref(false);
const saving = ref(false);
const nickOptions = computed(() => nicks.value.map((n) => ({ title: n.displayName || n.id, value: n.id })));
const nickName = (id: string) => nicks.value.find((n) => n.id === id)?.displayName ?? id.slice(0, 6);

async function load() {
  loading.value = true;
  try { rows.value = await triggersApi.list(); } catch (e) { toast.push(errMsg(e), 'error'); } finally { loading.value = false; }
}

function describeFilter(t: TriggerRow) {
  const f = t.eventFilter ?? {};
  const parts: string[] = [];
  if (f.keywords?.length) parts.push(`${f.matchMode === 'exact' ? 'Đúng' : 'Chứa'}: ${f.keywords.join(', ')}`);
  if (f.listId) parts.push(`Tệp: ${lists.value.find((l) => l.id === f.listId)?.name ?? '…'}`);
  if (f.nickIds?.length) parts.push(`Nick: ${f.nickIds.map(nickName).join(', ')}`);
  if (f.allowReenter) parts.push('cho vào lại');
  return parts.join(' · ') || 'Mọi khách';
}

const ed = reactive({
  open: false, id: '', name: '', eventType: 'first_message_received', keywords: [] as string[], matchMode: 'contains', listId: null as string | null,
  nickIds: [] as string[], sequenceId: null as string | null, startDelaySeconds: 10, allowReenter: false, closeOnStatusIds: [] as string[],
});
function openEditor(t?: TriggerRow) {
  const f = t?.eventFilter ?? {};
  Object.assign(ed, {
    open: true, id: t?.id ?? '', name: t?.name ?? '', eventType: t?.eventType ?? 'first_message_received',
    keywords: f.keywords ?? [], matchMode: f.matchMode ?? 'contains', listId: f.listId ?? null, nickIds: f.nickIds ?? [],
    sequenceId: t?.sequenceId ?? null, startDelaySeconds: t?.sequenceStartDelaySeconds ?? 10, allowReenter: !!f.allowReenter,
    closeOnStatusIds: t?.closeConditions?.onStatusIds ?? [],
  });
}
async function save() {
  if (!ed.name.trim() || !ed.sequenceId) return toast.push('Nhập tên và chọn chuỗi', 'warning');
  saving.value = true;
  const body = {
    name: ed.name, eventType: ed.eventType, sequenceId: ed.sequenceId, startDelaySeconds: ed.startDelaySeconds, closeOnStatusIds: ed.closeOnStatusIds,
    eventFilter: { keywords: ed.keywords, matchMode: ed.matchMode, listId: ed.listId, nickIds: ed.nickIds, allowReenter: ed.allowReenter },
  };
  try {
    if (ed.id) await triggersApi.update(ed.id, body); else await triggersApi.create(body);
    ed.open = false;
    toast.push('Đã lưu trigger', 'success');
    load();
  } catch (e) { toast.push(errMsg(e), 'error'); } finally { saving.value = false; }
}
async function toggle(t: TriggerRow, enabled: boolean) {
  try { await triggersApi.update(t.id, { enabled }); t.enabled = enabled; } catch (e) { toast.push(errMsg(e), 'error'); }
}
async function remove(t: TriggerRow) {
  if (!confirm(`Xoá trigger "${t.name}"? Phiên đã tạo vẫn chạy tiếp.`)) return;
  try { await triggersApi.remove(t.id); load(); } catch (e) { toast.push(errMsg(e), 'error'); }
}

onMounted(async () => {
  await load();
  [sequences.value, nicks.value, lists.value, statuses.value] = await Promise.all([
    sequencesApi.list().catch(() => []), lookups.nicks().catch(() => []), lookups.lists().catch(() => []), lookups.statuses().catch(() => []),
  ]);
});
</script>
