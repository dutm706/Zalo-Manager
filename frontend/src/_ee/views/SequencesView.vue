<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Chuỗi chăm sóc: các bước gửi Khối cách nhau theo thời gian, dừng/tạm dừng khi khách trả lời. -->
<template>
  <div class="ee-page">
    <div class="ee-top">
      <div>
        <div class="ee-title">Chuỗi chăm sóc</div>
        <div class="ee-sub">Kịch bản nhiều bước (bước 1 sau X phút, bước 2 sau Y ngày…). Khách vào chuỗi qua Trigger tự động hoặc gắn thủ công; mỗi nick có worker riêng gửi theo khung giờ và nhịp nghỉ an toàn.</div>
      </div>
      <div class="ee-actions">
        <button v-if="auth.canAccess('sequence', 'create')" class="btn btn-primary btn-sm" @click="openEditor()"><v-icon size="16">mdi-plus</v-icon> Tạo chuỗi</button>
      </div>
    </div>

    <div class="ee-body">
      <div v-if="loading" class="ee-empty"><v-progress-circular indeterminate size="28" /></div>
      <div v-else-if="!rows.length" class="ee-empty"><v-icon size="40">mdi-timeline-clock-outline</v-icon><div>Chưa có chuỗi nào</div></div>
      <div v-else class="ee-tbl-wrap">
        <table class="tbl">
          <thead><tr><th>Tên chuỗi</th><th>Bước</th><th>Khung giờ</th><th>Khi khách trả lời</th><th>Đang chạy</th><th>Đã vào / Hoàn tất / Trả lời</th><th>Bật</th><th /></tr></thead>
          <tbody>
            <tr v-for="s in rows" :key="s.id">
              <td class="cell-strong"><a class="ee-link" @click="openEditor(s)">{{ s.name }}</a><div class="ee-muted">{{ s.description }}</div></td>
              <td>{{ s.stepCount }}</td>
              <td>{{ s.rules.hourStart }}h – {{ s.rules.hourEnd }}h</td>
              <td>{{ ON_REPLY[s.rules.onReply] }}<span v-if="s.rules.onReply === 'pause'"> {{ s.rules.pauseHours }}h</span></td>
              <td><RouterLink class="ee-link" :to="{ path: '/marketing/care-sessions', query: { sequenceId: s.id } }">{{ s.activeSessions }}</RouterLink></td>
              <td>{{ s.enrolledCount }} / {{ s.completedCount }} / {{ s.replyCountCached }}</td>
              <td><v-switch :model-value="s.enabled" density="compact" hide-details color="primary" :disabled="!auth.canAccess('sequence', 'edit')" @update:model-value="toggle(s, !!$event)" /></td>
              <td class="ee-row-actions">
                <button class="btn btn-soft btn-sm" @click="openEnroll(s)"><v-icon size="16">mdi-account-plus-outline</v-icon> Gắn khách</button>
                <button class="btn btn-danger-soft btn-icon btn-sm" title="Xoá" @click="remove(s)"><v-icon size="16">mdi-delete-outline</v-icon></button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Soạn chuỗi -->
    <v-dialog v-model="ed.open" max-width="820" scrollable>
      <v-card>
        <v-card-title class="d-flex align-center">{{ ed.id ? 'Sửa chuỗi' : 'Tạo chuỗi' }}<v-spacer /><button class="btn btn-ghost btn-icon btn-sm" @click="ed.open = false"><v-icon>mdi-close</v-icon></button></v-card-title>
        <v-card-text class="d-flex flex-column ga-3">
          <v-text-field v-model="ed.name" label="Tên chuỗi" density="compact" variant="outlined" hide-details />
          <v-textarea v-model="ed.description" label="Mô tả" rows="2" auto-grow density="compact" variant="outlined" hide-details />

          <div class="ee-section-title">Các bước</div>
          <div v-for="(st, i) in ed.steps" :key="i" class="seq-step">
            <div class="seq-step-no">{{ i + 1 }}</div>
            <div class="seq-step-body">
              <div class="seq-step-row">
                <span class="ee-muted">{{ i === 0 ? 'Gửi sau khi vào chuỗi' : 'Gửi sau bước trước' }}</span>
                <v-text-field v-model.number="st.amount" type="number" min="0" density="compact" variant="outlined" hide-details style="max-width: 90px" />
                <v-select v-model="st.unit" :items="UNITS" density="compact" variant="outlined" hide-details style="max-width: 110px" />
                <span class="ee-muted">± ngẫu nhiên</span>
                <v-text-field v-model.number="st.jitterMinutes" type="number" min="0" density="compact" variant="outlined" hide-details suffix="phút" style="max-width: 110px" />
              </div>
              <v-autocomplete v-model="st.blockId" :items="blocks" item-title="name" item-value="id" label="Khối nội dung" density="compact" variant="outlined" hide-details />
            </div>
            <div class="d-flex flex-column ga-1">
              <button class="btn btn-ghost btn-icon btn-sm" :disabled="i === 0" @click="moveStep(i, -1)"><v-icon size="16">mdi-arrow-up</v-icon></button>
              <button class="btn btn-ghost btn-icon btn-sm" :disabled="i === ed.steps.length - 1" @click="moveStep(i, 1)"><v-icon size="16">mdi-arrow-down</v-icon></button>
              <button class="btn btn-danger-soft btn-icon btn-sm" @click="ed.steps.splice(i, 1)"><v-icon size="16">mdi-close</v-icon></button>
            </div>
          </div>
          <button class="btn btn-ghost btn-sm" style="align-self: flex-start" @click="addStep"><v-icon size="16">mdi-plus</v-icon> Thêm bước</button>

          <div class="ee-section-title">Luật chạy</div>
          <div class="ee-grid-3">
            <v-text-field v-model.number="ed.rules.hourStart" type="number" label="Gửi từ (giờ)" density="compact" variant="outlined" hide-details min="0" max="23" />
            <v-text-field v-model.number="ed.rules.hourEnd" type="number" label="Đến (giờ)" density="compact" variant="outlined" hide-details min="1" max="24" />
            <div />
            <v-text-field v-model.number="ed.rules.gapMinSec" type="number" label="Nghỉ giữa 2 lần gửi / nick từ (giây)" density="compact" variant="outlined" hide-details />
            <v-text-field v-model.number="ed.rules.gapMaxSec" type="number" label="đến (giây)" density="compact" variant="outlined" hide-details />
            <div />
            <v-select v-model="ed.rules.onReply" :items="ON_REPLY_ITEMS" label="Khi khách trả lời" density="compact" variant="outlined" hide-details />
            <v-text-field v-if="ed.rules.onReply === 'pause'" v-model.number="ed.rules.pauseHours" type="number" label="Tạm dừng (giờ)" density="compact" variant="outlined" hide-details />
          </div>
        </v-card-text>
        <v-card-actions>
          <span class="ee-muted px-3">Khách đang chạy giữ luật cũ; thay đổi các bước áp dụng từ bước kế tiếp.</span>
          <v-spacer />
          <button class="btn btn-ghost btn-sm" @click="ed.open = false">Huỷ</button>
          <button class="btn btn-primary btn-sm" :disabled="saving" @click="save">{{ saving ? 'Đang lưu…' : 'Lưu chuỗi' }}</button>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- Gắn khách thủ công -->
    <v-dialog v-model="enroll.open" max-width="560">
      <v-card>
        <v-card-title>Gắn khách vào "{{ enroll.seq?.name }}"</v-card-title>
        <v-card-text class="d-flex flex-column ga-3">
          <v-autocomplete
            v-model="enroll.contactIds" v-model:search="enroll.search" :items="enroll.options" item-title="label" item-value="id"
            label="Tìm khách theo tên / SĐT" multiple chips closable-chips no-filter density="compact" variant="outlined" hide-details
            :loading="enroll.loading" @update:search="searchContacts"
          />
          <v-select v-model="enroll.nickId" :items="nickOptions" label="Gửi từ nick (để trống = nick có hội thoại gần nhất)" clearable density="compact" variant="outlined" hide-details />
          <div v-if="enroll.result" class="ee-muted">Kết quả: {{ fmtResult(enroll.result) }}</div>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <button class="btn btn-ghost btn-sm" @click="enroll.open = false">Đóng</button>
          <button class="btn btn-primary btn-sm" :disabled="!enroll.contactIds.length || enroll.busy" @click="doEnroll">Gắn {{ enroll.contactIds.length }} khách</button>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { api } from '@/api/index';
