/**
 * Shared dynamic site branding loader.
 * Fetches /api/v1/branding, caches in sessionStorage, and applies CSS custom properties
 * on Admin, Studio, Login, and Player View (never overriding TV Stage Themes).
 */
(function () {
  'use strict';

  const CACHE_KEY = 'bingo_site_branding_v1';
  const DEFAULTS = {
    siteName: 'Ultimate Bingo Party',
    tagline: 'Custom Bingo Studio',
    primaryDomain: 'ultimatebingo.party',
    logoUrl: '',
    faviconUrl: '',
    themePreset: 'midnight',
    colors: {
      primary: '#3b82f6',
      bg: '#0b1020',
      card: '#121a2f',
      elev: '#192440',
      text: '#f1f5f9',
      muted: '#94a3b8'
    },
    googlePlayUrl: '',
    appleAppStoreUrl: '',
    androidPackageName: 'party.ultimatebingo.caller',
    allowPublicSignups: true,
    playerNameMaxLength: 15,
    minCardPriceCents: 100,
    priceIncrementCents: 25
  };

  function detectApiUrl() {
    const p = window.location.pathname || '';
    if (/\/(studio|admin|display|cast-receiver|play)(\/|$)/i.test(p)) {
      return '../api/v1/branding';
    }
    return 'api/v1/branding';
  }

  function hexToRgb(hex) {
    const s = String(hex || '').replace('#', '').trim();
    if (!/^[0-9a-fA-F]{6}$/.test(s)) return null;
    return {
      r: parseInt(s.slice(0, 2), 16),
      g: parseInt(s.slice(2, 4), 16),
      b: parseInt(s.slice(4, 6), 16)
    };
  }

  function computeContrastText(hex) {
    const rgb = hexToRgb(hex);
    if (!rgb) return '#ffffff';
    const lum = (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) / 255;
    return lum > 0.62 ? '#0b1020' : '#ffffff';
  }

  function isValidHex(val) {
    return typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val.trim());
  }

  function applyBranding(data) {
    const b = Object.assign({}, DEFAULTS, data || {});
    b.colors = Object.assign({}, DEFAULTS.colors, (data && data.colors) || {});

    const root = document.documentElement;
    if (root && root.style) {
      const map = {
        '--primary': b.colors.primary,
        '--bg': b.colors.bg,
        '--card': b.colors.card,
        '--elev': b.colors.elev,
        '--text': b.colors.text,
        '--muted': b.colors.muted
      };
      Object.keys(map).forEach((cssVar) => {
        if (isValidHex(map[cssVar])) {
          root.style.setProperty(cssVar, map[cssVar]);
        }
      });
      if (isValidHex(b.colors.primary)) {
        root.style.setProperty('--primary-text', computeContrastText(b.colors.primary));
      }
      const themeMeta = document.querySelector('meta[name="theme-color"]');
      if (themeMeta && isValidHex(b.colors.bg)) {
        themeMeta.setAttribute('content', b.colors.bg);
      }
    }

    // Update site name / emblem logos cleanly if marked with data-brand-*
    document.querySelectorAll('[data-brand-name]').forEach((el) => {
      el.textContent = b.siteName;
    });
    if (b.siteName) {
      document.querySelectorAll('[data-brand-site-name]').forEach((el) => {
        el.textContent = b.siteName;
      });
    }
    document.querySelectorAll('[data-brand-tagline]').forEach((el) => {
      el.textContent = b.tagline;
    });

    const p = window.location.pathname || '';
    const prefix = /\/(studio|admin|display|cast-receiver|play)(\/|$)/i.test(p) ? '../' : './';

    // Replace default "B" emblem with uploaded site branding logo when configured
    if (b.logoUrl) {
      const resolvedLogoUrl = /^https?:\/\//i.test(b.logoUrl)
        ? b.logoUrl
        : prefix + b.logoUrl.replace(/^\/+/, '');
      document.querySelectorAll('.join-emblem, .brand-icon, .brand-emblem, [data-brand-emblem]').forEach((el) => {
        el.style.background = 'transparent';
        el.style.boxShadow = 'none';
        el.style.overflow = 'hidden';
        const img = document.createElement('img');
        img.className = 'brand-logo-img';
        img.src = resolvedLogoUrl;
        img.alt = b.siteName || 'Logo';
        img.style.width = '100%';
        img.style.height = '100%';
        img.style.objectFit = 'contain';
        img.style.borderRadius = 'inherit';
        img.style.display = 'block';
        el.innerHTML = '';
        el.appendChild(img);
      });
    }

    // Apply custom favicon if configured
    if (b.faviconUrl && document.head) {
      const href = /^https?:\/\//i.test(b.faviconUrl)
        ? b.faviconUrl
        : prefix + b.faviconUrl.replace(/^\/+/, '');
      let iconLink = document.querySelector('link[rel="icon"]');
      if (!iconLink) {
        iconLink = document.createElement('link');
        iconLink.setAttribute('rel', 'icon');
        document.head.appendChild(iconLink);
      }
      iconLink.setAttribute('href', href);
      const shortcutLink = document.querySelector('link[rel="shortcut icon"]');
      if (shortcutLink) {
        shortcutLink.setAttribute('href', href);
      }
    }

    return b;
  }

  function readCache() {
    try {
      const raw = sessionStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (e) {
      return null;
    }
  }

  function writeCache(data) {
    try {
      sessionStorage.setItem(CACHE_KEY, JSON.stringify(data));
    } catch (e) {}
  }

  let current = applyBranding(readCache() || DEFAULTS);

  async function fetchFresh() {
    try {
      const resp = await fetch(detectApiUrl(), { cache: 'no-store' });
      if (!resp.ok) return current;
      const json = await resp.json().catch(() => null);
      if (!json || !json.ok) return current;
      current = applyBranding(json);
      writeCache(current);
      api.current = current;
      try {
        window.dispatchEvent(new CustomEvent('bingo:branding-updated', { detail: current }));
      } catch (e) {}
      return current;
    } catch (e) {
      return current;
    }
  }

  const api = {
    current,
    defaults: DEFAULTS,
    applyColors: applyBranding,
    refresh: fetchFresh,
    ready: null
  };

  window.BingoBranding = api;
  api.ready = fetchFresh();
})();
