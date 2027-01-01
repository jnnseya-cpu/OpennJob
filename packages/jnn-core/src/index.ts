/**
 * @jnn/core — the shared-infrastructure contracts and boundary rules for JNN-R.
 *
 * JNN-R is JNN Workforce Solutions' own standalone recruitment platform. It reuses OpennJob's
 * infrastructure (identity, comms, the AI gateway, persistence, hosting) but is a separate product.
 * This package holds the parts that can be built and proven without any of the outstanding owner
 * decisions (real domain, identity provider, comms/AI providers, legal sign-off): the data
 * contracts that cross the shared gateways, the deterministic assessment scoring, and the hard
 * boundary rules — no VERYX as a product, and never a charge against an applicant's credit.
 *
 * It is framework-free and imports nothing from the OpennJob apps or from `@opennjob/core`.
 */
export { ContractError } from './validate';
export { PRODUCT_IDS, isProductId, assertNoApplicantBilling } from './products';
export type { ProductId } from './products';

export { validateSharedAiRequest, CONTEXT_CLASSIFICATIONS } from './ai-request';
export type { SharedAiRequest, ContextClassification } from './ai-request';

export { validateSharedCommsCommand, COMMS_PURPOSES, COMMS_CHANNELS } from './comms-command';
export type { SharedCommsCommand, CommsPurpose, CommsChannel } from './comms-command';

export { scoreAssessment, validateAssessmentResult, CRITERION_SECTIONS, CRITERION_STATUSES, TEST_COMPLETIONS, RECOMMENDATIONS } from './assessment';
export type { AssessmentResult, CriterionResult, ScoreSummary, SourceRef, CriterionSection, CriterionStatus, TestCompletion, Recommendation } from './assessment';

export { validateBridgeEvent, assertBridgeEnabled, BRIDGE_ENABLED, BRIDGE_PRODUCERS, BRIDGE_EVENT_TYPES } from './bridge';
export type { BridgeEvent, BridgeProducer, BridgeEventType } from './bridge';

export { validateBlueprint } from './blueprint';
export type { AssessmentBlueprint, BlueprintSection, BlueprintCriterion } from './blueprint';

export { buildAssessment, deriveRecommendation } from './pipeline';
export type { CriterionMark, AssessmentInputs } from './pipeline';

export { APPLICATION_STAGES, NEUTRAL_EXITS, ADVERSE_OUTCOMES, allowedTransitions, canTransition, assertTransition, isTerminal, isAdverseOutcome } from './lifecycle';
export type { ApplicationStage, TransitionContext } from './lifecycle';

export { flagProhibitedCriteria, hasProhibitedFlags } from './fairness';
export type { ProhibitedCategory, ProhibitedFlag, CriterionText } from './fairness';

// ---- v5 (§§16–18): five-domain assessment, permanent fees, local clearance, integrity, routes ----
export { validateAssessmentResultV2, scoreAssessmentV2, CRITERION_SECTIONS_V2, INTEGRITY_STATUSES, ASSESSMENT_LOCAL_STATUSES } from './assessment-v2';
export type { AssessmentResultV2, CriterionResultV2, CriterionSectionV2, IntegrityStatus, AssessmentLocalStatus } from './assessment-v2';

export { computePlacementFee, computeRebate, assessTransferWindow } from './fees';
export type { FeeInputs, FeeComputation, RebateComputation, TransferWindowInputs, TransferWindowResult } from './fees';

export {
  MAX_DISTANCE_METRES, DISTANCE_METHOD, classifyDistance, geodesicDistanceMetres,
  LOCATION_CASE_STATES, CLEARANCE_STATUSES, REVIEWER_ISSUED_CLEARANCES, validateLocalClearanceStatus,
} from './local';
export type { ProvisionalDistanceState, LocationCaseState, ClearanceStatus, LocalProducer, LocalClearanceStatusRecord, GeoCoordinate } from './local';

export {
  INTEGRITY_EVENT_TYPES, INTEGRITY_CASE_STATES, HUMAN_ADJUDICATED_STATES,
  validateIntegrityEvent, assertNoAutomaticAdverse, isHumanAdjudicated,
} from './integrity';
export type { IntegrityEvent, IntegrityEventType, IntegrityCaseState } from './integrity';

export {
  REQUISITION_ROUTES, TEMPORARY_SUPPLY_ROUTES, DIRECT_HIRE_ROUTES, PERMANENT_STAGES, PERMANENT_ADVERSE,
  isTemporarySupplyRoute, chargesExternalFee, canPermanentTransition, assertPermanentTransition, isPermanentTerminal,
} from './routes';
export type { RequisitionRoute, PermanentStage, PermanentTransitionContext } from './routes';

export {
  WORK_ARRANGEMENTS, SEARCH_CONTRACT_TYPES, PAY_UNITS, PAY_BASES, RADIUS_MILES, SEARCH_SORTS,
  matchesJob, searchJobs, validateJobSearchQueryV7,
} from './job-search';
export type { WorkArrangement, SearchContractType, PayUnit, PayBasis, PayBand, PayFilter, JobSearchQuery, PublicJobRow, MatchContext } from './job-search';

export {
  BASE_PURPOSES, ATTENDANCE_CADENCES, LOCAL_POLICY_STATES, WORK_ARRANGEMENT_STATUSES, validateWorkArrangementStatus,
} from './work-arrangement';
export type { BasePurpose, AttendanceCadence, LocalPolicyState, WorkArrangementStatusState, WorkArrangementStatus } from './work-arrangement';

export {
  PAY_ROUTES, WORKER_BASES, PAY_FREQUENCIES, BENEFIT_BASES, BENEFIT_KINDS, validatePayPublication,
} from './pay-publication';
export type { PayRoute, WorkerGross, AssignmentFunding, PublishedBenefit, PayPublication } from './pay-publication';

export {
  minRateMinor, clearsMarginFloor, fundingGapMinor, validateCommercialGate,
  GATE_SCOPES, GATE_STATES, GATE_REASON_CODES,
} from './pricing';
export type { CashScenario, CommercialGateStatus, GateScope, GateState, GateReasonCode } from './pricing';
