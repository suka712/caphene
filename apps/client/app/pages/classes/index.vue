<script setup lang="ts">
import { toast } from "vue-sonner";
import { SocketEvents } from "@caphne/shared/socket-events";
import { Badge } from "~/components/ui/badge";
import type { ClassMessage, ClassSummary, MyClass } from "~/types/class";

definePageMeta({
  middleware: ["require-auth", "require-profile"],
  layout: "internal",
});

const {
  public: { apiBase },
} = useRuntimeConfig();
const { getSocket } = useSocket();
const { authUser } = useAuth();

const {
  data,
  pending: isLoading,
  error,
  refresh,
} = await useAsyncData(
  "my-classes",
  () =>
    $fetch<{ classes: MyClass[] }>(`${apiBase}/classes`, {
      credentials: "include",
    }),
  { lazy: true, deep: true },
);
const myClasses = computed(() => data.value?.classes ?? []);

// Browsing
const search = ref("");
const found = ref<ClassSummary[]>([]);
const hasMore = ref(false);
const isBrowsing = ref(true);
const browseFailed = ref(false);
let browseRequest = 0;

const browse = async (more = false) => {
  const request = ++browseRequest;
  isBrowsing.value = true;
  browseFailed.value = false;
  try {
    const page = await $fetch<{ classes: ClassSummary[]; hasMore: boolean }>(
      `${apiBase}/classes/browse`,
      {
        credentials: "include",
        query: {
          q: search.value.trim() || undefined,
          before: more ? found.value.at(-1)?.id : undefined,
        },
      },
    );
    // A slower answer to an older search must not replace a newer one.
    if (request !== browseRequest) return;
    found.value = more ? [...found.value, ...page.classes] : page.classes;
    hasMore.value = page.hasMore;
  } catch {
    if (request === browseRequest) browseFailed.value = true;
  } finally {
    if (request === browseRequest) isBrowsing.value = false;
  }
};

let searchTimer: ReturnType<typeof setTimeout> | undefined;
watch(search, () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => browse(), 300);
});

const joining = ref<number | null>(null);
const join = async (id: number) => {
  if (joining.value) return;
  joining.value = id;
  try {
    await $fetch(`${apiBase}/classes/${id}/join`, {
      method: "POST",
      credentials: "include",
    });
    await navigateTo(`/classes/${id}`);
  } catch (e: any) {
    toast.error(e?.data?.message ?? "Couldn't join the class. Try again.");
  } finally {
    joining.value = null;
  }
};

const onNewMessage = (message: ClassMessage) => {
  const list = data.value?.classes;
  const index = list?.findIndex((c) => c.id === message.classId) ?? -1;
  if (!list || index === -1) return;
  const [updated] = list.splice(index, 1);
  if (message.senderId !== authUser.value?.id) updated!.unreadCount++;
  list.unshift(updated!);
};

const onChanged = () => refresh();

watch(
  isLoading,
  (loading) => {
    const socket = getSocket();
    if (loading || !socket) return;
    socket.off(SocketEvents.CLASS_HAS_NEW_MESSAGE, onNewMessage);
    socket.off(SocketEvents.CLASS_CHANGED, onChanged);
    socket.on(SocketEvents.CLASS_HAS_NEW_MESSAGE, onNewMessage);
    socket.on(SocketEvents.CLASS_CHANGED, onChanged);
  },
  { immediate: true },
);

onMounted(() => browse());

onUnmounted(() => {
  clearTimeout(searchTimer);
  getSocket()?.off(SocketEvents.CLASS_HAS_NEW_MESSAGE, onNewMessage);
  getSocket()?.off(SocketEvents.CLASS_CHANGED, onChanged);
});

const people = (n: number) => `${n} ${n === 1 ? "member" : "members"}`;
</script>

