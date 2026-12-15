// The side menu on smaller windows: a drawer opened by the menu button in the top bar.
(() => {
  const app = document.querySelector('.app');
  if (!app) return;
  const btn = app.querySelector('.menu-btn');
  const setOpen = (open) => {
    app.classList.toggle('menu-open', open);
    if (btn) btn.setAttribute('aria-expanded', String(open));
    if (open) { const first = app.querySelector('.side a, .side button'); if (first) first.focus({ preventScroll: true }); }
  };
  if (btn) btn.addEventListener('click', () => setOpen(!app.classList.contains('menu-open')));
  const scrim = app.querySelector('.scrim');
  if (scrim) scrim.addEventListener('click', () => setOpen(false));
  app.querySelector('.side').addEventListener('click', (e) => { if (e.target.closest('a, button')) setOpen(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && app.classList.contains('menu-open')) { setOpen(false); if (btn) btn.focus(); } });
  window.addEventListener('hashchange', () => setOpen(false));
  // On phones, Change password and Sign out live in the drawer: they press the top bar's buttons.
  app.querySelectorAll('[data-proxy]').forEach((b) => b.addEventListener('click', () => { const t = document.getElementById(b.dataset.proxy); if (t) t.click(); }));
  // Hide a drawer copy when its top bar button is hidden (for example Change password for the main administrator).
  const sync = () => app.querySelectorAll('[data-proxy]').forEach((b) => { const t = document.getElementById(b.dataset.proxy); b.hidden = !t || t.hidden; });
  sync(); new MutationObserver(sync).observe(app.querySelector('.topbar'), { attributes: true, subtree: true, attributeFilter: ['hidden'] });
})();
