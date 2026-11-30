import { execFile } from "node:child_process";
import { NextResponse } from "next/server";
import { folderPath } from "@/lib/jobops";

export const dynamic = "force-dynamic";

/** Reveal a job's folder in Finder. The slug is checked against applications/ and nothing else can be opened. */
export async function POST(req: Request) {
  const b = await req.json().catch(() => null);
  const p = b && typeof b.slug === "string" ? folderPath(b.slug) : null;
  if (!p) return NextResponse.json({ ok: false, code: "NOT_FOUND", message: "that folder does not exist" }, { status: 404 });
  await new Promise<void>((resolve) => execFile("open", [p], () => resolve()));
  return NextResponse.json({ ok: true });
}
