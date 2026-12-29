import type {
  Env,
  LegalAcceptanceScope,
  LegalAcceptanceSubmission,
  LegalDocumentKey,
  LegalDocumentRecord,
  LegalDocumentStatus,
} from './types';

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

export const ALL_LEGAL_DOCUMENT_KEYS: LegalDocumentKey[] = [
  'terms_of_service',
  'privacy_policy',
  'subscription_and_billing_policy',
  'refund_and_cancellation_policy',
  'lifetime_licence_agreement',
  'acceptable_use_policy',
  'data_processing_and_protection_policy',
];

export const DEFAULT_LEGAL_DRAFTS: Record<
  LegalDocumentKey,
  { title: string; version: string; effectiveDate: string; content: string }
> = {
  terms_of_service: {
    title: 'Terms of Service',
    version: '1.0-review',
    effectiveDate: 'To be inserted after legal review approval',
    content: `# MsikaFlo Terms of Service

**Status: LEGAL REVIEW REQUIRED — NOT YET APPROVED FOR CUSTOMER ACCEPTANCE**
**Provider:** Indelible Technologies
**Product:** MsikaFlo hosted SaaS
**Version:** 1.0-review
**Effective date:** To be inserted after legal review approval
**Contact:** indelibletechnologiesmw@gmail.com

## 1. Agreement and acceptance
These Terms govern access to and use of the hosted MsikaFlo business and point-of-sale service. The contracting customer must be identified in the order summary. A person accepting for a business confirms that they are authorised to bind that business. The customer must be shown the applicable documents and purchase summary before acceptance.

The contract consists of these Terms, the applicable plan/order summary, the Privacy Policy, the Subscription and Billing Policy, the Refund and Cancellation Policy and, for a Lifetime Hosted Licence, the separate Lifetime Hosted Licence Agreement.

## 2. Eligibility and accounts
You must provide accurate account, business and billing information, keep it current, protect your credentials and promptly report suspected unauthorised access. You are responsible for ensuring that staff access is appropriately authorised and removed when no longer needed. You remain responsible for activity under your accounts, subject to applicable law and our obligations.

## 3. Service and plans
MsikaFlo is provided as a hosted service. The available plans may include monthly subscriptions, annual subscriptions and a one-time Lifetime Hosted Licence. The order summary shown before purchase states the selected plan, price, currency, billing period or lifetime basis, included features, limits and payment terms.

The Lifetime Hosted Licence provides hosted access for the lifetime of the MsikaFlo product/service and includes standard technical support without a recurring support subscription fee. It does not expire through the ordinary monthly or annual subscription-renewal process. Its detailed scope is governed by the Lifetime Hosted Licence Agreement.

## 4. Customer data and permitted processing
You retain your rights in business data submitted to MsikaFlo. You grant Indelible Technologies permission to host, store, back up, transmit and process that data only as necessary to provide, secure, maintain and support the service, comply with law and perform the agreement.

## 5. Acceptable use
You must use MsikaFlo lawfully and only for authorised business purposes. You must not attempt unauthorised access, interfere with service operation, introduce malicious code, reverse engineer or copy the software, bypass tenant isolation, misuse another customer's data, resell or sublicense access, or use the service for fraud or unlawful activity.

## 6. Fees, payment and activation
Fees, currency and accepted payment methods are those shown in the order summary or written quotation. A submitted payment reference or receipt is not proof of settlement. Paid entitlements activate only after payment has been verified and recorded against the correct tenant. No payment reviewer may approve a duplicate reference to create duplicate entitlement.

## 7. Recurring subscriptions
Monthly and annual plans run for the billing period stated in the order and may expire or enter grace/suspension in accordance with the Subscription and Billing Policy and mandatory Malawi law.

## 8. Lifetime Hosted Licence
The Lifetime Hosted Licence is a one-time hosted-service entitlement, not ownership of the software. It includes standard technical support at no additional recurring support subscription charge. It does not transfer source code, intellectual property, infrastructure, hosting accounts, domains, deployment rights or Super Admin access.

## 9. Availability, support and changes
Support and service levels are those expressly included in the selected plan. Custom development, bespoke integrations, on-site services, hardware and third-party charges are outside standard support unless agreed separately in writing.

## 10. Suspension and termination
We may suspend access where reasonably necessary to protect security, investigate suspected fraud, comply with law, address non-payment of a recurring plan or respond to a material breach. A Lifetime Hosted Licence does not become subject to ordinary monthly or annual expiry, and suspension of a lifetime entitlement must be supported by reasons and an audit record.

## 11. Intellectual property
MsikaFlo software, source code, designs, marks and platform technology remain owned by Indelible Technologies or its licensors.

## 12. Complaints and governing law
Contact indelibletechnologiesmw@gmail.com for service, billing, privacy or contractual complaints. These Terms are intended to be governed by the laws of the Republic of Malawi, subject to mandatory legal protections and the jurisdiction of competent courts.`,
  },
  privacy_policy: {
    title: 'Privacy Policy',
    version: '1.0-review',
    effectiveDate: 'To be inserted after legal review approval',
    content: `# MsikaFlo Privacy Policy

**Status: LEGAL AND TECHNICAL VERIFICATION REQUIRED — NOT YET APPROVED FOR CUSTOMER ACCEPTANCE**
**Provider:** Indelible Technologies
**Product:** MsikaFlo hosted SaaS
**Version:** 1.0-review
**Effective date:** To be inserted after legal review approval
**Privacy contact:** indelibletechnologiesmw@gmail.com

## 1. Purpose and scope
This Policy describes how personal information may be processed when people visit, register for or use MsikaFlo, including business owners, tenant administrators, employees, customers, suppliers and authorised users.

## 2. Parties and roles
A tenant business determines why it collects and uses personal information about its own customers, employees and suppliers (acting as controller), while Indelible Technologies hosts and supports the service as processor where applicable, and acts separately as controller for its own account administration, billing, security, support and legal compliance records.

## 3. Categories of information
MsikaFlo processes account and identity details, business profiles, branch/staff records, sales, stock and credit ledgers, merchant storefront customer contact details, payment verification references (never mobile-money PINs or passwords), audit/security logs, and support tickets.

## 4. Purposes and lawful grounds
Information is processed to create and administer tenant accounts, operate POS/inventory/reporting services, verify subscription payments, deliver support, secure and prevent fraud, maintain backups, and satisfy legal obligations under applicable Malawi law.

## 5. Individual rights and security
Individuals may exercise rights to access, correct, or request deletion of personal information subject to applicable law. Technical and organisational safeguards including tenant isolation and TLS encryption protect stored and transmitted data.

## 6. Personal-data incidents & complaints
Breach notifications and privacy inquiries are handled in line with applicable Malawi data protection requirements. Contact indelibletechnologiesmw@gmail.com for privacy questions.`,
  },
  subscription_and_billing_policy: {
    title: 'Subscription and Billing Policy',
    version: '1.0-review',
    effectiveDate: 'To be inserted after legal review approval',
    content: `# MsikaFlo Subscription and Billing Policy

**Status: LEGAL AND COMMERCIAL APPROVAL REQUIRED — NOT YET APPROVED FOR CUSTOMER ACCEPTANCE**
**Provider:** Indelible Technologies
**Version:** 1.0-review
**Effective date:** To be inserted after legal review approval
**Contact:** indelibletechnologiesmw@gmail.com

## 1. Plans and purchase information
MsikaFlo offers monthly subscriptions, annual subscriptions and a one-time Lifetime Hosted Licence. Before placing an order, the purchase screen displays the selected plan, limits, price, currency, payment channel details and legal terms.

## 2. Payment submission and verification
Customers pay using an approved payment channel (Airtel Money, TNM Mpamba, NBS Bank, National Bank/Mo626 or other Super Admin configured channel) and submit a unique transaction reference and evidence. Submission is pending until verified by Indelible Technologies. Duplicate references and duplicate approvals are blocked.

## 3. Monthly and annual subscriptions
Monthly (30 days) and annual (365 days) subscriptions run for the purchased period, include configured grace-period handling, and do not auto-charge payment wallets without customer action.

## 4. Lifetime Hosted Licence
The Lifetime Hosted Licence is purchased via a single one-time licence payment. Once verified, hosted access remains active without monthly or annual subscription renewals and includes standard technical support. It does not grant ownership of source code or infrastructure.

## 5. Receipts, payment history and security
Every tenant can view its payment submission status, verification outcome, activation date and audit-verified references inside Plan & Billing. Customers must never share mobile-money PINs or passwords.`,
  },
  refund_and_cancellation_policy: {
    title: 'Refund and Cancellation Policy',
    version: '1.0-review',
    effectiveDate: 'To be inserted after legal review approval',
    content: `# MsikaFlo Refund and Cancellation Policy

**Status: LEGAL REVIEW REQUIRED — NOT YET APPROVED FOR CUSTOMER ACCEPTANCE**
**Provider:** Indelible Technologies
**Version:** 1.0-review
**Effective date:** To be inserted after legal review approval
**Contact:** indelibletechnologiesmw@gmail.com

## 1. Scope and statutory rights
This Policy applies to monthly subscriptions, annual subscriptions and the Lifetime Hosted Licence under the laws of the Republic of Malawi. Nothing in this Policy removes any statutory withdrawal, refund or consumer right that cannot lawfully be excluded.

## 2. Recurring-plan cancellation
Recurring subscribers may discontinue future renewals at any time and export a complete JSON workspace backup before the end of an active period, or contact indelibletechnologiesmw@gmail.com for assistance.

## 3. Duplicate, mistaken or non-activated payments
If a verified payment is duplicated or fails to activate the contracted plan, Indelible Technologies will investigate promptly and either correct activation or issue an appropriate refund/remedy upon confirmation of the transaction reference.

## 4. Lifetime Hosted Licence
Because a Lifetime Hosted Licence is a one-time hosted purchase, future recurring cancellation does not apply. Any statutory withdrawal or refund request is assessed fairly against applicable Malawi law and the Lifetime Hosted Licence Agreement.

## 5. Submitting a request
Email indelibletechnologiesmw@gmail.com with the business name, plan, date, amount, payment reference and reason.`,
  },
  lifetime_licence_agreement: {
    title: 'Lifetime Licence Agreement',
    version: '1.0-review',
    effectiveDate: 'To be inserted after legal review approval',
    content: `# MsikaFlo Lifetime Hosted Licence Agreement

**Status: LEGAL REVIEW REQUIRED — NOT YET APPROVED FOR CUSTOMER ACCEPTANCE**
**Provider:** Indelible Technologies
**Product:** MsikaFlo hosted SaaS
**Version:** 1.0-review
**Effective date:** To be inserted after legal review approval
**Contact:** indelibletechnologiesmw@gmail.com

## 1. Grant and nature of the licence
Upon verification of the configured one-time purchase price, Indelible Technologies grants the named tenant business a non-exclusive, non-transferable right to access and use the hosted MsikaFlo SaaS service for the lifetime of the MsikaFlo product/service without recurring monthly or annual subscription licence fees.

## 2. Included hosted services & standard support
Includes continuous hosted SaaS access under the purchased tier entitlements and standard remote technical support via indelibletechnologiesmw@gmail.com at no extra recurring support fee.

## 3. Exclusions — Full System Ownership kept separate
This Lifetime Hosted Licence does NOT transfer or grant source code, copyright, intellectual property, Firebase/Cloudflare infrastructure ownership, domains, Super Admin access, private deployment rights, custom bespoke development, on-site visits, or other tenants' data. Full System Ownership / Private Deployment requires a separate commercial agreement.

## 4. Payment verification & permanent activation
Submission of a payment reference or screenshot does not automatically activate the licence. Activation occurs atomically only after Indelible Technologies verifies payment receipt against the named tenant and locks the unique transaction reference.

## 5. No automatic subscription expiry & security controls
A verified Lifetime Licence is exempt from ordinary monthly or annual subscription expiry checks. Indelible Technologies retains proportionate suspension or revocation authority only for documented security, fraud, legal compliance, or material breach with full audit logging.

## 6. Governing law
Intended to be governed by the laws of the Republic of Malawi, subject to mandatory legal protections.`,
  },
  acceptable_use_policy: {
    title: 'Acceptable Use Policy',
    version: '1.0-review',
    effectiveDate: 'To be inserted after legal review approval',
    content: `# MsikaFlo Acceptable Use Policy

**Status: LEGAL REVIEW REQUIRED — DRAFT PENDING MALAWI LEGAL REVIEW**
**Provider:** Indelible Technologies
**Product:** MsikaFlo hosted SaaS
**Version:** 1.0-review
**Effective date:** To be inserted after legal review approval
**Contact:** indelibletechnologiesmw@gmail.com

## 1. Lawful Business Conduct
Tenants and authorised users must operate MsikaFlo strictly for lawful business, retail, inventory, accounting and storefront operations under the laws of the Republic of Malawi.

## 2. Prohibited Technical & Security Activities
Users must not probe, bypass or circumvent authentication, Firebase security rules, tenant isolation boundaries, rate limits, licence controls or audit logs; upload malware or scripts; submit fabricated payment references or altered payment screenshots; or attempt unauthorised access to another tenant's records or Super Admin APIs.

## 3. Storefront & Commercial Content Standards
Merchants operating public WhatsApp storefronts are responsible for the accuracy, legality and pricing of listed products and must not publish unlawful, counterfeit, defamatory or deceptive content.

## 4. Enforcement
Violations may result in documented warning, temporary workspace suspension, or termination/revocation subject to Indelible Technologies audit controls and applicable Malawi law.`,
  },
  data_processing_and_protection_policy: {
    title: 'Data Processing and Data Protection Policy',
    version: '1.0-review',
    effectiveDate: 'To be inserted after legal review approval',
    content: `# MsikaFlo Data Processing and Data Protection Policy

**Status: LEGAL REVIEW REQUIRED — DRAFT PENDING MALAWI LEGAL REVIEW**
**Provider:** Indelible Technologies
**Product:** MsikaFlo hosted SaaS
**Version:** 1.0-review
**Effective date:** To be inserted after legal review approval
**Contact:** indelibletechnologiesmw@gmail.com

## 1. Scope & Roles under Applicable Data Protection Principles
This Policy outlines operational data-protection responsibilities between subscribing tenant businesses and Indelible Technologies for hosted business, staff and customer records processed within MsikaFlo.

## 2. Multi-Tenant Isolation & Confidentiality
Each tenant workspace is logically segregated in cloud storage and database rules. Indelible Technologies personnel access tenant metadata or backups strictly for authorised support, payment verification, security protection or business restoration requests.

## 3. Security Safeguards & Exports
Tenant administrators retain control over workspace backups (JSON export), user role assignments, password resets and staff offboarding. Sensitive payment credentials such as mobile-money PINs are never collected or stored.

## 4. Incident Cooperation & Retention
Suspected personal-data incidents or unauthorised access must be reported promptly to indelibletechnologiesmw@gmail.com so parties can assess, contain and satisfy statutory notification duties under applicable Malawi law.`,
  },
};

