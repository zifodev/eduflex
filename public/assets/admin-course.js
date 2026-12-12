// EduFlex admin panel, step 4: one course's class list (add one, add from CSV, remove) and its files and links.
// Step 6 adds a Tutorials tab (its list is drawn by tutorials.js); step 7 adds Assignments (drawn by assignments.js); step 8 adds Quizzes (drawn by quizzes.js).
// Uses helpers from app.js ($, api, esc, show, busy, requireSignIn) and admin.js (parseCsv, toCsv, download, wireDialog, dlgMsg, when).
const courseId = new URLSearchParams(location.search).get('id') || '';
const cls = { students: [], course: null };
const mat = { list: [], ready: false, max: 25 * 1024 * 1024, types: {} };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const sizeText = b => (b == null ? '' : b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

// ---------- Tabs ----------
function openTab(name) {
  ['students', 'files', 'tutorials', 'assignments', 'quizzes'].forEach(t => {
    const on = t === name;
    $('#tab-' + t).setAttribute('aria-selected', String(on)); $('#tab-' + t).tabIndex = on ? 0 : -1;
    $('#' + t).hidden = !on;
  });
  history.replaceState(null, '', '#' + name);
}
function wireTabs() {
  const tabs = ['students', 'files', 'tutorials', 'assignments', 'quizzes'];
  tabs.forEach((t, i) => {
    $('#tab-' + t).addEventListener('click', () => openTab(t));
    $('#tab-' + t).addEventListener('keydown', e => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      openTab(next); $('#tab-' + next).focus();
    });
  });
  openTab({ '#files': 'files', '#tutorials': 'tutorials', '#assignments': 'assignments', '#quizzes': 'quizzes' }[location.hash] || 'students');
}

// ---------- Class list ----------
async function loadClass() {
  const r = await api('/api/admin/enrolments?course_id=' + encodeURIComponent(courseId));
  if (r.status === 401 || r.status === 403) { location.href = '/admin/'; return; }
  if (!r.ok) return show(r.data.error || 'Couldn’t load this course. Please try again.');
  Object.assign(cls, r.data);
  const c = r.data.course;
  document.title = `${c.code} – EduFlex admin`;
  $('#t').textContent = `${c.code} – ${c.name}`;
  $('#sub').textContent = `${c.trimester}${c.is_archived ? ' · Archived: restore it on the Courses page to add students' : ''}`;
  $('#nStudents').textContent = cls.students.length;
  ['#openAddOne', '#openCsv'].forEach(s => ($(s).disabled = c.is_archived));
  drawClass();
  $('#importsBox').hidden = !r.data.imports.length;
  $('#imports').innerHTML = r.data.imports.map(i => `<li><b>${esc(i.file_name)}</b>: ${plural(i.rows_added, 'student', 'students')} added,
    ${i.rows_skipped} skipped, by ${esc(i.by || 'an admin')} on ${when(i.created_at)}</li>`).join('');
}
function drawClass() {
  const f = $('#filterBox').value.trim().toLowerCase();
  const shown = cls.students.filter(s => !f || [s.full_name, s.email, s.student_number].some(v => (v || '').toLowerCase().includes(f)));
  $('#classList').innerHTML = shown.length ? shown.map(s => `<tr>
      <td class="pick"><input type="checkbox" class="pickOne" value="${s.id}" aria-label="Select ${esc(s.full_name)}"></td>
      <td><b>${esc(s.full_name)}</b>${s.is_active ? '' : ' <span class="badge off">Switched off</span>'}</td>
      <td>${esc(s.email)}</td><td>${esc(s.student_number || '')}</td>
      <td>${when(s.enrolled_at)}${s.enrolled_by ? `<br><span class="hint">by ${esc(s.enrolled_by)}</span>` : ''}</td></tr>`).join('')
    : `<tr><td colspan="5">${cls.students.length ? 'No one in this class matches.' : 'No students in this class yet. Press Add a student, or add many from a CSV file.'}</td></tr>`;
  $('#pickAll').checked = false; syncPicks();
}
function syncPicks() {
  const n = document.querySelectorAll('.pickOne:checked').length;
  $('#removeSel').disabled = n === 0;
  $('#removeSel').textContent = n ? `Remove ${plural(n, 'student', 'students')}` : 'Remove selected';
}

