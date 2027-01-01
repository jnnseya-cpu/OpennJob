import { describe, expect, it } from 'vitest';
import { interviewPrep } from '../src';

/** JH-13 interview prep pack. Deterministic; STAR only from confirmed evidence; fictional data. */

const job = {
  title: 'Staff Nurse',
  criteria: [
    { label: 'Registered nurse', essential: true },
    { label: 'Safeguarding awareness', essential: true },
    { label: 'Team leadership', essential: false },
  ],
};

describe('interviewPrep', () => {
  it('lists essential responsibilities, labelled theme predictions and employer questions', () => {
    const pack = interviewPrep({ job, unmetEssential: ['Safeguarding awareness'] });
    expect(pack.schemaVersion).toBe('jh-interview-v1');
    expect(pack.responsibilities).toEqual(['Registered nurse', 'Safeguarding awareness']);
    expect(pack.predictedThemes.every((t) => t.label === 'prediction')).toBe(true);
    expect(pack.predictedThemes.some((t) => t.theme === 'safety')).toBe(true);
    expect(pack.gapQuestions[0]).toContain('Safeguarding awareness');
    expect(pack.questionsForEmployer.length).toBe(3);
    expect(pack.thirtySixtyNinety.map((p) => p.at)).toEqual(['30 days', '60 days', '90 days']);
  });

  it('builds a STAR bank only from confirmed claims that carry full STAR fields', () => {
    const pack = interviewPrep({
      job,
      claims: [
        { claimId: 'c1', verificationState: 'self_confirmed', value: { situation: 'Short-staffed ward (fictional).', task: 'Keep patients safe.', action: 'Reorganised handover.', result: 'No missed medications that shift.', contribution: 'Led the change.' } },
        { claimId: 'c2', verificationState: 'extracted_unreviewed', value: { situation: 's', task: 't', action: 'a', result: 'r' } }, // unconfirmed → excluded
        { claimId: 'c3', verificationState: 'document_supported', value: { situation: 'only situation' } }, // incomplete → excluded
      ],
    });
    expect(pack.starBank.map((s) => s.claimId)).toEqual(['c1']);
    expect(pack.starBank[0]?.contribution).toBe('Led the change.');
  });
});
