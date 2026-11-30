(() => {
  const GA_ID = 'G-T0L3WN88T1';

  // Allow owner to exclude/re-enable own browser via ?ga_exclude=1 or ?ga_exclude=0
  try {
    const params = new URLSearchParams(location.search);
    if (params.get('ga_exclude') === '1') {
      localStorage.setItem('ga_exclude', '1');
    } else if (params.get('ga_exclude') === '0') {
      localStorage.removeItem('ga_exclude');
    }
    if (localStorage.getItem('ga_exclude') === '1') return;
  } catch {}

  // Skip non-production / offline environments
  if (
    location.protocol !== 'https:' ||
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1'
  ) {
    return;
  }

  window.dataLayer = window.dataLayer || [];
  function gtag() {
    window.dataLayer.push(arguments);
  }
  window.gtag = window.gtag || gtag;

  const s = document.createElement('script');
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
  document.head.appendChild(s);

  gtag('js', new Date());
  gtag('config', GA_ID);

  // Lightweight key interaction tracking
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href]');
    if (a) {
      const href = a.getAttribute('href') || '';
      if (href.includes('tools/wp-search-lab') || href.includes('tools/survival-evidence-lab')) {
        gtag('event', 'open_tool', { tool_path: href });
      } else if (href.startsWith('mailto:') || href.includes('github.com/')) {
        gtag('event', 'outbound_click', { link_url: href });
      }
      return;
    }
    if (e.target.closest?.('[data-theme-toggle]')) {
      gtag('event', 'toggle_theme');
    }
  });
})();
