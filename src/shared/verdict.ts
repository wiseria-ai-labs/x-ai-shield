import type { DiagnosisVerdict } from './types';

/** Rubric bands the model is asked to use: 0-34 human, 35-64 uncertain, 65-100 AI. */
export const UNCERTAIN_FLOOR = 35;
export const AI_FLOOR = 65;

/** Verdict under the user's current threshold; recomputed on every render so cached scores stay valid. */
export function effectiveVerdict(score: number, threshold: number): DiagnosisVerdict {
  if (score >= threshold) return 'ai';
  return score >= UNCERTAIN_FLOOR ? 'uncertain' : 'human';
}

/** Verdict on the fixed rubric scale the model is asked to use. */
export function rubricVerdict(score: number): DiagnosisVerdict {
  return effectiveVerdict(score, AI_FLOOR);
}
