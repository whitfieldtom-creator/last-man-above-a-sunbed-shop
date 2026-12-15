import { prisma } from "@/lib/db";
import { pullFixturesForGameWeek, refreshFixtureResults, selectPredictorFixtures } from "@/lib/fixtures";
import { refreshLmsSkipFlag, settleLmsGameWeek } from "@/lib/lms";
import { settlePredictorGameWeek } from "@/lib/predictor";
import { replacePostponedPredictorFixtures } from "@/lib/predictorFixtures";
import { LMS_LEAGUE_WHERE } from "@/lib/competitions";
import { nextWindowToPull, pickDeadlineFor } from "@/lib/gameWindows";

// Which days a game week covers, and when it closes, is decided in
// gameWindows.ts: normally Friday to Monday, with Christmas played as three
// shorter rounds. See last-man-standing-plan.md section 1.

async function getOrCreateActiveRun() {
  const existing = await prisma.run.findFirst({ where: { endedAt: null }, orderBy: { runNumber: "desc" } });
  if (existing) return existing;

  const lastRun = await prisma.run.findFirst({ orderBy: { runNumber: "desc" } });
  const run = await prisma.run.create({ data: { runNumber: (lastRun?.runNumber ?? 0) + 1 } });

  const [players, leagues] = await Promise.all([
    prisma.player.findMany(),
    prisma.league.findMany({ where: LMS_LEAGUE_WHERE }),
  ]);
  await prisma.runEntry.createMany({
    data: players.map((player) => ({ runId: run.id, playerId: player.id })),
  });
  // One life per league per player (section 6) — everyone starts alive in all four.
  await prisma.playerLeagueLife.createMany({
    data: players.flatMap((player) =>
      leagues.map((league) => ({ runId: run.id, playerId: player.id, leagueId: league.id }))
    ),
  });

  return run;
}

async function getOrCreateGameWeek(runId: number, windowStart: Date, windowEnd: Date) {
  const existing = await prisma.gameWeek.findFirst({ where: { runId, windowStart } });
  if (existing) return existing;

  const lastWeek = await prisma.gameWeek.findFirst({ where: { runId }, orderBy: { weekNumber: "desc" } });
  return prisma.gameWeek.create({
    data: {
      runId,
      weekNumber: (lastWeek?.weekNumber ?? 0) + 1,
      windowStart,
      windowEnd,
      pickDeadline: pickDeadlineFor({ windowStart, windowEnd }),
    },
  });
}

// The settle-and-pull job: settle whichever game weeks have actually finished,
// then open the next one. Normally that is the Tuesday job, but over Christmas
// it also runs on the Monday and Thursday mornings that follow a round. Safe to
// call as often as you like (idempotent), and after a missed run (it settles
// everything that has become due, oldest first).
//
// Only one week is ever open at a time. The next window is pulled only once
// nothing else is waiting to be played or settled, and never while the open
// week is a different one — otherwise two open weeks would fight over which is
// "current" and players could lose their picks screen before the deadline.
//
// `options.runId` points the job at one specific run (used by tests); by
// default it works on the active run.
export async function runWeeklySettleAndPull(referenceDate = new Date(), options: { runId?: number } = {}) {
  const settledWeekIds: number[] = [];

  const runForSettlement = options.runId ? await prisma.run.findUniqueOrThrow({ where: { id: options.runId } }) : await getOrCreateActiveRun();

  const duePastWeeks = await prisma.gameWeek.findMany({
    where: { runId: runForSettlement.id, status: { in: ["open", "locked"] }, windowEnd: { lt: referenceDate } },
    orderBy: { weekNumber: "asc" },
  });

  for (const week of duePastWeeks) {
    await refreshFixtureResults(week.id); // re-sync final scores before settling, by fixture id (see fixtures.ts)

    // A week with zero LMS picks is no longer automatically a technical
    // failure to skip — under the per-league rules it can legitimately
    // happen (e.g. every surviving player's only remaining life is in a
    // league that isn't playing this week). settleLmsGameWeek handles that
    // correctly on its own (per-league misses, and no penalty for a league
    // with no fixtures), so it always runs.
    await settleLmsGameWeek(week.id);
    settledWeekIds.push(week.id);

    await settlePredictorGameWeek(week.id);
  }

  // Settlement above may have just ended the run (down to 1 or 0 survivors),
  // so re-resolve the active run before pulling the upcoming window.
  const runForPull = options.runId ? await prisma.run.findUniqueOrThrow({ where: { id: options.runId } }) : await getOrCreateActiveRun();
  const { windowStart, windowEnd } = nextWindowToPull(referenceDate);

  const stillOpen = await prisma.gameWeek.findFirst({
    where: { runId: runForPull.id, status: { in: ["open", "locked"] } },
    orderBy: { weekNumber: "desc" },
  });
  if (stillOpen && stillOpen.windowStart.getTime() !== windowStart.getTime()) {
    // A different week is still open (its games or its settlement are pending): wait.
    return { settledWeekIds, pulledGameWeekId: null as number | null, pulledFixtureCount: 0, note: `week ${stillOpen.weekNumber} is still open` };
  }

  const gameWeek = await getOrCreateGameWeek(runForPull.id, windowStart, windowEnd);
  const fixtureCount = await pullFixturesForGameWeek(gameWeek.id);

  // LMS is skipped this week if a league that anyone still has a life in has
  // no fixtures; Predictor still on (section 2). Recomputed on every run so a
  // retried pull corrects it.
  await refreshLmsSkipFlag(gameWeek.id);

  if (fixtureCount === 0) {
    // Zero leagues playing this window (e.g. an international break) —
    // see last-man-standing-plan.md section 2.
    await prisma.gameWeek.update({ where: { id: gameWeek.id }, data: { status: "skipped" } });
  } else {
    // A retry can find fixtures for a week an earlier run marked as having none.
    if (gameWeek.status === "skipped") await prisma.gameWeek.update({ where: { id: gameWeek.id }, data: { status: "open" } });
    await selectPredictorFixtures(gameWeek.id);
    // Catches a Predictor fixture that's already shown as postponed by pull
    // time (e.g. announced ahead of the week starting). A postponement that
    // happens later in the week, after this runs, isn't caught until the
    // following Tuesday — deliberately not a mid-week job, see
    // last-man-standing-plan.md section 7.
    await replacePostponedPredictorFixtures(gameWeek.id);
  }

  return {
    settledWeekIds,
    pulledGameWeekId: gameWeek.id as number | null,
    pulledFixtureCount: fixtureCount,
    note: undefined as string | undefined,
  };
}
