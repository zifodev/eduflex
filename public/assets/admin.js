// EduFlex admin panel, step 3: People (add one, add many from CSV, edit, new password, unlock) and Courses.
// Step 4's course page (students and files) is in admin-course.js and uses the CSV helpers below.
// Uses the small helpers in app.js ($, api, esc, show, busy, signOut, requireSignIn).
const roleName = r => ({ student: 'Student', instructor: 'Tutor', admin: 'Admin' }[r] || r);
const when = d => (d ? new Date(d).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' }) : 'Never');
const goodPassword = p => p.length >= 12 && /[A-Za-z]/.test(p) && /[0-9]/.test(p);
const looksLikeEmail = e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);

// A strong first password that is easy to read out or type: three made-up words and two numbers, like "Bavo-Kitu-Refa-47".
function makePassword() {
  const c = 'bdfghjkmnprstvwz', v = 'aeiou', r = new Uint32Array(14);
  crypto.getRandomValues(r);
  let i = 0; const pick = s => s[r[i++] % s.length];
  const word = () => { const w = pick(c) + pick(v) + pick(c) + pick(v); return w[0].toUpperCase() + w.slice(1); };
  return `${word()}-${word()}-${word()}-${String(10 + (r[i++] % 90))}`;
}

function dlgMsg(form, text, good = false) { const m = form.querySelector('.msg'); m.textContent = text || ''; m.classList.toggle('good', good); if (text) m.focus(); }
function wireDialog(dlg) {
  dlg.querySelectorAll('.close').forEach(b => b.addEventListener('click', () => dlg.close()));
  dlg.querySelectorAll('.makePw').forEach(b => b.addEventListener('click', () => { const i = b.previousElementSibling; i.value = makePassword(); i.focus(); i.select(); }));
}
// Show the student number box only when the role is student.
function wireRole(form) {
  const sync = () => form.querySelectorAll('.forStudent').forEach(l => (l.hidden = form.elements.role.value !== 'student'));
  form.elements.role.addEventListener('change', sync); sync();
}
function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' }));
  a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const csvCell = v => (/[",\n\r]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ''));
const toCsv = rows => rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

// Reads a CSV file, including quoted cells with commas or line breaks in them.
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',' || ch === ';' && !text.slice(0, 200).includes(',')) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim() !== ''));
}

// ---------------- People ----------------
const people = { page: 0, total: 0, list: [] };

async function loadPeople() {
  const f = $('#filters');
  const qs = new URLSearchParams({ q: f.elements.q.value.trim(), role: f.elements.role.value, status: f.elements.status.value, page: people.page });
  const r = await api('/api/admin/people?' + qs);
  if (r.status === 401 || r.status === 403) { location.href = '/admin/'; return; }
  if (!r.ok) return show(r.data.error || 'Couldn’t load the list. Please try again.');
  Object.assign(people, { total: r.data.total, list: r.data.people });
  const t = Object.fromEntries(r.data.totals.map(x => [x.role, x.n]));
  $('#nStudents').textContent = t.student || 0; $('#nTutors').textContent = t.instructor || 0; $('#nAdmins').textContent = t.admin || 0;
  $('#list').innerHTML = people.list.length ? people.list.map(p => {
    const status = !p.is_active ? '<span class="badge off">Switched off</span>' : p.locked ? '<span class="badge warn">Locked</span>' : '<span class="badge on">Active</span>';
    const acts = p.is_me ? '<span class="hint">That’s you</span>'
      : `<button type="button" class="quiet" data-act="edit" data-id="${p.id}">Edit</button>
         ${p.role === 'admin' ? '' : `<button type="button" class="quiet" data-act="password" data-id="${p.id}">New password</button>`}
         ${p.locked ? `<button type="button" class="quiet" data-act="unlock" data-id="${p.id}">Unlock</button>` : ''}`;
    return `<tr><td><b>${esc(p.full_name)}</b>${p.student_number ? `<br><span class="hint">${esc(p.student_number)}</span>` : ''}</td>
      <td>${esc(p.email)}</td><td>${roleName(p.role)}</td><td>${status}</td><td>${when(p.last_sign_in)}</td><td class="rowacts">${acts}</td></tr>`;
  }).join('') : '<tr><td colspan="6">No one matches. Try a different search, or add someone.</td></tr>';
  const pages = Math.max(1, Math.ceil(people.total / r.data.page_size));
  $('#pageInfo').textContent = `${people.total} ${people.total === 1 ? 'person' : 'people'}, page ${people.page + 1} of ${pages}`;
  $('#prev').disabled = people.page === 0; $('#next').disabled = people.page + 1 >= pages;
}

