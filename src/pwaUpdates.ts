export function watchForUpdates(onAvailable: (apply: () => void) => void) {
  let disposed = false, applying = false, checking = false;
  let registration: ServiceWorkerRegistration | undefined;
  let installing: ServiceWorker | null = null;
  const announce = () => {
    if (!disposed && registration?.waiting && navigator.serviceWorker.controller)
      onAvailable(() => {
        if (!registration?.waiting) return;
        applying = true;
        registration.waiting.postMessage({type: 'SKIP_WAITING'});
      });
  };
  const stateChanged = () => { if (installing?.state === 'installed') announce(); };
  const updateFound = () => {
    installing?.removeEventListener('statechange', stateChanged);
    installing = registration?.installing ?? null;
    installing?.addEventListener('statechange', stateChanged);
  };
  const check = async () => {
    if (disposed || checking || document.visibilityState === 'hidden' || !navigator.onLine || !registration) return;
    announce();
    if (registration.installing) return;
    checking = true;
    try { await registration.update(); announce(); } catch { /* offline ok */ } finally { checking = false; }
  };
  const changed = () => { if (applying && !disposed) window.location.reload(); };
  navigator.serviceWorker.addEventListener('controllerchange', changed);
  document.addEventListener('visibilitychange', check);
  window.addEventListener('pageshow', check);
  window.addEventListener('online', check);
  navigator.serviceWorker.register('/sw.js', {scope: '/', updateViaCache: 'none'}).then(r => {
    if (disposed) return;
    registration = r;
    r.addEventListener('updatefound', updateFound);
    updateFound(); announce(); void check();
  }).catch(() => {});
  return () => {
    disposed = true;
    navigator.serviceWorker.removeEventListener('controllerchange', changed);
    document.removeEventListener('visibilitychange', check);
    window.removeEventListener('pageshow', check);
    window.removeEventListener('online', check);
    registration?.removeEventListener('updatefound', updateFound);
    installing?.removeEventListener('statechange', stateChanged);
  };
}
