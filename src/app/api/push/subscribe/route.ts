import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getPlayerIdFromRequest } from "@/lib/session";

// Saves this device's push subscription against the signed-in player. Calling
// it again for the same device is fine (it also re-points the device at the
// current player if someone else signs in on the same phone).
export async function POST(request: NextRequest) {
  const playerId = getPlayerIdFromRequest(request);
  if (!playerId) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const endpoint = body?.subscription?.endpoint;
  const p256dh = body?.subscription?.keys?.p256dh;
  const auth = body?.subscription?.keys?.auth;
  const valid =
    typeof endpoint === "string" && endpoint.startsWith("https://") && endpoint.length <= 2048 &&
    typeof p256dh === "string" && p256dh.length > 0 && p256dh.length <= 200 &&
    typeof auth === "string" && auth.length > 0 && auth.length <= 100;
  if (!valid) return NextResponse.json({ error: "That doesn't look like a valid subscription" }, { status: 400 });

  const player = await prisma.player.findUnique({ where: { id: playerId }, select: { id: true } });
  if (!player) return NextResponse.json({ error: "Unknown player" }, { status: 401 });

  const userAgent = (request.headers.get("user-agent") ?? "").slice(0, 300) || null;
  await prisma.pushSubscription.upsert({
    where: { endpoint },
    update: { playerId, p256dh, auth, userAgent, failureCount: 0 },
    create: { playerId, endpoint, p256dh, auth, userAgent },
  });
  return NextResponse.json({ ok: true });
}
