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

// Values pasted into Railway often arrive with a stray "NAME=" in front (the
// whole line copied into the value box), surrounding quotes or spaces, any of
// which make the key invalid. Strip them rather than failing.
export function cleanEnvValue(name: string, raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let value = raw.trim();
  if (value.startsWith(`${name}=`)) value = value.slice(name.length + 1).trim();
  value = value.replace(/^["']+|["']+$/g, "").trim();
  return value || undefined;
}

export function vapidPublicKey(): string | null {
  return cleanEnvValue("VAPID_PUBLIC_KEY", process.env.VAPID_PUBLIC_KEY) ?? null;
}

function ensureConfigured() {
  if (configured) return;
  const publicKey = cleanEnvValue("VAPID_PUBLIC_KEY", process.env.VAPID_PUBLIC_KEY);
  const privateKey = cleanEnvValue("VAPID_PRIVATE_KEY", process.env.VAPID_PRIVATE_KEY);
  const subject = cleanEnvValue("VAPID_SUBJECT", process.env.VAPID_SUBJECT);
  const missing = [
    !publicKey && "VAPID_PUBLIC_KEY",
    !privateKey && "VAPID_PRIVATE_KEY",
    !subject && "VAPID_SUBJECT",
  ].filter(Boolean);
  if (missing.length > 0) {
    throw new Error(`The server is missing: ${missing.join(", ")}`);
  }
  setVapidDetails(subject!, publicKey!, privateKey!);
  configured = true;
}

export const defaultSend: SendFn = async (subscription, payload, options) => {
  ensureConfigured();
  return sendNotification(subscription, payload, options);
};

const MAX_FAILURES_BEFORE_DELETE = 5;

// A short, secret-free description of why a send failed, for the "Send me a
// test" button. Library validation errors (bad key format, bad subject) and
// our own "missing variable" error are safe to show; for a rejection by the
// phone's push service we give the status code.
export function describeFailure(err: unknown): string {
  const status = (err as { statusCode?: unknown } | null)?.statusCode;
  if (typeof status === "number") return `the phone's notification service answered ${status}`;
  return (err as Error | null)?.message?.slice(0, 160) || "unknown error";
}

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
  options: { ttlSeconds: number; urgency?: "normal" | "high"; onError?: (reason: string) => void },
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
    options.onError?.(describeFailure(err));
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
): Promise<{ devices: number; sent: number; reasons: string[] }> {
  const subs = await prisma.pushSubscription.findMany({ where: { playerId } });
  let sent = 0;
  const reasons: string[] = [];
  for (const sub of subs) {
    const outcome = await pushToSubscription(sub, payload, { ...options, onError: (r) => reasons.push(r) }, send);
    if (outcome === "sent") sent++;
  }
  return { devices: subs.length, sent, reasons };
}
