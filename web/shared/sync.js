/**
 * Custom Bingo Studio — 2-Screen Cross-Window Sync
 *
 * Keeps the Caller Console (Screen 1) and Audience Display (Screen 2)
 * synchronized in real time via BroadcastChannel, localStorage events,
 * and direct window.postMessage fallback (works on both localhost and file://).
 */
(function (global) {
  'use strict';

  const CHANNEL_NAME = 'custom-bingo-studio-sync-v1';
  const STORAGE_KEY = 'custom-bingo-studio-last-msg';

  function createSyncNode(role, onMessage) {
    let channel = null;
    const peerWindows = new Set();
    const seenIds = new Set();

    function handleIncoming(msg, sourceWin) {
      if (!msg || typeof msg !== 'object' || msg.__bingoSync !== true) return;
      if (msg.sender === role) return;
      if (msg.id && seenIds.has(msg.id)) return;
      if (msg.id) {
        seenIds.add(msg.id);
        if (seenIds.size > 200) {
          const first = seenIds.values().next().value;
          seenIds.delete(first);
        }
      }
      if (sourceWin && sourceWin !== global) {
        peerWindows.add(sourceWin);
      }
      if (typeof onMessage === 'function') {
        onMessage(msg);
      }
    }

    if (typeof global.BroadcastChannel === 'function') {
      try {
        channel = new global.BroadcastChannel(CHANNEL_NAME);
        channel.onmessage = function (evt) {
          handleIncoming(evt.data, null);
        };
      } catch (e) {
        channel = null;
      }
    }

    global.addEventListener('message', function (evt) {
      handleIncoming(evt.data, evt.source);
    });

    global.addEventListener('storage', function (evt) {
      if (evt.key !== STORAGE_KEY || !evt.newValue) return;
      try {
        const parsed = JSON.parse(evt.newValue);
        handleIncoming(parsed, null);
      } catch (e) {
        // ignore malformed
      }
    });

    function registerPeerWindow(win) {
      if (win && !win.closed) {
        peerWindows.add(win);
      }
    }

    function send(type, payload) {
      const msg = {
        __bingoSync: true,
        id: role + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
        sender: role,
        type: type,
        payload: payload || null,
        ts: Date.now()
      };

      if (channel) {
        try {
          channel.postMessage(msg);
        } catch (e) {
          // ignore
        }
      }

      // Direct postMessage to any registered child windows or opener
      if (global.opener && !global.opener.closed) {
        try {
          global.opener.postMessage(msg, '*');
        } catch (e) {
          // ignore
        }
      }

      peerWindows.forEach(function (w) {
        if (!w || w.closed) {
          peerWindows.delete(w);
          return;
        }
        try {
          w.postMessage(msg, '*');
        } catch (e) {
          // ignore
        }
      });

      // localStorage fallback (only for reasonably sized messages < 2.5MB)
      try {
        const serialized = JSON.stringify(msg);
        if (serialized.length < 2500000) {
          global.localStorage.setItem(STORAGE_KEY, serialized);
        }
      } catch (e) {
        // QuotaExceededError or private mode — BroadcastChannel & postMessage still deliver full payload
      }
    }

    function hasOpenPeer() {
      let alive = false;
      peerWindows.forEach(function (w) {
        if (w && !w.closed) alive = true;
        else peerWindows.delete(w);
      });
      return alive;
    }

    return {
      send: send,
      registerPeerWindow: registerPeerWindow,
      hasOpenPeer: hasOpenPeer
    };
  }

  global.BingoSync = {
    createSyncNode: createSyncNode
  };
})(window);
