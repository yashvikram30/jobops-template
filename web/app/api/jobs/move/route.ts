import { NextResponse } from "next/server";
import { moveJob } from "@/lib/jobops";
import type { MoveRequest } from "@/lib/types";

export const dynamic = "force-dynamic";

const TARGETS = new Set(["passed", "applied", "followed-up", "ghosted", "replied", "screening", "interview", "offer", "rejected", "closed", "hold", "drafted"]);

/** One endpoint for every move. The body is validated here; the rules live in scripts/lib/transitions.mjs. */
export async function POST(req: Request) {
  let body: Partial<MoveRequest>;
  try { body = await req.json(); } catch { return NextResponse.json({ ok: false, code: "BAD_REQUEST", message: "body is not JSON" }, { status: 400 }); }
  if (!body.company || typeof body.company !== "string" || !body.to || !TARGETS.has(body.to)) {
    return NextResponse.json({ ok: false, code: "BAD_REQUEST", message: "company and a valid target are required" }, { status: 400 });
  }
  const clean: MoveRequest = {
    company: body.company,
    to: body.to,
    leadHash: typeof body.leadHash === "string" ? body.leadHash : undefined,
    trackerHash: typeof body.trackerHash === "string" ? body.trackerHash : undefined,
    followUp: typeof body.followUp === "string" ? body.followUp : undefined,
    info: body.info && typeof body.info === "object" ? body.info : undefined,
  };
  const result = await moveJob(clean);
  return NextResponse.json(result, { status: result.ok ? 200 : result.code === "LOCKED" ? 423 : result.code === "IO" ? 500 : 409 });
}
