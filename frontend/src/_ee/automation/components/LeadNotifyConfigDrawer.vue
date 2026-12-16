<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- "Tự động giao & báo" của 1 Tệp: chia sale xoay vòng theo trọng số cho lead mới (Facebook…), báo sale qua Zalo, cho vào Lead Pool. -->
<template>
  <v-navigation-drawer :model-value="modelValue" location="right" temporary width="440" @update:model-value="emit('update:modelValue', $event)">
    <div class="pa-4 d-flex flex-column ga-3">
      <div class="d-flex align-center"><b>Tự động giao & báo lead</b><v-spacer /><button class="btn btn-ghost btn-icon btn-sm" @click="emit('update:modelValue', false)"><v-icon>mdi-close</v-icon></button></div>
      <div class="ee-muted">Lead mới vào tệp (từ Facebook Lead Ads) chưa có sale phụ trách sẽ được giao xoay vòng cho các sale dưới đây — sale có trọng số 2 nhận gấp đôi.</div>
      <v-switch v-model="leadNotifyEnabled" label="Báo sale qua Zalo khi được giao lead" color="primary" hide-details density="compact" />
      <v-switch v-model="shareableToPool" label="Cho khách chưa có sale của tệp vào Lead Pool" color="primary" hide-details density="compact" />
      <div class="ee-section-title">Sale nhận lead</div>
      <div v-for="(s, i) in sales" :key="s.userId" class="d-flex align-center ga-2">
        <v-checkbox v-model="s.enabled" hide-details density="compact" />
        <span class="flex-grow-1">{{ userName(s.userId) }}</span>
        <v-text-field v-model.number="s.weight" type="number" min="1" max="20" density="compact" variant="outlined" hide-details style="max-width: 80px" prefix="×" />
        <button class="btn btn-ghost btn-icon btn-sm" @click="sales.splice(i, 1)"><v-icon size="16">mdi-close</v-icon></button>
      </div>
      <v-autocomplete v-model="adding" :items="addable" item-title="fullName" item-value="id" label="Thêm sale" density="compact" variant="outlined" hide-details @update:model-value="addSale" />
      <div class="d-flex ga-2 mt-2">
        <button class="btn btn-primary btn-sm" :disabled="saving" @click="save">Lưu</button>
        <button class="btn btn-ghost btn-sm" @click="emit('update:modelValue', false)">Huỷ</button>
      </div>
    </div>
  </v-navigation-drawer>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useToast } from '@/composables/use-toast';
import { errMsg, facebookApi, lookups } from '../../api';

const props = defineProps<{ modelValue?: boolean; listId?: string }>();
const emit = defineEmits<{ (e: 'update:modelValue', v: boolean): void; (e: 'saved'): void }>();
const toast = useToast();
const users = ref<Array<{ id: string; fullName: string }>>([]);
const sales = ref<Array<{ userId: string; weight: number; enabled: boolean }>>([]);
const leadNotifyEnabled = ref(false);
const shareableToPool = ref(false);
const adding = ref<string | null>(null);
const saving = ref(false);
const userName = (id: string) => users.value.find((u) => u.id === id)?.fullName ?? id;
const addable = computed(() => users.value.filter((u) => !sales.value.some((s) => s.userId === u.id)));
function addSale(id: string | null) {
  if (id) sales.value.push({ userId: id, weight: 1, enabled: true });
  setTimeout(() => (adding.value = null));
}
watch(() => props.modelValue, async (open) => {
  if (!open || !props.listId) return;
  const [cfg, us] = await Promise.all([facebookApi.listSales(props.listId).catch(() => null), lookups.users().catch(() => [])]);
  users.value = us;
  sales.value = (cfg?.sales ?? []).map((s) => ({ userId: s.userId, weight: s.weight, enabled: s.enabled }));
  leadNotifyEnabled.value = !!cfg?.leadNotifyEnabled;
  shareableToPool.value = !!cfg?.shareableToPool;
});
async function save() {
  if (!props.listId) return;
  saving.value = true;
  try {
    await facebookApi.saveListSales(props.listId, { sales: sales.value, leadNotifyEnabled: leadNotifyEnabled.value, shareableToPool: shareableToPool.value });
    emit('saved');
    emit('update:modelValue', false);
  } catch (e) { toast.push(errMsg(e), 'error'); } finally { saving.value = false; }
}
</script>
