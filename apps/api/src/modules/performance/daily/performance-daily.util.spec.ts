import {
  dailyIdentityHash, daysBetweenInclusive, enumerateDates, parsePerformanceDate, previousClosedBusinessDayKey,
  runRequestHash, sha256, sourceFingerprint, stableStringify,
} from './performance-daily.util';

const ctx: any = { companyId: 'c1', branchId: 'b1' };

describe('Performance Phase 4 daily utilities', () => {
  it('derives a UTC-midnight logical date and a deterministic UTC half-open source window', () => {
    const w = parsePerformanceDate('2026-11-25');
    expect(w.dateKey).toBe('2026-11-25');
    expect(w.performanceDate.toISOString()).toBe('2026-11-25T00:00:00.000Z');
    expect(w.localStart.toISOString()).toBe('2026-11-25T00:00:00.000Z');
    expect(w.localEnd.toISOString()).toBe('2026-11-26T00:00:00.000Z');
    expect(w.localEnd.getTime() - w.localStart.getTime()).toBe(86400000);
    expect(() => parsePerformanceDate('2026-02-30')).toThrow();
    expect(() => parsePerformanceDate('not-a-date')).toThrow();
  });

  it('enumerates inclusive bounded ranges', () => {
    expect(daysBetweenInclusive('2026-11-25', '2026-11-25')).toBe(1);
    expect(daysBetweenInclusive('2026-11-25', '2026-11-27')).toBe(3);
    expect(enumerateDates('2026-11-25', '2026-11-27')).toEqual(['2026-11-25','2026-11-26','2026-11-27']);
    expect(() => daysBetweenInclusive('2026-11-27', '2026-11-25')).toThrow();
  });

  it('resolves Asia/Aden business day as UTC+03 half-open window', () => {
    const w = parsePerformanceDate('2026-11-24', 'Asia/Aden');
    expect(w.dateKey).toBe('2026-11-24');
    expect(w.businessTimezone).toBe('Asia/Aden');
    expect(w.localStart.toISOString()).toBe('2026-11-23T21:00:00.000Z');
    expect(w.localEnd.toISOString()).toBe('2026-11-24T21:00:00.000Z');
  });

  it('computes previous closed business day in resolved timezone', () => {
    const now = new Date('2026-11-23T21:30:00.000Z'); // 00:30 Asia/Aden on 2026-11-24
    expect(previousClosedBusinessDayKey(now, 'Asia/Aden')).toBe('2026-11-23');
    expect(previousClosedBusinessDayKey(new Date('2026-11-24T12:00:00.000Z'), 'UTC')).toBe('2026-11-23');
  });

  it('hashes identity deterministically and isolates tenant/branch/employee/date', () => {
    const base = dailyIdentityHash(ctx, 'e1', '2026-11-25');
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(base).toBe(dailyIdentityHash(ctx, 'e1', '2026-11-25'));
    expect(base).not.toBe(dailyIdentityHash({ ...ctx, branchId: 'b2' }, 'e1', '2026-11-25'));
    expect(base).not.toBe(dailyIdentityHash({ ...ctx, companyId: 'c2' }, 'e1', '2026-11-25'));
    expect(base).not.toBe(dailyIdentityHash(ctx, 'e2', '2026-11-25'));
    expect(base).not.toBe(dailyIdentityHash(ctx, 'e1', '2026-11-26'));
    expect(runRequestHash(ctx, ['2026-11-25'], 'MANUAL', {})).not.toBe(runRequestHash(ctx, ['2026-11-25'], 'SCHEDULED', {}));
  });

  it('stable-stringifies objects regardless of key order', () => {
    expect(stableStringify({ a: 1, b: 2 })).toBe(stableStringify({ b: 2, a: 1 }));
    expect(stableStringify({ a: 1 })).toBe(stableStringify({ a: 1.0000001 }));
    expect(sha256('x')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('fingerprint changes when source evidence, configuration or KPI role changes', () => {
    const kpi: any = {
      kpi: { code: 'PROD_GOOD_OUTPUT' }, isRequired: true, isInformational: false, rawStatus: 'CALCULABLE', rawValue: 90,
      target: { targetValue: '100' }, targetEvidence: { matched: 1 }, versions: { targetRevision: 1, scoringRuleVersion: 2 },
      scoringRule: { scoringMode: 'CAPPED_RATIO' }, weightPercent: '100', score: 90, weightedContribution: 90,
      evidence: [{ sourceType: 'ProductionRun', sourceId: 'r1', sourceNumber: 'PR-1' }],
      excluded: { count: 0, reasons: {} },
    };
    const base = sourceFingerprint([kpi]);
    expect(base).toBe(sourceFingerprint([JSON.parse(JSON.stringify(kpi))]));
    expect(sourceFingerprint([{ ...kpi, rawValue: 91 }])).not.toBe(base);
    expect(sourceFingerprint([{ ...kpi, evidence: [] }])).not.toBe(base);
    expect(sourceFingerprint([{ ...kpi, isRequired: false }])).not.toBe(base);
    expect(sourceFingerprint([{ ...kpi, versions: { ...kpi.versions, targetRevision: 2 } }])).not.toBe(base);
    expect(sourceFingerprint([kpi], [{ code: 'PROD_GOOD_OUTPUT', message: 'adapter exploded' }], 'ERROR')).not.toBe(base);
    expect(sourceFingerprint([kpi], [], 'ERROR', 'database failure')).not.toBe(base);
  });
});