import { assertTransition, type ApplicationStage, type TransitionContext } from '@jnn/core';
import { validation } from './errors';

/**
 * Apply an application lifecycle transition using the shared state machine (§14.3). An illegal
 * transition — including skipping a stage — is a 422, never a silent jump. Adverse outcomes
 * require a human decision in the context, enforced by the shared machine.
 */
export function transition(from: ApplicationStage, to: ApplicationStage, ctx?: TransitionContext): ApplicationStage {
  try {
    assertTransition(from, to, ctx);
  } catch (err) {
    throw validation(`Illegal application transition ${from} -> ${to}`, [{ field: 'stage', message: err instanceof Error ? err.message : 'not allowed' }]);
  }
  return to;
}
