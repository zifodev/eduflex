// Admin "Announcements and consultations" page.
(() => {
  if (document.body.dataset.page !== 'announcements') return;
  const who = { everyone: 'Everyone', students: 'Students', tutors: 'Tutors' };
  async function load() {
    const [a, c] = await Promise.all([api('/api/admin/announcements'), api('/api/admin/consultations')]);
    if (a.status === 401 || a.status === 403) { location.href = '/admin/'; return; }
    if (!a.ok || !c.ok) return show('Couldn’t load this page. Please try again.');
    $('#annList').innerHTML = a.data.announcements.length ? a.data.announcements.map(n => `<li><div><b>${esc(n.title)}</b>
        <span class="soft">${new Date(n.created_at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })} · ${who[n.audience]}${n.author ? ' · ' + esc(n.author) : ''}</span>
        <p>${esc(n.body)}</p></div><button class="quiet small" type="button" data-del-ann="${esc(n.id)}">Remove</button></li>`).join('')
      : '<li class="soft">No announcements yet.</li>';
    $('#tutorPick').innerHTML = '<option value="">Choose a tutor…</option>' + c.data.tutors.map(t => `<option value="${esc(t.id)}">${esc(t.full_name)}</option>`).join('');
    $('#conList').innerHTML = c.data.consultations.length ? c.data.consultations.map(x => `<tr><td>${esc(x.tutor)}</td><td>${esc(x.day_name)}</td><td>${esc(x.starts_at)}–${esc(x.ends_at)}</td>
        <td><a href="${esc(x.link_url)}" target="_blank" rel="noopener noreferrer">Open</a></td><td><button class="quiet small" type="button" data-del-con="${esc(x.id)}">Remove</button></td></tr>`).join('')
      : '<tr><td colspan="5">No consultation times yet.</td></tr>';
  }
  (async () => {
    if (!(await requireSignIn(['home']))) return;
    $('#signout').addEventListener('click', signOut);
    await load();
    $('#annForm').addEventListener('submit', async e => {
      e.preventDefault(); const f = e.target; busy(f, true); show('');
      const r = await api('/api/admin/announcements', { title: f.title.value, body: f.body.value, audience: f.audience.value });
      busy(f, false);
      if (!r.ok) return show(r.data.error || 'That didn’t work. Please try again.');
      f.reset(); show('Announcement posted. Students and tutors see it on their home page now.', true); load();
    });
    $('#conForm').addEventListener('submit', async e => {
      e.preventDefault(); const f = e.target; busy(f, true); show('');
      const r = await api('/api/admin/consultations', { tutor_id: f.tutor_id.value, day_name: f.day_name.value, starts_at: f.starts_at.value, ends_at: f.ends_at.value, link_url: f.link_url.value });
      busy(f, false);
      if (!r.ok) return show(r.data.error || 'That didn’t work. Please try again.');
      f.link_url.value = ''; show('Consultation time added.', true); load();
    });
    document.addEventListener('click', async e => {
      const a = e.target.closest('[data-del-ann]'), c = e.target.closest('[data-del-con]');
      if (!a && !c) return;
      if (!confirm(a ? 'Remove this announcement? Students and tutors will no longer see it.' : 'Remove this consultation time?')) return;
      const r = await api(a ? '/api/admin/announcements/delete' : '/api/admin/consultations/delete', { id: (a || c).dataset[a ? 'delAnn' : 'delCon'] });
      if (!r.ok) return show(r.data.error || 'That didn’t work. Please try again.');
      show('Removed.', true); load();
    });
  })();
})();
