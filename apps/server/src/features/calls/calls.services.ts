import jwt from "jsonwebtoken";
import { env } from "../../config/env.js";

// Video for everyone in one room gets heavy past this, for phones especially.
export const MAX_IN_CALL = 12;

// Calls run on LiveKit, which carries the audio and video. Our server only
// decides who may enter which room, by signing short-lived tokens.
export const callsEnabled = Boolean(
  env.livekitUrl && env.livekitApiKey && env.livekitApiSecret,
);

const sign = (claims: object, subject?: string) =>
  jwt.sign(claims, env.livekitApiSecret!, {
    issuer: env.livekitApiKey!,
    expiresIn: "5m",
    ...(subject ? { subject } : {}),
  });

// Lets one person join one room. Once they're in, LiveKit renews it for them.
export const createCallToken = (
  room: string,
  person: { userId: number; name: string; photoUrl: string | null },
) =>
  sign(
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
    },
    String(person.userId),
  );

const callLiveKit = async (method: string, room: string, body: object) => {
  const base = env.livekitUrl!.replace(/^ws/, "http").replace(/\/$/, "");
  const res = await fetch(`${base}/twirp/livekit.RoomService/${method}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${sign({ video: { room, roomAdmin: true } })}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ room, ...body }),
    signal: AbortSignal.timeout(5000),
  });
  // LiveKit answers 404 when nobody has opened the room.
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`LiveKit ${method} answered ${res.status}`);
  return res.json();
};

export const getPeopleInCall = async (
  room: string,
): Promise<{ userId: number; name: string }[]> => {
  const found = (await callLiveKit("ListParticipants", room, {})) as {
    participants?: { identity: string; name?: string }[];
  } | null;

  return (found?.participants ?? []).map((p) => ({
    userId: Number(p.identity),
    name: p.name ?? "",
  }));
};

// For someone who just lost access to the room. Not worth failing over.
export const dropFromCall = async (room: string, userId: number) => {
  if (!callsEnabled) return;
  try {
    await callLiveKit("RemoveParticipant", room, { identity: String(userId) });
  } catch (e) {
    console.error(`Error removing user ${userId} from call ${room}:`, e);
  }
};
