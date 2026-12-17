import { describe, expect, it } from 'vitest';
import { retryDelayMs } from '../../src/lib/backoff.js';

describe('retryDelayMs', () => {
  it('grows exponentially and applies injected jitter', () => {
    expect(retryDelayMs(1, { baseMs: 1000, random: () => 0.5 })).toBe(1000);
    expect(retryDelayMs(2, { baseMs: 1000, random: () => 0.5 })).toBe(2000);
    expect(retryDelayMs(3, { baseMs: 1000, random: () => 0 })).toBe(3200);
    expect(retryDelayMs(3, { baseMs: 1000, random: () => 1 })).toBe(4800);
  });

  it('caps the nominal delay and rejects invalid attempt numbers', () => {
    expect(retryDelayMs(8, { baseMs: 1000, maxMs: 5000, random: () => 0.5 })).toBe(5000);
    expect(() => retryDelayMs(0)).toThrow(RangeError);
  });
});
