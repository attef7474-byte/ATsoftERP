import * as fs from 'fs';
import * as path from 'path';

const repo = path.resolve(__dirname, '..', '..', '..');
const read = (p: string) => fs.readFileSync(path.join(repo, p), 'utf8');

describe('Performance Phase 4 daily engine frontend contracts', () => {
  const dailyPage = read('apps/web/src/app/admin/performance/daily/page.tsx');
  const runsPage = read('apps/web/src/app/admin/performance/calculation-runs/page.tsx');
  const nav = read('apps/web/src/components/admin/shell/navigation-data.ts');
  const en = read('apps/web/src/lib/i18n/locales/en/core.ts');
  const ar = read('apps/web/src/lib/i18n/locales/ar/core.ts');
  const enNav = read('apps/web/src/lib/i18n/locales/en/navigation.ts');
  const arNav = read('apps/web/src/lib/i18n/locales/ar/navigation.ts');
  const controller = read('apps/api/src/modules/performance/daily/performance-daily.controller.ts');

  it('routes and navigation are wired for daily results and calculation runs', () => {
    expect(nav).toContain("route: '/admin/performance/daily'");
    expect(nav).toContain("route: '/admin/performance/calculation-runs'");
    expect(nav).toContain("permission: 'performance-result:read'");
    expect(nav).toContain("permission: 'performance-run:read'");
    expect(enNav).toContain('performanceDaily');
    expect(enNav).toContain('performanceCalculationRuns');
    expect(arNav).toContain('performanceDaily');
    expect(arNav).toContain('performanceCalculationRuns');
  });

  it('daily page uses real APIs, permission gates, and no mock data', () => {
    expect(dailyPage).toContain("/performance/daily");
    expect(dailyPage).toContain("/performance/daily/${id}/kpis");
    expect(dailyPage).toContain("/performance/daily/${id}/evidence");
    expect(dailyPage).toContain("/performance/daily/${id}/revisions");
    expect(dailyPage).toContain("/performance/daily/${id}/source-status");
    expect(dailyPage).toContain("/performance/calculate/daily");
    expect(dailyPage).toContain("/performance/recalculate/daily");
    expect(dailyPage).toContain("performance-result:read");
    expect(dailyPage).toContain("performance-evidence:read");
    expect(dailyPage).toContain("performance-run:execute");
    expect(dailyPage).toContain("performance-recalculate:execute");
    expect(dailyPage).not.toMatch(/mock|dummy|fakeData/i);
  });

  it('daily detail renders snapshots, evidence, revision and no-ranking notice', () => {
    expect(dailyPage).toContain('kpiBreakdown');
    expect(dailyPage).toContain('revisionHistory');
    expect(dailyPage).toContain('evidenceRefs');
    expect(dailyPage).toContain('sourceChanged');
    expect(dailyPage).toContain('noRankingNotice');
    expect(dailyPage).toContain('scoreValue');
    expect(dailyPage).toContain('noScore');
    expect(dailyPage).toContain("kind === 'rawStatus'");
    expect(dailyPage).toContain('<StatusPill value={kpi.rawStatus} kind="rawStatus" />');
  });

  it('calculation runs page covers runs, calculate and bounded backfill', () => {
    expect(runsPage).toContain('/performance/calculation-runs');
    expect(runsPage).toContain('/performance/calculate/daily');
    expect(runsPage).toContain('/performance/backfill/daily');
    expect(runsPage).toContain('performance-run:read');
    expect(runsPage).toContain('performance-run:execute');
    expect(runsPage).toContain('performance-backfill:execute');
    expect(runsPage).toContain('backfillSafety');
    expect(runsPage).not.toMatch(/mock|dummy|fakeData/i);
  });

  it('i18n has mirrored daily namespace and key status labels in EN/AR', () => {
    for (const src of [en, ar]) {
      expect(src).toContain('daily: {');
      expect(src).toContain('status_CALCULATED');
      expect(src).toContain('status_INCOMPLETE');
      expect(src).toContain('status_NOT_APPLICABLE');
      expect(src).toContain('status_ERROR');
      expect(src).toContain('rawStatus_CALCULABLE');
      expect(src).toContain('runStatus_COMPLETED_WITH_ERRORS');
      expect(src).toContain('reason_ADMIN_RECALCULATION');
      expect(src).toContain('noRankingNotice');
    }
    expect(ar).toMatch(/[\u0600-\u06FF]/);
  });

  it('controller exposes required Phase 4 routes and distinct permissions', () => {
    expect(controller).toContain("@Get('daily')");
    expect(controller).toContain("@Get('daily/:id/source-status')");
    expect(controller).toContain("@Post('calculate/daily')");
    expect(controller).toContain("@Post('recalculate/daily')");
    expect(controller).toContain("@Post('backfill/daily')");
    expect(controller).toContain("@Post('calculate/scheduled')");
    expect(controller).toContain("performance-evidence:read");
    expect(controller).toContain("performance-recalculate:execute");
    expect(controller).toContain("performance-backfill:execute");
  });
});