let findTimer;
async function findStudents() {
  const q = $('#findBox').value.trim();
  if (q.length < 2) { $('#found').innerHTML = ''; return; }
  const r = await api(`/api/admin/enrolments/find?course_id=${encodeURIComponent(courseId)}&q=${encodeURIComponent(q)}`);
  if (!r.ok) return show(r.data.error || 'The search didn’t work. Please try again.');
  $('#found').innerHTML = r.data.students.length ? r.data.students.map(s => `<li><span><b>${esc(s.full_name)}</b> · ${esc(s.email)}${s.student_number ? ` · ${esc(s.student_number)}` : ''}</span>
      <button type="button" class="quiet" data-enrol="${s.id}" data-name="${esc(s.full_name)}">Add</button></li>`).join('')
    : '<li class="hint">No matching students who aren’t already in this class.</li>';
}

// Reads the CSV into rows of { email, student_number }. Works with or without a heading row.
function csvToRows(text) {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const head = rows[0].map(h => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  let ei = head.findIndex(h => h === 'email' || h === 'e_mail' || h === 'email_address');
  let ni = head.findIndex(h => ['student_number', 'student_no', 'student_id', 'studentnumber', 'number', 'id'].includes(h));
  let body = rows.slice(1);
  if (ei < 0 && ni < 0) { // No heading row: guess from the first row.
    body = rows;
    ei = rows[0].findIndex(c => c.includes('@'));
    if (ei < 0) ni = 0;
  }
  return body.map(r => ({ email: ei >= 0 ? (r[ei] || '').trim() : '', student_number: ni >= 0 ? (r[ni] || '').trim() : '' }));
}

const csvState = { rows: [], name: '' };
async function checkCsv(file) {
  show('');
  if (file.size > 1024 * 1024) return show('That file is too big. A class list should be under 1 MB.');
  csvState.rows = csvToRows(await file.text()); csvState.name = file.name;
  if (!csvState.rows.length) return show('That file looks empty. Please check it and try again.');
  if (csvState.rows.length > 2000) return show('Please use at most 2,000 rows in one file.');
  const r = await api('/api/admin/enrolments/import', { course_id: courseId, file_name: file.name, rows: csvState.rows, save: false });
  if (!r.ok) return show(r.data.error || 'The file couldn’t be checked. Please try again.');
  drawCsv(r.data, false);
}
function drawCsv(d, saved) {
  const s = d.summary;
  $('#csvCheck').hidden = false;
  $('#csvSummary').innerHTML = saved
    ? `<b>Done.</b> ${plural(s.add, 'student was', 'students were')} added. ${s.already ? `${s.already} already in the class. ` : ''}${s.skip ? `${s.skip} skipped (see the reasons below).` : ''}`
    : `<b>Checked ${plural(s.total, 'row', 'rows')}.</b> ${plural(s.add, 'student', 'students')} will be added. ${s.already ? `${s.already} already in the class. ` : ''}${s.skip ? `${s.skip} will be skipped (see the reasons below).` : ''}`;
  const order = { skip: 0, add: 1, already: 2 };
  const rows = [...d.results].sort((a, b) => order[a.status] - order[b.status] || a.n - b.n);
  $('#csvRows').innerHTML = rows.map(x => `<tr><td>${x.n}</td><td>${esc(x.email)}</td><td>${esc(x.student_number)}</td><td>${esc(x.name)}</td>
      <td class="${x.status === 'skip' ? 'bad' : ''}">${esc(x.message)}</td></tr>`).join('');
  $('#csvSave').hidden = saved || !s.add;
  $('#csvSave').textContent = `Add ${plural(s.add, 'student', 'students')}`;
  $('#csvCancel').textContent = saved ? 'Close' : 'Cancel';
}

function initClass() {
  $('#openAddOne').addEventListener('click', () => { $('#addOne').hidden = !$('#addOne').hidden; $('#csvBox').hidden = true; if (!$('#addOne').hidden) $('#findBox').focus(); });
  $('#openCsv').addEventListener('click', () => { $('#csvBox').hidden = !$('#csvBox').hidden; $('#addOne').hidden = true; });
  $('#findBox').addEventListener('input', () => { clearTimeout(findTimer); findTimer = setTimeout(findStudents, 250); });
  $('#found').addEventListener('click', async e => {
    const b = e.target.closest('button[data-enrol]'); if (!b) return;
    b.disabled = true;
    const r = await api('/api/admin/enrolments', { course_id: courseId, student_id: b.dataset.enrol });
    if (!r.ok) { b.disabled = false; return show(r.data.error || 'That didn’t work. Please try again.'); }
    show(`${b.dataset.name} is now in ${cls.course.code}.`, true);
    await loadClass(); findStudents();
  });
  $('#csvTemplate').addEventListener('click', () => download('class-list-template.csv', toCsv([['email', 'student_number'], ['student@example.com', 'S1234567']])));
  $('#csvFile').addEventListener('change', e => { const f = e.target.files[0]; if (f) checkCsv(f); });
  $('#csvCancel').addEventListener('click', () => { $('#csvCheck').hidden = true; $('#csvFile').value = ''; $('#csvBox').hidden = true; });
  $('#csvSave').addEventListener('click', async () => {
    $('#csvSave').disabled = true;
    const r = await api('/api/admin/enrolments/import', { course_id: courseId, file_name: csvState.name, rows: csvState.rows, save: true });
    $('#csvSave').disabled = false;
    if (!r.ok) return show(r.data.error || 'That didn’t work. Please try again.');
    drawCsv(r.data, true); $('#csvFile').value = '';
    show(`${plural(r.data.summary.add, 'student', 'students')} added to ${cls.course.code}.`, true);
    loadClass();
  });
  $('#downloadList').addEventListener('click', () => download(`${cls.course?.code || 'class'}-class-list.csv`,
    toCsv([['full_name', 'email', 'student_number', 'added'], ...cls.students.map(s => [s.full_name, s.email, s.student_number || '', new Date(s.enrolled_at).toISOString().slice(0, 10)])])));
  $('#filterBox').addEventListener('input', drawClass);
  $('#pickAll').addEventListener('change', e => { document.querySelectorAll('.pickOne').forEach(c => (c.checked = e.target.checked)); syncPicks(); });
  $('#classList').addEventListener('change', e => { if (e.target.classList.contains('pickOne')) syncPicks(); });
  $('#removeSel').addEventListener('click', async () => {
    const ids = [...document.querySelectorAll('.pickOne:checked')].map(c => c.value);
    if (!ids.length) return;
    if (!confirm(`Remove ${plural(ids.length, 'student', 'students')} from ${cls.course.code}? They stop seeing this course. Their accounts stay, and you can add them back.`)) return;
    $('#removeSel').disabled = true;
    const r = await api('/api/admin/enrolments/remove', { course_id: courseId, student_ids: ids });
    if (!r.ok) { syncPicks(); return show(r.data.error || 'That didn’t work. Please try again.'); }
    show(`${plural(r.data.removed, 'student', 'students')} removed from ${cls.course.code}.`, true);
    loadClass();
  });
  loadClass();
}

// ---------- Files and links ----------
const EXT_TYPES = {
  pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  txt: 'text/plain', csv: 'text/csv', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  zip: 'application/zip', mp4: 'video/mp4', mp3: 'audio/mpeg',
};
const typeOf = file => {
  const byExt = EXT_TYPES[(file.name.split('.').pop() || '').toLowerCase()];
  return mat.types[file.type] ? file.type : byExt || file.type || '';
};
const safeName = n => (n.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+/, '').slice(-120) || 'file');
const kindLabel = m => (m.link_url ? 'Link' : mat.types[m.content_type] || 'File');

