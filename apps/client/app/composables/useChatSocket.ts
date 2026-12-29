import { toast } from "vue-sonner";
import { SocketEvents } from "@caphne/shared/socket-events";
import type { ChatMessage } from "~/types/chat";

export const useChatSocket = (
  matchId: number,
  messages: Ref<ChatMessage[]>,
  currentUserId: ComputedRef<number | undefined>,
  scrollToBottom: () => void,
  loadLatest: () => Promise<void>,
) => {
  const { getSocket, isConnected } = useSocket();
  const { clearUnread } = useChatNotifications();

  // Messages only arrive while in the room, so join first, then load whatever
  // came before that, and only then call the chat read.
  const enterRoom = () => {
    const socket = getSocket();
    if (!socket) return;
    socket
      .timeout(5000)
      .emit(SocketEvents.USER_JOINS_MATCH_ROOM, matchId, async () => {
        try {
          await loadLatest();
        } catch {
          return; // still unread, and tried again on the next connection
        }
        if (!document.hidden) socket.emit(SocketEvents.USER_MARKS_READ, matchId);
      });
  };

  const setupListeners = () => {
    const socket = getSocket();
    if (!socket) return;

    socket.on("connect", enterRoom);
    if (socket.connected) enterRoom();
    clearUnread(matchId);

    socket.on(SocketEvents.MATCH_ROOM_HAS_NEW_MESSAGE, (msg: ChatMessage) => {
      if (messages.value.some((m) => m.id === msg.id)) return;
      messages.value.push(msg);
      scrollToBottom();
      if (msg.senderId !== currentUserId.value) {
        socket.emit(SocketEvents.USER_MARKS_READ, matchId);
      }
    });

    socket.on(SocketEvents.ERROR, (err: { message: string }) => {
      toast.error(err.message);
    });

    document.addEventListener("visibilitychange", handleVisibilityChange);
  };

  const sendMessage = (content: string) => {
    const socket = getSocket();
    if (!socket) return;
    socket.emit(SocketEvents.USER_SENDS_MESSAGE, { matchId, content });
    forgetPage(CHAT_LIST);
  };

  const handleVisibilityChange = () => {
    if (!document.hidden) {
      const s = getSocket();
      if (s) s.emit(SocketEvents.USER_MARKS_READ, matchId);
    }
  };

  const cleanup = () => {
    const socket = getSocket();
    if (socket) {
      socket.emit(SocketEvents.USER_LEAVES_MATCH_ROOM, matchId);
      socket.off(SocketEvents.MATCH_ROOM_HAS_NEW_MESSAGE);
      socket.off(SocketEvents.ERROR);
      // Only this handler: useSocket's own one keeps isConnected up to date.
      socket.off("connect", enterRoom);
    }
    document.removeEventListener("visibilitychange", handleVisibilityChange);
  };

  return {
    isConnected,
    setupListeners,
    sendMessage,
    cleanup,
  };
};
