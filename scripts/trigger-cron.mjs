// Calls the app's cron endpoints. Used by the Railway cron service (and runnable by hand).
//
//   node scripts/trigger-cron.mjs auto                 whatever is due right now (UK time)
//   node scripts/trigger-cron.mjs auto --dry-run       just say what would run
//   node scripts/trigger-cron.mjs auto --at=2026-12-11T08:05:00Z --dry-run   ...as at another moment
//   node scripts/trigger-cron.mjs friday-report        one job, directly
//   (also: settle-and-pull, check-postponed, friday-reminder)
//
// Needs APP_URL and CRON_SECRET in the environment. Every endpoint is
// idempotent and checks its own timing, so running more often than strictly
// needed is safe. Exits non-zero if any job failed, so Railway marks the run
// as failed instead of silently succeeding.

import { jobsDue, ukParts } from "./cron-schedule.mjs";

const JOBS = new Set(["friday-report", "settle-and-pull", "check-postponed", "friday-reminder"]);
const args = process.argv.slice(2);
const target = args.find((a) => !a.startsWith("--"));
const dryRun = args.includes("--dry-run");
const at = args.find((a) => a.startsWith("--at="))?.slice(5);
const { APP_URL, CRON_SECRET } = process.env;

if (target !== "auto" && !JOBS.has(target)) {
  console.error(`Usage: trigger-cron.mjs <auto|${[...JOBS].join("|")}> [--dry-run] [--at=ISO]`);
  process.exit(2);
}
if (!dryRun && (!APP_URL || !CRON_SECRET)) {
  console.error("APP_URL and CRON_SECRET must be set");
  process.exit(2);
}

// Returns true if the job got a successful (2xx) answer.
async function callJob(job, attempts) {
  const url = `${APP_URL.replace(/\/+$/, "")}/api/cron/${job}`;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${CRON_SECRET}` },
        signal: AbortSignal.timeout(10 * 60 * 1000), // the Tuesday job takes a few minutes
      });
      console.log(`${job} attempt ${attempt}: HTTP ${res.status} ${await res.text()}`);
      if (res.ok) return true;
    } catch (err) {
      console.error(`${job} attempt ${attempt} failed:`, err);
    }
    if (attempt < attempts) await new Promise((r) => setTimeout(r, 15_000));
  }
  return false;
}

if (target === "auto") {
  const now = at ? new Date(at) : new Date();
  if (Number.isNaN(now.getTime())) {
    console.error(`Bad --at value: ${at}`);
    process.exit(2);
  }
  const { weekday, hour } = ukParts(now);
  const jobs = jobsDue(now);
  console.log(`${now.toISOString()} (UK weekday ${weekday}, hour ${hour}): ${jobs.length ? "due: " + jobs.join(", ") : "nothing due"}`);
  if (dryRun || jobs.length === 0) process.exit(0);

  // Run them all even if one fails, then report the failures.
  const failed = [];
  for (const job of jobs) if (!(await callJob(job, 2))) failed.push(job);
  if (failed.length) {
    console.error(`FAILED: ${failed.join(", ")}`);
    process.exit(1);
  }
  process.exit(0);
}

process.exit((await callJob(target, 3)) ? 0 : 1);
