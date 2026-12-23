const EVENT_NAME = "pixeltrace:data-changed";

export function notifyDataChanged(scope = "all") {
  window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: { scope, at: Date.now() } }));
}

export function subscribeDataChanged(handler) {
  window.addEventListener(EVENT_NAME, handler);
  return () => window.removeEventListener(EVENT_NAME, handler);
}
