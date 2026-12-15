// Which days each game week covers, and when its picks close. Pure — no
// database — so the calendar can be tested on its own.
//
// Normally a game week is Friday to Monday (4 days) with picks closing at
// 12:00 UK on the Friday. Christmas breaks that rhythm: the Boxing Day round
// (Sat 26 / Sun 27 Dec), a midweek round (Tue 29 / Wed 30 Dec) and the New
// Year's round (Fri 1 - Sun 3 Jan) are all full rounds in all four leagues, so
// the holiday period is played as three game weeks instead of two. Each still
// closes picks at 12:00 UK on the first day of its window.
//
// The weeks have to be settled in order (a player needs last round's result
// before picking the next), which is why each holiday window ends on the day
// its last game is played: the settle job can then run the very next morning.
// See last-man-standing-plan.md section 1.

export type GameWindow = { windowStart: Date; windowEnd: Date };

const DAY_MS = 24 * 60 * 60 * 1000;

function utcDay(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day));
}
function endOfUtcDay(date: Date): Date {
  return new Date(date.getTime() + DAY_MS - 1);
}

// Midday UK time, expressed as UTC — handles BST/GMT without a timezone
// library by asking Intl what the London wall-clock hour is at UTC noon.
export function ukNoonUtc(calendarDate: Date): Date {
  const utcNoon = new Date(Date.UTC(calendarDate.getUTCFullYear(), calendarDate.getUTCMonth(), calendarDate.getUTCDate(), 12, 0, 0));
  const londonHour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hour12: false }).format(utcNoon));
  const offsetHours = londonHour - 12;
  return new Date(utcNoon.getTime() - offsetHours * 60 * 60 * 1000);
}

// The picks deadline for a window: 12:00 UK on its first day.
export function pickDeadlineFor(window: GameWindow): Date {
  return ukNoonUtc(window.windowStart);
}

// Christmas 2026/27 (verified against the fixture list on 15 Dec 2026):
//   A  Fri 25 - Sun 27 Dec   Boxing Day round (Sat 26, Sun 27; kick-offs from 12:30)
//   B  Tue 29 - Wed 30 Dec   midweek round (kick-offs from 18:00, nearly all 19:45)
//   C  Fri 1  - Sun 3 Jan    New Year round (kick-offs from 12:30)
const HOLIDAY_WINDOWS: GameWindow[] = [
  { windowStart: utcDay(2026, 12, 25), windowEnd: endOfUtcDay(utcDay(2026, 12, 27)) },
  { windowStart: utcDay(2026, 12, 29), windowEnd: endOfUtcDay(utcDay(2026, 12, 30)) },
  { windowStart: utcDay(2027, 1, 1), windowEnd: endOfUtcDay(utcDay(2027, 1, 3)) },
];
// Ordinary Friday-to-Monday windows that start inside this range are replaced by the holiday ones.
const HOLIDAY_RANGE = { from: utcDay(2026, 12, 25), to: utcDay(2027, 1, 3) };

function defaultWindowStartingOn(friday: Date): GameWindow {
  return { windowStart: friday, windowEnd: endOfUtcDay(new Date(friday.getTime() + 3 * DAY_MS)) }; // Friday to Monday
}

// Every window (ordinary and holiday) from about a week before `reference` to
// ten weeks after, in date order.
export function windowsAround(reference: Date): GameWindow[] {
  const today = utcDay(reference.getUTCFullYear(), reference.getUTCMonth() + 1, reference.getUTCDate());
  // the Friday on or before (today - 7 days)
  const back = new Date(today.getTime() - 7 * DAY_MS);
  const firstFriday = new Date(back.getTime() - ((back.getUTCDay() - 5 + 7) % 7) * DAY_MS);

  const windows: GameWindow[] = [];
  for (let i = 0; i < 11; i++) {
    const friday = new Date(firstFriday.getTime() + i * 7 * DAY_MS);
    const inHoliday = friday >= HOLIDAY_RANGE.from && friday <= HOLIDAY_RANGE.to;
    if (!inHoliday) windows.push(defaultWindowStartingOn(friday));
  }
  windows.push(...HOLIDAY_WINDOWS);
  return windows.sort((a, b) => a.windowStart.getTime() - b.windowStart.getTime());
}

// The next window that can still be pulled: the first one whose picks have not
// closed yet as of `reference`. (A window already under way is never chosen —
// opening it now would give players no time to pick, and LMS charges a life for
// a missing pick.)
export function nextWindowToPull(reference: Date): GameWindow {
  const next = windowsAround(reference).find((w) => pickDeadlineFor(w).getTime() > reference.getTime());
  if (!next) throw new Error("no upcoming game window found");
  return next;
}
