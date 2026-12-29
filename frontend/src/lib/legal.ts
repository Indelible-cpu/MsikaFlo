import { SAAS_API_URL } from './tenantContext';

export type LegalDocumentKey =
  | 'terms_of_service'
  | 'privacy_policy'
  | 'subscription_and_billing_policy'
  | 'refund_and_cancellation_policy'
  | 'lifetime_licence_agreement'
  | 'acceptable_use_policy'
  | 'data_processing_and_protection_policy';

export type LegalDocumentStatus = 'DRAFT' | 'PUBLISHED' | 'SUPERSEDED' | 'ARCHIVED';
export type LegalAcceptanceScope = 'signup' | 'monthly' | 'annual' | 'lifetime' | 'reacceptance';

export const LEGAL_CONSENT_WORDING =
  'I confirm that I have read, understood and agree to the applicable MsikaFlo Terms of Service, Privacy Policy and other required legal agreements.';

export function getLegalConsentWordingForScope(scope: LegalAcceptanceScope): string {
  if (scope === 'signup') {
    return 'I confirm that I have read, understood and agree to the MsikaFlo Terms of Service.';
  }
  if (scope === 'lifetime') {
    return 'I confirm that I have read, understood and agree to the applicable MsikaFlo Lifetime Licence Agreement, Subscription and Billing Policy and Refund and Cancellation Policy.';
  }
  if (scope === 'monthly' || scope === 'annual') {
    return 'I confirm that I have read, understood and agree to the applicable MsikaFlo Subscription and Billing Policy and Refund and Cancellation Policy.';
  }
  return 'I confirm that I have read, understood and agree to the updated MsikaFlo legal agreement(s).';
}

export const CORE_FIVE_LEGAL_KEYS: LegalDocumentKey[] = [
  'terms_of_service',
  'privacy_policy',
  'subscription_and_billing_policy',
  'refund_and_cancellation_policy',
  'lifetime_licence_agreement',
];

export const LEGAL_ROUTE_MAP: Record<LegalDocumentKey, string> = {
  terms_of_service: '/terms',
  privacy_policy: '/privacy',
  subscription_and_billing_policy: '/subscription-billing-policy',
  refund_and_cancellation_policy: '/refund-cancellation-policy',
  lifetime_licence_agreement: '/lifetime-licence',
  acceptable_use_policy: '/legal/acceptable_use_policy',
  data_processing_and_protection_policy: '/legal/data_processing_and_protection_policy',
};

export interface LegalDocumentItem {
  id: LegalDocumentKey;
  title: string;
  version: string;
  effectiveDate: string;
  publishedAt: number | null;
  status: LegalDocumentStatus;
  content: string;
  documentHash: string;
  isProvisionalDraft?: boolean;
  requiresReacceptance?: boolean;
}

export interface LegalAcceptanceSubmission {
  consentWording: string;
  accepted: boolean;
  scope: LegalAcceptanceScope;
  privacyAcknowledged?: boolean;
  privacyVersion?: string;
  privacyHash?: string;
  acceptedDocuments: Array<{
    documentId: LegalDocumentKey;
    version: string;
    documentHash: string;
    scrolledToEnd: boolean;
  }>;
}

export async function fetchScopedLegalDocuments(
  scope: LegalAcceptanceScope | 'all',
): Promise<{
  documents: LegalDocumentItem[];
  allDocuments: LegalDocumentItem[];
  privacyPolicy: LegalDocumentItem | null;
  consentWording: string;
}> {
  if (!SAAS_API_URL) {
    throw new Error('SaaS API endpoint is not configured.');
  }
  const res = await fetch(`${SAAS_API_URL}/v1/legal/documents?scope=${encodeURIComponent(scope)}`);
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !Array.isArray(json.documents)) {
    throw new Error(json.error || 'Could not load legal agreements.');
  }
  const documents = json.documents as LegalDocumentItem[];
  const allDocuments = Array.isArray(json.allDocuments) ? (json.allDocuments as LegalDocumentItem[]) : documents;
  const privacyPolicy =
    (json.privacyPolicy as LegalDocumentItem | undefined) ||
    allDocuments.find((d) => d.id === 'privacy_policy') ||
    null;
  const fallbackWording =
    scope === 'all' ? LEGAL_CONSENT_WORDING : getLegalConsentWordingForScope(scope);
  return {
    documents,
    allDocuments,
    privacyPolicy,
    consentWording: String(json.consentWording || fallbackWording),
  };
}
