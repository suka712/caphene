<script setup lang="ts">
import { toast } from "vue-sonner";
import type { ClassSummary } from "~/types/class";

definePageMeta({
  middleware: ["remember-invite", "require-auth", "require-profile"],
  layout: "internal",
});

const route = useRoute();
const {
  public: { apiBase },
} = useRuntimeConfig();
const inviteUrl = `${apiBase}/classes/invite/${encodeURIComponent(String(route.params.code))}`;

const { data, status, error, refresh } = await useAsyncData(
  `invite-${route.params.code}`,
  () =>
    $fetch<ClassSummary & { isMember: boolean }>(inviteUrl, {
      credentials: "include",
    }),
  { lazy: true },
);

const linkIsBad = computed(() => error.value?.statusCode === 404);

watch(
  data,
  (found) => {
    if (found?.isMember) navigateTo(`/classes/${found.id}`, { replace: true });
  },
  { immediate: true },
);

const isJoining = ref(false);
const join = async () => {
  if (isJoining.value) return;
  isJoining.value = true;
  try {
    const { id } = await $fetch<{ id: number }>(inviteUrl, {
      method: "POST",
      credentials: "include",
    });
    await navigateTo(`/classes/${id}`, { replace: true });
  } catch (e: any) {
    toast.error(e?.data?.message ?? "Couldn't join the class. Try again.");
  } finally {
    isJoining.value = false;
  }
};

onMounted(clearPendingInvite);
</script>

<template>
  <div
    class="h-full flex flex-col items-center justify-center gap-4 p-8 text-center"
  >
    <div
      class="size-16 rounded-2xl bg-secondary/60 flex items-center justify-center shadow-sm"
    >
      <Icon
        name="lucide:graduation-cap"
        size="28"
        class="text-muted-foreground/60"
      />
    </div>

    <template v-if="error">
      <p class="text-sm font-bold text-muted-foreground max-w-[240px]">
        {{
          linkIsBad
            ? "This invite link doesn't work. Ask your friend for a new one."
            : "The invite didn't load. Check your connection."
        }}
      </p>
      <Button
        variant="secondary"
        class="rounded-2xl h-10 px-5 font-black"
        @click="linkIsBad ? navigateTo('/classes') : refresh()"
      >
        {{ linkIsBad ? "See classes" : "Try again" }}
      </Button>
    </template>

    <template v-else-if="data && !data.isMember">
      <div class="space-y-1 min-w-0 max-w-full">
        <p
          class="text-[11px] font-black uppercase tracking-widest text-muted-foreground/70"
        >
          You're invited to
        </p>
        <h1
          class="text-xl font-black tracking-tight text-primary wrap-break-word"
        >
          {{ data.name }}
        </h1>
        <p class="text-sm font-bold text-muted-foreground">
          {{ data.subject }} · {{ data.memberCount }}
          {{ data.memberCount === 1 ? "member" : "members" }}
        </p>
      </div>
      <p
        v-if="data.description"
        class="text-sm font-medium text-muted-foreground max-w-full max-h-40 overflow-y-auto wrap-break-word"
      >
        {{ data.description }}
      </p>
      <Button
        class="w-full max-w-60 h-12 rounded-2xl font-black shadow-lg shadow-primary/10"
        :disabled="isJoining"
        @click="join"
      >
        Join class
      </Button>
    </template>

    <Skeleton
      v-else-if="status !== 'success'"
      class="h-6 w-40 rounded-lg"
    />
  </div>
</template>
