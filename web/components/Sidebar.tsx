import { Suspense } from "react";
import Link from "next/link";
import { getBoard, getIdeaCounts, getWorkNow } from "@/lib/jobops";
import Nav from "./Nav";
import Live from "./Live";

export default async function Sidebar() {
  const [board, work_, ideas] = await Promise.all([getBoard(), getWorkNow(), getIdeaCounts()]);
  const work = board.tabs.map((t, i) => ({ href: i === 0 ? "/" : `/?tab=${t.key}`, label: t.label, count: t.cards.length, tab: i === 0 ? undefined : t.key, match: "tab" as const }));
  // The first tab is the default, so it lives at "/" and its key is the empty tab.
  const record = [
    { href: "/applied", label: "Applied", count: board.counts.applied, match: "path" as const },
    { href: "/passed", label: "Passed", count: board.counts.passed, match: "path" as const },
  ];
  const plan = [
    { href: "/worknow", label: "Work now", count: work_.counts.now, match: "path" as const },
    { href: "/ideas", label: "Ideas", count: ideas.open, match: "path" as const },
    { href: "/analytics", label: "Analytics", match: "path" as const },
  ];
  return (
    <aside className="rail">
      <Link href="/" className="brand">JobOps</Link>
      <Suspense fallback={null}><Nav work={work} record={record} plan={plan} /></Suspense>
      <Live />
      <div className="outlinks">
        <a href="http://localhost:7777/" target="_blank" rel="noreferrer">Old board</a>
      </div>
    </aside>
  );
}
