// The desktop and phone sites are separate. Phones that open a desktop page are sent to
// the phone site unless they ask for the desktop one with ?desktop=1 (kept for the tab).
(() => {
  'use strict';
  const key = 'toksmart_desktop_site';
  let desktopRequested = new URLSearchParams(window.location.search).get('desktop') === '1';
  try {
    if (desktopRequested) window.sessionStorage.setItem(key, '1');
    else desktopRequested = window.sessionStorage.getItem(key) === '1';
  } catch {
    // Without storage the request applies to this page only.
  }
  const phone =
    /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (phone && !desktopRequested) window.location.replace('/mobile');
})();
