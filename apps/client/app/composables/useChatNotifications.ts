import { toast } from "vue-sonner";
import { SocketEvents } from "@caphne/shared/socket-events";
import type { ClassMessage } from "~/types/class";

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

type SessionData = {
  classId: number;
  className: string;
  title: string;
  startsAt: string;
};

const unreadCounts = ref<Map<number, number>>(new Map());
// Leaving the app's pages closes the socket, and coming back opens a new one.
let attachedTo: unknown = null;

export const useChatNotifications = () => {
  const { getSocket } = useSocket();
  const { profile } = useProfile();
  const { authUser } = useAuth();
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

  const notificationsAreOn = () => profile.value?.notificationsEnabled !== false;

  const showBrowserNotification = (title: string, body: string, tag?: string) => {
    if (
      "Notification" in window &&
      Notification.permission === "granted" &&
      document.hidden
    ) {
      new Notification(title, { body, icon: "/favicon.ico", tag });
    }
  };

  // Nothing pops up for the page that's already open. A newer one about the same
  // page replaces the last, so a busy class can't fill the screen.
  const notify = (page: string, title: string, body: string, tab?: string) => {
    if (!notificationsAreOn()) return;
    if (route.path !== page) {
      toast.info(title, {
        id: page,
        description: body.length > 50 ? body.slice(0, 50) + "..." : body,
        action: {
          label: "View",
          onClick: () => navigateTo({ path: page, query: tab ? { tab } : {} }),
        },
      });
    }
    showBrowserNotification(title, body, page);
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
      notify(`/chat/${messageData.matchId}`, "New message", messageData.content);

      const current = unreadCounts.value.get(messageData.matchId) || 0;
      unreadCounts.value.set(messageData.matchId, current + 1);
      unreadCounts.value = new Map(unreadCounts.value);
      forgetPage(CHAT_LIST);
    });

    socket.on(
      SocketEvents.CLASS_HAS_NEW_MESSAGE,
      (message: ClassMessage & { className: string }) => {
        if (message.senderId === authUser.value?.id) return;
        notify(
          `/classes/${message.classId}`,
          `${message.senderName} in ${message.className}`,
          message.content,
        );
      },
    );

    socket.on(SocketEvents.CLASS_SESSION_PLANNED, (session: SessionData) => {
      notify(
        `/classes/${session.classId}`,
        `New session in ${session.className}`,
        `${formatSessionStart(session.startsAt)}: ${session.title}`,
        "sessions",
      );
    });

    socket.on(SocketEvents.CALL_STARTED, (call: CallData) => {
      if (!notificationsAreOn()) return;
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
      showBrowserNotification(title, "Open Caphene to join");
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
