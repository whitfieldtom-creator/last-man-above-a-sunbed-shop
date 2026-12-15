"use client";

// What the "Pick reminders" panel shows in each situation. Pure display —
// the detection and the subscribing live in NotificationSettings — so every
// state can be looked at on its own.
export type NotificationMode =
  | "loading"
  | "off" // supported, not turned on yet
  | "on"
  | "denied" // the player (or their browser) blocked notifications
  | "ios-install" // iPhone/iPad in Safari: must be added to the Home Screen first
  | "ios-too-old"
  | "unsupported";

export default function NotificationView({
  mode,
  busy,
  busyLabel,
  message,
  onEnable,
  onDisable,
  onTest,
}: {
  mode: NotificationMode;
  busy: boolean;
  // What the app is doing right now while busy, e.g. "Registering this device…".
  busyLabel?: string;
  message: { kind: "ok" | "error"; text: string } | null;
  onEnable: () => void;
  onDisable: () => void;
  onTest: () => void;
}) {
  return (
    <section style={{ marginBottom: "1.5rem" }}>
      <p className="eyebrow">Pick reminders</p>
      <div className="panel stack">
        {mode === "loading" && <p className="text-muted" style={{ margin: 0 }}>Checking your device…</p>}

        {mode === "off" && (
          <>
            <p style={{ margin: 0 }}>
              Get a notification on your phone at 8am on the day picks close (usually Friday) if you haven&apos;t made your picks yet. If you&apos;re
              all done, you won&apos;t hear from us.
            </p>
            <button type="button" className="btn btn-primary" onClick={onEnable} disabled={busy}>
              {busy ? (busyLabel ?? "Turning on…") : "Turn on pick reminders"}
            </button>
          </>
        )}

        {mode === "on" && (
          <>
            <p style={{ margin: 0, color: "var(--accent-green)" }}>
              Pick reminders are on for this device. You&apos;ll get one at 8am on the day picks close if you still have picks to make.
            </p>
            <div className="row" style={{ flexWrap: "wrap" }}>
              <button type="button" className="btn" onClick={onTest} disabled={busy}>
                Send me a test
              </button>
              <button type="button" className="link-btn" onClick={onDisable} disabled={busy}>
                Turn off
              </button>
            </div>
          </>
        )}

        {mode === "denied" && (
          <p style={{ margin: 0 }}>
            Notifications are blocked for this site on your device. To turn them on, allow notifications for this site
            in your browser or phone settings, then come back to this page.
          </p>
        )}

        {mode === "ios-install" && (
          <>
            <p style={{ margin: 0 }}>
              <strong>On an iPhone, notifications only work once the game is on your Home Screen.</strong> It takes
              about 30 seconds:
            </p>
            <ol className="notify-steps">
              <li>
                Open this page in <strong>Safari</strong> (if you&apos;re in another browser, copy the address across).
              </li>
              <li>
                Tap the <strong>Share</strong> button — the square with an arrow pointing up — at the bottom of the screen.
              </li>
              <li>
                Scroll down and tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.
              </li>
              <li>
                Open the game from its <strong>new icon on your Home Screen</strong> (not from Safari).
              </li>
              <li>
                Choose your name and enter your passcode again, then tap <strong>Turn on pick reminders</strong> on
                this menu.
              </li>
            </ol>
            <p className="text-faint" style={{ margin: 0 }}>
              The Home Screen version keeps its own sign-in, which is why you need to choose your name once more.
            </p>
          </>
        )}

        {mode === "ios-too-old" && (
          <p style={{ margin: 0 }}>
            Your iPhone&apos;s software is too old for notifications from the Home Screen. They need iOS 16.4 or newer
            (Settings, General, Software Update).
          </p>
        )}

        {mode === "unsupported" && (
          <p style={{ margin: 0 }}>
            This browser can&apos;t show notifications from websites. On Android, use Chrome; on a computer, Chrome, Edge,
            Firefox or Safari.
          </p>
        )}

        {message && (
          <p role="status" className={message.kind === "error" ? "text-danger" : undefined} style={{ margin: 0, color: message.kind === "ok" ? "var(--accent-green)" : undefined }}>
            {message.text}
          </p>
        )}
      </div>
    </section>
  );
}
