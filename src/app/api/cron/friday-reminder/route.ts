import { NextRequest, NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/cronAuth";
import { sendFridayReminders } from "@/lib/fridayReminder";

// Triggered several times on Friday morning (by the Railway cron service via
// scripts/trigger-cron.mjs auto — see plan section 6e — with
// .github/workflows/friday-reminder.yml as a backup). Sends the 8am reminders once, at
// the first trigger at or after 8am UK time; every other call is a no-op.
export async function POST(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await sendFridayReminders();
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error("friday-reminder failed:", err);
    return NextResponse.json({ error: "Job failed", detail: String(err) }, { status: 500 });
  }
}
