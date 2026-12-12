// Course contents menu: shows a link for each section that is on the page, and keeps up as sections appear.
(() => {
  const toc = document.getElementById('toc'); if (!toc) return;
  const links = [...toc.querySelectorAll('a[data-for]')];
  const sync = () => {
    links.forEach(a => { const box = document.getElementById(a.dataset.for); a.hidden = !box || box.hidden; });
    const here = links.filter(a => !a.hidden);
    toc.hidden = here.length < 2;
    document.querySelector('.sheet')?.classList.toggle('withtoc', here.length >= 2);
  };
  links.forEach(a => { const box = document.getElementById(a.dataset.for); if (box) new MutationObserver(sync).observe(box, { attributes: true, attributeFilter: ['hidden'] }); });
  sync();
})();
