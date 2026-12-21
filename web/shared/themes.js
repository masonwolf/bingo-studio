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
        cardBgColor: '#ffffff',
        cardBorderColor: '#1e293b',
        showHeader: true,
        headerColor: '#1e3a8a',
        showColumnHeaders: true,
        columnHeaderBg: '#1e3a8a',
        columnHeaderText: '#ffffff',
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
        cardBgColor: '#fdf8f0',
        cardBorderColor: '#78350f',
        showHeader: true,
        headerColor: '#7f1d1d',
        showColumnHeaders: true,
        columnHeaderBg: '#7f1d1d',
        columnHeaderText: '#fef3c7',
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
        cardBgColor: '#0f172a',
        cardBorderColor: '#6366f1',
        showHeader: true,
        headerColor: '#e0e7ff',
        showColumnHeaders: true,
        columnHeaderBg: '#4f46e5',
        columnHeaderText: '#ffffff',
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
        cardBgColor: '#fffbeb',
        cardBorderColor: '#b91c1c',
        showHeader: true,
        headerColor: '#b91c1c',
        showColumnHeaders: true,
        columnHeaderBg: '#b91c1c',
        columnHeaderText: '#fef08a',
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
        cardBgColor: '#ffffff',
        cardBorderColor: '#374151',
        showHeader: true,
        headerColor: '#111827',
        showColumnHeaders: true,
        columnHeaderBg: '#f3f4f6',
        columnHeaderText: '#111827',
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
