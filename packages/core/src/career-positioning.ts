import { preferencesOf } from './preferences';
import { searchPlan, titlesFromCv } from './search';
import type { Profile } from './types';

/**
 * JH-03 — career positioning and target tracks. A deterministic role map built from the candidate's
 * CONFIRMED evidence and the existing search plan — never a second search engine and never a
 * fabricated promotion. Explicit candidate titles always override inferred ones (existing
 * semantics). Inferred tracks are clearly marked unconfirmed so the candidate approves them. A
 * headline describes an intended role; it never rewrites a past job title.
 */

export type TrackKind = 'primary' | 'adjacent' | 'contract' | 'stretch';

export interface PositioningTrack {
  kind: TrackKind;
  titleFamilies: string[];
  keywordAliases: string[];
  sectorPack?: string;
  evidenceClaimIds: string[];
  gapQuestions: string[];
  employerCategories: string[];
  geography: { where?: string; country: string }[];
  /** true when it comes from the candidate's own confirmed titles/claims, false when inferred. */
  confirmed: boolean;
}

export interface PositioningMap {
  /** The candidate's intended headline (from preferences), never presented as a past title. */
  headline?: string;
  tracks: PositioningTrack[];
  exclusions: string[];
  summary: string;
  source: 'candidate_titles' | 'cv_inferred';
}

/** A confirmed positioning claim the candidate has authored (stored as an EvidenceClaim of kind 'positioning'). */
export interface PositioningClaimInput {
  claimId: string;
  kind: TrackKind; // which track it proposes
  titleFamilies: string[];
  keywordAliases?: string[];
  gapQuestions?: string[];
  employerCategories?: string[];
}

export interface PositioningInput {
  profile: Pick<Profile, 'cvText' | 'city' | 'preferences'> | undefined;
  /** Candidate-confirmed positioning claims (adjacent/contract/stretch tracks). */
  claims?: PositioningClaimInput[];
  /** Hard constraints / explicit exclusions (e.g. the campaign's hardConstraints). */
  exclusions?: string[];
  /** Intended headline the candidate set (never a past title). */
  headline?: string;
}

const aliasesOf = (title: string): string[] => {
  const t = title.trim().toLowerCase();
  const out = new Set<string>([t]);
  if (t.includes(' ')) out.add(t.replace(/\s+/g, ''));
  // Common, non-fabricating variants only.
  if (t.startsWith('senior ')) out.add(t.slice(7));
  return [...out];
};

export function buildPositioning(input: PositioningInput): PositioningMap {
  const profile = input.profile;
  const prefs = preferencesOf(profile);
  const explicit = (profile?.preferences?.searchTitles ?? []).map((t) => t.trim()).filter(Boolean);
  const inferred = explicit.length ? [] : titlesFromCv(profile?.cvText ?? '', 5);
  const primaryTitles = explicit.length ? explicit : inferred;
  const source: PositioningMap['source'] = explicit.length ? 'candidate_titles' : 'cv_inferred';
  const geography = profile ? searchPlan(profile).places : [];
  const sectorPack = prefs.industries?.[0];
  const employerCategories = profile?.preferences?.targetEmployers ?? [];

  const tracks: PositioningTrack[] = [];
  if (primaryTitles.length) {
    tracks.push({
      kind: 'primary',
      titleFamilies: primaryTitles,
      keywordAliases: [...new Set(primaryTitles.flatMap(aliasesOf))],
      sectorPack,
      evidenceClaimIds: [],
      gapQuestions: [],
      employerCategories,
      geography,
      confirmed: source === 'candidate_titles',
    });
  }

  // Adjacent / contract / stretch tracks come only from the candidate's own confirmed claims.
  for (const c of input.claims ?? []) {
    if (c.kind === 'primary') continue;
    tracks.push({
      kind: c.kind,
      titleFamilies: c.titleFamilies,
      keywordAliases: [...new Set([...(c.keywordAliases ?? []), ...c.titleFamilies.flatMap(aliasesOf)])],
      sectorPack,
      evidenceClaimIds: [c.claimId],
      gapQuestions: c.gapQuestions ?? (c.kind === 'stretch' ? ['What evidence best shows you can step into this level?'] : []),
      employerCategories: c.employerCategories ?? employerCategories,
      geography,
      confirmed: true,
    });
  }

  const summary = primaryTitles.length
    ? `Targeting ${primaryTitles.slice(0, 3).join(', ')}${sectorPack ? ` in ${sectorPack}` : ''}${geography[0] ? `, around ${geography[0].where ?? geography[0].country}` : ''}.`
    : 'Add your CV or target titles to build a positioning map.';

  return {
    ...(input.headline ? { headline: input.headline } : {}),
    tracks,
    exclusions: input.exclusions ?? [],
    summary,
    source,
  };
}
