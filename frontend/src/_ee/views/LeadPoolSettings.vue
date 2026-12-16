<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Cài đặt Lead Pool: luật chia lead, thống kê hôm nay, nhật ký chia, cấp thêm lượt. -->
<template>
  <div class="ee-body">
    <div class="d-flex align-center">
      <div>
        <div class="ee-title">Lead Pool — kho lead chia cho sale</div>
        <div class="ee-sub">Sale bấm "Nhận khách" trong màn chat để lấy lead mới (từ tệp bật chia vào pool) hoặc khách cũ bị bỏ quên. Bắt buộc ghi chú trước khi nhận tiếp; quá hạn chưa ghi chú → tự trả lại pool.</div>
      </div>
      <v-spacer />
      <v-switch v-if="cfg" v-model="cfg.enabled" label="Bật Lead Pool" color="primary" hide-details density="compact" @update:model-value="save" />
    </div>

    <v-tabs v-model="tab" density="compact" color="primary">
      <v-tab value="config">Luật chia</v-tab><v-tab value="stats">Hôm nay</v-tab><v-tab value="log">Nhật ký chia</v-tab>
    </v-tabs>

    <div v-if="tab === 'config' && cfg" class="card card-pad d-flex flex-column ga-3">
      <div class="ee-section-title">Nguồn lead</div>
      <div class="d-flex ga-4 flex-wrap">
        <v-checkbox v-model="cfg.enabledSources" value="customer_list" label="Tệp khách hàng bật 'chia vào pool' (khách chưa có sale)" hide-details density="compact" />
        <v-checkbox v-model="cfg.enabledSources" value="forgotten" label="Khách bị bỏ quên" hide-details density="compact" />
      </div>
      <div class="ee-grid-2">
        <v-select v-model="cfg.sourceListIds" :items="lists" item-title="name" item-value="id" label="Chỉ lấy từ các tệp (trống = mọi tệp bật chia vào pool)" multiple chips closable-chips density="compact" variant="outlined" hide-details />
        <v-text-field v-model.number="cfg.forgottenThresholdDays" type="number" label="Coi là bị quên sau (ngày không tương tác)" density="compact" variant="outlined" hide-details />
        <v-select v-model="cfg.excludedStatuses" :items="statuses" item-title="name" item-value="id" label="Không chia khách ở trạng thái" multiple chips closable-chips density="compact" variant="outlined" hide-details />
        <v-switch v-model="cfg.requirePhoneInPool" label="Chỉ chia khách có SĐT" color="primary" hide-details density="compact" />
      </div>

      <div class="ee-section-title">Giới hạn & kỷ luật</div>
      <div class="ee-grid-3">
        <v-text-field v-model.number="cfg.maxRequestsPerDay" type="number" label="Lượt nhận / sale / ngày" density="compact" variant="outlined" hide-details />
        <v-text-field v-model.number="cfg.cooldownMinutes" type="number" label="Giãn cách giữa 2 lần nhận (phút)" density="compact" variant="outlined" hide-details />
        <v-text-field v-model.number="cfg.autoReturnAfterMinutes" type="number" label="Tự trả lead nếu chưa ghi chú sau (phút)" density="compact" variant="outlined" hide-details />
        <v-text-field v-model.number="cfg.noteMinLength" type="number" label="Ghi chú tối thiểu (ký tự)" density="compact" variant="outlined" hide-details />
        <v-text-field v-model.number="cfg.cooldownAfterNoteDays" type="number" label="Giữ khách cho sale đã ghi chú (ngày)" density="compact" variant="outlined" hide-details />
        <v-text-field v-model.number="cfg.selfReclaimLockDays" type="number" label="Cấm sale nhận lại khách mình đã trả (ngày)" density="compact" variant="outlined" hide-details />
      </div>
      <v-switch v-model="cfg.forceNoteBeforeNext" label="Bắt buộc ghi chú lead đang giữ trước khi nhận lead mới" color="primary" hide-details density="compact" />

      <div class="ee-section-title">Câu chào gợi ý</div>
      <div class="ee-muted">Biến: {anh_chi} {ac} {ten_kh} {ten_em}. Để trống = dùng 3 câu mặc định.</div>
      <div v-for="(_, i) in cfg.greetingTemplates" :key="i" class="d-flex ga-2">
        <v-text-field v-model="cfg.greetingTemplates[i]" density="compact" variant="outlined" hide-details />
        <button class="btn btn-ghost btn-icon btn-sm" @click="cfg.greetingTemplates.splice(i, 1)"><v-icon size="16">mdi-close</v-icon></button>
      </div>
      <button class="btn btn-ghost btn-sm" style="align-self: flex-start" @click="cfg.greetingTemplates.push('')"><v-icon size="16">mdi-plus</v-icon> Thêm câu chào</button>
      <div><button class="btn btn-primary btn-sm" :disabled="saving" @click="save">Lưu cài đặt</button></div>
    </div>

    <div v-if="tab === 'stats'" class="ee-tbl-wrap">
      <table class="tbl">
        <thead><tr><th>Nhân viên</th><th>Đã nhận hôm nay</th><th>Đang giữ (chưa ghi chú)</th><th /></tr></thead>
        <tbody>
          <tr v-for="s in stats" :key="s.userId">
            <td class="cell-strong">{{ s.fullName }}</td><td>{{ s.today }}</td><td>{{ s.holding }}</td>
            <td class="ee-row-actions"><button class="btn btn-soft btn-sm" @click="grant(s.userId, s.fullName)"><v-icon size="16">mdi-plus</v-icon> Cấp thêm lượt</button></td>
          </tr>
        </tbody>
      </table>
    </div>

    <div v-if="tab === 'log'" class="ee-tbl-wrap">
      <table class="tbl">
        <thead><tr><th>Thời điểm</th><th>Khách</th><th>Giao cho</th><th>Nguồn</th><th>Lần chia</th><th>Kết quả</th></tr></thead>
        <tbody>
          <tr v-for="d in log" :key="d.id">
            <td>{{ fmtDateTime(d.distributedAt) }}</td>
            <td class="cell-strong">{{ contactName(d.contact) }}<div class="ee-muted">{{ d.contact?.phone }}</div></td>
            <td>{{ d.assignedTo?.fullName }}</td>
            <td>{{ d.source === 'customer_list' ? 'Tệp KH' : 'Bị quên' }}</td>
            <td>#{{ d.round }}</td>
            <td class="ee-muted">{{ resultText(d.request) }}</td>
          </tr>
        </tbody>
      </table>
      <div class="d-flex justify-center pa-2"><v-pagination v-if="logTotal > 50" v-model="logPage" :length="Math.ceil(logTotal / 50)" density="compact" @update:model-value="loadLog" /></div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';
