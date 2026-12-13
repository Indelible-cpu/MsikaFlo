import { setDoc, increment, serverTimestamp } from 'firebase/firestore';
import { tenantDoc, trackAnalyticsEvent } from '../lib/firebase';
import { IS_SAAS_ENABLED, SAAS_API_URL } from '../lib/tenantContext';

export interface DailyAnalytics {
  id: string;
  date: string;
  pageViews: number;
  uniqueVisitors: number;
  cartAdds: number;
  purchasesInitiated: number;
  revenuePotential?: number;
  updatedAt?: any;
}

export interface AnalyticsOverview {
  totalPageViews: number;
  totalUniqueVisitors: number;
  totalCartAdds: number;
  totalPurchasesInitiated: number;
  totalRevenuePotential: number;
  lastVisitAt?: any;
}

function getTodayString(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function sendPublicAnalytics(slug: string, body: Record<string, unknown>) {
  if (!IS_SAAS_ENABLED || !SAAS_API_URL || !slug) return;
  fetch(`${SAAS_API_URL}/v1/storefront/${encodeURIComponent(slug)}/analytics`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => {});
}

export async function trackStorefrontVisit(slug?: string): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    const today = getTodayString();
    const visitKey = slug ? `msika_visitor_last_date_${slug}` : 'msika_visitor_last_date';
    const lastVisitedDate = localStorage.getItem(visitKey);
    const isUniqueToday = lastVisitedDate !== today;

    if (IS_SAAS_ENABLED && slug) {
      sendPublicAnalytics(slug, { event: 'visit', date: today, isUniqueToday });
    } else if (!IS_SAAS_ENABLED) {
      const dailyRef = tenantDoc('storefrontAnalytics', today);
      const overviewRef = tenantDoc('storefrontAnalytics', 'overview');

      const dailyUpdate: Record<string, any> = {
        date: today,
        pageViews: increment(1),
        updatedAt: serverTimestamp(),
      };
      const overviewUpdate: Record<string, any> = {
        totalPageViews: increment(1),
        lastVisitAt: serverTimestamp(),
      };
      if (isUniqueToday) {
        dailyUpdate.uniqueVisitors = increment(1);
        overviewUpdate.totalUniqueVisitors = increment(1);
      }

      Promise.all([
        setDoc(dailyRef, dailyUpdate, { merge: true }),
        setDoc(overviewRef, overviewUpdate, { merge: true }),
      ]).catch(() => {});
    }

    localStorage.setItem(visitKey, today);
    sessionStorage.setItem('msika_visited_session', 'true');

    trackAnalyticsEvent('page_view', {
      page_title: 'Storefront',
      page_location: window.location.href,
      is_unique_today: isUniqueToday,
    });
  } catch {
    // Non-blocking fail-safe
  }
}

export function trackCartAdd(item: { id: string; name: string; sellingPrice?: number }, slug?: string): void {
  try {
    const today = getTodayString();
    if (IS_SAAS_ENABLED && slug) {
      sendPublicAnalytics(slug, { event: 'cart_add', date: today });
    } else if (!IS_SAAS_ENABLED) {
      const dailyRef = tenantDoc('storefrontAnalytics', today);
      const overviewRef = tenantDoc('storefrontAnalytics', 'overview');
      Promise.all([
        setDoc(dailyRef, { date: today, cartAdds: increment(1) }, { merge: true }),
        setDoc(overviewRef, { totalCartAdds: increment(1) }, { merge: true }),
      ]).catch(() => {});
    }

    trackAnalyticsEvent('add_to_cart', {
      items: [{ item_id: item.id, item_name: item.name, price: item.sellingPrice || 0 }],
    });
  } catch {
    // Non-blocking
  }
}

export function trackPurchaseInitiated(
  payload: { orderId: string; total: number; itemCount: number },
  slug?: string,
): void {
  try {
    const today = getTodayString();
    if (IS_SAAS_ENABLED && slug) {
      sendPublicAnalytics(slug, { event: 'checkout', date: today, total: payload.total || 0 });
    } else if (!IS_SAAS_ENABLED) {
      const dailyRef = tenantDoc('storefrontAnalytics', today);
      const overviewRef = tenantDoc('storefrontAnalytics', 'overview');
      Promise.all([
        setDoc(
          dailyRef,
          { date: today, purchasesInitiated: increment(1), revenuePotential: increment(payload.total || 0) },
          { merge: true },
        ),
        setDoc(
          overviewRef,
          { totalPurchasesInitiated: increment(1), totalRevenuePotential: increment(payload.total || 0) },
          { merge: true },
        ),
      ]).catch(() => {});
    }

    trackAnalyticsEvent('begin_checkout', {
      transaction_id: payload.orderId,
      value: payload.total,
      currency: 'MWK',
      items_count: payload.itemCount,
    });
  } catch {
    // Non-blocking
  }
}
