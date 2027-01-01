/**
 * JH-13 — Interview Intelligence Room preparation pack, assembled deterministically from the
 * vacancy's stated requirements and the candidate's CONFIRMED evidence. Themes are clearly labelled
 * predictions, never certainties. The STAR bank is built only from evidence the candidate has
 * confirmed — nothing is invented. This never accesses a live employer interview or gives covert
 * real-time answers; it is preparation only.
 */

export type InterviewTheme = 'technical' | 'leadership' | 'safety' | 'commercial' | 'behavioural' | 'domain';

export interface StarExample {
  claimId: string;
  situation: string;
  task: string;
  action: string;
  result: string;
  contribution?: string;
  relevance?: string;
}

export interface InterviewPrepPack {
  schemaVersion: 'jh-interview-v1';
  responsibilities: string[];
  gapQuestions: string[];
  predictedThemes: { theme: InterviewTheme; label: 'prediction'; basis: string }[];
  starBank: StarExample[];
  questionsForEmployer: string[];
  thirtySixtyNinety: { at: '30 days' | '60 days' | '90 days'; focus: string }[];
}

const THEME_KEYWORDS: { theme: InterviewTheme; re: RegExp }[] = [
  { theme: 'safety', re: /\b(safeguard|safety|cdm|compliance|health and safety|hse)/i },
  { theme: 'leadership', re: /\b(lead|manage|team|supervis|stakeholder|mentor)/i },
  { theme: 'commercial', re: /\b(budget|cost|commercial|procure|contract|margin|p&l)/i },
  { theme: 'technical', re: /\b(engineer|technical|system|design|software|clinical|registered)/i },
];

const strOf = (v: unknown): string => (typeof v === 'string' ? v : '');

export function interviewPrep(input: {
  job: { title?: string; criteria: { label: string; essential: boolean }[] };
  unmetEssential?: string[];
  claims?: { claimId: string; verificationState: string; value: Record<string, unknown> }[];
}): InterviewPrepPack {
  const responsibilities = input.job.criteria.filter((c) => c.essential).map((c) => c.label);

  const themeMap = new Map<InterviewTheme, string>();
  for (const c of input.job.criteria) {
    const m = THEME_KEYWORDS.find((t) => t.re.test(c.label));
    const theme: InterviewTheme = m ? m.theme : 'behavioural';
    if (!themeMap.has(theme)) themeMap.set(theme, c.label);
  }
  if (!themeMap.has('behavioural')) themeMap.set('behavioural', 'Working with others and handling pressure');
  if (input.job.title) themeMap.set('domain', input.job.title);
  const predictedThemes = [...themeMap.entries()].map(([theme, basis]) => ({ theme, label: 'prediction' as const, basis }));

  // STAR bank only from confirmed claims that actually carry STAR fields.
  const usable = new Set(['self_confirmed', 'document_supported', 'independently_verified']);
  const starBank: StarExample[] = (input.claims ?? [])
    .filter((c) => usable.has(c.verificationState))
    .map((c) => {
      const v = c.value;
      const situation = strOf(v.situation);
      const task = strOf(v.task);
      const action = strOf(v.action);
      const result = strOf(v.result);
      if (!situation || !action || !result) return undefined;
      const example: StarExample = { claimId: c.claimId, situation, task, action, result };
      if (strOf(v.contribution)) example.contribution = strOf(v.contribution);
      if (strOf(v.relevance)) example.relevance = strOf(v.relevance);
      return example;
    })
    .filter((x): x is StarExample => x !== undefined);

  const gapQuestions = (input.unmetEssential ?? []).map((g) => `Prepare how you would meet "${g}" and what evidence you can point to.`);

  const questionsForEmployer = [
    'What does success look like in the first six months of this role?',
    'What are the biggest challenges the team is facing right now?',
    'How is performance in this role measured?',
  ];

  const thirtySixtyNinety: InterviewPrepPack['thirtySixtyNinety'] = [
    { at: '30 days', focus: 'Understand the team, systems and priorities; build key relationships.' },
    { at: '60 days', focus: 'Take ownership of core responsibilities and deliver an early, visible win.' },
    { at: '90 days', focus: 'Propose improvements grounded in what you have learned and agreed goals.' },
  ];

  return { schemaVersion: 'jh-interview-v1', responsibilities, gapQuestions, predictedThemes, starBank, questionsForEmployer, thirtySixtyNinety };
}
