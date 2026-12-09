"use client";

import { useEffect, useState } from "react";
import NotificationView, { type NotificationMode } from "./NotificationView";

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function saveToServer(subscription: PushSubscription) {
  const res = await fetch("/api/push/subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscription: subscription.toJSON() }),
  });
  if (!res.ok) throw new Error("Couldn't save your reminder settings");
}

// The "Friday reminders" panel on the menu: works out what this device can
// do, and lets the player turn the 8am Friday notification on or off.
export default function NotificationSettings() {
  const [mode, setMode] = useState<NotificationMode>("loading");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function detect() {
      const ua = navigator.userAgent;
      // iPads can report themselves as Macs, hence the touch check.
      const isIOS = /iPad|iPhone|iPod/.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
      const standalone =
        (navigator as Navigator & { standalone?: boolean }).standalone === true ||
        window.matchMedia("(display-mode: standalone)").matches;
      const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

      let next: NotificationMode;
      if (isIOS && !standalone) {
        next = "ios-install"; // Safari tabs on iPhone can't do push at all until added to the Home Screen
      } else if (!supported) {
        next = isIOS ? "ios-too-old" : "unsupported";
      } else if (Notification.permission === "denied") {
        next = "denied";
      } else {
        try {
          const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
          const existing = await registration.pushManager.getSubscription();
          if (existing && Notification.permission === "granted") {
            // Re-save quietly: keeps the device attached to whoever is signed in now.
            await saveToServer(existing).catch(() => undefined);
            next = "on";
          } else {
            next = "off";
          }
        } catch {
          next = "unsupported";
        }
      }
      if (!cancelled) setMode(next);
    }
    void detect();
    return () => {
      cancelled = true;
    };
  }, []);

  async function enable() {
    setBusy(true);
    setMessage(null);
    try {
      // Must be the first thing that happens after the tap, or iPhones refuse to show the prompt.
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setMode(permission === "denied" ? "denied" : "off");
        return;
      }
      const registration = await navigator.serviceWorker.ready;
      const keyRes = await fetch("/api/push/key");
      if (!keyRes.ok) throw new Error("Notifications aren't set up on the server yet");
      const { publicKey } = (await keyRes.json()) as { publicKey: string };
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
      await saveToServer(subscription);
      setMode("on");
      setMessage({ kind: "ok", text: "Done. Tap “Send me a test” to see what it looks like." });
    } catch (err) {
      setMessage({ kind: "error", text: `Couldn't turn on reminders. ${(err as Error).message}` });
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    setBusy(true);
    setMessage(null);
    try {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await fetch("/api/push/unsubscribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: subscription.endpoint }),
        });
        await subscription.unsubscribe();
      }
      setMode("off");
    } catch (err) {
      setMessage({ kind: "error", text: `Couldn't turn off reminders. ${(err as Error).message}` });
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/push/test", { method: "POST" });
      const body = await res.json().catch(() => ({}));
      setMessage(
        res.ok
          ? { kind: "ok", text: "Sent. It should appear in a few seconds." }
          : { kind: "error", text: body.error ?? "Couldn't send the test." }
      );
    } finally {
      setBusy(false);
    }
  }

  return <NotificationView mode={mode} busy={busy} message={message} onEnable={enable} onDisable={disable} onTest={sendTest} />;
}
