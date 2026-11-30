import { NextResponse } from "next/server";
import { setProceeding } from "@/lib/jobops";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const b = await req.json().catch(() => null);
  if (!b || typeof b.hash !== "string" || typeof b.on !== "boolean") return NextResponse.json({ ok: false, code: "BAD_REQUEST", message: "a draft id and on or off are required" }, { status: 400 });
  const r = await setProceeding(b.hash, b.on);
  return NextResponse.json(r, { status: r.ok ? 200 : r.code === "BAD_REQUEST" ? 400 : 423 });
}
