/** Keeps this match's balls on the phone, so the scorecard opens with no connection. */
import type { BallMessage } from '../../server/src/engine/types';

const KEY = 'krikbuzz-match';

export function loadSaved(): BallMessage[] {
  try {
    const balls = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(balls) ? balls : [];
  } catch {
    return [];
  }
}

export function save(balls: BallMessage[]): void {
  if (balls.length === 0) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(balls));
  } catch {
    // Storage can be full or blocked. Only the offline copy is lost.
  }
}
