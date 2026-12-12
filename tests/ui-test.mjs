// Drives the admin People and Courses pages in a simulated browser against a local copy of EduFlex.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { JSDOM, VirtualConsole } from 'jsdom';
import crypto from 'node:crypto';
import fs from 'node:fs';

const db = await PGlite.create({ extensions: { pgcrypto } });
const sock = new PGLiteSocketServer({ db, port: 55433, host: '127.0.0.1' }); await sock.start();
process.env.DATABASE_URL = 'postgres://postgres@127.0.0.1:55433/postgres';
process.env.APP_SECRET = crypto.randomBytes(32).toString('hex'); process.env.COOKIE_SECURE = 'false';
await db.exec('create schema if not exists private; create table if not exists private.schema_migrations (name text primary key)');
for (const f of fs.readdirSync('./app/db/migrations').sort()) await db.exec(fs.readFileSync('./app/db/migrations/' + f, 'utf8'));
const { setPool } = await import('./app/lib/db.js'); const pg = (await import('pg')).default;
setPool(new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 }));
const fakeFiles = new Map();
const { setStorage } = await import('./app/lib/storage.js');
setStorage({
  ready: () => true,
  async handleUpload(body, req, allow) {
    if (body?.type !== 'blob.generate-presigned-url') throw new Error('Not allowed');
    await allow(body.payload.pathname, body.payload.clientPayload);
    return { type: body.type, presignedUrlPayload: { fake: true } };
  },
  info: async p => fakeFiles.get(p) || null,
  openUrl: async p => 'https://files.example/' + p,
  remove: async p => { fakeFiles.delete(p); },
});
const { server } = await import('./app/server.js'); await new Promise(r => server.listen(3998, r));
const base = 'http://127.0.0.1:3998';
let pass = 0, fail = 0; const check = (n, c) => { c ? pass++ : fail++; console.log(c ? 'PASS' : 'FAIL', n); };
const adminPw = 'LocalAdmin' + '0001';
await db.query('select private.set_password($1,$2)', ['admin@eduflex.test', adminPw]);
let cookie = '';
async function call(method, path, body) {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'); if (kv.split('=')[1]) cookie = kv; }
  return r.json();
}
await call('POST', '/api/auth/sign-in', { email: 'admin@eduflex.test', password: adminPw, panel: 'admin' });
const setup = await call('POST', '/api/auth/code-setup', {});
const { totpAt } = await import('./app/lib/security.js');
await call('POST', '/api/auth/code-verify', { code: totpAt(setup.key.replace(/\s/g, ''), Math.floor(Date.now() / 30000)) });

const sleep = ms => new Promise(r => setTimeout(r, ms));
// Stands in for the real upload to file storage: asks our server for a permit, then "stores" the file.
const uploadStub = `<script>window.EduFlexUpload = { async uploadPresigned(pathname, file, o) {
  const r = await fetch(o.handleUploadUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'blob.generate-presigned-url', payload: { pathname, clientPayload: o.clientPayload, multipart: false } }) });
  if (!r.ok) throw new Error((await r.json()).error);
  window.__stored(pathname, file.size, o.contentType); o.onUploadProgress?.({ percentage: 100 });
  return { pathname };
} };</script>`;
async function open(page, query = '') {
  let html = fs.readFileSync('./app/public/admin/' + page, 'utf8').replace(/<link[^>]*>/g, '');
  html = html.replace('<script src="/assets/blob-upload.js" defer></script>', uploadStub);
  for (const js of ['app.js', 'admin.js', 'admin-course.js', 'tutorials.js', 'assignments.js', 'quizzes.js']) html = html.replace(`<script src="/assets/${js}" defer></script>`, `<script>${fs.readFileSync('./app/public/assets/' + js, 'utf8')}</script>`);
  const errors = []; const vc = new VirtualConsole(); vc.on('jsdomError', e => { if (!/navigation/i.test(e.message)) errors.push(e.message); });
  const dom = new JSDOM(html, { url: base + '/admin/' + page + query, runScripts: 'dangerously', virtualConsole: vc, beforeParse(w) {
    w.fetch = (p, o = {}) => fetch(new URL(p, base), { ...o, headers: { ...(o.headers || {}), cookie } });
    w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    w.HTMLDialogElement.prototype.close = function () { this.open = false; };
    w.confirm = () => true; w.URL.createObjectURL = () => 'blob:x'; w.URL.revokeObjectURL = () => {};
    w.HTMLElement.prototype.scrollIntoView = () => {};
    Object.defineProperty(w, 'crypto', { value: globalThis.crypto });
    w.__stored = (p, size, type) => fakeFiles.set(p, { size, contentType: type, url: 'https://store.example/' + p });
  } });
  await sleep(600);
  return { w: dom.window, d: dom.window.document, errors };
}
const submit = (d, sel) => d.querySelector(sel).dispatchEvent(new d.defaultView.Event('submit', { cancelable: true, bubbles: true }));

