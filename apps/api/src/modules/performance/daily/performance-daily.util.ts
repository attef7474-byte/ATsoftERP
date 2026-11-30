import { createHash } from 'crypto';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ActiveOperationalContext } from '../../../common/operational-context/operational-context.types';
import { PERFORMANCE_DAILY_CONTEXT_KEY } from './performance-daily.constants';

export interface DailyWindow {
  performanceDate: Date;
  localStart: Date;
  localEnd: Date;
  dateKey: string;
  businessTimezone: string;
}

export const DEFAULT_PERFORMANCE_BUSINESS_TIMEZONE = 'UTC';

export function isValidIanaTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function resolvePerformanceBusinessTimezone(raw?: string | null): string {
  const tz = String(raw || '').trim() || DEFAULT_PERFORMANCE_BUSINESS_TIMEZONE;
  if (!isValidIanaTimezone(tz)) {
    throw new BadRequestException({ messageKey: 'performance.invalidBusinessTimezone', message: `Invalid IANA timezone: ${tz}` });
  }
  return tz;
}

function getZonedParts(date: Date, timeZone: string) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = dtf.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) if (p.type !== 'literal') map[p.type] = p.value;
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour),
    minute: Number(map.minute),
    second: Number(map.second),
  };
}

function zonedTimeToUtcMs(year: number, month: number, day: number, hour: number, minute: number, second: number, timeZone: string): number {
  // Initial guess as UTC, then adjust by observed zone offset. Iterate to handle DST edges.
  let utcMs = Date.UTC(year, month - 1, day, hour, minute, second, 0);
  for (let i = 0; i < 4; i++) {
    const got = getZonedParts(new Date(utcMs), timeZone);
    const gotAsUtc = Date.UTC(got.year, got.month - 1, got.day, got.hour, got.minute, got.second, 0);
    const wantAsUtc = Date.UTC(year, month - 1, day, hour, minute, second, 0);
    const diff = wantAsUtc - gotAsUtc;
    if (diff === 0) return utcMs;
    utcMs += diff;
  }
  return utcMs;
}

/**
 * Canonical Phase 4 business day window.
 * dateKey is the business date in the resolved timezone.
 * Window is deterministic half-open [localStart, localEnd) in UTC instants.
 * No host OS timezone dependency.
 */
