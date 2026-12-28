import { prisma } from "@/lib/db";
import { getEventsOnDay, lookupEvent, type SportsDbEvent } from "@/lib/sportsdb";
import { isBonusTeamFixture } from "@/lib/bonus";
import { balancedSelection } from "@/lib/predictorBalance";
import { CUP_COMPETITION } from "@/lib/competitions";

// See last-man-standing-plan.md section 11.
const LEAGUE_SPORTSDB_IDS: Record<string, string> = {
  "Premier League": "4328",
  Championship: "4329",
  "League One": "4396",
  "League Two": "4397",
  [CUP_COMPETITION]: "4482",
};

const FINISHED_STATUSES = new Set(["FT", "AET", "PEN"]);
// TheSportsDB actually uses "PST" for postponed (confirmed live — the "PPD"
// originally listed here was never actually observed and doesn't match any
// documented status). Keeping the others as a defensive superset in case a
// different feed/status ever appears; "SUSP" and "INT" added for the same
// reason — a match called off or interrupted mid-game is the same "no
// result" case as a postponement for our purposes.
const POSTPONED_STATUSES = new Set(["PST", "PPD", "CANC", "ABD", "SUSP", "INT", "Postponed", "Cancelled"]);

// English season string TheSportsDB expects, e.g. "2026-2027" — the season
// that starts in the August of `date`'s year (or the previous August, if
// `date` falls before July).
export function seasonForDate(date: Date): string {
  const year = date.getUTCFullYear();
  const startYear = date.getUTCMonth() >= 6 ? year : year - 1;
  return `${startYear}-${startYear + 1}`;
}

function mapEventStatus(event: SportsDbEvent): {
  result: "pending" | "home" | "away" | "draw" | "postponed";
  homeScore: number | null;
  awayScore: number | null;
} {
  if (FINISHED_STATUSES.has(event.strStatus)) {
    const homeScore = Number(event.intHomeScore);
    const awayScore = Number(event.intAwayScore);
    const result = homeScore > awayScore ? "home" : awayScore > homeScore ? "away" : "draw";
    return { result, homeScore, awayScore };
  }
  if (POSTPONED_STATUSES.has(event.strStatus)) {
    return { result: "postponed", homeScore: null, awayScore: null };
  }
  return { result: "pending", homeScore: null, awayScore: null };
}

// A rearranged game keeps its TheSportsDB id, but externalId is unique per
// row, so the copy for the later week is stored as "<id>#<gameWeekId>".
const REARRANGED_MARK = "#";

// The id to ask TheSportsDB about, whatever we stored it as.
export function sportsDbEventId(externalId: string): string {
  return externalId.split(REARRANGED_MARK)[0];
}

// The externalId this game week should use for an event. If the plain id
// already belongs to another week, that row is that week's record (typically
// "postponed", and possibly with picks against it), so it is left alone and
// this week gets its own row. Before this, the upsert overwrote the old week's
// result and the game silently never appeared in the new week (found with
// Peterborough v Oxford, postponed 14 Nov and rearranged to 5 Dec).
async function externalIdForWeek(eventId: string, gameWeekId: number): Promise<string> {
  const existing = await prisma.fixture.findUnique({ where: { externalId: eventId }, select: { gameWeekId: true } });
  return existing && existing.gameWeekId !== gameWeekId ? `${eventId}${REARRANGED_MARK}${gameWeekId}` : eventId;
}

// Gap between pull requests — 2.5s keeps us under the free key's 30/min
// (a personal key has headroom to spare, so this only costs ~40s a week).
const PULL_PACING_MS = 2500;

