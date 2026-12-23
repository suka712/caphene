import { toast } from "vue-sonner";
import { SocketEvents } from "@caphne/shared/socket-events";

type MessageData = {
  matchId: number;
  messageId: number;
  senderId: number;
  content: string;
  createdAt: string;
};

type CallData = {
  kind: "class" | "match";
  id: number;
  caller: string;
  className: string | null;
};

const unreadCounts = ref<Map<number, number>>(new Map());
// Leaving the app's pages closes the socket, and coming back opens a new one.
let attachedTo: unknown = null;

export const useChatNotifications = () => {
  const { getSocket } = useSocket();
  const { profile } = useProfile();
  const route = useRoute();

  const initUnreadCounts = (
    matches: { matchId: number; unreadCount: number }[],
  ) => {
    const map = new Map<number, number>();
    for (const m of matches) {
      if (m.unreadCount > 0) map.set(m.matchId, m.unreadCount);
    }
    unreadCounts.value = map;
  };

  const showBrowserNotification = (title: string, body: string) => {
    new Notification(title, { body, icon: "/favicon.ico" });
  };

  const showToast = (data: MessageData) => {
    toast.info("New message", {
      description:
        data.content.length > 50
          ? data.content.slice(0, 50) + "..."
          : data.content,
      action: {
        label: "View",
        onClick: () => navigateTo(`/chat/${data.matchId}`),
      },
    });
  };

  const requestBrowserPermission = async () => {
    if ("Notification" in window && Notification.permission === "default") {
      await Notification.requestPermission();
    }
  };

  const attachListeners = () => {
    const socket = getSocket();
    if (!socket || socket === attachedTo) return;

    socket.on(SocketEvents.USER_HAS_NEW_MESSAGE, (messageData: MessageData) => {
      const notificationsEnabled = profile.value?.notificationsEnabled !== false;

      if (notificationsEnabled && route.path !== `/chat/${messageData.matchId}`) {
        showToast(messageData);
      }

      if (
        notificationsEnabled &&
        "Notification" in window &&
        Notification.permission === "granted" &&
        document.hidden
      ) {
        showBrowserNotification("New message", messageData.content);
      }

      const current = unreadCounts.value.get(messageData.matchId) || 0;
      unreadCounts.value.set(messageData.matchId, current + 1);
      unreadCounts.value = new Map(unreadCounts.value);
    });

    socket.on(SocketEvents.CALL_STARTED, (call: CallData) => {
      if (profile.value?.notificationsEnabled === false) return;
      const title = call.className
        ? `${call.caller} started a call in ${call.className}`
        : `${call.caller} is calling you`;

      toast.info(title, {
        duration: 30_000,
        action: {
          label: "Join",
          onClick: () => navigateTo(`/call/${call.kind}/${call.id}`),
        },
      });
      if (
        "Notification" in window &&
        Notification.permission === "granted" &&
        document.hidden
      ) {
        showBrowserNotification(title, "Open Caphene to join");
      }
    });

    attachedTo = socket;
  };

  const clearUnread = (matchId: number) => {
    unreadCounts.value.delete(matchId);
    unreadCounts.value = new Map(unreadCounts.value);
  };

  const getUnreadCount = (matchId: number) => {
    return unreadCounts.value.get(matchId) || 0;
  };

  return {
    attachListeners,
    requestBrowserPermission,
    clearUnread,
    initUnreadCounts,
    getUnreadCount,
    unreadCounts: readonly(unreadCounts),
  };
};
