/** Shared by the tests: a throwaway repo root with leads.md, tracker.md and applications/. Not a test file. */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const HEADER = "| date | company | role | grade | channel | framing | ats | status | next follow-up | notes |\n|------|---------|------|-------|---------|---------|-----|--------|----------------|-------|";
export const row = (company, status, fu = "none", role = "Backend") => `| 2026-11-01 | ${company} | ${role} | B | email | backend | 80 | ${status} | ${fu} | a note |`;
export const lead = (name, box = " ", extra = "") => `- [${box}] **${name}** — Backend | B | posted 2026-11-01 | https://example.com/${name.replace(/\W/g, "")} | why: fits${extra}`;

export function fixture({ leads = [], tracker = [], folders = [], referrals = "" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "jobops-t-"));
  mkdirSync(join(root, "inbox"), { recursive: true });
  mkdirSync(join(root, "applications"), { recursive: true });
  for (const f of folders) mkdirSync(join(root, "applications", f), { recursive: true });
  writeFileSync(join(root, "inbox", "leads.md"), ["# Leads", "", ...leads, ""].join("\n"));
  writeFileSync(join(root, "applications", "tracker.md"), ["# Application Tracker", "", HEADER, ...tracker, ""].join("\n"));
  if (referrals) writeFileSync(join(root, "inbox", "referrals.md"), referrals);
  return {
    root, opts: { root },
    read: (p) => readFileSync(join(root, p), "utf8"),
    write: (p, t) => { mkdirSync(join(root, p.split("/").slice(0, -1).join("/")), { recursive: true }); writeFileSync(join(root, p), t); },
    done: () => rmSync(root, { recursive: true, force: true }),
  };
}
