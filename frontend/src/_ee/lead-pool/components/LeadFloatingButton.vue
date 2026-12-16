<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- Nút "Nhận khách" (Lead Pool) trong sidebar chat: nhận lead, gợi ý câu chào, ghi chú, trả lead. -->
<template>
  <div class="lfb">
    <button class="lfb-btn" :class="{ pulse: me?.canRequest }" :title="me?.reason ?? 'Nhận lead từ Lead Pool'" @click="openDialog">
      <v-icon size="18">mdi-gift-outline</v-icon>
      <span class="lfb-label">Nhận khách</span>
      <span v-if="me?.activeLeads.length" class="lfb-badge">{{ me.activeLeads.length }}</span>
    </button>

    <v-dialog v-model="open" max-width="560" scrollable>
      <v-card>
        <v-card-title class="d-flex align-center">
          <v-icon class="mr-2">mdi-gift-outline</v-icon> Nhận khách từ Lead Pool
          <v-spacer /><span v-if="me" class="ee-muted">{{ me.usedToday }}/{{ me.limit }} hôm nay</span>
        </v-card-title>
        <v-card-text class="d-flex flex-column ga-3">
          <div v-if="!me?.enabled" class="ee-muted">Lead Pool đang tắt — liên hệ quản lý.</div>

          <div v-for="l in me?.activeLeads ?? []" :key="l.id" class="lfb-lead">
            <div class="d-flex align-center ga-2">
              <b>{{ contactName(l.contact) }}</b>
              <span v-if="l.contact.statusRef" class="chip chip-grey">{{ l.contact.statusRef.name }}</span>
              <span class="chip chip-blue">{{ l.source === 'customer_list' ? 'Lead mới' : 'Khách cũ bị quên' }}</span>
              <v-spacer />
              <span class="ee-muted">hết hạn {{ fmtDateTime(l.expiresAt) }}</span>
            </div>
            <div class="ee-muted">{{ l.contact.phone ?? 'Không có SĐT' }} · điểm {{ l.contact.leadScore }} · tương tác cuối {{ fmtDateTime(l.contact.lastInteractionAt) }}</div>
            <div v-if="l.contact.notes" class="lfb-notes">{{ l.contact.notes }}</div>

            <div class="ee-section-title mt-2">Câu chào gợi ý (bấm để sao chép)</div>
            <button v-for="(g, i) in greetings(l)" :key="i" class="lfb-greet" @click="copy(g)">{{ g }}</button>

            <div class="d-flex ga-2 mt-2">
              <RouterLink v-if="l.contact.conversations[0]" class="btn btn-soft btn-sm" :to="`/chat/${l.contact.conversations[0].id}`" @click="open = false"><v-icon size="16">mdi-chat-outline</v-icon> Mở chat</RouterLink>
              <RouterLink class="btn btn-ghost btn-sm" :to="`/contacts/${l.contact.id}/profile`" @click="open = false"><v-icon size="16">mdi-account-outline</v-icon> Hồ sơ</RouterLink>
            </div>
            <v-textarea v-model="notes[l.id]" class="mt-2" rows="2" auto-grow density="compact" variant="outlined" hide-details :placeholder="`Ghi chú kết quả liên hệ (tối thiểu ${me?.noteMinLength ?? 0} ký tự)`" />
            <div class="d-flex ga-2 mt-2">
              <button class="btn btn-primary btn-sm" :disabled="busy || (notes[l.id] ?? '').trim().length < (me?.noteMinLength ?? 0)" @click="submitNote(l.id)">Lưu ghi chú</button>
              <button class="btn btn-ghost btn-sm" :disabled="busy" @click="giveBack(l.id)">Trả lại pool</button>
            </div>
          </div>

          <div v-if="me && !me.canRequest && me.reason" class="chip chip-amber" style="height: auto; padding: 6px 10px; white-space: normal">{{ me.reason }}<span v-if="me.cooldownUntil && new Date(me.cooldownUntil) > new Date()">&nbsp;(tới {{ fmtDateTime(me.cooldownUntil) }})</span></div>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <button class="btn btn-ghost btn-sm" @click="open = false">Đóng</button>
          <button class="btn btn-primary btn-sm" :disabled="!me?.canRequest || busy" @click="request"><v-icon size="16">mdi-hand-extended-outline</v-icon> Nhận 1 khách</button>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { useAuthStore } from '@/stores/auth';
