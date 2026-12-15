// Which scheduled jobs are due at a given moment, in UK time. Kept separate
// from trigger-cron.mjs so it can be tested without calling anything.
//
// One Railway cron service runs `trigger-cron.mjs auto` every hour, every day
// (UTC schedule `5 6-20 * * *`); this decides what each run should do. Every
// job is idempotent and guards its own timing on the server, so a run that does
// a little too much is harmless — the rules here just avoid pointless work
// (e.g. re-reading every fixture from the API each hour).
//
// Picks don't always close on a Friday any more (Christmas has rounds that close
// on a Tuesday), so nothing below is tied to Friday: the reminder, report and
// postponement check run every day and decide for themselves whether a deadline
// is near or has just passed. See src/lib/gameWindows.ts.

const DAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function ukParts(date) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "short", hour: "2-digit", hourCycle: "h23" }).formatToParts(date);
  return {
    weekday: DAYS[parts.find((p) => p.type === "weekday").value],
    hour: Number(parts.find((p) => p.type === "hour").value),
  };
}

export function jobsDue(date) {
  const { weekday, hour } = ukParts(date);
  const jobs = [];

  // Settle the round that has finished and open the next. Tuesday is the usual
  // day; Monday and Thursday are for the Christmas rounds, which end on a Sunday
  // and a Wednesday. Three tries a day, the later two as catch-ups. On a day with
  // nothing to settle this does next to nothing.
  if ([1, 2, 4].includes(weekday) && [7, 12, 17].includes(hour)) jobs.push("settle-and-pull");

  jobs.push("friday-reminder"); // sends once, at the first run at/after 8am UK on a deadline day; no-op otherwise

  // Look for postponed Predictor games while players can still re-pick: morning, mid-morning and evening.
  if ([8, 10, 17].includes(hour)) jobs.push("check-postponed");

  jobs.push("friday-report"); // no-op until a deadline has passed, then sends that week's report once

  return jobs;
}
