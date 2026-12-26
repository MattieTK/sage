import { describe, expect, it } from 'vitest';
import { sameName } from '../shared/confirm';

describe('typed confirmations', () => {
  it('match the name however a keyboard wrote it', () => {
    expect(sameName("Grace's workspace", "Grace's workspace")).toBe(true);
    // phones curl apostrophes; people miss capitals and add stray spaces
    expect(sameName('grace’s  workspace ', "Grace's workspace")).toBe(true);
    expect(sameName('“Plans”', '"Plans"')).toBe(true);
  });

  it('refuse anything else', () => {
    expect(sameName('', "Grace's workspace")).toBe(false);
    expect(sameName('Grace', "Grace's workspace")).toBe(false);
    expect(sameName("Ada's workspace", "Grace's workspace")).toBe(false);
  });
});
