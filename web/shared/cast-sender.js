/**
 * Bingo Studio — Google Cast Web Sender Wrapper (Chrome Desktop & Android Chrome)
 *
 * Bridges Studio Live Caller -> Chromecast Custom Web Receiver on namespace:
 *   urn:x-cast:com.custombingo.game
 *
 * Loads Google's official Cast Web Sender SDK lazily once a valid Cast Application ID
 * is configured (either server-wide in config.php or in user Settings).
 */
(function (global) {
  'use strict';

  const CAST_NAMESPACE = 'urn:x-cast:com.custombingo.game';
  const SENDER_SDK_URL = 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';

  let configuredAppId = '';
  let sdkLoading = false;
  let sdkReady = false;
  let initializedAppId = '';
  let listenersBound = false;
  let currentSession = null;
  let pingTimer = null;

  let callbacks = {
    onStateChange: function () {},
    onReadyForSync: function () {},
    onError: function () {}
  };

  function getDeviceName() {
    try {
      if (currentSession && currentSession.getCastDevice) {
        const dev = currentSession.getCastDevice();
        if (dev && dev.friendlyName) return dev.friendlyName;
      }
    } catch (e) {}
    return '';
  }

  function notifyState(status) {
    callbacks.onStateChange({
      status: status,
      connected: status === 'connected',
      deviceName: getDeviceName(),
      appId: configuredAppId,
      sdkAvailable: sdkReady
    });
  }

  function stopPing() {
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
  }

  function startPing() {
    stopPing();
    pingTimer = setInterval(function () {
      if (currentSession) {
        sendMessage('PING', { ts: Date.now() });
      }
    }, 30000);
  }

  function attachSession(session) {
    currentSession = session || null;
    if (!currentSession) {
      stopPing();
      notifyState('disconnected');
      return;
    }

    try {
      currentSession.addMessageListener(CAST_NAMESPACE, function (ns, raw) {
        let msg = raw;
        if (typeof raw === 'string') {
          try { msg = JSON.parse(raw); } catch (e) { return; }
        }
        if (msg && msg.type === 'RECEIVER_READY') {
          callbacks.onReadyForSync();
        }
      });
    } catch (e) {}

    startPing();
    notifyState('connected');
    // Push initial state immediately in case RECEIVER_READY fired before listener attached
    setTimeout(function () {
      if (currentSession) callbacks.onReadyForSync();
    }, 500);
  }

  function initCastContext() {
    if (!configuredAppId || !window.cast || !window.cast.framework || !window.chrome || !window.chrome.cast) {
      return false;
    }
    try {
      const ctx = window.cast.framework.CastContext.getInstance();
      if (initializedAppId !== configuredAppId) {
        ctx.setOptions({
          receiverApplicationId: configuredAppId,
          autoJoinPolicy: window.chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED
        });
        initializedAppId = configuredAppId;
      }

      if (!listenersBound) {
        listenersBound = true;
        const ev = window.cast.framework.CastContextEventType;
        ctx.addEventListener(ev.SESSION_STATE_CHANGED, function (event) {
          const ss = window.cast.framework.SessionState;
          if (event.sessionState === ss.SESSION_STARTED || event.sessionState === ss.SESSION_RESUMED) {
            attachSession(ctx.getCurrentSession());
          } else if (event.sessionState === ss.SESSION_STARTING) {
            notifyState('connecting');
          } else if (event.sessionState === ss.SESSION_ENDED || event.sessionState === ss.SESSION_START_FAILED) {
            attachSession(null);
          }
        });
      }

      const existing = ctx.getCurrentSession();
      if (existing) {
        attachSession(existing);
      } else {
        notifyState('disconnected');
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  function loadSdkIfNeeded() {
    if (sdkReady) {
      initCastContext();
      return;
    }
    if (sdkLoading) return;
    sdkLoading = true;

    window.__onGCastApiAvailable = function (isAvailable) {
      sdkReady = Boolean(isAvailable);
      if (sdkReady) {
        initCastContext();
      } else {
        notifyState('unavailable');
      }
    };

    const existing = document.querySelector('script[data-bingo-cast-sdk="1"]');
    if (!existing) {
      const s = document.createElement('script');
      s.src = SENDER_SDK_URL;
      s.async = true;
      s.dataset.bingoCastSdk = '1';
      document.head.appendChild(s);
    }
  }

  function configure(appId, cbs) {
    if (cbs && typeof cbs === 'object') {
      callbacks = Object.assign(callbacks, cbs);
    }
    const clean = String(appId || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    configuredAppId = (clean.length >= 6 && clean.length <= 16) ? clean : '';
    if (configuredAppId) {
      loadSdkIfNeeded();
    } else {
      notifyState('unconfigured');
    }
  }

  async function toggleCast() {
    if (!configuredAppId) {
      callbacks.onError('Set your Google Cast Receiver App ID in ⚙️ Settings first.');
      return;
    }
    if (!sdkReady || !window.cast || !window.cast.framework) {
      callbacks.onError('Google Cast requires Chrome (or Edge) on the same Wi-Fi network as your Chromecast.');
      return;
    }
    try {
      const ctx = window.cast.framework.CastContext.getInstance();
      if (currentSession) {
        const stop = window.confirm('Disconnect from "' + (getDeviceName() || 'Chromecast') + '"?');
        if (stop) {
          ctx.endCurrentSession(true);
        }
        return;
      }
      initCastContext();
      notifyState('connecting');
      await ctx.requestSession();
      attachSession(ctx.getCurrentSession());
    } catch (err) {
      notifyState('disconnected');
      const code = typeof err === 'string' ? err : (err && err.code) || '';
      if (code && code !== 'cancel') {
        callbacks.onError('Could not connect to Chromecast (' + code + '). Make sure your Chromecast is on the same Wi-Fi and registered for testing.');
      }
    }
  }

  function sendMessage(type, payload) {
    if (!currentSession) return Promise.resolve(false);
    try {
      return currentSession.sendMessage(CAST_NAMESPACE, {
        type: type,
        payload: payload || {}
      }).then(function () { return true; }).catch(function () { return false; });
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  function isConnected() {
    return Boolean(currentSession);
  }

  global.BingoCastSender = {
    CAST_NAMESPACE: CAST_NAMESPACE,
    configure: configure,
    toggleCast: toggleCast,
    sendMessage: sendMessage,
    isConnected: isConnected,
    getDeviceName: getDeviceName
  };
})(window);
