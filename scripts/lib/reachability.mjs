/**
 * Reachability filter — the thing that was missing.
 *
 * 74% of everything the pipeline had ever scouted graded D/F, and geography was a factor
 * in 58% of those. Every one of them cost a judgment pass, and some cost a whole dossier,
 * to establish something a regex could have decided at scout time.
 *
 * `yc-scout.mjs` already did this against YC's structured `visa` field and dropped 151 of
 * 356 postings in a single run. This module is that idea generalised to free text, so every
 * scout can share one definition of "can the user actually take this job".
 *
 * Three outcomes, and the middle one matters:
 *   blocked  — a wall is stated. Drop it, record why.
 *   open     — remote-friendly, India or worldwide is stated, or a developed-country
 *              role states that it sponsors a visa / offers relocation. Boost it.
 *   unknown  — nothing stated either way. KEEP IT. Silence is not a wall.
 *
 * the user's constraints (profile/facts.yaml): Indian citizen, so any role in India needs no visa;
 * currently in Tokyo; open to remote worldwide; wants relocation to ANY developed country, but only
 * where the employer sponsors. So onsite and hybrid are NOT walls (unlike the original version of
 * this file, which blocked them): an onsite role is fine in India, and abroad it is only a wall when
 * the posting says there is no sponsorship or restricts applicants to a region.
 */

