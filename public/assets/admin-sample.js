// Admin "Sample data" page: add or remove the made-up demo people, courses and work.
(() => {
  if (document.body.dataset.page !== 'sample') return;
  const csvCell = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  async function refresh() {
    const r = await api('/api/admin/sample-data');
    if (r.status === 401 || r.status === 403) { location.href = '/admin/'; return; }
    if (!r.ok) return show(r.data.error || 'Couldn’t check the sample data. Please try again.');
    $('#status').innerHTML = r.data.loaded
      ? `<p><b>Sample data is loaded:</b> ${r.data.people} sample people and ${r.data.courses} sample courses.</p>`
      : '<p><b>No sample data yet.</b> Press the button below to add it.</p>';
    $('#load').hidden = r.data.loaded; $('#remove').hidden = !r.data.loaded; $('#passwords').hidden = !r.data.loaded; $('#willAdd').hidden = r.data.loaded;
  }
  // Shows the sign-in list once, with a CSV download (passwords are never stored in readable form, so they can't be shown again)
  function showAccounts(accounts) {
    const rows = [['Name', 'Role', 'Email', 'Student number', 'Password'], ...accounts.map(a => [a.name, a.role, a.email, a.student_number, a.password])];
    $('#csv').href = URL.createObjectURL(new Blob(['\ufeff' + rows.map(x => x.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv' }));
    $('#firstFew').innerHTML = accounts.slice(0, 8).map(a => `<tr><td>${esc(a.name)}</td><td>${a.role === 'tutor' ? 'Tutor' : 'Student'}</td><td>${esc(a.email)}</td><td><code>${esc(a.password)}</code></td></tr>`).join('');
    $('#more').textContent = `Showing 8 of ${accounts.length}. The download has everyone.`;
    $('#done').hidden = false;
  }
  (async () => {
    if (!(await requireSignIn(['home']))) return;
    $('#fill').addEventListener('click', async () => {
      if (!confirm('Add starter tutorials, lectures, links, assignments and a quiz to every course that still has empty sections? Sections that already have content are left alone.')) return;
      const b = $('#fill'); b.disabled = true; b.textContent = 'Filling…';
      const r = await api('/api/admin/sample-data/fill', {});
      b.disabled = false; b.textContent = 'Fill empty courses';
      if (!r.ok) return show(r.data.error || 'That didn’t work. Nothing was added. Please try again.');
      const f = r.data.filled;
      show(f.courses ? `Filled ${f.courses} course${f.courses === 1 ? '' : 's'}: ${f.tutorials} tutorials, ${f.lectures} lectures, ${f.assignments} assignments and ${f.quizzes} quizzes.` : 'Every course already has content. Nothing to fill.', true);
    });
    $('#passwords').addEventListener('click', async () => {
      if (!confirm('Give every sample tutor and student a new password? Old sample passwords stop working.')) return;
      const b = $('#passwords'); b.disabled = true; b.textContent = 'Making passwords…';
      const r = await api('/api/admin/sample-data/passwords', {});
      b.disabled = false; b.textContent = 'Get sign-in passwords';
      if (!r.ok) return show(r.data.error || 'That didn’t work. Please try again.');
      showAccounts(r.data.accounts); show('New passwords made. Download the list now: it is shown only once.', true);
    });
    await refresh();
    $('#load').addEventListener('click', async () => {
      if (!confirm('Add 58 sample accounts (10 tutors, 48 students) and 17 sample courses to EduFlex? You can remove them again with one button.')) return;
      const b = $('#load'); b.disabled = true; b.textContent = 'Adding… this takes about half a minute';
      const r = await api('/api/admin/sample-data', {});
      b.disabled = false; b.textContent = 'Add the sample data';
      if (!r.ok) return show(r.data.error || 'That didn’t work. Nothing was added. Please try again.');
      showAccounts(r.data.accounts); show('Sample data added.', true); refresh();
    });
    $('#remove').addEventListener('click', async () => {
      if (!confirm('Remove ALL sample people and sample courses, including their tutorials, assignments and quizzes? Your real data is not touched.')) return;
      const b = $('#remove'); b.disabled = true;
      const r = await api('/api/admin/sample-data/remove', {});
      b.disabled = false;
      if (!r.ok) return show(r.data.error || 'That didn’t work. Please try again.');
      $('#done').hidden = true; show(`Removed ${r.data.people} sample people and ${r.data.courses} sample courses.`, true); refresh();
    });
  })();
})();