async function loadFiles() {
  const r = await api('/api/admin/materials?course_id=' + encodeURIComponent(courseId));
  if (!r.ok) return show(r.data.error || 'Couldn’t load the files. Please try again.');
  Object.assign(mat, { list: r.data.materials, ready: r.data.storage_ready, max: r.data.max_bytes, types: r.data.types });
  $('#nFiles').textContent = mat.list.length;
  $('#noStorage').hidden = mat.ready;
  if (!mat.ready) { $('#addFile').elements.kind.value = 'link'; syncKind(); }
  $('#addFile').querySelector('input[value=file]').disabled = !mat.ready;
  $('#fileList').innerHTML = mat.list.length ? mat.list.map(m => `<li>
      <div class="cardtop"><div>
        <div class="code"><span class="kind">${esc(kindLabel(m))}</span> ${esc(m.title)}</div>
        <div class="meta">${m.link_url ? esc(m.link_url) : `${esc(m.file_name || '')} · ${sizeText(m.file_size)}`} · added ${when(m.created_at)}${m.uploaded_by ? ` by ${esc(m.uploaded_by)}` : ''}</div>
        ${m.description ? `<p class="desc">${esc(m.description)}</p>` : ''}
        <div>${m.is_published ? '<span class="badge on">Students can see it</span>' : '<span class="badge off">Hidden from students</span>'}</div>
      </div>
      <div class="rowacts">
        ${m.link_url ? `<a class="button quiet" href="${esc(m.link_url)}" target="_blank" rel="noopener noreferrer">Open</a>`
                     : `<a class="button quiet" href="/api/files/open?panel=admin&id=${m.id}" target="_blank" rel="noopener">Open</a>`}
        <button type="button" class="quiet" data-file="edit" data-id="${m.id}">Edit</button>
        <button type="button" class="quiet" data-file="toggle" data-id="${m.id}">${m.is_published ? 'Hide' : 'Show'}</button>
        <button type="button" class="quiet" data-file="remove" data-id="${m.id}">Remove</button>
      </div></div></li>`).join('')
    : '<li>No files or links yet. Add the first one above.</li>';
}
function syncKind() {
  const f = $('#addFile'), link = f.elements.kind.value === 'link';
  f.querySelector('.forFile').hidden = link; f.querySelector('.forLink').hidden = !link;
}

