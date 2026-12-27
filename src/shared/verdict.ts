import type { DiagnosisVerdict } from './types';

export function uncertainFloor(threshold: number): number {
  return Math.min(45, threshold - 15);
}

/** Verdict under the user's current threshold; recomputed on every render so cached scores stay valid. */
export function effectiveVerdict(score: number, threshold: number): DiagnosisVerdict {
  if (score >= threshold) return 'ai';
  return score >= uncertainFloor(threshold) ? 'uncertain' : 'human';
}

/** Verdict on the fixed rubric scale the model is asked to use. */
export function rubricVerdict(score: number): DiagnosisVerdict {
  return effectiveVerdict(score, 75);
}
