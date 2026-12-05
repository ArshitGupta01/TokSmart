// Runs in the head of the desktop pages. Phones always get the separate phone site, and
// a section address such as /#lens is cleared so the page opens at the top.
(() => {
  'use strict';
  const phone =
    /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (phone) {
    window.location.replace('/mobile');
    return;
  }
  if (window.history) window.history.scrollRestoration = 'manual';
  if (window.location.hash) {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }
})();
