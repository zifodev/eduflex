// Portal home page: announcements, online consultation times and quick links.
(() => {
  if (document.body.dataset.page !== 'portal') return;
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const clock = t => { const [h, m] = t.split(':').map(Number); return `${(h % 12) || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; };
  const who = { everyone: 'Everyone', students: 'Students', tutors: 'Tutors' };
  (async () => {
    const d = await requireSignIn(['home']); if (!d) return;
    $('#signout').addEventListener('click', signOut);
    const r = await (window.portalData || api('/api/portal'));
    if (!r.ok) return show(r.data.error || 'Couldn’t load the home page. Please try again.');
    const { announcements: a, consultations: c, role } = r.data;
    $('#announcements').innerHTML = a.length ? a.map(n => `<article class="notice">
        <h3>${esc(n.title)}</h3>
        <p class="meta"><time datetime="${esc(n.created_at)}">${new Date(n.created_at).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })}</time><span class="aud">${who[n.audience] || 'Everyone'}</span></p>
        ${esc(n.body).split(/\n+/).map(x => `<p>${x}</p>`).join('')}
      </article>`).join('') : '<p class="soft">No announcements right now.</p>';
    if (role === 'tutor') $('#conIntro').textContent = 'These are your weekly online consultation times. Students in your courses see them here and join with the link.';
    const today = DAYS[new Date().getDay()];
    $('#consult').innerHTML = c.length ? c.map(x => `<tr class="${x.day_name === today ? 'today' : ''}">
        <th scope="row">${esc(x.tutor)}</th><td>${esc(x.courses || '–')}</td>
        <td>${esc(x.day_name)}${x.day_name === today ? ' <span class="chip">Today</span>' : ''}</td>
        <td>${clock(x.starts_at)} – ${clock(x.ends_at)}</td>
        <td><a class="joinbtn" href="${esc(x.link_url)}" target="_blank" rel="noopener noreferrer">Join<span class="visually-hidden"> ${esc(x.tutor)}'s consultation (opens in a new tab)</span></a></td></tr>`).join('')
      : `<tr><td colspan="5">${role === 'tutor' ? 'You have no consultation times yet. The administrator adds them.' : 'Your tutors haven’t set consultation times yet.'}</td></tr>`;
  })();
})();
