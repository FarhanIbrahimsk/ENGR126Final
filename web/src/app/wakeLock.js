// Keeps the screen on while a set runs, so a phone on the floor doesn't dim or lock mid-set.
// Only held during a set: once it's released, the phone's normal auto-lock applies again.
// Browsers drop the lock whenever the page is hidden, so it's taken again when the page comes back.
export function createWakeLock() {
  const supported = "wakeLock" in navigator;
  let wanted = false;
  let pending = false;
  let sentinel = null;

  const acquire = async () => {
    if (!supported || !wanted || pending || sentinel || document.visibilityState !== "visible") return;
    pending = true;
    try {
      const lock = await navigator.wakeLock.request("screen");
      if (!wanted) {
        lock.release().catch(() => {}); // released while the request was in flight
        return;
      }
      sentinel = lock;
      lock.addEventListener("release", () => {
        if (sentinel === lock) sentinel = null;
      });
    } catch (err) {
      console.warn("Couldn't keep the screen on:", err); // e.g. low battery mode; the set still runs
    } finally {
      pending = false;
    }
  };

  return {
    supported,
    hold() {
      wanted = true;
      document.addEventListener("visibilitychange", acquire);
      acquire();
    },
    release() {
      wanted = false;
      document.removeEventListener("visibilitychange", acquire);
      const lock = sentinel;
      sentinel = null;
      lock?.release().catch(() => {});
    },
  };
}