<template>
  <div class="h-full flex flex-col min-h-0">
    <div
      class="shrink-0 px-6 pt-6 pb-4 border-b border-primary/10 flex items-center justify-between"
    >
      <h1 class="text-xl font-black tracking-tight text-primary">Classes</h1>
      <Button
        as-child
        variant="outline"
        class="rounded-2xl h-10 px-4 font-black text-sm gap-1.5 border-primary/10 hover:bg-primary hover:text-primary-foreground transition-all"
      >
        <NuxtLink to="/classes/new">
          <Icon name="lucide:plus" size="14" />
          New
        </NuxtLink>
      </Button>
    </div>

    <div class="flex-1 min-h-0 overflow-y-auto p-4 space-y-6">
      <!-- My classes -->
      <section class="space-y-3">
        <h2
          class="px-1 text-[11px] font-black uppercase tracking-widest text-muted-foreground/70"
        >
          Your classes
        </h2>

        <template v-if="isLoading && !data">
          <Skeleton v-for="i in 2" :key="i" class="h-18 rounded-3xl" />
        </template>

        <div v-else-if="error" class="px-1 space-y-2">
          <p class="text-sm font-bold text-muted-foreground">
            Your classes didn't load.
          </p>
          <Button
            variant="outline"
            class="rounded-2xl h-9 px-4 font-black text-xs border-primary/10"
            @click="refresh()"
          >
            Try again
          </Button>
        </div>

        <p
          v-else-if="myClasses.length === 0"
          class="px-1 text-sm font-bold text-muted-foreground"
        >
          You're not in any yet. Start one and invite friends, or join one below.
        </p>

        <NuxtLink
          v-for="item in myClasses"
          :key="item.id"
          :to="`/classes/${item.id}`"
          class="flex items-center gap-4 rounded-3xl bg-secondary/50 hover:bg-secondary/70 hover:shadow-md hover:shadow-primary/10 transition-all p-3 border border-primary/10 hover:border-accent/30 group"
        >
          <div
            class="size-12 rounded-2xl bg-secondary/60 flex items-center justify-center shrink-0 shadow-sm"
          >
            <Icon
              name="lucide:graduation-cap"
              size="22"
              class="text-muted-foreground/60"
            />
          </div>
          <div class="min-w-0 flex-1">
            <p
              class="text-sm font-black text-primary truncate group-hover:text-accent transition-colors"
            >
              {{ item.name }}
            </p>
            <p class="text-[11px] font-bold text-muted-foreground truncate">
              {{ item.subject }} · {{ people(item.memberCount) }}
            </p>
            <p
              v-if="item.nextSessionAt"
              class="text-[11px] font-bold text-primary truncate flex items-center gap-1 mt-0.5"
            >
              <Icon name="lucide:calendar" size="11" class="text-accent" />
              {{ formatSessionStart(item.nextSessionAt) }}
            </p>
          </div>
          <Badge
            v-if="item.unreadCount > 0"
            class="bg-accent text-primary font-black shrink-0"
          >
            {{ item.unreadCount > 99 ? "99+" : item.unreadCount }}
          </Badge>
        </NuxtLink>
      </section>

      <!-- Browse -->
      <section class="space-y-3">
        <h2
          class="px-1 text-[11px] font-black uppercase tracking-widest text-muted-foreground/70"
        >
          Find a class
        </h2>
        <Input
          v-model="search"
          type="search"
          maxlength="60"
          placeholder="Search by name or subject"
          aria-label="Search classes"
          class="h-11 rounded-2xl border-primary/10 bg-secondary/50 px-4 font-bold text-sm"
        />

        <div v-if="browseFailed" class="px-1 space-y-2">
          <p class="text-sm font-bold text-muted-foreground">
            Classes didn't load.
          </p>
          <Button
            variant="outline"
            class="rounded-2xl h-9 px-4 font-black text-xs border-primary/10"
            @click="browse()"
          >
            Try again
          </Button>
        </div>

        <Skeleton
          v-else-if="isBrowsing && found.length === 0"
          class="h-18 rounded-3xl"
        />

        <p
          v-else-if="found.length === 0"
          class="px-1 text-sm font-bold text-muted-foreground"
        >
          {{
            search.trim()
              ? "Nothing matches that search."
              : "No open classes right now. Be the first to start one."
          }}
        </p>

        <div
          v-for="item in found"
          v-else
          :key="item.id"
          class="flex items-center gap-3 rounded-3xl bg-secondary/50 p-3 pl-4 border border-primary/10"
        >
          <div class="min-w-0 flex-1">
            <p class="text-sm font-black text-primary truncate">
              {{ item.name }}
            </p>
            <p class="text-[11px] font-bold text-muted-foreground truncate">
              {{ item.subject }} · {{ people(item.memberCount) }}
            </p>
            <p
              v-if="item.description"
              class="text-xs font-medium text-muted-foreground line-clamp-2 mt-1 wrap-break-word"
            >
              {{ item.description }}
            </p>
          </div>
          <Button
            class="rounded-2xl h-9 px-4 font-black text-xs shrink-0"
            :disabled="joining === item.id"
            :aria-label="`Join ${item.name}`"
            @click="join(item.id)"
          >
            Join
          </Button>
        </div>

        <Button
          v-if="hasMore && !browseFailed"
          variant="ghost"
          size="sm"
          class="w-full text-[10px] font-black uppercase tracking-widest text-muted-foreground/70 hover:text-primary"
          :disabled="isBrowsing"
          @click="browse(true)"
        >
          Show more
        </Button>
      </section>
    </div>
  </div>
</template>
