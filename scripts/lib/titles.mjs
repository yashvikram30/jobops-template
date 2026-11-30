/**
 * Title filters shared by every scout that reads a company's own job board.
 *
 * board-scout.mjs kept these inline; lib/careers.mjs needs the same three, and gates.mjs had a
 * near-copy of the senior one. One implementation, per the repo's rule (see keywords.mjs).
 */

// An engineering role. Title-based, because a JD body says "engineering" even for a PM req.
export const ENG_HINT = /\b(engineer|developer|programmer|swe|sde|architect|devops|sre|full.?stack|backend|back.end|frontend|front.end|cto|technical lead)\b/i;

// Clearly not an engineering seat.
export const NON_ENG = /\b(designer|design|marketing|sales|recruit\w*|customer (support|success)|community manager|content writer|copywriter|account (executive|manager)|social media|non.tech|product manager|project manager|program manager|chief of staff|video editor|editor|analyst|accountant|hr\b|people ops|operations manager|business development|partnerships?|writer|translator|tutor|teacher|virtual assistant|bookkeep\w*|paralegal|nurse|therapist)\b/i;

// A title above a 2027 new grad's level. A wall, not a stretch.
// Level III and up ("Engineer III", "SDE 3", "Developer IV") counts as senior too.
export const SENIOR_TITLE = /\b(senior|staff|principal|lead|head of|vp of|vice president|director|chief|architect|distinguished|manager|sr\.?)\b|\b(engineer|developer|sde|swe)\s*[- ]?(iii|iv|v|[3-9])\b/i;

// Level II ("Engineer II", "SDE 2") is the 2-4 year band: not a wall for the pre-filter, but graded down.
export const MID_LEVEL_TITLE = /\b(engineer|developer|sde|swe)\s*[- ]?(ii|2)\b/i;
