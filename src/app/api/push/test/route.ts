import { NextRequest, NextResponse } from "next/server";
import { getPlayerIdFromRequest } from "@/lib/session";
import { pushToPlayer } from "@/lib/push";

// "Send me a test" — a notification to the signed-in player's own devices, so
// they can see it works before relying on it on Friday.
export async function POST(request: NextRequest) {
  const playerId = getPlayerIdFromRequest(request);
  if (!playerId) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  try {
    const { devices, sent, reasons } = await pushToPlayer(
      playerId,
      {
        title: "Test notification",
        body: "That's what your Friday reminder will look like.",
        url: "/menu",
        tag: "test",
      },
      { ttlSeconds: 300 }
    );
    if (devices === 0) return NextResponse.json({ error: "No device is set up for notifications yet" }, { status: 404 });
    if (sent === 0) {
      const why = reasons[0] ? ": " + reasons[0] : "";
      return NextResponse.json({ error: `Couldn't deliver it${why}.` }, { status: 502 });
    }
    return NextResponse.json({ ok: true, sent });
  } catch (err) {
    console.error("push test failed:", err);
    return NextResponse.json({ error: "Notifications aren't set up on the server yet" }, { status: 503 });
  }
}