async function addMaterial(e) {
  e.preventDefault();
  const f = e.target, link = f.elements.kind.value === 'link';
  const body = { course_id: courseId, title: f.elements.title.value.trim(), description: f.elements.description.value.trim(), is_published: f.elements.is_published.checked };
  const file = f.elements.file.files[0];
  if (link) {
    body.link_url = f.elements.link_url.value.trim();
    if (!/^https?:\/\/\S+\.\S+$/i.test(body.link_url)) return dlgMsg(f, 'Please enter a full web address that starts with https://');
  } else {
    if (!file) return dlgMsg(f, 'Please choose a file.');
    if (file.size > mat.max) return dlgMsg(f, `That file is ${sizeText(file.size)}. The limit is ${sizeText(mat.max)}.`);
    if (!mat.types[typeOf(file)]) return dlgMsg(f, 'That type of file can’t be added. Please use PDF, Word, PowerPoint, Excel, images, text, zip, MP4 or MP3.');
  }
  if (!body.title) body.title = file ? file.name.replace(/\.[^.]+$/, '') : '';
  if (!body.title) return dlgMsg(f, 'Please give it a title.');
  dlgMsg(f, ''); busy(f, true);
  try {
    if (!link) {
      $('#upProgress').hidden = false; $('#upProgress progress').value = 0; $('#upText').textContent = `Uploading ${file.name}…`;
      const blob = await window.EduFlexUpload.uploadPresigned(`courses/${courseId}/${crypto.randomUUID()}/${safeName(file.name)}`, file, {
        access: 'private', handleUploadUrl: '/api/admin/materials/upload', clientPayload: JSON.stringify({ course_id: courseId }),
        contentType: typeOf(file), onUploadProgress: p => { $('#upProgress progress').value = p.percentage; $('#upText').textContent = `Uploading ${file.name}… ${Math.round(p.percentage)}%`; },
      });
      Object.assign(body, { pathname: blob.pathname, file_name: file.name });
    }
    const r = await api('/api/admin/materials', body);
    if (!r.ok) throw new Error(r.data.error);
    f.reset(); syncKind();
    show(`“${body.title}” is added to ${cls.course?.code || 'the course'}${body.is_published ? ' and students can see it now' : ', hidden from students for now'}.`, true);
    loadFiles();
  } catch (err) {
    dlgMsg(f, err?.message && !/fetch|network|token/i.test(err.message) ? err.message : 'The upload didn’t work. Please check your internet connection and try again.');
  } finally {
    busy(f, false); $('#upProgress').hidden = true;
  }
}

