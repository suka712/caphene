<script setup lang="ts">
import { toast } from "vue-sonner";
import { SocketEvents } from "@caphne/shared/socket-events";
import type { Participant, Room, Track } from "livekit-client";
import type { CallKind } from "~/composables/useCalls";

definePageMeta({
  middleware: ["require-auth", "require-name"],
  layout: "internal",
  validate: (route) =>
    ["class", "match"].includes(String(route.params.kind)) &&
    /^\d+$/.test(String(route.params.id)),
});

const route = useRoute();
const kind = route.params.kind as CallKind;
const id = Number(route.params.id);
const {
  public: { apiBase },
} = useRuntimeConfig();
const { profile } = useProfile();
const { getPeopleInCall } = useCalls();
const { getSocket } = useSocket();

const backTo = kind === "class" ? `/classes/${id}` : `/chat/${id}`;

type Tile = {
  key: string;
  name: string;
  photoUrl: string | null;
  isMe: boolean;
  isScreen: boolean;
  isSpeaking: boolean;
  isMuted: boolean;
  video: Track | null;
};

const phase = ref<"ready" | "joining" | "in-call">("ready");
const isReconnecting = ref(false);
const wantsMic = ref(true);
const wantsCamera = ref(false);
const isSharing = ref(false);
const canShare = ref(false);
const alreadyIn = ref<string[]>([]);
const tiles = shallowRef<Tile[]>([]);
const audioRef = ref<HTMLElement | null>(null);

// Kept out of Vue's reactivity: LiveKit objects break when proxied.
let room: Room | null = null;
let hasLeft = false;

const photoOf = (participant: Participant) => {
  try {
    return JSON.parse(participant.metadata ?? "").photoUrl ?? null;
  } catch {
    return null;
  }
};

const redraw = () => {
  if (!room) return;
  const list: Tile[] = [];
  for (const person of [
    room.localParticipant,
    ...room.remoteParticipants.values(),
  ]) {
    const base = {
      name: person.name || "Someone",
      photoUrl: photoOf(person),
      isMe: person.isLocal,
      isSpeaking: person.isSpeaking,
      isMuted: !person.isMicrophoneEnabled,
    };
    const publications = [...person.videoTrackPublications.values()];
    const screen = publications.find((p) => p.source === "screen_share");
    const camera = publications.find((p) => p.source === "camera");
    if (screen?.track) {
      list.unshift({
        ...base,
        key: `${person.identity}-screen`,
        isScreen: true,
        video: screen.track,
      });
    }
    list.push({
      ...base,
      key: person.identity,
      isScreen: false,
      video: camera?.track && !camera.isMuted ? camera.track : null,
    });
  }
  tiles.value = list;
  wantsMic.value = room.localParticipant.isMicrophoneEnabled;
  wantsCamera.value = room.localParticipant.isCameraEnabled;
  isSharing.value = room.localParticipant.isScreenShareEnabled;
};

const vTrack = {
  mounted: (el: HTMLVideoElement, { value }: { value: Track }) => {
    value.attach(el);
  },
  updated: (
    el: HTMLVideoElement,
    { value, oldValue }: { value: Track; oldValue: Track | null },
  ) => {
    if (value === oldValue) return;
    oldValue?.detach(el);
    value.attach(el);
  },
  beforeUnmount: (el: HTMLVideoElement, { value }: { value: Track }) => {
    value.detach(el);
  },
};

const explainDevice = (e: any, device: string) =>
  e?.name === "NotAllowedError"
    ? `Caphene can't use your ${device}. Allow it in your browser's site settings.`
    : `Your ${device} didn't start. Check that nothing else is using it.`;

const setMic = async (on: boolean) => {
  try {
    await room!.localParticipant.setMicrophoneEnabled(on);
  } catch (e) {
    if (!hasLeft) toast.error(explainDevice(e, "microphone"));
  }
  redraw();
};
const setCamera = async (on: boolean) => {
  try {
    await room!.localParticipant.setCameraEnabled(on);
  } catch (e) {
    if (!hasLeft) toast.error(explainDevice(e, "camera"));
  }
  redraw();
};
const toggleShare = async () => {
  try {
    await room!.localParticipant.setScreenShareEnabled(!isSharing.value);
  } catch (e: any) {
    // Closing the browser's picker also lands here, and needs no message.
    if (e?.name !== "NotAllowedError") {
      toast.error("Your screen couldn't be shared.");
    }
  }
  redraw();
};

