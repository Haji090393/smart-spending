// The app's files are kept on the phone by sw.js. A new version is fetched in
// the background, and used the next time the app is opened or shown again.
let kept;

// Left out while developing, where every change should show at once.
if ('serviceWorker' in navigator && window.location.hostname !== 'localhost')
  // After the first screen, which should not wait for this.
  window.addEventListener('load', async () => {
    try {
      kept = await navigator.serviceWorker.register('/sw.js');
    } catch (error) {
      console.warn('Files are not kept on this device', error);
    }
  });

// Call this only when nothing is being typed. True when the page starts again
// with a version that was waiting.
export function useNewVersion() {
  if (!kept) return false;
  if (!kept.waiting) {
    kept.update().catch(() => {}); // no connection: next time
    return false;
  }
  navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), {
    once: true,
  });
  kept.waiting.postMessage('update');
  return true;
}
