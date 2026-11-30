import "server-only";
import { cache } from "react";
import path from "node:path";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { Idea, IdeaPatch, IdeaResult, WorkNow, WorkRow, Action, Board, GmailLink, Grade, JobCard, ListRow, MoveRequest, MoveResult, RefPerson, RefSummary, WorkRequest } from "./types";

/**
 * The server-side data layer. It never re-parses leads.md, tracker.md or referrals.md, and it never decides
 * what a move is allowed to do. It calls the repo's own modules (state, transitions, jobflow, referral-match,
 * nextsteps, gmail, outreach-read, board-state), loaded from their real paths at runtime so `import.meta.url`
 * inside them is the repo and not a bundle chunk. All the logic worth testing lives there and is tested there.
 */
const REPO = process.env.JOBOPS_ROOT || path.resolve(/*turbopackIgnore: true*/ process.cwd(), "..");

/* eslint-disable @typescript-eslint/no-explicit-any */
async function load(rel: string): Promise<any> {
  const href = pathToFileURL(path.join(REPO, rel)).href;
  return import(/* webpackIgnore: true */ /* turbopackIgnore: true */ href);
}
const mods = cache(async () => {
  const [S, T, F, R, M, N, G, O, B, W, I, A] = await Promise.all([
    load("scripts/lib/state.mjs"), load("scripts/lib/transitions.mjs"), load("scripts/lib/jobflow.mjs"), load("scripts/lib/referrals.mjs"),
    load("scripts/lib/referral-match.mjs"), load("scripts/lib/nextsteps.mjs"), load("scripts/lib/gmail.mjs"), load("scripts/lib/outreach-read.mjs"), load("scripts/lib/board-state.mjs"),
    load("scripts/lib/worknow-board.mjs"), load("scripts/lib/ideas.mjs"), load("scripts/analytics.mjs"),
  ]);
  return { S, T, F, R, M, N, G, O, B, W, I, A };
});

