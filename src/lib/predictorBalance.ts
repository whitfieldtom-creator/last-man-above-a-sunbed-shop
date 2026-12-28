// Choosing a week's Predictor games so the mix of competitions evens out over
// the calendar month, instead of every week being an independent random draw.
//
// Left to pure chance, five games a week wander: by December one league had
// 8 of the month's 25 games and another 2. This keeps a running count of how
// many games each competition has had *this month* and tips each pick towards
// whichever is furthest behind, while still being random within a competition.
//
// Pure — no database — so it can be tested and simulated on its own.

export type Candidate = {
  id: number;
  leagueId: number;
  isBonusTeam: boolean; // involves one of the BONUS_TEAMS (src/lib/bonus.ts)
  postponed: boolean;
};

export type Picked = { id: number; isBonus: boolean };

// No competition supplies more than this many of a week's games, so catching
// up never turns a week into "four League Two games". Relaxed only if the
// week's pool can't otherwise fill every slot (e.g. only two leagues playing).
const MAX_PER_COMPETITION = 2;

function pickRandom<T>(items: T[], rng: () => number): T {
  return items[Math.floor(rng() * items.length)];
}

// Of the competitions in `eligible`, the one that should supply the next game:
// the largest weight / (games so far + 1), which is the standard way of
// sharing seats in proportion to weights (so equal-weight leagues come out
// equal, and a half-weight competition gets about half as many). Ties are random.
function nextCompetition(eligible: number[], counts: Map<number, number>, weightOf: (leagueId: number) => number, rng: () => number): number {
  let best: number[] = [];
  let bestScore = -Infinity;
  for (const leagueId of eligible) {
    const score = weightOf(leagueId) / ((counts.get(leagueId) ?? 0) + 1);
    if (score > bestScore + 1e-12) {
      bestScore = score;
      best = [leagueId];
    } else if (Math.abs(score - bestScore) <= 1e-12) {
      best.push(leagueId);
    }
  }
  return pickRandom(best, rng);
}

export function balancedSelection(
  candidates: Candidate[],
  monthCounts: Map<number, number>, // games each competition already has this month (other weeks)
  weightOf: (leagueId: number) => number,
  slots: number,
  rng: () => number = Math.random
): Picked[] {
  // A postponed game is replaced anyway, so only use one if there aren't enough others.
  let pool = candidates.filter((c) => !c.postponed);
  if (pool.length < slots) pool = [...pool, ...candidates.filter((c) => c.postponed)];
  if (pool.length < slots) return [];

  const counts = new Map(monthCounts);
  const used = new Map<number, number>(); // this week's picks per competition
  const picked: Picked[] = [];
  const remaining = new Set(pool.map((c) => c.id));

  const take = (c: Candidate, isBonus: boolean) => {
    picked.push({ id: c.id, isBonus });
    remaining.delete(c.id);
    counts.set(c.leagueId, (counts.get(c.leagueId) ?? 0) + 1);
    used.set(c.leagueId, (used.get(c.leagueId) ?? 0) + 1);
  };
  const available = (filter: (c: Candidate) => boolean) => pool.filter((c) => remaining.has(c.id) && filter(c));

  // The BIG MONEY BONUS GAME first (when a bonus team plays), taken from whichever
  // competition is furthest behind among those that have a bonus-team game.
  const bonusPool = available((c) => c.isBonusTeam && !c.postponed);
  if (bonusPool.length > 0) {
    const leagueId = nextCompetition([...new Set(bonusPool.map((c) => c.leagueId))], counts, weightOf, rng);
    take(pickRandom(bonusPool.filter((c) => c.leagueId === leagueId), rng), true);
  }

  // The rest, one at a time, under a per-competition cap for the week.
  let cap = MAX_PER_COMPETITION;
  while (picked.length < slots) {
    const open = available((c) => (used.get(c.leagueId) ?? 0) < cap);
    if (open.length === 0) {
      cap++; // the pool can't fill the week under the cap (few competitions playing): relax it
      continue;
    }
    const leagueId = nextCompetition([...new Set(open.map((c) => c.leagueId))], counts, weightOf, rng);
    take(pickRandom(open.filter((c) => c.leagueId === leagueId), rng), false);
  }
  return picked;
}
