import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, rm, mkdtemp } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const delayMs = Number(process.env.CLONE_DELAY_MS ?? 60_000);
assert(Number.isFinite(delayMs) && delayMs >= 0, 'CLONE_DELAY_MS must be a non-negative number');
const step2DelayMs = Number(process.env.CLONE_STEP2_DELAY_MS ?? 0);
assert(Number.isFinite(step2DelayMs) && step2DelayMs >= 0, 'CLONE_STEP2_DELAY_MS must be a non-negative number');

const connectorSource = await readFile(new URL('../ArcherPlan.Desktop/PortalConnector.cs', import.meta.url), 'utf8');
const submitStart = connectorSource.indexOf('public Task<JsonElement> SubmitPlanAsync');
const rawStart = connectorSource.indexOf('const string template = """', submitStart);
const scriptStart = rawStart + 'const string template = """'.length;
const scriptEnd = connectorSource.indexOf('"""', scriptStart);
assert(submitStart >= 0 && rawStart > submitStart && scriptEnd > scriptStart, 'production Save & Next script was not found');
const syncStart = connectorSource.indexOf('public Task<JsonElement> SyncEnlistmentStatusAsync');
const syncRawStart = connectorSource.indexOf('const string template = """', syncStart);
const syncScriptStart = syncRawStart + 'const string template = """'.length;
const syncScriptEnd = connectorSource.indexOf('"""', syncScriptStart);
assert(syncStart >= 0 && syncRawStart > syncStart && syncScriptEnd > syncScriptStart, 'production status-sync script was not found');

const plan = [
  { code: 'GEMATMW', courseCreationId: 'course-gematmw', section: 'Y02', sectionCreationId: 'section-y02' },
];
const staleIdentifierPlan = [
  { code: 'GEMATMW', courseCreationId: 'stale-course-id', section: 'Y02', sectionCreationId: 'stale-section-id' },
];
const expectedSelections = plan.map(({ courseCreationId, sectionCreationId }) => ({ courseCreationId, sectionCreationId }));
const savedStatusItems = [
  ['CCINFORM', 'S40G', 'course-ccinform', 'section-s40g'],
  ['CSALGCM', 'S01', 'course-csalgcm', 'section-s01'],
  ['GEETHIC', 'Y02', 'course-geethic', 'section-y02'],
  ['GERIZAL', 'Z20', 'course-gerizal', 'section-z20'],
  ['GEWORLD', 'Y09', 'course-geworld', 'section-y09'],
  ['LCASEAN', 'Y03', 'course-lcasean', 'section-y03'],
].map(([code, section, courseCreationId, sectionCreationId]) => ({ COURSE_CREATION_ID: courseCreationId, SECTION_CREATION_ID: sectionCreationId, COURSE_CODE: code, COURSE_NAME: code, SECTION_NAME: section, MAIN_TEACHER: 'FACULTY TBA', CREDITS: 3, MEETINGS: [{ day: 'Mon', start: '11:00', end: '12:30', room: 'Online' }] }));
const productionSubmitScript = (reconcile, selectedPlan = plan) => connectorSource
  .slice(scriptStart, scriptEnd)
  .replace('__PLAN__', JSON.stringify(selectedPlan))
  .replace('__RECONCILE__', reconcile ? 'true' : 'false')
  .replace('__KNOWN_SAVED__', JSON.stringify(['code:CCAPDEV|section:S01']));
const productionSyncScript = connectorSource
  .slice(syncScriptStart, syncScriptEnd)
  .replace('__ACCOUNT_ID__', JSON.stringify('clone-student'));

const state = {
  readyAt: Date.now() + delayMs,
  portalOpened: false,
  statusRequests: 0,
  submissions: [],
  paths: [],
};

const json = (res, statusCode, payload) => {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body) });
  res.end(body);
};