const lines = (file: string): string[] => {
  try { return readFileSync(/*turbopackIgnore: true*/ path.join(REPO, file), "utf8").split("\n"); } catch { return []; }
};
const GRADES = new Set(["A", "B", "C", "D", "F"]);
const grade = (g: unknown): Grade => (GRADES.has(String(g || "").replace(/\*/g, "").toUpperCase()) ? (String(g).replace(/\*/g, "").toUpperCase() as Grade) : "?");
const gradeRank: Record<string, number> = { A: 0, B: 1, C: 2, D: 3, F: 4, "?": 5 };
const plain = (s: unknown) => String(s ?? "").replace(/\*\*/g, "").replace(/`/g, "").trim();
/** Cut at a word boundary, never mid-word, and say so with an ellipsis. */
const clip = (s: unknown, n: number) => { const t = plain(s); if (t.length <= n) return t; const cut = t.slice(0, n).replace(/\s+\S*$/, ""); return `${cut.replace(/[,.;:\s]+$/, "")}…`; };
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Apply-by rule (CLAUDE.md): the later of posted + 3 days and found + 2 days. */
function applyBy(posted: string | null, found: string | null): string | null {
  const c = [posted && addDays(posted, 3), found && addDays(found, 2)].filter(Boolean) as string[];
  return c.length ? c.sort().pop()! : null;
}
function deadlineOf(by: string | null, today: string): JobCard["deadline"] {
  if (!by) return undefined;
  const daysLeft = dayDiff(by, today);
  return { daysLeft, late: daysLeft < 0, label: daysLeft < 0 ? `${plural(-daysLeft, "day")} past apply-by` : daysLeft === 0 ? "Apply today" : daysLeft === 1 ? "1 day left" : `${daysLeft} days left` };
}
const linkList = (links: string[], hnId: string | null) => {
  const urls = [...new Set([...(links || []), hnId ? `https://news.ycombinator.com/item?id=${hnId}` : ""].filter(Boolean))];
  return urls.map((href, i) => ({ href, label: href.includes("ycombinator.com") ? "HN thread" : i === 0 ? "Posting" : `Link ${i + 1}` }));
};
const words = (t: string) => new Set(String(t || "").toLowerCase().match(/[a-z0-9+#]{4,}/g) || []);
const overlap = (a: string, b: string) => { const x = words(a), y = words(b); let n = 0; for (const w of x) if (y.has(w)) n++; return n; };

/** The lead line that belongs to a tracker row: the only one for the company, else the best role match, else none. */
function leadFor(leads: any[], row: any): any | null {
  const same = leads.filter((l) => l.key === row.key);
  if (same.length <= 1) return same[0] || null;
  const scored = same.map((l) => ({ l, n: overlap(`${l.name} ${l.role}`, row.role) })).sort((a, b) => b.n - a.n);
  return scored[0].n > 0 && scored[0].n > scored[1].n ? scored[0].l : null;
}

export const getBoard = cache(async (): Promise<Board> => {
  const { S, T, R, M, N, G, O, B } = await mods();
  const st = S.loadState();
  const today: string = st.today || S.TODAY();
  const leadFile = lines("inbox/leads.md");
  const trackerFile = lines("applications/tracker.md");
  const leads = S.loadLeads() as any[];
  const tracker = S.loadTracker() as any[];
  const people = R.loadReferrals() as any[];
  const folders = new Map<string, any>((S.loadFolders() as any[]).map((f) => [f.slug, f]));
  const proceeding: Set<string> = B.proceedingSet(REPO);
  const hashOf = (file: string[], line: number): string => T.lineHash(file[line] ?? "");

  const refsFor = (company: string, role: string) => {
    const r = M.referralsForJob(people, { company, role }, today);
    return { people: r.people as RefPerson[], summary: r.summary as RefSummary };
  };
  const slugFor = (row: any): string => {
    const m = `${row.notes} ${row.channel} ${row.framing}`.match(/applications\/([a-z0-9][a-z0-9-]*)/g) || [];
    for (const hit of m) { const slug = hit.replace("applications/", ""); if (folders.has(slug)) return slug; }
    return st.companies.get(row.key)?.folder?.slug || "";
  };

  const sentKeys = new Set<string>(tracker.filter((r) => S.APPLIED_STATUSES.includes(r.status)).map((r) => r.key));
  const undecided = leads.filter((l) => l.box === " " || l.box === ">");

  // One card per lead LINE, never per company: a company can hold several postings (Amazon has six).
  const leadCard = (l: any): JobCard => {
    const leadHash = hashOf(leadFile, l.line);
    const by = applyBy(l.posted, l.found);
    const meta: string[] = [];
    if (l.posted) meta.push(`posted ${plural(Math.max(0, dayDiff(today, l.posted)), "day")} ago`);
    if (l.closes) meta.push(`closes ${l.closes}`);
    const info = { role: plain(l.role).split(/ \| /)[0].slice(0, 140), grade: l.grade === "?" ? "" : l.grade };
    const actions: Action[] = [
      { kind: "work", label: "Work it", tone: "primary", request: { company: l.name, leadHash, cardId: `lead-${leadHash}`, title: `${l.name}: ${info.role}`, info } },
      { kind: "move", label: "Pass", tone: "danger", request: { company: l.name, to: "passed", leadHash } },
    ];
    return {
      id: `lead-${leadHash}`, company: l.name, role: clip(l.role, 240), grade: grade(l.grade), why: clip(l.why, 420),
      links: linkList(l.links, l.hnId), meta, deadline: deadlineOf(by, today),
      postedDays: l.posted ? Math.max(0, dayDiff(today, l.posted)) : undefined, closes: l.closes || undefined,
      warn: sentKeys.has(l.key) ? "This company already has a sent application (possibly another posting). Check before working this one." : undefined,
      actions, referrals: refsFor(l.name, l.role),
    };
  };
  const byFresh = (a: any, b: any) => (gradeRank[grade(a.grade)] - gradeRank[grade(b.grade)]) || String(b.posted || b.found || "").localeCompare(String(a.posted || a.found || ""));
  const fresh = undecided.filter((l) => /^[AB]$/i.test(l.grade)).sort(byFresh).map(leadCard);
  const lower = undecided.filter((l) => !/^[AB]$/i.test(l.grade)).sort(byFresh).map(leadCard);

  // Drafts: a tracker row that says drafted or hold, usually from "Work it". Pass or Proceed; Proceed opens the next steps.
  const drafts: JobCard[] = tracker
    .filter((r) => r.status === "drafted" || r.status === "hold")
    .map((r): JobCard => {
      const trackerHash = hashOf(trackerFile, r.line);
      const ld = leadFor(leads, r);
      const leadHash = ld ? hashOf(leadFile, ld.line) : undefined;
      const slug = slugFor(r);
      const folder = slug ? folders.get(slug) : null;
      const out = slug ? O.readOutreach(REPO, slug) : { to: "", blocks: [] };
      const to: string = (String(r.channel).match(EMAIL) || [])[0] || out.to || "";
      const block = O.applicationBlock(out.blocks);
      const gmail: GmailLink[] = G.gmailLinks({ company: r.company, to, block, status: r.status });
      const by = ld ? applyBy(ld.posted, ld.found) : null;
      const refs = refsFor(r.company, r.role);
      const isProceeding = proceeding.has(trackerHash);
      const links = ld ? linkList(ld.links, ld.hnId) : [];
      const sentRequest: MoveRequest = { company: r.company, to: "applied", trackerHash, leadHash };
      const flow = N.nextSteps({
        company: r.company, today, applyBy: by, closes: ld?.closes || null, slug,
        folder: folder ? { has: folder.has, files: folder.files } : null,
        referral: refs.summary, email: { to, apply: block ? { subject: block.subject, body: block.body } : null },
        links, gmail, sentRequest,
      });
      const has = folder?.has || {};
      const prepared = !!(folder && has.dossier && has.resume);
      const actions: Action[] = [
        { kind: "proceed", label: isProceeding ? "Back to draft" : "Proceed", tone: isProceeding ? "plain" : "primary", hash: trackerHash, on: !isProceeding },
        { kind: "move", label: "Pass", tone: "danger", request: { company: r.company, to: "passed", trackerHash, leadHash } },
      ];
      return {
        id: `draft-${trackerHash}`, hash: trackerHash, company: r.company, role: clip(r.role, 240), grade: grade(r.grade),
        why: clip(r.notes, 420), links, gmail, referrals: refs, proceeding: isProceeding,
        meta: [`${r.status === "hold" ? "On hold" : "Drafted"} ${r.statusDate || r.date || ""}`.trim()],
        deadline: deadlineOf(by, today),
        postedDays: ld?.posted ? Math.max(0, dayDiff(today, ld.posted)) : undefined, closes: ld?.closes || undefined, draftedOn: r.statusDate || r.date || undefined,
        warn: prepared ? undefined : folder ? "The folder is not finished yet. Claude may still be working on it." : "Claude has not produced a folder for this yet. If you pressed Work it, it is queued or running.",
        readiness: [
          { label: "Dossier", ok: !!has.dossier }, { label: "Resume", ok: !!has.resume },
          { label: "Cover letter", ok: !!has.coverLetter }, { label: "Outreach", ok: !!has.outreach },
        ],
        folder: slug ? `applications/${slug}/` : undefined,
        steps: isProceeding ? flow : undefined, actions,
      };
    })
    .sort((a, b) => Number(b.proceeding) - Number(a.proceeding) || (a.deadline?.daysLeft ?? 99) - (b.deadline?.daysLeft ?? 99));

  // Follow-ups: the clock in state.mjs already decides who is overdue.
  const followups: JobCard[] = [];
  for (const c of st.companies.values() as Iterable<any>) {
    if (!c.overdue) continue;
    const row = (c.tracker || []).find((r: any) => r.status === c.status) || c.tracker?.[0];
    if (!row) continue;
    const trackerHash = hashOf(trackerFile, row.line);
    const second = c.status === "followed-up";
    const days = c.followUp ? Math.max(0, dayDiff(today, c.followUp)) : 0;
    const slug = slugFor(row);
    const out = slug ? O.readOutreach(REPO, slug) : { to: "", blocks: [] };
    const to: string = (String(row.channel).match(EMAIL) || [])[0] || out.to || "";
    followups.push({
      id: `followup-${trackerHash}`, company: c.display, role: clip(c.role, 240), grade: grade(c.grade),
      why: second ? "Two touches are out with no reply. Confirm on the live thread, then mark ghosted; do not send a third message." : clip(c.notes, 320),
      links: [], gmail: G.gmailLinks({ company: c.display, to, status: c.status }),
      meta: [`${c.status === "followed-up" ? "Followed up" : "Sent"} ${c.since || ""}`.trim()],
      deadline: { daysLeft: -days, late: days > 0, label: days ? `${plural(days, "day")} overdue` : "Due today" },
      folder: slug ? `applications/${slug}/` : undefined,
      actions: second
        ? [{ kind: "move", label: "Mark ghosted", tone: "primary", request: { company: c.display, to: "ghosted", trackerHash }, confirm: "Mark ghosted? Check the live thread first." }]
        : [
            { kind: "move", label: "Follow-up sent", tone: "primary", request: { company: c.display, to: "followed-up", trackerHash } },
            { kind: "move", label: "They replied", tone: "plain", request: { company: c.display, to: "replied", trackerHash } },
          ],
    });
  }

  return {
    today,
    tabs: [
      { key: "drafts", label: "Drafts", title: "Drafts", hint: "Worked jobs waiting on you. Pass, or proceed to see the steps to send it. Nothing here is sent for you.", empty: "No drafts. Press Work it on a lead and it lands here.", cards: drafts },
      { key: "followups", label: "Follow-ups", title: "Follow-ups due", hint: "You owe these a message. Two touches at most, then let it go.", empty: "No follow-ups due today.", cards: followups },
      { key: "new", label: "New leads", title: "New leads", hint: "A and B postings you have not decided on, best grade first. Work it to start on one, or pass.", empty: "No new leads. Run /jobsearch to find some.", cards: fresh },
      { key: "lower", label: "Lower grades", title: "Lower grades", hint: "Weaker fits. Pass on most. Work it only if one earns the effort.", empty: "Nothing left to decide here.", cards: lower },
    ],
    counts: { applied: appliedRows(st, S, tracker, folders, G, O, people, M, today).length, passed: passedRows(leads, tracker, S).length, drafted: drafts.length, leads: undecided.length },
  };
});

function appliedRows(st: any, S: any, tracker: any[], folders: Map<string, any>, G: any, O: any, people: any[], M: any, today: string): ListRow[] {
  const out: ListRow[] = [];
  for (const c of st.companies.values() as Iterable<any>) {
    const best = (c.tracker || []).slice().sort((a: any, b: any) => (S.STATUSES[b.status]?.rank ?? -1) - (S.STATUSES[a.status]?.rank ?? -1))[0];
    if (!best || !S.APPLIED_STATUSES.includes(best.status)) continue;
    const slug = c.folder?.slug || "";
    const to: string = (String(best.channel).match(EMAIL) || [])[0] || (slug ? O.readOutreach(REPO, slug).to : "");
    const r = M.referralsForJob(people, { company: c.display, role: best.role || c.role }, today);
    out.push({
      id: c.key, company: c.display, role: plain(best.role || c.role), grade: grade(best.grade), status: best.status,
      date: best.date || "", followUp: best.followUp || best.followUpManual || "", channel: plain(best.channel).slice(0, 160),
      folder: slug ? `applications/${slug}/` : "", gmail: G.gmailLinks({ company: c.display, to, status: best.status }),
      referrals: r.people.length ? { people: r.people, summary: r.summary } : undefined,
    });
  }
  return out.sort((a, b) => (/^\d{4}/.test(b.date) ? b.date : "").localeCompare(/^\d{4}/.test(a.date) ? a.date : "") || a.company.localeCompare(b.company));
}

function passedRows(leads: any[], tracker: any[], S: any): ListRow[] {
  const applied = new Set(tracker.filter((r) => S.APPLIED_STATUSES.includes(r.status)).map((r) => r.key));
  return leads
    .filter((l) => l.box === "x" && !applied.has(l.key))
    .map((l) => ({ id: `${l.key}:${l.line}`, company: l.name, role: clip(l.role, 240), grade: grade(l.grade), status: "passed", date: l.skipped || "", followUp: "", channel: "", folder: "" }))
    .sort((a, b) => b.date.localeCompare(a.date) || a.company.localeCompare(b.company));
}

export async function getApplied(): Promise<ListRow[]> {
  const { S, G, O, R, M } = await mods();
  const st = S.loadState();
  const folders = new Map<string, any>((S.loadFolders() as any[]).map((f) => [f.slug, f]));
  return appliedRows(st, S, S.loadTracker(), folders, G, O, R.loadReferrals(), M, st.today || S.TODAY());
}

export async function getPassed(): Promise<ListRow[]> {
  const { S, T } = await mods();
  const rows = passedRows(S.loadLeads(), S.loadTracker(), S);
  const journal = T.readJournal() as any[];
  return rows.map((r) => {
    const k = S.canon(r.company);
    const e = journal.filter((j) => !j.undone && j.to === "passed" && S.canon(j.company) === k).pop();
    return e ? { ...r, undoId: e.id } : r;
  });
}

// ---- writes: thin wrappers, every rule lives in scripts/lib ----
const asResult = (r: any): MoveResult =>
  r.ok ? { ok: true, noop: !!r.noop, id: r.id ?? null, summary: r.summary, warnings: r.warnings || [], dispatched: r.dispatched, queued: r.queued ?? null }
       : { ok: false, code: r.code, message: r.message, candidates: r.candidates };

export async function moveJob(req: MoveRequest): Promise<MoveResult> { const { T } = await mods(); return asResult(T.moveJob({ ...req })); }
export async function previewMove(req: MoveRequest) { const { T } = await mods(); return T.previewMove({ ...req }); }
export async function workIt(req: WorkRequest): Promise<MoveResult> { const { F } = await mods(); return asResult(F.workIt({ ...req })); }
export async function undoMove(id: string): Promise<MoveResult> { const { F } = await mods(); const r = F.undoWork(id); return r.ok ? { ok: true, noop: !!r.noop, id, summary: r.summary, warnings: r.warnings || [] } : { ok: false, code: r.code, message: r.message }; }
/** Is a Claude session listening? The age of the heartbeat the watcher writes, never a claim. */
export async function getLive(): Promise<{ live: boolean; note?: string; reason?: string }> {
  const { B } = await mods();
  const { session } = await load("scripts/lib/bridge.mjs");
  void B;
  const s = session(REPO);
  return { live: !!s.live, note: s.note, reason: s.reason };
}
export async function setProceeding(hash: string, on: boolean) { const { B } = await mods(); return B.setProceeding(REPO, hash, on); }

/** A file inside applications/{slug}/ that is safe to show: a PDF or an image, nothing else, no path tricks. */
export function safeFile(slug: string, name: string): { path: string; type: string } | null {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(slug) || !/^[\w][\w.-]*\.(pdf|png|jpe?g)$/i.test(name)) return null;
  const p = path.join(REPO, "applications", slug, name);
  if (!p.startsWith(path.join(REPO, "applications") + path.sep) || !existsSync(p)) return null;
  const ext = name.split(".").pop()!.toLowerCase();
  return { path: p, type: ext === "pdf" ? "application/pdf" : ext === "png" ? "image/png" : "image/jpeg" };
}
export function folderPath(slug: string): string | null {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(slug)) return null;
  const p = path.join(REPO, "applications", slug);
  return existsSync(p) && readdirSync(p) ? p : null;
}

// ---- Work now: the board's own facts, ranked by scripts/lib/worknow-board.mjs ----
export const getWorkNow = cache(async (): Promise<WorkNow> => {
  const { R, W } = await mods();
  const board = await getBoard();
  const today = board.today;
  const tab = (k: string) => board.tabs.find((t) => t.key === k)?.cards ?? [];
  const people = R.loadReferrals() as any[];
  const out = W.buildWorkNowRows({
    today, people, plan: R.sweepReferrals(people, today),
    drafts: tab("drafts").map((c) => ({
      id: c.id, company: c.company, grade: c.grade, daysLeft: c.deadline?.daysLeft ?? null,
      draftedDays: c.draftedOn ? Math.max(0, dayDiff(today, c.draftedOn)) : null, postedDays: c.postedDays ?? null, closes: c.closes ?? null,
      askSent: !!c.referrals?.summary.askSent, askNames: c.referrals?.summary.sentNames ?? [], toContact: c.referrals?.summary.toContact ?? 0,
      prepared: !!c.readiness?.filter((r) => r.label === "Resume" || r.label === "Dossier").every((r) => r.ok), proceeding: !!c.proceeding,
    })),
    leads: [...tab("new").map((c) => ({ c, t: "new" })), ...tab("lower").map((c) => ({ c, t: "lower" }))].map(({ c, t }) => ({
      id: c.id, company: c.company, grade: c.grade, tab: t, daysLeft: c.deadline?.daysLeft ?? null, postedDays: c.postedDays ?? null, closes: c.closes ?? null,
    })),
    followups: tab("followups").map((c) => ({ id: c.id, company: c.company, grade: c.grade, days: Math.max(0, -(c.deadline?.daysLeft ?? 0)), second: c.actions[0]?.label === "Mark ghosted" })),
  });
  return { today, rows: out.rows as WorkRow[], counts: out.counts };
});

export async function getAnalytics(): Promise<any> { const { A } = await mods(); return A.buildAnalytics(); }

// ---- ideas: scripts/lib/ideas.mjs owns every rule ----
export async function getIdeas(includeDropped = true): Promise<Idea[]> { const { I } = await mods(); return I.listIdeas(REPO, { includeDropped }); }
export async function getIdeaCounts(): Promise<{ open: number; doing: number; overdue: number }> { const { I, S } = await mods(); return I.ideaCounts(REPO, S.TODAY()); }
export async function createIdea(fields: IdeaPatch): Promise<IdeaResult> { const { I } = await mods(); return I.addIdea(REPO, fields); }
export async function createQuickIdea(text: string): Promise<IdeaResult> { const { I } = await mods(); return I.addQuickIdea(REPO, text); }
export async function patchIdea(id: string, patch: IdeaPatch): Promise<IdeaResult> { const { I } = await mods(); return I.updateIdea(REPO, id, patch); }
export async function purgeIdea(id: string): Promise<IdeaResult> { const { I } = await mods(); return I.purgeIdea(REPO, id); }
