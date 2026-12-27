<script setup lang="ts">
import { toast } from "vue-sonner";
import { FieldError } from "~/components/ui/field";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import type { ClassSummary } from "~/types/class";

definePageMeta({
  middleware: ["remember-invite", "require-auth"],
  layout: "internal",
});

const route = useRoute();
const {
  public: { apiBase },
} = useRuntimeConfig();
const inviteUrl = `${apiBase}/classes/invite/${encodeURIComponent(String(route.params.code))}`;

const { authUser, saveName } = useAuth();
const { profile, fetchProfile } = useProfile();

const { data, status, error, refresh } = await useAsyncData(
  `invite-${route.params.code}`,
  async () => {
    const [found, profileLoaded] = await Promise.all([
      $fetch<ClassSummary & { isMember: boolean }>(inviteUrl, {
        credentials: "include",
      }),
      fetchProfile(),
    ]);
    if (!profileLoaded) throw new Error("The profile didn't load");
    return found;
  },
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

// New here: a name is enough to join. The profile can wait until they want a
// study buddy.
const needsName = computed(() => !profile.value && !authUser.value?.displayName);
const name = ref("");
const nameError = ref("");
watch(name, () => (nameError.value = ""));

const isJoining = ref(false);
const join = async () => {
  if (isJoining.value) return;
  if (needsName.value && !name.value.trim()) {
    nameError.value = "Enter your name";
    return;
  }
  isJoining.value = true;
  try {
    if (needsName.value) await saveName(name.value.trim());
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
      <form
        class="w-full max-w-60 space-y-3"
        novalidate
        @submit.prevent="join"
      >
        <div v-if="needsName" class="text-left space-y-1.5">
          <Label
            for="name"
            class="text-[11px] font-black uppercase tracking-widest text-muted-foreground/70"
          >
            What should others call you?
          </Label>
          <Input
            id="name"
            v-model="name"
            placeholder="Your name"
            autocomplete="given-name"
            :maxlength="NAME_MAX_LENGTH"
            :aria-invalid="!!nameError"
            class="h-12 rounded-2xl border-primary/10 bg-secondary/50 px-4 font-bold text-sm focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:border-accent/40"
          />
          <FieldError v-if="nameError" class="text-xs font-bold">
            {{ nameError }}
          </FieldError>
        </div>
        <Button
          type="submit"
          class="w-full h-12 rounded-2xl font-black shadow-lg shadow-primary/10"
          :disabled="isJoining"
        >
          Join class
        </Button>
      </form>
    </template>

    <Skeleton
      v-else-if="status !== 'success'"
      class="h-6 w-40 rounded-lg"
    />
  </div>
</template>
