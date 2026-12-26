/** The prediction game's rules. The brief's "3 for the next one" is read as any neighbouring bucket. */
export const BUCKETS = ['0-5', '6-10', '11+'] as const;
export type Bucket = (typeof BUCKETS)[number];

export function bucketFor(runs: number): Bucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function pointsFor(predicted: Bucket, overRuns: number): number {
  const distance = Math.abs(BUCKETS.indexOf(predicted) - BUCKETS.indexOf(bucketFor(overRuns)));
  if (distance === 0) return 10;
  if (distance === 1) return 3;
  return 0;
}
