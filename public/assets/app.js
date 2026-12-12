// Small helpers shared by every EduFlex page.
const $ = s => document.querySelector(s);
const panel = document.body.classList.contains('admin') ? 'admin' : 'site';
const base = panel === 'admin' ? '/admin/' : '/';
const pages = { 'change-password': base + 'change-password.html', 'set-up-code': '/admin/code.html', 'enter-code': '/admin/code.html', home: base + 'home.html' };

async function api(path, body) {
  const res = await fetch(path, body === undefined ? { credentials: 'same-origin' }
    : { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}
function show(msg, good = false) { const m = $('#msg'); m.textContent = msg || ''; m.classList.toggle('good', good); if (msg) m.focus(); }
function busy(form, on) { const b = form.querySelector('button[type=submit]'); b.disabled = on; }
function go(step) { location.href = pages[step] || base; }
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Step 9: things every page shares, added here so each page stays small.
(() => {
  if (!document.querySelector('link[rel=icon]')) { const l = document.createElement('link'); l.rel = 'icon'; l.type = 'image/svg+xml'; l.href = '/favicon.svg'; document.head.append(l); }
  const main = document.querySelector('main');
  if (main && !document.querySelector('.skip')) {
    main.id = main.id || 'main'; main.tabIndex = -1;
    const a = document.createElement('a'); a.className = 'skip'; a.href = '#' + main.id; a.textContent = 'Skip to main content'; document.body.prepend(a);
  }
  const nav = document.querySelector('header.top nav');
  if (panel === 'site' && nav && document.body.dataset.page !== 'help' && !nav.querySelector('a[href="/help.html"]')) {
    const h = document.createElement('a'); h.href = '/help.html'; h.textContent = 'Help';
    nav.insertBefore(h, nav.querySelector('a[href="/change-password.html"]') || nav.firstChild);
  }
})();

// Student and tutor pages: a portal-style top bar (Home, Dashboard, My courses, Calendar, Help), a bell showing
// how many things need doing soon, and an account menu with the person's initials.
(() => {
  const header = document.querySelector('body:not(.admin) header.top');
  if (panel !== 'site' || !header || !header.querySelector('#signout')) return;
  const p = location.pathname, h = location.hash;
  const item = (href, label, on) => `<a href="${href}"${on ? ' aria-current="page"' : ''}>${label}</a>`;
  header.classList.add('portalbar');
  header.innerHTML = `<a class="brand" href="/portal.html">EduFlex</a>
    <nav class="mnav" aria-label="Main menu">${item('/portal.html', 'Home', p === '/portal.html')}${item('/home.html', 'Dashboard', p === '/home.html' && !h)}${item('/home.html#cH', 'My courses', /course|tutorial|assignment|quiz|gradebook/.test(p))}${item('/home.html#calBox', 'Calendar', false)}${item('/help.html', 'Help', false)}${item('/privacy.html', 'Privacy', false)}</nav>
    <div class="tools">
      <a class="bell" href="/home.html#upH" aria-label="Things to do soon"><span aria-hidden="true">🔔</span><b class="badge" hidden></b></a>
      <div class="me"><button class="avatar mebtn" type="button" aria-haspopup="true" aria-expanded="false" aria-label="Your account"></button>
        <div class="memenu" hidden><p><b data-name></b><span class="merole"></span></p><a href="/change-password.html">Change password</a><a href="/privacy.html">Privacy</a><button id="signout" class="quiet" type="button">Sign out</button></div></div>
    </div>`;
  const btn = header.querySelector('.mebtn'), menu = header.querySelector('.memenu');
  const open = on => { menu.hidden = !on; btn.setAttribute('aria-expanded', String(on)); };
  btn.addEventListener('click', e => { e.stopPropagation(); open(menu.hidden); });
  document.addEventListener('click', e => { if (!menu.contains(e.target)) open(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) { open(false); btn.focus(); } });
  const fab = document.createElement('a'); fab.className = 'fabhelp'; fab.href = '/help.html'; fab.setAttribute('aria-label', 'Help'); fab.textContent = '?'; document.body.append(fab);
  window.portalData = api('/api/portal');
  window.portalData.then(r => {
    if (!r.ok) return;
    const n = r.data.due_soon, b = header.querySelector('.badge'), bell = header.querySelector('.bell');
    header.querySelector('.merole').textContent = r.data.role === 'tutor' ? 'Tutor' : 'Student';
    if (n > 0) { b.hidden = false; b.textContent = n > 99 ? '99+' : n; }
    bell.setAttribute('aria-label', r.data.role === 'tutor' ? `${n} hand-ins waiting to be marked` : `${n} things due in the next 7 days`);
    bell.title = bell.getAttribute('aria-label');
  });
})();

document.querySelectorAll('body:not(.admin) header.top nav a').forEach(a => {
  if (a.getAttribute('href') === location.pathname) a.setAttribute('aria-current', 'page');
});

// Admin panel: a left-hand menu on every signed-in admin page (the sign-in and code pages keep their plain top bar).
(() => {
  const nav = document.querySelector('body.admin header.top nav'); if (!nav) return;
  document.body.classList.add('shell');
  const link = (href, icon, label) => `<a href="${href}"><span class="mi" aria-hidden="true">${icon}</span>${label}</a>`;
  nav.setAttribute('aria-label', 'Admin menu');
  nav.innerHTML = `<p class="mg">Overview</p>${link('/admin/home.html', '🏠', 'Dashboard')}
    <p class="mg">People</p>${link('/admin/people.html?role=student', '🎓', 'Students')}${link('/admin/people.html?role=tutor', '🧑‍🏫', 'Tutors')}
    <p class="mg">Teaching</p>${link('/admin/courses.html', '📚', 'Courses')}${link('/admin/content.html?type=tutorial', '🧭', 'Tutorials')}${link('/admin/content.html?type=assignment', '📝', 'Assignments')}${link('/admin/content.html?type=quiz', '✅', 'Quizzes')}
    <p class="mg">Portal</p>${link('/admin/announcements.html', '📣', 'Announcements')}
    <p class="mg">Account</p>${link('/admin/sample.html', '🎭', 'Sample data')}${link('/admin/change-password.html', '🔑', 'Change password')}<button id="signout" class="quiet" type="button">Sign out</button>`;
  const here = location.pathname + location.search;
  nav.querySelectorAll('a').forEach(a => {
    const h = a.getAttribute('href'), hp = h.split('?')[0];
    const same = hp === location.pathname || (location.pathname === '/admin/' && hp === '/admin/home.html');
    const q = h.split('?')[1];
    if (same && (!q || here.includes(q) || (hp === '/admin/people.html' && !location.search && false))) a.setAttribute('aria-current', 'page');
  });
  if (location.pathname.startsWith('/admin/course.html') || /assignment|quiz|tutorial/.test(location.pathname)) {
    const k = location.pathname.includes('assignment') ? 'assignment' : location.pathname.includes('quiz') ? 'quiz' : location.pathname.includes('tutorial') ? 'tutorial' : '';
    const a = k ? nav.querySelector(`a[href*="type=${k}"]`) : nav.querySelector('a[href="/admin/courses.html"]');
    if (a) a.setAttribute('aria-current', 'page');
  }
})();

// Show/hide password buttons
document.querySelectorAll('.pw button').forEach(b => b.addEventListener('click', () => {
  const i = b.previousElementSibling; const hide = i.type === 'text';
  i.type = hide ? 'password' : 'text'; b.textContent = hide ? 'Show' : 'Hide';
  b.setAttribute('aria-pressed', String(!hide));
}));

async function signIn(e) {
  e.preventDefault(); const f = e.target; busy(f, true); show('');
  const r = await api('/api/auth/sign-in', { email: f.email.value, password: f.password.value, panel });
  busy(f, false);
  if (r.ok) return go(r.data.next);
  show(r.data.error || 'Something went wrong. Please try again.');
  if (r.data.go) { const a = document.createElement('a'); a.href = r.data.go; a.textContent = r.data.go === '/admin/' ? ' Go to the admin panel' : ' Go to EduFlex sign-in'; $('#msg').append(a); }
}

async function changePassword(e) {
  e.preventDefault(); const f = e.target; show('');
  if (f.next.value !== f.again.value) return show('The two new passwords don’t match.');
  busy(f, true);
  const r = await api('/api/auth/change-password', { panel, current: f.current.value, next: f.next.value });
  busy(f, false);
  if (r.ok) return go(r.data.next);
  show(r.data.error);
  if (r.status === 401 || r.status === 423) setTimeout(() => (location.href = base), 2500);
}

async function signOut() { await api('/api/auth/sign-out', { panel }); location.href = base; }

async function requireSignIn(expect) {
  const r = await api('/api/auth/me?panel=' + panel);
  if (!r.ok) { location.href = base; return null; }
  if (expect && !expect.includes(r.data.next)) { go(r.data.next); return null; }
  document.querySelectorAll('[data-name]').forEach(n => (n.textContent = r.data.me.name));
  document.querySelectorAll('.avatar').forEach(n => (n.textContent = r.data.me.name.split(' ').map(w => w[0]).slice(0, 2).join('')));
  return r.data;
}

// Step 5: the student or tutor dashboard on the home page. Its helpers stay inside so they can't clash with the admin scripts.
async function renderDashboard(me) {
  // Dates in plain words ("Due tomorrow", "Overdue by 2 days").
  const DAY = 864e5;
  const fullDate = t => new Date(t).toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const dayGap = t => { const a = new Date(); a.setHours(0, 0, 0, 0); const b = new Date(t); b.setHours(0, 0, 0, 0); return Math.round((b - a) / DAY); };
  function whenText(t, verb) {
    const ms = new Date(t) - Date.now(), g = dayGap(t);
    if (ms < 0) { const late = Math.max(1, -g); return { text: g === 0 ? `${verb} earlier today` : `Overdue by ${late} day${late === 1 ? '' : 's'}`, cls: 'late' }; }
    if (g === 0) return { text: `${verb} today, ${new Date(t).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' })}`, cls: 'soon' };
    if (g === 1) return { text: `${verb} tomorrow`, cls: 'soon' };
    if (g < 7) return { text: `${verb} in ${g} days`, cls: g <= 3 ? 'soon' : '' };
    return { text: `${verb} ${new Date(t).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })}`, cls: '' };
  }
  const KIND = { assignment: 'Assignment', quiz: 'Quiz', tutorial: 'Tutorial', file: 'New', mark: 'Marked', tomark: 'To mark', link: 'Link' };
  const courseHref = id => `/course.html?id=${encodeURIComponent(id)}`;
  const asgHref = id => `/assignment.html?id=${encodeURIComponent(id)}`;
  const row = (kind, cls, title, sub, when) => `<li><span class="kind ${cls}">${KIND[kind]}</span>
    <div class="what"><b>${title}</b><span>${sub}</span></div>${when || '<span></span>'}</li>`;
  const empty = text => `<li class="empty">${text}</li>`;
  const stat = (n, label, hot) => `<div class="stat${hot && n ? ' hot' : ''}"><b>${n}</b><span>${label}</span></div>`;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  $('#today').textContent = new Date().toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' });
  const r = await api('/api/dashboard');
  if (!r.ok) { if (r.data.go) location.href = r.data.go; $('#upcoming').innerHTML = empty(esc(r.data.error || 'Your home page couldn’t load. Please refresh.')); return; }
  const d = r.data, sum = d.summary;
  const upRow = u => {
    const w = u.kind === 'quiz' && u.opens_at && new Date(u.opens_at) > Date.now()
      ? { ...whenText(u.opens_at, 'Opens'), cls: '' } : whenText(u.at, u.kind === 'quiz' ? 'Closes' : 'Due');
    const sub = d.role === 'tutor' ? `${esc(u.code)} · ${u.done} of ${u.of} students ${u.kind === 'quiz' ? 'finished' : 'handed in'}` : esc(u.code);
    return row(u.kind, u.kind, `<a href="${u.kind === 'assignment' ? asgHref(u.id) : `/quiz.html?id=${encodeURIComponent(u.id)}`}">${esc(u.title)}</a>`, sub, `<span class="when ${w.cls}">${w.text}<small>${fullDate(u.at)}</small></span>`);
  };
  if (d.role === 'tutor') {
    $('#summary').innerHTML = stat(sum.courses, sum.courses === 1 ? 'course you teach' : 'courses you teach') + stat(sum.students, sum.students === 1 ? 'student' : 'students')
      + stat(sum.to_mark, 'waiting to be marked', true) + stat(sum.quizzes_open, sum.quizzes_open === 1 ? 'quiz open now' : 'quizzes open now');
    $('#attentionBox').hidden = false;
    const att = d.to_mark.map(a => row('tomark', 'mark', `<a href="${asgHref(a.id)}">${esc(a.title)}</a>`, `${esc(a.code)} · ${plural(a.waiting, 'submission', 'submissions')} waiting for a mark`, ''))
      .concat(d.drafts.map(x => row(x.kind, x.kind, `<a href="${courseHref(x.course_id)}">${esc(x.title)}</a>`, `${esc(x.code)} · Draft, students can’t see it yet`, '<span class="when"><span class="badge off">Draft</span></span>')));
    $('#attention').innerHTML = att.length ? att.join('') : empty('All caught up. Nothing is waiting for a mark and there are no drafts.');
    $('#upHint').textContent = 'Deadlines in the next two weeks in the courses you teach.';
    $('#upcoming').innerHTML = d.upcoming.length ? d.upcoming.map(upRow).join('') : empty('No deadlines in the next two weeks.');
    $('#courses').innerHTML = d.courses.length ? d.courses.map(c => `<li><a class="cardlink" href="${courseHref(c.id)}">
        <div class="code">${esc(c.code)} – ${esc(c.name)}</div><div class="meta">${esc(c.trimester)}</div>
        <div class="facts"><span><b>${c.class_size}</b> enrolled</span><span><b>${c.files}</b> ${c.files === 1 ? 'file or link' : 'files and links'}</span>
        <span><b>${c.tutorials_live}</b> tutorials live${c.tutorials_draft ? `, ${c.tutorials_draft} in draft` : ''}</span>
        <span>${c.next_due ? `Next deadline: <b>${esc(c.next_due.title)}</b>, ${whenText(c.next_due.due_at, 'due').text}` : 'No upcoming deadlines'}</span></div></a></li>`).join('')
      : '<li>You aren’t teaching any courses yet. Your administrator adds tutors to courses.</li>';
    return;
  }
  $('#summary').innerHTML = stat(sum.courses, sum.courses === 1 ? 'course' : 'courses') + stat(sum.due_this_week, 'due in the next 7 days', true) + stat(sum.new_files, sum.new_files === 1 ? 'new file this fortnight' : 'new files this fortnight');
  $('#upHint').textContent = 'Work you still need to do in the next two weeks, soonest first.';
  $('#upcoming').innerHTML = d.upcoming.length ? d.upcoming.map(upRow).join('') : empty('Nothing due in the next two weeks. Nice work.');
  $('#courses').innerHTML = d.courses.length ? d.courses.map(c => {
    const pct = c.tutorials ? Math.round((100 * c.tutorials_done) / c.tutorials) : 0;
    return `<li><a class="cardlink" href="${courseHref(c.id)}">
      <div class="code">${esc(c.code)} – ${esc(c.name)}</div>
      <div class="meta">${esc(c.trimester)}${c.tutors ? ` · Taught by ${esc(c.tutors)}` : ''}</div>
      ${c.tutorials ? `<div class="meter" aria-label="Tutorials finished: ${c.tutorials_done} of ${c.tutorials}"><span class="bar"><i style="width:${pct}%"></i></span><span>${c.tutorials_done} of ${c.tutorials} tutorials done</span></div>` : ''}
      <div class="facts"><span><b>${c.files}</b> ${c.files === 1 ? 'file or link' : 'files and links'}</span>
      <span>${c.next_due ? `Next: <b>${esc(c.next_due.title)}</b>, ${whenText(c.next_due.due_at, 'due').text}` : 'Nothing due right now'}</span></div></a></li>`;
  }).join('') : '<li>You aren’t in any courses yet. Your administrator adds you to courses.</li>';
  $('#filesBox').hidden = false;
  $('#newFiles').innerHTML = d.new_files.length ? d.new_files.map(f => row(f.link_url ? 'link' : 'file', 'file', `<a href="${courseHref(f.course_id)}">${esc(f.title)}</a>`, `${esc(f.code)} · added ${new Date(f.created_at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}`, '')).join('')
    : empty('No new files in the last two weeks.');
  $('#marksBox').hidden = false;
  $('#marks').innerHTML = d.marks.length ? d.marks.map(m => row('mark', 'mark', esc(m.title), esc(m.code), `<span class="when">${esc(m.mark)} / ${esc(m.total_points)}</span>`)).join('')
    : empty('No marks yet. When your tutor releases a mark, it shows here.');
}

const pageInit = {
  'sign-in': () => $('form').addEventListener('submit', signIn),
  'change-password': async () => { if (await requireSignIn(['change-password', 'home'])) $('form').addEventListener('submit', changePassword); },
  async 'code'() {
    const d = await requireSignIn(['set-up-code', 'enter-code']); if (!d) return;
    if (d.next === 'set-up-code') {
      $('#setup').hidden = false;
      const r = await api('/api/auth/code-setup', {});
      if (!r.ok) return show(r.data.error);
      $('#qr').innerHTML = r.data.qr; $('#key').textContent = r.data.key;
    } else $('#enter').hidden = false;
    $('form').addEventListener('submit', async e => {
      e.preventDefault(); const f = e.target; busy(f, true); show('');
      const r = await api('/api/auth/code-verify', { code: f.code.value });
      busy(f, false); f.code.value = '';
      if (r.ok) return go('home');
      show(r.data.error); if (r.data.go) setTimeout(() => (location.href = r.data.go), 2500);
    });
  },
  async home() {
    const d = await requireSignIn(['home']); if (!d) return;
    $('#role').textContent = { student: 'Student', instructor: 'Tutor', admin: 'Administrator' }[d.me.role];
    if (panel === 'admin') {
      // The dashboard script may still be loading on a fast connection, so wait for it if needed.
      const draw = () => window.renderAdminDashboard && window.renderAdminDashboard(d);
      if (window.renderAdminDashboard) draw(); else if (document.readyState === 'complete') setTimeout(draw); else addEventListener('load', draw, { once: true });
      $('#people').textContent = d.counts.people; $('#courseCount').textContent = d.counts.courses; $('#enrolments').textContent = d.counts.enrolments;
      $('#recent').innerHTML = d.recent.length ? d.recent.map(a => `<tr><td>${new Date(a.created_at).toLocaleString()}</td><td>${esc(a.actor || 'Set-up script')}</td><td>${esc(a.action)} in ${esc(a.target_table)}</td></tr>`).join('')
        : '<tr><td colspan="3">Nothing yet. Changes made in the admin panel will be listed here.</td></tr>';
    } else {
      await renderDashboard(d.me);
    }
    $('#signout').addEventListener('click', signOut);
  },
  // Step 4: one course, with its files and links (and the class list for its tutors).
  async course() {
    if (panel !== 'site') return; // the admin panel's course page has its own script
    const d = await requireSignIn(['home']); if (!d) return;
    $('#signout').addEventListener('click', signOut);
    const r = await api('/api/course?id=' + encodeURIComponent(new URLSearchParams(location.search).get('id') || ''));
    if (!r.ok) { $('#t').textContent = 'Course not found'; $('#materials').innerHTML = ''; return show(r.data.error || 'This course isn’t available to you.'); }
    const { course: c, tutors, materials, students, teaches } = r.data;
    document.title = `${c.code} – EduFlex`;
    $('#t').textContent = `${c.code} – ${c.name}`;
    $('#sub').textContent = `${c.trimester}${tutors.length ? ` · Taught by ${tutors.map(t => t.name).join(', ')}` : ''}`;
    if (c.description) { $('#about').hidden = false; $('#about').textContent = c.description; }
    const size = b => (b == null ? '' : b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1)} MB`);
    $('#materials').innerHTML = materials.length ? materials.map(m => `<li><div>
        <div class="title">${esc(m.title)}${teaches && !m.is_published ? ' <span class="badge off">Hidden from students</span>' : ''}</div>
        <div class="meta">${m.link_url ? 'Web link' : `${esc(m.file_name || 'File')} · ${size(m.file_size)}`}</div>
        ${m.description ? `<div class="meta">${esc(m.description)}</div>` : ''}</div>
        ${m.link_url ? `<a class="button" href="${esc(m.link_url)}" target="_blank" rel="noopener noreferrer">Open link</a>`
                     : `<a class="button" href="/api/files/open?panel=site&id=${m.id}" target="_blank" rel="noopener">Open file</a>`}</li>`).join('')
      : '<li>Nothing here yet. Your tutor or administrator will add files and links.</li>';
    if (students) {
      $('#classBox').hidden = false; $('#nClass').textContent = students.length;
      $('#classList').innerHTML = students.length ? students.map(s => `<tr><td>${esc(s.full_name)}</td><td>${esc(s.email)}</td><td>${esc(s.student_number || '')}</td></tr>`).join('')
        : '<tr><td colspan="3">No students yet.</td></tr>';
    }
  },
};
pageInit[document.body.dataset.page]?.();
