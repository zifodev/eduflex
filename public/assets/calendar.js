// Home page calendar: a month view of what is due. Students see what they have handed in; tutors see what is coming up.
(() => {
  const box = document.getElementById('calBox'); if (!box) return;
  const grid = document.getElementById('calGrid'), title = document.getElementById('calTitle'), detail = document.getElementById('calDetail');
  const cache = {};
  let view = new Date(); view.setDate(1); view.setHours(0, 0, 0, 0);
  let picked = null, role = 'student';
  const key = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const mk = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const HOUR = 36e5, DAY = 24 * HOUR;

  const state = it => {
    const at = new Date(it.at).getTime(), now = Date.now();
    if (it.done) return { cls: 'done', label: 'Handed in' };
    if (role === 'tutor') return at < now ? { cls: 'past', label: 'Closed' } : { cls: 'soon', label: 'Coming up' };
    if (at < now) return { cls: 'late', label: it.kind === 'quiz' ? 'Closed, not done' : 'Overdue' };
    if (at - now < 3 * DAY) return { cls: 'soon', label: 'Due soon' };
    return { cls: 'later', label: 'Not due yet' };
  };
  const href = it => it.kind === 'assignment' ? `/assignment.html?id=${encodeURIComponent(it.id)}` : `/quiz.html?id=${encodeURIComponent(it.id)}`;
  const timeText = t => new Date(t).toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

  async function load(d) {
    const m = mk(d);
    if (!cache[m]) {
      const r = await api('/api/calendar?month=' + m);
      if (!r.ok) { grid.innerHTML = '<p class="hint">Couldn’t load the calendar. Please refresh the page.</p>'; return []; }
      role = r.data.role; cache[m] = r.data.items;
    }
    return cache[m];
  }

  async function draw() {
    const items = await load(view);
    title.textContent = view.toLocaleString('en-AU', { month: 'long', year: 'numeric' });
    const byDay = {};
    items.forEach(it => (byDay[key(new Date(it.at))] ||= []).push(it));
    const first = new Date(view), lead = (first.getDay() + 6) % 7; // Monday first
    const days = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
    const todayKey = key(new Date());
    let html = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(n => `<div class="calh" aria-hidden="true">${n}</div>`).join('');
    for (let i = 0; i < lead; i++) html += '<div class="calx" aria-hidden="true"></div>';
    for (let n = 1; n <= days; n++) {
      const d = new Date(view.getFullYear(), view.getMonth(), n), k = key(d), list = byDay[k] || [];
      const chips = list.slice(0, 2).map(it => { const st = state(it); return `<span class="chip ${st.cls}" title="${esc(it.code)}: ${esc(it.title)}"><b>${it.kind === 'quiz' ? 'Quiz' : 'Due'}</b> ${esc(it.code)}</span>`; }).join('');
      const more = list.length > 2 ? `<span class="more">+${list.length - 2} more</span>` : '';
      const dots = list.map(it => `<i class="dot ${state(it).cls}"></i>`).join('');
      const label = `${d.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' })}: ${list.length ? list.length + (list.length === 1 ? ' item' : ' items') + ' due' : 'nothing due'}`;
      html += `<button type="button" class="cald${k === todayKey ? ' today' : ''}${k === picked ? ' picked' : ''}" data-k="${k}" aria-label="${esc(label)}" aria-pressed="${k === picked}"><span class="num">${n}</span><span class="chips">${chips}${more}</span><span class="dots" aria-hidden="true">${dots}</span></button>`;
    }
    grid.innerHTML = html;
    showDay(picked, byDay);
  }

  function showDay(k, byDay) {
    if (!k) {
      const upcoming = Object.values(byDay).flat().filter(it => new Date(it.at) >= new Date()).sort((a, b) => new Date(a.at) - new Date(b.at)).slice(0, 5);
      detail.innerHTML = `<h3>${upcoming.length ? 'Next up this month' : 'Nothing coming up this month'}</h3>` + (upcoming.length ? list(upcoming) : '<p class="hint">Choose a day to see what is due.</p>');
      return;
    }
    const items = byDay[k] || [], d = new Date(k + 'T00:00:00');
    detail.innerHTML = `<h3>${d.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long' })}</h3>` + (items.length ? list(items) : '<p class="hint">Nothing is due on this day.</p>');
  }
  const list = items => `<ul class="dash-list">${items.map(it => { const st = state(it);
    return `<li class="${esc(it.kind)}"><span class="kind">${it.kind === 'quiz' ? 'Quiz' : 'Assignment'}</span><div><a href="${href(it)}">${esc(it.title)}</a><div class="meta">${esc(it.code)} · ${it.kind === 'quiz' ? 'closes' : 'due'} ${timeText(it.at)}</div></div><span class="when ${st.cls}">${st.label}</span></li>`; }).join('')}</ul>`;

  grid.addEventListener('click', e => {
    const b = e.target.closest('.cald'); if (!b) return;
    picked = picked === b.dataset.k ? null : b.dataset.k; draw();
  });
  const go = n => { view = new Date(view.getFullYear(), view.getMonth() + n, 1); picked = null; draw(); };
  document.getElementById('calPrev').addEventListener('click', () => go(-1));
  document.getElementById('calNext').addEventListener('click', () => go(1));
  document.getElementById('calToday').addEventListener('click', () => { view = new Date(); view.setDate(1); view.setHours(0, 0, 0, 0); picked = key(new Date()); draw(); });
  draw();
})();
