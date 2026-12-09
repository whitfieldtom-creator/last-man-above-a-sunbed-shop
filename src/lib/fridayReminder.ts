import { prisma } from "@/lib/db";
import { LMS_LEAGUE_WHERE } from "@/lib/competitions";
import { defaultSend, pushToSubscription, type SendFn } from "@/lib/push";
import { reminderDecision, reminderMessage, type PlayerPickStatus } from "@/lib/reminder";

type Week = { id: number; runId: number; lmsSkipped: boolean };

const MAX_TTL_SECONDS = 4 * 60 * 60;

// What each of these players still has to do for the week — the same rules the
// pick screens use: no LMS picks if the week is skipped or they're out of the
// run, only leagues they're still alive in that have a game, and a league
// counts only if there's a team they haven't already used in it this run.
async function pickStatuses(week: Week, playerIds: number[]): Promise<Map<number, PlayerPickStatus>> {
  const [entries, lives, fixtures, picks, pastPicks, predictorFixtures] = await Promise.all([
    prisma.runEntry.findMany({ where: { runId: week.runId, playerId: { in: playerIds } } }),
    prisma.playerLeagueLife.findMany({
      where: { runId: week.runId, playerId: { in: playerIds }, alive: true, league: LMS_LEAGUE_WHERE },
    }),
    prisma.fixture.findMany({
      where: { gameWeekId: week.id, league: LMS_LEAGUE_WHERE, result: { not: "postponed" } },
      select: { leagueId: true, homeTeam: true, awayTeam: true },
    }),
    prisma.lmsPick.findMany({ where: { gameWeekId: week.id, playerId: { in: playerIds } }, select: { playerId: true, leagueId: true } }),
    prisma.lmsPick.findMany({
      where: { playerId: { in: playerIds }, gameWeek: { runId: week.runId }, NOT: { gameWeekId: week.id } },
      select: { playerId: true, leagueId: true, teamPicked: true },
    }),
    prisma.predictorFixture.findMany({
      where: { gameWeekId: week.id },
      include: { predictorPicks: { where: { playerId: { in: playerIds } }, select: { playerId: true } } },
    }),
  ]);

  const eliminated = new Map(entries.map((e) => [e.playerId, e.eliminated]));
  const pickedThisWeek = new Set(picks.map((p) => `${p.playerId}:${p.leagueId}`));
  const usedTeams = new Map<string, Set<string>>();
  for (const p of pastPicks) {
    const key = `${p.playerId}:${p.leagueId}`;
    if (!usedTeams.has(key)) usedTeams.set(key, new Set());
    usedTeams.get(key)!.add(p.teamPicked);
  }
  const fixturesByLeague = new Map<number, { homeTeam: string; awayTeam: string }[]>();
  for (const f of fixtures) {
    if (!fixturesByLeague.has(f.leagueId)) fixturesByLeague.set(f.leagueId, []);
    fixturesByLeague.get(f.leagueId)!.push(f);
  }

  const result = new Map<number, PlayerPickStatus>();
  for (const playerId of playerIds) {
    let lmsLeaguesMissing = 0;
    // A player not in this run (or already out of it) has no LMS to do.
    if (!week.lmsSkipped && eliminated.get(playerId) === false) {
      for (const life of lives.filter((l) => l.playerId === playerId)) {
        const leagueFixtures = fixturesByLeague.get(life.leagueId) ?? [];
        const used = usedTeams.get(`${playerId}:${life.leagueId}`) ?? new Set<string>();
        const pickable = leagueFixtures.some((f) => !used.has(f.homeTeam) || !used.has(f.awayTeam));
        if (pickable && !pickedThisWeek.has(`${playerId}:${life.leagueId}`)) lmsLeaguesMissing++;
      }
    }
    const predictionsMissing = predictorFixtures.filter((pf) => !pf.predictorPicks.some((p) => p.playerId === playerId)).length;
    result.set(playerId, { lmsLeaguesMissing, predictionsMissing });
  }
  return result;
}

// The Friday 8am reminder: on deadline day, once, tell each player who has
// turned notifications on and still has picks to make what they're missing.
// Safe to trigger repeatedly — see reminderDecision for the timing rules, and
// the reminderSentAt claim below, which stops two triggers both sending.
export async function sendFridayReminders({
  now = new Date(),
  send = defaultSend,
  gameWeekId,
}: { now?: Date; send?: SendFn; gameWeekId?: number } = {}) {
  const week = gameWeekId
    ? await prisma.gameWeek.findUnique({ where: { id: gameWeekId } })
    : await prisma.gameWeek.findFirst({
        where: { run: { endedAt: null }, status: { in: ["open", "locked"] } },
        orderBy: { weekNumber: "desc" },
      });
  if (!week) return { skipped: "no open game week" as const };

  const decision = reminderDecision({ now, deadline: week.pickDeadline, alreadySent: week.reminderSentAt !== null });
  if (!decision.send) return { skipped: decision.reason, weekNumber: week.weekNumber };

  // Claim the week before sending so two triggers landing together can't both send.
  const claim = await prisma.gameWeek.updateMany({ where: { id: week.id, reminderSentAt: null }, data: { reminderSentAt: now } });
  if (claim.count === 0) return { skipped: "already claimed by another trigger", weekNumber: week.weekNumber };

  const summary = { weekNumber: week.weekNumber, devices: 0, playersReminded: 0, playersAlreadyDone: 0, sent: 0, gone: 0, failed: 0 };
  try {
    const subs = await prisma.pushSubscription.findMany({ orderBy: { id: "asc" } });
    summary.devices = subs.length;
    const playerIds = [...new Set(subs.map((s) => s.playerId))];
    const statuses = playerIds.length > 0 ? await pickStatuses(week, playerIds) : new Map<number, PlayerPickStatus>();
    const ttlSeconds = Math.min(MAX_TTL_SECONDS, (week.pickDeadline.getTime() - now.getTime()) / 1000);

    for (const playerId of playerIds) {
      const message = reminderMessage(statuses.get(playerId)!, week.pickDeadline);
      if (!message) {
        summary.playersAlreadyDone++;
        continue;
      }
      summary.playersReminded++;
      for (const sub of subs.filter((s) => s.playerId === playerId)) {
        summary[await pushToSubscription(sub, message, { ttlSeconds, urgency: "high" }, send)]++;
      }
    }
  } catch (err) {
    await prisma.gameWeek.updateMany({ where: { id: week.id, reminderSentAt: now }, data: { reminderSentAt: null } });
    throw err;
  }

  // If every attempt failed (e.g. misconfigured keys) let a later trigger try again.
  if (summary.sent === 0 && summary.failed > 0) {
    await prisma.gameWeek.updateMany({ where: { id: week.id, reminderSentAt: now }, data: { reminderSentAt: null } });
  }
  return summary;
}
