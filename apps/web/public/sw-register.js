// Registers the OpennJob service worker when the browser supports it. No-op otherwise.
(function () {
  if (!('serviceWorker' in navigator)) return;
  function register() {
    navigator.serviceWorker.register('/sw.js').catch(function () {
      /* registration failures are non-fatal: the app works as a normal site */
    });
  }
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register);
})();
