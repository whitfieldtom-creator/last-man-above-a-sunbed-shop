// Which scheduled jobs are due at a given moment, in UK time. Kept separate
// from trigger-cron.mjs so it can be tested without calling anything.
//
// One Railway cron service runs `trigger-cron.mjs auto` every hour on the
// relevant days (UTC schedule `5 6-20 * * 2,4,5,6`); this decides what each run
// should do. Every job is idempotent and guards its own timing on the server,
// so a run that does a little too much is harmless — the hour rules here just
// avoid pointless work (e.g. re-reading every fixture from the API each hour).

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

  // Tuesday: settle last week and pull the next. First thing, then two catch-ups in case it failed.
  if (weekday === 2 && [7, 12, 17].includes(hour)) jobs.push("settle-and-pull");

  // Thursday evening: first look for postponed Predictor games, while players can still re-pick.
  if (weekday === 4 && hour === 17) jobs.push("check-postponed");

  if (weekday === 5) {
    jobs.push("friday-reminder"); // sends once, at the first run at/after 8am UK; no-op otherwise
    if (hour === 8 || hour === 10) jobs.push("check-postponed"); // final looks before the 12:00 deadline
    jobs.push("friday-report"); // no-op until the deadline has passed, then sends once
  }

  // Saturday: catch-up in case the Friday report never went out.
  if (weekday === 6) jobs.push("friday-report");

  return jobs;
}
