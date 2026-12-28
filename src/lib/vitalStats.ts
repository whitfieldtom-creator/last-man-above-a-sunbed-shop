// The sums behind the leaderboard's "Vital Statistics" panel. Pure — no
// database — so they can be tested on their own against the live totals.

export type VitalStatsInput = {
  // Every competition, in display order (the four leagues, then the FA Cup).
  competitions: string[];
  // One entry per Predictor game in a completed week: the competition it was in.
  gameCompetitions: string[];
  // Every scored prediction: who, how many points, and which competition the game was in.
  scoredPicks: { playerId: number; points: number; competition: string }[];
  players: { id: number; name: string }[];
};

export type Share = { name: string; value: number; pct: number | null };

export type VitalStats = {
  totalGames: number;
  games: Share[]; // only competitions that have had a game
  players: { id: number; name: string; total: number; points: Share[] }[];
};

// Whole-number percentages that add up to exactly 100 (largest-remainder),
// so a column of shares never reads 99% or 101%.
export function percentages(values: number[]): (number | null)[] {
  const total = values.reduce((a, b) => a + b, 0);
  if (total <= 0) return values.map(() => null);
  const exact = values.map((v) => (v / total) * 100);
  const floors = exact.map(Math.floor);
  let remaining = 100 - floors.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => ({ i, frac: e - floors[i] })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  const result = [...floors];
  for (const { i } of order) {
    if (remaining <= 0) break;
    result[i]++;
    remaining--;
  }
  return result;
}

export function computeVitalStats({ competitions, gameCompetitions, scoredPicks, players }: VitalStatsInput): VitalStats {
  const gameCounts = competitions.map((name) => gameCompetitions.filter((c) => c === name).length);
  const used = competitions.map((name, i) => ({ name, count: gameCounts[i] })).filter((c) => c.count > 0);
  const gamePcts = percentages(used.map((c) => c.count));
  const games: Share[] = used.map((c, i) => ({ name: c.name, value: c.count, pct: gamePcts[i] }));

  // Points columns follow the same competitions as the games table, so the two line up.
  const columns = used.map((c) => c.name);
  const rows = players.map((player) => {
    const mine = scoredPicks.filter((p) => p.playerId === player.id);
    const byColumn = columns.map((name) => mine.filter((p) => p.competition === name).reduce((sum, p) => sum + p.points, 0));
    const total = mine.reduce((sum, p) => sum + p.points, 0);
    const pcts = percentages(byColumn);
    return {
      id: player.id,
      name: player.name,
      total,
      points: columns.map((name, i): Share => ({ name, value: byColumn[i], pct: pcts[i] })),
    };
  });
  rows.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

  return { totalGames: gameCompetitions.length, games, players: rows };
}
