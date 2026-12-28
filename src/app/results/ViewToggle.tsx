import Link from "next/link";

// The two views of the Results screen, as a pair of buttons at the top.
export default function ViewToggle({ active }: { active: "results" | "stats" }) {
  return (
    <nav className="view-toggle" aria-label="Results view">
      <Link href="/results" className={`btn${active === "results" ? " btn-primary" : ""}`} aria-current={active === "results" ? "page" : undefined}>
        Results
      </Link>
      <Link href="/results?view=stats" className={`btn${active === "stats" ? " btn-primary" : ""}`} aria-current={active === "stats" ? "page" : undefined}>
        Vital Statistics
      </Link>
    </nav>
  );
}