function initFiles() {
  const f = $('#addFile');
  f.querySelectorAll('input[name=kind]').forEach(r => r.addEventListener('change', syncKind));
  f.addEventListener('submit', addMaterial);
  const dlg = $('#fileDlg'), ef = $('#fileForm'); wireDialog(dlg);
  ef.addEventListener('submit', async e => {
    e.preventDefault();
    const body = { id: ef.elements.id.value, title: ef.elements.title.value.trim(), description: ef.elements.description.value.trim(), is_published: ef.elements.is_published.checked };
    if (!body.title) return dlgMsg(ef, 'Please give it a title.');
    busy(ef, true); const r = await api('/api/admin/materials/update', body); busy(ef, false);
    if (!r.ok) return dlgMsg(ef, r.data.error || 'That didn’t work. Please try again.');
    dlg.close(); show('Saved.', true); loadFiles();
  });
  $('#fileList').addEventListener('click', async e => {
    const b = e.target.closest('button[data-file]'); if (!b) return;
    const m = mat.list.find(x => x.id === b.dataset.id); if (!m) return;
    const act = b.dataset.file;
    if (act === 'edit') {
      ef.elements.id.value = m.id; ef.elements.title.value = m.title; ef.elements.description.value = m.description || ''; ef.elements.is_published.checked = m.is_published;
      dlgMsg(ef, ''); $('#fileT').textContent = `Edit “${m.title}”`; return dlg.showModal();
    }
    let r;
    b.disabled = true;
    if (act === 'toggle') {
      r = await api('/api/admin/materials/update', { id: m.id, title: m.title, description: m.description, is_published: !m.is_published });
      if (r.ok) show(m.is_published ? `“${m.title}” is hidden from students.` : `Students can see “${m.title}” now.`, true);
    } else if (act === 'remove') {
      if (!confirm(`Remove “${m.title}” from ${cls.course?.code || 'this course'}? ${m.link_url ? '' : 'The file is deleted and '}students won’t see it any more. This can’t be undone.`)) { b.disabled = false; return; }
      r = await api('/api/admin/materials/remove', { id: m.id });
      if (r.ok) show(`“${m.title}” is removed.`, true);
    }
    if (r && !r.ok) { b.disabled = false; return show(r.data.error || 'That didn’t work. Please try again.'); }
    loadFiles();
  });
  loadFiles();
}

(async () => {
  if (!courseId) { location.href = '/admin/courses.html'; return; }
  const d = await requireSignIn(['home']); if (!d) return;
  wireTabs(); initClass(); initFiles();
})();