export async function sha256Text(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const hashBuf = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function buildLegalDocumentRecord(
  key: LegalDocumentKey,
  stored?: Partial<LegalDocumentRecord> | null,
): Promise<LegalDocumentRecord> {
  const fallback = DEFAULT_LEGAL_DRAFTS[key];
  const hasPublished = stored?.status === 'PUBLISHED' && Boolean(stored?.content);
  const activeContent = hasPublished
    ? String(stored?.content || '')
    : String(stored?.draftContent || stored?.content || fallback.content);
  const activeVersion = hasPublished
    ? String(stored?.version || '1.0')
    : String(stored?.draftVersion || stored?.version || fallback.version);
  const activeEffectiveDate = hasPublished
    ? String(stored?.effectiveDate || new Date(stored?.publishedAt || Date.now()).toISOString().slice(0, 10))
    : String(stored?.draftEffectiveDate || stored?.effectiveDate || fallback.effectiveDate);
  const status: LegalDocumentStatus = hasPublished
    ? 'PUBLISHED'
    : (stored?.status === 'ARCHIVED' || stored?.status === 'SUPERSEDED' ? stored.status : 'DRAFT');
  const documentHash = await sha256Text(
    `${key}|${activeVersion}|${activeEffectiveDate}|${activeContent.trim()}`,
  );

  return {
    id: key,
    title: String(stored?.title || fallback.title),
    version: activeVersion,
    effectiveDate: activeEffectiveDate,
    publishedAt: stored?.publishedAt ? Number(stored.publishedAt) : null,
    status,
    content: activeContent,
    documentHash,
    createdBy: String(stored?.createdBy || 'Indelible Technologies'),
    updatedAt: Number(stored?.updatedAt || 0),
    requiresReacceptance: Boolean(stored?.requiresReacceptance),
    isProvisionalDraft: status !== 'PUBLISHED',
    draftVersion: String(stored?.draftVersion || (hasPublished ? activeVersion : fallback.version)),
    draftContent: String(stored?.draftContent || activeContent),
    draftEffectiveDate: String(stored?.draftEffectiveDate || activeEffectiveDate),
    draftUpdatedAt: Number(stored?.draftUpdatedAt || stored?.updatedAt || 0),
    draftUpdatedBy: String(stored?.draftUpdatedBy || stored?.createdBy || 'Indelible Technologies'),
    publishedVersionId: stored?.publishedVersionId || null,
  };
}

export function getRequiredLegalKeysForScope(scope: LegalAcceptanceScope): LegalDocumentKey[] {
  // Only Terms of Service requires mandatory contractual acceptance during normal registration.
  if (scope === 'signup') {
    return ['terms_of_service'];
  }
  // Lifetime Hosted Licence checkout requires the Lifetime Agreement + Billing + Refund/Cancellation policies.
  if (scope === 'lifetime') {
    return [
      'lifetime_licence_agreement',
      'subscription_and_billing_policy',
      'refund_and_cancellation_policy',
    ];
  }
  // Re-acceptance can apply to any updated document flagged for customer re-acceptance.
  if (scope === 'reacceptance') {
    return ALL_LEGAL_DOCUMENT_KEYS;
  }
  // Monthly and Annual billing processes contextually apply Subscription & Billing + Refund & Cancellation policies.
  return [
    'subscription_and_billing_policy',
    'refund_and_cancellation_policy',
  ];
}

export function validateLegalAcceptanceSubmission(
  docsMap: Map<LegalDocumentKey, LegalDocumentRecord>,
  scope: LegalAcceptanceScope,
  submission?: LegalAcceptanceSubmission | null,
): { ok: true; matchedDocs: LegalDocumentRecord[] } | { ok: false; error: string } {
  if (!submission || submission.accepted !== true) {
    return {
      ok: false,
      error: 'Mandatory acceptance of all applicable MsikaFlo legal documents is required before continuing.',
    };
  }
  const submittedWording = String(submission.consentWording || '').trim();
  const expectedScopedWording = getLegalConsentWordingForScope(scope);
  if (submittedWording !== expectedScopedWording && submittedWording !== LEGAL_CONSENT_WORDING) {
    return {
      ok: false,
      error: 'Invalid or modified legal acceptance confirmation wording.',
    };
  }
  const requiredKeys = getRequiredLegalKeysForScope(scope);
  const submittedByKey = new Map<string, LegalAcceptanceSubmission['acceptedDocuments'][number]>();
  if (Array.isArray(submission.acceptedDocuments)) {
    for (const item of submission.acceptedDocuments) {
      if (item && item.documentId) submittedByKey.set(item.documentId, item);
    }
  }

  const matchedDocs: LegalDocumentRecord[] = [];
  for (const reqKey of requiredKeys) {
    const activeDoc = docsMap.get(reqKey);
    if (!activeDoc) {
      return { ok: false, error: `Required legal document "${reqKey}" could not be loaded.` };
    }
    const entry = submittedByKey.get(reqKey);
    if (!entry) {
      return {
        ok: false,
        error: `Please review and accept the ${activeDoc.title} before continuing.`,
      };
    }
    if (entry.scrolledToEnd !== true) {
      return {
        ok: false,
        error: `Please read to the end of "${activeDoc.title}" before accepting.`,
      };
    }
    if (
      String(entry.version || '') !== activeDoc.version ||
      String(entry.documentHash || '') !== activeDoc.documentHash
    ) {
      return {
        ok: false,
        error: `A newer version of "${activeDoc.title}" (${activeDoc.version}) is in effect. Please review the updated terms before continuing.`,
      };
    }
    matchedDocs.push(activeDoc);
  }

  return { ok: true, matchedDocs };
}

export async function getAllEffectiveLegalDocuments(
  readAllFromStore: () => Promise<Array<Partial<LegalDocumentRecord>>>,
): Promise<{ docs: LegalDocumentRecord[]; map: Map<LegalDocumentKey, LegalDocumentRecord> }> {
  const storedList = await readAllFromStore().catch(() => []);
  const storedMap = new Map<string, Partial<LegalDocumentRecord>>();
  for (const doc of storedList) {
    if (doc?.id) storedMap.set(doc.id, doc);
  }
  const docs = await Promise.all(
    ALL_LEGAL_DOCUMENT_KEYS.map((key) => buildLegalDocumentRecord(key, storedMap.get(key) || null)),
  );
  const map = new Map<LegalDocumentKey, LegalDocumentRecord>();
  for (const d of docs) map.set(d.id, d);
  return { docs, map };
}

export function isResendEmailConfigured(env: Pick<Env, 'RESEND_API_KEY'>): boolean {
  return Boolean(env.RESEND_API_KEY && String(env.RESEND_API_KEY).trim().length > 0);
}
