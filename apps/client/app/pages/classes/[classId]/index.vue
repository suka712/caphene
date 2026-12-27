<script setup lang="ts">
import { toast } from "vue-sonner";
import { SocketEvents } from "@caphne/shared/socket-events";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "~/components/ui/dialog";
import { majorOptions, yearOptions } from "~/data/profileOptions";
import type { ClassDetail, ClassMember, ClassMessage } from "~/types/class";

definePageMeta({
  middleware: ["require-auth", "require-name"],
  layout: "internal",
});

const route = useRoute();
const classId = Number(route.params.classId);
const {
  public: { apiBase },
} = useRuntimeConfig();
const { authUser } = useAuth();
const { getSocket, isConnected } = useSocket();
const myId = computed(() => authUser.value?.id);
const classUrl = `${apiBase}/classes/${classId}`;

const tabs = [
  { id: "chat", label: "Chat" },
  { id: "sessions", label: "Sessions" },
  { id: "members", label: "Members" },
] as const;
type Tab = (typeof tabs)[number]["id"];
const tab = ref<Tab>(
  tabs.find((t) => t.id === route.query.tab)?.id ?? "chat",
);

// ---- Class details ----
const detail = ref<ClassDetail | null>(null);
const loadFailed = ref(false);
const isOwner = computed(
  () =>
    detail.value?.members.find((m) => m.userId === myId.value)?.role ===
    "owner",
);

let isLeaving = false;
const loadDetail = async () => {
  loadFailed.value = false;
  try {
    detail.value = await $fetch<ClassDetail>(classUrl, {
      credentials: "include",
    });
    return true;
  } catch (e: any) {
    if (isLeaving) return false;
    if (e?.statusCode === 404) {
      toast.error(
        detail.value ? "You're no longer in this class" : "Class not found",
      );
      await navigateTo("/classes", { replace: true });
    } else if (!detail.value) {
      loadFailed.value = true;
    }
    return false;
  }
};

// ---- Chat ----
const PAGE_SIZE = 50;
const messages = ref<ClassMessage[]>([]);
const hasMore = ref(false);
const isLoadingMore = ref(false);
const draft = ref("");
const listRef = ref<HTMLElement | null>(null);

const scrollToBottom = () =>
  nextTick(() => {
    const list = listRef.value;
    if (list) list.scrollTop = list.scrollHeight;
  });

const fetchMessages = async (before?: number) => {
  const page = await $fetch<{ messages: ClassMessage[] }>(
    `${classUrl}/messages`,
    { credentials: "include", query: { limit: PAGE_SIZE, before } },
  );
  return page.messages;
};

const markRead = () => {
  if (tab.value === "chat" && !document.hidden) {
    getSocket()?.emit(SocketEvents.USER_MARKS_CLASS_READ, classId);
  }
};

const loadLatest = async () => {
  const latest = await fetchMessages();
  const merged = mergeLatest(messages.value, latest);
  messages.value = merged.messages;
  if (merged.restarted) hasMore.value = latest.length === PAGE_SIZE;
  scrollToBottom();
  markRead();
};

const loadMore = async () => {
  const oldest = messages.value[0];
  if (!oldest || isLoadingMore.value) return;
  isLoadingMore.value = true;
  try {
    const older = await fetchMessages(oldest.id);
    hasMore.value = older.length === PAGE_SIZE;
    const list = listRef.value;
    const fromBottom = list ? list.scrollHeight - list.scrollTop : 0;
    messages.value = [...older, ...messages.value];
    await nextTick();
    if (list) list.scrollTop = list.scrollHeight - fromBottom;
  } catch {
    toast.error("Older messages didn't load. Try again.");
  } finally {
    isLoadingMore.value = false;
  }
};

const send = () => {
  const content = draft.value.trim();
  if (!content || !isConnected.value) return;
  getSocket()?.emit(SocketEvents.USER_SENDS_CLASS_MESSAGE, { classId, content });
  draft.value = "";
};

const startsGroup = (index: number) =>
  messages.value[index - 1]?.senderId !== messages.value[index]!.senderId;

const formatTime = (date: string) =>
  new Date(date).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });

watch(tab, (current) => {
  if (current !== "chat") return;
  scrollToBottom();
  markRead();
});

// ---- Live updates ----
const onMessage = (message: ClassMessage) => {
  if (message.classId !== classId) return;
  if (messages.value.some((m) => m.id === message.id)) return;
  messages.value.push(message);
  scrollToBottom();
  markRead();
};
const onChanged = (change: { classId: number }) => {
  if (change.classId === classId) loadDetail();
};
const onError = (error: { message: string }) => toast.error(error.message);
const onReconnect = () => {
  loadDetail();
  loadLatest().catch(() => {});
};

const start = async () => {
  if (!(await loadDetail())) return;
  try {
    await loadLatest();
  } catch {
    toast.error("Messages didn't load. Refresh to try again.");
  }
  const socket = getSocket();
  socket?.on(SocketEvents.CLASS_HAS_NEW_MESSAGE, onMessage);
  socket?.on(SocketEvents.CLASS_CHANGED, onChanged);
  socket?.on(SocketEvents.ERROR, onError);
  socket?.on("connect", onReconnect);
  document.addEventListener("visibilitychange", markRead);
};
onMounted(start);

onUnmounted(() => {
  const socket = getSocket();
  socket?.off(SocketEvents.CLASS_HAS_NEW_MESSAGE, onMessage);
  socket?.off(SocketEvents.CLASS_CHANGED, onChanged);
  socket?.off(SocketEvents.ERROR, onError);
  socket?.off("connect", onReconnect);
  document.removeEventListener("visibilitychange", markRead);
});

// ---- Sessions ----
const { callsEnabled } = useCalls();
const now = ref(new Date());
let clock: ReturnType<typeof setInterval> | undefined;
onMounted(() => (clock = setInterval(() => (now.value = new Date()), 15_000)));
onUnmounted(() => clearInterval(clock));

const sessions = computed(() =>
  (detail.value?.sessions ?? []).filter((s) => !sessionHasEnded(s, now.value)),
);

const isPlanning = ref(false);
const isSavingSession = ref(false);
const sessionErrors = ref<Record<string, string>>({});
const plan = reactive({ title: "", startsAt: "", durationMinutes: 60 });
const durations = [30, 60, 90, 120, 180, 240];

const openPlanner = () => {
  Object.assign(plan, {
    title: "",
    startsAt: defaultSessionStart(),
    durationMinutes: 60,
  });
  sessionErrors.value = {};
  isPlanning.value = true;
};

const saveSession = async () => {
  if (isSavingSession.value) return;
  const startsAt = new Date(plan.startsAt);
  if (isNaN(startsAt.getTime())) {
    sessionErrors.value = { startsAt: "Pick a date and time" };
    return;
  }
  isSavingSession.value = true;
  sessionErrors.value = {};
  try {
    await $fetch(`${classUrl}/sessions`, {
      method: "POST",
      credentials: "include",
      body: { ...plan, startsAt: startsAt.toISOString() },
    });
    isPlanning.value = false;
    await loadDetail();
  } catch (e: any) {
    sessionErrors.value = e?.data?.fieldErrors ?? {};
    toast.error(e?.data?.message ?? "Couldn't save the session. Try again.");
  } finally {
    isSavingSession.value = false;
  }
};

const nameOf = (userId: number) =>
  detail.value?.members.find((m) => m.userId === userId)?.displayName ??
  "a former member";

// ---- Members ----
const inviteLink = computed(
  () => `${window.location.origin}/join/${detail.value?.inviteCode}`,
);
const copyInvite = async () => {
  try {
    await navigator.clipboard.writeText(inviteLink.value);
    toast.success("Invite link copied");
  } catch {
    toast.error("Couldn't copy. Select the link and copy it yourself.");
  }
};

const majorLabel = (value: string) =>
  majorOptions.flatMap((g) => g.items).find((i) => i.value === value)?.label ??
  value;
const yearLabel = (value: string) =>
  yearOptions.find((y) => y.value === value)?.label ?? value;
const aboutMember = (member: ClassMember) =>
  [
    member.role === "owner" && "Owner",
    member.major && majorLabel(member.major),
    member.year && yearLabel(member.year),
  ]
    .filter(Boolean)
    .join(" · ") || "Member";

