/**
 * nextsteps.mjs: what to do after you decide to proceed with a draft. Pure: given what is on disk, it returns the
 * ordered steps, each with a state and the actions it offers. The page only draws it.
 *
 * The order is the referral lane in CLAUDE.md: ask for a referral first, and the moment an ask is sent the job
 * moves to apply directly (the 24 hours decide the person, not the job). Then the folder, then the send, then Mark sent.
 *
 * Step state: done, current (the next thing to do), todo, blocked (waiting on Claude, not on you).
 * Action kinds the page understands: open (a URL), copy (text), file (a file in the job's folder),
 * reveal (the folder in Finder), move (a board move), ask (a request for Claude to copy into chat).
 */
const FILE_LABELS = [["your_name_resume.pdf", "Resume"], ["resume.pdf", "Resume"], ["cover-letter.pdf", "Cover letter"]];
const dayDiff = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);

/**
 * @param {object} j
 * @param {string} j.company
 * @param {string} j.today
 * @param {string|null} j.applyBy             YYYY-MM-DD
 * @param {string|null} j.closes
 * @param {string} j.slug                     applications/{slug}, or "" when no folder exists
 * @param {{has: Record<string, boolean>, files: string[]}|null} j.folder
 * @param {object} j.referral                 summary from referral-match.summarize
 * @param {{to: string, apply: {subject: string, body: string}|null}} j.email
 * @param {{label: string, href: string}[]} j.links
 * @param {{label: string, url: string}[]} j.gmail
 * @param {import("./transitions.mjs").MoveRequest} j.sentRequest   the "Mark sent" move
 */
export function nextSteps(j) {
  const late = !!j.applyBy && j.applyBy < j.today;
  const closing = !!j.closes && dayDiff(j.closes, j.today) <= 1;
  const r = j.referral || { total: 0 };
  const steps = [];

  // 1. referral
  {
    const s = { id: "referral", title: "", detail: "", state: "todo", actions: [] };
    if (r.referred) {
      Object.assign(s, { state: "done", title: "A referral is in", detail: `${r.referred} referred you. Apply through their referral link.` });
    } else if (r.askSent) {
      Object.assign(s, { state: "done", title: "Referral ask is out", detail: `Sent to ${list(r.sentNames)}. Apply directly now; the 24 hours only decide who stays on the list.` });
    } else if (late || closing) {
      Object.assign(s, { state: "done", title: "Skip the referral wait", detail: late ? `The apply-by date (${j.applyBy}) has passed. Apply directly.` : `The posting closes ${j.closes}. Apply directly.` });
    } else if (!r.total) {
      Object.assign(s, { state: "current", title: "Find people who can refer you", detail: `No referral route is on file for ${j.company}. Ask Claude to find three or more, an your college alumnus first.`,
        actions: [{ kind: "ask", label: "Copy request for Claude", text: `find three referral people for ${j.company}` }] });
    } else if (r.allClosed) {
      Object.assign(s, { state: "done", title: "Referral route is closed", detail: "Everyone on the list is closed or silent. Apply directly." });
    } else {
      const n = r.toContact;
      Object.assign(s, { state: "current", title: `Ask ${n} ${n === 1 ? "person" : "people"} for a referral`, detail: `Send the invite or ask drafted for ${list(r.toContactNames)}, then tell Claude it is sent so the job can move on.` });
    }
    steps.push(s);
  }

  // 2. the folder
  {
    const f = j.folder;
    const s = { id: "folder", title: "", detail: "", state: "todo", actions: [] };
    if (!f) {
      Object.assign(s, { state: "blocked", title: "Claude is still preparing the folder", detail: "Nothing is in applications/ for this job yet. It appears once Claude has worked it." });
    } else {
      const missing = [];
      if (!f.has.resume) missing.push("resume");
      if (!f.has.coverLetter) missing.push("cover letter");
      if (!f.has.outreach && !j.email?.to) missing.push("outreach");
      if (missing.length) Object.assign(s, { state: "current", title: "Finish the folder", detail: `Missing: ${list(missing)}. Ask Claude to complete it, or send without if it is not needed.` });
      else Object.assign(s, { state: "done", title: "The folder is ready", detail: "Dossier, resume, cover letter and outreach are in place. Read the resume and the letter once." });
      for (const [name, label] of FILE_LABELS) if (f.files?.includes(name)) s.actions.push({ kind: "file", label, slug: j.slug, name });
      s.actions.push({ kind: "reveal", label: "Open folder", slug: j.slug });
    }
    steps.push(s);
  }

  // 3. send
  {
    const s = { id: "send", title: "Send the application", detail: "", state: "todo", actions: [] };
    if (j.email?.to) s.detail = `Email ${j.email.to}${j.email.apply ? `, subject "${j.email.apply.subject}"` : ""}. Gmail opens a draft; it never sends.`;
    else if (j.links?.length) s.detail = "Apply on the company's page, with the resume and the cover letter from the folder.";
    else s.detail = "Send or submit it by the route in the folder.";
    for (const g of j.gmail || []) if (j.email?.to && /draft|compose/i.test(g.label)) s.actions.push({ kind: "open", label: g.label, url: g.url });
    for (const l of j.links || []) s.actions.push({ kind: "open", label: l.label, url: l.href });
    if (j.email?.apply) s.actions.push({ kind: "copy", label: "Copy email", text: j.email.apply.body });
    steps.push(s);
  }

  // 4. mark sent
  steps.push({
    id: "sent", title: "Mark it sent", state: "todo",
    detail: "Press this after you have sent it. The job moves to Applied and a 7-day follow-up starts when there is someone to follow up with.",
    actions: [{ kind: "move", label: "Mark sent", request: j.sentRequest }],
  });

  // The first step that is not done is the one to do now. A send step is never marked current while the
  // folder is still blocked on Claude, and it is current at once when the deadline has passed.
  const firstOpen = steps.findIndex((s) => s.state !== "done");
  const idx = firstOpen === -1 ? steps.length - 1 : firstOpen;
  for (let i = 0; i < steps.length; i++) {
    if (i !== idx && steps[i].state === "current") steps[i].state = "todo";   // only the first open step is the one to do now
    if (i === idx && steps[i].state === "todo") steps[i].state = "current";
  }
  return { steps, current: idx };
}

const list = (a) => (a.length <= 1 ? a.join("") : a.length === 2 ? a.join(" and ") : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`);
