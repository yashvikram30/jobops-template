/** Shapes shared by the server data layer, the API routes and the client components. */

export type Grade = "A" | "B" | "C" | "D" | "F" | "?";

/** What a move button sends. `leadHash` and `trackerHash` pin the exact line, so a name can never pick the wrong one. */
export type MoveRequest = {
  company: string;
  to: "passed" | "applied" | "drafted" | "followed-up" | "ghosted" | "replied" | "screening" | "interview" | "offer" | "rejected" | "closed" | "hold";
  leadHash?: string;
  trackerHash?: string;
  followUp?: string;
  info?: { role?: string; grade?: string; channel?: string; slug?: string };
};

/** "Work it": decide the lead, put it in Drafts, and hand the work to Claude. */
export type WorkRequest = {
  company: string;
  leadHash?: string;
  cardId?: string;
  title?: string;
  info?: { role?: string; grade?: string; channel?: string; slug?: string };
};

export type Failure = { ok: false; code: string; message: string; candidates?: { hash: string; line: number; text: string }[] };
export type MoveResult = { ok: true; noop: boolean; id: string | null; summary: string; warnings: string[]; dispatched?: boolean; queued?: { via: "session" | "intent"; id: string } | null } | Failure;

export type Action =
  | { kind: "move"; label: string; request: MoveRequest; tone?: "primary" | "danger" | "plain"; confirm?: string }
  | { kind: "work"; label: string; request: WorkRequest; tone?: "primary" | "danger" | "plain" }
  | { kind: "proceed"; label: string; hash: string; on: boolean; tone?: "primary" | "danger" | "plain" };

export type RefPerson = {
  name: string; role: string; company: string; degree: string; mutuals: string;
  state: string; group: string; stateText: string; date: string; why: string; url: string;
  drafts: { label: string; text: string }[];
  scope: "posting" | "company"; nudgeDue: boolean;
};
export type RefSummary = { total: number; referred: string | null; askSent: boolean; sentNames: string[]; toContact: number; toContactNames: string[]; replied: string[]; allClosed: boolean };

export type StepAction =
  | { kind: "open"; label: string; url: string }
  | { kind: "copy"; label: string; text: string }
  | { kind: "ask"; label: string; text: string }
  | { kind: "file"; label: string; slug: string; name: string }
  | { kind: "reveal"; label: string; slug: string }
  | { kind: "move"; label: string; request: MoveRequest };
export type Step = { id: string; title: string; detail: string; state: "done" | "current" | "todo" | "blocked"; actions: StepAction[] };

export type GmailLink = { label: string; url: string; primary?: boolean };

export type JobCard = {
  id: string;
  company: string;
  role: string;
  grade: Grade;
  why: string;
  links: { label: string; href: string }[];
  /** Short facts shown as quiet text beside the title (status, age). */
  meta: string[];
  /** Apply-by clock. daysLeft counts down to 0; negative means it has passed. */
  deadline?: { label: string; daysLeft: number; late: boolean };
  warn?: string;
  actions: Action[];
  folder?: string;
  postedDays?: number;
  closes?: string;
  draftedOn?: string;
  /** People who can refer you for this posting, from inbox/referrals.md. */
  referrals?: { people: RefPerson[]; summary: RefSummary };
  /** Present on a draft: what is in the folder. */
  readiness?: { label: string; ok: boolean }[];
  /** Present on a draft: the tracker-row hash that "Proceed" is remembered under. */
  hash?: string;
  proceeding?: boolean;
  steps?: { steps: Step[]; current: number };
  gmail?: GmailLink[];
};

export type ListRow = {
  id: string;
  company: string;
  role: string;
  grade: Grade;
  status: string;
  date: string;
  followUp: string;
  channel: string;
  folder: string;
  gmail?: GmailLink[];
  referrals?: { people: RefPerson[]; summary: RefSummary };
  /** Present when the row can be undone from the journal. */
  undoId?: string;
};

export type Tab = { key: string; label: string; title: string; hint: string; empty: string; cards: JobCard[] };

export type Board = {
  today: string;
  tabs: Tab[];
  counts: { applied: number; passed: number; drafted: number; leads: number };
};

export type WorkRow = {
  id: string; who: string; grade: string; tab: string; cardId?: string; tier: number; rank: number;
  reasons: { tier: number; kind: string; text: string }[];
  sub?: string; job?: string; url?: string;
  /** The message to send this person right now, when there is one. */
  message?: { label: string; text: string };
};
export type WorkNow = { today: string; rows: WorkRow[]; counts: { now: number; soon: number } };

export type IdeaStatus = "idea" | "planned" | "doing" | "done" | "dropped";
export type Idea = { id: string; title: string; notes: string; status: IdeaStatus; tags: string[]; due: string | null; company: string; created: string; updated: string };
export type IdeaPatch = Partial<Pick<Idea, "title" | "notes" | "status" | "tags" | "due" | "company">>;
export type IdeaResult = { ok: true; noop?: boolean; idea?: Idea } | Failure;