const join = async () => {
  if (phase.value !== "ready") return;
  phase.value = "joining";
  // Once connecting, these two follow the real devices, which start off.
  const [mic, camera] = [wantsMic.value, wantsCamera.value];
  try {
    const [{ Room, RoomEvent, DisconnectReason }, pass] = await Promise.all([
      import("livekit-client"),
      $fetch<{ url: string; token: string }>(`${apiBase}/calls/${kind}/${id}`, {
        method: "POST",
        credentials: "include",
      }),
    ]);
    if (hasLeft) return;

    const joined = new Room({ adaptiveStream: true, dynacast: true });
    room = joined;
    for (const event of [
      RoomEvent.ParticipantConnected,
      RoomEvent.ParticipantDisconnected,
      RoomEvent.TrackMuted,
      RoomEvent.TrackUnmuted,
      RoomEvent.LocalTrackPublished,
      RoomEvent.LocalTrackUnpublished,
      RoomEvent.ActiveSpeakersChanged,
    ] as const) {
      joined.on(event, redraw);
    }
    joined.on(RoomEvent.TrackSubscribed, (track) => {
      if (track.kind === "audio") audioRef.value?.append(track.attach());
      redraw();
    });
    joined.on(RoomEvent.TrackUnsubscribed, (track) => {
      if (track.kind === "audio") track.detach().forEach((el) => el.remove());
      redraw();
    });
    joined.on(RoomEvent.Reconnecting, () => (isReconnecting.value = true));
    joined.on(RoomEvent.Reconnected, () => {
      isReconnecting.value = false;
      redraw();
    });
    joined.on(RoomEvent.Disconnected, (reason) => {
      if (hasLeft || phase.value !== "in-call") return;
      toast.info(
        reason === DisconnectReason.PARTICIPANT_REMOVED
          ? "You were removed from the call"
          : reason === DisconnectReason.DUPLICATE_IDENTITY
            ? "You joined this call somewhere else"
            : "The call was disconnected",
      );
      leave();
    });

    await joined.connect(pass.url, pass.token);
    if (hasLeft) return void joined.disconnect();
    phase.value = "in-call";
    redraw();
    // Together, so an unanswered microphone prompt doesn't hold up the camera.
    if (mic) setMic(true);
    if (camera) setCamera(true);
  } catch (e: any) {
    if (hasLeft) return;
    console.error("Failed to join the call:", e);
    room?.disconnect();
    room = null;
    wantsMic.value = mic;
    wantsCamera.value = camera;
    phase.value = "ready";
    toast.error(
      e?.data?.message ??
        "Couldn't join the call. Check your connection, or try again later.",
    );
  }
};

const leave = (to = backTo) => {
  hasLeft = true;
  room?.disconnect();
  navigateTo(to, { replace: true });
};

// Also runs during the call, because only this page can hang up for someone who
// was just removed from the class.
const checkAccess = async () => {
  try {
    alreadyIn.value = (await getPeopleInCall(kind, id)).map((p) => p.name);
  } catch (e: any) {
    if (hasLeft || e?.statusCode !== 404) return;
    if (phase.value === "in-call") {
      toast.error("You're no longer in this class, so you left the call");
      leave("/classes");
    } else {
      toast.error("This call isn't available");
      leave();
    }
  }
};
const onClassChanged = ({ classId }: { classId: number }) => {
  if (kind === "class" && classId === id) checkAccess();
};

onMounted(async () => {
  canShare.value = !!navigator.mediaDevices?.getDisplayMedia;
  await checkAccess();
  if (hasLeft) return;
  const socket = getSocket();
  socket?.on(SocketEvents.CLASS_CHANGED, onClassChanged);
  socket?.on("connect", checkAccess);
});

onUnmounted(() => {
  hasLeft = true;
  room?.disconnect();
  const socket = getSocket();
  socket?.off(SocketEvents.CLASS_CHANGED, onClassChanged);
  socket?.off("connect", checkAccess);
});

const controlClass = (isOn: boolean) =>
  isOn
    ? "bg-primary text-primary-foreground hover:bg-primary/90"
    : "bg-card text-primary border border-primary/10 hover:bg-secondary";
</script>

