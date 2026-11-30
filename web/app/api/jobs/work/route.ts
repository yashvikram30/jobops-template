import { NextResponse } from "next/server";
import { workIt } from "@/lib/jobops";

export const dynamic = "force-dynamic";

/** Work it: decide the lead, put it in Drafts, hand the work to Claude. The rules live in scripts/lib/jobflow.mjs. */
export async function POST(req: Request) {
  const b = await req.json().catch(() => null);
  if (!b?.company || typeof b.company !== "string") return NextResponse.json({ ok: false, code: "BAD_REQUEST", message: "a company is required" }, { status: 400 });
  const r = await workIt({
    company: b.company, leadHash: typeof b.leadHash === "string" ? b.leadHash : undefined, cardId: typeof b.cardId === "string" ? b.cardId.slice(0, 80) : undefined,
    title: typeof b.title === "string" ? b.title.slice(0, 200) : undefined, info: b.info && typeof b.info === "object" ? b.info : undefined,
  });
  return NextResponse.json(r, { status: r.ok ? 200 : r.code === "LOCKED" ? 423 : r.code === "IO" ? 500 : 409 });
}