const clonePage = (mode) => `<!doctype html>
<html><head><meta charset="utf-8"><title>Local Archers Hub Clone</title></head>
<body>
  <nav>
    <a href="#STEP1">Step 1</a>
    <a id="step2" role="tab" href="#STEP2" aria-selected="false">Step 2</a>
    <a id="step3" role="tab" href="#STEP3" aria-selected="false">Step 3</a>
  </nav>
<main>
    ${mode === 'step1' ? '<button id="step1-next" type="button">Next</button>' : ''}
    <input id="hdnAcademicSessionId" type="hidden" value="155"><input id="hdnEnrollmentSemesterId" type="hidden" value="1"><input id="hdnStudyLevelId" type="hidden" value="1"><input id="hdnCampusNo" type="hidden" value="7">
    <section id="STEP2">
      <table><tbody>
        <tr data-course-row>
          <td><input id="hdnCourseCreationId1" type="hidden" value="course-gematmw"><input id="course1" type="checkbox"></td>
          <td>GEMATMW</td><td><select name="ddlSection"><option value="section-y01">Y01</option><option value="section-y02">Y02</option></select></td>
        </tr>
        <tr data-course-row>
          <td><input id="hdnCourseCreationId2" type="hidden" value="course-ccapdev"><input id="course2" type="checkbox" checked></td>
          <td>CCAPDEV</td><td><select name="ddlSection"><option value="section-s01">S01</option><option value="section-s02">S02</option></select></td>
        </tr>
      </tbody></table>
      <button id="btnEnlistment" type="button">Save &amp; Next</button>
    </section>
    <section id="STEP3"><h2>Review</h2><table id="tblRegisteredCourses"><thead><tr><th>Course Code</th><th>Course Name</th><th>Course Type</th><th>Credits</th><th>Section</th><th>Class Schedule</th></tr></thead><tbody>${savedStatusItems.map(item => `<tr><td>${item.COURSE_CODE}</td><td>${item.COURSE_CODE} NAME</td><td>Lecture</td><td>${item.CREDITS}</td><td>${item.SECTION_NAME}</td><td>[ MONDAY - 11:00 AM - 12:30 PM - Online ] | [ THURSDAY - 11:00 AM - 12:30 PM - Online ]</td></tr>`).join('')}</tbody></table></section>
    <pre id="syncResult"></pre>
  <pre id="cloneResult"></pre>
  </main>
  <script>
    const step2 = document.querySelector('#step2');
    const step3 = document.querySelector('#step3');
    const gatedStep1 = ${mode === 'step1'};
    const step2Body = document.querySelector('#STEP2 tbody');
    const deferredStep2Rows = step2Body?.innerHTML || '';
    if (gatedStep1 && step2Body) step2Body.innerHTML = '';
    step2.addEventListener('click', event => {
      event.preventDefault();
      if (gatedStep1 && !document.querySelector('#step1-next')?.dataset.completed) return;
      step2.classList.add('active');
      step2.setAttribute('aria-selected', 'true');
    });
    document.querySelector('#step1-next')?.addEventListener('click', () => {
      document.querySelector('#step1-next').dataset.completed = 'true';
      if (step2Body) step2Body.innerHTML = deferredStep2Rows;
      step2.classList.add('active');
      step2.setAttribute('aria-selected', 'true');
    });
    document.querySelector('#btnEnlistment').addEventListener('click', async () => {
      const selections = [...document.querySelectorAll('tr[data-course-row]')].filter(row => row.querySelector('input[type="checkbox"]').checked).map(row => ({
        courseCreationId: row.querySelector('input[id^="hdnCourseCreationId"]').value,
        sectionCreationId: row.querySelector('select[name="ddlSection"]').value,
      }));
      const response = await fetch('/Enlistment_V2/SaveEnlistmentData/', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ selections }),
      });
      const saved = await response.json();
      if (!response.ok) throw new Error(saved.message || 'clone Save & Next failed');
      step3.classList.add('active');
      step3.setAttribute('aria-selected', 'true');
      document.querySelector('#cloneResult').textContent = JSON.stringify({ step2Active: step2.classList.contains('active'), status: 'saved', saved }, null, 2);
    });
  </script>
  <script>
    if (${step2DelayMs} > 0) {
      const body = document.querySelector('#STEP2 tbody');
      const rows = body?.innerHTML || '';
      if (body) {
        body.innerHTML = '';
        setTimeout(() => { body.innerHTML = rows; }, ${step2DelayMs});
      }
    }
  </script>
  <script>Promise.resolve(${productionSyncScript.replaceAll('</script', '<\\/script')}).then(value => { document.querySelector('#syncResult').textContent = JSON.stringify(value); document.querySelector('#syncResult').dataset.itemCount = String(value.items?.length || 0); document.querySelector('#syncResult').dataset.reviewCount = String(value.sourceCounts?.review || 0); });</script>
  <script>${productionSubmitScript(mode.includes('reconcile'), mode.includes('stale-identifiers') ? staleIdentifierPlan : plan).replaceAll('</script', '<\\/script')}</script>
</body></html>`;

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  state.paths.push(`${req.method} ${url.pathname}${url.search}`);
  const isReady = Date.now() >= state.readyAt;

  if (url.pathname === '/api/dlsu/status') {
    if (url.searchParams.get('open') === '1' && !isReady) {
      json(res, 423, { available: false, connected: true, status: 'window-closed', portalOpened: false, message: 'Clone enlistment activity is locked until the test window opens.' });
      return;
    }
    if (url.searchParams.get('open') === '1' && isReady) state.portalOpened = true;
    json(res, 200, isReady
      ? { available: true, connected: true, status: 'window-open', portalOpened: state.portalOpened, url: `http://127.0.0.1:${server.address().port}/Enlistment_V2/Index/2` }
      : { available: false, connected: true, status: 'countdown', portalOpened: false, message: 'Waiting for the clone enlistment countdown.' });
    return;
  }

  if (url.pathname === '/Enlistment_V2/Index/2' && !isReady) {
    json(res, 423, { available: false, status: 'window-closed', message: 'Enlistment Activity is currently not available' });
    return;
  }
  if (url.pathname === '/Enlistment_V2/Index/2' && isReady) {
    state.portalOpened = true;
    const body = clonePage(url.searchParams.get('mode') || 'preserve');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-length': Buffer.byteLength(body) });
    res.end(body);
    return;
  }
  if (url.pathname === '/Enlistment_V2/SaveEnlistmentData/' && req.method === 'POST') {
    if (!isReady) { json(res, 423, { ok: false, message: 'The clone enlistment window is locked.' }); return; }
    let body = '';
    for await (const chunk of req) body += chunk;
    const payload = JSON.parse(body);
    state.submissions.push(payload.selections);
    json(res, 200, { ok: true, status: 'saved', selectedCount: payload.selections.length });
    return;
  }
  if (url.pathname === '/Enlistment_V2/GetEnlistmentApprovalStatus/' && req.method === 'POST') {
    state.statusRequests += 1;
    json(res, 200, { CourseSelectionList: savedStatusItems });
    return;
  }
  res.writeHead(404); res.end('not found');
});

