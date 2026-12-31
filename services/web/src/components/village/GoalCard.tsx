import type { Goal } from "../../village3d/goals";

// Shown while you follow someone: what they want, and how far along it is.
const FACE: Record<string, string> = {
  pai: "🐢", kai: "🦊", olu: "🐝", mara: "🐰", ivo: "🐘", tessa: "🦔", ben: "🐻", neri: "🐧", sol: "🦁",
};
const PIECE: Record<string, string> = { wood: "🪵", reeds: "🌾", stone: "🪨", clay: "🧱", rope: "🪢", seeds: "🌱" };

export default function GoalCard({ goal }: { goal: Goal }) {
  const b = goal.build, inPlace = b?.pieces.filter((p) => p.filled).length ?? 0;
  return (
    <section className="village-goal" aria-label={`${goal.name}'s goal`}>
      <header>
        <span aria-hidden="true">{FACE[goal.id] ?? "🙂"}</span>
        <h2>{goal.name}</h2>
        {goal.built > 0 && <span title="Finished today">⭐ {goal.built}</span>}
      </header>
      {goal.aim && <p>{goal.aim}</p>}
      {b && (
        <div className="village-goal-build">
          <p><b>{b.name}</b>{b.shared && " with everyone"}</p>
          <p className="village-goal-pieces" role="img" aria-label={b.done ? "Finished" : `${inPlace} of ${b.pieces.length} pieces in place`}>
            {b.pieces.map((p, i) => <span key={i} data-filled={p.filled || b.done}>{PIECE[p.material] ?? "🪵"}</span>)}
            {b.done && <span data-filled="true">✅</span>}
          </p>
        </div>
      )}
      {goal.now && <p className="village-goal-now">{goal.now}</p>}
    </section>
  );
}
