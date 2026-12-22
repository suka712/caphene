<script setup lang="ts">
const props = defineProps<{ kind: "class" | "match"; id: number }>();

const { callsEnabled, checkCalls, getPeopleInCall } = useCalls();
const inCall = ref(0);

const refresh = async () => {
  if (!callsEnabled.value || document.hidden) return;
  try {
    inCall.value = (await getPeopleInCall(props.kind, props.id)).length;
  } catch {
    inCall.value = 0;
  }
};

let timer: ReturnType<typeof setInterval> | undefined;
onMounted(async () => {
  timer = setInterval(refresh, 15_000);
  await checkCalls();
  refresh();
});
onUnmounted(() => clearInterval(timer));
</script>

<template>
  <NuxtLink
    v-if="callsEnabled"
    :to="`/call/${kind}/${id}`"
    :aria-label="inCall ? `Join the call, ${inCall} in it` : 'Start a call'"
    class="shrink-0 h-10 rounded-xl flex items-center gap-1.5 text-sm font-black text-primary"
    :class="
      inCall
        ? 'px-3 bg-accent/15 border border-accent/40'
        : 'w-10 justify-center hover:bg-secondary'
    "
  >
    <Icon name="lucide:video" size="20" />
    <span v-if="inCall">{{ inCall }}</span>
  </NuxtLink>
</template>
