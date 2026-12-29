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
  acceptedDocuments: Array<{
    documentId: LegalDocumentKey;
    version: string;
    documentHash: string;
    scrolledToEnd: boolean;
  }>;
}

export async function fetchScopedLegalDocuments(
  scope: LegalAcceptanceScope,
): Promise<{ documents: LegalDocumentItem[]; consentWording: string }> {
  if (!SAAS_API_URL) {
    throw new Error('SaaS API endpoint is not configured.');
  }
  const res = await fetch(`${SAAS_API_URL}/v1/legal/documents?scope=${encodeURIComponent(scope)}`);
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !Array.isArray(json.documents)) {
    throw new Error(json.error || 'Could not load legal agreements.');
  }
  return {
    documents: json.documents as LegalDocumentItem[],
    consentWording: String(json.consentWording || LEGAL_CONSENT_WORDING),
  };
}
