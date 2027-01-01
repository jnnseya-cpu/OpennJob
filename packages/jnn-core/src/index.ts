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
