import type { Server, Socket } from "socket.io";
import { SocketEvents } from "@caphne/shared/socket-events";
import { messagesSent } from "../../telemetry/appMetrics.js";
import { parseId } from "../../utils/parseId.js";
import {
  createClassMessage,
  getMembership,
  getMyClassIds,
  markClassRead,
} from "./classes.services.js";

export const classRoom = (classId: number) => `class:${classId}`;

// Every socket sits in the rooms of all its user's classes, so the client never
// has to join or rejoin one. The routes move sockets when membership changes.
export const registerClassHandlers = (
  io: Server,
  socket: Socket,
  userId: number,
  allowMessage: () => boolean,
) => {
  getMyClassIds(userId)
    .then((ids) => socket.join(ids.map(classRoom)))
    .catch((e) => console.error(`Error joining rooms for user ${userId}:`, e));

  const fail = (message: string) => socket.emit(SocketEvents.ERROR, { message });

  socket.on(
    SocketEvents.USER_SENDS_CLASS_MESSAGE,
    async (data: { classId: number; content: string }) => {
      const { classId, content } = data ?? {};
      if (!parseId(classId) || typeof content !== "string") {
        return fail("Invalid message data");
      }
      if (!allowMessage()) return fail("You are sending messages too fast");

      const trimmed = content.trim();
      if (!trimmed || trimmed.length > 2000) {
        return fail("Message must be 1-2000 characters");
      }

      try {
        if (!(await getMembership(classId, userId))) {
          return fail("You're not in this class");
        }
        const message = await createClassMessage(classId, userId, trimmed);
        messagesSent.add(1, { chat: "class" });
        io.to(classRoom(classId)).emit(
          SocketEvents.CLASS_HAS_NEW_MESSAGE,
          message,
        );
      } catch (e) {
        console.error(`Error sending to class ${classId}:`, e);
        fail("Couldn't send your message. Try again.");
      }
    },
  );

  socket.on(SocketEvents.USER_MARKS_CLASS_READ, async (classId: number) => {
    if (!parseId(classId)) return;
    try {
      await markClassRead(classId, userId);
    } catch (e) {
      console.error(`Error marking class ${classId} read:`, e);
    }
  });
};