// People page
let { w, d, errors } = await open('people.html');
check('people page lists 3 people', d.querySelectorAll('#list tr').length === 3 && d.querySelector('#nStudents').textContent === '1');
d.querySelector('#openAdd').click();
check('add dialog opens', d.querySelector('#addDlg').open);
const f = d.querySelector('#addForm');
f.elements.role.value = 'tutor'; f.elements.role.dispatchEvent(new w.Event('change'));
check('student number hidden for a tutor', d.querySelector('#addForm .forStudent').hidden);
f.elements.full_name.value = 'Priya Nair'; f.elements.email.value = 'priya@example.com';
d.querySelector('#addForm .makePw').click();
check('Make one for me fills a strong password', /^[A-Z][a-z]{3}-[A-Z][a-z]{3}-[A-Z][a-z]{3}-\d\d$/.test(f.elements.password.value));
submit(d, '#addForm'); await sleep(800);
check('tutor added and shown', !d.querySelector('#addDlg').open && /Priya Nair can now sign in/.test(d.querySelector('#msg').textContent) && d.body.innerHTML.includes('priya@example.com'));
// CSV preview and import
const csv = 'full_name,email,role,student_number,password\r\n"Ali, Omar",omar@example.com,student,20050001,\r\nJo Park,jo@example.com,tutor,,Tutorpass1234\r\nBad Row,not-an-email,student,,\r\nJo Again,jo@example.com,student,,\r\n';
w.previewCsv('class.csv', csv);
check('CSV preview: 2 ready, 2 problems', /2 ready to add/.test(d.querySelector('#csvPreview').textContent) && /2 with a problem/.test(d.querySelector('#csvPreview').textContent));
d.querySelector('#runImport').click(); await sleep(1500);
check('CSV import adds 2 and offers the password list', /2 people were added/.test(d.querySelector('#importDone').textContent) && d.querySelector('#getList'));
const omar = (await db.query("select full_name, student_number from profiles where email='omar@example.com'")).rows[0];
check('quoted name with a comma kept whole', omar?.full_name === 'Ali, Omar' && omar.student_number === '20050001');
// Edit and switch off
await sleep(300);
const editBtn = [...d.querySelectorAll('#list button[data-act=edit]')].find(b => b.closest('tr').textContent.includes('jo@example.com'));
editBtn.click();
const ef = d.querySelector('#editForm');
check('edit dialog filled in', ef.elements.full_name.value === 'Jo Park' && ef.elements.role.value === 'tutor' && ef.elements.is_active.checked);
ef.elements.full_name.value = 'Jo Park-Lee'; ef.elements.is_active.checked = false; submit(d, '#editForm'); await sleep(800);
check('edit saved and shows switched off', /Saved changes/.test(d.querySelector('#msg').textContent) && [...d.querySelectorAll('#list tr')].find(r => r.textContent.includes('Jo Park-Lee'))?.textContent.includes('Switched off'));
d.querySelector('#filters').elements.q.value = 'omar'; d.querySelector('#filters').dispatchEvent(new w.Event('input', { bubbles: true })); await sleep(900);
check('search box filters the list', d.querySelectorAll('#list tr').length === 1);
check('no script errors on people page', errors.length === 0 || (console.log(errors), false));

// Courses page
({ w, d, errors } = await open('courses.html'));
check('courses page shows EDU101', d.querySelector('#courseList').textContent.includes('EDU101'));
d.querySelector('#openCourse').click();
const cf = d.querySelector('#courseForm'); cf.elements.code.value = 'ict301'; cf.elements.name.value = 'IT Project 1'; cf.elements.trimester.value = 'T1 2027';
submit(d, '#courseForm'); await sleep(800);
check('course added', d.querySelector('#courseList').textContent.includes('ICT301 – IT Project 1'));
const li = [...d.querySelectorAll('#courseList > li')].find(l => l.textContent.includes('ICT301'));
const sel = li.querySelector('select'); sel.value = [...sel.options].find(o => o.textContent === 'Priya Nair').value;
li.querySelector('button[data-act=tutor]').click(); await sleep(800);
const li2 = [...d.querySelectorAll('#courseList > li')].find(l => l.textContent.includes('ICT301'));
check('tutor chip appears', li2.querySelector('.chip')?.textContent.includes('Priya Nair'));
li2.querySelector('button[data-act=archive]').click(); await sleep(800);
check('archived course moves to the archived list', !d.querySelector('#archivedBox').hidden && d.querySelector('#archivedList').textContent.includes('ICT301'));
check('no script errors on courses page', errors.length === 0 || (console.log(errors), false));

