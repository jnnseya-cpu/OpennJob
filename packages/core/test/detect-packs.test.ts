import { describe, expect, it } from 'vitest';
import { detectPacks } from '../src/packs';

/**
 * detectPacks reads a person's CV (or any text) and returns the industry packs it points to, most
 * relevant first. OpennJob uses it to adapt to each individual user, the way the pilot was tailored
 * to one field. Fictional CVs only.
 */
describe('detectPacks', () => {
  it('finds one industry from a single-field CV', () => {
    const nurse = 'Registered nurse with five years on a busy ward. NMC PIN held. Medication rounds and care plans.';
    expect(detectPacks(nurse)).toEqual(['hc']);
  });

  it('returns several industries for a mixed CV, most hits first', () => {
    // Heavy on construction words, with some rail words too.
    const cv = 'Senior construction project manager. CDM 2015, SMSTS, CSCS. Civil engineering and new build. Also delivered a railway signalling upgrade and rolling stock works.';
    const packs = detectPacks(cv);
    expect(packs).toContain('con');
    expect(packs).toContain('rail');
    expect(packs.indexOf('con')).toBeLessThan(packs.indexOf('rail')); // more construction hits
  });

  it('ranks by how many distinct keywords hit', () => {
    const energyHeavy = 'Grid and substation engineer: HVDC, offshore wind, battery storage (BESS), transmission and nuclear power station work. One data centre commissioning job.';
    const packs = detectPacks(energyHeavy);
    expect(packs[0]).toBe('en');
    expect(packs).toContain('dc');
  });

  it('returns an empty list when nothing matches, so OpennJob shows every pack', () => {
    expect(detectPacks('Chartered accountant. Audit, tax and financial reporting for mid-market clients.')).toEqual([]);
    expect(detectPacks('')).toEqual([]);
  });

  it('matches whole words only (no "nurse" inside "nursery")', () => {
    expect(detectPacks('Nursery practitioner caring for toddlers at a day nursery.')).not.toContain('hc');
  });
});
