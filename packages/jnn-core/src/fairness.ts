/**
 * An ADVISORY screen for prohibited assessment criteria (JNN Requirements v3, R06 and §14.5; test
 * R-T03). A job owner drafts criterion text; this flags wording that looks like a factor the rubric
 * must not use — age, nationality, gender, religion, ethnicity, appearance, disability, family
 * status, postcode or school prestige, salary history, employment gaps, or "culture fit" style
 * personal-similarity judgements.
 *
 * This is a lexical aid to HUMAN compliance review, not a compliance decision. It does not remove a
 * criterion, approve a rubric, or guarantee lawfulness — a person with authority does that (R06,
 * R29). It is deliberately cautious and will over-flag; a flag means "a human must look", never
 * "reject". Right-to-work checks are lawful and handled elsewhere: nationality wording is flagged
 * here only because nationality is never a scoring criterion.
 */
export type ProhibitedCategory =
  | 'AGE'
  | 'NATIONALITY_OR_RACE'
  | 'GENDER'
  | 'RELIGION'
  | 'APPEARANCE'
  | 'DISABILITY_OR_HEALTH'
  | 'FAMILY_STATUS'
  | 'POSTCODE_PRESTIGE'
  | 'SCHOOL_PRESTIGE'
  | 'SALARY_HISTORY'
  | 'EMPLOYMENT_GAP'
  | 'PERSONAL_SIMILARITY';

export interface ProhibitedFlag {
  criterion_id: string;
  category: ProhibitedCategory;
  /** The matched phrase, lower-cased, for the reviewer to locate. */
  term: string;
}

const PATTERNS: [ProhibitedCategory, RegExp][] = [
  ['AGE', /\b(age|aged|date of birth|d\.?o\.?b\.?|years old|too (young|old)|youthful|recent graduate|graduation year)\b/i],
  ['NATIONALITY_OR_RACE', /\b(nationality|national origin|citizenship|country of origin|race|racial|ethnic(?:ity)?|mother ?tongue|native speaker)\b/i],
  ['GENDER', /\b(gender|\bsex\b|male|female|maternity|paternity|pronoun)\b/i],
  ['RELIGION', /\b(religion|religious|faith|church|belief system)\b/i],
  ['APPEARANCE', /\b(appearance|well[- ]groomed|attractive|photo(?:graph)?|height|body|bmi)\b/i],
  ['DISABILITY_OR_HEALTH', /\b(disab(?:led|ility)|impairment|medical condition|health condition|mental health|wheelchair)\b/i],
  ['FAMILY_STATUS', /\b(marital|married|single status|children|pregnan\w*|family status|dependants?)\b/i],
  ['POSTCODE_PRESTIGE', /\b(postcode|post code|zip code|nice (?:area|neighbourhood)|good (?:area|neighbourhood)|desirable area)\b/i],
  ['SCHOOL_PRESTIGE', /\b(russell group|oxbridge|ivy league|prestigious (?:school|university|college)|elite (?:school|university)|top[- ]tier university)\b/i],
  ['SALARY_HISTORY', /\b(salary history|current salary|previous salary|pay history|compensation history|earnings history|current pay)\b/i],
  ['EMPLOYMENT_GAP', /\b(employment gap|career gap|gap in employment|career break|unemploy\w*)\b/i],
  ['PERSONAL_SIMILARITY', /\b(cultur(?:e|al) fit|personality|like us|one of us|similar to (?:the|our) team|good fit personally)\b/i],
];

export interface CriterionText {
  criterion_id: string;
  text: string;
}

/** Flag any criterion whose text looks like a prohibited factor. Empty means nothing was flagged. */
export function flagProhibitedCriteria(criteria: CriterionText[]): ProhibitedFlag[] {
  const flags: ProhibitedFlag[] = [];
  for (const c of criteria) {
    for (const [category, pattern] of PATTERNS) {
      const m = pattern.exec(c.text);
      if (m) flags.push({ criterion_id: c.criterion_id, category, term: m[0].toLowerCase() });
    }
  }
  return flags;
}

/** True if any criterion text trips the advisory screen (so a human compliance review is required). */
export function hasProhibitedFlags(criteria: CriterionText[]): boolean {
  return flagProhibitedCriteria(criteria).length > 0;
}