// Course page: class list and files (step 4)
const edu = (await db.query("select id from courses where code='EDU101'")).rows[0].id;
await call('POST', '/api/admin/people', { full_name: 'Lee Wong', email: 'lee@example.com', role: 'student', student_number: '20050002', password: 'Studentpass12' });
({ w, d, errors } = await open('course.html', `?id=${edu}#students`));
check('course page shows EDU101 and its 1 student', d.querySelector('#t').textContent.startsWith('EDU101') && d.querySelectorAll('#classList tr').length === 1 && d.querySelector('#nStudents').textContent === '1');
d.querySelector('#openAddOne').click();
d.querySelector('#findBox').value = 'omar'; d.querySelector('#findBox').dispatchEvent(new w.Event('input')); await sleep(900);
check('search finds Omar', d.querySelector('#found').textContent.includes('Ali, Omar'));
d.querySelector('#found button[data-enrol]').click(); await sleep(900);
check('Omar added to the class', d.querySelectorAll('#classList tr').length === 2 && /Ali, Omar is now in EDU101/.test(d.querySelector('#msg').textContent));
const csvFile = { name: 'edu101.csv', size: 80, text: async () => 'Email,Student Number\r\nomar@example.com,\r\n,20050002\r\nghost@example.com,\r\n' };
await w.checkCsv(csvFile); await sleep(300);
check('CSV check: 1 to add, 1 already, 1 skipped', /1 student will be added/.test(d.querySelector('#csvSummary').textContent) && /1 already/.test(d.querySelector('#csvSummary').textContent) && d.querySelector('#csvRows').textContent.includes('No account found'));
d.querySelector('#csvSave').click(); await sleep(1200);
check('CSV adds Lee', /Done/.test(d.querySelector('#csvSummary').textContent) && d.querySelectorAll('#classList tr').length === 3 && d.querySelector('#imports').textContent.includes('edu101.csv'));
const leeBox = [...d.querySelectorAll('.pickOne')].find(c => c.closest('tr').textContent.includes('Lee Wong'));
leeBox.checked = true; leeBox.dispatchEvent(new w.Event('change', { bubbles: true }));
check('remove button counts the selection', d.querySelector('#removeSel').textContent === 'Remove 1 student' && !d.querySelector('#removeSel').disabled);
d.querySelector('#removeSel').click(); await sleep(900);
check('Lee removed', d.querySelectorAll('#classList tr').length === 2 && !d.querySelector('#classList').textContent.includes('Lee Wong'));
d.querySelector('#tab-files').click();
check('files tab opens', !d.querySelector('#files').hidden && d.querySelector('#students').hidden);
const af = d.querySelector('#addFile');
af.elements.kind.value = 'link'; af.querySelector('input[value=link]').dispatchEvent(new w.Event('change'));
check('link box shows for a link', !af.querySelector('.forLink').hidden && af.querySelector('.forFile').hidden);
af.elements.link_url.value = 'https://www.youtube.com/watch?v=abc'; af.elements.title.value = 'Welcome video';
submit(d, '#addFile'); await sleep(900);
check('link added', d.querySelectorAll('#fileList > li').length === 1 && d.querySelector('#fileList').textContent.includes('Welcome video'));
af.elements.kind.value = 'file'; af.querySelector('input[value=file]').dispatchEvent(new w.Event('change'));
const pdf = new w.File(['%PDF-1.4 test'], 'Week 1 slides.pdf', { type: 'application/pdf' });
Object.defineProperty(af.elements.file, 'files', { value: [pdf], configurable: true });
af.elements.is_published.checked = false;
submit(d, '#addFile'); await sleep(1200);
const fileLi = [...d.querySelectorAll('#fileList > li')].find(l => l.textContent.includes('Week 1 slides'));
check('file uploaded, titled from its name, hidden', fileLi && fileLi.textContent.includes('Hidden from students') && fileLi.querySelector('a').href.includes('/api/files/open?panel=admin'));
check('file stored under the course folder', [...fakeFiles.keys()].some(k => k.startsWith(`courses/${edu}/`) && k.endsWith('/Week-1-slides.pdf')));
fileLi.querySelector('button[data-file=toggle]').click(); await sleep(900);
check('Show makes it visible to students', [...d.querySelectorAll('#fileList > li')].find(l => l.textContent.includes('Week 1 slides')).textContent.includes('Students can see it'));
[...d.querySelectorAll('#fileList > li')].find(l => l.textContent.includes('Welcome video')).querySelector('button[data-file=remove]').click(); await sleep(900);
check('link removed', d.querySelectorAll('#fileList > li').length === 1 && d.querySelector('#nFiles').textContent === '1');
check('no script errors on course page', errors.length === 0 || (console.log(errors), false));

