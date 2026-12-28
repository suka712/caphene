import { createHash } from "node:crypto";
import jwt from "jsonwebtoken";
import { env } from "../../config/env.js";
import { redis } from "../../db/redis.js";

// Video for everyone in one room gets heavy past this, for phones especially.
export const MAX_IN_CALL = 12;

// Calls run on LiveKit, which carries the audio and video. Our server only
// decides who may enter which room, by signing short-lived tokens, and LiveKit
// tells it who comes and goes. It never contacts LiveKit itself: the hosted
// service is IPv4 only, and the live server has no IPv4 internet.
export const callsEnabled = Boolean(
  env.livekitUrl && env.livekitApiKey && env.livekitApiSecret,
);

// Lets one person join one room. Once they're in, LiveKit renews it for them.
export const createCallToken = (
  room: string,
  person: { userId: number; name: string; photoUrl: string | null },
) =>
  jwt.sign(
    {
      name: person.name,
      metadata: JSON.stringify({ photoUrl: person.photoUrl }),
      video: {
        room,
        roomJoin: true,
        canPublish: true,
        canSubscribe: true,
        canPublishData: false,
      },
      roomConfig: { maxParticipants: MAX_IN_CALL },
    },
    env.livekitApiSecret!,
    {
      issuer: env.livekitApiKey!,
      subject: String(person.userId),
      expiresIn: "5m",
    },
  );

export type CallEvent = {
  event: string;
  room?: { name: string };
  participant?: { sid: string; identity: string; name?: string };
};

// LiveKit signs a hash of the body with our secret. Null if this isn't from it.
export const readCallEvent = (
  body: unknown,
  signature = "",
): CallEvent | null => {
  if (!callsEnabled || !Buffer.isBuffer(body)) return null;
  try {
    const claims = jwt.verify(signature, env.livekitApiSecret!, {
      issuer: env.livekitApiKey!,
      algorithms: ["HS256"],
    }) as jwt.JwtPayload;
    const hash = createHash("sha256").update(body).digest("base64");
    return claims.sha256 === hash ? JSON.parse(body.toString()) : null;
  } catch {
    return null;
  }
};

type PersonInCall = { userId: number; name: string };

const callKey = (room: string) => `call:${room}`;

// LiveKit may give up on delivering an event. If that leaves someone behind,
// they're forgotten when the room closes, or after this long at the latest.
const FORGET_AFTER_SECONDS = 12 * 60 * 60;

// Kept by connection, not by person: someone who rejoins from another tab
// arrives before or after their old connection leaves.
export const recordCallEvent = async ({
  event,
  room,
  participant,
}: CallEvent) => {
  if (!room) return;
  const key = callKey(room.name);

  if (event === "room_started" || event === "room_finished") {
    await redis.del(key);
  } else if (event === "participant_joined" && participant) {
    const person: PersonInCall = {
      userId: Number(participant.identity),
      name: participant.name ?? "",
    };
    await redis
      .multi()
      .hSet(key, participant.sid, JSON.stringify(person))
      .expire(key, FORGET_AFTER_SECONDS)
      .exec();
  } else if (event === "participant_left" && participant) {
    await redis.hDel(key, participant.sid);
  }
};

export const getPeopleInCall = async (
  room: string,
): Promise<PersonInCall[]> => {
  const connections = Object.values(await redis.hGetAll(callKey(room))).map(
    (person) => JSON.parse(person) as PersonInCall,
  );
  return [...new Map(connections.map((p) => [p.userId, p])).values()];
};
