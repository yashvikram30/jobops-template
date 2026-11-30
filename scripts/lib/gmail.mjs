/**
 * gmail.mjs: the Gmail links a job can offer. Pure. Nothing here sends: compose only opens a draft window.
 *
 * Which inbox is which (the user, 2026-10-23): applications go out from /u/3 (you; it was /u/0 until the Chrome accounts moved, 2026-11-09), and company replies
 * land in /u/2 (you, the resume address). So drafts and sent mail are searched on /u/3 and replies on /u/2.
 */
const SEND = 3;
const REPLY = 2;
const enc = encodeURIComponent;
const base = (u) => `https://mail.google.com/mail/u/${u}/`;
const plainName = (c) => String(c || "").replace(/\s*\(.*?\)\s*/g, " ").replace(/[^\p{L}\p{N}\s.&-]/gu, " ").replace(/\s+/g, " ").trim();

/**
 * @param {{company: string, to?: string, block?: {subject: string, body: string}|null, status?: string}} job
 * @returns {{label: string, url: string, primary?: boolean}[]}  best link first
 */
export function gmailLinks({ company, to = "", block = null, status = "drafted" }) {
  const name = plainName(company);
  const links = [];
  const sent = ["sent", "followed-up", "replied", "screening", "interview", "offer", "rejected", "ghosted", "closed"].includes(status);
  const compose = to && block ? { label: "Open draft in Gmail", url: `${base(SEND)}?view=cm&fs=1&to=${enc(to)}&su=${enc(block.subject)}&body=${enc(block.body)}` } : null;
  const drafts = { label: "Gmail drafts", url: `${base(SEND)}#search/${enc(`in:drafts ${name}`)}` };
  const thread = to ? { label: "Sent thread", url: `${base(SEND)}#search/${enc(`to:${to}`)}` } : { label: "Sent mail", url: `${base(SEND)}#search/${enc(`in:sent ${name}`)}` };
  const replies = { label: "Replies", url: `${base(REPLY)}#search/${enc(to ? `from:${to.split("@")[1] || name}` : name)}` };
  if (sent) links.push(thread, replies, drafts);
  else links.push(...(compose ? [compose] : []), drafts, ...(to ? [thread] : []), replies);
  return links.map((l, i) => ({ ...l, primary: i === 0 }));
}