// ---- Confirmations ----
type Confirmation = {
  title: string;
  text: string;
  action: string;
  run: () => Promise<unknown>;
};
const confirmation = ref<Confirmation | null>(null);
const isConfirming = ref(false);

const confirm = async () => {
  if (!confirmation.value || isConfirming.value) return;
  isConfirming.value = true;
  try {
    await confirmation.value.run();
    confirmation.value = null;
  } catch (e: any) {
    toast.error(e?.data?.message ?? "That didn't work. Try again.");
  } finally {
    isConfirming.value = false;
  }
};

const askToCancelSession = (id: number, title: string) => {
  confirmation.value = {
    title: "Cancel this session?",
    text: `"${title}" will disappear for everyone in the class.`,
    action: "Cancel session",
    run: async () => {
      await $fetch(`${classUrl}/sessions/${id}`, {
        method: "DELETE",
        credentials: "include",
      });
      await loadDetail();
    },
  };
};

const askToRemove = (member: ClassMember) => {
  confirmation.value = {
    title: `Remove ${member.displayName}?`,
    text: "They lose access to the class and can't join it again.",
    action: "Remove",
    run: async () => {
      await $fetch(`${classUrl}/members/${member.userId}`, {
        method: "DELETE",
        credentials: "include",
      });
      await loadDetail();
    },
  };
};

const askToLeave = () => {
  const isLast = detail.value?.members.length === 1;
  confirmation.value = {
    title: isLast ? "Delete this class?" : "Leave this class?",
    text: isLast
      ? "You're the only member, so leaving deletes the class and its messages."
      : isOwner.value
        ? "The longest-standing member becomes the owner."
        : "You can join again later if you change your mind.",
    action: isLast ? "Delete class" : "Leave",
    run: async () => {
      isLeaving = true;
      try {
        await $fetch(`${classUrl}/leave`, {
          method: "POST",
          credentials: "include",
        });
      } catch (e) {
        isLeaving = false;
        throw e;
      }
      await navigateTo("/classes", { replace: true });
    },
  };
};
</script>