import { useToast } from '@/composables/use-toast';
import { errMsg, leadPoolApi, type LeadMe, type LeadRequestRow } from '../../api';
import { contactName, fmtDateTime } from '../../labels';

defineProps<{ inline?: boolean }>();
const auth = useAuthStore();
const toast = useToast();
const me = ref<LeadMe | null>(null);
const open = ref(false);
const busy = ref(false);
const notes = reactive<Record<string, string>>({});

const load = async () => { me.value = await leadPoolApi.me().catch(() => null); };
async function openDialog() { open.value = true; await load(); }

const lastWord = (s?: string | null) => (s ?? '').trim().split(/\s+/).at(-1) ?? '';
function greetings(l: LeadRequestRow) {
  const g = l.contact.gender;
  const anhChi = g === 'male' ? 'Anh' : g === 'female' ? 'Chị' : 'Anh/Chị';
  const vars: Record<string, string> = {
    anh_chi: anhChi, ac: anhChi.toLowerCase(), ten_kh: lastWord(l.contact.crmName || l.contact.fullName), ten_em: lastWord(auth.user?.fullName),
  };
  return (me.value?.greetings ?? []).map((t) => t.replace(/\{(\w+)\}/g, (m, k) => vars[k] ?? m).replace(/\s+/g, ' ').trim());
}
async function copy(text: string) {
  await navigator.clipboard?.writeText(text).catch(() => {});
  toast.push('Đã sao chép câu chào', 'success');
}
async function request() {
  busy.value = true;
  try {
    const l = await leadPoolApi.request();
    toast.push(`Đã nhận khách: ${contactName(l.contact)}`, 'success');
    await load();
  } catch (e) { toast.push(errMsg(e), 'warning'); await load(); } finally { busy.value = false; }
}
async function submitNote(id: string) {
  busy.value = true;
  try { await leadPoolApi.note(id, notes[id] ?? ''); delete notes[id]; toast.push('Đã lưu ghi chú', 'success'); await load(); }
  catch (e) { toast.push(errMsg(e), 'error'); } finally { busy.value = false; }
}
async function giveBack(id: string) {
  if (!confirm('Trả khách này về pool cho sale khác?')) return;
  busy.value = true;
  try { await leadPoolApi.giveBack(id); await load(); } catch (e) { toast.push(errMsg(e), 'error'); } finally { busy.value = false; }
}
onMounted(load);
</script>

<style scoped>
.lfb-btn { position: relative; width: 100%; display: flex; align-items: center; justify-content: center; gap: 6px; padding: 8px 10px; border-radius: 10px; border: 1px solid var(--brand-soft); background: var(--brand-softer); color: var(--brand-700); font-weight: 600; font-size: 13px; cursor: pointer; overflow: hidden; white-space: nowrap; }
.lfb-btn:hover { background: var(--brand-soft); }
.lfb-btn.pulse { animation: lfb-pulse 2.4s ease-in-out infinite; }
@keyframes lfb-pulse { 0%, 100% { box-shadow: 0 0 0 0 rgba(37, 99, 235, 0.25); } 50% { box-shadow: 0 0 0 5px rgba(37, 99, 235, 0); } }
.lfb-label { overflow: hidden; text-overflow: ellipsis; }
.lfb-badge { position: absolute; top: 2px; right: 4px; background: var(--error); color: #fff; border-radius: 999px; font-size: 10px; min-width: 16px; height: 16px; line-height: 16px; padding: 0 4px; }
.lfb-lead { border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 4px; }
.lfb-notes { font-size: 12px; color: var(--ink-2); background: var(--surface-2); border-radius: 6px; padding: 6px 8px; white-space: pre-line; }
.lfb-greet { text-align: left; font-size: 12.5px; padding: 6px 8px; border: 1px dashed var(--line); border-radius: 8px; background: var(--surface); cursor: pointer; color: var(--ink-2); }
.lfb-greet:hover { border-color: var(--brand); }
</style>
