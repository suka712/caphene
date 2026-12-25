import { Server as SocketIOServer } from "socket.io";
import type { Server as HttpServer } from "http";
import { parse as parseCookie } from "cookie";
import { verifyToken } from "../auth/jwt.service.js";
import {
  verifyMatchParticipant,
  createMessage,
  markMessagesRead,
} from "./chat.services.js";
import { env } from "../../config/env.js";
import { db } from "../../db/db.js";
import { users } from "../../db/schema.js";
import { eq } from "drizzle-orm";
import { createSocketLimiter } from "../../middleware/rateLimit.js";
import { parseId } from "../../utils/parseId.js";
import { SocketEvents } from "@caphne/shared/socket-events";
import { registerClassHandlers } from "../classes/classes.socket.js";
import {
  messagesSent,
  observeOnlineUsers,
} from "../../telemetry/appMetrics.js";

let ioInstance: SocketIOServer | null = null;

// Maps userId to Set of socket IDs for online tracking
const onlineUsers = new Map<number, Set<string>>();

observeOnlineUsers(() => onlineUsers.size);

export function userIsOnline(userId: number) {
  const sockets = onlineUsers.get(userId);
  return sockets ? sockets.size > 0 : false;
}

export function getIO(): SocketIOServer {
  if (!ioInstance) throw new Error("Socket.IO not initialized");
  return ioInstance;
}

export function setupSocketIO(httpServer: HttpServer) {
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: env.clientUrl,
      credentials: true,
    },
  });

  ioInstance = io;

  io.use((socket, next) => {
    try {
      const cookieHeader = socket.handshake.headers.cookie;
      if (!cookieHeader) return next(new Error("Authentication required"));

      const cookies = parseCookie(cookieHeader);
      const token = cookies.token;
      if (!token) return next(new Error("Authentication required"));

      const payload = verifyToken(token);
      if (!payload) return next(new Error("Invalid or expired token"));

      socket.data.userId = payload.userId;
      next();
    } catch {
      next(new Error("Authentication failed"));
    }
  });

  io.on("connection", (socket) => {
    const userId: number = socket.data.userId;

    socket.join(`user:${userId}`);

    // 20 messages / 10s per socket
    const allowMessage = createSocketLimiter(20, 10_000);

    const sockets = onlineUsers.get(userId) ?? new Set();
    sockets.add(socket.id);
    onlineUsers.set(userId, sockets);

    registerClassHandlers(io, socket, userId, allowMessage);

    const fail = (message: string) =>
      socket.emit(SocketEvents.ERROR, { message });

    // Socket.IO doesn't wait for handlers, so an error that escapes one ends the
    // process for everybody. Every async handler goes through here.
    const handle = <Args extends unknown[]>(
      event: string,
      handler: (...args: Args) => Promise<unknown>,
    ) =>
      socket.on(event, async (...args: Args) => {
        try {
          await handler(...args);
        } catch (e) {
          console.error(`Error handling ${event} from user ${userId}:`, e);
          fail("Something went wrong. Try again.");
        }
      });

    // `joined` tells the client that from here on it won't miss a message.
    handle(
      SocketEvents.USER_JOINS_MATCH_ROOM,
      async (id: unknown, joined?: unknown) => {
        const matchId = parseId(id);
        if (!matchId) return fail("Invalid match ID");

        if (!(await verifyMatchParticipant(matchId, userId))) {
          return fail("Not authorized for this chat");
        }

        await socket.join(`match:${matchId}`);
        if (typeof joined === "function") joined();
      },
    );

    socket.on(SocketEvents.USER_LEAVES_MATCH_ROOM, (id: unknown) => {
      const matchId = parseId(id);
      if (matchId) socket.leave(`match:${matchId}`);
    });

    handle(SocketEvents.USER_MARKS_READ, async (id: unknown) => {
      const matchId = parseId(id);
      if (!matchId) return;
      const match = await verifyMatchParticipant(matchId, userId);
      if (!match) return;

      const readCount = await markMessagesRead(matchId, userId);
      if (readCount > 0) {
        const senderId =
          match.userId === userId ? match.matchedUserId : match.userId;
        io.to(`user:${senderId}`).emit(SocketEvents.MESSAGES_ARE_READ, {
          matchId,
        });
      }
    });

    handle(
      SocketEvents.USER_SENDS_MESSAGE,
      async (data?: { matchId?: unknown; content?: unknown } | null) => {
        if (!allowMessage()) return fail("You are sending messages too fast");

        const matchId = parseId(data?.matchId);
        const content = data?.content;
        if (!matchId || typeof content !== "string") {
          return fail("Invalid message data");
        }

        const trimmed = content.trim();
        if (!trimmed || trimmed.length > 2000) {
          return fail("Message must be 1-2000 characters");
        }

        const match = await verifyMatchParticipant(matchId, userId);
        if (!match) return fail("Not authorized for this chat");

        const message = await createMessage(matchId, userId, trimmed);
        messagesSent.add(1, { chat: "match" });
        io.to(`match:${matchId}`).emit(
          SocketEvents.MATCH_ROOM_HAS_NEW_MESSAGE,
          message,
        );

        const recipientId =
          match.userId === userId ? match.matchedUserId : match.userId;
        io.to(`user:${recipientId}`).emit(SocketEvents.USER_HAS_NEW_MESSAGE, {
          matchId,
          messageId: message.id,
          senderId: userId,
          content: trimmed,
          createdAt: message.createdAt,
        });
      },
    );

    socket.on("disconnect", () => {
      const sockets = onlineUsers.get(userId);
      if (sockets) {
        sockets.delete(socket.id);

        if (sockets.size === 0) {
          onlineUsers.delete(userId);
          db.update(users)
            .set({ lastActiveAt: new Date() })
            .where(eq(users.id, userId))
            .catch((err) =>
              console.error("Failed to update lastActiveAt:", err),
            );
        }
      }
    });
  });

  return io;
}