function initPeople() {
  const addDlg = $('#addDlg'), editDlg = $('#editDlg'), pwDlg = $('#pwDlg');
  [addDlg, editDlg, pwDlg].forEach(wireDialog);
  wireRole($('#addForm')); wireRole($('#editForm'));

  $('#openAdd').addEventListener('click', () => { const f = $('#addForm'); f.reset(); f.elements.role.dispatchEvent(new Event('change')); dlgMsg(f, ''); addDlg.showModal(); });
  $('#addForm').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target;
    const body = { role: f.elements.role.value, full_name: f.elements.full_name.value.trim(), email: f.elements.email.value.trim(), student_number: f.elements.student_number.value.trim(), password: f.elements.password.value };
    if (!body.full_name) return dlgMsg(f, 'Please enter their full name.');
    if (!looksLikeEmail(body.email)) return dlgMsg(f, 'Please check the email address.');
    if (!goodPassword(body.password)) return dlgMsg(f, 'The password needs at least 12 characters, with a letter and a number.');
    busy(f, true); const r = await api('/api/admin/people', body); busy(f, false);
    if (!r.ok) return dlgMsg(f, r.data.error || 'That didn’t work. Please try again.');
    addDlg.close();
    show(`${body.full_name} can now sign in at EduFlex with ${body.email} and the password you chose. Please give them both.`, true);
    people.page = 0; loadPeople();
  });

  $('#list').addEventListener('click', async e => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const p = people.list.find(x => x.id === b.dataset.id); if (!p) return;
    if (b.dataset.act === 'edit') {
      const f = $('#editForm'); dlgMsg(f, '');
      f.elements.id.value = p.id; f.elements.full_name.value = p.full_name; f.elements.email.value = p.email; f.elements.student_number.value = p.student_number || '';
      f.elements.role.value = p.role === 'instructor' ? 'tutor' : 'student'; f.elements.is_active.checked = p.is_active;
      f.querySelectorAll('.notAdmin').forEach(l => (l.hidden = p.role === 'admin'));
      f.elements.role.dispatchEvent(new Event('change'));
      if (p.role === 'admin') f.querySelectorAll('.forStudent').forEach(l => (l.hidden = true));
      editDlg.showModal();
    } else if (b.dataset.act === 'password') {
      const f = $('#pwForm'); f.reset(); dlgMsg(f, ''); f.elements.id.value = p.id;
      $('#pwWho').textContent = `For ${p.full_name} (${p.email}).`;
      pwDlg.showModal();
    } else if (b.dataset.act === 'unlock') {
      b.disabled = true; const r = await api('/api/admin/people/unlock', { id: p.id });
      if (!r.ok) { b.disabled = false; return show(r.data.error); }
      show(`${p.full_name} is unlocked and can sign in again.`, true); loadPeople();
    }
  });

  $('#editForm').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target;
    const body = { id: f.elements.id.value, role: f.elements.role.value, full_name: f.elements.full_name.value.trim(), email: f.elements.email.value.trim(), student_number: f.elements.student_number.value.trim(), is_active: f.elements.is_active.checked };
    const before = people.list.find(x => x.id === body.id);
    if (before?.is_active && !body.is_active && !confirm(`Switch off ${before.full_name}'s account? They are signed out now and can't sign in until you switch it back on.`)) return;
    busy(f, true); const r = await api('/api/admin/people/update', body); busy(f, false);
    if (!r.ok) return dlgMsg(f, r.data.error || 'That didn’t work. Please try again.');
    editDlg.close(); show(`Saved changes for ${body.full_name}.`, true); loadPeople();
  });

  $('#pwForm').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target;
    if (!goodPassword(f.elements.password.value)) return dlgMsg(f, 'The password needs at least 12 characters, with a letter and a number.');
    busy(f, true); const r = await api('/api/admin/people/password', { id: f.elements.id.value, password: f.elements.password.value }); busy(f, false);
    if (!r.ok) return dlgMsg(f, r.data.error || 'That didn’t work. Please try again.');
    const p = people.list.find(x => x.id === f.elements.id.value);
    pwDlg.close(); show(`New password saved for ${p?.full_name || 'them'}. Please give it to them. They’ve been signed out everywhere.`, true); loadPeople();
  });

  let timer;
  $('#filters').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { people.page = 0; loadPeople(); }, 250); });
  $('#filters').addEventListener('submit', e => e.preventDefault());
  $('#prev').addEventListener('click', () => { people.page--; loadPeople(); });
  $('#next').addEventListener('click', () => { people.page++; loadPeople(); });

  // CSV import
  $('#openCsv').addEventListener('click', () => { const p = $('#csvPanel'); p.hidden = !p.hidden; if (!p.hidden) p.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  $('#template').addEventListener('click', e => {
    e.preventDefault();
    download('eduflex-people-template.csv', toCsv([['full_name', 'email', 'role', 'student_number', 'password'],
      ['Sample Student', 'sample.student@example.com', 'student', '20030001', ''],
      ['Sample Tutor', 'sample.tutor@example.com', 'tutor', '', '']]));
  });
  $('#csvFile').addEventListener('change', async e => { const file = e.target.files[0]; if (file) previewCsv(file.name, await file.text()); });
  loadPeople();
}

const HEADER_NAMES = { full_name: ['full_name', 'name', 'full name', 'fullname'], email: ['email', 'email address', 'e-mail'],
  role: ['role', 'type'], student_number: ['student_number', 'student number', 'student id', 'student_id', 'id'], password: ['password', 'first password'] };

function previewCsv(fileName, text) {
  const box = $('#csvPreview');
  const rows = parseCsv(text);
  if (rows.length < 2) { box.innerHTML = '<p class="msg">That file has no people in it. Check it has a header row and at least one person.</p>'; return; }
  const head = rows[0].map(h => h.trim().toLowerCase());
  const col = Object.fromEntries(Object.entries(HEADER_NAMES).map(([k, names]) => [k, head.findIndex(h => names.includes(h))]));
  const missing = ['full_name', 'email', 'role'].filter(k => col[k] < 0);
  if (missing.length) { box.innerHTML = `<p class="msg">The file needs these column headings: ${missing.join(', ')}. Download the template to see the layout.</p>`; return; }
  if (rows.length - 1 > 2000) { box.innerHTML = '<p class="msg">That file has more than 2,000 people. Please split it into smaller files.</p>'; return; }
  const seenEmail = new Set(), seenNum = new Set();
  const people = rows.slice(1).map((r, i) => {
    const get = k => (col[k] >= 0 ? String(r[col[k]] ?? '').trim() : '');
    const p = { line: i + 2, full_name: get('full_name'), email: get('email').toLowerCase(), role: get('role').toLowerCase(),
      student_number: get('student_number'), password: get('password'), made: false, problem: '' };
    if (p.role === 'instructor') p.role = 'tutor';
    if (p.role !== 'student') p.student_number = '';
    if (!p.password) { p.password = makePassword(); p.made = true; }
    if (!p.full_name) p.problem = 'Name is missing.';
    else if (!looksLikeEmail(p.email)) p.problem = 'Email doesn’t look right.';
    else if (!['student', 'tutor'].includes(p.role)) p.problem = 'Role must be student or tutor.';
    else if (!goodPassword(p.password)) p.problem = 'Password needs 12+ characters with a letter and a number.';
    else if (seenEmail.has(p.email)) p.problem = 'This email is in the file twice.';
    else if (p.student_number && seenNum.has(p.student_number)) p.problem = 'This student number is in the file twice.';
    seenEmail.add(p.email); if (p.student_number) seenNum.add(p.student_number);
    return p;
  });
  const ok = people.filter(p => !p.problem), bad = people.filter(p => p.problem);
  const made = ok.filter(p => p.made).length;
  box.innerHTML = `
    <div class="panel inner">
      <p><b>${esc(fileName)}</b>: ${ok.length} ready to add${bad.length ? `, <b>${bad.length} with a problem</b> (these are left out; fix them in the file and choose it again, or add them later)` : ''}.
      ${made ? `EduFlex will make passwords for ${made} ${made === 1 ? 'person' : 'people'}.` : ''}</p>
      ${bad.length ? `<div class="tablewrap"><table><thead><tr><th>Row</th><th>Name</th><th>Email</th><th>Problem</th></tr></thead><tbody>
        ${bad.slice(0, 50).map(p => `<tr><td>${p.line}</td><td>${esc(p.full_name)}</td><td>${esc(p.email)}</td><td class="bad">${esc(p.problem)}</td></tr>`).join('')}
      </tbody></table></div>${bad.length > 50 ? `<p class="hint">And ${bad.length - 50} more.</p>` : ''}` : ''}
      <div class="tablewrap"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Student number</th></tr></thead><tbody>
        ${ok.slice(0, 8).map(p => `<tr><td>${esc(p.full_name)}</td><td>${esc(p.email)}</td><td>${p.role === 'tutor' ? 'Tutor' : 'Student'}</td><td>${esc(p.student_number)}</td></tr>`).join('')}
      </tbody></table></div>${ok.length > 8 ? `<p class="hint">Showing the first 8 of ${ok.length}.</p>` : ''}
      ${ok.length ? `<div class="actions"><button type="button" id="runImport">Add ${ok.length} ${ok.length === 1 ? 'person' : 'people'}</button></div>` : ''}
      <div id="importProgress" hidden><progress max="${ok.length}" value="0"></progress> <span id="importCount"></span></div>
      <div id="importDone"></div>
    </div>`;
  $('#runImport')?.addEventListener('click', () => runImport(ok, bad));
}

async function runImport(ok, bad) {
  const btn = $('#runImport'); btn.disabled = true; btn.textContent = 'Adding…';
  $('#csvFile').disabled = true;
  const bar = $('#importProgress progress'); $('#importProgress').hidden = false;
  const results = [];
  for (let i = 0; i < ok.length; i += 25) {
    const batch = ok.slice(i, i + 25);
    const r = await api('/api/admin/people/bulk', { rows: batch.map(({ full_name, email, role, student_number, password }) => ({ full_name, email, role, student_number, password })) });
    if (!r.ok) {
      batch.forEach(p => results.push({ p, status: 'not sent', message: r.data.error || 'The connection dropped. Try these again.' }));
      if (r.status === 401 || r.status === 403) { ok.slice(i + 25).forEach(p => results.push({ p, status: 'not sent', message: 'You were signed out before this row was sent.' })); break; }
    } else r.data.results.forEach((x, j) => results.push({ p: batch[j], status: x.status, message: x.message }));
    bar.value = Math.min(ok.length, i + 25); $('#importCount').textContent = `${bar.value} of ${ok.length}`;
  }
  const added = results.filter(x => x.status === 'added');
  const notAdded = results.filter(x => x.status !== 'added');
  btn.remove(); $('#csvFile').disabled = false; $('#csvFile').value = '';
  const rows = [['full_name', 'email', 'role', 'student_number', 'password', 'result'],
    ...results.map(({ p, status, message }) => [p.full_name, p.email, p.role, p.student_number, status === 'added' ? p.password : '', status === 'added' ? 'added' : message]),
    ...bad.map(p => [p.full_name, p.email, p.role, p.student_number, '', p.problem])];
  $('#importDone').innerHTML = `
    <p class="msg good">${added.length} ${added.length === 1 ? 'person was' : 'people were'} added.${notAdded.length + bad.length ? ` ${notAdded.length + bad.length} weren’t; the file below says why for each one.` : ''}</p>
    <div class="actions"><button type="button" id="getList">Download the list with passwords</button></div>
    <p class="hint">This file is the only copy of the passwords. Use it to give everyone their email and password, then delete it. Don’t email the whole list to a group.</p>
    ${notAdded.length ? `<div class="tablewrap"><table><thead><tr><th>Email</th><th>Why it wasn’t added</th></tr></thead><tbody>
      ${notAdded.slice(0, 50).map(x => `<tr><td>${esc(x.p.email)}</td><td class="bad">${esc(x.message)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
  $('#getList').addEventListener('click', () => download(`eduflex-new-accounts-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(rows)));
  people.page = 0; loadPeople();
}

// ---------------- Courses ----------------
const courses = { list: [], tutors: [] };

function courseCard(c) {
  const tutorChips = c.tutors.length
    ? c.tutors.map(t => `<span class="chip">${esc(t.name)} <button type="button" class="x" data-act="untutor" data-id="${c.id}" data-tutor="${t.id}" aria-label="Remove ${esc(t.name)} from ${esc(c.code)}">×</button></span>`).join('')
    : '<span class="hint">No tutor yet</span>';
  const free = courses.tutors.filter(t => !c.tutors.some(x => x.id === t.id));
  const addTutor = c.is_archived ? '' : free.length
    ? `<span class="addtutor"><label class="sr" for="t-${c.id}">Add a tutor to ${esc(c.code)}</label><select id="t-${c.id}"><option value="">Add a tutor…</option>${free.map(t => `<option value="${t.id}">${esc(t.full_name)}</option>`).join('')}</select><button type="button" class="quiet" data-act="tutor" data-id="${c.id}">Add</button></span>`
    : (courses.tutors.length ? '' : '<span class="hint">Add tutors on the People page first.</span>');
  return `<li>
    <div class="cardtop"><div><div class="code">${esc(c.code)} – ${esc(c.name)}</div>
      <div class="meta">${esc(c.trimester)} · ${c.class_size} ${c.class_size === 1 ? 'student' : 'students'}</div></div>
      <div class="rowacts"><button type="button" class="quiet" data-act="edit" data-id="${c.id}">Edit</button>
      <button type="button" class="quiet" data-act="${c.is_archived ? 'restore' : 'archive'}" data-id="${c.id}">${c.is_archived ? 'Restore' : 'Archive'}</button></div></div>
    ${c.description ? `<p class="desc">${esc(c.description)}</p>` : ''}
    <div class="tutors"><span class="label">Tutors:</span> ${tutorChips} ${addTutor}</div>
    <div class="actions cardacts"><a class="button" href="/admin/course.html?id=${c.id}#students">Students (${c.class_size})</a>
      <a class="button secondary" href="/admin/course.html?id=${c.id}#files">Files and links</a></div>
  </li>`;
}

async function loadCourses() {
  const r = await api('/api/admin/courses');
  if (r.status === 401 || r.status === 403) { location.href = '/admin/'; return; }
  if (!r.ok) return show(r.data.error || 'Couldn’t load courses. Please try again.');
  Object.assign(courses, r.data);
  const live = courses.list = r.data.courses;
  const current = live.filter(c => !c.is_archived), archived = live.filter(c => c.is_archived);
  $('#courseList').innerHTML = current.length ? current.map(courseCard).join('') : '<li>No courses yet. Press Add a course to make the first one.</li>';
  $('#archivedBox').hidden = !archived.length; $('#nArchived').textContent = archived.length;
  $('#archivedList').innerHTML = archived.map(courseCard).join('');
}

function initCourses() {
  const dlg = $('#courseDlg'), f = $('#courseForm'); wireDialog(dlg);
  $('#openCourse').addEventListener('click', () => { f.reset(); f.elements.id.value = ''; dlgMsg(f, ''); $('#courseT').textContent = 'Add a course'; dlg.showModal(); });
  f.addEventListener('submit', async e => {
    e.preventDefault();
    const body = { id: f.elements.id.value || undefined, code: f.elements.code.value.trim(), name: f.elements.name.value.trim(), trimester: f.elements.trimester.value.trim(), description: f.elements.description.value.trim() };
    if (!body.code || !body.name || !body.trimester) return dlgMsg(f, 'Please fill in the course code, name and trimester.');
    busy(f, true); const r = await api('/api/admin/courses', body); busy(f, false);
    if (!r.ok) return dlgMsg(f, r.data.error || 'That didn’t work. Please try again.');
    dlg.close(); show(`${body.code.toUpperCase()} is saved.`, true); loadCourses();
  });
  document.querySelector('main').addEventListener('click', async e => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const c = courses.list.find(x => x.id === b.dataset.id); if (!c) return;
    const act = b.dataset.act;
    if (act === 'edit') {
      f.elements.id.value = c.id; f.elements.code.value = c.code; f.elements.name.value = c.name; f.elements.trimester.value = c.trimester; f.elements.description.value = c.description || '';
      dlgMsg(f, ''); $('#courseT').textContent = `Edit ${c.code}`; return dlg.showModal();
    }
    let r;
    b.disabled = true;
    if (act === 'archive') {
      if (!confirm(`Archive ${c.code}? Students and tutors won't see it any more. Nothing is deleted, and you can restore it.`)) { b.disabled = false; return; }
      r = await api('/api/admin/courses/archive', { id: c.id, archived: true });
      if (r.ok) show(`${c.code} is archived.`, true);
    } else if (act === 'restore') {
      r = await api('/api/admin/courses/archive', { id: c.id, archived: false });
      if (r.ok) show(`${c.code} is back.`, true);
    } else if (act === 'tutor') {
      const sel = document.getElementById('t-' + c.id);
      if (!sel.value) { b.disabled = false; sel.focus(); return; }
      r = await api('/api/admin/courses/tutors', { course_id: c.id, tutor_id: sel.value, action: 'add' });
      if (r.ok) show(`${sel.selectedOptions[0].textContent} now teaches ${c.code}.`, true);
    } else if (act === 'untutor') {
      const t = c.tutors.find(x => x.id === b.dataset.tutor);
      if (!confirm(`Remove ${t?.name} from ${c.code}? They stop seeing this course.`)) { b.disabled = false; return; }
      r = await api('/api/admin/courses/tutors', { course_id: c.id, tutor_id: b.dataset.tutor, action: 'remove' });
      if (r.ok) show(`${t?.name} no longer teaches ${c.code}.`, true);
    }
    if (r && !r.ok) { b.disabled = false; return show(r.data.error || 'That didn’t work. Please try again.'); }
    loadCourses();
  });
  loadCourses();
}

// ---------------- Start ----------------
(async () => {
  const page = document.body.dataset.page;
  if (page !== 'home') $('#signout')?.addEventListener('click', signOut); // home's button is wired in app.js
  if (page === 'people' || page === 'courses') {
    const d = await requireSignIn(['home']); if (!d) return;
    (page === 'people' ? initPeople : initCourses)();
    // Links from the dashboard: /admin/people.html?role=tutor, ?add=student, /admin/courses.html?new=1
    const q = new URLSearchParams(location.search);
    if (page === 'people') {
      const r = q.get('role'); if (r === 'student' || r === 'tutor') { $('#filters').elements.role.value = r; $('#filters').dispatchEvent(new Event('input')); }
      const st = q.get('status'); if (st && $('#filters').elements.status) { $('#filters').elements.status.value = st; $('#filters').dispatchEvent(new Event('input')); }
      const a = q.get('add'); if (a === 'student' || a === 'tutor') { $('#openAdd').click(); const f = $('#addForm'); f.elements.role.value = a; f.elements.role.dispatchEvent(new Event('change')); }
    }
    if (page === 'courses' && q.get('new')) $('#openCourse').click();
  }
})();
