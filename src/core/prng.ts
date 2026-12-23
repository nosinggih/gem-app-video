/**
 * Deterministic PRNG utilities (FNV-1a 32-bit hash + Mulberry32 generator).
 * Ensures identical seeds and labels produce bit-identical sequences across runs.
 */

export function hashStringToUint32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function deriveSeed(baseSeed: number, label: string): number {
  const mixed = `${baseSeed >>> 0}:${label}`;
  return hashStringToUint32(mixed);
}

export interface SeededRandom {
  readonly seed: number;
  /** Uniform float in [0, 1). */
  next(): number;
  /** Uniform float in [min, max). */
  range(min: number, max: number): number;
  /** Uniform integer in [min, max] inclusive. */
  int(min: number, max: number): number;
  /** Deterministically derive an independent child RNG for a sub-system or scene. */
  fork(label: string): SeededRandom;
}

export function createSeededRandom(seed: number): SeededRandom {
  const initialSeed = seed >>> 0;
  let state = initialSeed;

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  return {
    seed: initialSeed,
    next,
    range(min: number, max: number): number {
      return min + next() * (max - min);
    },
    int(min: number, max: number): number {
      const low = Math.ceil(min);
      const high = Math.floor(max);
      if (high < low) {
        throw new RangeError(`Invalid integer range [${min}, ${max}]`);
      }
      return low + Math.floor(next() * (high - low + 1));
    },
    fork(label: string): SeededRandom {
      return createSeededRandom(deriveSeed(initialSeed, label));
    },
  };
}
