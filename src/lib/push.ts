import { sendNotification, setVapidDetails } from "web-push";
import { prisma } from "@/lib/db";

export type PushPayload = { title: string; body: string; url?: string; tag?: string };

export type StoredSubscription = { id: number; endpoint: string; p256dh: string; auth: string };

// How one delivery attempt ended. "gone" means the browser's push service says
// the address no longer exists (app uninstalled, permission revoked, expired),
// so the stored subscription should be deleted.
export type SendOutcome = "sent" | "gone" | "failed";

// What actually talks to the push service. Injectable so tests can run the
// whole job without sending anything.
export type SendFn = (
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
  options: { TTL: number; urgency: "normal" | "high"; topic?: string }
) => Promise<unknown>;

let configured = false;

export function vapidPublicKey(): string | null {
  return process.env.VAPID_PUBLIC_KEY?.trim() || null;
}

function ensureConfigured() {
  if (configured) return;
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim();
  if (!publicKey || !privateKey || !subject) {
    throw new Error("Push notifications are not configured: set VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT");
  }
  setVapidDetails(subject, publicKey, privateKey);
  configured = true;
}

export const defaultSend: SendFn = async (subscription, payload, options) => {
  ensureConfigured();
  return sendNotification(subscription, payload, options);
};

const MAX_FAILURES_BEFORE_DELETE = 5;

function outcomeFor(err: unknown): SendOutcome {
  const status = (err as { statusCode?: unknown } | null)?.statusCode;
  return status === 404 || status === 410 ? "gone" : "failed";
}

// Sends one message to one stored subscription and keeps the record tidy:
// stamps lastSentAt on success, deletes it when the address is gone, and
// deletes it after repeated failures so dead phones don't pile up.
export async function pushToSubscription(
  sub: StoredSubscription,
  payload: PushPayload,
  options: { ttlSeconds: number; urgency?: "normal" | "high" },
  send: SendFn = defaultSend
): Promise<SendOutcome> {
  let outcome: SendOutcome;
  try {
    await send({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(payload), {
      TTL: Math.max(0, Math.floor(options.ttlSeconds)),
      urgency: options.urgency ?? "normal",
      topic: payload.tag,
    });
    outcome = "sent";
  } catch (err) {
    outcome = outcomeFor(err);
    if (outcome === "failed") console.error("push failed for subscription", sub.id, (err as Error)?.message);
  }

  if (outcome === "sent") {
    await prisma.pushSubscription.update({ where: { id: sub.id }, data: { lastSentAt: new Date(), failureCount: 0 } });
  } else if (outcome === "gone") {
    await prisma.pushSubscription.deleteMany({ where: { id: sub.id } });
  } else {
    const updated = await prisma.pushSubscription.update({ where: { id: sub.id }, data: { failureCount: { increment: 1 } } });
    if (updated.failureCount >= MAX_FAILURES_BEFORE_DELETE) await prisma.pushSubscription.deleteMany({ where: { id: sub.id } });
  }
  return outcome;
}

// Sends to every device a player has registered. Returns how many got it.
export async function pushToPlayer(
  playerId: number,
  payload: PushPayload,
  options: { ttlSeconds: number; urgency?: "normal" | "high" },
  send: SendFn = defaultSend
): Promise<{ devices: number; sent: number }> {
  const subs = await prisma.pushSubscription.findMany({ where: { playerId } });
  let sent = 0;
  for (const sub of subs) {
    if ((await pushToSubscription(sub, payload, options, send)) === "sent") sent++;
  }
  return { devices: subs.length, sent };
}