import { useAuthStore } from '@/stores/auth';
import { useToast } from '@/composables/use-toast';
import { blocksApi, errMsg, lookups, sequencesApi, type BlockRow, type Nick, type SequenceRow, type SequenceRules } from '../api';

const auth = useAuthStore();
const toast = useToast();
const rows = ref<SequenceRow[]>([]);
const blocks = ref<BlockRow[]>([]);
const nicks = ref<Nick[]>([]);
const loading = ref(false);
const saving = ref(false);

const ON_REPLY: Record<string, string> = { stop: 'Dừng chuỗi', pause: 'Tạm dừng', continue: 'Vẫn gửi tiếp' };
const ON_REPLY_ITEMS = Object.entries(ON_REPLY).map(([value, title]) => ({ value, title }));
const UNITS = [{ title: 'phút', value: 1 }, { title: 'giờ', value: 60 }, { title: 'ngày', value: 1440 }];
const nickOptions = computed(() => nicks.value.map((n) => ({ title: n.displayName || n.id, value: n.id })));
const DEFAULT_RULES: SequenceRules = { hourStart: 8, hourEnd: 21, gapMinSec: 30, gapMaxSec: 90, onReply: 'stop', pauseHours: 24 };

async function load() {
  loading.value = true;
  try { rows.value = await sequencesApi.list(); } catch (e) { toast.push(errMsg(e), 'error'); } finally { loading.value = false; }
}

