/**
 * Browser-safe entry point for the candidate web app (apps/web): pack definitions,
 * countries, regions and languages. Only modules with no Node dependencies and no I/O.
 * The web app reads the declarations a user must confirm from here, so the website and
 * the API agree on them.
 */
export type { PackId, Mode, Preferences, Profile, Passport, Referee, TrainingRecord, DbsDetails, Application, ApplicationStatus, JobLanguage } from './types';
export { MODES } from './types';
export { PACKS, PACK_IDS, getPack, credentialLabel, classifyPack, detectPacks } from './packs';
export type { Pack, PackDeclaration, PackCredentialField } from './packs';
export { REGIONS, REGION_IDS, COUNTRIES, KNOWN_CITIES, countryName, cityCountry } from './geo';
export type { Region, Country } from './geo';
export { LANGUAGES } from './languages';
export { WORK_RIGHTS_BASES, workRightsProblem, workRightsFor, describeWorkRights } from './work-rights';
export type { WorkRightsRecord, DeclarationAnswers } from './types';
export type { Language } from './languages';
export { SCORE_BANDS, OUTCOMES_BEFORE_LEARNING } from './outcomes';
export type { BandRate, AutomaticBar } from './outcomes';
export { cvPdf, coverLetterPdf, coverLetterText, coverLetterFileName } from './email-apply';
// ATS-readiness and the deterministic match it can run on (client-side public scorer, no AI, no I/O).
export { atsReadiness } from './ats';
export type { AtsReadiness, AtsCheck, AtsHit } from './ats';
export { keywordMatch, stemWord } from './score-keywords';
export type { KeywordMatch } from './score-keywords';
export { matchJob, extractCriteriaFallback } from './matching';
export type { MatchResult, CriterionHit, ExtractedCriteria } from './matching';
// Billing: the web app shows a balance and priced usage. formatMinor is display-only; the
// CreditEntry type lets the client render the ledger the API returns.
export { formatMinor, balanceOf } from './billing';
export type { CreditEntry, CreditEntryKind, RateCard } from './billing';
// OpennJob campaign (JH-16): client-side CSV snapshot with spreadsheet formula-injection escaping.
export { escapeCsvCell, rowsToCsv } from './career-export';
// Employer job-posting packages: the web app shows prices and the employer's post-credit balance.
export {
  EMPLOYER_PACKAGES,
  PAID_EMPLOYER_PACKAGES,
  EMPLOYER_LISTING_DAYS,
  FREE_POST_REFERENCE,
  employerPackage,
  paidEmployerPackage,
  vatMinor,
  grossMinor,
  postBalanceOf,
  hasClaimedFreePost,
} from './employer-billing';
export type { EmployerPackage } from './employer-billing';
export type { EmployerPostEntry, EmployerPostEntryKind } from './types';
