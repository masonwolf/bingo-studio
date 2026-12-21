/**
 * Bingo Studio — Versioned API Client (/api/v1/)
 * Handles cookie sessions + automatic X-CSRF-Token injection.
 */
(function (global) {
  'use strict';

  const API_BASE = '../api/v1';
  let csrfToken = null;

  function setCsrfToken(token) {
    csrfToken = token || null;
  }

  function getCsrfToken() {
    return csrfToken;
  }

  async function request(route, opts) {
    const o = Object.assign({ method: 'GET', credentials: 'same-origin', headers: {} }, opts || {});
    if (o.body !== undefined && o.body !== null && typeof o.body !== 'string') {
      o.headers['Content-Type'] = 'application/json';
      o.body = JSON.stringify(o.body);
    }
    if (o.method !== 'GET' && csrfToken) {
      o.headers['X-CSRF-Token'] = csrfToken;
    }
    const resp = await fetch(API_BASE + route, o);
    const data = await resp.json().catch(function () {
      return { ok: false, error: 'Server returned invalid response (HTTP ' + resp.status + ').' };
    });
    if (!resp.ok || !data.ok) {
      const err = new Error((data && data.error) || ('Request failed (HTTP ' + resp.status + ')'));
      err.status = resp.status;
      err.data = data;
      throw err;
    }
    if (data.csrfToken) {
      csrfToken = data.csrfToken;
    }
    return data;
  }

  async function uploadFormData(route, formData) {
    const headers = {};
    if (csrfToken) {
      headers['X-CSRF-Token'] = csrfToken;
    }
    const resp = await fetch(API_BASE + route, {
      method: 'POST',
      credentials: 'same-origin',
      headers: headers,
      body: formData
    });
    const data = await resp.json().catch(function () {
      return { ok: false, error: 'Server returned invalid upload response (HTTP ' + resp.status + ').' };
    });
    if (!resp.ok || !data.ok) {
      const err = new Error((data && data.error) || ('Upload failed (HTTP ' + resp.status + ')'));
      err.status = resp.status;
      throw err;
    }
    return data;
  }

  global.BingoApi = {
    API_BASE: API_BASE,
    setCsrfToken: setCsrfToken,
    getCsrfToken: getCsrfToken,
    request: request,
    uploadFormData: uploadFormData
  };
})(window);