type StepForm = { blockId: string | null; amount: number; unit: number; jitterMinutes: number };
const toForm = (delay: number, blockId: string | null, jitter: number): StepForm => {
  const unit = delay && delay % 1440 === 0 ? 1440 : delay && delay % 60 === 0 ? 60 : 1;
  return { blockId, amount: delay / unit, unit, jitterMinutes: jitter };
};
const ed = reactive({ open: false, id: '', name: '', description: '', steps: [] as StepForm[], rules: { ...DEFAULT_RULES } });

async function openEditor(s?: SequenceRow) {
  const full = s ? await sequencesApi.get(s.id) : null;
  Object.assign(ed, {
    open: true, id: full?.id ?? '', name: full?.name ?? '', description: full?.description ?? '',
    rules: { ...DEFAULT_RULES, ...(full?.rules ?? {}) },
    steps: (full?.sequenceSteps ?? []).map((st) => toForm(st.delayMinutes, st.blockId, st.jitterMinutes)),
  });
  if (!ed.steps.length) addStep();
}
const addStep = () => ed.steps.push({ blockId: null, amount: ed.steps.length ? 1 : 5, unit: ed.steps.length ? 1440 : 1, jitterMinutes: ed.steps.length ? 30 : 2 });
function moveStep(i: number, dir: number) {
  const j = i + dir;
  [ed.steps[i], ed.steps[j]] = [ed.steps[j], ed.steps[i]];
}
async function save() {
  if (!ed.name.trim()) return toast.push('Nhập tên chuỗi', 'warning');
  if (ed.steps.some((s) => !s.blockId)) return toast.push('Mỗi bước cần chọn 1 Khối', 'warning');
  saving.value = true;
  const body = {
    name: ed.name, description: ed.description, rules: ed.rules,
    steps: ed.steps.map((s) => ({ blockId: s.blockId, delayMinutes: Math.round((Number(s.amount) || 0) * s.unit), jitterMinutes: Number(s.jitterMinutes) || 0 })),
  };
  try {
    if (ed.id) await sequencesApi.update(ed.id, body); else await sequencesApi.create(body);
    toast.push('Đã lưu chuỗi', 'success');
    ed.open = false;
    load();
  } catch (e) { toast.push(errMsg(e), 'error'); } finally { saving.value = false; }
}
async function toggle(s: SequenceRow, enabled: boolean) {
  try { await sequencesApi.update(s.id, { enabled }); s.enabled = enabled; } catch (e) { toast.push(errMsg(e), 'error'); }
}
async function remove(s: SequenceRow) {
  if (!confirm(`Xoá chuỗi "${s.name}"? ${s.activeSessions ?? 0} phiên đang chạy sẽ bị đóng.`)) return;
  try { await sequencesApi.remove(s.id); load(); } catch (e) { toast.push(errMsg(e), 'error'); }
}

