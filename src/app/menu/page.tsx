import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentGameWeek, getCurrentPlayer } from "@/lib/session";
import Faq from "./Faq";
import NotificationSettings from "./NotificationSettings";

// Screen 2: branch — "Make picks" (or "View my picks" once locked) / "View
// leaderboard". See last-man-standing-plan.md section 3.
export const dynamic = "force-dynamic";

export default async function MenuPage() {
  const player = await getCurrentPlayer();
  if (!player) redirect("/");

  const gameWeek = await getCurrentGameWeek();
  const locked = gameWeek ? new Date() > gameWeek.pickDeadline : false;
  const picksLabel = locked ? "View my picks" : "Make picks";

  return (
    <main>
      <Image src="/home-photo.jpg" alt="" width={1500} height={2000} sizes="320px" className="home-photo" priority />
      <p className="eyebrow">Screen 2</p>
      <h2>{player.name}</h2>
      {!gameWeek && <p className="text-muted">No game week open right now — check back after the next pull.</p>}
      <div className="stack">
        <Link href="/lms" className="btn btn-primary">
          {picksLabel}
        </Link>
        <Link href="/results" className="btn">
          View leaderboard
        </Link>
        {/* Once picks are locked on Friday, until Tuesday's job closes the week
            and the next one opens (the current game week then moves on). */}
        {gameWeek && locked && (
          <Link href="/picks" className="btn">
            See everyone&apos;s picks
          </Link>
        )}
      </div>
      <NotificationSettings />
      <Faq />
    </main>
  );
}
