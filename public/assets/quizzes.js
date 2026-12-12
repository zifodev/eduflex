// EduFlex step 8: quizzes and the gradebook. Lists on the course pages, the quiz page (students take it one
// question at a time; tutors see results), the quiz editor, and the gradebook.
// Uses helpers from app.js ($, api, esc, show, panel, requireSignIn, signOut).
// Everything is inside this function so its names can't clash with the other scripts.
(() => {
  const page = document.body.dataset.page;
  const params = new URLSearchParams(location.search);
  const isAdmin = panel === 'admin';
  const P = 'panel=' + panel;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const root = isAdmin ? '/admin/' : '/';
  const courseUrl = id => (isAdmin ? `/admin/course.html?id=${encodeURIComponent(id)}#quizzes` : `/course.html?id=${encodeURIComponent(id)}`);
  const editUrl = (courseId, id) => `${root}quiz-edit.html?course=${encodeURIComponent(courseId)}${id ? `&id=${encodeURIComponent(id)}` : ''}`;
  const viewUrl = id => `${root}quiz.html?id=${encodeURIComponent(id)}`;
  const gradeUrl = id => `${root}gradebook.html?course=${encodeURIComponent(id)}`;
  const fullDate = t => new Date(t).toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const LETTERS = 'ABCD';
  const pct = (got, of) => (of ? Math.round((100 * got) / of) : 0);
  const num = v => (v == null ? '' : String(Number(v)));
  const minutes = m => (m ? plural(m, 'minute', 'minutes') : 'No time limit');
  const timeTaken = (a, b) => { const s = Math.max(0, Math.round((new Date(b) - new Date(a)) / 1000)); return s < 60 ? `${s} sec` : `${Math.floor(s / 60)} min ${s % 60 ? `${s % 60} sec` : ''}`.trim(); };
  let skew = 0; // the server's clock minus this computer's clock, so timers are right even if the computer's clock isn't
  const now = () => Date.now() + skew;
  const setClock = serverNow => { if (serverNow) skew = new Date(serverNow) - Date.now(); };
  // Text with line breaks kept; everything is escaped so nothing typed can run as code.
  const lines = t => esc(t).replace(/\n/g, '<br>');

  // "Opens tomorrow", "Open now, closes in 3 days", "Closed".
  function windowText(z) {
    const o = new Date(z.opens_at), c = new Date(z.closes_at), t = now();
    const day = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
    const gap = d => Math.round((day(d) - day(t)) / 864e5);
    const time = d => new Date(d).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
    const rel = (d, verb) => { const g = gap(d); return g === 0 ? `${verb} today, ${time(d)}` : g === 1 ? `${verb} tomorrow, ${time(d)}` : g < 7 ? `${verb} in ${g} days` : `${verb} ${new Date(d).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })}`; };
    if (o > t) return { state: 'upcoming', text: rel(o, 'Opens'), cls: '' };
    if (c <= t) return { state: 'closed', text: 'Closed', cls: 'late' };
    const g = gap(c);
    return { state: 'open', text: `Open now · ${rel(c, 'closes')}`, cls: g <= 1 ? 'soon' : 'open' };
  }

  // ---------- Lists of quizzes (course pages) ----------
  function studentBadge(z, w) {
    if (z.running) return { label: 'Started, not finished', cls: 'warn' };
    if (z.tries) return { label: `Done: ${z.score} / ${z.max_score}`, cls: 'on' };
    if (w.state === 'closed') return { label: 'Missed', cls: 'bad' };
    if (w.state === 'upcoming') return { label: 'Not open yet', cls: 'off' };
    return { label: 'To do', cls: 'off' };
  }
  function listHtml(d) {
    if (!d.quizzes.length) return `<li class="empty">${d.staff ? 'No quizzes yet. Use New quiz to write the first one.' : 'No quizzes yet. Your tutor will add them here.'}</li>`;
    return d.quizzes.map(z => {
      const w = windowText(z);
      const facts = `${d.staff ? `${plural(z.questions, 'question', 'questions')} · ` : ''}${minutes(z.time_limit_minutes)}`;
      const when = `<span class="due ${w.cls}">${w.text}</span><span class="meta">${fullDate(z.opens_at)} to ${fullDate(z.closes_at)} · ${facts}</span>`;
      if (d.staff) {
        const live = z.status === 'published';
        const sub = live ? `${z.finished} of ${d.class_size} finished${z.in_progress ? ` · ${z.in_progress} doing it now` : ''}${z.average != null ? ` · class average ${z.average}%` : ''}` : 'Draft: students can’t see it yet';
        return `<li><div class="tmain"><div class="title">${esc(z.title)} <span class="badge ${live ? 'on' : 'off'}">${live ? 'Published' : 'Draft'}</span></div>
            <div class="awhen">${when}</div><div class="meta">${sub}</div></div>
          <div class="tacts"><a class="button secondary" href="${editUrl(d.course.id, z.id)}">Edit</a><a class="button" href="${viewUrl(z.id)}">${live ? 'Results' : 'Preview'}</a></div></li>`;
      }
      const b = studentBadge(z, w);
      const canStart = w.state === 'open' && (z.running || !z.tries || z.retake);
      const action = z.running ? 'Carry on' : canStart ? (z.tries ? 'Try again' : 'Start quiz') : z.tries ? 'See result' : 'View';
      return `<li><div class="tmain"><div class="title">${esc(z.title)} <span class="badge ${b.cls}">${b.label}</span></div>
          <div class="awhen">${when}</div></div>
        <div class="tacts"><a class="button${canStart ? '' : ' secondary'}" href="${viewUrl(z.id)}" aria-label="${action}: ${esc(z.title)}">${action}</a></div></li>`;
    }).join('');
  }
  async function loadList(courseId, box, list, newBtn, count, gradeBtn) {
    const r = await api(`/api/quizzes?${P}&course_id=${encodeURIComponent(courseId)}`);
    if (!r.ok) { list.innerHTML = `<li class="empty">${esc(r.data.error || 'Quizzes couldn’t load. Please refresh.')}</li>`; return; }
    setClock(r.data.now);
    if (box) box.hidden = false;
    if (count) count.textContent = r.data.quizzes.length;
    if (newBtn && r.data.staff && !r.data.course.is_archived) { newBtn.hidden = false; newBtn.href = editUrl(courseId); }
    if (gradeBtn) { gradeBtn.hidden = false; gradeBtn.href = gradeUrl(courseId); gradeBtn.textContent = r.data.staff ? 'Gradebook' : 'My grades'; }
    list.innerHTML = listHtml(r.data);
  }

  // ---------- One quiz ----------
  async function initView() {
    const me = await requireSignIn(['home']); if (!me) return;
    $('#signout').addEventListener('click', signOut);
    const id = params.get('id') || '';
    const r = await api(`/api/quiz?${P}&id=${encodeURIComponent(id)}`);
    if (!r.ok) { $('#t').textContent = 'Quiz not found'; return show(r.data.error || 'This quiz isn’t available to you.'); }
    setClock(r.data.now);
    const z = r.data.quiz;
    document.title = `${z.title} – EduFlex`;
    $('#back').href = courseUrl(z.course_id); $('#back').textContent = `← ${z.code}`;
    $('#t').textContent = z.title;
    $('#sub').textContent = `${z.code} – ${z.course_name}`;
    if (r.data.staff) return initResults(z, r.data);
    initTake(z, r.data);
  }

  // ----- Students: intro, one question at a time, check answers, score -----
  function initTake(z, d) {
    let attempts = d.attempts, retake = d.retake, run = null, at = 0, timer = null, saving = Promise.resolve(), finishing = false;
    const box = $('#take'); box.hidden = false;
    const stage = $('#stage');
    const focusStage = () => { stage.focus({ preventScroll: true }); stage.scrollIntoView({ block: 'start', behavior: 'smooth' }); };

    function best() { return attempts.reduce((x, y) => (!x || y.score / (y.max_score || 1) > x.score / (x.max_score || 1) ? y : x), null); }
    function intro() {
      stopTimer();
      const w = windowText(z), b = best();
      const canStart = w.state === 'open' && !z.is_archived && (!attempts.length || retake);
      const chips = [
        z.questions ? `<li><b>${z.questions}</b><span>${z.questions === 1 ? 'question' : 'questions'}</span></li>` : '',
        `<li><b>${z.time_limit_minutes ? z.time_limit_minutes : '∞'}</b><span>${z.time_limit_minutes ? 'minutes' : 'no time limit'}</span></li>`,
        `<li><b>${attempts.length && !retake ? 0 : 1}</b><span>${!attempts.length ? 'try' : retake ? 'try left' : 'tries left'}</span></li>`,
        `<li><b class="small">${new Date(z.closes_at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })}</b><span>closes ${new Date(z.closes_at).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' })}</span></li>`,
      ].join('');
      let main;
      if (b) {
        main = `<div class="qscore" role="group" aria-label="Your score">${ring(b.score, b.max_score)}
            <div><p class="big">You scored ${b.score} out of ${b.max_score}</p>
            <p>${attempts.length > 1 ? `That’s your best of ${attempts.length} tries. ` : ''}Finished ${fullDate(b.submitted_at)}.</p>
            <p class="hint">${w.state === 'closed' ? 'The right answers are below.' : `You’ll see the right answers here after the quiz closes on ${fullDate(z.closes_at)}.`}</p></div></div>`;
        if (canStart) main += `<div class="qgo"><p><b>Your tutor has let you try again.</b> Your best score counts.</p><button type="button" class="qstart" id="go">Try again</button></div>`;
      } else if (w.state === 'upcoming') {
        main = `<div class="qwait"><p class="big">This quiz opens ${fullDate(z.opens_at)}.</p><p>Come back then. You’ll have until ${fullDate(z.closes_at)} to do it.</p></div>`;
      } else if (w.state === 'closed') {
        main = `<div class="qwait"><p class="big">This quiz closed ${fullDate(z.closes_at)}.</p><p>You didn’t do it before it closed. If you think this is wrong, please talk to your tutor.</p></div>`;
      } else if (z.is_archived) {
        main = '<div class="qwait"><p class="big">This course is archived, so its quizzes are closed.</p></div>';
      } else {
        main = `<ol class="qhow">
            <li><b>Pick one answer</b> for each question. You can go back and change answers before you finish.</li>
            <li><b>Your answers save as you go</b>, so nothing is lost if the page closes. Open the quiz again to carry on.</li>
            <li><b>Press Finish</b> when you’re done to see your score straight away.</li></ol>
          ${z.time_limit_minutes ? `<p class="qwarn">You have <b>${minutes(z.time_limit_minutes)}</b>. The timer starts when you press Start and keeps going if you leave the page. When time is up, your saved answers are handed in for you.</p>` : ''}
          <div class="qgo"><button type="button" class="qstart" id="go">Start quiz</button><span class="hint">${attempts.length ? 'Your best score counts.' : 'You get one try.'}</span></div>`;
      }
      stage.innerHTML = `<div class="qintro">${z.instructions ? `<div class="qinstr"><h2>Instructions</h2><p>${lines(z.instructions)}</p></div>` : ''}
          <ul class="qchips" aria-label="About this quiz">${chips}</ul>${main}</div>`;
      $('#go')?.addEventListener('click', start);
      drawReview();
    }

    async function start() {
      const btn = $('#go'); btn.disabled = true; show('');
      const x = await api(`/api/quiz/start?${P}`, { id: z.id });
      if (!x.ok) { btn.disabled = false; return show(x.data.error || 'The quiz didn’t start. Please try again.'); }
      setClock(x.data.running.now);
      begin(x.data.running);
    }

    function begin(running) {
      run = running; finishing = false;
      at = Math.max(0, run.questions.findIndex(q => !run.answers[q.id]));
      if (at === -1 || at >= run.questions.length) at = 0;
      $('#reviewBox').hidden = true;
      startTimer();
      question();
    }

    // The bar at the top while a quiz is running: where you are, time left, and whether answers are saved.
    function topBar(label, done) {
      const answered = run.questions.filter(q => run.answers[q.id]).length;
      return `<div class="qbar">
          <div class="qwhere"><b>${label}</b><span>${answered} of ${run.questions.length} answered</span></div>
          ${run.limited ? '<div class="qtimer" id="timer" role="timer" aria-live="off"></div>' : ''}
          <div class="qsave" id="saveState" role="status">${done ? '' : 'Answers save as you go'}</div>
          <div class="qprog" aria-hidden="true"><i style="width:${pct(answered, run.questions.length)}%"></i></div></div>
        <ol class="qdots" aria-label="Jump to a question">${run.questions.map((q, i) => `<li><button type="button" data-go="${i}"
            class="${run.answers[q.id] ? 'done' : ''}${i === at && !done ? ' here' : ''}" aria-label="Question ${i + 1}${run.answers[q.id] ? ', answered' : ', not answered'}"
            ${i === at && !done ? 'aria-current="step"' : ''}>${i + 1}</button></li>`).join('')}
          <li><button type="button" data-go="check" class="check${done ? ' here' : ''}">Check and finish</button></li></ol>`;
    }
    function question() {
      const q = run.questions[at], last = at === run.questions.length - 1;
      stage.innerHTML = `${topBar(`Question ${at + 1} of ${run.questions.length}`)}
        <fieldset class="qcard" id="qcard">
          <legend><span class="qnum">Question ${at + 1}</span><span class="qprompt">${lines(q.prompt)}</span></legend>
          <p class="hint">Choose one answer.</p>
          <div class="qopts">${q.options.map((o, i) => `<label class="qopt"><input type="radio" name="opt" value="${o.id}" ${run.answers[q.id] === o.id ? 'checked' : ''}>
              <span class="letter" aria-hidden="true">${LETTERS[i]}</span><span class="otext">${esc(o.text)}</span></label>`).join('')}</div>
          ${run.answers[q.id] ? '<button type="button" class="quiet clear" id="clearAns">Clear my answer</button>' : ''}
        </fieldset>
        <div class="tnav"><button type="button" class="secondary" id="prev" ${at === 0 ? 'disabled' : ''}>← Back</button>
          <button type="button" class="next" id="next">${last ? 'Check answers →' : 'Next →'}</button></div>`;
      wireBar();
      tick();
      stage.querySelectorAll('input[name=opt]').forEach(i => i.addEventListener('change', () => pick(q.id, i.value)));
      $('#clearAns')?.addEventListener('click', () => pick(q.id, null));
      $('#prev').addEventListener('click', () => { at -= 1; question(); focusStage(); });
      $('#next').addEventListener('click', () => { if (last) check(); else { at += 1; question(); focusStage(); } });
    }
    function wireBar() {
      stage.querySelectorAll('[data-go]').forEach(b => b.addEventListener('click', () => {
        if (b.dataset.go === 'check') return check();
        at = Number(b.dataset.go); question(); focusStage();
      }));
    }

    // Saves one answer straight away. Saves run one after another so they arrive in order.
    function pick(qid, optionId) {
      run.answers[qid] = optionId;
      const q = run.questions[at];
      if (q && q.id === qid) {
        const scroll = window.scrollY;
        question(); window.scrollTo(0, scroll);
        stage.querySelector(optionId ? 'input[name=opt]:checked' : 'input[name=opt]')?.focus();
      }
      const st = () => $('#saveState');
      if (st()) st().textContent = 'Saving…';
      saving = saving.then(async () => {
        const x = await api(`/api/quiz/answer?${P}`, { attempt_id: run.id, question_id: qid, option_id: optionId });
        if (st()) { st().textContent = x.ok ? 'Saved' : 'Not saved'; st().classList.toggle('bad', !x.ok); }
        if (!x.ok) show(`${x.data.error || 'That answer didn’t save.'} Check your internet and pick the answer again.`);
        return x.ok;
      });
    }

    function check() {
      const missing = run.questions.map((q, i) => (run.answers[q.id] ? null : i + 1)).filter(Boolean);
      stage.innerHTML = `${topBar('Check your answers', true)}
        <div class="qcheck">
          <h2>${missing.length ? `You haven’t answered ${plural(missing.length, 'question', 'questions')}` : 'You’ve answered every question'}</h2>
          <p>${missing.length ? `Question${missing.length === 1 ? '' : 's'} ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} blank. A blank answer gets no mark.` : 'Press a number to look at a question again, or finish now.'}</p>
          <ul class="qlist">${run.questions.map((q, i) => {
            const o = q.options.findIndex(x => x.id === run.answers[q.id]);
            return `<li><button type="button" class="quiet" data-go="${i}">${i + 1}. ${esc(q.prompt.length > 90 ? q.prompt.slice(0, 87) + '…' : q.prompt)}</button>
              ${o >= 0 ? `<span class="badge on">${LETTERS[o]}: ${esc(q.options[o].text.length > 40 ? q.options[o].text.slice(0, 37) + '…' : q.options[o].text)}</span>` : '<span class="badge warn">Not answered</span>'}</li>`;
          }).join('')}</ul>
          <div class="tnav"><button type="button" class="secondary" id="backQ">← Back to the questions</button><button type="button" class="qstart" id="finish">Finish and hand in</button></div>
        </div>`;
      wireBar(); tick();
      $('#backQ').addEventListener('click', () => { at = missing.length ? missing[0] - 1 : run.questions.length - 1; question(); focusStage(); });
      $('#finish').addEventListener('click', () => {
        if (missing.length && !confirm(`Hand in with ${plural(missing.length, 'question', 'questions')} not answered? You can’t change your answers after this.`)) return;
        if (!missing.length && !confirm('Hand in your answers? You can’t change them after this.')) return;
        finish(false);
      });
      focusStage();
    }

    async function finish(timeUp) {
      if (finishing) return; finishing = true;
      stopTimer();
      document.querySelectorAll('#stage button').forEach(b => (b.disabled = true));
      await saving;
      const x = await api(`/api/quiz/submit?${P}`, { attempt_id: run.id });
      if (!x.ok) { finishing = false; document.querySelectorAll('#stage button').forEach(b => (b.disabled = false)); return show(x.data.error || 'Your answers didn’t hand in. Please press Finish again.'); }
      // Load the quiz again so the score, tries and any review are up to date.
      const again = await api(`/api/quiz?${P}&id=${encodeURIComponent(z.id)}`);
      if (again.ok) { setClock(again.data.now); attempts = again.data.attempts; retake = again.data.retake; reviewData = again.data.review; }
      run = null;
      intro();
      show(timeUp ? `Time’s up. Your saved answers were handed in and you scored ${x.data.score} out of ${x.data.max_score}.` : `Handed in. You scored ${x.data.score} out of ${x.data.max_score}.`, true);
    }

    // The countdown. It goes amber with 2 minutes left and red with 1 minute left, and hands in at zero.
    function startTimer() {
      stopTimer();
      run.limited = !!z.time_limit_minutes || new Date(run.deadline) - now() < 36e5;
      timer = setInterval(tick, 1000);
    }
    function stopTimer() { if (timer) clearInterval(timer); timer = null; }
    let warned = false;
    function tick() {
      if (!run) return;
      const left = Math.max(0, Math.round((new Date(run.deadline) - now()) / 1000));
      const t = $('#timer');
      if (t) {
        const h = Math.floor(left / 3600), m = Math.floor((left % 3600) / 60), s = left % 60;
        t.innerHTML = `<span class="sr">Time left: </span>${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s).padStart(2, '0')}<small>left</small>`;
        t.className = `qtimer${left <= 60 ? ' red' : left <= 120 ? ' amber' : ''}`;
      }
      if (left <= 60 && !warned && left > 0) { warned = true; const st = $('#saveState'); if (st) st.textContent = 'One minute left'; }
      if (left === 0) finish(true);
    }

    let reviewData = d.review;
    function drawReview() {
      const rv = reviewData;
      $('#reviewBox').hidden = !rv;
      if (!rv) return;
      $('#reviewList').innerHTML = rv.questions.map((q, i) => {
        const ok = q.chosen && q.chosen === q.correct;
        return `<li class="${ok ? 'right' : 'wrong'}"><p class="qq"><span class="badge ${ok ? 'on' : 'bad'}">${ok ? 'Right' : q.chosen ? 'Wrong' : 'Not answered'}</span> <b>${i + 1}. ${lines(q.prompt)}</b></p>
          <ul class="ropts">${q.options.map((o, j) => `<li class="${o.id === q.correct ? 'correct' : ''}${o.id === q.chosen && o.id !== q.correct ? ' picked' : ''}">
            <span class="letter" aria-hidden="true">${LETTERS[j]}</span> ${esc(o.text)}${o.id === q.correct ? ' <b class="tag">Right answer</b>' : ''}${o.id === q.chosen ? ' <b class="tag">Your answer</b>' : ''}</li>`).join('')}</ul></li>`;
      }).join('');
    }

    window.addEventListener('beforeunload', e => { if (run && !finishing) { e.preventDefault(); e.returnValue = ''; } });
    if (d.running) begin(d.running); else intro();
  }

  // A score ring drawn with plain CSS.
  function ring(got, of) {
    const p = pct(got, of);
    return `<div class="ring ${p >= 50 ? 'pass' : 'low'}" style="--p:${p}" aria-label="${p} percent"><span><b>${p}%</b></span></div>`;
  }

  // ----- Staff: questions with the right answers, the class's results, and retakes -----
  function initResults(z, d) {
    $('#staffBar').hidden = false;
    $('#editLink').href = editUrl(z.course_id, z.id);
    $('#gradeLink').href = gradeUrl(z.course_id);
    if (z.status !== 'published') $('#draftNote').hidden = false;
    const w = windowText(z);
    $('#facts').hidden = false;
    $('#facts').innerHTML = `<div><span>Opens</span><b>${fullDate(z.opens_at)}</b></div><div><span>Closes</span><b>${fullDate(z.closes_at)}</b><small class="due ${w.cls}">${w.text}</small></div>
      <div><span>Questions</span><b>${d.questions.length}</b><small>1 mark each</small></div><div><span>Time limit</span><b>${minutes(z.time_limit_minutes)}</b></div>`;
    $('#answersBox').hidden = false;
    $('#answersList').innerHTML = d.questions.length ? d.questions.map(q => `<li><p class="qq"><b>${q.position}. ${lines(q.prompt)}</b></p><ul class="ropts">
        ${q.options.map((o, j) => `<li class="${o.id === q.correct_option_id ? 'correct' : ''}"><span class="letter" aria-hidden="true">${LETTERS[j]}</span> ${esc(o.text)}${o.id === q.correct_option_id ? ' <b class="tag">Right answer</b>' : ''}</li>`).join('')}</ul></li>`).join('')
      : '<li class="empty">No questions yet. Use Edit quiz to add them.</li>';
    $('#answersBox').querySelector('summary').textContent = `Questions and right answers (${d.questions.length})`;
    $('#results').hidden = false;
    let data;
    async function load() {
      const r = await api(`/api/quiz/class?${P}&id=${encodeURIComponent(z.id)}`);
      if (!r.ok) { $('#resultList').innerHTML = `<tr><td colspan="6">${esc(r.data.error || 'Results couldn’t load.')}</td></tr>`; return; }
      data = r.data;
      const st = data.students, done = st.filter(s => s.tries), now_ = st.filter(s => s.running_since);
      const avg = done.length ? Math.round(done.reduce((t, s) => t + pct(s.score, s.max_score), 0) / done.length) : null;
      $('#resultSum').innerHTML = st.length ? `<div><b>${done.length}</b><span>of ${st.length} finished</span></div><div><b>${now_.length}</b><span>doing it now</span></div>
        <div><b>${avg == null ? '–' : avg + '%'}</b><span>class average</span></div>` : '';
      $('#resultList').innerHTML = st.length ? st.map(s => {
        const state = s.running_since ? '<span class="badge warn">Doing it now</span>' : s.tries ? `<span class="badge on">Finished</span>` : w.state === 'closed' ? '<span class="badge bad">Missed</span>' : '<span class="badge off">Not started</span>';
        const can = s.tries && !s.running_since && !s.retake;
        return `<tr data-s="${s.id}"><td><b>${esc(s.full_name)}</b>${s.student_number ? `<br><small>${esc(s.student_number)}</small>` : ''}</td><td>${state}</td>
          <td>${s.tries ? `<b>${s.score} / ${s.max_score}</b> <small>${pct(s.score, s.max_score)}%</small>` : ''}</td>
          <td>${s.tries ? `${s.tries}${s.retake ? ' <span class="badge off">Can try again</span>' : ''}` : s.retake ? '<span class="badge off">Can try again</span>' : ''}</td>
          <td>${s.tries ? `${timeTaken(s.started_at, s.submitted_at)}<br><small>${fullDate(s.submitted_at)}</small>` : ''}</td>
          <td>${can ? '<button type="button" class="secondary" data-retake>Allow another try</button>' : ''}</td></tr>`;
      }).join('') : '<tr><td colspan="6">No students are in this course yet.</td></tr>';
      const answered = data.questions.some(q => q.answered);
      $('#statBox').hidden = !answered;
      $('#statList').innerHTML = data.questions.map(q => {
        const p = pct(q.right, q.answered);
        return `<li><span class="sq">${q.position}. ${esc(q.prompt.length > 80 ? q.prompt.slice(0, 77) + '…' : q.prompt)}</span>
          <span class="sbar ${p < 50 ? 'low' : ''}" aria-hidden="true"><i style="width:${p}%"></i></span><span class="sp">${q.answered ? `${p}% right` : 'No answers'}</span></li>`;
      }).join('');
    }
    $('#resultList').addEventListener('click', async e => {
      const b = e.target.closest('button[data-retake]'); if (!b) return;
      const sid = b.closest('tr').dataset.s, s = data.students.find(x => x.id === sid);
      if (!confirm(`Let ${s.full_name} do this quiz again? Their best score counts.`)) return;
      b.disabled = true;
      const r = await api(`/api/quiz/retake?${P}`, { id: z.id, student_id: sid });
      if (!r.ok) { b.disabled = false; return show(r.data.error || 'That didn’t work. Please try again.'); }
      show(r.data.closed ? `${s.full_name} can try again, but the quiz has closed. Use Edit quiz to move the close time later so they can do it.` : `${s.full_name} can do the quiz again now.`, true);
      load();
    });
    $('#download').addEventListener('click', () => {
      if (!data) return;
      const cell = v => { const t = String(v ?? ''); return /[",\n]/.test(t) || /^[=+\-@]/.test(t) ? `"${(/^[=+\-@]/.test(t) ? "'" : '') + t.replace(/"/g, '""')}"` : t; };
      const rows = [['full_name', 'email', 'student_number', 'score', 'out_of', 'percent', 'tries', 'finished_at']]
        .concat(data.students.map(s => [s.full_name, s.email, s.student_number, s.tries ? s.score : '', s.tries ? s.max_score : '', s.tries ? pct(s.score, s.max_score) : '', s.tries, s.submitted_at ? new Date(s.submitted_at).toISOString() : '']));
      csvDownload(rows, `${z.code}-${z.title.replace(/[^A-Za-z0-9]+/g, '-').slice(0, 40)}-results.csv`, cell);
    });
    load();
  }

  function csvDownload(rows, name, cell) {
    const blob = new Blob([rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob); link.download = name;
    link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }

  // ---------- The quiz editor (tutors and the admin) ----------
  const toLocalInput = t => { const d = new Date(t); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  async function initEditor() {
    const me = await requireSignIn(['home']); if (!me) return;
    $('#signout').addEventListener('click', signOut);
    let id = params.get('id') || '';
    const courseId = params.get('course') || '';
    const form = $('#qform');
    let course, status = 'draft', dirty = false, locked = false;
    let questions = [];
    if (id) {
      const r = await api(`/api/quiz?${P}&id=${encodeURIComponent(id)}`);
      if (!r.ok || !r.data.staff) { $('#t').textContent = 'Quiz not found'; return show(r.data.error || 'You can only edit quizzes in courses you teach.'); }
      const z = r.data.quiz;
      status = z.status; locked = r.data.locked;
      const f = form.elements;
      f.title.value = z.title; f.instructions.value = z.instructions;
      f.opens_at.value = toLocalInput(z.opens_at); f.closes_at.value = toLocalInput(z.closes_at);
      f.time_limit_minutes.value = z.time_limit_minutes || '';
      questions = r.data.questions.map(q => ({ prompt: q.prompt, options: q.options.map(o => o.text), correct: Math.max(0, q.options.findIndex(o => o.id === q.correct_option_id)) }));
      $('#t').textContent = 'Edit quiz';
      setCourse(z.course_id, z.code, z.course_name);
      $('#viewLink').hidden = false; $('#viewLink').href = viewUrl(z.id);
      if (locked) { $('#lockedNote').hidden = false; $('#lockedNote').textContent = `${plural(r.data.attempts, 'student has', 'students have')} started this quiz, so its questions are locked to keep everyone’s marks fair. You can still change the title, instructions, times and time limit.`; }
    } else {
      const r = await api(`/api/quizzes?${P}&course_id=${encodeURIComponent(courseId)}`);
      if (!r.ok || !r.data.staff) { $('#t').textContent = 'Course not found'; return show(r.data.error || 'You can only write quizzes for courses you teach.'); }
      setCourse(r.data.course.id, r.data.course.code, r.data.course.name);
      // A sensible start: opens tomorrow at 9 am, closes a week later at 11:59 pm, 20 minutes, one empty question.
      const o = new Date(Date.now() + 864e5); o.setHours(9, 0, 0, 0);
      const c = new Date(o.getTime() + 7 * 864e5); c.setHours(23, 59, 0, 0);
      form.elements.opens_at.value = toLocalInput(o); form.elements.closes_at.value = toLocalInput(c);
      form.elements.time_limit_minutes.value = 20;
      questions = [{ prompt: '', options: ['', '', '', ''], correct: 0 }];
    }
    function setCourse(cid, code, name) {
      course = cid;
      $('#back').href = courseUrl(cid); $('#back').textContent = `← ${code}`;
      $('#sub').textContent = `${code} – ${name}`;
      document.title = `${id ? 'Edit' : 'New'} quiz – ${code}`;
    }
    const drawState = () => {
      const live = status === 'published';
      $('#state').textContent = live ? 'Published: students can see it' : 'Draft: only staff can see it';
      $('#state').className = `badge ${live ? 'on' : 'off'}`;
      $('#saveDraft').hidden = live; $('#publish').hidden = live;
      $('#saveLive').hidden = !live; $('#unpublish').hidden = !live; $('#remove').hidden = !id;
    };

    // Question cards. The editor keeps the questions in a list and draws them again after each change.
    const list = $('#qlist');
    function drawQuestions(focusSel) {
      $('#qcount').textContent = questions.length;
      list.innerHTML = questions.map((q, i) => `<li class="qedit" data-i="${i}">
        <div class="cardtop"><h3><span class="num">${i + 1}</span> Question ${i + 1}</h3>
          ${locked ? '' : `<div class="actions"><button type="button" class="quiet" data-act="up" ${i === 0 ? 'disabled' : ''} aria-label="Move question ${i + 1} up">↑</button>
            <button type="button" class="quiet" data-act="down" ${i === questions.length - 1 ? 'disabled' : ''} aria-label="Move question ${i + 1} down">↓</button>
            <button type="button" class="quiet danger-text" data-act="del">Remove</button></div>`}</div>
        <label>Question <textarea rows="2" maxlength="2000" data-f="prompt" ${locked ? 'readonly' : ''} placeholder="For example: Which tag makes a link in HTML?">${esc(q.prompt)}</textarea></label>
        <fieldset class="optedit"><legend>Answers <span class="hint">Tick the right one. 2 to 4 answers.</span></legend>
          ${q.options.map((o, j) => `<div class="optrow${q.correct === j ? ' right' : ''}">
            <label class="check"><input type="radio" name="right${i}" value="${j}" ${q.correct === j ? 'checked' : ''} ${locked ? 'disabled' : ''}><span class="sr">Answer ${LETTERS[j]} is right</span><span class="letter" aria-hidden="true">${LETTERS[j]}</span></label>
            <label class="grow"><span class="sr">Answer ${LETTERS[j]}</span><input data-f="opt" data-j="${j}" maxlength="500" value="${esc(o)}" ${locked ? 'readonly' : ''} placeholder="Answer ${LETTERS[j]}"></label>
            ${!locked && q.options.length > 2 ? `<button type="button" class="quiet" data-act="delopt" data-j="${j}" aria-label="Remove answer ${LETTERS[j]}">✕</button>` : ''}</div>`).join('')}
          ${!locked && q.options.length < 4 ? '<button type="button" class="quiet" data-act="addopt">+ Add an answer</button>' : ''}</fieldset></li>`).join('');
      $('#addQ').hidden = locked;
      if (focusSel) list.querySelector(focusSel)?.focus();
    }
    list.addEventListener('input', e => {
      const li = e.target.closest('li.qedit'); if (!li) return;
      const q = questions[Number(li.dataset.i)];
      if (e.target.dataset.f === 'prompt') q.prompt = e.target.value;
      if (e.target.dataset.f === 'opt') q.options[Number(e.target.dataset.j)] = e.target.value;
      if (e.target.type === 'radio') { q.correct = Number(e.target.value); li.querySelectorAll('.optrow').forEach((r, j) => r.classList.toggle('right', j === q.correct)); }
      dirty = true;
    });
    list.addEventListener('click', e => {
      const b = e.target.closest('button[data-act]'); if (!b) return;
      const i = Number(b.closest('li.qedit').dataset.i), q = questions[i], act = b.dataset.act;
      if (act === 'up' || act === 'down') {
        const k = act === 'up' ? i - 1 : i + 1;
        [questions[i], questions[k]] = [questions[k], questions[i]];
        drawQuestions(`li[data-i="${k}"] [data-act="${act}"]:not([disabled])`) ;
        if (!list.querySelector(`li[data-i="${k}"] [data-act="${act}"]:not([disabled])`)) list.querySelector(`li[data-i="${k}"] textarea`).focus();
      } else if (act === 'del') {
        if ((q.prompt || q.options.some(Boolean)) && !confirm(`Remove question ${i + 1}?`)) return;
        questions.splice(i, 1);
        drawQuestions(questions.length ? `li[data-i="${Math.min(i, questions.length - 1)}"] textarea` : null);
        if (!questions.length) $('#addQ').focus();
      } else if (act === 'addopt') {
        q.options.push(''); drawQuestions(`li[data-i="${i}"] input[data-j="${q.options.length - 1}"]`);
      } else if (act === 'delopt') {
        const j = Number(b.dataset.j);
        q.options.splice(j, 1);
        if (q.correct === j) q.correct = 0; else if (q.correct > j) q.correct -= 1;
        drawQuestions(`li[data-i="${i}"] input[data-j="${Math.min(j, q.options.length - 1)}"]`);
      }
      dirty = true;
    });
    $('#addQ').addEventListener('click', () => {
      questions.push({ prompt: '', options: ['', '', '', ''], correct: 0 });
      drawQuestions(`li[data-i="${questions.length - 1}"] textarea`); dirty = true;
    });

    drawState(); drawQuestions();
    form.hidden = false;
    form.addEventListener('input', () => { dirty = true; });
    async function save(next) {
      show('');
      const f = form.elements;
      if (!f.opens_at.value || !f.closes_at.value) return show('Please choose when the quiz opens and closes.');
      if (next === 'draft' && status === 'published' && !confirm('Unpublish this quiz? Students won’t see it until you publish it again. Their scores are kept.')) return;
      const body = {
        id: id || undefined, course_id: course, title: f.title.value, instructions: f.instructions.value,
        opens_at: new Date(f.opens_at.value).toISOString(), closes_at: new Date(f.closes_at.value).toISOString(),
        time_limit_minutes: f.time_limit_minutes.value === '' ? null : Number(f.time_limit_minutes.value), status: next,
      };
      // Skip empty answer boxes at the end, so a question with only 2 or 3 answers is fine.
      if (!locked) body.questions = questions.map(q => {
        const opts = q.options.map(o => o.trim());
        let keep = opts.length; while (keep > 2 && !opts[keep - 1] && keep - 1 !== q.correct) keep -= 1;
        return { prompt: q.prompt, options: opts.slice(0, keep), correct: q.correct };
      });
      document.querySelectorAll('#bar button').forEach(b => (b.disabled = true));
      const r = await api(`/api/quiz/save?${P}`, body);
      document.querySelectorAll('#bar button').forEach(b => (b.disabled = false));
      if (!r.ok) return show(r.data.error || 'That didn’t save. Please try again.');
      if (body.questions) { questions = body.questions.map(q => ({ ...q, options: [...q.options] })); drawQuestions(); }
      const was = status; status = r.data.status; dirty = false;
      if (!id) { id = r.data.id; history.replaceState(null, '', editUrl(course, id)); $('#t').textContent = 'Edit quiz'; }
      $('#viewLink').hidden = false; $('#viewLink').href = viewUrl(id);
      drawState();
      show(status === 'published' && was !== 'published' ? 'Published. Students in this course can see it and take it once it opens.'
        : status === 'draft' && was === 'published' ? 'Unpublished. It’s a draft again and students can’t see it.'
        : status === 'published' ? 'Saved. Students see the changes straight away.' : 'Draft saved. Students can’t see it yet.', true);
    }
    $('#saveDraft').addEventListener('click', () => save('draft'));
    $('#publish').addEventListener('click', () => save('published'));
    $('#saveLive').addEventListener('click', () => save('published'));
    $('#unpublish').addEventListener('click', () => save('draft'));
    $('#remove').addEventListener('click', async () => {
      if (!confirm('Delete this quiz for good? Every student’s answers and score for it are deleted too. This can’t be undone.')) return;
      const r = await api(`/api/quiz/remove?${P}`, { id });
      if (!r.ok) return show(r.data.error || 'That didn’t work. Please try again.');
      dirty = false; location.href = courseUrl(course);
    });
    window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
  }

  // ---------- The gradebook ----------
  async function initGradebook() {
    const me = await requireSignIn(['home']); if (!me) return;
    $('#signout').addEventListener('click', signOut);
    const courseId = params.get('course') || '';
    const r = await api(`/api/gradebook?${P}&course_id=${encodeURIComponent(courseId)}`);
    if (!r.ok) { $('#t').textContent = 'Course not found'; return show(r.data.error || 'This course isn’t available to you.'); }
    const { course: c, staff, items, students, grades } = r.data;
    $('#back').href = isAdmin ? `/admin/course.html?id=${encodeURIComponent(c.id)}` : `/course.html?id=${encodeURIComponent(c.id)}`;
    $('#back').textContent = `← ${c.code}`;
    $('#t').textContent = staff ? 'Gradebook' : 'My grades';
    document.title = `${staff ? 'Gradebook' : 'My grades'} – ${c.code}`;
    $('#sub').textContent = `${c.code} – ${c.name}${c.trimester ? ` · ${c.trimester}` : ''}`;
    const by = new Map(grades.map(g => [`${g.student_id}:${g.item}`, g]));
    const KIND = { assignment: 'Assignment', quiz: 'Quiz' };
    const href = it => (it.kind === 'quiz' ? viewUrl(it.id) : `${root}assignment.html?id=${encodeURIComponent(it.id)}`);
    // Overall so far: everything that has a mark or score, added up. Work not marked yet doesn't count.
    const overall = sid => {
      let got = 0, of = 0;
      for (const it of items) { const g = by.get(`${sid}:${it.id}`); if (g && it.out_of) { got += g.got; of += it.out_of; } }
      return of ? { got, of, p: pct(got, of) } : null;
    };
    $('#book').hidden = false;
    if (!items.length) { $('#bookEmpty').hidden = false; return; }
    if (!staff) {
      const o = overall(students[0].id);
      $('#mine').hidden = false;
      $('#mineSum').innerHTML = o ? `${ring(o.got, o.of)}<div><p class="big">${o.p}% so far</p><p>${num(o.got)} out of ${num(o.of)} marks from the work that has been marked.</p>
          <p class="hint">Assignment marks show once your tutor releases them. Quiz scores show as soon as you finish.</p></div>`
        : '<div><p class="big">No marks yet</p><p class="hint">Assignment marks show once your tutor releases them. Quiz scores show as soon as you finish a quiz.</p></div>';
      $('#mineList').innerHTML = items.map(it => {
        const g = by.get(`${students[0].id}:${it.id}`);
        return `<li><div class="tmain"><div class="title"><span class="kind ${it.kind}">${KIND[it.kind]}</span> <a href="${href(it)}">${esc(it.title)}</a></div>
          <div class="meta">${it.kind === 'quiz' ? 'Closes' : 'Due'} ${fullDate(it.at)}</div></div>
          <div class="gcell">${g ? `<b>${num(g.got)}</b> / ${it.out_of} <small>${pct(g.got, it.out_of)}%</small>` : '<span class="badge off">No mark yet</span>'}</div></li>`;
      }).join('');
      return;
    }
    $('#staffBook').hidden = false;
    $('#bookHead').innerHTML = `<tr><th scope="col" class="sticky">Student</th>${items.map(it => `<th scope="col"><span class="kind ${it.kind}">${KIND[it.kind]}</span><a href="${href(it)}">${esc(it.title)}</a><small>out of ${it.out_of}</small></th>`).join('')}<th scope="col">Overall so far</th></tr>`;
    $('#bookBody').innerHTML = students.length ? students.map(s => {
      const o = overall(s.id);
      return `<tr><th scope="row" class="sticky">${esc(s.full_name)}${s.student_number ? `<br><small>${esc(s.student_number)}</small>` : ''}</th>
        ${items.map(it => { const g = by.get(`${s.id}:${it.id}`); return `<td class="${g && !g.released ? 'held' : ''}">${g ? `${num(g.got)}${!g.released ? '<small>not released</small>' : ''}` : '<span class="none">–</span>'}</td>`; }).join('')}
        <td class="total">${o ? `<b>${o.p}%</b>` : '<span class="none">–</span>'}</td></tr>`;
    }).join('') : `<tr><td colspan="${items.length + 2}">No students are in this course yet.</td></tr>`;
    // Class average for each column.
    $('#bookFoot').innerHTML = students.length ? `<tr><th scope="row" class="sticky">Class average</th>${items.map(it => {
      const gs = students.map(s => by.get(`${s.id}:${it.id}`)).filter(Boolean);
      return `<td>${gs.length && it.out_of ? `${pct(gs.reduce((t, g) => t + g.got, 0) / gs.length, it.out_of)}%<small>${gs.length} marked</small>` : '–'}</td>`;
    }).join('')}<td></td></tr>` : '';
    $('#download').addEventListener('click', () => {
      const cell = v => { const t = String(v ?? ''); return /[",\n]/.test(t) || /^[=+\-@]/.test(t) ? `"${(/^[=+\-@]/.test(t) ? "'" : '') + t.replace(/"/g, '""')}"` : t; };
      const rows = [['full_name', 'email', 'student_number', ...items.map(it => `${it.title} (out of ${it.out_of})`), 'overall_percent']]
        .concat(students.map(s => { const o = overall(s.id); return [s.full_name, s.email, s.student_number, ...items.map(it => { const g = by.get(`${s.id}:${it.id}`); return g ? num(g.got) : ''; }), o ? o.p : '']; }));
      csvDownload(rows, `${c.code}-gradebook.csv`, cell);
    });
  }

  // ---------- Start ----------
  if (page === 'course') {
    const id = params.get('id') || '';
    if (!id) return;
    if (isAdmin) loadList(id, null, $('#quizList'), $('#newQuiz'), $('#nQuizzes'), $('#gradeBtn'));
    else loadList(id, $('#quizBox'), $('#quizList'), $('#newQuiz'), null, $('#gradeBtn'));
  } else if (page === 'quiz') initView();
  else if (page === 'quiz-edit') initEditor();
  else if (page === 'gradebook') initGradebook();
})();
