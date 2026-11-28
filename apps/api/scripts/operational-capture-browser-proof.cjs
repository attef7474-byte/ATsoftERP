const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createServer, request } = require('node:http');
const { createWriteStream, existsSync } = require('node:fs');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright');

module.exports = async function verifyBrowser({ port, repo, output, ...fixture }) {
  const webPort = Number(process.env.OPCAP_PROOF_WEB_PORT ?? '47157');
  const proxyPort = Number(process.env.OPCAP_PROOF_PROXY_PORT ?? '47156');
  for (const value of [port, webPort, proxyPort]) assert.ok(value >= 47000 && value <= 47999);
  assert.equal(new Set([port, webPort, proxyPort]).size, 3);
  const origin = 'http://127.0.0.1:' + proxyPort;
  const stdout = createWriteStream(join(output, 'web-runtime.log'));
  const web = spawn(process.execPath, [require.resolve('next/dist/bin/next', { paths: [join(repo, 'apps/web')] }), 'start', '--port', String(webPort), '--hostname', '127.0.0.1'], {
    cwd: join(repo, 'apps/web'), env: { ...process.env, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1' },
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  web.stdout.pipe(stdout, { end: false }); web.stderr.pipe(stdout, { end: false });
  web.once('close', () => stdout.end());
  const proxy = createServer((req, res) => {
    const target = req.url.startsWith('/api/v1/') ? port : webPort;
    const upstream = request({ hostname: '127.0.0.1', port: target, path: req.url, method: req.method, headers: req.headers }, response => {
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    });
    upstream.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(upstream);
  });
  let browser;
  try {
    let ready = false;
    for (let attempt = 0; attempt < 90; attempt++) {
      if (web.exitCode !== null) throw Error('Proof web exited ' + web.exitCode);
      if ((await fetch('http://127.0.0.1:' + webPort, { signal: AbortSignal.timeout(2000) }).catch(() => null))?.ok) {
        ready = true;
        break;
      }
      await delay(600);
    }
    assert.ok(ready, 'Proof web failed health check');
    await new Promise((ok, fail) => proxy.listen(proxyPort, '127.0.0.1', ok).once('error', fail));
    const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
    browser = await chromium.launch({ executablePath: chrome });
    const failures = [];
    const favicon = [];
    await verifyWorkspaces(browser, origin, output, fixture, failures, favicon);
    await verifyInteractions(browser, origin, output, fixture, failures, favicon);
    assert.deepEqual(failures, []);
    console.log('BROWSER_EN_LTR=PASS; BROWSER_AR_RTL=PASS; DYNAMIC_FIELD_RENDERED=PASS; A4_PDF=PASS; BROWSER_ERRORS=0; EXPECTED_FAVICON=' + favicon.length);
  } finally {
    if (browser) await browser.close();
    if (proxy.listening) proxy.close();
    if (web.exitCode === null) web.kill();
  }
};
const LABELS = {
  en: {
    titles: ['Operational Data Entry', 'Operational Templates', 'Operational Records', 'Operational Reports', 'Print'],
    materials: 'Material observations', downtime: 'Downtime observations', counters: 'Counters', quality: 'Quality',
    category: 'Operational category', department: 'Department', machine: 'Machine', shift: 'Shift',
  },
  ar: {
    titles: ['تسجيل بيانات التشغيل', 'إعدادات نماذج التشغيل', 'سجل بيانات التشغيل', 'تقارير التشغيل', 'طباعة'],
    materials: 'المواد المستهلكة', downtime: 'ملاحظات التوقف', counters: 'العدادات', quality: 'الجودة',
    category: 'فئة التشغيل', department: 'القسم', machine: 'الماكينة', shift: 'الوردية',
  },
};
const endpointPrefix = '/api/v1/production/operational-capture/';
const adminPrefix = '/admin/production/operational-';
const button = (root, name) => root.getByRole('button', { name, exact: true });
const cell = (root, name) => root.getByRole('cell', { name, exact: true });
const textbox = (root, name) => root.getByRole('textbox', { name, exact: true });
const heading = (root, name) => root.getByRole('heading', { name, exact: true }).first();
const dropdown = (root, name) => root.getByRole('combobox', { name, exact: true });

async function call(page, method, path, trigger) {
  const [response] = await Promise.all([
    page.waitForResponse(response => new URL(response.url()).pathname === endpointPrefix + path && response.request().method() === method),
    trigger(),
  ]);
  assert.ok(response.ok(), method + ' ' + path + ' returned ' + response.status());
  return response;
}

async function lookup(page, label, code) {
  await button(page, label).press('F9');
  const modal = page.locator('.fixed.inset-0.z-50').filter({ has: page.locator('input[type=text]') });
  await modal.getByRole('textbox').fill(code);
  await cell(modal, code).click();
  await modal.waitFor({ state: 'hidden' });
}

async function recordAction(page, recordId, label, action, expected, note) {
  await button(page, label).click();
  const dialog = page.getByRole('dialog', { name: label });
  if (note) await textbox(dialog, 'Reason').fill(note);
  const response = await call(page, 'POST', 'records/' + recordId + '/' + action, () => button(dialog, 'Confirm').click());
  const row = await response.json();
  assert.equal(row.status, expected);
  await dialog.waitFor({ state: 'hidden' });
  return row;
}

function monitor(page, failures, expectedFavicon) {
  page.on('pageerror', error => failures.push('pageerror ' + error.name));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const location = message.location().url;
    if (location && new URL(location).pathname === '/favicon.ico' && /404/.test(message.text())) expectedFavicon.push(location);
    else failures.push('console error ' + (location ? new URL(location).pathname : '') + ': ' + message.text().slice(0, 190));
  });
  page.on('response', response => {
    const url = new URL(response.url());
    const status = response.status();
    if (status >= 400 && (url.pathname.startsWith('/api/v1/') || url.pathname.startsWith('/_next/'))) {
      failures.push(url.pathname + ' ' + status);
    }
  });
  page.on('requestfailed', req => {
    const url = new URL(req.url());
    if ((url.pathname.startsWith(endpointPrefix) || url.pathname.startsWith('/_next/')) &&
        req.failure()?.errorText !== 'net::ERR_ABORTED') failures.push(url.pathname + ' ' + req.failure()?.errorText);
  });
}

async function browserSession(browser, origin, token, language) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: language, acceptDownloads: true });
  await context.addCookies([{ name: 'atsoft_locale', value: language, url: origin }]);
  await context.addInitScript(access => localStorage.setItem('accessToken', access), token);
  return context;
}

