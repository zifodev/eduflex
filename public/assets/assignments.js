// EduFlex step 7: assignments. Lists on the course pages, the assignment page (students hand in a link,
// tutors mark), and the editor for tutors and the admin. Uses helpers from app.js ($, api, esc, show, panel, requireSignIn, signOut).
// Everything is inside this function so its names can't clash with the other scripts.
(() => {
  const page = document.body.dataset.page;
  const params = new URLSearchParams(location.search);
  const isAdmin = panel === 'admin';
  const P = 'panel=' + panel;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const root = isAdmin ? '/admin/' : '/';
  const courseUrl = id => (isAdmin ? `/admin/course.html?id=${encodeURIComponent(id)}#assignments` : `/course.html?id=${encodeURIComponent(id)}`);
  const editUrl = (courseId, id) => `${root}assignment-edit.html?course=${encodeURIComponent(courseId)}${id ? `&id=${encodeURIComponent(id)}` : ''}`;
  const viewUrl = id => `${root}assignment.html?id=${encodeURIComponent(id)}`;
  const fullDate = t => new Date(t).toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  const shortDate = t => new Date(t).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const num = v => (v == null ? '' : String(Number(v)));

  // "Due in 3 days", "Due today, 5:00 pm", "Was due 2 days ago".
  function dueText(t) {
    const day = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
    const g = Math.round((day(t) - day(Date.now())) / 864e5), ms = new Date(t) - Date.now();
    const time = new Date(t).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
    if (ms < 0) return { text: g === 0 ? `Was due today, ${time}` : `Was due ${plural(-g, 'day', 'days')} ago`, cls: 'late' };
    if (g === 0) return { text: `Due today, ${time}`, cls: 'soon' };
    if (g === 1) return { text: `Due tomorrow, ${time}`, cls: 'soon' };
    if (g < 7) return { text: `Due in ${g} days`, cls: g <= 3 ? 'soon' : '' };
    return { text: `Due ${new Date(t).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })}`, cls: '' };
  }

  // Brief text: a blank line starts a new paragraph, lines starting with "- " become a bullet list,
  // **words** are bold and https links become clickable. Everything is escaped first, so nothing typed can run as code.
  function format(textIn) {
    const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/https:\/\/[^\s<]+[^\s<.,;:!?)'"]/g, u => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
    return String(textIn || '').replace(/\r/g, '').split(/\n\s*\n/).map(block => {
      const lines = block.split('\n').filter(l => l.trim());
      if (!lines.length) return '';
      if (lines.every(l => /^\s*[-•*]\s+/.test(l))) return `<ul>${lines.map(l => `<li>${inline(l.replace(/^\s*[-•*]\s+/, ''))}</li>`).join('')}</ul>`;
      return `<p>${lines.map(inline).join('<br>')}</p>`;
    }).join('');
  }
  // Shortens a long link for display, keeping the site name.
  const linkLabel = u => { try { const x = new URL(u); const s = x.hostname.replace(/^www\./, '') + x.pathname; return s.length > 60 ? s.slice(0, 57) + '…' : s; } catch { return u; } };
  const workLink = u => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(linkLabel(u))}</a>`;

  // ---------- Lists of assignments (course pages) ----------
  function studentState(a) {
    if (a.mark != null) return { label: `Marked: ${num(a.mark)} / ${a.total_points}`, cls: 'on' };
    if (a.handed_in_at) return { label: new Date(a.handed_in_at) > new Date(a.due_at) ? 'Handed in late' : 'Handed in', cls: new Date(a.handed_in_at) > new Date(a.due_at) ? 'warn' : 'on' };
    if (new Date(a.due_at) < Date.now()) return { label: 'Not handed in', cls: 'bad' };
    return { label: 'To do', cls: 'off' };
  }
  function listHtml(d) {
    if (!d.assignments.length) {
      return `<li class="empty">${d.staff ? 'No assignments yet. Use New assignment to set the first one.' : 'No assignments yet. Your tutor will add them here.'}</li>`;
    }
    return d.assignments.map(a => {
      const due = dueText(a.due_at);
      const when = `<span class="due ${due.cls}">${due.text}</span><span class="meta">${fullDate(a.due_at)} · ${plural(a.total_points, 'mark', 'marks')}</span>`;
      if (d.staff) {
        const live = a.status === 'published';
        const facts = live
          ? `${a.handed_in} of ${d.class_size} handed in · ${a.marked} marked${a.held ? ` · ${a.held} not released yet` : ''}`
          : 'Draft: students can’t see it yet';
        return `<li><div class="tmain">
            <div class="title">${esc(a.title)} <span class="badge ${live ? 'on' : 'off'}">${live ? 'Published' : 'Draft'}</span></div>
            <div class="awhen">${when}</div><div class="meta">${facts}</div></div>
          <div class="tacts"><a class="button secondary" href="${editUrl(d.course.id, a.id)}">Edit</a><a class="button" href="${viewUrl(a.id)}">${live ? 'Hand-ins and marking' : 'Open'}</a></div></li>`;
      }
      const st = studentState(a);
      const action = a.mark != null ? 'See feedback' : a.handed_in_at ? 'View' : 'Hand in';
      return `<li><div class="tmain">
          <div class="title">${esc(a.title)} <span class="badge ${st.cls}">${st.label}</span></div>
          <div class="awhen">${when}</div></div>
        <div class="tacts"><a class="button${action === 'Hand in' ? '' : ' secondary'}" href="${viewUrl(a.id)}" aria-label="${action}: ${esc(a.title)}">${action}</a></div></li>`;
    }).join('');
  }
  async function loadList(courseId, box, list, newBtn, count) {
    const r = await api(`/api/assignments?${P}&course_id=${encodeURIComponent(courseId)}`);
    if (!r.ok) { list.innerHTML = `<li class="empty">${esc(r.data.error || 'Assignments couldn’t load. Please refresh.')}</li>`; return; }
    if (box) box.hidden = false;
    if (count) count.textContent = r.data.assignments.length;
    if (newBtn && r.data.staff && !r.data.course.is_archived) { newBtn.hidden = false; newBtn.href = editUrl(courseId); }
    list.innerHTML = listHtml(r.data);
  }

  // ---------- One assignment: students hand in, staff mark ----------
  async function initView() {
    const me = await requireSignIn(['home']); if (!me) return;
    $('#signout').addEventListener('click', signOut);
    const id = params.get('id') || '';
    const r = await api(`/api/assignment?${P}&id=${encodeURIComponent(id)}`);
    if (!r.ok) { $('#t').textContent = 'Assignment not found'; return show(r.data.error || 'This assignment isn’t available to you.'); }
    const a = r.data.assignment;
    document.title = `${a.title} – EduFlex`;
    $('#back').href = courseUrl(a.course_id); $('#back').textContent = `← ${a.code}`;
    $('#t').textContent = a.title;
    $('#sub').textContent = `${a.code} – ${a.course_name}`;
    const due = dueText(a.due_at);
    $('#facts').innerHTML = `<div><span>Due</span><b>${fullDate(a.due_at)}</b><small class="due ${due.cls}">${due.text}</small></div>
      <div><span>Worth</span><b>${plural(a.total_points, 'mark', 'marks')}</b></div>`;
    $('#brief').innerHTML = a.brief ? format(a.brief) : '<p class="meta">No brief yet.</p>';
    $('#view').hidden = false;
    if (r.data.staff) return initMarking(a);
    initHandIn(a, r.data.submissions, r.data.mark);
  }

  function initHandIn(a, subs, mark) {
    const box = $('#handin');
    box.hidden = false;
    const draw = () => {
      const latest = subs[0];
      const late = latest && new Date(latest.submitted_at) > new Date(a.due_at);
      $('#handState').innerHTML = latest
        ? `<span class="badge ${late ? 'warn' : 'on'}">${late ? 'Handed in late' : 'Handed in'}</span> ${shortDate(latest.submitted_at)}: ${workLink(latest.url)}`
        : `<span class="badge ${new Date(a.due_at) < Date.now() ? 'bad' : 'off'}">Not handed in yet</span>`;
      $('#handBtn').textContent = latest ? 'Hand in a new link' : 'Hand in';
      $('#history').hidden = subs.length < 2;
      $('#historyList').innerHTML = subs.map((x, i) => `<li>${shortDate(x.submitted_at)}: ${workLink(x.url)}${i === 0 ? ' <span class="badge on">Counts</span>' : ''}</li>`).join('');
    };
    draw();
    if (a.is_archived) { $('#handForm').hidden = true; $('#handClosed').hidden = false; }
    if (mark) {
      $('#markBox').hidden = false;
      const pct = Math.round((100 * mark.mark) / a.total_points);
      $('#markBig').innerHTML = `<b>${num(mark.mark)}</b> / ${a.total_points} <small>${pct}%</small>`;
      $('#markWhen').textContent = `Marked ${shortDate(mark.marked_at)}`;
      $('#feedback').innerHTML = mark.feedback ? format(mark.feedback) : '<p class="meta">No written feedback.</p>';
    }
    const f = $('#handForm');
    f.addEventListener('submit', async e => {
      e.preventDefault(); show('');
      const link = f.elements.url.value.trim();
      if (!/^https:\/\/\S+\.\S+/i.test(link)) return show('Please paste the full link to your work. It starts with https://');
      if (subs.length && !confirm('Hand in this new link? Your tutor will mark the newest link. Your earlier links are kept.')) return;
      f.querySelector('button').disabled = true;
      const x = await api(`/api/assignment/submit?${P}`, { id: a.id, url: link });
      f.querySelector('button').disabled = false;
      if (!x.ok) return show(x.data.error || 'Your work didn’t hand in. Please try again.');
      subs.unshift(x.data); f.reset(); draw();
      show(x.data.late ? 'Handed in. It’s after the due time, so it shows as late.' : 'Handed in. Your tutor can see your link now.', true);
    });
  }

  function initMarking(a) {
    $('#staffBar').hidden = false;
    $('#editLink').href = editUrl(a.course_id, a.id);
    if (a.status !== 'published') $('#draftNote').hidden = false;
    $('#marking').hidden = false;
    let data;
    const rowFor = s => {
      const has = !!s.url;
      const hand = has
        ? `${workLink(s.url)}<br><small>${shortDate(s.submitted_at)}${s.times > 1 ? ` · handed in ${s.times} times` : ''}</small>
           ${s.late ? ' <span class="badge warn">Late</span>' : ''}${s.newer_than_mark ? ' <span class="badge warn">New link since marking</span>' : ''}`
        : '<span class="badge off">Not handed in</span>';
      const state = s.mark == null ? '' : s.released ? '<span class="badge on">Released</span>' : '<span class="badge off">Not released</span>';
      return `<tr data-s="${s.id}">
        <td><b>${esc(s.full_name)}</b>${s.student_number ? `<br><small>${esc(s.student_number)}</small>` : ''}</td>
        <td>${hand}</td>
        <td class="markcell"><label><span class="sr">Mark for ${esc(s.full_name)}</span>
            <input type="number" inputmode="decimal" min="0" max="${a.total_points}" step="0.01" value="${num(s.mark)}" data-f="mark"></label>
          <span class="outof">/ ${a.total_points}</span> ${state}</td>
        <td><label><span class="sr">Feedback for ${esc(s.full_name)}</span><textarea rows="2" maxlength="5000" data-f="feedback" placeholder="Feedback (optional)">${esc(s.feedback || '')}</textarea></label></td>
        <td><button type="button" class="secondary" data-save>Save</button><span class="saved" role="status"></span></td></tr>`;
    };
    async function load() {
      const r = await api(`/api/assignment/class?${P}&id=${encodeURIComponent(a.id)}`);
      if (!r.ok) { $('#markList').innerHTML = `<tr><td colspan="5">${esc(r.data.error || 'The class couldn’t load.')}</td></tr>`; return; }
      data = r.data;
      const st = data.students;
      const handed = st.filter(s => s.url).length, marked = st.filter(s => s.mark != null).length;
      const held = st.concat(data.left).filter(s => s.mark != null && !s.released).length;
      const late = st.filter(s => s.late).length;
      $('#classSum').innerHTML = st.length
        ? `<div><b>${handed}</b><span>of ${st.length} handed in</span></div><div><b>${late}</b><span>late</span></div>
           <div><b>${marked}</b><span>marked</span></div><div><b>${held}</b><span>not released yet</span></div>`
        : '';
      $('#release').hidden = !held;
      $('#release').textContent = `Release ${plural(held, 'mark', 'marks')} to students`;
      $('#hideAll').hidden = !st.concat(data.left).some(s => s.mark != null && s.released);
      $('#markList').innerHTML = st.length ? st.map(rowFor).join('') : '<tr><td colspan="5">No students are in this course yet.</td></tr>';
      $('#leftBox').hidden = !data.left.length;
      $('#leftList').innerHTML = data.left.map(s => `<li>${esc(s.full_name)}: ${num(s.mark)} / ${a.total_points}</li>`).join('');
    }
    $('#markList').addEventListener('click', async e => {
      const b = e.target.closest('button[data-save]'); if (!b) return;
      const tr = b.closest('tr'), sid = tr.dataset.s;
      const markIn = tr.querySelector('[data-f=mark]'), fb = tr.querySelector('[data-f=feedback]').value;
      const s = data.students.find(x => x.id === sid);
      if (markIn.value === '' && s.mark != null && !confirm(`Clear ${s.full_name}’s mark? Their feedback is removed too.`)) return;
      if (markIn.value === '' && s.mark == null) { show('Type a mark first.'); return markIn.focus(); }
      b.disabled = true; show('');
      const r = await api(`/api/assignment/mark?${P}`, { id: a.id, student_id: sid, mark: markIn.value, feedback: fb });
      b.disabled = false;
      if (!r.ok) { show(r.data.error || 'That mark didn’t save. Please try again.'); return markIn.focus(); }
      await load();
      const again = $(`#markList tr[data-s="${sid}"]`);
      again.querySelector('.saved').textContent = r.data.cleared ? 'Cleared' : 'Saved';
      again.querySelector('[data-f=mark]').focus();
    });
    // Enter in a mark box saves that row.
    $('#markList').addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.target.dataset.f === 'mark') { e.preventDefault(); e.target.closest('tr').querySelector('button[data-save]').click(); }
    });
    const release = async on => {
      const n = on ? $('#release').textContent.match(/\d+/)?.[0] : null;
      if (!confirm(on ? `Release ${n} ${n === '1' ? 'mark' : 'marks'}? Those students see their mark and feedback straight away.` : 'Hide every mark for this assignment from students? You can release them again later.')) return;
      const r = await api(`/api/assignment/release?${P}`, { id: a.id, released: on });
      if (!r.ok) return show(r.data.error || 'That didn’t work. Please try again.');
      show(on ? `${plural(r.data.changed, 'mark', 'marks')} released. Students can see them now.` : `${plural(r.data.changed, 'mark', 'marks')} hidden from students.`, true);
      load();
    };
    $('#release').addEventListener('click', () => release(true));
    $('#hideAll').addEventListener('click', () => release(false));
    $('#download').addEventListener('click', () => {
      if (!data) return;
      const cell = v => { const t = String(v ?? ''); return /[",\n]/.test(t) || /^[=+\-@]/.test(t) ? `"${(/^[=+\-@]/.test(t) ? "'" : '') + t.replace(/"/g, '""')}"` : t; };
      const rows = [['full_name', 'email', 'student_number', 'handed_in_at', 'late', 'link', 'mark', 'out_of', 'released', 'feedback']]
        .concat(data.students.map(s => [s.full_name, s.email, s.student_number, s.submitted_at ? new Date(s.submitted_at).toISOString() : '', s.late ? 'yes' : '', s.url || '', num(s.mark), a.total_points, s.mark == null ? '' : s.released ? 'yes' : 'no', s.feedback || '']));
      const blob = new Blob([rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob); link.download = `${a.code}-${a.title.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 40)}-marks.csv`;
      link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    });
    load();
  }

  // ---------- The editor (tutors and the admin) ----------
  // datetime-local boxes show the computer's own time, which for EduFlex is Sydney time.
  const toLocalInput = t => { const d = new Date(t); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  async function initEditor() {
    const me = await requireSignIn(['home']); if (!me) return;
    $('#signout').addEventListener('click', signOut);
    let id = params.get('id') || '';
    const courseId = params.get('course') || '';
    const form = $('#aform');
    let course, status = 'draft', dirty = false;
    if (id) {
      const r = await api(`/api/assignment?${P}&id=${encodeURIComponent(id)}`);
      if (!r.ok || !r.data.staff) { $('#t').textContent = 'Assignment not found'; return show(r.data.error || 'You can only edit assignments in courses you teach.'); }
      const a = r.data.assignment;
      status = a.status;
      form.elements.title.value = a.title; form.elements.brief.value = a.brief;
      form.elements.total_points.value = a.total_points; form.elements.due_at.value = toLocalInput(a.due_at);
      $('#t').textContent = 'Edit assignment';
      setCourse(a.course_id, a.code, a.course_name);
      $('#viewLink').hidden = false; $('#viewLink').href = viewUrl(a.id);
    } else {
      const r = await api(`/api/assignments?${P}&course_id=${encodeURIComponent(courseId)}`);
      if (!r.ok || !r.data.staff) { $('#t').textContent = 'Course not found'; return show(r.data.error || 'You can only set assignments for courses you teach.'); }
      setCourse(r.data.course.id, r.data.course.code, r.data.course.name);
      // A sensible start: due in two weeks at 11:59 pm.
      const d = new Date(Date.now() + 14 * 864e5); d.setHours(23, 59, 0, 0);
      form.elements.due_at.value = toLocalInput(d); form.elements.total_points.value = 100;
    }
    function setCourse(cid, code, name) {
      course = cid;
      $('#back').href = courseUrl(cid); $('#back').textContent = `← ${code}`;
      $('#sub').textContent = `${code} – ${name}`;
      document.title = `${id ? 'Edit' : 'New'} assignment – ${code}`;
    }
    const drawState = () => {
      const live = status === 'published';
      $('#state').textContent = live ? 'Published: students can see it' : 'Draft: only staff can see it';
      $('#state').className = `badge ${live ? 'on' : 'off'}`;
      $('#saveDraft').hidden = live; $('#publish').hidden = live;
      $('#saveLive').hidden = !live; $('#unpublish').hidden = !live; $('#remove').hidden = !id;
    };
    drawState();
    form.hidden = false;
    form.addEventListener('input', () => { dirty = true; });
    async function save(next) {
      show('');
      const f = form.elements;
      if (!f.due_at.value) return show('Please choose the due date and time.');
      if (next === 'draft' && status === 'published' && !confirm('Unpublish this assignment? Students won’t see it until you publish it again. Their hand-ins and marks are kept.')) return;
      const body = { id: id || undefined, course_id: course, title: f.title.value, brief: f.brief.value, total_points: Number(f.total_points.value), due_at: new Date(f.due_at.value).toISOString(), status: next };
      document.querySelectorAll('#bar button').forEach(b => (b.disabled = true));
      const r = await api(`/api/assignment/save?${P}`, body);
      document.querySelectorAll('#bar button').forEach(b => (b.disabled = false));
      if (!r.ok) return show(r.data.error || 'That didn’t save. Please try again.');
      const was = status; status = r.data.status; dirty = false;
      if (!id) { id = r.data.id; history.replaceState(null, '', editUrl(course, id)); $('#t').textContent = 'Edit assignment'; }
      $('#viewLink').hidden = false; $('#viewLink').href = viewUrl(id);
      drawState();
      show(status === 'published' && was !== 'published' ? 'Published. Students in this course can see it and hand in now.'
        : status === 'draft' && was === 'published' ? 'Unpublished. It’s a draft again and students can’t see it.'
        : status === 'published' ? 'Saved. Students see the changes straight away.' : 'Draft saved. Students can’t see it yet.', true);
    }
    $('#saveDraft').addEventListener('click', () => save('draft'));
    $('#publish').addEventListener('click', () => save('published'));
    $('#saveLive').addEventListener('click', () => save('published'));
    $('#unpublish').addEventListener('click', () => save('draft'));
    $('#remove').addEventListener('click', async () => {
      if (!confirm('Delete this assignment for good? Every student’s hand-in and mark for it are deleted too. This can’t be undone.')) return;
      const r = await api(`/api/assignment/remove?${P}`, { id });
      if (!r.ok) return show(r.data.error || 'That didn’t work. Please try again.');
      dirty = false; location.href = courseUrl(course);
    });
    window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
  }

  // ---------- Start ----------
  if (page === 'course') {
    const id = params.get('id') || '';
    if (!id) return;
    if (isAdmin) loadList(id, null, $('#asgList'), $('#newAsg'), $('#nAsgs'));
    else loadList(id, $('#asgBox'), $('#asgList'), $('#newAsg'));
  } else if (page === 'assignment') initView();
  else if (page === 'assignment-edit') initEditor();
})();