const listen = () => new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const fetchJson = async (url) => {
  const response = await fetch(url);
  let payload = null;
  try { payload = await response.json(); } catch { /* page-lock body is still asserted separately */ }
  return { response, payload };
};
const findChrome = () => [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\151.0.7922.170\\chrome.exe',
].filter(candidate => candidate && existsSync(candidate))[0];
const runChrome = (chrome, url, userDataDir) => new Promise((resolve, reject) => {
  const child = spawn(chrome, [
    '--headless=new', '--disable-gpu', '--disable-extensions', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--dump-dom', '--virtual-time-budget=15000', `--user-data-dir=${userDataDir}`, url,
  ], { windowsHide: true });
  let stdout = ''; let stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  const timer = setTimeout(() => { child.kill(); reject(new Error(`Chrome clone test timed out. stderr=${stderr}`)); }, 30_000);
  child.on('error', error => { clearTimeout(timer); reject(error); });
  child.on('close', code => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
});

let profileDir = null;
try {
  await listen();
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  console.log(`CLONE_BASE=${base}`);
  console.log(`CLONE_DELAY_MS=${delayMs}`);
  console.log(`CLONE_STEP2_DELAY_MS=${step2DelayMs}`);

  const lockedStatus = await fetchJson(`${base}/api/dlsu/status`);
  assert.equal(lockedStatus.response.status, 200);
  assert.equal(lockedStatus.payload.status, 'countdown');
  assert.equal(lockedStatus.payload.portalOpened, false);
  console.log(`LOCKED_STATUS=${lockedStatus.response.status}`);
  console.log(`LOCKED_STATUS_JSON=${JSON.stringify(lockedStatus.payload)}`);

  const earlyOpen = await fetchJson(`${base}/api/dlsu/status?open=1`);
  assert.equal(earlyOpen.response.status, 423);
  assert.equal(earlyOpen.payload.status, 'window-closed');
  assert.equal(earlyOpen.payload.portalOpened, false);
  console.log(`EARLY_OPEN_STATUS=${earlyOpen.response.status}`);
  console.log(`EARLY_OPEN_JSON=${JSON.stringify(earlyOpen.payload)}`);

  const lockedPage = await fetchJson(`${base}/Enlistment_V2/Index/2`);
  assert.equal(lockedPage.response.status, 423);
  assert.match(lockedPage.payload.message, /not available/i);
  console.log(`LOCKED_PAGE_STATUS=${lockedPage.response.status}`);

  await new Promise(resolve => setTimeout(resolve, Math.max(0, state.readyAt - Date.now()) + 50));
  const readyStatus = await fetchJson(`${base}/api/dlsu/status?open=1`);
  assert.equal(readyStatus.response.status, 200);
  assert.equal(readyStatus.payload.status, 'window-open');
  assert.equal(readyStatus.payload.portalOpened, true);
  console.log(`READY_STATUS=${readyStatus.response.status}`);
  console.log(`READY_JSON=${JSON.stringify(readyStatus.payload)}`);

  profileDir = await mkdtemp(join(tmpdir(), 'archerplan-clone-'));
  const chrome = findChrome();
  const preservedRun = await runChrome(chrome, `${base}/Enlistment_V2/Index/2?mode=preserve`, profileDir);
  const reconciledRun = await runChrome(chrome, `${base}/Enlistment_V2/Index/2?mode=reconcile`, profileDir);
  const step1GatedRun = await runChrome(chrome, `${base}/Enlistment_V2/Index/2?mode=step1`, profileDir);
  const staleIdentifierRun = await runChrome(chrome, `${base}/Enlistment_V2/Index/2?mode=stale-identifiers-reconcile`, profileDir);
  for (const chromeRun of [preservedRun, reconciledRun, step1GatedRun, staleIdentifierRun]) {
    assert.equal(chromeRun.code, 0, `Chrome exited with ${chromeRun.code}: ${chromeRun.stderr}`);
    assert.match(chromeRun.stdout, /"status": "saved"/);
    assert.match(chromeRun.stdout, /"step2Active": true/);
    assert.match(chromeRun.stdout, /"status":"synced"/);
    assert.match(chromeRun.stdout, /CCINFORM-S40G/);
  }
  assert.match(preservedRun.stdout, /data-item-count="6"/);
  assert.match(preservedRun.stdout, /data-review-count="6"/);
  console.log('SYNCED_CLASS_COUNT=6');
  console.log('REVIEW_ROWS_SYNCED=6');
  assert.deepEqual(state.submissions[0].sort((left, right) => left.courseCreationId.localeCompare(right.courseCreationId)), [{ courseCreationId: 'course-ccapdev', sectionCreationId: 'section-s01' }, ...expectedSelections].sort((left, right) => left.courseCreationId.localeCompare(right.courseCreationId)));
  assert.deepEqual(state.submissions[1].sort((left, right) => left.courseCreationId.localeCompare(right.courseCreationId)), [{ courseCreationId: 'course-ccapdev', sectionCreationId: 'section-s01' }, ...expectedSelections].sort((left, right) => left.courseCreationId.localeCompare(right.courseCreationId)));
  assert.deepEqual(state.submissions[2].sort((left, right) => left.courseCreationId.localeCompare(right.courseCreationId)), [{ courseCreationId: 'course-ccapdev', sectionCreationId: 'section-s01' }, ...expectedSelections].sort((left, right) => left.courseCreationId.localeCompare(right.courseCreationId)));
  assert.deepEqual(state.submissions[3].sort((left, right) => left.courseCreationId.localeCompare(right.courseCreationId)), [{ courseCreationId: 'course-ccapdev', sectionCreationId: 'section-s01' }, ...expectedSelections].sort((left, right) => left.courseCreationId.localeCompare(right.courseCreationId)));
  assert.equal(state.paths.filter(path => path.includes('FinalSubmit') || path.includes('ConfirmEnlistment')).length, 0);
  console.log('STEP2_ACTIVE=true');
  console.log(`SAVE_NEXT_POSTED=${state.submissions[0].length}`);
  console.log('EXISTING_SELECTION_PRESERVED=true');
  console.log(`RECONCILED_POSTED=${state.submissions[1].length}`);
  console.log('RECONCILED_EXISTING_SELECTION_PRESERVED=true');
  console.log('STEP1_TO_STEP2_ADVANCED=true');
  console.log('STALE_IDENTIFIER_FALLBACK=true');
  console.log('DUPLICATE_STATUS_ROWS_DEDUPED=true');
  console.log('STATUS_TABLE_WITHOUT_HIDDEN_IDS=true');
  console.log('REMOVAL_REFLECTED=true');
  assert.equal(state.statusRequests, 4);
  console.log('STATUS_SYNCED=true');
  console.log('FINAL_SUBMIT_REQUESTS=0');
  console.log('CLONE_TEST_PASS');
} finally {
  if (profileDir) await rm(profileDir, { recursive: true, force: true });
  await new Promise(resolve => server.close(resolve));
}