// Every calendar date (YYYY-MM-DD, UTC) from the start of the window to its end.
function datesInWindow(windowStart: Date, windowEnd: Date): string[] {
  const dates: string[] = [];
  const day = new Date(Date.UTC(windowStart.getUTCFullYear(), windowStart.getUTCMonth(), windowStart.getUTCDate()));
  while (day <= windowEnd) {
    dates.push(day.toISOString().slice(0, 10));
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return dates;
}

// Pulls fixtures for every league into `gameWeekId`'s Fri-Mon window, and
// re-syncs results for fixtures already stored there (same call covers both
// pulling and settling — see section 11). Returns the number of fixtures
// created or updated.
export async function pullFixturesForGameWeek(gameWeekId: number): Promise<number> {
  const gameWeek = await prisma.gameWeek.findUniqueOrThrow({ where: { id: gameWeekId } });
  // Created on first use rather than by hand (see competitions.ts).
  await prisma.league.upsert({ where: { name: CUP_COMPETITION }, update: {}, create: { name: CUP_COMPETITION } });
  const leagues = await prisma.league.findMany({ orderBy: { id: "asc" } });
  const dates = datesInWindow(gameWeek.windowStart, gameWeek.windowEnd);

  let count = 0;

  for (const league of leagues) {
    const sportsDbId = LEAGUE_SPORTSDB_IDS[league.name];
    if (!sportsDbId) continue;

    // Skip a league that already has fixtures for this game week. This
    // makes a retry after a partial failure (see refreshFixtureResults for
    // the matching case) only hit the API for whatever's actually missing,
    // instead of re-fetching all 4 leagues and re-tripping the same rate
    // limit that caused the failure in the first place.
    const existingCount = await prisma.fixture.count({ where: { gameWeekId: gameWeek.id, leagueId: league.id } });
    if (existingCount > 0) {
      count += existingCount;
      continue;
    }

    // Fetch each day of the window for this league (see getEventsOnDay for
    // why this isn't round-based any more), spaced out to stay well inside
    // the free key's 30 requests/minute. An empty sweep is retried once: the
    // API can return a 200 with no events as a transient blip, which looks
    // identical to a genuine thin week (e.g. the FA Cup first-round weekend)
    // and would wrongly skip LMS.
    let events: SportsDbEvent[] = [];
    for (let sweep = 1; sweep <= 2 && events.length === 0; sweep++) {
      for (const date of dates) {
        await new Promise((resolve) => setTimeout(resolve, PULL_PACING_MS));
        events.push(...(await getEventsOnDay(sportsDbId, date)));
      }
    }
    events = events.filter((event) => {
      const eventDate = new Date(event.dateEvent);
      return eventDate >= gameWeek.windowStart && eventDate <= gameWeek.windowEnd;
    });

    for (const event of events) {
      const { result, homeScore, awayScore } = mapEventStatus(event);
      const externalId = await externalIdForWeek(event.idEvent, gameWeek.id);
      await prisma.fixture.upsert({
        where: { externalId },
        update: { result, homeScore, awayScore },
        create: {
          gameWeekId: gameWeek.id,
          leagueId: league.id,
          homeTeam: event.strHomeTeam,
          awayTeam: event.strAwayTeam,
          kickoffTime: new Date(`${event.strTimestamp}Z`),
          externalId,
          result,
          homeScore,
          awayScore,
        },
      });
      count++;
    }
  }

  return count;
}

// Re-syncs results for fixtures already stored in `gameWeekId`, one lookup
// per fixture by its external event id. Used at settlement time instead of
// pullFixturesForGameWeek's round-based re-fetch, which silently finds
// nothing once a league's "next round" pointer has moved past the target
// week (see section 1/11 — this is what caused a whole week to settle as
// all-pending, wrongly wiping every player's picks as misses).
export async function refreshFixtureResults(gameWeekId: number): Promise<void> {
  // Only fixtures still pending need a lookup — this also makes a retry
  // after a partial failure (e.g. a rate-limited request further down the
  // list) cheap, since it won't re-fetch fixtures that already resolved.
  const fixtures = await prisma.fixture.findMany({ where: { gameWeekId, result: "pending" } });

  for (const fixture of fixtures) {
    // Self-throttle: the shared free-tier key's 30/min limit is easy to
    // blow through firing one lookup per fixture back-to-back (a 45-fixture
    // week did exactly that). sportsDbGet still retries on a 429 from
    // someone else's traffic, but pacing our own requests avoids
    // self-inflicting one.
    await new Promise((resolve) => setTimeout(resolve, 2500));

    const event = await lookupEvent(sportsDbEventId(fixture.externalId));
    if (!event) continue;

    const { result, homeScore, awayScore } = mapEventStatus(event);
    if (result === "pending") continue; // nothing new to record yet

    await prisma.fixture.update({ where: { id: fixture.id }, data: { result, homeScore, awayScore } });
  }
}

// Picks 5 of the game week's fixtures for the Score Predictor.
// Per section 2, skip if there aren't enough fixtures to fill 5 picks.
//
// One of the five is the weekly BIG MONEY BONUS GAME (worth double points):
// a fixture involving one of BONUS_TEAMS (src/lib/bonus.ts). If none of those
// teams has a game this week, there simply isn't a bonus game.
//
// The picks are random, but not independent from week to week: they are tipped
// towards whichever competitions have had the fewest Predictor games so far
// *this calendar month* (by the week's window start), so the mix evens out over
// a month instead of drifting (see predictorBalance.ts). The FA Cup counts as
// half a league. A new month starts from nothing.
export async function selectPredictorFixtures(gameWeekId: number, count = 5) {
  const existing = await prisma.predictorFixture.findMany({ where: { gameWeekId } });
  if (existing.length > 0) return existing;

  const gameWeek = await prisma.gameWeek.findUniqueOrThrow({ where: { id: gameWeekId }, select: { windowStart: true } });
  const fixtures = await prisma.fixture.findMany({ where: { gameWeekId }, include: { league: { select: { name: true } } } });
  if (fixtures.length < count) return [];

  // How many Predictor games each competition already has this month, in the other weeks.
  const monthStart = new Date(Date.UTC(gameWeek.windowStart.getUTCFullYear(), gameWeek.windowStart.getUTCMonth(), 1));
  const nextMonth = new Date(Date.UTC(gameWeek.windowStart.getUTCFullYear(), gameWeek.windowStart.getUTCMonth() + 1, 1));
  const earlier = await prisma.predictorFixture.findMany({
    where: { gameWeekId: { not: gameWeekId }, gameWeek: { windowStart: { gte: monthStart, lt: nextMonth } } },
    select: { fixture: { select: { leagueId: true } } },
  });
  const monthCounts = new Map<number, number>();
  for (const e of earlier) monthCounts.set(e.fixture.leagueId, (monthCounts.get(e.fixture.leagueId) ?? 0) + 1);

  const nameOf = new Map(fixtures.map((x) => [x.leagueId, x.league.name]));
  const weightOf = (leagueId: number) => (nameOf.get(leagueId) === CUP_COMPETITION ? 0.5 : 1);

  const picks = balancedSelection(
    fixtures.map((x) => ({ id: x.id, leagueId: x.leagueId, isBonusTeam: isBonusTeamFixture(x), postponed: x.result === "postponed" })),
    monthCounts,
    weightOf,
    count
  );
  if (picks.length === 0) return [];

  await prisma.predictorFixture.createMany({
    data: picks.map((p) => ({ gameWeekId, fixtureId: p.id, isBonus: p.isBonus })),
  });

  return prisma.predictorFixture.findMany({ where: { gameWeekId } });
}
