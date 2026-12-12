// EduFlex admin dashboard and the "all tutorials / assignments / quizzes" lists.
// Uses the small helpers in app.js ($, api, esc, requireSignIn, signOut).
(() => {
  const page = document.body.dataset.page;
  const KINDS = {
    tutorial: { one: 'tutorial', many: 'Tutorials', lead: 'Every tutorial in every course. Open one to edit it, or start a new one.', edit: (c, id) => `/admin/tutorial-edit.html?course=${encodeURIComponent(c)}${id ? `&id=${encodeURIComponent(id)}` : ''}` },
    assignment: { one: 'assignment', many: 'Assignments', lead: 'Every assignment in every course. Open one to see hand-ins and marks, or edit it.', edit: (c, id) => `/admin/assignment-edit.html?course=${encodeURIComponent(c)}${id ? `&id=${encodeURIComponent(id)}` : ''}`, view: id => `/admin/assignment.html?id=${encodeURIComponent(id)}` },
    quiz: { one: 'quiz', many: 'Quizzes', lead: 'Every quiz in every course. Open one to see results, or edit it.', edit: (c, id) => `/admin/quiz-edit.html?course=${encodeURIComponent(c)}${id ? `&id=${encodeURIComponent(id)}` : ''}`, view: id => `/admin/quiz.html?id=${encodeURIComponent(id)}` },
  };

  // A small dialog that asks "which course?" and then opens the editor for a new item.
  function setupMake(courses) {
    const dlg = $('#makeDlg'); if (!dlg) return () => {};
    const sel = $('#makeCourse'); let kind = 'tutorial';
    sel.innerHTML = courses.length ? courses.map(c => `<option value="${esc(c.id)}">${esc(c.code)} – ${esc(c.name)}</option>`).join('') : '<option value="">No courses yet</option>';
    $('#makeCancel').addEventListener('click', () => dlg.close());
    $('#makeForm').addEventListener('submit', e => { e.preventDefault(); if (sel.value) location.href = KINDS[kind].edit(sel.value); });
    return k => {
      kind = k; $('#makeT').textContent = `Which course is the new ${KINDS[k].one} for?`;
      if (!courses.length) { alert('Create a course first. Then you can add a ' + KINDS[k].one + ' to it.'); location.href = '/admin/courses.html?new=1'; return; }
      dlg.showModal();
    };
  }

  const fmt = t => new Date(t).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;

  // Builds a CSV file in the browser and downloads it. Cells that start with = + - @ get a ' in front so a spreadsheet won't run them as formulas.
  function downloadCsv(name, rows) {
    const cell = v => { let t = String(v ?? ''); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const blob = new Blob([rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  window.renderAdminDashboard = async function (d) {
    const r = await api('/api/admin/overview');
    if (!r.ok) { $('#attention').innerHTML = `<li class="bad">${esc(r.data.error || 'The dashboard numbers couldn’t load. Please refresh.')}</li>`; return; }
    const o = r.data, p = o.people, k = o.content;
    $('#kStudents').textContent = p.students; $('#kTutors').textContent = p.tutors; $('#courseCount').textContent = o.courses.active;
    $('#enrolments').textContent = o.enrolments; $('#kTut').textContent = k.tutorials_live; $('#kAsg').textContent = k.assignments_live; $('#kQuiz').textContent = k.quizzes_live;
    $('#people').textContent = p.students + p.tutors + p.admins;

    const open = setupMake(o.per_course);
    document.querySelectorAll('[data-make]').forEach(b => b.addEventListener('click', () => open(b.dataset.make)));

    // Needs attention: things the admin can fix in one click.
    const items = [];
    o.per_course.filter(c => !c.tutors).forEach(c => items.push(['warn', `<b>${esc(c.code)}</b> has no tutor yet`, `<a href="/admin/course.html?id=${encodeURIComponent(c.id)}">Open course</a>`]));
    o.per_course.filter(c => !c.students).forEach(c => items.push(['warn', `<b>${esc(c.code)}</b> has no students yet`, `<a href="/admin/course.html?id=${encodeURIComponent(c.id)}">Add students</a>`]));
    if (p.locked) items.push(['bad', `${plural(p.locked, 'account is', 'accounts are')} locked after wrong passwords`, '<a href="/admin/people.html?status=locked">Unlock</a>']);
    if (o.never_signed_in.n) items.push(['info', `${plural(o.never_signed_in.n, 'person has', 'people have')} never signed in`, '<a href="/admin/people.html">Check they got their password</a>']);
    const drafts = k.tutorials_draft + k.assignments_draft + k.quizzes_draft;
    if (drafts) items.push(['info', `${plural(drafts, 'draft is', 'drafts are')} hidden from students`, '<a href="/admin/content.html?type=tutorial">Review</a>']);
    if (!o.per_course.length) items.push(['warn', 'You have no courses yet', '<a href="/admin/courses.html?new=1">Create the first one</a>']);
    $('#attention').innerHTML = items.length ? items.map(([c, t, a]) => `<li class="${c}"><span>${t}</span>${a}</li>`).join('') : '<li class="ok"><span>All good. Nothing needs your attention.</span></li>';

    // Bars: students per course
    const max = Math.max(1, ...o.per_course.map(c => c.students));
    $('#courseBars').innerHTML = o.per_course.length ? o.per_course.map(c => `<a class="bar" href="/admin/course.html?id=${encodeURIComponent(c.id)}"><span class="bl">${esc(c.code)}</span><span class="bt"><i style="width:${Math.round(100 * c.students / max)}%"></i></span><span class="bn">${c.students}</span></a>`).join('') : '<p class="hint">No courses yet.</p>';

    // Donut: people by role
    const parts = [['Students', p.students, '#1f9d8a'], ['Tutors', p.tutors, '#e0a02b'], ['Admins', p.admins, '#4b5b8f']];
    const tot = parts.reduce((a, x) => a + x[1], 0) || 1; let acc = 0;
    $('#donut').style.background = `conic-gradient(${parts.map(([, n, col]) => { const s = acc; acc += 100 * n / tot; return `${col} ${s}% ${acc}%`; }).join(',')})`;
    $('#donut').innerHTML = `<span><b>${tot === 1 && !p.students && !p.tutors && !p.admins ? 0 : parts.reduce((a, x) => a + x[1], 0)}</b>people</span>`;
    $('#donutKey').innerHTML = parts.map(([l, n, col]) => `<li><i style="background:${col}"></i>${l} <b>${n}</b></li>`).join('') + (p.off ? `<li class="soft">${p.off} switched off</li>` : '');

    // Sparkline-style bars: admin changes per day
    const mx = Math.max(1, ...o.activity.map(a => a.n));
    $('#spark').innerHTML = o.activity.map(a => `<i title="${a.day}: ${a.n}" style="height:${Math.max(4, Math.round(100 * a.n / mx))}%"></i>`).join('');
    const sum = o.activity.reduce((a, x) => a + x.n, 0); $('#sparkNote').textContent = sum ? `${plural(sum, 'change', 'changes')} in the last 14 days.` : 'No changes in the last 14 days.';

    // Coverage table
    $('#coverage').innerHTML = o.per_course.length ? o.per_course.map(c => `<tr><td><a href="/admin/course.html?id=${encodeURIComponent(c.id)}">${esc(c.code)}</a> <span class="soft">${esc(c.name)}</span></td><td>${c.students}</td><td class="${c.tutors ? '' : 'bad'}">${c.tutors}</td><td>${c.tutorials}</td><td>${c.assignments}</td><td>${c.quizzes}</td></tr>`).join('') : '<tr><td colspan="6">No courses yet.</td></tr>';
    $('#courseCsv').onclick = () => downloadCsv('eduflex-courses.csv', [['Code', 'Name', 'Trimester', 'Students', 'Tutors', 'Tutorials', 'Assignments', 'Quizzes'], ...o.per_course.map(c => [c.code, c.name, c.trimester, c.students, c.tutors, c.tutorials, c.assignments, c.quizzes])]);

    // Students who may need help
    const risk = o.at_risk || [];
    $('#kRisk').textContent = risk.length;
    $('#risk').innerHTML = risk.length ? risk.slice(0, 8).map(r => `<tr><td><b>${esc(r.full_name)}</b><br><span class="soft">${esc(r.student_number || r.email)}</span></td><td class="${r.missed ? 'bad' : ''}">${r.missed}</td><td class="${r.quiz_pct != null && r.quiz_pct < 50 ? 'bad' : ''}">${r.quiz_pct == null ? '–' : r.quiz_pct + '%'}</td></tr>`).join('')
      + (risk.length > 8 ? `<tr><td colspan="3" class="soft">and ${risk.length - 8} more. Download the CSV for the full list.</td></tr>` : '')
      : '<tr><td colspan="3">Nobody right now. Everyone is keeping up.</td></tr>';
    $('#riskCsv').onclick = () => downloadCsv('eduflex-students-needing-help.csv', [['Name', 'Email', 'Student number', 'Missed deadlines', 'Quiz average %'], ...risk.map(r => [r.full_name, r.email, r.student_number || '', r.missed, r.quiz_pct ?? ''])]);
    if (risk.length) items.push(['warn', `${plural(risk.length, 'student may', 'students may')} need help`, '<a href="#riskH">See who</a>']);
    $('#attention').innerHTML = items.length ? items.map(([c, t, a]) => `<li class="${c}"><span>${t}</span>${a}</li>`).join('') : '<li class="ok"><span>All good. Nothing needs your attention.</span></li>';

    // Due soon, with a hand-in progress bar
    const due = o.upcoming || [];
    $('#due').innerHTML = due.length ? due.map(u => {
      const pct = u.enrolled ? Math.round(100 * u.done / u.enrolled) : 0;
      return `<li><a href="${u.kind === 'quiz' ? '/admin/quiz.html?id=' : '/admin/assignment.html?id='}${encodeURIComponent(u.id)}"><span class="dt"><b>${new Date(u.at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}</b>${u.kind === 'quiz' ? 'Quiz' : 'Due'}</span>
        <span class="dm"><b>${esc(u.title)}</b><span class="soft">${esc(u.code)} · ${u.done} of ${u.enrolled} done</span><span class="bt"><i style="width:${pct}%"></i></span></span></a></li>`;
    }).join('') : '<li class="soft">Nothing due in the next two weeks.</li>';

    // People signing in each day
    const lm = Math.max(1, ...(o.logins || []).map(a => a.n));
    $('#logins').innerHTML = (o.logins || []).map(a => `<i title="${a.day}: ${a.n}" style="height:${Math.max(4, Math.round(100 * a.n / lm))}%"></i>`).join('');
    const today = (o.logins || []).at(-1)?.n || 0, peak = Math.max(0, ...(o.logins || []).map(a => a.n));
    $('#loginNote').textContent = `${plural(today, 'person', 'people')} signed in today. Busiest day: ${peak}.`;
  };

  // ----- the list pages: /admin/content.html?type=tutorial|assignment|quiz -----
  async function initContent() {
    const me = await requireSignIn(['home']); if (!me) return;
    $('#signout')?.addEventListener('click', signOut);
    const type = KINDS[new URLSearchParams(location.search).get('type')] ? new URLSearchParams(location.search).get('type') : 'tutorial', K = KINDS[type];
    document.title = `${K.many}: EduFlex admin`; $('#t').textContent = K.many; $('#lead').textContent = K.lead; $('#newBtn').textContent = `New ${K.one}`;
    const r = await api('/api/admin/content?type=' + type);
    if (!r.ok) { $('#cb').innerHTML = `<tr><td class="bad">${esc(r.data.error || 'This list couldn’t load. Please refresh.')}</td></tr>`; return; }
    const { courses, items } = r.data, byId = Object.fromEntries(courses.map(c => [c.id, c]));
    const open = setupMake(courses.filter(c => !c.is_archived)); $('#newBtn').addEventListener('click', () => open(type));
    const f = $('#cf'); f.elements.course.insertAdjacentHTML('beforeend', courses.map(c => `<option value="${esc(c.id)}">${esc(c.code)} – ${esc(c.name)}</option>`).join(''));
    $('#ch').innerHTML = `<tr><th>Title</th><th>Course</th><th>Status</th><th>${type === 'assignment' ? 'Due' : type === 'quiz' ? 'Closes' : 'Week'}</th><th><span class="sr">Actions</span></th></tr>`;
    function draw() {
      const q = f.elements.q.value.trim().toLowerCase(), cs = f.elements.course.value, st = f.elements.status.value;
      const rows = items.filter(i => (!cs || i.course_id === cs) && (!st || i.status === st) && (!q || i.title.toLowerCase().includes(q)));
      $('#cb').innerHTML = rows.length ? rows.map(i => {
        const c = byId[i.course_id] || { code: '?' }, live = i.status === 'published';
        const when = type === 'tutorial' ? (i.extra_n ? `Week ${i.extra_n}` : '–') : (i.when_at ? fmt(i.when_at) : '–');
        return `<tr><td><b>${esc(i.title)}</b></td><td>${esc(c.code)}</td><td><span class="badge ${live ? 'on' : 'off'}">${live ? 'Live' : 'Draft'}</span></td><td>${when}</td>
          <td class="rowacts">${K.view ? `<a class="button quiet" href="${K.view(i.id)}">${type === 'quiz' ? 'Results' : 'Marking'}</a>` : ''}<a class="button quiet" href="${K.edit(i.course_id, i.id)}">Edit</a></td></tr>`;
      }).join('') : `<tr><td colspan="5">${items.length ? 'Nothing matches those filters.' : `No ${K.many.toLowerCase()} yet. Press “New ${K.one}” to make the first one.`}</td></tr>`;
    }
    f.addEventListener('input', draw); f.addEventListener('submit', e => e.preventDefault()); draw();
  }
  if (page === 'content') initContent();
})();
