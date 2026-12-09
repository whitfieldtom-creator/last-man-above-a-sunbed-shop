// The rules for the Friday-morning reminder, kept free of the database and of
// web-push so they can be tested on their own.

const LONDON = "Europe/London";

function londonParts(date: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: LONDON,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return { year: get("year"), month: get("month"), day: get("day"), hour: Number(get("hour")), minute: Number(get("minute")) };
}

// Calendar date in UK time, e.g. "2026-12-11".
export function ukDate(date: Date): string {
  const p = londonParts(date);
  return `${p.year}-${p.month}-${p.day}`;
}

export function ukHour(date: Date): number {
  return londonParts(date).hour;
}

// "12pm", "12:30pm", "9am" — how the deadline reads in a notification.
export function ukTimeLabel(date: Date): string {
  const { hour, minute } = londonParts(date);
  const suffix = hour >= 12 ? "pm" : "am";
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return minute === 0 ? `${h12}${suffix}` : `${h12}:${String(minute).padStart(2, "0")}${suffix}`;
}

export const REMINDER_HOUR_UK = 8;
const STOP_BEFORE_DEADLINE_MS = 30 * 60 * 1000;

export type ReminderDecision = { send: true } | { send: false; reason: string };

// Should the reminders for this game week go out right now? The job is
// triggered several times on Friday morning (GitHub and Railway schedules are
// in UTC and the clocks change, and GitHub is often late), so this is what
// makes it send once, at the first trigger at or after 8am UK time, and never
// when it is too late to be useful.
export function reminderDecision({
  now,
  deadline,
  alreadySent,
}: {
  now: Date;
  deadline: Date;
  alreadySent: boolean;
}): ReminderDecision {
  if (alreadySent) return { send: false, reason: "already sent for this week" };
  if (now.getTime() >= deadline.getTime() - STOP_BEFORE_DEADLINE_MS) {
    return { send: false, reason: "too close to (or past) the pick deadline" };
  }
  if (ukDate(now) !== ukDate(deadline)) return { send: false, reason: "not deadline day" };
  if (ukHour(now) < REMINDER_HOUR_UK) return { send: false, reason: `before ${REMINDER_HOUR_UK}am UK time` };
  return { send: true };
}

export type PlayerPickStatus = {
  // Leagues the player still needs to make an LMS pick in this week.
  lmsLeaguesMissing: number;
  // Predictor games they have not entered a score for yet.
  predictionsMissing: number;
};

export type ReminderMessage = { title: string; body: string; url: string; tag: string };

// What to tell a player, or null if they have nothing left to do (they don't
// get a notification at all — a reminder that tells you nothing is just noise).
export function reminderMessage(status: PlayerPickStatus, deadline: Date): ReminderMessage | null {
  const { lmsLeaguesMissing, predictionsMissing } = status;
  if (lmsLeaguesMissing <= 0 && predictionsMissing <= 0) return null;

  const time = ukTimeLabel(deadline);
  let todo: string;
  if (lmsLeaguesMissing > 0 && predictionsMissing > 0) {
    todo = "your Last Man Standing picks and your Predictor scores";
  } else if (lmsLeaguesMissing > 0) {
    todo = "your Last Man Standing picks";
  } else {
    todo = predictionsMissing === 1 ? "one Predictor score" : "your Predictor scores";
  }

  return {
    title: `Picks close at ${time} today`,
    body: `You still need to make ${todo}.`,
    url: "/menu",
    tag: "friday-reminder",
  };
}
