import { prisma } from "@/lib/db";
import { isBonusTeamFixture } from "@/lib/bonus";
import { refreshFixtureResults } from "@/lib/fixtures";

// If a selected Predictor fixture has since become postponed, swap it for a
// fresh pending fixture from the same game week that isn't already selected.
// Any picks already made against the postponed fixture are cleared — those
// players need to pick again for the replacement. Safe to call any time
// before a week settles; a no-op if nothing's postponed.
//
// If the postponed game was the BIG MONEY BONUS GAME, the replacement is
// another bonus-team fixture where there is one, so the week keeps its bonus;
// if there isn't, it's replaced by an ordinary fixture and the bonus is
// dropped for the week.
export async function replacePostponedPredictorFixtures(gameWeekId: number): Promise<{ replaced: number; picksCleared: number }> {
  const predictorFixtures = await prisma.predictorFixture.findMany({
    where: { gameWeekId },
    include: { fixture: true, predictorPicks: true },
  });
  const postponed = predictorFixtures.filter((pf) => pf.fixture.result === "postponed");
  if (postponed.length === 0) return { replaced: 0, picksCleared: 0 };

  const selectedFixtureIds = new Set(predictorFixtures.map((pf) => pf.fixtureId));
  const candidates = await prisma.fixture.findMany({
    where: { gameWeekId, result: "pending", id: { notIn: [...selectedFixtureIds] } },
  });
  const shuffled = [...candidates].sort(() => Math.random() - 0.5);

  let picksCleared = 0;
  let replaced = 0;
  for (const pf of postponed) {
    let replacement = pf.isBonus ? shuffled.find(isBonusTeamFixture) : undefined;
    if (replacement) {
      shuffled.splice(shuffled.indexOf(replacement), 1);
    } else {
      // Keep the competition mix intact: swap like for like where there is a like.
      const sameCompetition = shuffled.findIndex((c) => c.leagueId === pf.fixture.leagueId);
      replacement = sameCompetition >= 0 ? shuffled.splice(sameCompetition, 1)[0] : shuffled.pop();
    }
    if (!replacement) break; // no non-postponed, unselected fixture left this week

    picksCleared += pf.predictorPicks.length;
    await prisma.predictorPick.deleteMany({ where: { predictorFixtureId: pf.id } });
    await prisma.predictorFixture.update({ where: { id: pf.id }, data: { fixtureId: replacement.id, isBonus: pf.isBonus && isBonusTeamFixture(replacement) } });
    selectedFixtureIds.add(replacement.id);
    replaced++;
  }

  return { replaced, picksCleared };
}

// The pre-deadline postponement check. Postponements are announced all week,
// but the weekly pull only sees what is known on Tuesday — in week 9 three of
// the five Predictor games were called off after that and nobody noticed
// until they scored 0. This re-reads the open week's fixtures from the API
// (a postponed game comes back with strStatus "PST"; the separate
// strPostponed field says "no" even then, so it is not used) and swaps any
// postponed Predictor game for a fresh one, clearing its picks so players
// re-enter that one. Meant to run a few times on Thursday/Friday before the
// Friday 12:00 deadline; does nothing once the deadline has passed (a game
// can't fairly be swapped after kick-off) and is safe to run repeatedly.
export async function checkPostponementsBeforeDeadline({ now = new Date(), gameWeekId }: { now?: Date; gameWeekId?: number } = {}) {
  // Normally the active run's latest open week; gameWeekId lets a test point it at a specific one.
  const gameWeek = gameWeekId
    ? await prisma.gameWeek.findUnique({ where: { id: gameWeekId } })
    : await prisma.gameWeek.findFirst({
        where: { run: { endedAt: null }, status: { in: ["open", "locked"] } },
        orderBy: { weekNumber: "desc" },
      });
  if (!gameWeek) return { skipped: "no open game week" as const };
  if (now > gameWeek.pickDeadline) return { skipped: "pick deadline already passed" as const, weekNumber: gameWeek.weekNumber };

  const postponedBefore = await prisma.fixture.count({ where: { gameWeekId: gameWeek.id, result: "postponed" } });

  // Re-sync every still-pending fixture, not just the Predictor five — a
  // replacement must itself be checked, or we could swap a postponed game
  // for another postponed game.
  await refreshFixtureResults(gameWeek.id);

  const postponedAfter = await prisma.fixture.count({ where: { gameWeekId: gameWeek.id, result: "postponed" } });
  const { replaced, picksCleared } = await replacePostponedPredictorFixtures(gameWeek.id);

  return {
    weekNumber: gameWeek.weekNumber,
    newlyPostponed: postponedAfter - postponedBefore,
    predictorReplaced: replaced,
    picksCleared,
  };
}