async function verifyWorkspaces(browser, origin, output, fixture, failures, favicon) {
  for (const [language, direction] of [['en', 'ltr'], ['ar', 'rtl']]) {
    const { titles, materials, downtime, counters } = LABELS[language];
    const context = await browserSession(browser, origin, fixture.token, language);
    const page = await context.newPage();
    monitor(page, failures, favicon);
    try {
      const paths = ['entry?edit=' + fixture.recordId, 'templates', 'records?view=' + fixture.recordId, 'reports'];
      for (const [index, path] of paths.entries()) {
        await page.goto(origin + adminPrefix + path);
        await heading(page, titles[index]).waitFor();
        await page.waitForFunction(expected => document.documentElement.dir === expected, direction);
        if (index === 0) {
          const field = page.locator('[data-field-code="UNKNOWN_TO_SOURCE"]').getByRole('textbox');
          await field.waitFor();
          assert.equal(await field.inputValue(), 'Fixture dynamic field');
          await button(page, materials).click();
          await page.getByRole('textbox', { name: language === 'ar' ? 'الكمية' : 'Quantity', exact: true }).waitFor();
          await button(page, downtime).click();
          await heading(page, downtime).waitFor();
          await button(page, counters).click();
          await heading(page, counters).waitFor();
          await button(page, language === 'ar' ? 'اختبار MEASUREMENTS' : 'Proof MEASUREMENTS').click();
          await field.waitFor();
        }
        if (index === 1) await cell(page, fixture.templateCode).first().waitFor();
        if (index === 2) {
          await page.getByText(fixture.recordNumber, { exact: true }).first().waitFor();
          await button(page, titles[4]).click();
          await page.locator('.opcap-print-content').waitFor();
          await page.pdf({ path: join(output, language + '-record.pdf'), preferCSSPageSize: true });
        }
        if (index === 3) await page.getByRole('button', { name: language === 'ar' ? 'اتجاهات القراءات' : 'Measurement trends', exact: true }).waitFor();
        await page.screenshot({ path: join(output, language + '-' + path.split('?')[0] + '.png'), fullPage: true });
      }
    } finally {
      await context.close();
    }
  }
}