import { useToast } from '@/composables/use-toast';
import { errMsg, leadPoolApi, lookups, type NamedItem } from '../api';
import { contactName, fmtDateTime } from '../labels';

const toast = useToast();
const tab = ref('config');
const cfg = ref<Record<string, any> | null>(null);
const lists = ref<NamedItem[]>([]);
const statuses = ref<NamedItem[]>([]);
const stats = ref<Awaited<ReturnType<typeof leadPoolApi.stats>>>([]);
const log = ref<any[]>([]);
const logTotal = ref(0);
const logPage = ref(1);
const saving = ref(false);

async function save() {
  if (!cfg.value) return;
  saving.value = true;
  try { await leadPoolApi.saveConfig(cfg.value); toast.push('Đã lưu cài đặt Lead Pool', 'success'); }
  catch (e) { toast.push(errMsg(e), 'error'); } finally { saving.value = false; }
}
async function loadLog() {
  const r = await leadPoolApi.distributions({ page: logPage.value, limit: 50 });
  log.value = r.items;
  logTotal.value = r.total;
}
function resultText(r: { noteContent: string | null; releaseReason: string | null; expiresAt: string } | null) {
  if (!r) return '—';
  if (r.releaseReason === 'completed') return `Đã ghi chú: ${r.noteContent ?? ''}`;
  if (r.releaseReason === 'auto_return') return 'Tự trả (quá hạn)';
  if (r.releaseReason === 'manual_return') return 'Sale trả lại';
  return `Đang giữ — hạn ${fmtDateTime(r.expiresAt)}`;
}
async function grant(userId: string, name: string) {
  const n = Number(prompt(`Cấp thêm bao nhiêu lượt hôm nay cho ${name}?`, '5'));
  if (!n || n < 1) return;
  try { await leadPoolApi.bonus(userId, n, 'Cấp từ trang cài đặt'); toast.push('Đã cấp thêm lượt', 'success'); }
  catch (e) { toast.push(errMsg(e), 'error'); }
}

watch(tab, async (t) => {
  if (t === 'stats') stats.value = await leadPoolApi.stats().catch(() => []);
  if (t === 'log') await loadLog().catch(() => {});
});
onMounted(async () => {
  [cfg.value, lists.value, statuses.value] = await Promise.all([leadPoolApi.config(), lookups.lists().catch(() => []), lookups.statuses().catch(() => [])]);
  if (cfg.value && !Array.isArray(cfg.value.greetingTemplates)) cfg.value.greetingTemplates = [];
});
</script>
