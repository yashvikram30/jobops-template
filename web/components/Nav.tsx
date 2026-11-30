"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

type Item = { href: string; label: string; count?: number; tab?: string; match: "tab" | "path" };

export default function Nav({ work, record, plan }: { work: Item[]; record: Item[]; plan: Item[] }) {
  const path = usePathname();
  const params = useSearchParams();
  const tab = params.get("tab");
  const firstTab = work[0]?.tab;
  const active = (i: Item) => (i.match === "path" ? path === i.href : path === "/" && (tab ?? "") === (i.tab ?? "") || (path === "/" && !tab && i.tab === firstTab));
  const render = (items: Item[]) => items.map((i) => (
    <Link key={i.href} href={i.href} className={`navlink ${active(i) ? "on" : ""}`} aria-current={active(i) ? "page" : undefined}>
      <span>{i.label}</span>
      {i.count !== undefined && <span className="n">{i.count}</span>}
    </Link>
  ));
  return (
    <nav aria-label="Sections">
      <div className="group">{render(work)}</div>
      <div className="group">{render(record)}</div>
      <div className="group">{render(plan)}</div>
    </nav>
  );
}
