/**
 * Bingo Studio — Built-In Curated Card Themes (Zero Template Image Uploads)
 */
(function (global) {
  'use strict';

  const THEMES = [
    {
      id: 'classic-hall',
      name: 'Classic Bingo Hall',
      badge: 'Clean & Crisp',
      previewColors: ['#ffffff', '#1e3a8a', '#dbeafe'],
      template: {
        bgColor: '#ffffff',
        showHeader: true,
        headerColor: '#1e3a8a',
        subtitleColor: '#475569',
        showColumnHeaders: true,
        columnHeaderBg: '#1e3a8a',
        columnHeaderColor: '#ffffff',
        cellBgColor: '#ffffff',
        cellBgOpacity: 1,
        textColor: '#0f172a',
        gridBorderColor: '#1e293b',
        gridBorderWidth: 2,
        freeBgColor: '#dbeafe',
        freeTextColor: '#1e3a8a',
        seedColor: '#64748b',
        fontFamily: '"Segoe UI", system-ui, -apple-system, sans-serif'
      }
    },
    {
      id: 'warm-bistro',
      name: 'Dinner Night Bistro',
      badge: 'Warm Serif',
      previewColors: ['#fdf8f0', '#7f1d1d', '#fef3c7'],
      template: {
        bgColor: '#fdf8f0',
        showHeader: true,
        headerColor: '#7f1d1d',
        subtitleColor: '#78350f',
        showColumnHeaders: true,
        columnHeaderBg: '#7f1d1d',
        columnHeaderColor: '#fef3c7',
        cellBgColor: '#fffdf9',
        cellBgOpacity: 1,
        textColor: '#292524',
        gridBorderColor: '#78350f',
        gridBorderWidth: 2,
        freeBgColor: '#fef3c7',
        freeTextColor: '#7f1d1d',
        seedColor: '#78716c',
        fontFamily: 'Georgia, "Times New Roman", serif'
      }
    },
    {
      id: 'midnight-neon',
      name: 'Midnight Stage',
      badge: 'Bold Dark',
      previewColors: ['#0f172a', '#4f46e5', '#312e81'],
      template: {
        bgColor: '#0f172a',
        showHeader: true,
        headerColor: '#e0e7ff',
        subtitleColor: '#94a3b8',
        showColumnHeaders: true,
        columnHeaderBg: '#4f46e5',
        columnHeaderColor: '#ffffff',
        cellBgColor: '#1e293b',
        cellBgOpacity: 1,
        textColor: '#f8fafc',
        gridBorderColor: '#6366f1',
        gridBorderWidth: 2,
        freeBgColor: '#312e81',
        freeTextColor: '#fde047',
        seedColor: '#94a3b8',
        fontFamily: '"Trebuchet MS", "Arial Black", sans-serif'
      }
    },
    {
      id: 'retro-carnival',
      name: 'Retro Carnival',
      badge: 'Festive',
      previewColors: ['#fffbeb', '#b91c1c', '#fde047'],
      template: {
        bgColor: '#fffbeb',
        showHeader: true,
        headerColor: '#b91c1c',
        subtitleColor: '#92400e',
        showColumnHeaders: true,
        columnHeaderBg: '#b91c1c',
        columnHeaderColor: '#fef08a',
        cellBgColor: '#ffffff',
        cellBgOpacity: 1,
        textColor: '#1c1917',
        gridBorderColor: '#b91c1c',
        gridBorderWidth: 2.5,
        freeBgColor: '#fde047',
        freeTextColor: '#991b1b',
        seedColor: '#78716c',
        fontFamily: '"Trebuchet MS", "Arial Black", sans-serif'
      }
    },
    {
      id: 'ink-saver',
      name: 'Minimalist Ink-Saver',
      badge: 'B&W Print',
      previewColors: ['#ffffff', '#111827', '#f3f4f6'],
      template: {
        bgColor: '#ffffff',
        showHeader: true,
        headerColor: '#111827',
        subtitleColor: '#4b5563',
        showColumnHeaders: true,
        columnHeaderBg: '#f3f4f6',
        columnHeaderColor: '#111827',
        cellBgColor: '#ffffff',
        cellBgOpacity: 1,
        textColor: '#111827',
        gridBorderColor: '#374151',
        gridBorderWidth: 1.5,
        freeBgColor: '#f3f4f6',
        freeTextColor: '#111827',
        seedColor: '#6b7280',
        fontFamily: '"Segoe UI", system-ui, -apple-system, sans-serif'
      }
    }
  ];

  function getThemes() {
    return THEMES.slice();
  }

  function getThemeById(id) {
    return THEMES.find(function (t) { return t.id === id; }) || THEMES[0];
  }

  function applyTheme(baseTemplate, themeId) {
    const t = getThemeById(themeId);
    return Object.assign({}, baseTemplate, t.template, { themeId: t.id });
  }

  global.BingoThemes = {
    getThemes: getThemes,
    getThemeById: getThemeById,
    applyTheme: applyTheme
  };
})(window);
