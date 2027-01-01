import { CRITERION_SECTIONS, type CriterionSection } from './assessment';
import { array, fail, ID_LEADING_ALNUM, int, object, oneOf, onlyKeys, requireKeys, str } from './validate';

/**
 * A locked assessment blueprint for a requisition (JNN Requirements v3, §14.5). Each requisition
 * defines the four evidence sections — CV, full application, job-specific competency and observable
 * behaviour — with approved weights that sum to 100. Criteria live in a section and their weights
 * sum to that section's weight. The blueprint is approved and version-locked BEFORE any assessment,
 * and nothing here encodes a threshold, a ranking cut-off or an automatic outcome: it is only the
 * shape the evidence is scored against.
 *
 * This is JNN-internal domain data (not a cross-gateway contract), kept here so the deterministic
 * pipeline can be built and proven offline, with no live provider, identity or storage.
 */
export interface BlueprintSection {
  section: CriterionSection;
  weight: number;
}

export interface BlueprintCriterion {
  criterion_id: string;
  section: CriterionSection;
  weight: number;
}

export interface AssessmentBlueprint {
  rubric_version: string;
  blueprint_version: string;
  sections: BlueprintSection[];
  criteria: BlueprintCriterion[];
}

const ID = { min: 1, max: 128, pattern: ID_LEADING_ALNUM } as const;

/**
 * Validate a blueprint: exactly the four approved sections (weights 0–100 summing to 100), unique
 * criterion ids, and each section's criterion weights summing to that section's weight. A section
 * with weight 0 carries no criteria.
 */
export function validateBlueprint(input: unknown): AssessmentBlueprint {
  const o = object(input, '');
  onlyKeys(o, ['rubric_version', 'blueprint_version', 'sections', 'criteria'], '');
  requireKeys(o, ['rubric_version', 'blueprint_version', 'sections', 'criteria'], '');

  const sectionsRaw = array(o.sections, 'sections', { min: CRITERION_SECTIONS.length, max: CRITERION_SECTIONS.length });
  const sections: BlueprintSection[] = sectionsRaw.map((s, i) => {
    const so = object(s, `sections[${i}]`);
    onlyKeys(so, ['section', 'weight'], `sections[${i}]`);
    requireKeys(so, ['section', 'weight'], `sections[${i}]`);
    return { section: oneOf(so.section, CRITERION_SECTIONS, `sections[${i}].section`), weight: int(so.weight, `sections[${i}].weight`, { min: 0, max: 100 }) };
  });
  const seenSections = new Set(sections.map((s) => s.section));
  if (seenSections.size !== sections.length) fail('sections', 'each section may appear only once');
  for (const required of CRITERION_SECTIONS) if (!seenSections.has(required)) fail('sections', `the ${required} section is required`);
  if (sections.reduce((a, s) => a + s.weight, 0) !== 100) fail('sections', 'section weights must sum to 100');

  const criteriaRaw = array(o.criteria, 'criteria', { min: 1 });
  const criteria: BlueprintCriterion[] = criteriaRaw.map((c, i) => {
    const co = object(c, `criteria[${i}]`);
    onlyKeys(co, ['criterion_id', 'section', 'weight'], `criteria[${i}]`);
    requireKeys(co, ['criterion_id', 'section', 'weight'], `criteria[${i}]`);
    return {
      criterion_id: str(co.criterion_id, `criteria[${i}].criterion_id`, ID),
      section: oneOf(co.section, CRITERION_SECTIONS, `criteria[${i}].section`),
      weight: int(co.weight, `criteria[${i}].weight`, { min: 1, max: 100 }),
    };
  });
  if (new Set(criteria.map((c) => c.criterion_id)).size !== criteria.length) fail('criteria', 'criterion ids must be unique');

  for (const s of sections) {
    const sum = criteria.filter((c) => c.section === s.section).reduce((a, c) => a + c.weight, 0);
    if (sum !== s.weight) fail('criteria', `the ${s.section} criteria must sum to the section weight (${s.weight}), not ${sum}`);
  }

  return { rubric_version: str(o.rubric_version, 'rubric_version', ID), blueprint_version: str(o.blueprint_version, 'blueprint_version', ID), sections, criteria };
}