<template>
  <!-- Fills the screen, but stays inside the layout so that the chat
  connection and notifications keep running during a call. -->
  <div>
    <Teleport to="body">
      <div
        class="fixed inset-0 z-50 bg-background text-foreground flex flex-col"
      >
        <!-- Before joining -->
        <div
          v-if="phase !== 'in-call'"
          class="flex-1 flex flex-col items-center justify-center gap-6 p-6 text-center"
        >
          <div
            class="size-24 rounded-3xl bg-secondary overflow-hidden flex items-center justify-center shadow-sm"
          >
            <img
              v-if="profile?.photoUrl"
              :src="profile.photoUrl"
              alt=""
              class="w-full h-full object-cover"
            >
            <Icon
              v-else
              name="lucide:user"
              size="40"
              class="text-muted-foreground/50"
            />
          </div>
          <div class="space-y-1 max-w-xs">
            <h1 class="text-xl font-black text-primary">Ready to join?</h1>
            <p class="text-sm font-bold text-muted-foreground wrap-break-word">
              {{
                alreadyIn.length > 0
                  ? `In the call: ${alreadyIn.join(", ")}`
                  : "Nobody is in the call yet. We'll let the others know."
              }}
            </p>
          </div>
          <div class="flex gap-3">
            <Button
              size="icon"
              class="size-14 rounded-2xl"
              :class="controlClass(wantsMic)"
              :aria-pressed="wantsMic"
              aria-label="Microphone"
              @click="wantsMic = !wantsMic"
            >
              <Icon
                :name="wantsMic ? 'lucide:mic' : 'lucide:mic-off'"
                size="22"
              />
            </Button>
            <Button
              size="icon"
              class="size-14 rounded-2xl"
              :class="controlClass(wantsCamera)"
              :aria-pressed="wantsCamera"
              aria-label="Camera"
              @click="wantsCamera = !wantsCamera"
            >
              <Icon
                :name="wantsCamera ? 'lucide:video' : 'lucide:video-off'"
                size="22"
              />
            </Button>
          </div>
          <div class="flex gap-3 w-full max-w-xs">
            <Button
              variant="outline"
              class="flex-1 h-12 rounded-2xl font-black border-primary/10"
              @click="leave()"
            >
              Back
            </Button>
            <Button
              class="flex-1 h-12 rounded-2xl font-black"
              :disabled="phase === 'joining'"
              @click="join"
            >
              {{ phase === "joining" ? "Joining..." : "Join call" }}
            </Button>
          </div>
        </div>

        <!-- In the call -->
        <template v-else>
          <p
            v-if="isReconnecting"
            class="shrink-0 bg-accent/15 text-primary text-center text-xs font-black py-2"
          >
            Reconnecting...
          </p>
          <div
            class="flex-1 min-h-0 overflow-y-auto p-3 grid gap-3 auto-rows-fr"
            :class="{
              'grid-cols-1': tiles.length === 1,
              'grid-cols-1 sm:grid-cols-2': tiles.length === 2,
              'grid-cols-2': tiles.length === 3 || tiles.length === 4,
              'grid-cols-2 lg:grid-cols-3': tiles.length > 4,
            }"
          >
            <div
              v-for="tile in tiles"
              :key="tile.key"
              data-testid="tile"
              class="relative min-h-36 rounded-2xl overflow-hidden bg-secondary flex items-center justify-center ring-inset"
              :class="[
                tile.isScreen ? 'col-span-full row-span-2' : '',
                tile.isSpeaking && !tile.isScreen ? 'outline-3 outline-accent' : '',
              ]"
            >
              <video
                v-if="tile.video"
                v-track="tile.video"
                autoplay
                playsinline
                muted
                class="absolute inset-0 w-full h-full"
                :class="[
                  tile.isScreen ? 'object-contain' : 'object-cover',
                  tile.isMe && !tile.isScreen ? '-scale-x-100' : '',
                ]"
              />
              <img
                v-else-if="tile.photoUrl"
                :src="tile.photoUrl"
                alt=""
                class="size-20 rounded-2xl object-cover shadow-sm"
              >
              <Icon
                v-else
                name="lucide:user"
                size="40"
                class="text-muted-foreground/50"
              />
              <p
                class="absolute bottom-2 left-2 max-w-[calc(100%-1rem)] flex items-center gap-1.5 rounded-lg bg-card/90 px-2 py-1 text-xs font-black text-primary"
              >
                <Icon
                  v-if="tile.isMuted && !tile.isScreen"
                  name="lucide:mic-off"
                  size="12"
                  class="shrink-0"
                />
                <span class="truncate">
                  {{ tile.isMe ? "You" : tile.name
                  }}{{ tile.isScreen ? " (screen)" : "" }}
                </span>
              </p>
            </div>
          </div>

          <div class="shrink-0 p-4 flex justify-center gap-3">
            <Button
              size="icon"
              class="size-13 rounded-2xl"
              :class="controlClass(wantsMic)"
              :aria-pressed="wantsMic"
              aria-label="Microphone"
              @click="setMic(!wantsMic)"
            >
              <Icon
                :name="wantsMic ? 'lucide:mic' : 'lucide:mic-off'"
                size="22"
              />
            </Button>
            <Button
              size="icon"
              class="size-13 rounded-2xl"
              :class="controlClass(wantsCamera)"
              :aria-pressed="wantsCamera"
              aria-label="Camera"
              @click="setCamera(!wantsCamera)"
            >
              <Icon
                :name="wantsCamera ? 'lucide:video' : 'lucide:video-off'"
                size="22"
              />
            </Button>
            <Button
              v-if="canShare"
              size="icon"
              class="size-13 rounded-2xl"
              :class="controlClass(isSharing)"
              :aria-pressed="isSharing"
              aria-label="Share screen"
              @click="toggleShare"
            >
              <Icon name="lucide:monitor-up" size="22" />
            </Button>
            <Button
              variant="destructive"
              size="icon"
              class="size-13 rounded-2xl"
              aria-label="Leave call"
              @click="leave()"
            >
              <Icon name="lucide:phone-off" size="22" />
            </Button>
          </div>
        </template>
        <div ref="audioRef" class="hidden" />
      </div>
    </Teleport>
  </div>
</template>
