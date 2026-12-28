import type { VitalStats } from "@/lib/vitalStats";

const SHORT: Record<string, string> = {
  "Premier League": "PL",
  Championship: "CH",
  "League One": "L1",
  "League Two": "L2",
  "FA Cup": "FA",
};

// The Vital Statistics view: which competitions the season's Predictor games
// have come from, and what share of each player's points came from each one.
export default function VitalStatsPanel({ stats }: { stats: VitalStats }) {
  if (stats.totalGames === 0) {
    return <p className="text-muted">Nothing to show yet — the Predictor needs a completed week first.</p>;
  }
  return (
    <div className="vital-stats">
      <p className="eyebrow">Predictor games by competition</p>
      <div className="results-table-wrap">
        <table className="results-table">
          <thead>
            <tr>
              <th>Competition</th>
              <th className="num">Games</th>
              <th className="num">Share</th>
              <th aria-hidden="true" />
            </tr>
          </thead>
          <tbody>
            {stats.games.map((g) => (
              <tr key={g.name}>
                <td>{g.name}</td>
                <td className="num">{g.value}</td>
                <td className="num">{g.pct}%</td>
                <td className="stat-bar-cell">
                  <span className="stat-bar" style={{ width: `${g.pct ?? 0}%` }} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="eyebrow" style={{ marginTop: "1.25rem" }}>
        Where each player&apos;s points came from
      </p>
      <div className="results-table-wrap">
        <table className="results-table">
          <thead>
            <tr>
              <th>Player</th>
              {stats.games.map((g) => (
                <th key={g.name} className="num" title={g.name}>
                  {SHORT[g.name] ?? g.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {stats.players.map((player) => (
              <tr key={player.id}>
                <td>{player.name}</td>
                {player.points.map((cell) => (
                  <td key={cell.name} className="num">
                    {cell.pct !== null ? `${cell.pct}%` : "–"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
