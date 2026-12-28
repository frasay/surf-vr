let initialized = false;

const DEFAULT_GA_ID = 'G-B14FB2RVES';

export function initAnalytics() {
  if (initialized || typeof window === 'undefined') return;
  const measurementId = (import.meta.env.VITE_GA_MEASUREMENT_ID || DEFAULT_GA_ID).trim();
  if (!measurementId) return;

  window.dataLayer = window.dataLayer || [];
  window.gtag = function gtag() {
    window.dataLayer.push(arguments);
  };
  window.gtag('js', new Date());
  window.gtag('config', measurementId, {
    page_title: 'SURF VR Anthology',
    send_page_view: true,
  });

  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`;
  document.head.appendChild(script);
  initialized = true;
}

export function trackEvent(eventName, params = {}) {
  if (typeof window === 'undefined' || typeof window.gtag !== 'function') return;
  try {
    window.gtag('event', eventName, params);
  } catch (_) {
    // ignore analytics errors
  }
}