// ── Gắn khách ──
const enroll = reactive({ open: false, seq: null as SequenceRow | null, contactIds: [] as string[], options: [] as Array<{ id: string; label: string }>, search: '', nickId: null as string | null, loading: false, busy: false, result: null as Record<string, number> | null });
function openEnroll(s: SequenceRow) { Object.assign(enroll, { open: true, seq: s, contactIds: [], options: [], nickId: null, result: null }); }
let st: ReturnType<typeof setTimeout> | undefined;
function searchContacts(q: string) {
  clearTimeout(st);
  if (!q || q.length < 2) return;
  st = setTimeout(async () => {
    enroll.loading = true;
    try {
      const { data } = await api.get('/contacts', { params: { search: q, limit: 20 } });
      const list = (data.contacts ?? data) as Array<{ id: string; fullName: string | null; crmName: string | null; phone: string | null }>;
      const keep = enroll.options.filter((o) => enroll.contactIds.includes(o.id));
      enroll.options = [...keep, ...list.filter((c) => !keep.some((k) => k.id === c.id)).map((c) => ({ id: c.id, label: `${c.crmName || c.fullName || 'Khách'}${c.phone ? ` · ${c.phone}` : ''}` }))];
    } finally { enroll.loading = false; }
  }, 300);
}
const REASON: Record<string, string> = { enrolled: 'đã gắn', existed: 'đang trong chuỗi', no_zalo_thread: 'không có hội thoại Zalo', notFound: 'không tìm thấy' };
const fmtResult = (r: Record<string, number>) => Object.entries(r).filter(([, n]) => n).map(([k, n]) => `${n} ${REASON[k] ?? k}`).join(' · ') || '—';
async function doEnroll() {
  if (!enroll.seq) return;
  enroll.busy = true;
  try {
    enroll.result = await sequencesApi.enroll(enroll.seq.id, enroll.contactIds, enroll.nickId ?? undefined);
    enroll.contactIds = [];
    load();
  } catch (e) { toast.push(errMsg(e), 'error'); } finally { enroll.busy = false; }
}

onMounted(async () => {
  await load();
  [blocks.value, nicks.value] = await Promise.all([blocksApi.list({ limit: '500' }).catch(() => []), lookups.nicks().catch(() => [])]);
});
</script>

<style scoped>
.seq-step { display: flex; gap: 10px; align-items: flex-start; border: 1px solid var(--line); border-radius: 10px; padding: 10px; background: var(--surface); }
.seq-step-no { width: 26px; height: 26px; border-radius: 50%; background: var(--brand-soft); color: var(--brand-700); font-weight: 700; display: flex; align-items: center; justify-content: center; flex: 0 0 auto; }
.seq-step-body { flex: 1; display: flex; flex-direction: column; gap: 8px; }
.seq-step-row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
</style>