async function verifyInteractions(browser, origin, output, fixture, failures, favicon) {
  const context = await browserSession(browser, origin, fixture.token, 'en');
  const page = await context.newPage();
  monitor(page, failures, favicon);
  const root = origin + adminPrefix;
  const recordPath = 'records/' + fixture.recordId;
  const recordUrl = root + 'records?view=' + fixture.recordId;
  try {
    await page.goto(root + 'entry?edit=' + fixture.recordId);
    const field = page.locator('[data-field-code="UNKNOWN_TO_SOURCE"]').getByRole('textbox');
    await field.fill('Browser-saved proof');
    await button(page.getByRole('navigation', { name: 'Sections' }), 'Review and save').click();
    const saved = await (await call(page, 'PATCH', recordPath, () => button(page, 'Save draft').click())).json();
    assert.equal(saved.record.id, fixture.recordId);
    assert.equal(saved.values.find(value => value.code === 'UNKNOWN_TO_SOURCE').value, 'Browser-saved proof');

    await page.goto(root + 'records');
    if (fixture.bench) {
      await button(page, 'Next').click();
      await page.getByText(/^2 \/ [1-9][0-9]*$/).waitFor();
    }
    await textbox(page, 'Search').fill(fixture.recordNumber);
    await button(page, 'Apply filters').click();
    await button(page.getByRole('row').filter({ has: cell(page, fixture.recordNumber) }), 'View').click();
    await recordAction(page, fixture.recordId, 'Submit', 'submit', 'SUBMITTED');
    const supervisorContext = await browserSession(browser, origin, fixture.supervisorToken, 'en');
    try {
      const supervisor = await supervisorContext.newPage();
      monitor(supervisor, failures, favicon);
      await supervisor.goto(recordUrl);
      await recordAction(supervisor, fixture.recordId, 'Review', 'review', 'SUBMITTED', 'Browser review');
      await recordAction(supervisor, fixture.recordId, 'Approve', 'approve', 'APPROVED', 'Browser approval');
      await recordAction(supervisor, fixture.recordId, 'Lock', 'lock', 'LOCKED');
    } finally {
      await supervisorContext.close();
    }
    await page.goto(recordUrl);
    const corrected = await recordAction(page, fixture.recordId, 'Create correction', 'correct', 'DRAFT', 'Browser correction');
    assert.ok(corrected.revision >= 3);
    await button(page, 'History').click();
    const earlier = page.getByRole('row').filter({ has: cell(page, 'Locked') }).first();
    await button(earlier, 'View').click();
    await page.getByText('Browser approval', { exact: true }).first().waitFor();
    const downloadRecord = page.waitForEvent('download');
    await button(page, 'Export Excel').click();
    assert.match((await downloadRecord).suggestedFilename(), /\.xlsx$/);
    await page.getByRole('link', { name: 'Copy as new', exact: true }).click();
    await button(page, 'Machine').filter({ hasText: fixture.machineCode }).waitFor();
    await lookup(page, 'Shift', fixture.shiftCode);
    await button(page, 'Load form').click();
    await page.getByRole('checkbox', { name: /Copy compatible measurements/ }).check();
    const copied = await (await call(page, 'POST', recordPath + '/copy', () => button(page, 'Copy as new').click())).json();
    assert.notEqual(copied.record.id, fixture.recordId);
    assert.equal(copied.readings.length, 0);

    await page.goto(root + 'templates');
    const sourceVersion = page.getByRole('row').filter({ has: cell(page, fixture.templateCode) }).filter({ has: cell(page, 'Superseded') });
    await button(sourceVersion, 'View').click();
    await button(page, 'Preview').click();
    await page.locator('[data-field-code="UNKNOWN_TO_SOURCE"]').waitFor();
    const downloadTemplate = page.waitForEvent('download');
    await button(page, 'Download input workbook').click();
    assert.match((await downloadTemplate).suggestedFilename(), /-v1\.xlsx$/);
    await page.getByLabel('Workbook').setInputFiles({ name: 'capture.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: fixture.workbook });
    const preview = await (await call(page, 'POST', 'excel/preview', () => button(page, 'Validate workbook').click())).json();
    assert.deepEqual(preview.errors, []);
    const imported = await (await call(page, 'POST', 'excel/confirm', () => button(page, 'Confirm import').click())).json();
    assert.deepEqual(imported.records, [fixture.importedNumber]);

    await page.goto(root + 'templates');
    await button(page.getByRole('row').filter({ has: cell(page, fixture.draftTemplateCode) }), 'View').click();
    await button(page, 'Edit draft').click();
    await dropdown(page, 'Applicability scope').selectOption('department');
    await lookup(page, 'Department', fixture.departmentCode);
    await button(page, 'Add · Field').click();
    const controlIds = await page.locator('fieldset input[id], fieldset select[id]').evaluateAll(controls => controls.map(control => control.id));
    assert.equal(new Set(controlIds).size, controlIds.length, 'Template controls must have distinct label targets');
    const newField = page.locator('details').first().locator('details').last();
    await textbox(newField, 'Code').fill('BROWSER_DEFINED');
    await textbox(newField, 'Arabic name').fill('حقل تحقق المتصفح');
    await textbox(newField, 'English name').fill('Browser defined');
    const patch = page.waitForResponse(response => new URL(response.url()).pathname.startsWith(endpointPrefix + 'templates/') && response.request().method() === 'PATCH');
    await button(page, 'Save draft').click();
    const draft = await patch;
    assert.ok(draft.ok(), 'Template field save returned ' + draft.status());
    const version = await draft.json();
    assert.ok(version.sections.flatMap(section => section.fields).some(item => item.code === 'BROWSER_DEFINED'));
    await button(page, 'Activate').click();
    const activated = await (await call(page, 'POST', 'templates/' + version.id + '/activate',
      () => button(page.getByRole('dialog', { name: 'Activate' }), 'Confirm').click())).json();
    assert.equal(activated.status, 'ACTIVE');

    for (const category of ['PACKAGING', 'MANUFACTURING', 'MIXING', 'GENERATOR', 'SOLAR']) {
      await page.goto(root + 'entry');
      await lookup(page, 'Operational category', category);
      await lookup(page, 'Shift', fixture.shiftCode);
      if (category === 'PACKAGING') await lookup(page, 'Department', fixture.departmentCode);
      const result = await (await call(page, 'POST', 'resolve', () => button(page, 'Load form').click())).json();
      assert.equal(result.context.snapshot.category.code, category);
      await page.locator('[data-field-code]').first().waitFor();
      if (category === 'PACKAGING') {
        await page.locator('[data-field-code="BROWSER_DEFINED"]').waitFor();
        await page.locator('[data-field-code="BROWSER_DEFINED"]').getByRole('textbox').fill('0');
      }
    }

    await page.goto(root + 'reports');
    await call(page, 'GET', 'reports', () => button(page, 'Measurement trends').click());
    await page.screenshot({ path: join(output, 'en-report-trends-interaction.png'), fullPage: true });

    const readOnly = await browserSession(browser, origin, fixture.readerToken, 'en');
    try {
      const reader = await readOnly.newPage();
      monitor(reader, failures, favicon);
      await reader.goto(recordUrl);
      await reader.getByText(fixture.recordNumber, { exact: true }).first().waitFor();
      for (const name of ['Approve', 'Submit', 'Print', 'Export Excel']) assert.equal(await button(reader, name).count(), 0);
      await reader.goto(root + 'templates');
      await reader.getByText('You do not have access to this workspace.', { exact: true }).waitFor();
    } finally {
      await readOnly.close();
    }
    console.log('BROWSER_F9_CATEGORIES=5; BROWSER_TEMPLATE_FIELD_ACTIVATION=PASS; BROWSER_RECORD_LIFECYCLE=PASS; BROWSER_EXCEL=PASS; BROWSER_FILTERS=PASS; BROWSER_REPORT=PASS; BROWSER_READ_ONLY=PASS');
  } catch (error) {
    await page.screenshot({ path: join(output, 'browser-interaction-failure.png'), fullPage: true }).catch(() => {});
    throw error;
  } finally {
    await context.close();
  }
}
