(() => {
  // Mobile menu
  const menu = document.querySelector('[data-menu]');
  const nav = document.querySelector('.site-nav');
  if (menu && nav) {
    menu.addEventListener('click', () => {
      const opened = nav.classList.toggle('open');
      menu.setAttribute('aria-expanded', String(opened));
      menu.textContent = opened ? '關閉' : '選單';
    });
    nav.querySelectorAll('a').forEach((a) =>
      a.addEventListener('click', () => {
        nav.classList.remove('open');
        menu.setAttribute('aria-expanded', 'false');
        menu.textContent = '選單';
      })
    );
  }

  // Two-state color-scheme toggle (Dark-first default matching Proposal A)
  const meta = document.querySelector('meta[name="color-scheme"]');
  const toggleBtn = document.querySelector('[data-theme-toggle]');

  const getStored = () => {
    try {
      const v = localStorage.getItem('color-scheme');
      return v === 'light' || v === 'dark' ? v : null;
    } catch {
      return null;
    }
  };

  const applyTheme = (val) => {
    const mode = val === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = mode;
    if (meta) meta.content = mode;
  };

  applyTheme(getStored() ?? 'dark');

  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      const current = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
      const target = current === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem('color-scheme', target);
      } catch {}
      applyTheme(target);
    });

    window.addEventListener('storage', (e) => {
      if (e.key === 'color-scheme') {
        applyTheme(e.newValue === 'light' ? 'light' : 'dark');
      }
    });
  }

  // Journal filter + search
  const filters = [...document.querySelectorAll('[data-filter]')];
  const items = [...document.querySelectorAll('[data-post]')];
  const search = document.querySelector('[data-search]');
  const empty = document.querySelector('[data-empty]');
  let cat = '全部';

  const update = () => {
    const term = (search?.value || '').trim().toLocaleLowerCase();
    let count = 0;
    for (const el of items) {
      const ok =
        (cat === '全部' || el.dataset.category === cat) &&
        (el.textContent || '').toLocaleLowerCase().includes(term);
      el.classList.toggle('hide', !ok);
      if (ok) count++;
    }
    if (empty) empty.hidden = count > 0;
  };

  filters.forEach((el) =>
    el.addEventListener('click', () => {
      cat = el.dataset.filter;
      filters.forEach((b) => {
        b.classList.toggle('active', b === el);
        b.setAttribute('aria-pressed', String(b === el));
      });
      update();
    })
  );
  search?.addEventListener('input', update);

  // Load GA4 analytics (auto-skips localhost, file:, and ?ga_exclude=1 browsers)
  const ga = document.createElement('script');
  ga.defer = true;
  ga.src = '/assets/ga4.js';
  document.head.appendChild(ga);
})();