// Student's course page (site)
{
  const stuPw = 'LocalStud' + '00003';
  await db.query('select private.set_password($1,$2)', ['student@eduflex.test', stuPw]);
  const r0 = await fetch(base + '/api/auth/sign-in', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'student@eduflex.test', password: stuPw, panel: 'site' }) });
  const sc = r0.headers.getSetCookie()[0].split(';')[0];
  let html = fs.readFileSync('./app/public/course.html', 'utf8').replace(/<link[^>]*>/g, '')
    .replace('<script src="/assets/app.js" defer></script>', `<script>${fs.readFileSync('./app/public/assets/app.js', 'utf8')}</script>`);
  const errs = []; const vc = new VirtualConsole(); vc.on('jsdomError', e => errs.push(e.message));
  const dom = new JSDOM(html, { url: `${base}/course.html?id=${edu}`, runScripts: 'dangerously', virtualConsole: vc, beforeParse(w2) {
    w2.fetch = (p, o = {}) => fetch(new URL(p, base), { ...o, headers: { ...(o.headers || {}), cookie: sc } });
  } });
  await sleep(900);
  const d2 = dom.window.document;
  check('student course page shows the course and the visible file', d2.querySelector('#t').textContent.startsWith('EDU101') && d2.querySelectorAll('#materials > li').length === 1
    && d2.querySelector('#materials a').href.includes('/api/files/open?panel=site') && d2.querySelector('#classBox').hidden);
  check('no script errors on student course page', errs.length === 0 || (console.log(errs), false));
}
// Step 5: home dashboards for a student and a tutor
{
  async function siteLogin(email, pw) {
    await db.query('select private.set_password($1,$2)', [email, pw]);
    const r0 = await fetch(base + '/api/auth/sign-in', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: pw, panel: 'site' }) });
    return r0.headers.getSetCookie()[0].split(';')[0];
  }
  async function openHome(sc) {
    const html = fs.readFileSync('./app/public/home.html', 'utf8').replace(/<link[^>]*>/g, '')
      .replace('<script src="/assets/app.js" defer></script>', `<script>${fs.readFileSync('./app/public/assets/app.js', 'utf8')}</script>`);
    const errs = []; const vc = new VirtualConsole(); vc.on('jsdomError', e => errs.push(e.message));
    const dom = new JSDOM(html, { url: `${base}/home.html`, runScripts: 'dangerously', virtualConsole: vc, beforeParse(w2) {
      w2.fetch = (p, o = {}) => fetch(new URL(p, base), { ...o, headers: { ...(o.headers || {}), cookie: sc } });
    } });
    await sleep(900);
    return { d3: dom.window.document, errs };
  }
  await db.query(`insert into assignments (course_id, title, total_points, due_at, status) values ($1, 'Reflection <b>1</b>', 20, now() + interval '26 hours', 'published'),
    ($1, 'Unseen draft', 20, now() + interval '2 days', 'draft')`, [edu]);
  await db.query(`insert into tutorials (course_id, title, status) values ($1, 'Getting started', 'published')`, [edu]);
  let { d3, errs } = await openHome(await siteLogin('student@eduflex.test', 'LocalStud' + '00003'));
  const up = [...d3.querySelectorAll('#upcoming > li')].map(l => l.textContent);
  check('student home lists the assignment due soon', up.length === 1 && up[0].includes('Reflection <b>1</b>') && /Due (tomorrow|today|in 2 days)/.test(up[0]));
  check('student home hides drafts', !d3.body.textContent.includes('Unseen draft'));
  check('student home shows summary and tutorial meter', d3.querySelectorAll('#summary .stat').length === 3 && d3.querySelector('.meter')?.textContent.includes('0 of 1 tutorials done'));
  check('student home shows files and marks boxes, not tutor box', !d3.querySelector('#filesBox').hidden && !d3.querySelector('#marksBox').hidden && d3.querySelector('#attentionBox').hidden);
  check('student course card links to the course', d3.querySelector('#courses a.cardlink').getAttribute('href') === `/course.html?id=${edu}`);
  check('no script errors on student home', errs.length === 0 || (console.log(errs), false));
  ({ d3, errs } = await openHome(await siteLogin('tutor@eduflex.test', 'LocalTutor' + '0002')));
  check('tutor home shows 4 summary numbers and needs-attention box', d3.querySelectorAll('#summary .stat').length === 4 && !d3.querySelector('#attentionBox').hidden);
  check('tutor sees the draft waiting', d3.querySelector('#attention').textContent.includes('Unseen draft') && d3.querySelector('#attention').textContent.includes('Draft'));
  check('tutor sees hand-in count', d3.querySelector('#upcoming').textContent.includes('0 of'));
  check('no script errors on tutor home', errs.length === 0 || (console.log(errs), false));
}
// Step 6: tutorials (editor, course lists, the student player, and the admin tab)
{
  async function siteCookie(email, pw) {
    await db.query('select private.set_password($1,$2)', [email, pw]);
    const r0 = await fetch(base + '/api/auth/sign-in', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: pw, panel: 'site' }) });
    return r0.headers.getSetCookie()[0].split(';')[0];
  }
  async function openSite(file, query, sc, wait = 900) {
    let html = fs.readFileSync('./app/public/' + file, 'utf8').replace(/<link[^>]*>/g, '');
    for (const js of ['app.js', 'tutorials.js', 'assignments.js', 'quizzes.js', 'portal.js']) html = html.replace(`<script src="/assets/${js}" defer></script>`, `<script>${fs.readFileSync('./app/public/assets/' + js, 'utf8')}</script>`);
    const errs = []; const vc = new VirtualConsole(); vc.on('jsdomError', e => { if (!/navigation/i.test(e.message)) errs.push(e.message); });
    const dom = new JSDOM(html, { url: `${base}/${file}${query}`, runScripts: 'dangerously', virtualConsole: vc, beforeParse(w2) {
      w2.fetch = (p, o = {}) => fetch(new URL(p, base), { ...o, headers: { ...(o.headers || {}), cookie: sc } });
      w2.confirm = () => true; w2.HTMLElement.prototype.scrollIntoView = () => {}; w2.scrollTo = () => {};
    } });
    await sleep(wait);
    return { w6: dom.window, d6: dom.window.document, errs };
  }
  const tutorC = await siteCookie('tutor@eduflex.test', 'LocalTutor' + '0002');
  let { w6, d6, errs } = await openSite('tutorial-edit.html', `?course=${edu}`, tutorC);
  check('editor opens for the tutor with one empty lesson step', !d6.querySelector('#tform').hidden && d6.querySelectorAll('#steps .stepcard').length === 1 && d6.querySelector('#sub').textContent.startsWith('EDU101'));
  const tf = d6.querySelector('#tform');
  tf.elements.title.value = 'Tables <script>x</script>'; tf.elements.week_number.value = '4';
  d6.querySelector('[data-f="title"]').value = 'Read this';
  d6.querySelector('[data-f="content"]').value = 'First para with **bold**.\n\n- point one\n- point <img src=x onerror="window.hacked=1">';
  d6.querySelector('#addActivity').click();
  check('adding an activity step adds a second card', d6.querySelectorAll('#steps .stepcard').length === 2 && d6.querySelector('#steps .stepcard.activity textarea[data-f="activity_prompt"]'));
  d6.querySelectorAll('[data-f="title"]')[0].value = 'Read this';
  d6.querySelectorAll('[data-f="title"]')[1].value = 'Your turn';
  d6.querySelector('[data-f="activity_prompt"]').value = 'Name one table.';
  d6.querySelector('#previewBtn').click(); await sleep(50);
  check('preview shows the first step as students see it', !d6.querySelector('#preview').hidden && d6.querySelector('#previewPlayer .stepof').textContent === 'Step 1 of 2'
    && d6.querySelector('#previewPlayer .tcontent strong')?.textContent === 'bold' && d6.querySelectorAll('#previewPlayer .tcontent li').length === 2);
  check('typed HTML is shown as text, never run', !d6.querySelector('#previewPlayer img[src="x"]') && !w6.hacked && d6.querySelector('#previewPlayer .tcontent').textContent.includes('<img'));
  d6.querySelectorAll('#steps button[data-act="up"]')[1].click();
  check('move up swaps the steps', d6.querySelectorAll('#steps .stepcard')[0].classList.contains('activity') && d6.querySelectorAll('[data-f="title"]')[0].value === 'Your turn');
  d6.querySelectorAll('#steps button[data-act="down"]')[0].click();
  d6.querySelector('#publish').click(); await sleep(700);
  check('publish works and says so', d6.querySelector('#msg').textContent.startsWith('Published') && d6.querySelector('#state').textContent.startsWith('Published')
    && !d6.querySelector('#saveLive').hidden && d6.querySelector('#publish').hidden && /id=/.test(w6.location.search));
  check('class progress shows after saving', !d6.querySelector('#classBox').hidden && d6.querySelector('#classSum').textContent.includes('0 of'));
  check('no script errors in the editor', errs.length === 0 || (console.log(errs), false));
  const newTut = (await db.query(`select id from tutorials where title like 'Tables%'`)).rows[0].id;

  const stuC = await siteCookie('student@eduflex.test', 'LocalStud' + '00003');
  ({ d6, errs } = await openSite('course.html', `?id=${edu}`, stuC));
  const item = [...d6.querySelectorAll('#tutList > li')].find(l => l.textContent.includes('Tables'));
  check('student course page lists the tutorial with Start', !d6.querySelector('#tutBox').hidden && item && item.querySelector('a.button').textContent === 'Start'
    && item.textContent.includes('Not started') && d6.querySelector('#newTut').hidden);
  check('no script errors on the course page with tutorials', errs.length === 0 || (console.log(errs), false));

  ({ w6, d6, errs } = await openSite('tutorial.html', `?id=${newTut}`, stuC));
  check('player opens on step 1 of 2', d6.querySelector('#player .stepof').textContent === 'Step 1 of 2' && d6.querySelector('#player h2').textContent === 'Read this' && d6.querySelector('#previewNote').hidden);
  d6.querySelector('#player .next').click(); await sleep(300);
  check('next goes to the activity', d6.querySelector('#player .stepof').textContent === 'Step 2 of 2' && !d6.querySelector('#player .tactivity').hidden
    && d6.querySelector('#player .next').textContent.startsWith('Finish'));
  check('place is saved', (await db.query('select last_step_position from tutorial_progress where tutorial_id=$1', [newTut])).rows[0]?.last_step_position === 2);
  d6.querySelector('#player .next').click(); await sleep(200);
  check('finish asks for the answer first', d6.querySelector('#msg').textContent.includes('save your answer for step 2') && d6.querySelector('#player .tdone').hidden);
  d6.querySelector('#player textarea').value = 'students';
  d6.querySelector('#player .save').click(); await sleep(400);
  check('answer saves with a time', d6.querySelector('#player .saved').textContent.startsWith('Saved'));
  d6.querySelector('#player .next').click(); await sleep(400);
  check('finishing shows the done panel', !d6.querySelector('#player .tdone').hidden && d6.querySelector('#player .stepof').textContent === 'All 2 steps done');
  check('progress marked complete', (await db.query('select status from tutorial_progress where tutorial_id=$1', [newTut])).rows[0].status === 'complete');
  check('no script errors in the player', errs.length === 0 || (console.log(errs), false));
  ({ d6 } = await openSite('course.html', `?id=${edu}`, stuC));
  const item2 = [...d6.querySelectorAll('#tutList > li')].find(l => l.textContent.includes('Tables'));
  check('course page now shows Done and Review', item2.textContent.includes('Done') && item2.querySelector('a.button').textContent === 'Review');

  ({ d6, errs } = await openSite('tutorial.html', `?id=${newTut}`, tutorC));
  check('tutor sees the preview note in the player', !d6.querySelector('#previewNote').hidden && d6.querySelector('#player .save').disabled);
  ({ d6 } = await openSite('course.html', `?id=${edu}`, tutorC));
  const titem = [...d6.querySelectorAll('#tutList > li')].find(l => l.textContent.includes('Tables'));
  check('tutor course page shows status, class count and Edit', !d6.querySelector('#newTut').hidden && titem.textContent.includes('Published') && /1 of \d+ finished/.test(titem.textContent)
    && [...titem.querySelectorAll('a')].some(a => a.textContent === 'Edit'));

  // Admin course page: Tutorials tab
  const a = await open('course.html', `?id=${edu}#tutorials`); await sleep(400);
  check('admin course page opens on the Tutorials tab with the list', !a.d.querySelector('#tutorials').hidden && a.d.querySelector('#tab-tutorials').getAttribute('aria-selected') === 'true'
    && a.d.querySelector('#nTuts').textContent !== '0' && a.d.querySelector('#tutList').textContent.includes('Tables') && !a.d.querySelector('#newTut').hidden
    && a.d.querySelector('#newTut').getAttribute('href').startsWith('/admin/tutorial-edit.html?course='));
  a.d.querySelector('#tab-students').click();
  check('switching tabs hides the tutorials', a.d.querySelector('#tutorials').hidden && !a.d.querySelector('#students').hidden);
  check('no script errors on the admin course page', a.errors.length === 0 || (console.log(a.errors), false));
  const ae = await open('tutorial-edit.html', `?course=${edu}&id=${newTut}`); await sleep(500);
  check('admin editor loads the tutorial, its steps and the class', ae.d.querySelectorAll('#steps .stepcard').length === 2 && ae.d.querySelector('#tform').elements.week_number.value === '4'
    && ae.d.querySelector('#back').getAttribute('href').startsWith('/admin/course.html') && ae.d.querySelector('#classList').textContent.includes('Done'));
  check('no script errors in the admin editor', ae.errors.length === 0 || (console.log(ae.errors), false));
  // Step 7: assignments (editor, student hand-in, marking, release, admin tab)
  {
    let { w6: w7, d6: d7, errs: e7 } = await openSite('assignment-edit.html', `?course=${edu}`, tutorC);
    const af = d7.querySelector('#aform');
    check('assignment editor opens with a due date and 100 marks filled in', !af.hidden && af.elements.total_points.value === '100' && af.elements.due_at.value.length === 16 && d7.querySelector('#publish') && !d7.querySelector('#publish').hidden);
    af.elements.title.value = 'Design report';
    af.elements.brief.value = 'Write about **layouts**.\n\n- one\n- <img src=x onerror="window.hacked=1">';
    af.elements.total_points.value = '20';
    d7.querySelector('#publish').click(); await sleep(700);
    check('publishing an assignment works and says so', d7.querySelector('#msg').textContent.startsWith('Published') && d7.querySelector('#state').textContent.startsWith('Published') && !d7.querySelector('#viewLink').hidden);
    check('no script errors in the assignment editor', e7.length === 0 || (console.log(e7), false));
    const asg = (await db.query(`select id from assignments where title = 'Design report'`)).rows[0].id;

    ({ d6: d7, errs: e7 } = await openSite('course.html', `?id=${edu}`, stuC));
    const row = [...d7.querySelectorAll('#asgList li')].find(li => li.textContent.includes('Design report'));
    check('student course page lists the assignment with Hand in', !d7.querySelector('#asgBox').hidden && row && row.querySelector('a.button').textContent === 'Hand in' && row.textContent.includes('To do'));
    check('no script errors on the course page with assignments', e7.length === 0 || (console.log(e7), false));

    ({ w6: w7, d6: d7, errs: e7 } = await openSite('assignment.html', `?id=${asg}`, stuC));
    check('student sees the brief safely formatted', d7.querySelector('#brief strong')?.textContent === 'layouts' && !d7.querySelector('#brief img') && !w7.hacked && d7.querySelector('#marking').hidden);
    const hf = d7.querySelector('#handForm');
    hf.elements.url.value = 'drive.google.com/abc';
    hf.dispatchEvent(new w7.Event('submit', { cancelable: true, bubbles: true })); await sleep(100);
    check('a link without https gets a plain message', d7.querySelector('#msg').textContent.includes('https://'));
    hf.elements.url.value = 'https://drive.google.com/file/d/abc/view';
    hf.dispatchEvent(new w7.Event('submit', { cancelable: true, bubbles: true })); await sleep(600);
    check('student hands in a link', d7.querySelector('#msg').textContent.startsWith('Handed in') && d7.querySelector('#handState').textContent.includes('drive.google.com') && d7.querySelector('#handBtn').textContent === 'Hand in a new link');
    check('no script errors on the hand-in page', e7.length === 0 || (console.log(e7), false));

    ({ w6: w7, d6: d7, errs: e7 } = await openSite('assignment.html', `?id=${asg}`, tutorC, 1200));
    const stuId7 = (await db.query(`select id from profiles where email = 'student@eduflex.test'`)).rows[0].id;
    const rowSel = `#markList tr[data-s="${stuId7}"]`;
    const tr = d7.querySelector(rowSel);
    check('tutor sees the class with the hand-in', !d7.querySelector('#marking').hidden && tr && tr.textContent.includes('drive.google.com') && /1\s*of \d+ handed in/.test(d7.querySelector('#classSum').textContent));
    tr.querySelector('[data-f=mark]').value = '25';
    tr.querySelector('button[data-save]').click(); await sleep(500);
    check('a mark above the total is refused with a message', d7.querySelector('#msg').textContent.includes('more than the total'));
    d7.querySelector(rowSel + ' [data-f=mark]').value = '17.5';
    d7.querySelector(rowSel + ' [data-f=feedback]').value = 'Clear layout.';
    d7.querySelector(rowSel + ' button[data-save]').click(); await sleep(700);
    check('tutor saves a mark, shown as not released', d7.querySelector(rowSel + ' .saved').textContent === 'Saved' && d7.querySelector(rowSel).textContent.includes('Not released')
      && !d7.querySelector('#release').hidden && d7.querySelector('#release').textContent === 'Release 1 mark to students');
    d7.querySelector('#release').click(); await sleep(700);
    check('tutor releases the mark', d7.querySelector('#msg').textContent.includes('released') && d7.querySelector(rowSel).textContent.includes('Released') && d7.querySelector('#release').hidden);
    check('no script errors on the marking page', e7.length === 0 || (console.log(e7), false));

    ({ d6: d7, errs: e7 } = await openSite('assignment.html', `?id=${asg}`, stuC));
    check('student sees the released mark and feedback', !d7.querySelector('#markBox').hidden && d7.querySelector('#markBig').textContent.includes('17.5') && d7.querySelector('#feedback').textContent.includes('Clear layout.'));

    const ac = await open('course.html', `?id=${edu}#assignments`); await sleep(500);
    check('admin course page opens on the Assignments tab with the list', !ac.d.querySelector('#assignments').hidden && ac.d.querySelector('#tab-assignments').getAttribute('aria-selected') === 'true'
      && ac.d.querySelector('#asgList').textContent.includes('Design report') && ac.d.querySelector('#newAsg').getAttribute('href').startsWith('/admin/assignment-edit.html?course='));
    check('no script errors on the admin course page with assignments', ac.errors.length === 0 || (console.log(ac.errors), false));
    const am = await open('assignment.html', `?id=${asg}`); await sleep(800);
    check('admin marking page shows the class', !am.d.querySelector('#marking').hidden && am.d.querySelector(rowSel + ' [data-f=mark]')?.value === '17.5' && am.d.querySelector('#back').getAttribute('href').startsWith('/admin/course.html'));
    check('no script errors on the admin marking page', am.errors.length === 0 || (console.log(am.errors), false));
  }


  // Step 8: quizzes (editor, student taking a quiz, results, gradebook, admin tab)
  {
    const local = ms => { const t = new Date(ms); const z = n => String(n).padStart(2, '0'); return `${t.getFullYear()}-${z(t.getMonth() + 1)}-${z(t.getDate())}T${z(t.getHours())}:${z(t.getMinutes())}`; };
    let { w6: w8, d6: d8, errs: e8 } = await openSite('quiz-edit.html', `?course=${edu}`, tutorC);
    const qf = d8.querySelector('#qform');
    check('quiz editor opens with one empty question and a 20 minute limit', !qf.hidden && d8.querySelectorAll('#qlist li.qedit').length === 1 && qf.elements.time_limit_minutes.value === '20' && qf.elements.opens_at.value.length === 16);
    qf.elements.title.value = 'Layout quiz';
    qf.elements.instructions.value = 'Two quick questions.';
    qf.elements.opens_at.value = local(Date.now() - 3600e3);
    qf.elements.closes_at.value = local(Date.now() + 48 * 3600e3);
    const setQ = (i, prompt, opts, right) => {
      const li = d8.querySelectorAll('#qlist li.qedit')[i];
      const ta = li.querySelector('[data-f=prompt]'); ta.value = prompt; ta.dispatchEvent(new w8.Event('input', { bubbles: true }));
      opts.forEach((o, j) => { const inp = d8.querySelectorAll('#qlist li.qedit')[i].querySelector(`[data-f=opt][data-j="${j}"]`); inp.value = o; inp.dispatchEvent(new w8.Event('input', { bubbles: true })); });
      const rd = d8.querySelectorAll('#qlist li.qedit')[i].querySelectorAll('input[type=radio]')[right]; rd.checked = true; rd.dispatchEvent(new w8.Event('input', { bubbles: true }));
    };
    setQ(0, 'Which tag makes a link?', ['<a>', '<p>', '<div>'], 0);
    d8.querySelector('#addQ').click();
    check('add question adds a second card', d8.querySelectorAll('#qlist li.qedit').length === 2);
    setQ(1, 'CSS stands for?', ['Cascading Style Sheets', 'Computer Style Sheets'], 0);
    d8.querySelector('#publish').click(); await sleep(800);
    check('publishing a quiz works and says so', d8.querySelector('#msg').textContent.startsWith('Published') && d8.querySelector('#state').textContent.startsWith('Published') && /id=/.test(w8.location.search));
    const qzRow = (await db.query(`select id from quizzes where title = 'Layout quiz'`)).rows[0];
    const qopts = (await db.query(`select count(*)::int n from quiz_options o join quiz_questions q on q.id=o.question_id where q.quiz_id=$1`, [qzRow?.id])).rows[0].n;
    check('empty last answers are dropped (3 + 2 answers saved)', qopts === 5);
    check('no script errors in the quiz editor', e8.length === 0 || (console.log(e8), false));
    const lq = qzRow.id;

    ({ d6: d8, errs: e8 } = await openSite('course.html', `?id=${edu}`, stuC));
    const qrow = [...d8.querySelectorAll('#quizList li')].find(li => li.textContent.includes('Layout quiz'));
    check('student course page lists the quiz with Start', !d8.querySelector('#quizBox').hidden && qrow && /Start/.test(qrow.querySelector('a.button').textContent) && !d8.querySelector('#gradeBtn').hidden && d8.querySelector('#gradeBtn').textContent === 'My grades');
    check('no script errors on the course page with quizzes', e8.length === 0 || (console.log(e8), false));

    ({ w6: w8, d6: d8, errs: e8 } = await openSite('quiz.html', `?id=${lq}`, stuC));
    check('student sees the quiz intro with how it works and Start', d8.querySelector('.qhow') && d8.querySelector('.qwarn')?.textContent.includes('20 minutes') && d8.querySelector('#go')?.textContent === 'Start quiz' && d8.querySelector('#staffBar').hidden);
    d8.querySelector('#go').click(); await sleep(700);
    check('quiz starts on question 1 of 2 with a timer', d8.querySelector('.qwhere b')?.textContent.includes('1') && d8.querySelectorAll('.qopt').length === 3 && /\d+:\d\d/.test(d8.querySelector('#timer')?.textContent || ''));
    let opt = d8.querySelectorAll('input[name=opt]')[0]; opt.checked = true; opt.dispatchEvent(new w8.Event('change', { bubbles: true })); await sleep(500);
    check('picking an answer saves it', d8.querySelector('#saveState').textContent === 'Saved' && d8.querySelector('.qwhere span').textContent.startsWith('1 of 2'));
    d8.querySelector('#next').click(); await sleep(100);
    check('next shows question 2', d8.querySelector('.qprompt').textContent.includes('CSS') && d8.querySelector('#next').textContent.includes('Check answers'));
    d8.querySelector('#next').click(); await sleep(100);
    check('check screen warns about the blank question', d8.querySelector('.qcheck h2').textContent.includes('1 question') && d8.querySelectorAll('.qcheck .badge.warn').length === 1);
    d8.querySelector('#backQ').click(); await sleep(100);
    opt = d8.querySelectorAll('input[name=opt]')[1]; opt.checked = true; opt.dispatchEvent(new w8.Event('change', { bubbles: true })); await sleep(500);
    d8.querySelector('[data-go="check"]').click(); await sleep(100);
    check('check screen shows every question answered', d8.querySelector('.qcheck h2').textContent.includes('every question'));
    d8.querySelector('#finish').click(); await sleep(1000);
    check('finishing shows the score: 1 out of 2', d8.querySelector('#msg').textContent.includes('scored 1 out of 2') && d8.querySelector('.qscore .big')?.textContent === 'You scored 1 out of 2' && !d8.querySelector('#go'));
    check('no script errors while taking the quiz', e8.length === 0 || (console.log(e8), false));

    ({ w6: w8, d6: d8, errs: e8 } = await openSite('quiz.html', `?id=${lq}`, tutorC, 1200));
    const stuId8 = (await db.query(`select id from profiles where email = 'student@eduflex.test'`)).rows[0].id;
    const rr = d8.querySelector(`#resultList tr[data-s="${stuId8}"]`);
    check('tutor results show the student finished with 1/2', !d8.querySelector('#staffBar').hidden && rr && rr.textContent.includes('Finished') && rr.textContent.includes('1') && d8.querySelector('#answersList .correct'));
    check('per-question bars show', !d8.querySelector('#statBox').hidden && d8.querySelectorAll('#statList li').length === 2);
    rr.querySelector('button[data-retake]').click(); await sleep(800);
    check('tutor allows another try', (await db.query('select count(*)::int n from quiz_retakes where quiz_id=$1', [lq])).rows[0].n === 1);
    check('no script errors on the results page', e8.length === 0 || (console.log(e8), false));

    ({ d6: d8, errs: e8 } = await openSite('quiz.html', `?id=${lq}`, stuC));
    check('student sees Try again', d8.querySelector('#go')?.textContent === 'Try again');

    ({ d6: d8, errs: e8 } = await openSite('gradebook.html', `?course=${edu}`, tutorC, 1200));
    check('tutor gradebook shows columns and the quiz score', !d8.querySelector('#staffBook').hidden && d8.querySelector('#bookHead').textContent.includes('Layout quiz') && d8.querySelector('#bookHead').textContent.includes('Design report') && d8.querySelector('#bookBody').textContent.includes('17.5') && d8.querySelectorAll('#bookBody tr').length >= 1);
    check('no script errors in the tutor gradebook', e8.length === 0 || (console.log(e8), false));
    ({ d6: d8, errs: e8 } = await openSite('gradebook.html', `?course=${edu}`, stuC, 1200));
    check('student sees My grades with their quiz and released mark', d8.querySelector('#t').textContent === 'My grades' && !d8.querySelector('#mine').hidden && d8.querySelector('#mineList').textContent.includes('Layout quiz') && d8.querySelector('#mineList').textContent.includes('17.5'));
    check('no script errors in the student gradebook', e8.length === 0 || (console.log(e8), false));

    const aq = await open('course.html', `?id=${edu}#quizzes`); await sleep(500);
    check('admin course page opens on the Quizzes tab', !aq.d.querySelector('#quizzes').hidden && aq.d.querySelector('#tab-quizzes').getAttribute('aria-selected') === 'true' && aq.d.querySelector('#quizList').textContent.includes('Layout quiz')
      && aq.d.querySelector('#newQuiz').getAttribute('href').startsWith('/admin/quiz-edit.html?course=') && aq.d.querySelector('#gradeBtn').textContent === 'Gradebook');
    check('no script errors on the admin course page with quizzes', aq.errors.length === 0 || (console.log(aq.errors), false));
    const ae8 = await open('quiz-edit.html', `?course=${edu}&id=${lq}`); await sleep(600);
    check('admin editor shows the quiz locked after students started', !ae8.d.querySelector('#lockedNote').hidden && ae8.d.querySelectorAll('#qlist li.qedit').length === 2 && ae8.d.querySelector('#addQ').hidden);
    check('no script errors in the admin quiz editor', ae8.errors.length === 0 || (console.log(ae8.errors), false));
    const ag = await open('gradebook.html', `?course=${edu}`); await sleep(600);
    check('admin gradebook loads', !ag.d.querySelector('#staffBook').hidden && ag.d.querySelector('#back').getAttribute('href').startsWith('/admin/course.html'));
    check('no script errors in the admin gradebook', ag.errors.length === 0 || (console.log(ag.errors), false));

    // Step 9: help page, skip link, tab icon and Help link
    ({ d6: d8, errs: e8 } = await openSite('help.html', '', '', 300));
    check('help page has student, tutor and admin sections', d8.querySelectorAll('.help details').length >= 10 && d8.querySelector('.skip')?.getAttribute('href') === '#main' && d8.querySelector('link[rel=icon]'));
    check('no script errors on the help page', e8.length === 0 || (console.log(e8), false));
    ({ d6: d8, errs: e8 } = await openSite('home.html', '', stuC));
    const navLinks = [...d8.querySelectorAll('header.top .mnav a')].map(a => a.textContent);
    check('student top bar has Home, Dashboard, My courses and Help', ['Home', 'Dashboard', 'My courses', 'Help'].every(t => navLinks.includes(t)));
    check('student account menu has Change password and Sign out', !!d8.querySelector('header.top .memenu a[href="/change-password.html"]') && !!d8.querySelector('header.top .memenu #signout'));
    ({ d6: d8, errs: e8 } = await openSite('portal.html', '', stuC, 1500));
    check('portal home shows announcements and consultation times', d8.querySelector('#announcements .notice, #announcements .soft') && !!d8.querySelector('.mbanner') && !!d8.querySelector('#consult') && !d8.querySelector('#consult').textContent.includes('Loading'));
    check('no script errors on the portal home page', e8.length === 0 || (console.log(e8), false));
    ({ d6: d8, errs: e8 } = await openSite('404.html', '', '', 300));
    check('not-found page links to sign-in', d8.querySelector('a.button')?.getAttribute('href') === '/' && e8.length === 0);
    const ah = await open('home.html'); await sleep(400);
    check('admin pages get a skip link but no Help link', ah.d.querySelector('.skip') && !ah.d.querySelector('a[href="/help.html"]'));
  }

}
console.log(`\n${pass} passed, ${fail} failed`);
server.close(); await sock.stop(); process.exit(0);
