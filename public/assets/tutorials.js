// EduFlex step 6: tutorials. Lists on the course pages, the step-by-step player for students,
// and the editor for tutors and the admin. Uses helpers from app.js ($, api, esc, show, panel, requireSignIn, signOut).
// Everything is inside this function so its names can't clash with the other scripts.
(() => {
  const page = document.body.dataset.page;
  const params = new URLSearchParams(location.search);
  const isAdmin = panel === 'admin';
  const P = 'panel=' + panel;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const courseUrl = id => (isAdmin ? `/admin/course.html?id=${encodeURIComponent(id)}#tutorials` : `/course.html?id=${encodeURIComponent(id)}`);
  const editUrl = (courseId, id) => `${isAdmin ? '/admin/' : '/'}tutorial-edit.html?course=${encodeURIComponent(courseId)}${id ? `&id=${encodeURIComponent(id)}` : ''}`;
  const playUrl = id => `/tutorial.html?id=${encodeURIComponent(id)}`;
  const shortDate = t => new Date(t).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

  // Tutorial text: a blank line starts a new paragraph, lines starting with "- " become a bullet list,
  // and **words** in double stars are shown in bold. Everything is escaped first, so nothing typed can run as code.
  function format(textIn) {
    const bold = s => s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    return String(textIn || '').replace(/\r/g, '').split(/\n\s*\n/).map(block => {
      const lines = block.split('\n').filter(l => l.trim());
      if (!lines.length) return '';
      if (lines.every(l => /^\s*[-•*]\s+/.test(l))) return `<ul>${lines.map(l => `<li>${bold(esc(l.replace(/^\s*[-•*]\s+/, '')))}</li>`).join('')}</ul>`;
      return `<p>${lines.map(l => bold(esc(l))).join('<br>')}</p>`;
    }).join('');
  }

  // One step's body, used by the student player and the editor's preview, so tutors see exactly what students see.
  function stepBody(st) {
    const media = [];
    if (st.video_url) media.push(`<div class="tvideo"><iframe src="${esc(st.video_url)}" title="Video: ${esc(st.title)}" loading="lazy"
      allow="accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`);
    if (st.image_url) media.push(`<img class="timage" src="${esc(st.image_url)}" alt="" loading="lazy" referrerpolicy="no-referrer">`);
    return `${st.content ? `<div class="tcontent">${format(st.content)}</div>` : ''}${media.join('')}`;
  }

  // ---------- Lists of tutorials (course pages) ----------
  function statusFor(t) {
    if (t.my_status === 'complete') return { label: 'Done', cls: 'on', action: 'Review' };
    if (t.my_status) return { label: `Step ${Math.min(t.my_step, t.steps)} of ${t.steps}`, cls: 'warn', action: 'Continue' };
    return { label: 'Not started', cls: 'off', action: 'Start' };
  }
  function listHtml(d) {
    if (!d.tutorials.length) {
      return `<li class="empty">${d.staff ? 'No tutorials yet. Use New tutorial to write the first one.' : 'No tutorials yet. Your tutor will add them here.'}</li>`;
    }
    let week;
    return d.tutorials.map(t => {
      const head = t.week_number !== week ? `<li class="weekhead" aria-hidden="true">${t.week_number ? `Week ${t.week_number}` : 'Other tutorials'}</li>` : '';
      week = t.week_number;
      const steps = plural(t.steps, 'step', 'steps');
      const week1 = t.week_number ? `Week ${t.week_number} · ` : '';
      if (d.staff) {
        const live = t.status === 'published';
        return `${head}<li><div class="tmain">
            <div class="title">${esc(t.title)} <span class="badge ${live ? 'on' : 'off'}">${live ? 'Published' : 'Draft'}</span></div>
            <div class="meta">${week1}${steps}${live ? ` · ${t.done} of ${d.class_size} finished${t.started ? `, ${t.started} working on it` : ''}` : ' · Students can’t see it yet'}</div>
            ${t.summary ? `<div class="meta">${esc(t.summary)}</div>` : ''}</div>
          <div class="tacts">${isAdmin ? '' : `<a class="button secondary" href="${playUrl(t.id)}">Preview</a>`}<a class="button" href="${editUrl(d.course.id, t.id)}">Edit</a></div></li>`;
      }
      const st = statusFor(t);
      return `${head}<li><div class="tmain">
          <div class="title">${esc(t.title)} <span class="badge ${st.cls}">${st.label}</span></div>
          <div class="meta">${week1}${steps}</div>
          ${t.summary ? `<div class="meta">${esc(t.summary)}</div>` : ''}</div>
        <div class="tacts"><a class="button${st.action === 'Review' ? ' secondary' : ''}" href="${playUrl(t.id)}" aria-label="${st.action} ${esc(t.title)}">${st.action}</a></div></li>`;
    }).join('');
  }
  async function loadList(courseId, box, list, newBtn, count) {
    const r = await api(`/api/tutorials?${P}&course_id=${encodeURIComponent(courseId)}`);
    if (!r.ok) { list.innerHTML = `<li class="empty">${esc(r.data.error || 'Tutorials couldn’t load. Please refresh.')}</li>`; return; }
    if (box) box.hidden = false;
    if (count) count.textContent = r.data.tutorials.length;
    if (newBtn && r.data.staff && !r.data.course.is_archived) { newBtn.hidden = false; newBtn.href = editUrl(courseId); }
    list.innerHTML = listHtml(r.data);
  }

  // ---------- The student player ----------
  async function initPlayer() {
    const me = await requireSignIn(['home']); if (!me) return;
    $('#signout').addEventListener('click', signOut);
    const id = params.get('id') || '';
    const r = await api(`/api/tutorial?${P}&id=${encodeURIComponent(id)}`);
    if (!r.ok) { $('#t').textContent = 'Tutorial not found'; return show(r.data.error || 'This tutorial isn’t available to you.'); }
    const { tutorial: t, steps, staff } = r.data;
    const answers = Object.fromEntries((r.data.answers || []).map(a => [a.step_id, a]));
    let progress = r.data.progress;
    document.title = `${t.title} – EduFlex`;
    $('#back').href = courseUrl(t.course_id); $('#back').textContent = `← ${t.code}`;
    $('#t').textContent = t.title;
    $('#sub').textContent = [t.code, t.week_number ? `Week ${t.week_number}` : '', plural(steps.length, 'step', 'steps')].filter(Boolean).join(' · ');
    if (t.summary) { $('#about').hidden = false; $('#about').textContent = t.summary; }
    if (staff) {
      $('#previewNote').hidden = false;
      $('#editLink').href = editUrl(t.course_id, t.id);
      if (t.status !== 'published') $('#previewNote').querySelector('b').textContent = 'Preview of a draft.';
    }
    if (!steps.length) { $('#player').hidden = true; return show('This tutorial has no steps yet.'); }
    $('#player').hidden = false;
    const player = mountPlayer($('#player'), steps, {
      staff, answers,
      start: progress?.status === 'complete' ? 1 : (progress?.last_step_position || 1),
      done: progress?.status === 'complete',
      onMove: async n => {
        if (staff) return;
        const p = await api(`/api/tutorial/progress?${P}`, { id: t.id, position: n });
        if (p.ok) progress = p.data; else show(p.data.error || 'Your place couldn’t be saved. Please check your connection.');
      },
      onFinish: async () => {
        if (staff) return true;
        const p = await api(`/api/tutorial/progress?${P}`, { id: t.id, complete: true });
        if (!p.ok) { show(p.data.error || 'That didn’t save. Please try again.'); return false; }
        progress = p.data; return true;
      },
      onAnswer: async (stepId, value) => {
        const a = await api(`/api/tutorial/answer?${P}`, { step_id: stepId, text: value });
        return a.ok ? a.data : { error: a.data.error || 'Your answer didn’t save. Please try again.' };
      },
      backHref: courseUrl(t.course_id),
    });
    if (progress?.status === 'complete') player.showDone(true);
  }

  // Draws the step-by-step player into a box. Used by the student page and by the editor's preview.
  function mountPlayer(root, steps, opt) {
    let at = Math.min(Math.max(1, opt.start || 1), steps.length);
    const answers = opt.answers || {};
    root.innerHTML = `
      <div class="tprog"><span class="bar" aria-hidden="true"><i></i></span><span class="stepof" aria-live="polite"></span></div>
      <ol class="tdots" aria-label="Steps"></ol>
      <article class="tstep" tabindex="-1" aria-labelledby="${root.id}-h"><p class="tkind"></p><h2 id="${root.id}-h"></h2><div class="tbody"></div>
        <div class="tactivity" hidden>
          <p class="tprompt"></p>
          <label><span class="sr">Your answer</span><textarea rows="5" maxlength="5000" placeholder="Write your answer here"></textarea></label>
          <div class="tsave"><button type="button" class="secondary save">Save my answer</button><span class="saved" role="status"></span></div>
        </div>
      </article>
      <div class="tnav"><button type="button" class="secondary prev">← Back</button><button type="button" class="next">Next →</button></div>
      <div class="tdone" hidden tabindex="-1">
        <p class="big">You finished this tutorial.</p>
        <p class="meta">You can look back over any step at any time.</p>
        <div class="actions"><button type="button" class="secondary again">Look through it again</button>${opt.backHref ? `<a class="button" href="${opt.backHref}">Back to the course</a>` : ''}</div>
      </div>`;
    const q = s => root.querySelector(s);
    const art = q('.tstep'), ta = q('textarea'), saved = q('.saved');
    q('.tdots').innerHTML = steps.map((st, i) => `<li><button type="button" data-n="${i + 1}" title="Step ${i + 1}: ${esc(st.title)}"><span class="sr">Step ${i + 1}: ${esc(st.title)}</span>${i + 1}</button></li>`).join('');
    const answered = st => st.step_type !== 'activity' || !!answers[st.id];
    if (opt.staff) { q('.save').disabled = true; ta.placeholder = 'Students write their answer here'; }

    function draw(focus) {
      const st = steps[at - 1];
      q('.tdone').hidden = true; art.hidden = false; q('.tnav').hidden = false; q('.tdots').hidden = false;
      q('.tprog i').style.width = `${Math.round((100 * at) / steps.length)}%`;
      q('.stepof').textContent = `Step ${at} of ${steps.length}`;
      q('.tkind').textContent = st.step_type === 'activity' ? 'Activity: your turn' : 'Lesson';
      q('.tkind').className = 'tkind ' + st.step_type;
      q('h2').textContent = st.title;
      q('.tbody').innerHTML = stepBody(st);
      const act = st.step_type === 'activity';
      q('.tactivity').hidden = !act;
      if (act) {
        q('.tprompt').innerHTML = format(st.activity_prompt);
        const a = answers[st.id];
        ta.value = a?.response_text || '';
        saved.textContent = opt.staff ? 'Preview: answers aren’t saved.' : a ? `Saved ${shortDate(a.submitted_at)}` : '';
      }
      root.querySelectorAll('.tdots button').forEach(b => {
        const n = Number(b.dataset.n);
        b.classList.toggle('here', n === at); b.classList.toggle('seen', answered(steps[n - 1]) && n < at);
        if (n === at) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
      });
      q('.prev').disabled = at === 1;
      q('.next').textContent = at === steps.length ? 'Finish tutorial ✓' : 'Next →';
      if (focus) art.focus();
    }
    function go(n) { at = Math.min(Math.max(1, n), steps.length); draw(true); opt.onMove?.(at); }
    function showDone(quiet) {
      art.hidden = true; q('.tnav').hidden = true; q('.tdots').hidden = true;
      q('.tprog i').style.width = '100%'; q('.stepof').textContent = `All ${steps.length} steps done`;
      q('.tdone').hidden = false; if (!quiet) q('.tdone').focus();
    }
    q('.prev').addEventListener('click', () => go(at - 1));
    q('.next').addEventListener('click', async () => {
      if (at < steps.length) return go(at + 1);
      const missing = steps.map((st, i) => ({ st, n: i + 1 })).filter(x => !answered(x.st));
      if (missing.length && !opt.staff) {
        show(`Before you finish, please save your answer for step ${missing.map(x => x.n).join(', ')}.`);
        return go(missing[0].n);
      }
      q('.next').disabled = true;
      const ok = await opt.onFinish?.();
      q('.next').disabled = false;
      if (ok !== false) { show(''); showDone(); }
    });
    q('.tdots').addEventListener('click', e => { const b = e.target.closest('button[data-n]'); if (b) go(Number(b.dataset.n)); });
    q('.again').addEventListener('click', () => go(1));
    ta.addEventListener('input', () => { if (!opt.staff) saved.textContent = 'Not saved yet'; });
    q('.save').addEventListener('click', async () => {
      const st = steps[at - 1];
      if (!ta.value.trim()) { saved.textContent = 'Please write your answer first.'; return ta.focus(); }
      q('.save').disabled = true; saved.textContent = 'Saving…';
      const out = await opt.onAnswer(st.id, ta.value);
      q('.save').disabled = false;
      if (out.error) { saved.textContent = out.error; return; }
      answers[st.id] = out; saved.textContent = `Saved ${shortDate(out.submitted_at)}`;
      draw(false);
    });
    draw(false);
    return { showDone };
  }

  // ---------- The editor (tutors and the admin) ----------
  async function initEditor() {
    const me = await requireSignIn(['home']); if (!me) return;
    $('#signout').addEventListener('click', signOut);
    const courseId = params.get('course') || '';
    let id = params.get('id') || '';
    let status = 'draft', dirty = false;
    let steps = [];
    let course = courseId;
    const form = $('#tform');
    for (let w = 1; w <= 24; w++) form.elements.week_number.insertAdjacentHTML('beforeend', `<option value="${w}">Week ${w}</option>`);

    if (id) {
      const r = await api(`/api/tutorial?${P}&id=${encodeURIComponent(id)}`);
      if (!r.ok || !r.data.staff) { $('#t').textContent = 'Tutorial not found'; form.hidden = true; return show(r.data.error || 'You can only edit tutorials in courses you teach.'); }
      const t = r.data.tutorial;
      status = t.status;
      form.elements.title.value = t.title; form.elements.summary.value = t.summary || '';
      form.elements.week_number.value = t.week_number || '';
      steps = r.data.steps.map(s => ({ ...s, video_url: s.video_url || '', image_url: s.image_url || '' }));
      $('#t').textContent = 'Edit tutorial';
      setCourse(t.course_id, t.code, t.course_name);
      $('#classBox').hidden = false; loadClass();
    } else {
      const r = await api(`/api/tutorials?${P}&course_id=${encodeURIComponent(courseId)}`);
      if (!r.ok || !r.data.staff) { $('#t').textContent = 'Course not found'; form.hidden = true; return show(r.data.error || 'You can only write tutorials for courses you teach.'); }
      setCourse(r.data.course.id, r.data.course.code, r.data.course.name);
      steps = [{ step_type: 'lesson', title: '', content: '', image_url: '', video_url: '' }];
    }
    function setCourse(cid, code, name) {
      course = cid;
      $('#back').href = courseUrl(cid); $('#back').textContent = `← ${code}`;
      $('#sub').textContent = `${code} – ${name}`;
      document.title = `${id ? 'Edit' : 'New'} tutorial – ${code}`;
    }
    form.hidden = false;

    // Keeps what is typed in each step card in the steps list.
    function readCards() {
      $('#steps').querySelectorAll('.stepcard').forEach((card, i) => {
        const st = steps[i];
        card.querySelectorAll('[data-f]').forEach(el => { st[el.dataset.f] = el.value; });
      });
    }
    function card(st, i) {
      const act = st.step_type === 'activity';
      const n = i + 1;
      return `<li class="stepcard ${st.step_type}" data-i="${i}">
        <div class="cardtop"><h3><span class="num">${n}</span> ${act ? 'Activity' : 'Lesson'}</h3>
          <div class="rowacts">
            <button type="button" class="quiet" data-act="up" ${i === 0 ? 'disabled' : ''} aria-label="Move step ${n} up">↑ Up</button>
            <button type="button" class="quiet" data-act="down" ${i === steps.length - 1 ? 'disabled' : ''} aria-label="Move step ${n} down">↓ Down</button>
            <button type="button" class="quiet" data-act="remove" aria-label="Remove step ${n}">Remove</button>
          </div></div>
        <label>Step title <input data-f="title" maxlength="200" value="${esc(st.title)}" placeholder="${act ? 'For example: Try it yourself' : 'For example: What is a database?'}"></label>
        ${act ? `<label>Question for students <span class="hint">Students write their answer in a box under this.</span>
          <textarea data-f="activity_prompt" rows="3" maxlength="2000">${esc(st.activity_prompt || '')}</textarea></label>` : ''}
        <label>${act ? 'Extra instructions (optional)' : 'What students read'} <span class="hint">Leave a blank line between paragraphs. Start a line with “- ” for a bullet point. Put **two stars** around words to make them bold.</span>
          <textarea data-f="content" rows="${act ? 3 : 7}" maxlength="20000">${esc(st.content || '')}</textarea></label>
        <details ${st.image_url || st.video_url ? 'open' : ''}><summary>Add a picture or a video (optional)</summary>
          <div class="mediafields">
            <label>Picture link <span class="hint">A web address starting with https:// that ends in a picture.</span><input data-f="image_url" type="url" maxlength="1000" value="${esc(st.image_url || '')}" placeholder="https://"></label>
            <label>Video link <span class="hint">Paste a YouTube or Vimeo address. It plays inside the step.</span><input data-f="video_url" type="url" maxlength="1000" value="${esc(st.video_url || '')}" placeholder="https://www.youtube.com/watch?v=…"></label>
          </div></details>
      </li>`;
    }
    function drawCards(focusIndex) {
      $('#steps').innerHTML = steps.map(card).join('');
      $('#nSteps').textContent = steps.length;
      if (focusIndex != null) $(`#steps .stepcard[data-i="${focusIndex}"] input[data-f="title"]`)?.focus();
      drawStatus();
    }
    function drawStatus() {
      const live = status === 'published';
      $('#state').className = 'badge ' + (live ? 'on' : 'off');
      $('#state').textContent = live ? 'Published: students can see it' : 'Draft: only staff can see it';
      $('#saveDraft').hidden = live; $('#publish').hidden = live;
      $('#saveLive').hidden = !live; $('#unpublish').hidden = !live;
      $('#remove').hidden = !id;
    }
    $('#steps').addEventListener('input', () => { dirty = true; });
    form.addEventListener('input', () => { dirty = true; });
    $('#steps').addEventListener('click', e => {
      const b = e.target.closest('button[data-act]'); if (!b) return;
      readCards();
      const i = Number(b.closest('.stepcard').dataset.i);
      const act = b.dataset.act;
      if (act === 'remove') {
        const st = steps[i];
        const warn = st.id && st.step_type === 'activity' ? ' Any answers students gave to it are deleted when you save.' : '';
        if ((st.title || st.content || st.activity_prompt) && !confirm(`Remove step ${i + 1}${st.title ? ` “${st.title}”` : ''}?${warn}`)) return;
        steps.splice(i, 1); dirty = true; drawCards();
        return $('#addLesson').focus();
      }
      const j = act === 'up' ? i - 1 : i + 1;
      if (j < 0 || j >= steps.length) return;
      [steps[i], steps[j]] = [steps[j], steps[i]]; dirty = true; drawCards();
      $(`#steps .stepcard[data-i="${j}"] button[data-act="${act}"]`)?.focus() || $(`#steps .stepcard[data-i="${j}"] button[data-act]:not([disabled])`)?.focus();
    });
    const add = type => {
      readCards();
      if (steps.length >= 40) return show('A tutorial can have up to 40 steps. Please split it into two tutorials.');
      steps.push({ step_type: type, title: '', content: '', activity_prompt: '', image_url: '', video_url: '' });
      dirty = true; drawCards(steps.length - 1);
    };
    $('#addLesson').addEventListener('click', () => add('lesson'));
    $('#addActivity').addEventListener('click', () => add('activity'));

    async function save(nextStatus) {
      readCards(); show('');
      const f = form.elements;
      const body = {
        id: id || undefined, course_id: course, title: f.title.value, summary: f.summary.value,
        week_number: f.week_number.value, status: nextStatus,
        steps: steps.map(s => ({ id: s.id, step_type: s.step_type, title: s.title, content: s.content, activity_prompt: s.activity_prompt, image_url: s.image_url, video_url: s.video_url })),
      };
      if (nextStatus === 'draft' && status === 'published' && !confirm('Unpublish this tutorial? Students won’t see it until you publish it again. Their progress and answers are kept.')) return;
      document.querySelectorAll('#bar button').forEach(b => (b.disabled = true));
      const r = await api(`/api/tutorial/save?${P}`, body);
      document.querySelectorAll('#bar button').forEach(b => (b.disabled = false));
      if (!r.ok) return show(r.data.error || 'That didn’t save. Please try again.');
      const was = status; status = r.data.status; dirty = false;
      if (!id) { id = r.data.id; history.replaceState(null, '', editUrl(course, id)); $('#t').textContent = 'Edit tutorial'; }
      // Reload so the steps carry their saved ids (needed to keep students' answers on the next save).
      const fresh = await api(`/api/tutorial?${P}&id=${encodeURIComponent(id)}`);
      if (fresh.ok) steps = fresh.data.steps.map(s => ({ ...s, video_url: s.video_url || '', image_url: s.image_url || '' }));
      drawCards();
      $('#classBox').hidden = false; loadClass();
      const msg = status === 'published' && was !== 'published' ? 'Published. Students in this course can see it now.'
        : status === 'draft' && was === 'published' ? 'Unpublished. It’s a draft again and students can’t see it.'
        : status === 'published' ? 'Saved. Students see the changes straight away.' : 'Draft saved. Students can’t see it yet.';
      show(msg, true);
    }
    $('#saveDraft').addEventListener('click', () => save('draft'));
    $('#publish').addEventListener('click', () => save('published'));
    $('#saveLive').addEventListener('click', () => save('published'));
    $('#unpublish').addEventListener('click', () => save('draft'));
    $('#remove').addEventListener('click', async () => {
      if (!confirm('Delete this tutorial for good? Its steps, and every student’s progress and answers for it, are deleted too. This can’t be undone.')) return;
      const r = await api(`/api/tutorial/remove?${P}`, { id });
      if (!r.ok) return show(r.data.error || 'That didn’t work. Please try again.');
      dirty = false; location.href = courseUrl(course);
    });
    $('#previewBtn').addEventListener('click', () => {
      readCards(); show('');
      const box = $('#preview');
      const shown = steps.filter(s => s.title.trim());
      if (!shown.length) return show('Give at least one step a title to see a preview.');
      box.hidden = false;
      mountPlayer($('#previewPlayer'), shown.map((s, i) => ({ ...s, id: s.id || 'new' + i, video_url: previewVideo(s.video_url), image_url: /^https:\/\//.test(s.image_url) ? s.image_url : '' })), { staff: true, answers: {}, start: 1 });
      $('#previewTitle').textContent = form.elements.title.value.trim() || 'Untitled tutorial';
      box.scrollIntoView({ behavior: 'smooth', block: 'start' }); box.focus({ preventScroll: true });
    });
    $('#closePreview').addEventListener('click', () => { $('#preview').hidden = true; $('#previewBtn').focus(); });
    window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
    drawCards();

    async function loadClass() {
      if (!id) return;
      const r = await api(`/api/tutorial/class?${P}&id=${encodeURIComponent(id)}`);
      if (!r.ok) { $('#classList').innerHTML = `<tr><td colspan="3">${esc(r.data.error || 'The class couldn’t load.')}</td></tr>`; return; }
      const d = r.data;
      const latest = {};
      d.answers.forEach(a => { (latest[a.student_id] ||= {})[a.step_id] = a; });
      const done = d.students.filter(s => s.status === 'complete').length;
      const going = d.students.filter(s => s.status && s.status !== 'complete').length;
      $('#classSum').textContent = d.students.length
        ? `${done} of ${d.students.length} finished, ${going} working on it, ${d.students.length - done - going} not started.`
        : 'No students are in this course yet.';
      $('#classList').innerHTML = d.students.length ? d.students.map(s => {
        const st = s.status === 'complete' ? `<span class="badge on">Done</span> <small>${shortDate(s.completed_at)}</small>`
          : s.status ? `<span class="badge warn">Step ${Math.min(s.last_step_position, d.steps)} of ${d.steps}</span>` : '<span class="badge off">Not started</span>';
        const mine = latest[s.id] || {};
        const ans = d.activities.length ? d.activities.map(a => mine[a.id]
          ? `<details><summary>Step ${a.position}: ${esc(a.title)}</summary><p class="answer">${esc(mine[a.id].response_text)}</p><small>${shortDate(mine[a.id].submitted_at)}</small></details>`
          : `<div class="meta">Step ${a.position}: no answer yet</div>`).join('') : '<span class="meta">No activities</span>';
        return `<tr><td>${esc(s.full_name)}${s.student_number ? `<br><small>${esc(s.student_number)}</small>` : ''}</td><td>${st}</td><td>${ans}</td></tr>`;
      }).join('') : '<tr><td colspan="3">No students yet.</td></tr>';
    }
  }

  // YouTube and Vimeo links shown in the preview the same way the server stores them.
  function previewVideo(v) {
    try {
      const u = new URL(v); const host = u.hostname.replace(/^(www\.|m\.)/, '');
      const yt = host === 'youtu.be' ? u.pathname.slice(1) : /youtube(-nocookie)?\.com$/.test(host) ? (u.searchParams.get('v') || (u.pathname.match(/^\/(?:embed|shorts|live)\/([^/?#]+)/) || [])[1]) : null;
      if (yt && /^[A-Za-z0-9_-]{11}$/.test(yt)) return `https://www.youtube-nocookie.com/embed/${yt}`;
      const vm = host === 'vimeo.com' ? u.pathname.match(/^\/(\d{5,12})(?:\/|$)/) : host === 'player.vimeo.com' ? u.pathname.match(/^\/video\/(\d{5,12})/) : null;
      if (vm) return `https://player.vimeo.com/video/${vm[1]}`;
    } catch { /* not a link yet */ }
    return '';
  }

  // ---------- Start ----------
  if (page === 'course') {
    const id = params.get('id') || '';
    if (!id) return;
    if (isAdmin) loadList(id, null, $('#tutList'), $('#newTut'), $('#nTuts'));
    else loadList(id, $('#tutBox'), $('#tutList'), $('#newTut'));
  } else if (page === 'tutorial') initPlayer();
  else if (page === 'tutorial-edit') initEditor();
})();