export function parsePerformanceDate(input: string | Date, businessTimezone = DEFAULT_PERFORMANCE_BUSINESS_TIMEZONE): DailyWindow {
  const tz = resolvePerformanceBusinessTimezone(businessTimezone);
  let dateKey: string;
  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) throw new BadRequestException({ messageKey: 'validation.invalidDate' });
    const p = getZonedParts(input, tz);
    dateKey = `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
  } else {
    dateKey = String(input || '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
      throw new BadRequestException({ messageKey: 'validation.invalidDate', errors: [{ field: 'performanceDate', code: 'validation.invalidDate' }] });
    }
  }
  const [year, month, day] = dateKey.split('-').map(Number);
  const probeUtc = Date.UTC(year, month - 1, day, 12, 0, 0, 0);
  const probeParts = getZonedParts(new Date(probeUtc), tz);
  // Validate date exists by round-tripping through the timezone at noon UTC; then compute midnight boundaries.
  const startMs = zonedTimeToUtcMs(year, month, day, 0, 0, 0, tz);
  // end is next local calendar day midnight
  const nextDayProbe = new Date(Date.UTC(year, month - 1, day + 1, 12, 0, 0, 0));
  const ndp = getZonedParts(nextDayProbe, 'UTC');
  const endMs = zonedTimeToUtcMs(ndp.year, ndp.month, ndp.day, 0, 0, 0, tz);
  const localStart = new Date(startMs);
  const localEnd = new Date(endMs);
  if (!(localEnd.getTime() > localStart.getTime())) {
    throw new BadRequestException({ messageKey: 'validation.invalidDate', errors: [{ field: 'performanceDate', code: 'validation.invalidDate' }] });
  }
  // verify the dateKey is stable in the target zone
  const startParts = getZonedParts(localStart, tz);
  if (startParts.year !== year || startParts.month !== month || startParts.day !== day) {
    // allow if it's a DST gap? rare; but be strict and explicit
    throw new BadRequestException({ messageKey: 'validation.invalidDate', errors: [{ field: 'performanceDate', code: 'validation.invalidDate' }] });
  }
  return {
    dateKey,
    performanceDate: new Date(Date.UTC(year, month - 1, day)),
    localStart,
    localEnd,
    businessTimezone: tz,
  };
}

export function localDateKey(input: Date = new Date(), businessTimezone = DEFAULT_PERFORMANCE_BUSINESS_TIMEZONE): string {
  return parsePerformanceDate(input, businessTimezone).dateKey;
}

export function previousClosedBusinessDayKey(now: Date = new Date(), businessTimezone = DEFAULT_PERFORMANCE_BUSINESS_TIMEZONE): string {
  const current = parsePerformanceDate(now, businessTimezone);
  const prevProbe = new Date(current.localStart.getTime() - 12 * 3600 * 1000);
  return parsePerformanceDate(prevProbe, businessTimezone).dateKey;
}

export function daysBetweenInclusive(fromKey: string, toKey: string, businessTimezone = DEFAULT_PERFORMANCE_BUSINESS_TIMEZONE): number {
  const tz = resolvePerformanceBusinessTimezone(businessTimezone);
  const a = parsePerformanceDate(fromKey, tz);
  const b = parsePerformanceDate(toKey, tz);
  if (a.localStart.getTime() > b.localStart.getTime()) throw new BadRequestException({ messageKey: 'validation.invalidRange' });
  // count by iterating calendar days in zone to be DST-safe
  let count = 0;
  let cursor = a.dateKey;
  while (true) {
    count += 1;
    if (cursor === b.dateKey) break;
    const c = parsePerformanceDate(cursor, tz);
    const next = new Date(c.localStart.getTime() + 36 * 3600 * 1000); // middle of next day
    cursor = parsePerformanceDate(next, tz).dateKey;
    if (count > 3700) throw new BadRequestException({ messageKey: 'validation.invalidRange' });
  }
  return count;
}

export function enumerateDates(fromKey: string, toKey: string, businessTimezone = DEFAULT_PERFORMANCE_BUSINESS_TIMEZONE): string[] {
  const tz = resolvePerformanceBusinessTimezone(businessTimezone);
  const count = daysBetweenInclusive(fromKey, toKey, tz);
  const out: string[] = [];
  let cursor = parsePerformanceDate(fromKey, tz).dateKey;
  for (let i = 0; i < count; i++) {
    out.push(cursor);
    const c = parsePerformanceDate(cursor, tz);
    cursor = parsePerformanceDate(new Date(c.localStart.getTime() + 36 * 3600 * 1000), tz).dateKey;
  }
  return out;
}

export function sha256(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(record[k])}`).join(',')}}`;
  }
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (typeof value === 'number') return JSON.stringify(Number(value.toFixed(6)));
  return JSON.stringify(value);
}

export function dailyIdentityHash(ctx: ActiveOperationalContext, operationalPersonId: string, dateKey: string): string {
  return sha256([ctx.companyId, ctx.branchId, operationalPersonId, dateKey, PERFORMANCE_DAILY_CONTEXT_KEY]);
}

export function runRequestHash(ctx: ActiveOperationalContext, dateKeys: string[], triggerType: string, scope: unknown): string {
  return sha256([ctx.companyId, ctx.branchId, dateKeys, triggerType, scope, PERFORMANCE_DAILY_CONTEXT_KEY]);
}

export function clientRequestHash(ctx: ActiveOperationalContext, triggerType: string, clientRequestId: string): string {
  return sha256([ctx.companyId, ctx.branchId, triggerType, clientRequestId, PERFORMANCE_DAILY_CONTEXT_KEY]);
}

export type EvidenceFingerprint = { sha256: string; count: number };

export function createEvidenceHasher() {
  const hash = createHash('sha256');
  let count = 0;
  let first = true;
  let cached: EvidenceFingerprint | null = null;
  hash.update('[');
  return {
    push(evidence: any) {
      const item = {
        sourceType: evidence?.sourceType,
        sourceId: evidence?.sourceId,
        sourceNumber: evidence?.sourceNumber ?? null,
        occurredAt: evidence?.occurredAt ?? null,
        contribution: evidence?.contribution ?? null,
      };
      if (!first) hash.update(',');
      hash.update(stableStringify(item));
      first = false;
      count += 1;
    },
    digest(): EvidenceFingerprint {
      // Hash digest mutates the hasher. Cache the finalized value so repeated reads can
      // never append a second terminator or report a count that disagrees with the hash.
      if (!cached) {
        hash.update(']');
        cached = { sha256: hash.digest('hex'), count };
      }
      return cached;
    },
  };
}

/** Stable per-batch integrity hash for durable evidence staging payloads. */
export function evidencePayloadHash(payload: any[]): string {
  return createHash('sha256').update(stableStringify(payload)).digest('hex');
}

/**
 * Canonical fingerprint for an evidence stream that refused truncation. No evidence is
 * published from such a stream, so the fingerprint must describe the empty published set,
 * never the partially read prefix or the over-limit count that triggered refusal.
 */
export function truncatedEvidenceFingerprint(): EvidenceFingerprint {
  return createEvidenceHasher().digest();
}

export function canonicalKpiFingerprintInput(k: any) {
  const evidence = Array.isArray(k?.evidence) ? k.evidence : [];
  let evidenceFp: EvidenceFingerprint;
  if (k?.evidenceFingerprint && typeof k.evidenceFingerprint.sha256 === 'string') {
    evidenceFp = { sha256: String(k.evidenceFingerprint.sha256), count: Number(k.evidenceFingerprint.count ?? k?.evidenceCount ?? evidence.length ?? 0) };
  } else {
    const h = createEvidenceHasher();
    for (const e of evidence) h.push(e);
    evidenceFp = h.digest();
  }
  return {
    code: k?.kpi?.code,
    isRequired: k?.isRequired === true,
    isInformational: k?.isInformational === true,
    rawStatus: k?.rawStatus,
    rawValue: k?.rawValue,
    targetValue: k?.target?.targetValue ?? null,
    targetRevision: k?.versions?.targetRevision ?? null,
    scoringMode: k?.scoringRule?.scoringMode ?? null,
    ruleRevision: k?.versions?.scoringRuleVersion ?? null,
    weightPercent: k?.weightPercent,
    score: k?.score,
    weightedContribution: k?.weightedContribution,
    evidenceCount: Number(k?.evidenceCount ?? evidenceFp.count ?? 0),
    evidenceSha256: evidenceFp.sha256,
    excluded: k?.excluded || { count: 0, reasons: {} },
  };
}

export function sourceFingerprint(kpis: any[], sourceErrors: any[] = [], status = 'CALCULATED', errorDetail: string | null = null): string {
  return sha256({
    v: 2,
    status,
    errorDetail: errorDetail ?? null,
    sourceErrors: (sourceErrors || []).map((e: any) => ({ kpiId: e?.kpiId ?? null, code: e?.code ?? null, message: e?.message ?? null })),
    kpis: (kpis || []).map(canonicalKpiFingerprintInput),
  });
}

export type BusinessTimezoneResolution = {
  businessTimezone: string;
  source: 'SYSTEM_SETTING' | 'DEFAULT_UTC';
  settingKey?: string;
  missingConfiguration: boolean;
  invalidConfiguration: boolean;
};

export async function resolveBusinessTimezoneDetailed(prisma: Prisma.TransactionClient | any, ctx?: ActiveOperationalContext): Promise<BusinessTimezoneResolution> {
  // Canonical explicit policy with tenant/branch precedence when context is available.
  // Precedence: branch-scoped PERFORMANCE_BUSINESS_TIMEZONE -> company-scoped -> global PERFORMANCE_BUSINESS_TIMEZONE -> global BUSINESS_TIMEZONE.
  // Missing configuration => explicit UTC default. Invalid configuration => explicit error (never silent UTC fallback).
  // Lookup failure => explicit error. No host OS timezone dependency.
  const keys: string[] = [];
  if (ctx?.branchId) keys.push(`PERFORMANCE_BUSINESS_TIMEZONE:BRANCH:${ctx.branchId}`);
  if (ctx?.companyId) keys.push(`PERFORMANCE_BUSINESS_TIMEZONE:COMPANY:${ctx.companyId}`);
  keys.push('PERFORMANCE_BUSINESS_TIMEZONE', 'BUSINESS_TIMEZONE');

  for (const key of keys) {
    let row: any = null;
    try {
      row = await prisma.systemSetting.findUnique({ where: { key } });
    } catch (e: any) {
      throw new BadRequestException({ messageKey: 'performance.businessTimezoneLookupFailed', message: `Unable to resolve business timezone setting ${key}: ${String(e?.message || e).slice(0, 200)}` });
    }
    const val = String((row as any)?.value ?? '').trim();
    if (!val) continue;
    const tz = resolvePerformanceBusinessTimezone(val); // throws on invalid IANA; never silent UTC fallback
    return { businessTimezone: tz, source: 'SYSTEM_SETTING', settingKey: key, missingConfiguration: false, invalidConfiguration: false };
  }
  return { businessTimezone: DEFAULT_PERFORMANCE_BUSINESS_TIMEZONE, source: 'DEFAULT_UTC', missingConfiguration: true, invalidConfiguration: false };
}

export async function resolveBusinessTimezone(prisma: Prisma.TransactionClient | any, ctx?: ActiveOperationalContext): Promise<string> {
  const resolved = await resolveBusinessTimezoneDetailed(prisma, ctx);
  return resolved.businessTimezone;
}

export async function acquirePerformanceDailyBoundary(tx: Prisma.TransactionClient, ctx: ActiveOperationalContext, dateKey: string) {
  const resource = 'ATSOFT:PERF:DAILY:' + sha256([ctx.companyId, ctx.branchId, dateKey]);
  const rows = await tx.$queryRaw<Array<{ result: number }>>`
    DECLARE @result int;
    EXEC @result = sp_getapplock @Resource = ${resource}, @LockMode = 'Exclusive', @LockOwner = 'Transaction', @LockTimeout = 10000;
    SELECT @result AS result;
  `;
  if (rows[0]?.result !== 0 && rows[0]?.result !== 1) {
    throw new ConflictException({ messageKey: 'performance.concurrentCalculation', message: 'Another performance calculation is running for this scope' });
  }
}