<template>
  <div class="h-full flex flex-col min-h-0">
    <!-- Header -->
    <div class="shrink-0 px-6 pt-4 border-b border-primary/10 space-y-3">
      <div class="flex items-center gap-3">
        <NuxtLink to="/classes" aria-label="Back to classes">
          <Button
            variant="ghost"
            size="icon"
            tabindex="-1"
            class="size-10 rounded-xl hover:bg-secondary transition-colors"
          >
            <Icon name="lucide:arrow-left" size="20" />
          </Button>
        </NuxtLink>
        <div v-if="detail" class="min-w-0 flex-1">
          <h1 class="text-base font-black text-primary truncate">
            {{ detail.name }}
          </h1>
          <p class="text-[11px] font-bold text-muted-foreground truncate">
            {{ detail.subject }} · {{ detail.members.length }}
            {{ detail.members.length === 1 ? "member" : "members" }}
          </p>
        </div>
        <div v-else class="flex-1 space-y-1.5">
          <Skeleton class="h-5 w-32 rounded-md" />
          <Skeleton class="h-3 w-20 rounded-md" />
        </div>
        <CallButton v-if="detail" kind="class" :id="classId" />
      </div>
      <div class="flex gap-5" role="tablist">
        <button
          v-for="item in tabs"
          :key="item.id"
          type="button"
          role="tab"
          :aria-selected="tab === item.id"
          class="pb-2.5 text-sm font-black border-b-2 -mb-px"
          :class="
            tab === item.id
              ? 'text-primary border-accent'
              : 'text-muted-foreground/70 border-transparent hover:text-primary'
          "
          @click="tab = item.id"
        >
          {{ item.label }}
        </button>
      </div>
    </div>

    <div
      v-if="loadFailed"
      class="flex-1 flex flex-col items-center justify-center gap-3 p-8 text-center"
    >
      <p class="text-sm font-bold text-muted-foreground">
        This class didn't load. Check your connection.
      </p>
      <Button
        variant="secondary"
        class="rounded-2xl h-10 px-5 font-black"
        @click="start"
      >
        Try again
      </Button>
    </div>

    <!-- Chat -->
    <template v-else-if="tab === 'chat'">
      <div ref="listRef" class="flex-1 min-h-0 overflow-y-auto p-4 space-y-1">
        <Button
          v-if="hasMore"
          variant="ghost"
          size="sm"
          class="w-full text-[10px] font-black uppercase tracking-widest text-muted-foreground/70 hover:text-primary"
          :disabled="isLoadingMore"
          @click="loadMore"
        >
          {{ isLoadingMore ? "..." : "Load older messages" }}
        </Button>

        <div
          v-if="detail && messages.length === 0"
          class="flex flex-col items-center text-center gap-3 py-12"
        >
          <div
            class="size-14 rounded-2xl bg-secondary/60 flex items-center justify-center"
          >
            <Icon
              name="lucide:message-circle"
              size="24"
              class="text-muted-foreground/60"
            />
          </div>
          <p class="text-sm font-bold text-muted-foreground max-w-[220px]">
            {{
              detail.members.length === 1
                ? "It's just you so far. Invite friends to get going."
                : "No messages yet. Say hi!"
            }}
          </p>
          <Button
            v-if="detail.members.length === 1"
            variant="secondary"
            class="rounded-2xl h-10 px-5 font-black"
            @click="copyInvite"
          >
            Copy invite link
          </Button>
        </div>

        <div
          v-for="(message, index) in messages"
          :key="message.id"
          class="flex gap-2"
          :class="[
            message.senderId === myId ? 'justify-end' : 'justify-start',
            startsGroup(index) ? 'pt-2' : '',
          ]"
        >
          <div v-if="message.senderId !== myId" class="w-8 shrink-0">
            <div
              v-if="startsGroup(index)"
              class="size-8 rounded-xl bg-secondary/60 overflow-hidden flex items-center justify-center shadow-sm"
            >
              <img
                v-if="message.senderPhotoUrl"
                :src="message.senderPhotoUrl"
                alt=""
                class="w-full h-full object-cover"
              >
              <Icon
                v-else
                name="lucide:user"
                size="14"
                class="text-muted-foreground/50"
              />
            </div>
          </div>
          <div
            class="max-w-[80%] min-w-0 flex flex-col"
            :class="message.senderId === myId ? 'items-end' : 'items-start'"
          >
            <p
              v-if="startsGroup(index)"
              class="text-[10px] font-black text-muted-foreground/70 mb-0.5 max-w-full truncate"
            >
              <template v-if="message.senderId !== myId">
                {{ message.senderName }} ·
              </template>
              {{ formatTime(message.createdAt) }}
            </p>
            <div
              class="px-4 py-2 text-sm font-bold shadow-sm whitespace-pre-wrap wrap-anywhere rounded-2xl"
              :class="
                message.senderId === myId
                  ? 'bg-primary text-primary-foreground rounded-tr-sm'
                  : 'bg-secondary text-primary rounded-tl-sm'
              "
            >
              {{ message.content }}
            </div>
          </div>
        </div>
      </div>

      <form
        class="shrink-0 p-4 border-t border-primary/10 flex gap-2"
        @submit.prevent="send"
      >
        <Input
          v-model="draft"
          maxlength="2000"
          placeholder="Message the class..."
          aria-label="Message the class"
          class="flex-1 h-12 rounded-2xl bg-secondary/50 border-primary/10 font-bold text-sm"
          :disabled="!isConnected || !detail"
        />
        <Button
          type="submit"
          size="icon"
          aria-label="Send"
          class="size-12 rounded-2xl shadow-lg shadow-primary/10 active:scale-95 transition-transform"
          :disabled="!isConnected || !draft.trim()"
        >
          <Icon name="mingcute:send-fill" size="20" class="text-accent" />
        </Button>
      </form>
    </template>

    <!-- Sessions -->
    <div
      v-else-if="tab === 'sessions'"
      class="flex-1 min-h-0 overflow-y-auto p-4 space-y-3"
    >
      <Button
        v-if="!isPlanning"
        variant="outline"
        class="w-full h-11 rounded-2xl font-black gap-1.5 border-primary/10"
        :disabled="!detail"
        @click="openPlanner"
      >
        <Icon name="lucide:calendar-plus" size="16" />
        Plan a session
      </Button>

      <form
        v-else
        class="p-4 rounded-xl bg-secondary/50 border border-primary/10 space-y-3"
        novalidate
        @submit.prevent="saveSession"
      >
        <div class="space-y-1.5">
          <label
            for="session-title"
            class="text-[11px] font-black uppercase tracking-widest text-muted-foreground/70"
          >
            What
          </label>
          <Input
            id="session-title"
            v-model="plan.title"
            maxlength="80"
            placeholder="Past papers, chapter 4"
            :aria-invalid="!!sessionErrors.title"
            class="h-11 rounded-2xl border-primary/10 bg-card px-4 font-bold text-sm"
          />
          <p
            v-if="sessionErrors.title"
            class="text-xs font-bold text-destructive"
          >
            {{ sessionErrors.title }}
          </p>
        </div>
        <div class="space-y-1.5">
          <label
            for="session-start"
            class="text-[11px] font-black uppercase tracking-widest text-muted-foreground/70"
          >
            When
          </label>
          <Input
            id="session-start"
            v-model="plan.startsAt"
            type="datetime-local"
            :aria-invalid="!!sessionErrors.startsAt"
            class="h-11 rounded-2xl border-primary/10 bg-card px-4 font-bold text-sm"
          />
          <p
            v-if="sessionErrors.startsAt"
            class="text-xs font-bold text-destructive"
          >
            {{ sessionErrors.startsAt }}
          </p>
        </div>
        <div class="space-y-1.5">
          <p
            class="text-[11px] font-black uppercase tracking-widest text-muted-foreground/70"
          >
            How long
          </p>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="minutes in durations"
              :key="minutes"
              type="button"
              :aria-pressed="plan.durationMinutes === minutes"
              class="rounded-full border px-3 py-1 text-xs font-bold"
              :class="
                plan.durationMinutes === minutes
                  ? 'bg-accent/15 border-accent/40 text-primary'
                  : 'bg-card border-primary/10 text-muted-foreground'
              "
              @click="plan.durationMinutes = minutes"
            >
              {{ formatDuration(minutes) }}
            </button>
          </div>
        </div>
        <div class="flex gap-2 pt-1">
          <Button
            type="button"
            variant="outline"
            class="flex-1 h-11 rounded-2xl font-black border-primary/10"
            @click="isPlanning = false"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            class="flex-1 h-11 rounded-2xl font-black"
            :disabled="isSavingSession"
          >
            Save
          </Button>
        </div>
      </form>

      <p
        v-if="detail && sessions.length === 0 && !isPlanning"
        class="py-8 text-center text-sm font-bold text-muted-foreground"
      >
        Nothing planned yet.
      </p>

      <div
        v-for="session in sessions"
        :key="session.id"
        class="p-4 rounded-xl bg-secondary/50 border border-primary/10 flex items-start gap-3"
      >
        <div class="min-w-0 flex-1">
          <p class="text-xs font-black text-primary flex items-center gap-1.5">
            <Icon name="lucide:calendar" size="13" class="text-accent" />
            {{ formatSessionStart(session.startsAt, now) }} ·
            {{ formatDuration(session.durationMinutes) }}
          </p>
          <p class="text-sm font-black text-primary mt-1 wrap-break-word">
            {{ session.title }}
          </p>
          <p class="text-xs font-medium text-muted-foreground truncate">
            Planned by
            {{ session.createdBy === myId ? "you" : nameOf(session.createdBy) }}
          </p>
        </div>
        <Button
          v-if="callsEnabled && sessionIsOpen(session, now)"
          as-child
          class="rounded-xl h-9 px-4 font-black shrink-0"
        >
          <NuxtLink
            :to="`/call/class/${classId}`"
            :aria-label="`Join ${session.title}`"
          >
            <Icon name="lucide:video" size="16" class="text-accent" />
            Join
          </NuxtLink>
        </Button>
        <Button
          v-if="isOwner || session.createdBy === myId"
          variant="ghost"
          size="icon-sm"
          class="rounded-lg text-muted-foreground/70 hover:bg-secondary shrink-0"
          :aria-label="`Cancel ${session.title}`"
          @click="askToCancelSession(session.id, session.title)"
        >
          <Icon name="lucide:x" size="16" />
        </Button>
      </div>
    </div>

    <!-- Members -->
    <div v-else class="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
      <template v-if="detail">
        <p
          v-if="detail.description"
          class="px-1 text-sm font-medium text-muted-foreground leading-relaxed wrap-break-word"
        >
          {{ detail.description }}
        </p>

        <div
          class="p-4 rounded-xl bg-secondary/50 border border-primary/10 space-y-3"
        >
          <div class="space-y-1">
            <p class="text-sm font-black tracking-tight text-primary">
              Invite friends
            </p>
            <p
              class="text-xs font-medium text-muted-foreground break-all select-all"
            >
              {{ inviteLink }}
            </p>
          </div>
          <Button
            class="w-full h-11 rounded-2xl font-black gap-2"
            @click="copyInvite"
          >
            <Icon name="lucide:link" size="16" class="text-accent" />
            Copy invite link
          </Button>
        </div>

        <div class="space-y-2">
          <div
            v-for="member in detail.members"
            :key="member.userId"
            class="flex items-center gap-3 rounded-2xl bg-secondary/50 border border-primary/10 p-2.5"
          >
            <div
              class="size-10 rounded-xl bg-secondary/60 overflow-hidden flex items-center justify-center shrink-0 shadow-sm"
            >
              <img
                v-if="member.photoUrl"
                :src="member.photoUrl"
                alt=""
                class="w-full h-full object-cover"
              >
              <Icon
                v-else
                name="lucide:user"
                size="18"
                class="text-muted-foreground/50"
              />
            </div>
            <div class="min-w-0 flex-1">
              <p class="text-sm font-black text-primary truncate">
                {{ member.displayName }}
                <span
                  v-if="member.userId === myId"
                  class="text-muted-foreground/70"
                  >(you)</span
                >
              </p>
              <p class="text-[11px] font-bold text-muted-foreground truncate">
                {{ aboutMember(member) }}
              </p>
            </div>
            <Button
              v-if="isOwner && member.userId !== myId"
              variant="ghost"
              size="icon-sm"
              class="rounded-lg text-muted-foreground/70 hover:bg-secondary shrink-0"
              :aria-label="`Remove ${member.displayName}`"
              @click="askToRemove(member)"
            >
              <Icon name="lucide:user-minus" size="16" />
            </Button>
          </div>
        </div>

        <div class="flex gap-2">
          <Button
            v-if="isOwner"
            as-child
            variant="outline"
            class="flex-1 h-11 rounded-2xl font-black border-primary/10"
          >
            <NuxtLink :to="`/classes/${classId}/edit`">Edit class</NuxtLink>
          </Button>
          <Button
            variant="outline"
            class="flex-1 h-11 rounded-2xl font-black border-primary/10 text-destructive hover:bg-destructive hover:text-white"
            @click="askToLeave"
          >
            {{ detail.members.length === 1 ? "Delete class" : "Leave class" }}
          </Button>
        </div>
      </template>
      <Skeleton v-else class="h-40 rounded-2xl" />
    </div>

    <!-- Confirmation -->
    <Dialog
      :open="!!confirmation"
      @update:open="(open) => !open && (confirmation = null)"
    >
      <DialogContent
        v-if="confirmation"
        to="#app-shell-portal"
        :show-close-button="false"
        class="w-[calc(100%-2.5rem)] rounded-2xl bg-card border-primary/10 gap-4"
      >
        <DialogTitle class="font-black text-lg wrap-break-word">
          {{ confirmation.title }}
        </DialogTitle>
        <DialogDescription class="font-medium wrap-break-word">
          {{ confirmation.text }}
        </DialogDescription>
        <div class="flex gap-2">
          <Button
            variant="outline"
            class="flex-1 h-11 rounded-2xl font-black border-primary/10"
            @click="confirmation = null"
          >
            Keep
          </Button>
          <Button
            variant="destructive"
            class="flex-1 h-11 rounded-2xl font-black"
            :disabled="isConfirming"
            @click="confirm"
          >
            {{ confirmation.action }}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  </div>
</template>
