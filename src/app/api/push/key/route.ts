import { NextResponse } from "next/server";
import { vapidPublicKey } from "@/lib/push";

// The browser needs this public key to subscribe. It's public by design (the
// private half never leaves the server), and serving it at runtime means it
// doesn't have to be baked in at build time.
export async function GET() {
  const publicKey = vapidPublicKey();
  if (!publicKey) return NextResponse.json({ error: "Notifications are not set up on the server yet" }, { status: 503 });
  return NextResponse.json({ publicKey });
}