// Order matters: the first pattern that hits wins, so the specific carve-outs that
// RESCUE a posting are checked before the broad blocks.
const OPEN = [
  [/\bremote\s*[:(-]?\s*(worldwide|globally|global|anywhere)\b/i, "remote worldwide"],
  [/\b(work from anywhere|anywhere in the world)\b/i, "work from anywhere"],
  [/\bremote\b[^.]{0,40}\b(india|asia|apac|ist\b)/i, "remote incl. India/Asia"],
  [/\b(india|bengaluru|bangalore|mumbai|delhi|new delhi|gurugram|gurgaon|hyderabad|pune|noida|chennai|kolkata|ahmedabad|jaipur|kochi|cochin|indore|nagpur|lucknow|prayagraj|allahabad|chandigarh|thiruvananthapuram|coimbatore)\b/i, "India-based"],
  // NOTE: Japan is deliberately NOT an open location. the user's internship visa ends 25 Dec 2026, so a
  // Japan role is reachable only if the employer sponsors / accepts overseas applicants (below), or
  // the role is remote.
  [/\bapply from abroad\b|\b(open|accepts?) (to )?(applications? )?from (overseas|abroad|international)\b/i, "accepts applicants from abroad"],
  [/\bwill sponsor\b/i, "will sponsor"],
  [/\b(we|company|employer) (do|does|can|will)?\s*sponsor (work )?(visas?|permits?|work authori[sz]ation)\b/i, "sponsors visas"],
  [/\b(visa|work permit|work authori[sz]ation)\s+sponsorship\s+(is\s+)?(available|provided|offered|included|supported)\b/i, "visa sponsorship offered"],
  [/\b(visa support|relocation (assistance|support|package|bonus|budget|stipend|help)|relocation\s+(is\s+)?(available|provided|offered|covered))\b/i, "relocation support"],
  [/\b(blue card|skilled worker visa|h-?1b (sponsorship )?(available|provided|supported)|o-?1 visa)\b/i, "named visa route"],
];

/**
 * Weak openers: boilerplate that appears in company blurbs ("a globally distributed team across all
 * time zones") even on postings whose own header says "Remote - US". They only count if no wall
 * fired first, so they are checked AFTER the BLOCKED list. Found when a "Remote - US, 15+ years"
 * Chief Architect posting was marked reachable because of one sentence of company boilerplate.
 */
const OPEN_WEAK = [
  [/\b(globally distributed|fully distributed)\b/i, "fully distributed"],
  [/\bany time ?zone\b|\btimezone[- ]agnostic\b/i, "timezone agnostic"],
];

/**
 * Negation guard. "Remote is Americas & Europe only, excludes India" mentions India and would
 * otherwise read as an OPEN match — the word is there, the meaning is the opposite. Any
 * India/Asia mention sitting next to an exclusion word is disqualified from rescuing a posting.
 */
const NEGATED_REGION =
  /\b(exclud\w*|except|outside|other than|apart from|excluding|not open to|not available in)\b[^.]{0,25}\b(india|asia|apac)\b|\b(india|asia|apac)\b[^.]{0,20}\b(not eligible|excluded|not included|not supported|is out of scope)\b/i;

/**
 * A language wall is checked BEFORE any open rule: a posting that needs business-level Japanese is
 * not reachable however open its location is. "No Japanese required" must not match.
 */
const LANG_WALL = /\b(business|fluent|native)[- ](level )?japanese\b|(?<!no\s)\bjapanese (language )?(is )?(required|mandatory)\b|\bjlpt n[12]\b/i;

const BLOCKED = [
  // Work authorisation. The single biggest killer in the YC channel.
  [/\bus (citizens?|citizenship)( only| required)?\b/i, "US citizens only"],
  [/\b(us|u\.s\.)[- ]?(work )?(authoriz|authoris)ation (is )?required\b/i, "US work authorization required"],
  [/\bmust be (a )?(us|u\.s\.|american) citizen\b/i, "US citizen required"],
  // "no US visa sponsorship" and "no sponsorship available" both have to land here.
  [/\bno\b[^.]{0,20}\bsponsorship\b|\bwe (do not|don't|cannot|can't) sponsor\b|\bsponsorship (is )?not (available|offered|provided)\b/i, "no sponsorship"],
  [/\bsecurity clearance\b|\bTS\/SCI\b/i, "security clearance"],
  [/\bgreen card\b|\bcitizens? or permanent residents?\b/i, "citizen/PR only"],
  [/\bwork authoriz(ation|ed) (in|for) the (us|u\.s\.|united states)\b/i, "US work authorization"],

  // Geo-fenced "remote". Reads as remote, is not remote for someone in Tokyo / India.
  [/\bremote\s*[:(-]?\s*(us|usa|u\.s\.|united states|us[- ]based|americas|north america|canada|uk|eu|europe|emea|latam)\b/i, "remote but region-locked"],
  [/\b(us|usa|eu|uk|europe|emea|canada|latam|americas)[- ]only\b/i, "region-only"],
  // Emitted by lib/intern-lists.mjs for "Remote - Ontario, Canada" / "Remote within Poland" style rows.
  [/\bremote-region-locked\b/i, "remote but region-locked"],
  [/\bmust (be|reside|live) (located )?in the (us|u\.s\.|united states|uk|eu)\b/i, "must reside in region"],
  [/\b(us|eu|uk|canada)[- ]based (candidates?|applicants?|only)\b/i, "region-based candidates only"],
  [/\beligible to work in the (us|u\.s\.|uk|eu)\b/i, "regional work eligibility"],

  // Onsite and hybrid are deliberately NOT walls for the user: he is happy to work onsite, in India
  // with no visa and abroad wherever the employer sponsors. The original rules blocked them.
];

/** Structured location-restriction arrays (Himalayas, and anything else that ships them). */
const REGION_OK = /india|asia|apac|worldwide|global|anywhere/i;

/**
 * @param {object} input
 * @param {string} [input.text]        free-text JD / posting body
 * @param {string} [input.location]    a location string if the source has one
 * @param {string[]} [input.locationRestrictions] structured restriction list, if any
 * @param {string} [input.visa]        structured visa field, if any
 * @returns {{status:"open"|"blocked"|"unknown", reason:string}}
 */
export function reachability({ text = "", location = "", locationRestrictions, visa = "" } = {}) {
  // 1. Structured restrictions beat prose every time — no regex needed and no false positives.
  if (Array.isArray(locationRestrictions) && locationRestrictions.length) {
    const ok = locationRestrictions.some((r) => REGION_OK.test(String(r)));
    return ok
      ? { status: "open", reason: `restrictions include ${locationRestrictions.filter((r) => REGION_OK.test(String(r))).join("/")}` }
      : { status: "blocked", reason: `restricted to ${locationRestrictions.slice(0, 3).join("/")}` };
  }

  // 2. Structured visa field (YC ships this).
  if (/US citizen\/visa only/i.test(visa)) return { status: "blocked", reason: "US citizen/visa only" };
  if (/will sponsor/i.test(visa)) return { status: "open", reason: "will sponsor" };

  const hay = `${location} ${text}`;

  // 2b. A language wall beats every location rule.
  if (LANG_WALL.test(hay)) return { status: "blocked", reason: "Japanese language required" };

  // 3. Open patterns first, so "Remote (India)" is never caught by a broad region block —
  //    unless the India/Asia mention is itself an exclusion, in which case it rescues nothing.
  const negated = NEGATED_REGION.test(hay);
  // "No visa sponsorship available" contains "visa sponsorship available". A stated refusal
  // disables every sponsorship/relocation rescue.
  const noSponsor = /\bno\b[^.]{0,20}\b(visa )?sponsorship\b|\b(do not|don't|cannot|can't|unable to) sponsor\b|\bsponsorship (is )?not (available|offered|provided)\b/i.test(hay);
  for (const [re, reason] of OPEN) {
    if (!re.test(hay)) continue;
    if (negated && /india|asia|apac/i.test(reason)) continue;
    if (noSponsor && /sponsor|relocation|visa route/i.test(reason)) continue;
    return { status: "open", reason };
  }
  for (const [re, reason] of BLOCKED) if (re.test(hay)) return { status: "blocked", reason };
  for (const [re, reason] of OPEN_WEAK) if (re.test(hay)) return { status: "open", reason };

  return { status: "unknown", reason: "no location or authorization stated" };
}

/** Convenience: should this posting survive to the judgment pass? Unknown survives on purpose. */
export const isReachable = (input) => reachability(input).status !== "blocked";
