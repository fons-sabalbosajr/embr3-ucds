import { describe, it, expect } from 'vitest';
import documentPages from '../services/documentPages.js';

const { settingOf, pageLimitFor, clean, MAX_COUNT } = documentPages;

// ---------------------------------------------------------------------------
// Pages of a scanned document an account sees in the ERMS viewer, set per
// account under Manage access > Document pages (services/documentPages).
// Pure: no database.
// ---------------------------------------------------------------------------

const clerk = (documentPages) => ({ permission: 'records', ermsUnit: 'records', documentPages });

describe('the page limit for an account', () => {
  it('shows every page to an account with no setting, whatever the unit limit', () => {
    expect(pageLimitFor(clerk(undefined), 3)).toBe(0);
    expect(pageLimitFor(clerk(null), 3)).toBe(0);
    expect(pageLimitFor(clerk({ mode: 'all' }), 3)).toBe(0);
  });

  it("follows the unit's limit when set to limited", () => {
    expect(pageLimitFor(clerk({ mode: 'limited' }), 3)).toBe(3);
    // A unit with no limit shows every page.
    expect(pageLimitFor(clerk({ mode: 'limited' }), 0)).toBe(0);
  });

  it('uses its own number when set to custom, whatever the unit limit', () => {
    expect(pageLimitFor(clerk({ mode: 'custom', count: 5 }), 3)).toBe(5);
    expect(pageLimitFor(clerk({ mode: 'custom', count: 5 }), 0)).toBe(5);
  });

  it('always shows the Developer every page', () => {
    expect(pageLimitFor({ permission: 'developer', documentPages: { mode: 'custom', count: 1 } }, 3)).toBe(0);
  });

  it('reads a damaged setting as every page', () => {
    expect(settingOf(clerk({ mode: 'custom', count: 0 }))).toEqual({ mode: 'all' });
    expect(settingOf(clerk({ mode: 'custom', count: 'x' }))).toEqual({ mode: 'all' });
    expect(settingOf(clerk({ mode: 'everything' }))).toEqual({ mode: 'all' });
  });
});

describe('a setting sent by the client', () => {
  it('accepts the three modes', () => {
    expect(clean({ mode: 'all' })).toEqual({ value: { mode: 'all' } });
    expect(clean({ mode: 'LIMITED', count: 9 })).toEqual({ value: { mode: 'limited' } });
    expect(clean({ mode: 'custom', count: 4 })).toEqual({ value: { mode: 'custom', count: 4 } });
  });

  it('refuses an unknown mode or a bad custom number', () => {
    expect(clean({ mode: 'some' }).error).toBeTruthy();
    expect(clean({}).error).toBeTruthy();
    expect(clean({ mode: 'custom' }).error).toBeTruthy();
    expect(clean({ mode: 'custom', count: 0 }).error).toBeTruthy();
    expect(clean({ mode: 'custom', count: 2.5 }).error).toBeTruthy();
    expect(clean({ mode: 'custom', count: MAX_COUNT + 1 }).error).toBeTruthy();
  });
});
