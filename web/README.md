# JobOps web (Next.js)

The board for the JobOps pipeline. It is a local app: it reads and writes the files in this repo (`inbox/`, `applications/`) and talks to no server of its own. The rules are not in this folder. Every decision about a job lives in `../scripts/lib/` and is tested there; this app only draws it.

    cd web
    npm install
    npm run build && npm start      # http://127.0.0.1:7778
    npm run dev                     # same port, reloads the web code (not ../scripts)
    npm run typecheck

## Pages

| Route | Shows |
|---|---|
| `/` | The board: Drafts, Follow-ups, New leads, Lower grades (`?tab=drafts`, and `?open=<card>` opens one) |
| `/applied`, `/passed` | The record, with Gmail links and Undo |
| `/worknow` | What needs you today, with Copy now for each message to send |
| `/ideas` | The notes planner |
| `/analytics` | Graphs and sentences from `scripts/analytics.mjs` |

## API (all local)

| Route | Does |
|---|---|
| `POST /api/jobs/move` | One endpoint for every move (pass, mark sent, followed up, ghosted, ...). Exact line hashes, an allowed-moves table, a journal. |
| `POST /api/jobs/work` | **Work it**: decide the lead, put it in Drafts, hand the work to Claude (live session or queue). |
| `POST /api/jobs/proceed` | Remember that you chose to proceed with a draft, so its next steps stay open. |
| `POST /api/jobs/undo` | Undo a move by its journal id; withdraws the Claude request if it has not started. |
| `POST /api/jobs/preview` | What a move would change, with nothing written. |
| `GET/POST /api/ideas`, `PATCH/DELETE /api/ideas/[id]` | The planner. Delete only works on a dropped idea. |
| `GET /api/file`, `POST /api/open` | A resume or letter PDF from `applications/{slug}/`, and reveal that folder in Finder. Nothing else can be opened. |
| `GET /api/live` | Is a Claude session listening (the sidebar polls this). |

## Where the logic is

| Module (`scripts/lib/`) | Owns |
|---|---|
| `transitions.mjs` | The one writer of `leads.md`, `signals.md` and `tracker.md`: exact identity, allowed moves, lock, all-or-nothing write, journal, undo |
| `jobflow.mjs`, `bridge.mjs` | Work it, and the hand-off to a live session or the next one |
| `referral-match.mjs`, `nextsteps.mjs` | Who can refer you for a posting, the message to send now, and the steps after Proceed |
| `worknow-board.mjs` | Work now ranking |
| `gmail.mjs`, `outreach-read.mjs` | Gmail links (compose never sends) and parsing `outreach.md` |
| `ideas.mjs`, `board-state.mjs` | The planner, and what the board remembers (which drafts you proceeded with) |
| `web/lib/chartmath.ts` | Axis ticks, scales, paths and the calendar layout for the graphs |

## Tests

    node --test ../scripts/lib/transitions.test.mjs ../scripts/lib/transitions.work.test.mjs \
      ../scripts/lib/transitions.fuzz.test.mjs ../scripts/lib/jobflow.test.mjs \
      ../scripts/lib/referral-match.test.mjs ../scripts/lib/nextsteps.test.mjs ../scripts/lib/board-logic.test.mjs \
      ../scripts/lib/ideas.test.mjs ../scripts/lib/worknow-board.test.mjs ../scripts/lib/analytics-contract.test.mjs \
      lib/chartmath.test.ts

Run them after any change to the engine or a page that depends on it.

## Good to know

- The old board (`node scripts/actions.mjs`, :7777) still carries the ask bar, emails as copy boxes, the creative panel, and the Referrals, Network and Signals tabs. Port those here, then retire it.
- **Work it** only starts work at once while a Claude Code session is listening (`/go-live` in that session). The sidebar says whether one is.
- Nothing in this app sends, submits or messages anyone. Gmail buttons open a draft window; copy buttons put text on your clipboard.
