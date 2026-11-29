const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const { createWriteStream, mkdirSync } = require('node:fs');
const { join, resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const bcrypt = require('bcryptjs');
const ExcelJS = require('exceljs');
const { PrismaClient, Prisma } = require('@prisma/client');
const { PrismaMssql } = require('@prisma/adapter-mssql');
const { seedOperationalCapture } = require('../dist/prisma/seed/operational-capture-seed');

const database = process.env.OPCAP_PROOF_DATABASE;
assert.match(database ?? '', /^ATsoftERP_OPCAP_(EMPTY|PROOF|INTEGRATION)_\d{14}$/);
const connectionString = process.env.OPCAP_PROOF_DATABASE_URL;
assert.ok(connectionString?.includes(';database=' + database + ';'), 'Provide an isolated proof-only database configuration');
const port = Number(process.env.OPCAP_PROOF_API_PORT ?? '47155');
assert.ok(port >= 47000 && port <= 47999);
const origin = 'http://127.0.0.1:' + port;
const repo = resolve(__dirname, '../../..');
const output = join(repo, '.tmp/opcap-proof', process.env.OPCAP_PROOF_LOCALE === 'ar' ? 'ar' : 'en');
mkdirSync(output, { recursive: true });
const prisma = new PrismaClient({ adapter: new PrismaMssql(connectionString) });
const password = randomBytes(24).toString('base64url') + 'A$9';
const suffix = randomBytes(5).toString('hex').toUpperCase();
let child;
let gate = 'database identity';

const key = name => 'OPC_' + name + '_' + suffix;
const header = (token, branch) => ({
  Authorization: 'Bearer ' + token, 'x-active-company-id': branch.companyId, 'x-active-branch-id': branch.id,
});
async function json(path, headers, method = 'GET', payload, expected) {
  const multipart = payload instanceof FormData;
  const response = await fetch(origin + '/api/v1/' + path, {
    method, headers: { ...(multipart ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: payload === undefined ? undefined : multipart ? payload : JSON.stringify(payload),
  });
  const content = response.headers.get('content-type') ?? '';
  const data = content.includes('json') ? await response.json() : Buffer.from(await response.arrayBuffer());
  if (expected) assert.equal(response.status, expected, method + ' ' + path + ' ' + data?.messageKey);
  else assert.ok(response.ok, method + ' ' + path + ' ' + response.status + ' ' + data?.messageKey);
  return data;
}
const api = (path, ...parameters) => json('production/operational-capture/' + path, ...parameters);
function names(code) { return { code, nameEn: 'Proof ' + code, nameAr: 'اختبار ' + code }; }
async function actor(role, branch, name, departmentId) {
  return prisma.user.create({ data: {
    companyId: branch.companyId, branchId: branch.id, departmentId, name, email: key(name).toLowerCase() + '@example.invalid',
    passwordHash: await bcrypt.hash(password, 12), roles: { create: { roleId: role.id } },
  } });
}
async function effects() {
  return Promise.all([prisma.inventoryMovement.count(), prisma.inventoryBalance.count(), prisma.productionOutputEvent.count(),
    prisma.maintenanceRequest.count(), prisma.downtimeLog.count(), prisma.downtimeSegment.count()]);
}
async function start() {
  const stream = createWriteStream(join(output, 'api-runtime.log'));
  child = spawn(process.execPath, [join(repo, 'apps/api/dist/src/main.js')], {
    cwd: join(repo, 'apps/api'), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DATABASE_URL: connectionString, PORT: String(port), API_BIND_HOST: '127.0.0.1', JWT_SECRET: randomBytes(48).toString('base64url'),
      NODE_ENV: 'production', CORS_ORIGINS: origin, SWAGGER_ENABLED: 'false' },
  });
  child.stdout.pipe(stream, { end: false }); child.stderr.pipe(stream, { end: false });
  child.once('close', () => stream.end());
  for (let attempt = 0; attempt < 90; attempt++) {
    if (child.exitCode !== null) throw Error('Proof API exited ' + child.exitCode);
    if ((await fetch(origin + '/api/v1/health', { signal: AbortSignal.timeout(2000) }).catch(() => null))?.ok) {
      console.log('PROOF_API_HEALTH=PASS; PID=' + child.pid + '; ENTRY=apps/api/dist/src/main.js; CWD=apps/api');
      return;
    }
    await delay(600);
  }
  throw Error('Proof API did not answer health check');
}
async function main() {
  assert.equal((await prisma.$queryRaw(Prisma.sql(['SELECT DB_NAME() AS [name]'])))[0].name, database);
  console.log('PROOF_DB=' + database + '; API_LOOPBACK_PORT=' + port);
  const preFixture = await effects();
  gate = 'fixture authorities';
  const company = await prisma.company.create({ data: { code: key('COMPANY'), name: 'Capture proof company' } });
  const otherCompany = await prisma.company.create({ data: { code: key('OTHER'), name: 'Other proof company' } });
  const branch = await prisma.branch.create({ data: { code: key('BRANCH'), name: 'Capture proof branch', companyId: company.id } });
  const sibling = await prisma.branch.create({ data: { code: key('BRANCH2'), name: 'Sibling proof branch', companyId: company.id } });
  const outside = await prisma.branch.create({ data: { code: key('BRANCH3'), name: 'Other proof branch', companyId: otherCompany.id } });
  const own = { companyId: company.id, branchId: branch.id };
  const count = () => prisma.operationalCaptureRecord.count({ where: own });
  const department = await prisma.department.create({ data: { code: key('DEPT'), name: 'Capture proof department', ...own } });
  const role = await prisma.role.upsert({ where: { code: 'SUPER_ADMIN' }, update: {}, create: { code: 'SUPER_ADMIN', name: 'Super Admin' } });
  const restricted = await prisma.role.create({ data: { code: key('READER'), name: 'Capture proof reader' } });
  const supervisorRole = await prisma.role.create({ data: { code: key('SUPERVISOR'), name: 'Capture proof supervisor' } });
  const recorderRole = await prisma.role.create({ data: { code: key('RECORDER'), name: 'Capture proof recorder' } });
  gate = 'fixture actor provisioning';
  const operator = await actor(role, branch, 'Recorder');
  const reviewer = await actor(supervisorRole, branch, 'Reviewer', department.id);
  const reader = await actor(restricted, branch, 'Reader');
  const recorder = await actor(recorderRole, branch, 'Scoped');
  const outsider = await actor(restricted, outside, 'Outsider');
  const supervisor = await prisma.operationalPerson.create({
    data: { code: key('SUPERVISOR'), name: 'Capture supervisor', userId: reviewer.id },
  });
  await prisma.operationalPersonAssignment.create({
    data: { ...own, departmentId: department.id, personnelId: supervisor.id, leadershipLevel: 'DEPARTMENT_HEAD',
      effectiveFrom: new Date(Date.now() - 86400000 * 3) },
  });
  gate = 'fixture starter configuration';
  assert.equal((await seedOperationalCapture(prisma, { branchId: branch.id, actorId: operator.id })).starters, 5);
  assert.equal((await seedOperationalCapture(prisma, { branchId: branch.id, actorId: operator.id })).starters, 0);
  const readPermission = await prisma.permission.findUniqueOrThrow({ where: { key: 'operational-record:read' } });
  await prisma.rolePermission.create({ data: { roleId: restricted.id, permissionId: readPermission.id } });
  const createPermission = await prisma.permission.findUniqueOrThrow({ where: { key: 'operational-record:create' } });
  await prisma.rolePermission.createMany({ data: [readPermission, createPermission].map(permission => ({ roleId: recorderRole.id, permissionId: permission.id })) });
  // The shared admin shell loads these read-only resources for every authenticated workspace.
  const shellPermissions = await prisma.permission.findMany({
    where: { key: { in: ['settings.appearance.view', 'notifications:read'] } },
  });
  assert.equal(shellPermissions.length, 2);
  await prisma.rolePermission.createMany({
    data: [restricted.id, supervisorRole.id].flatMap(roleId =>
      shellPermissions.map(permission => ({ roleId, permissionId: permission.id }))),
  });
  const supervisorPermissions = await prisma.permission.findMany({ where: { key: { in: [
    'operational-record:read', 'operational-record:review', 'operational-record:approve', 'operational-record:reject-return', 'operational-record:lock',
  ] } } });
  assert.equal(supervisorPermissions.length, 5);
  await prisma.rolePermission.createMany({ data: supervisorPermissions.map(permission => ({ roleId: supervisorRole.id, permissionId: permission.id })) });
  gate = 'fixture canonical references';
  const packaging = await prisma.operationType.findUniqueOrThrow({ where: { code: 'PACKAGING' } });
  const machine = await prisma.machine.create({ data: { code: key('MACHINE'), name: 'Proof packer', ...own,
    departmentId: department.id, operationTypeId: packaging.id } });
  const otherMachine = await prisma.machine.create({ data: { code: key('MACHINE_OTHER'), name: 'Sibling machine', companyId: company.id, branchId: sibling.id } });
  const night = await prisma.productionShift.create({ data: { ...own, code: key('NIGHT'), name: 'Night', startTime: '22:00', endTime: '06:00' } });
  const fullDay = await prisma.productionShift.create({ data: { ...own, code: key('FULL_DAY'), name: 'Proof full day', startTime: '00:00', endTime: '00:00', durationMinutes: 1440 } });
  const kg = await prisma.unit.findUniqueOrThrow({ where: { code: 'KG' } });
  const bag = await prisma.unit.findUniqueOrThrow({ where: { code: 'BAG' } });
  const item = await prisma.product.create({ data: { code: key('ITEM'), name: 'Proof material', unitId: kg.id, unit: kg.code, itemType: 'RAW_MATERIAL' } });
  const when = new Date(Date.now() - 86400000 * 2);
  when.setUTCHours(1, 15, 0, 0);
  const date = new Date(+when - 86400000).toISOString().slice(0, 10);
  const reason = await prisma.operationalLossReason.create({ data: { ...names(key('STOP')), ...own, status: 'ACTIVE',
    effectiveFrom: new Date(+when - 86400000), createdById: operator.id, updatedById: operator.id } });

  const startTime = new Date(+when - 120000);
  const linked = await prisma.downtimeLog.create({ data: {
    ...own, machineId: machine.id, startTime, endTime: when, durationMinutes: 2, reason: 'Proof stop', status: 'CLOSED',
  } });
  const before = await effects();
  assert.deepEqual(before, preFixture.map((value, index) => value + Number(index === 4)));

  gate = 'API startup and authentication';
  await start();
  const login = user => json('auth/login', {}, 'POST', { email: user.email, password });
  const write = header((await login(operator)).accessToken, branch);
  const review = { ...header((await login(reviewer)).accessToken, branch), 'x-active-department-id': department.id };
  const read = header((await login(reader)).accessToken, branch);
  const limited = header((await login(recorder)).accessToken, branch);
  const outsideRead = header((await login(outsider)).accessToken, outside);
  const tenantB = header(write.Authorization.slice(7), outside);
  const branchB = header(write.Authorization.slice(7), sibling);

  gate = 'dynamic template and overnight resolution';
  const fields = [
    { ...names('DEC'), kind: 'DECIMAL', unitId: kg.id, precision: 2, hardMin: '-1', hardMax: '10', normalMin: '1', required: true, exceptionRequired: true },
    { ...names('INT'), kind: 'INTEGER', required: true }, { ...names('FLAG'), kind: 'BOOLEAN', required: true },
    { ...names('TEXT_VALUE'), kind: 'TEXT' }, { ...names('DAY'), kind: 'DATE' }, { ...names('CLOCK'), kind: 'TIME' },
    { ...names('TIMESTAMP'), kind: 'DATETIME' },
    { ...names('SEL'), kind: 'SELECT', isQuality: true, options: [names('PASS'), { ...names('DISABLED'), enabled: false }] },
    { ...names('MULTI'), kind: 'MULTI_SELECT', options: [names('FIRST'), names('SECOND')] },
    { ...names('UNKNOWN_TO_SOURCE'), kind: 'TEXT' },
  ];
  const definition = {
    nameAr: 'تشغيل تجريبي', nameEn: 'Capture runtime proof', categoryId: packaging.id, machineId: machine.id, effectiveFrom: date,
    sections: [{ ...names('MEASUREMENTS'), fields }],
    counters: [{ ...names('TOTAL'), unitId: bag.id, kind: 'PRODUCTION', mode: 'CUMULATIVE', rolloverAt: '100' }],
  };
  const version = await api('templates', write, 'POST', { ...definition, code: key('TEMPLATE') });
  assert.equal(version.sections[0].fields.length, fields.length);
  await api('templates/' + version.id + '/activate', write, 'POST', { lockVersion: 0 });
  const overlap = await api('templates', write, 'POST', { ...definition, code: key('OVERLAP') });
  await api('templates/' + overlap.id + '/activate', write, 'POST', { lockVersion: 0 }, 409);
  assert.equal((await api('templates/' + version.id, write)).status, 'ACTIVE');
  await api('templates/' + version.id, write, 'PATCH', { ...definition, lockVersion: 1 }, 409);
  const context = { categoryId: packaging.id, machineId: machine.id, shiftId: night.id, observedAt: when.toISOString() };
  const resolved = await api('resolve', write, 'POST', context);
  assert.equal(resolved.version.id, version.id);
  assert.equal(resolved.context.productionDate.slice(0, 10), date);
  await api('resolve', write, 'POST', { ...context, machineId: otherMachine.id }, 400);
  assert.equal((await api('resolve', limited, 'POST', context)).version.id, version.id);
  await api('resolve', limited, 'POST', { ...context, operatorId: supervisor.id }, 403);

  gate = 'concurrent record creation and typed child rows';
  const values = [
    { code: 'DEC', value: '0', exceptionReason: 'Outside normal range' }, { code: 'INT', value: '0' }, { code: 'FLAG', value: false },
    { code: 'TEXT_VALUE', value: 'Actual reading' }, { code: 'DAY', value: date }, { code: 'CLOCK', value: '01:15:00' },
    { code: 'TIMESTAMP', value: when.toISOString() }, { code: 'SEL', value: 'PASS', result: 'PASS' },
    { code: 'MULTI', value: ['FIRST', 'SECOND'] }, { code: 'UNKNOWN_TO_SOURCE', value: 'Fixture dynamic field' },
  ];
  const draft = { values, materials: [{ productId: item.id, unitId: kg.id, quantity: '2.5', lot: 'LOT-1' }],
    downtime: [{ reasonId: reason.id, logId: linked.id, startedAt: startTime.toISOString(), endedAt: when.toISOString() }],
    readings: [{ code: 'TOTAL', opening: '95', closing: '2', exception: 'ROLLOVER', exceptionReason: 'Observed rollover' }] };
  const body = { context, versionId: version.id, requestId: randomUUID(), ...draft };
  await api('records', write, 'POST', { ...body, status: 'APPROVED' }, 400);
  await api('records', write, 'POST', { ...body, recordedById: reviewer.id }, 400);
  await api('records', write, 'POST', { ...body, context: { ...context, companyId: outside.companyId } }, 400);
  await api('records', write, 'POST', { ...body, materials: [{ ...draft.materials[0], approvedById: reviewer.id }] }, 400);
  await api('records', write, 'POST', { ...body, requestId: randomUUID(), values: [{ code: 'SEL', value: 'DISABLED' }] }, 400);
  await api('records', write, 'POST', { ...body, requestId: randomUUID(), materials: [{ ...draft.materials[0], quantity: '-1' }] }, 400);
  assert.equal(await count(), 0);
  const [record, duplicated] = await Promise.all([api('records', write, 'POST', body), api('records', write, 'POST', body)]);
  assert.equal(record.record.id, duplicated.record.id);
  await api('records', write, 'POST', { ...body, notes: 'different request' }, 409);
  assert.equal(await count(), 1);
  assert.equal(record.values.find(value => value.code === 'FLAG').value, false);
  assert.equal(record.values.find(value => value.code === 'DEC').abnormal, true);
  assert.equal(record.values.find(value => value.code === 'INT').value, '0');
  assert.equal(record.readings[0].difference, '7');
  assert.equal(record.downtime[0].durationMinutes, '2');
  assert.equal(record.downtime[0].logId, linked.id);
  assert.equal(record.materials[0].quantity, '2.5');

  gate = 'scoped permissions, lifecycle, history and report reconciliation';
  const path = 'records/' + record.record.id;
  await api('records', read, 'POST', body, 403);
  await api(path, tenantB, 'GET', undefined, 404);
  assert.equal((await api(path, read)).record.id, record.record.id);
  await api(path, outsideRead, 'GET', undefined, 404);
  await api(path, outsideRead, 'PATCH', { lockVersion: 0, values: [] }, 403);
  await api(path, header(outsideRead.Authorization.slice(7), branch), 'GET', undefined, 403);
  await api('templates', read, 'GET', undefined, 403);
  await api('reports?kind=summary', read, 'GET', undefined, 403);
  await api('excel/export', read, 'GET', undefined, 403);
  await api(path + '/excel', read, 'GET', undefined, 403);
  await api(path + '/history', read, 'GET', undefined, 403);
  await api(path + '/revisions/1', read, 'GET', undefined, 403);
  await api(path + '/revisions/1', write, 'PATCH', { values: [] }, 404);
  await api(path, branchB, 'GET', undefined, 404);
  await api(path, branchB, 'PATCH', { lockVersion: 0, values: [] }, 404);
  await api('templates/' + version.id, tenantB, 'GET', undefined, 404);
  await api(path + '/print', read, 'GET', undefined, 403);
  await api('records', {}, 'GET', undefined, 401);
  const action = (name, who, lockVersion, reason, status) => api(path + '/' + name, who, 'POST', { lockVersion, reason }, status);
  await action('approve', review, 0, undefined, 409);
  const submittedTogether = await Promise.allSettled([action('submit', write, 0), action('submit', write, 0)]);
  const results = submittedTogether.filter(result => result.status === 'fulfilled');
  assert.equal(results.length, 1);
  assert.ok(submittedTogether.some(result => result.status === 'rejected' && / 409 /.test(result.reason.message)));
  const submitted = results[0].value;
  await action('approve', write, submitted.lockVersion, undefined, 403);
  const returned = await action('return', review, submitted.lockVersion, 'Confirm reading');
  const edited = await api(path, write, 'PATCH', { ...draft, lockVersion: returned.lockVersion });
  const resubmitted = await action('submit', write, edited.lockVersion);
  const reviewed = await action('review', review, resubmitted.lockVersion, 'Observation confirmed');
  const approved = await action('approve', review, reviewed.lockVersion, 'Verified');
  assert.equal((await api(path + '/print', write)).reviewerName, 'Reviewer');
  await action('lock', read, approved.lockVersion, undefined, 403);
  await action('correct', read, approved.lockVersion, 'Restricted', 403);
  const locked = await action('lock', review, approved.lockVersion);
  await api(path, write, 'PATCH', { ...draft, lockVersion: locked.lockVersion }, 409);
  const query = '&from=' + date + '&to=' + date;
  const summary = await api('reports?kind=summary' + query, write);
  assert.equal(summary.data.total, 1);
  assert.deepEqual(summary.data.coverage, { required: 3, present: 3, records: 1 });
  assert.equal((await api('reports?kind=materials' + query, write)).data[0].quantity, '2.5');
  assert.ok((await api(path + '/history', write)).audit.some(row => row.action === 'APPROVE'));
  const correctionAttempts = await Promise.allSettled([
    action('correct', write, locked.lockVersion, 'Correct reading'),
    action('correct', write, locked.lockVersion, 'Concurrent correction'),
  ]);
  const corrections = correctionAttempts.filter(result => result.status === 'fulfilled');
  assert.equal(corrections.length, 1);
  assert.ok(correctionAttempts.some(result => result.status === 'rejected' && / 409 /.test(result.reason.message)));
  const corrected = corrections[0].value;
  assert.equal(corrected.revision, 2);
  assert.equal((await api(path + '/revisions/1', write)).status, 'LOCKED');
  assert.equal(await prisma.operationalCaptureRevision.count({ where: { recordId: record.record.id, isCurrent: true } }), 1);

  gate = 'five starter categories and historical template versions';
  const starters = (await api('templates?limit=100&search=STARTER_', write)).data;
  assert.equal(starters.length, 5);
  // Pick a business date on/after the seeded effective date, outside the overnight shift.
  const captureTime = new Date();
  for (const starter of starters) {
    const active = await api('templates/' + starter.id + '/activate', write, 'POST', { lockVersion: 0 });
    const capture = { categoryId: active.categoryId, shiftId: fullDay.id, observedAt: captureTime.toISOString() };
    const saved = await api('records', write, 'POST', { context: capture, versionId: starter.id, requestId: randomUUID(), values: [
      { code: active.sections[0].fields.find(field => field.kind === 'DECIMAL').code, value: '0' },
    ] });
    assert.equal(saved.values[0].value, '0');
  }
  const next = await api('templates/' + version.id + '/versions', write, 'POST', {
    ...definition, effectiveFrom: new Date().toISOString().slice(0, 10),
    sections: [{ ...names('MEASUREMENTS'), fields: fields.map(field => field.code === 'TEXT_VALUE' ? { ...field, nameEn: 'Updated text' } : field) }],
  });
  await api('templates/' + next.id + '/activate', write, 'POST', { lockVersion: 0, supersedesVersionId: version.id });
  assert.equal((await api(path + '/revisions/1', write)).version.sections[0].fields.find(field => field.code === 'TEXT_VALUE').nameEn, 'Proof TEXT_VALUE');

  gate = 'workbook preview, idempotent confirm and export';
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await api('excel/templates/' + version.id, write));
  const map = { Key: 'SAMPLE-' + suffix, TemplateCode: version.template.code, Version: 1, CategoryCode: packaging.code,
    MachineCode: machine.code, ShiftCode: night.code, ObservedAt: when.toISOString(), F_FLAG: false, F_INT: '0', F_DEC: '1', F_TEXT_VALUE: '=8+8' };
  const worksheet = book.getWorksheet('Records');
  worksheet.addRow(worksheet.getRow(1).values.slice(1).map(code => map[code]));
  const data = await book.xlsx.writeBuffer();
  const multipart = (bytes = data) => {
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'capture.xlsx');
    form.append('versionId', version.id);
    return form;
  };
  await api('excel/preview', read, 'POST', multipart(), 403);
  await api('excel/confirm', read, 'POST', { token: randomUUID() }, 403);
  const copyBody = { context, versionId: version.id, requestId: randomUUID() };
  await api(path + '/copy', write, 'POST', copyBody, 409);
  const copied = await api(path + '/copy', write, 'POST', { ...copyBody, acknowledgeOmissions: true });
  assert.notEqual(copied.record.id, record.record.id);
  assert.equal(copied.status, 'DRAFT');
  assert.equal(copied.readings.length + copied.downtime.length + copied.materials.length, 0);
  const stored = await count();
  const incompleteBook = new ExcelJS.Workbook();
  await incompleteBook.xlsx.load(data);
  const incompleteRows = incompleteBook.getWorksheet('Records');
  const requiredColumn = incompleteRows.getRow(1).values.indexOf('F_DEC');
  incompleteRows.getRow(2).getCell(requiredColumn).value = null;
  const incomplete = await api('excel/preview', write, 'POST', multipart(await incompleteBook.xlsx.writeBuffer()));
  assert.equal(incomplete.token, null);
  assert.ok(incomplete.errors.some(error => error.reason === 'operationalCapture.requiredFields' && error.field.includes('DEC')));
  assert.equal(await count(), stored);
  const preview = await api('excel/preview', write, 'POST', multipart());
  assert.deepEqual(preview.errors, []);
  assert.equal(await count(), stored);
  const confirmed = await api('excel/confirm', write, 'POST', { token: preview.token });
  assert.deepEqual(await api('excel/confirm', write, 'POST', { token: preview.token }), confirmed);
  const repeated = await api('excel/preview', write, 'POST', multipart());
  assert.deepEqual(await api('excel/confirm', write, 'POST', { token: repeated.token }), confirmed);
  assert.equal(await count(), stored + 1);
  const exported = new ExcelJS.Workbook();
  await exported.xlsx.load(await api('excel/export?search=' + confirmed.records[0], write));
  assert.equal(exported.getWorksheet('Records').rowCount, 2);
  assert.ok(exported.getWorksheet('Values').getColumn(5).values.includes('=8+8'));
  assert.equal((await api('records', branchB)).meta.total, 0);
  assert.equal((await api('records', tenantB)).meta.total, 0);
  await prisma.branch.update({ where: { id: sibling.id, companyId: company.id }, data: { deletedAt: new Date() } });
  await api('records', branchB, 'POST', body, 403);
  assert.deepEqual(await effects(), before);
  const [integrity] = await prisma.$queryRaw(Prisma.sql(["SELECT (SELECT COUNT(*) FROM (SELECT recordId FROM dbo.operational_capture_revisions WHERE isCurrent=1 GROUP BY recordId HAVING COUNT(*)>1) duplicates) AS duplicateCurrent, (SELECT COUNT(*) FROM dbo.operational_capture_records r LEFT JOIN dbo.operational_capture_revisions v ON v.recordId=r.id WHERE v.id IS NULL) AS orphanRecords"]));
  assert.equal(integrity.duplicateCurrent, 0);
  assert.equal(integrity.orphanRecords, 0);
  gate = 'existing Performance read-only compatibility';
  const performanceRoutes = ['profiles', 'profile-mappings', 'kpis', 'kpis/coverage', 'kpi-eligibility', 'coverage', 'targets', 'weights', 'scoring-rules', 'configuration-coverage'];
  for (const route of performanceRoutes) {
    await json('performance/' + route, write);
    await json('performance/' + route, read, 'GET', undefined, 403);
  }
  const performancePeriod = { operationalPersonId: supervisor.id, dateFrom: date, dateTo: new Date(+when + 86400000).toISOString().slice(0, 10) };
  const simulated = await json('performance/simulate', write, 'POST', performancePeriod);
  assert.equal(simulated.status, 'CONFIGURATION_MISSING');
  assert.equal(simulated.previewOnly, true);
  assert.equal(simulated.noPersistedEvaluation, true);
  await json('performance/simulate', read, 'POST', performancePeriod, 403);
  const previewBody = { ...performancePeriod, kpiCode: 'PROD_OUTPUT_TOTAL' };
  await json('performance/kpis/preview', write, 'POST', previewBody, 404);
  await json('performance/kpis/preview', read, 'POST', previewBody, 403);
  console.log('PERFORMANCE_SIMULATION_PREVIEW_ONLY=PASS; PERFORMANCE_KPI_PREVIEW_NO_DEFINITION_BOUNDARY=PASS');
  console.log('PERFORMANCE_COMPATIBILITY_READ_ENDPOINTS=' + performanceRoutes.length + '; PERFORMANCE_DENIED_ENDPOINTS=' + performanceRoutes.length + '; ORPHAN_RECORDS=0; DUPLICATE_CURRENT_REVISIONS=0');
  console.log('AUTHENTICATED_SQL_HTTP=PASS; TENANT_BRANCH=PASS; DYNAMIC_TYPES=9; STARTER_CATEGORIES=5; LIFECYCLE=PASS; WORKBOOK=PASS; CANONICAL_SIDE_EFFECTS=0');
  if (process.argv.includes('--benchmark')) {
    gate = 'benchmarks';
    await benchmark({ own, version, record, operator, write, count, date });
  }
  if (process.argv.includes('--browser')) {
    gate = 'browser';
    await require('./operational-capture-browser-proof.cjs')({
      port, repo, output, token: write.Authorization.slice(7), supervisorToken: review.Authorization.slice(7),
      readerToken: read.Authorization.slice(7), recordId: record.record.id, recordNumber: record.record.recordNumber,
      templateCode: version.template.code, draftTemplateCode: overlap.template.code, departmentCode: department.code,
      machineCode: machine.code, shiftCode: fullDay.code, workbook: Buffer.from(data), importedNumber: confirmed.records[0],
      bench: process.argv.includes('--benchmark'),
    });
  }
}
async function benchmark({ own, version, record, operator, write, count, date }) {
  const rows = await prisma.operationalCaptureVersion.findMany({
    where: { template: own, status: { in: ['ACTIVE', 'SUPERSEDED'] } },
    include: { category: { select: { id: true, code: true, name: true } }, fields: { where: { kind: 'DECIMAL' }, take: 1 } },
  });
  assert.ok(rows.length >= 5);
  const by = await count();
  for (const total of [100, 1000]) {
    let current = await count();
    while (current < total) {
      const size = Math.min(25, total - current);
      const headers = Array.from({ length: size }, (_, offset) => {
        const id = randomUUID();
        return { ...own, id, recordNumber: 'BENCH-' + suffix + '-' + (current + offset),
          requestId: id, requestHash: '0'.repeat(64) };
      });
      await prisma.$transaction(async tx => {
        await tx.operationalCaptureRecord.createMany({ data: headers });
        const data = headers.map(({ id: recordId }, offset) => {
          const source = rows[(current + offset) % rows.length];
          return { ...own, id: randomUUID(), recordId, revision: 1, status: 'APPROVED', versionId: source.id, recordedById: operator.id,
            productionDate: new Date(date), observedAt: new Date(record.observedAt),
            contextSnapshot: JSON.stringify({ ...record.context, category: source.category }), source };
        });
        await tx.operationalCaptureRevision.createMany({ data: data.map(({ source, ...line }) => line) });
        await tx.operationalCaptureValue.createMany({ data: data.filter(item => item.source.fields.length).map(item => ({
          revisionId: item.id, fieldId: item.source.fields[0].id, numberValue: '1.25',
        })) });
        if (current === by && record.materials.length) {
          const material = record.materials[0];
          await tx.operationalCaptureMaterial.createMany({ data: data.map(item => ({
            revisionId: item.id, productId: material.productId, unitId: material.unitId, itemCode: material.itemCode,
            itemName: material.itemName, unitCode: material.unitCode, quantity: material.quantity,
          })) });
        }
      });
      current += size;
    }
    assert.equal(await count(), total);
    for (const [name, path] of [
      ['list', 'records?limit=25'], ['coverage', 'reports?kind=summary&from=' + date + '&to=' + date],
      ['trends', 'reports?kind=trends&from=' + date + '&to=' + date], ['export', 'excel/export'],
    ]) {
      const start = performance.now();
      const result = await api(path, write);
      if (name === 'list') assert.equal(result.meta.total, total);
      if (name === 'export') assert.ok(Buffer.isBuffer(result));
      console.log('BENCHMARK records=' + total + ' operation=' + name + ' ms=' + Math.round(performance.now() - start));
    }
  }
}

main().catch(error => {
  const reason = error.code && error.code !== 'MODULE_NOT_FOUND' && error.name !== 'AssertionError' ? 'See isolated runtime log.' : error.message;
  console.error('PROOF_FAILURE gate=' + gate + ' ' + error.name + ' ' + (error.code ?? '') + ' ' + reason);
  process.exitCode = 1;
}).finally(async () => {
  if (child && child.exitCode === null) child.kill();
  await prisma.$disconnect();
});
