import { NextRequest, NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/cronAuth";
import { checkPostponementsBeforeDeadline } from "@/lib/predictorFixtures";

// Run a few times on Thursday and Friday morning, before the pick deadline
// (see railway.check-postponed.json and .github/workflows/check-postponed.yml).
// Swaps any postponed Predictor game for a fresh one while players can still
// predict it. Idempotent; does nothing after the deadline.
export async function POST(request: NextRequest) {
  if (!isAuthorizedCronRequest(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await checkPostponementsBeforeDeadline();
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error("check-postponed failed:", err);
    return NextResponse.json({ error: "Job failed", detail: String(err) }, { status: 500 });
  }
}
