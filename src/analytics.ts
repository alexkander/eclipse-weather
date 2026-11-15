import { ANALYTICS } from './config';

const OPT_OUT_KEY = 'umami.disabled';

type AnalyticsState = 'active' | 'not-configured' | 'other-host' | 'privacy-signal' | 'opted-out';

interface UmamiWindow extends Window {
  umami?: { track(event: string, data?: Record<string, string>): void };
  doNotTrack?: string;
}

interface PrivacyNavigator extends Navigator {
  globalPrivacyControl?: boolean;
}

export function analyticsOptedOut(): boolean {
  try {
    return localStorage.getItem(OPT_OUT_KEY) !== null;
  } catch {
    return false;
  }
}

export function setAnalyticsOptOut(optOut: boolean): boolean {
  try {
    if (optOut) localStorage.setItem(OPT_OUT_KEY, '1');
    else localStorage.removeItem(OPT_OUT_KEY);
    return true;
  } catch {
    return false;
  }
}

export function privacySignal(): boolean {
  const nav = navigator as PrivacyNavigator;
  return nav.globalPrivacyControl === true || nav.doNotTrack === '1' || (window as UmamiWindow).doNotTrack === '1';
}

export function analyticsState(): AnalyticsState {
  if (!import.meta.env.PROD || !ANALYTICS.websiteId) return 'not-configured';
  if (location.hostname !== ANALYTICS.host) return 'other-host';
  if (privacySignal()) return 'privacy-signal';
  if (analyticsOptedOut()) return 'opted-out';
  return 'active';
}

function trackOutboundLinks(): void {
  document.addEventListener('click', (event) => {
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
    if (!link) return;
    let url: URL;
    try {
      url = new URL(link.href, location.href);
    } catch {
      return;
    }
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.hostname === location.hostname) return;
    (window as UmamiWindow).umami?.track('outbound-link', { host: url.hostname });
  });
}

export function startAnalytics(): void {
  if (analyticsState() !== 'active') return;
  const script = document.createElement('script');
  script.defer = true;
  script.src = ANALYTICS.scriptUrl;
  script.dataset.websiteId = ANALYTICS.websiteId;
  script.dataset.domains = ANALYTICS.host;
  script.dataset.doNotTrack = 'true';
  document.head.append(script);
  trackOutboundLinks();
}
