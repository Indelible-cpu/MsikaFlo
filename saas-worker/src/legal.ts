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
    version: '1.1-review',
    effectiveDate: 'To be inserted on approval',
    content: `# MsikaFlo Terms of Service

**Document status:** REVIEW DRAFT — NOT APPROVED FOR CUSTOMER ACCEPTANCE
**Version:** 1.1-review
**Provider:** Indelible Technologies (full registered legal name and registration details to be inserted before publication)
**Product:** MsikaFlo hosted business and point-of-sale service
**Effective date:** To be inserted on approval
**Contact:** indelibletechnologiesmw@gmail.com

> These Terms are a working draft. They are not a legal opinion or a claim of legal certification. The Provider must complete the approval items before publishing them as binding customer terms.

## 1. Contract documents and acceptance
These Terms govern access to and use of the hosted MsikaFlo service. The contract is made with the person or organisation identified in the order or account record ("Customer", "you"). A person accepting for an organisation confirms that they are authorised to bind it.

The contract consists of these Terms, the applicable Order Summary or quotation, the Privacy Policy, Subscription and Billing Policy, Refund and Cancellation Policy and, where purchased, the Lifetime Hosted Licence Agreement. A signed special term prevails over an inconsistent standard term to the extent of the conflict.

Before purchase or acceptance, the Customer must be able to review the applicable documents, check the order details and retain or retrieve the exact versions accepted. The Provider must record the Customer/tenant, acceptance timestamp and document versions.

## 2. Eligibility and account information
You must provide accurate business, account and billing information and keep it current. You must protect login credentials and devices, use individual staff accounts where available, promptly remove access that is no longer authorised and report suspected compromise to the Provider.

You are responsible for activity carried out through your accounts, except to the extent caused by the Provider's breach, negligence or other responsibility under applicable law. Do not share credentials in a way that undermines account security.

## 3. The service and plan information
MsikaFlo is provided as a hosted software service. Available plans, features and prices may change for new purchases. Your purchased entitlement is the plan and limits stated in the Order Summary at the time of purchase.

The Order Summary must clearly state the selected plan, price and currency, billing period or lifetime basis, included modules, limits, taxes, payment method, activation conditions and any optional charges. No feature, user limit, branch count, storage allowance or service level is included merely because it appears in marketing material; the accepted Order Summary controls.

## 4. Lifetime Hosted Licence
The Lifetime Hosted Licence is a one-time paid entitlement to hosted access for the lifetime of the MsikaFlo product/service. It includes standard technical support without a recurring support subscription fee and does not expire through the ordinary monthly or annual renewal process.

It is not ownership of MsikaFlo, its source code, intellectual property, hosting accounts, domains, deployment systems or infrastructure. Custom development, bespoke integrations, on-site work, hardware and third-party charges are excluded unless expressly included in the Order Summary. The separate Lifetime Hosted Licence Agreement governs the detailed lifetime entitlement.

## 5. Customer data and permitted processing
You retain your rights in business data that you submit to MsikaFlo. You authorise the Provider to host, store, transmit, back up and process it as reasonably necessary to provide, secure, maintain and support the service, comply with law and perform the contract.

The Customer is responsible for determining the purposes and lawful basis for personal information it collects about its staff, customers and suppliers, providing required notices and responding to requests concerning that information. The Provider may process such information on the Customer's documented instructions to operate the service. The Provider may separately process account, billing, security and support information for its own legitimate service and legal purposes. The actual roles are explained in the Privacy Policy and any data-processing agreement.

You must not submit information you have no right to use or disclose. You are responsible for the accuracy and lawfulness of information entered and for reviewing business records produced by the service.

## 6. Acceptable use
You must use MsikaFlo lawfully and for authorised business purposes. You must not:
- access or attempt to access another tenant's data or account;
- bypass authentication, role controls, tenant isolation, usage limits or security measures;
- introduce malicious code, disrupt service operation or interfere with another user's access;
- copy, reverse engineer, decompile, resell, sublicense or distribute the software except where a restriction is prohibited by law;
- use the service for fraud, unlawful transactions or infringement of another person's rights;
- upload information that you are not authorised to process;
- misuse support channels or impersonate another user.

The Provider may investigate suspected misuse and take proportionate action under section 12.

## 7. Fees, payments and activation
Fees, currency, taxes, accepted payment methods and billing periods are those shown in the Order Summary or accepted written quotation. A payment reference or submitted receipt is not confirmation of settlement.

Paid access activates only after an authorised reviewer verifies the payment and records the entitlement against the correct tenant. The Provider must retain a payment and activation audit record and take reasonable steps to prevent duplicate references or duplicate approvals. If a genuine payment is misallocated, the Provider will investigate and correct the record.

Never provide a mobile-money PIN, password or one-time security code to the Provider or another person claiming to verify a payment.

## 8. Recurring plans
Monthly and annual subscriptions apply for the period stated in the Order Summary. Renewal method, next payment date, price, grace period, cancellation method and consequences of late or missing payment must be disclosed before purchase. Automatic renewal must not be enabled without clear disclosure and valid authorisation.

The Provider may restrict a recurring plan for non-payment only in accordance with the accepted billing terms, notice and grace period, and mandatory law. A prepaid period will not be repriced retrospectively.

## 9. Availability, support and maintenance
The Provider will use reasonable efforts to operate, maintain and secure MsikaFlo. The service may occasionally be unavailable or degraded due to maintenance, updates, third-party provider issues, connectivity failures, security incidents or circumstances outside the Provider's reasonable control.

Support is limited to the support scope and channel stated for the Customer's plan. Standard technical support is included with a Lifetime Hosted Licence as described in its agreement. No uptime percentage, 24/7 coverage, fixed response or resolution time, emergency hotline or service credit is promised unless a current customer-facing SLA is specifically identified in the Order Summary.

The Provider will use reasonable efforts to give advance notice of planned maintenance likely to materially affect the service, where practicable. Emergency maintenance may occur without advance notice where needed to protect security, data integrity or stability.

## 10. Changes to the service
The Provider may update, improve, repair or replace features and underlying technology. It will use reasonable efforts to avoid unnecessary disruption. Where a change materially reduces a paid feature or affects a Customer's rights, the Provider will give notice where practicable and provide any alternative or remedy required by the accepted agreement or mandatory law.

A change to the terms will be versioned and notified as described in section 17. A revised policy will not silently rewrite an already paid lifetime entitlement.

## 11. Customer records and business responsibility
MsikaFlo is a business tool. You remain responsible for your business operations, stock counts, prices, accounting decisions, tax treatment, statutory filings, employee administration, customer communications and the accuracy of information you enter. You should review reports and reconcile critical transactions against your own business records.

The Provider does not act as your accountant, auditor, tax adviser, lawyer, bank or payment provider. Any calculations, reports or workflow assistance must be checked by you before being used for a legal, tax, employment or financial decision.

## 12. Suspension and termination
The Provider may temporarily suspend or restrict access where reasonably necessary to address a serious security risk, suspected fraud, unlawful use, a binding legal requirement, material breach or non-payment of a recurring plan after the disclosed notice and grace process.

Where practicable, the Provider will notify the Customer of the reason and provide a reasonable opportunity to remedy the issue. Urgent action may be taken first where delay would create material risk. Suspension and termination must be proportionate, documented and consistent with mandatory law.

A Lifetime Hosted Licence does not expire merely because a monthly or annual renewal date passes. It may be suspended or terminated only on a valid contractual or legal ground, through a proportionate process and subject to the Customer's rights and remedies.

## 13. Intellectual property
The Provider or its licensors retain all rights in MsikaFlo, including software, source code, designs, marks, documentation and platform technology. The Customer receives only the limited access and use rights expressly granted by its purchased plan.

Nothing in these Terms transfers source code, copyright, infrastructure, deployment rights, domain ownership or Super Admin privileges. Any different arrangement requires a separate signed agreement.

## 14. Privacy, confidentiality and security
The Privacy Policy describes personal information processing and the contact route for privacy requests. Each party must take reasonable care of confidential information received from the other and use it only for the contract's purposes, except where disclosure is authorised or required by law.

The Provider's security statements are limited to safeguards actually deployed and verified. No internet-connected service can be guaranteed absolutely secure. The Provider will handle personal-data incidents in accordance with applicable law and its incident-response procedures.

## 15. Disclaimers and liability
To the extent permitted by law, the service is provided subject to the features and limitations stated in the accepted Order Summary. The Provider does not warrant that every feature will be error-free or continuously available.

Nothing in these Terms excludes a warranty, statutory remedy, consumer right or liability that cannot lawfully be excluded. This draft does not create a liability cap, indemnity or exclusion of indirect loss. Any such provision must be expressly drafted, fair and approved for compliance with Malawi law before publication.

## 16. Complaints and disputes
For service, billing, privacy or contractual complaints, contact indelibletechnologiesmw@gmail.com and include the tenant/account name and a description of the issue. Do not include passwords, PINs or one-time security codes.

The Provider will review complaints and communicate the next steps. These Terms are intended to be governed by the laws of the Republic of Malawi, subject to mandatory legal protections and the jurisdiction of competent courts. Nothing prevents a consumer from exercising a right to complain to a competent regulator or authority.

## 17. Changes, notices and electronic records
Each revised document must carry a new version number and effective date. The Provider will give notice of material changes through an appropriate account, email or in-app channel. Where a change materially affects a Customer's rights, paid entitlement or processing of personal information, the Provider will obtain fresh acceptance or consent where required by law.

The Provider will retain previous accepted versions and evidence of acceptance for the period required by law and its approved retention schedule. The Customer should retain its Order Summary and accepted terms.

## 18. Contact and provider identity
Support, billing and privacy contact: indelibletechnologiesmw@gmail.com
Provider's registered legal name, registration number and physical/business address: to be completed before publication.

---
Approval items: Confirm provider legal identity and address; customer and consumer classification; actual plan/feature limits; order and electronic acceptance flow; payment and renewal rules; support commitments; privacy and data-processing arrangements; complaint handling; liability wording; and dispute provisions. Obtain appropriate Malawi legal and accounting review before publication.`,
  },
  privacy_policy: {
    title: 'Privacy Policy',
    version: '1.1-review',
    effectiveDate: 'To be inserted on approval',
    content: `# MsikaFlo Privacy Policy

**Document status:** REVIEW DRAFT — TECHNICAL AND DATA-PROTECTION VERIFICATION REQUIRED
**Version:** 1.1-review
**Provider:** Indelible Technologies (full registered legal name and address to be inserted before publication)
**Effective date:** To be inserted on approval
**Privacy contact:** indelibletechnologiesmw@gmail.com

> This draft describes intended practices, not verified facts about every production data flow. The Provider must check the live application, database schemas, hosting configuration, logs, connected providers and operational procedures before publishing it.

## 1. Purpose and scope
This Policy explains how personal information may be processed when people visit, register for or use MsikaFlo, including business owners, tenant administrators, employees, customers, suppliers and other authorised users.

MsikaFlo is a hosted business and point-of-sale service. The information processed depends on the features enabled by a tenant and the information that tenant chooses to enter. This Policy should be read with the Terms of Service and, where applicable, a data-processing agreement.

## 2. Who is responsible for the information
The responsible party depends on the processing activity.

A tenant business will generally decide why it collects and uses information about its own customers, employees and suppliers. For those activities, the tenant may act as the data controller and Indelible Technologies may act as a data processor when it hosts and supports MsikaFlo on the tenant's behalf.

Indelible Technologies may separately act as a data controller for its own account administration, billing, payment verification, service security, fraud prevention, support communications and legal-compliance records.

The parties must document their actual roles and responsibilities for each processing activity. A data-processing agreement should be made available where required. The full registered legal name and contact address of the responsible Provider must be inserted before publication.

## 3. Information that may be processed
Depending on the modules used and the information entered, MsikaFlo may process:
- Account and identity information: names, usernames, email addresses, telephone numbers, role and account status.
- Business information: tenant and branch profiles, business contact details, staff and supplier records.
- Sales and stock information: products, prices, stock movements, invoices, receipts, sales, returns, credit balances and transaction histories.
- Customer information: names, telephone numbers, delivery or contact details and purchase history entered by a tenant.
- Payment and billing information: plan, amount, currency, payment channel, transaction reference, verification status and billing history. Customers must not provide mobile-money PINs, passwords or one-time security codes.
- Technical and security information: authentication identifiers, access logs, device/browser details, diagnostic events, audit records and security signals.
- Support information: support messages, attachments, screenshots and other information a user chooses to provide.

This list is indicative, not confirmation that every category is collected in every deployment. Before publication, the Provider must compare it with live database schemas, application forms, logs, offline storage, analytics and connected services. Any national identity number, biometric-related credential, health information or other sensitive category must be specifically verified, justified and described accurately.

## 4. Why information is used
Depending on the relevant activity and lawful basis, information may be used to:
- create and administer user accounts and tenant workspaces;
- provide sales, point-of-sale, inventory, reporting and other enabled functions;
- record and reconcile payments, subscriptions and licences;
- authenticate users, enforce roles and separate tenant access;
- provide customer support and investigate reported defects;
- maintain, troubleshoot and improve the security and reliability of the service;
- detect fraud, misuse, unauthorised access and payment duplication;
- maintain backups and business records;
- send service, security, billing and legal notices;
- comply with legal obligations and establish, exercise or defend legal claims.

The responsible controller must identify and document the lawful basis for each purpose under Malawi law. Consent must not be used as a blanket substitute for another appropriate lawful basis. Where consent is relied upon, it must meet legal requirements and be capable of withdrawal where the law provides.

## 5. Notices and individual rights
Where required by law, the responsible controller must provide information at or before collection, including its identity and contact details, purposes and lawful basis, retention information, relevant rights, complaint route and whether information will be transferred outside Malawi.

Subject to applicable law and any lawful restrictions, individuals may have rights to request access to their personal information, correction of inaccurate information, erasure, restriction or objection to certain processing, withdrawal of consent where consent is the basis, and other rights provided by law.

Requests about information a tenant controls—such as its staff, customers or suppliers—should normally be directed to that tenant. The tenant should contact Indelible Technologies where it needs assistance with information held by MsikaFlo. Requests about Indelible Technologies' own controller activities may be sent to indelibletechnologiesmw@gmail.com.

The Provider may need to verify identity and authority before acting. A request will be handled within the period required by applicable law. Legal retention duties, another person's rights, security and other statutory exceptions may affect whether a request can be fulfilled in full.

Individuals may also have a right to complain to the Malawi Data Protection Authority.

## 6. Service providers and international transfers
To operate MsikaFlo, the Provider may use third-party hosting, database, authentication, storage, communications, monitoring, payment or other technology providers. The actual provider list, services used, data locations, sub-processors and access locations must be verified against the production configuration and documented before publication.

The use of a provider's brand or headquarters does not establish where data is stored or accessed. The Provider must not claim that all data is stored in Malawi unless this has been verified.

Under the Malawi Data Protection Act, 2024, cross-border transfers are subject to statutory conditions. Before transferring personal data outside Malawi, the responsible controller and processor must identify the destination and recipient, document the transfer basis and put in place the protection required by law. A record of the transfer basis must be maintained.

## 7. Security
The Provider is responsible for maintaining appropriate technical and organisational safeguards for the processing it controls. Safeguards should be proportionate to the nature of the information and risks and may include access restrictions, authentication, tenant separation, secure transmission, logging, backup controls, staff confidentiality and incident handling.

Specific claims about encryption standards, access-control design, backup frequency, disaster recovery, offline caches, key management, monitoring or penetration testing must be made only after they have been verified in the deployed service. No internet-connected service can guarantee absolute security.

Users must protect their credentials and devices, use authorised accounts and report suspected compromise promptly.

## 8. Retention, export and deletion
Personal information must not be retained longer than necessary for its purpose, subject to contractual needs, security, dispute resolution and legal retention duties.

The Provider must maintain and follow a retention schedule covering, as applicable:
- tenant business and transaction records;
- account and staff records;
- payment, invoice and accounting records;
- support communications and attachments;
- authentication, audit and security logs;
- backups and disaster-recovery copies;
- offline or locally cached copies on user devices;
- closed, suspended or deleted tenant accounts.

A Customer may request an export of its tenant information through the published support channel. The Provider will explain the available format, scope, identity checks, reasonable technical limitations and any lawful charges before processing the request. Export capability must not be promised for a format that the live system cannot produce.

Deletion requests will be assessed against the applicable law and retention duties. Where data is held in backups, deletion may take effect as those backups expire under the approved schedule, provided the data is protected and not restored for ordinary use. Users should sign out of shared devices and clear locally stored information where the application provides that option.

## 9. Personal-data incidents
The Provider will maintain an incident-response process to identify, contain, investigate and document suspected personal-data breaches. The process must identify the controller and processor responsibilities and provide a way to escalate incidents promptly.

The Malawi Data Protection Act, 2024 requires a controller to notify the Data Protection Authority within 72 hours of becoming aware of a personal-data breach. Where the breach is of high risk to the rights and freedoms of a data subject, the controller must notify the affected data subject within 72 hours. A processor must notify the controller within 72 hours of becoming aware of a breach occurring during processing. The responsible parties must assess the incident, preserve relevant records, mitigate harm and provide the required information.

The Provider must not promise that every incident will be resolved within a fixed number of hours. The priority is timely escalation, containment and compliance with statutory notification duties.

## 10. Children and sensitive information
MsikaFlo is a business service and is not intended for independent use by children. A tenant must not enter children's information or sensitive personal information unless it has a lawful basis and has implemented the safeguards required by law.

The Provider must verify whether the live product collects national identifiers, biometric-related credentials, passkey metadata or other sensitive categories. Raw biometric samples must not be described as absent or present without technical verification of the relevant authentication flows and providers.

## 11. Cookies, local storage and offline data
The application may use browser storage, local databases, service workers, cookies or similar technologies to maintain sessions, support offline functionality, cache application resources or synchronise business records. The exact technologies, data stored and retention periods must be confirmed for the current release.

Users of shared or public devices should sign out after use and avoid saving credentials. Tenant administrators should manage device access and staff accounts. The Provider must document how locally cached information is cleared, synchronised and handled when an account is closed.

## 12. Communications
The Provider may send service-related messages about account access, security, billing, support, maintenance and material policy changes. Marketing communications, where used, must have an appropriate legal basis and provide any opt-out required by law. The Provider must not use tenant business data for unrelated advertising or sell personal information.

## 13. Changes to this Policy
A revised Policy will carry a new version number and effective date. The Provider will give notice of material changes and obtain renewed acknowledgement or consent where required by law. Previous versions and evidence of acceptance will be retained under the approved record-retention schedule.

## 14. Contact
Privacy and personal-information requests may be sent to:

Indelible Technologies
Email: indelibletechnologiesmw@gmail.com
Registered legal name and physical/business address: to be completed before publication.

---
Technical and legal verification checklist: Confirm the legal entity and DPO/privacy contact; actual controller/processor roles; data categories and sensitive data; Firebase, Cloudflare and all other production providers; data residency and access locations; cross-border transfer mechanism; registration obligations under the Data Protection Act and 2025 Registration Regulations; lawful bases; retention schedule; export/deletion processes; offline caches; security controls; incident playbook; and rights-request workflow. Do not publish technical or legal claims until verified.`,
  },
  subscription_and_billing_policy: {
    title: 'Subscription and Billing Policy',
    version: '1.1-review',
    effectiveDate: 'To be inserted on approval',
    content: `# MsikaFlo Subscription and Billing Policy

**Document status:** REVIEW DRAFT — LEGAL AND COMMERCIAL APPROVAL REQUIRED
**Version:** 1.1-review
**Provider:** Indelible Technologies (full registered legal name to be inserted before publication)
**Effective date:** To be inserted on approval
**Billing contact:** indelibletechnologiesmw@gmail.com

> This policy describes the intended billing rules. It must match the live purchase screens, payment-review process and backend entitlement logic before it is published.

## 1. Plans and pre-purchase information
MsikaFlo may offer monthly subscriptions, annual subscriptions and a one-time Lifetime Hosted Licence. The exact plans available at any time are those displayed in the current Order Summary or accepted written quotation.

Before the Customer pays, the Order Summary must state:
- plan name and included modules/features;
- number of users, branches, devices, storage and any transaction or usage limits;
- price, currency and whether applicable taxes are included or added;
- payment channel and intended recipient;
- billing period, renewal method or one-time lifetime basis;
- activation conditions and expected activation process;
- cancellation, suspension and refund terms;
- any optional service or third-party charge.

A marketing page does not override the accepted Order Summary. Do not advertise unlimited use, an unlisted feature or a guaranteed service level unless it has been approved and can be delivered.

## 2. Payment channels and customer safety
Customers must use only the payment channels and recipient details shown in the current Order Summary or an authorised written quotation. The Provider must keep the approved payment-channel and recipient list current.

Customers must submit the transaction reference and reasonable evidence needed to reconcile payment. The Provider will never need a Customer's mobile-money PIN, password, card security code or one-time authentication code. Customers must not send these credentials to support staff or anyone claiming to verify a payment.

## 3. Verification and activation
A submitted payment reference or screenshot is not proof that funds have settled. A payment remains pending until an authorised reviewer verifies the amount, currency, recipient and transaction reference.

The reviewer must record the result against the correct Customer and tenant. The system or operating procedure must prevent a single reference from being applied to multiple purchases and prevent duplicate approvals from creating duplicate entitlement periods. The Customer should receive a status message for pending, approved or rejected submissions. A rejection should state a useful reason and explain what evidence or correction is needed, where appropriate.

A paid plan activates only after verification and recording. If the Provider receives a payment but attaches it to the wrong tenant, the Provider must investigate and correct the allocation without requiring a second payment.

## 4. Monthly subscriptions
A monthly subscription grants access for the start and end dates shown in the Customer's account or Order Summary. Before payment, the Customer must be told whether the subscription:
- renews automatically with the Customer's valid authorisation; or
- requires the Customer to make a new payment for each period.

If manual renewal applies, the Provider must show the due date, any grace period and what happens if payment is not received. If automatic renewal is offered, the price, frequency, payment authority and cancellation method must be clearly disclosed before authorisation. The Provider must not imply automatic renewal where the live system requires manual payment.

## 5. Annual subscriptions
An annual subscription applies for the exact dates and period shown in the Order Summary (twelve months only where the order expressly states that period). The renewal method, next due date, price and any proposed price change must be communicated before renewal. A price change does not apply retrospectively to a prepaid period.

## 6. Lifetime Hosted Licence
The Lifetime Hosted Licence is purchased through a single one-time licence payment. After verification and activation, it grants hosted access for the lifetime of the MsikaFlo product/service, as defined in the separate Lifetime Hosted Licence Agreement.

No monthly or annual MsikaFlo licence subscription fee and no recurring standard-support subscription fee is charged to maintain this entitlement. Standard technical support is included in the one-time price. The entitlement is not ownership of the software, source code or infrastructure.

The Lifetime Hosted Licence does not automatically include unlimited users, branches, storage, transactions, custom development, bespoke integrations, hardware, on-site work or third-party services. All included modules and limits must be stated in the accepted Order Summary. A lifetime entitlement must not be assigned an ordinary monthly or annual expiry date in the billing system.

## 7. Receipts and payment history
The Provider should issue or make available a receipt or transaction record showing, as applicable:
- Customer and tenant;
- plan and included package;
- amount, currency and tax treatment;
- payment date, payment channel and transaction reference;
- verification status and date;
- subscription start/end date or lifetime activation date;
- receipt or invoice identifier.

Payment and approval records must be access-controlled and retained under the Provider's approved financial-record retention schedule. Records must be sufficient to investigate disputes, refunds, reversals and duplicate references.

## 8. Failed, late, reversed or unverified payments
If a payment cannot be verified, the Provider may request clarification or reject the submission with a reason. The Customer should contact the Provider if funds were deducted but the payment remains unverified.

A recurring subscription may be restricted for non-payment only after the notice and grace process disclosed in the accepted Order Summary and subject to mandatory law. If a payment is reversed, disputed or charged back, the Provider will investigate and give the Customer an opportunity to provide evidence where practicable. Any restriction must be proportionate and documented.

A Lifetime Hosted Licence must not be automatically expired because a monthly or annual renewal date passes. A verified one-time lifetime payment must not be treated as a recurring payment.

## 9. Cancellation and renewal changes
The Customer may request cancellation through a self-service method only if that method is actually available in the account, or by emailing indelibletechnologiesmw@gmail.com. The Order Summary must state the cancellation deadline, effective date, whether cancellation stops future renewal or ends current access, and how confirmation is provided.

For a manually renewed plan, cancellation means the Customer does not purchase a further period; prepaid access continues until the paid period ends unless the accepted terms or law provide otherwise. For an authorised automatic renewal, the Provider must stop future charges after a valid cancellation request received within the disclosed deadline.

A Lifetime Hosted Licence has no recurring renewal to cancel. A request to terminate or close the Customer's account does not by itself remove statutory refund rights or the Provider's data-handling obligations.

## 10. Price changes and taxes
The Provider may change prices for future purchases or renewal periods by giving notice before the Customer commits to the new price. A price change does not increase a period already paid for. The Customer must be shown the total payable amount before confirming an order.

The Provider must confirm with its accountant whether it is VAT-registered, the applicable tax treatment, invoice requirements and any other tax obligations. This policy does not promise that a displayed price is tax-inclusive unless the Order Summary expressly says so.

## 11. Refunds and billing disputes
Refunds, electronic-contract withdrawal rights, duplicate payments, failed activation and cancellation are governed by the Refund and Cancellation Policy and mandatory Malawi law. A Lifetime Hosted Licence is not automatically non-refundable. Where a refund is due, the Provider will use the legally required timeframe and payment method.

Billing disputes should be sent to indelibletechnologiesmw@gmail.com with the tenant, plan, date, amount and reference. Customers must not send secret credentials.

## 12. Electronic orders and records
Before final confirmation, the purchase flow should allow the Customer to review and correct order details and should acknowledge receipt of the order electronically. The Provider must retain the Order Summary, accepted policy versions, payment evidence, verification decision and activation or renewal record for the applicable legal and business retention period.

## 13. Contact
Billing, payment verification, receipts, renewal and cancellation enquiries: indelibletechnologiesmw@gmail.com.

---
Approval checklist: Confirm current plan catalogue and limits; live payment channels and recipients; currency and tax treatment; manual/automatic renewal behaviour; grace periods; cancellation deadlines; receipts and invoice fields; payment reversal process; refund authority and audit controls; and that the billing backend treats lifetime entitlements separately from recurring subscriptions. Do not publish a rule that the live system does not enforce.`,
  },
  refund_and_cancellation_policy: {
    title: 'Refund and Cancellation Policy',
    version: '1.1-review',
    effectiveDate: 'To be inserted on approval',
    content: `# MsikaFlo Refund and Cancellation Policy

**Document status:** REVIEW DRAFT — LEGAL REVIEW REQUIRED
**Version:** 1.1-review
**Provider:** Indelible Technologies (full registered legal name to be inserted before publication)
**Effective date:** To be inserted on approval
**Contact:** indelibletechnologiesmw@gmail.com

> This policy is intended to preserve customer rights and set a fair process. It is not a legal opinion. The Provider must confirm the application of Malawi consumer and electronic-transactions law to each plan before publication.

## 1. Scope and customer rights
This Policy applies to monthly subscriptions, annual subscriptions and the one-time Lifetime Hosted Licence. It must be read with the Terms of Service, Subscription and Billing Policy, the applicable Order Summary and mandatory Malawi law.

Nothing in this Policy excludes or reduces a statutory right to withdraw, cancel, obtain a refund or seek another remedy where that right cannot lawfully be excluded. A plan being labelled "digital", "software", "business" or "lifetime" does not by itself decide every legal question about a Customer's rights.

## 2. Electronic-contract cooling-off rights
Section 35 of Malawi's Electronic Transactions and Cyber Security Act, 2016 provides a consumer with a right to withdraw from a contract concluded by electronic means within seven days for services, subject to the statutory terms and exceptions. The Act also provides for reimbursement of sums paid within fourteen days after cancellation and identifies exceptions, including contracts relating to software and services that started with the consumer's consent before the end of the seven-day period.

The precise application of section 35 to a hosted SaaS subscription, a Lifetime Hosted Licence, the nature of the Customer (consumer or business) and the way MsikaFlo is activated must be confirmed by Malawi legal advice. The Provider must not assume that every purchase is exempt merely because MsikaFlo is software, nor that every business customer is necessarily a consumer.

Where a statutory withdrawal right applies, the Provider will honour it without imposing a penalty and will reimburse the sums due within the statutory period. The refund will be made using a payment mode agreed with the Customer; if no mode is agreed, the Act provides for reimbursement using the same mode by which the Customer paid. Any statutory exception will be relied upon only where it genuinely applies and has been appropriately disclosed.

## 3. Requesting a cancellation
A Customer may request cancellation:
- through an in-account cancellation control, but only if that control is available and functioning; or
- by emailing indelibletechnologiesmw@gmail.com with the subject "MsikaFlo Cancellation Request".

The Customer should include the account/tenant name, plan, contact details and requested cancellation date. The Provider may request reasonable information to verify the account. A cancellation request is not complete merely because a message is drafted; the Provider should acknowledge receipt and confirm the effective date.

For a manually renewed monthly or annual plan, cancellation normally prevents the Customer from purchasing a further period; prepaid access continues to the end of the paid period unless the accepted Order Summary or law provides otherwise. For an authorised automatic renewal, a valid request received before the disclosed cancellation deadline must stop the next renewal charge. The actual deadline and system process must be stated before purchase.

## 4. Refund requests
A Customer may request a refund by emailing indelibletechnologiesmw@gmail.com with the subject "MsikaFlo Refund Request". Include:
- account or tenant name;
- Customer name and contact details;
- plan and date of purchase;
- amount and currency;
- payment channel and transaction reference;
- reason for the request;
- relevant supporting evidence, if available.

Do not send a mobile-money PIN, password, card security code or one-time authentication code. The Provider may request reasonable information to verify the Customer and transaction.

The Provider will acknowledge the request and assess it against the accepted Order Summary, this Policy, the Refund and Cancellation Policy, the circumstances and mandatory law. The final published version must state a response target only after the Provider has confirmed it can consistently meet that target.

## 5. Non-activation after payment
If a Customer has paid but the purchased plan has not been activated, the Provider will investigate the payment and tenant record. If payment is verified, the Provider will correct the activation promptly or provide the refund or other remedy required by the contract and law if it cannot provide the purchased entitlement.

A Customer should not be asked to pay again solely because the Provider has attached a verified payment to the wrong tenant or failed to record an activation correctly.

## 6. Duplicate, mistaken or excess payments
If a Customer believes a payment was duplicated, sent to the wrong authorised recipient or made in error, they should contact the Provider promptly with each transaction reference and the relevant evidence.

The Provider will reconcile the records. Where a duplicate or excess payment is confirmed and a refund or correction is due, the Provider will arrange it using the agreed or legally required payment method and retain an audit record of the decision and transaction.

## 7. Service problems and failure to deliver
If MsikaFlo is materially unavailable, a paid feature is not supplied, or the Provider materially fails to deliver the contracted plan, the Customer should report the issue through the support channel. The Provider will investigate and, where appropriate, restore the service, correct the issue, provide an agreed alternative or apply another remedy required by the contract or law.

A temporary interruption does not automatically create a right to a full refund in every case. Equally, the Provider will not use this statement to avoid a refund or other remedy that is legally due.

## 8. Lifetime Hosted Licence
The Lifetime Hosted Licence is a one-time purchase and does not renew monthly or annually. Cancellation of future renewal is therefore not applicable.

The licence is not automatically non-refundable. A withdrawal or refund request will be assessed under mandatory law, the accepted Lifetime Hosted Licence Agreement and the facts of the case. This includes non-activation after verified payment, duplicate payment, material failure to provide the paid hosted entitlement and product retirement contrary to the accepted agreement.

If MsikaFlo is discontinued, the Provider's obligations concerning notice, data export and any remedy will be determined by the Lifetime Hosted Licence Agreement and mandatory law. The Provider must not promise a particular compensation or migration package unless it has approved and can deliver it.

## 9. Refund method and processing
Where a refund is approved or legally required, the Provider will confirm:
- the amount and currency;
- the payment method;
- any information needed to complete the refund;
- the expected processing steps.

Statutory refund deadlines take priority over any internal processing target. For an electronic consumer-contract withdrawal under section 35, the Act requires reimbursement within fourteen days after cancellation, subject to the law's terms. The Provider will not substitute an internal target that extends a statutory deadline.

The Provider must record the request date, supporting evidence, reviewer, decision, reason, approved amount, authorisation and completed payment reference. Refunds should be made to the original payer or another verified recipient where legally and operationally appropriate.

## 10. Complaints and escalation
If the Customer disagrees with a decision, they may reply to the decision email and ask for a review, providing any additional evidence. This internal review does not remove the Customer's right to approach a competent regulator, consumer authority or court.

## 11. Contact
Refund, cancellation and billing requests: indelibletechnologiesmw@gmail.com.

---
Approval checklist: Obtain a Malawi legal determination on the application of section 35 of the Electronic Transactions and Cyber Security Act, 2016 to hosted SaaS, software, immediate activation and business customers; confirm consumer-law obligations; approve cancellation deadlines and live system behaviour; define refund authorisation and payment procedures; and test the complete customer journey before publication.`,
  },
  lifetime_licence_agreement: {
    title: 'Lifetime Licence Agreement',
    version: '1.1-review',
    effectiveDate: 'To be inserted on approval',
    content: `# MsikaFlo Lifetime Hosted Licence Agreement

**Document status:** REVIEW DRAFT — NOT APPROVED FOR CUSTOMER ACCEPTANCE
**Version:** 1.1-review
**Provider:** Indelible Technologies (full registered legal name and registration details to be inserted before publication)
**Product:** MsikaFlo hosted business and point-of-sale service
**Effective date:** To be inserted on approval
**Contact:** indelibletechnologiesmw@gmail.com

> This agreement is a working commercial draft, not a legal opinion or a statement that the provider has been legally certified. Complete the approval items at the end before using it with customers.

## 1. Parties, order and acceptance
This Agreement is between the provider identified above ("Provider", "we", "us") and the customer named in the Order Summary ("Customer", "you"). The Order Summary must identify the Customer's legal or trading name, the MsikaFlo tenant, the person accepting, the selected package, the one-time price and currency, payment details, included modules and limits.

A person accepting for a company, partnership or other organisation confirms that they are authorised to accept on its behalf. The Customer must be given access to this Agreement, the Terms of Service, Privacy Policy and Refund and Cancellation Policy before paying or accepting. The accepted document version and acceptance date/time must be retained and made available to the Customer.

## 2. Grant: lifetime hosted access only
After the one-time purchase price has been received, verified and recorded against the correct tenant, the Provider grants the Customer a limited, non-exclusive, non-transferable right to access and use the hosted MsikaFlo service for the lifetime of the MsikaFlo product/service, subject to this Agreement and mandatory law.

"Lifetime" means the period during which the MsikaFlo hosted product/service is operated and made available by the Provider. It does not mean the lifetime of the Customer, its owner, a staff member, a device or a particular business. It is not a promise that the service, any third-party provider, infrastructure or every feature will exist forever. The Provider must nevertheless act consistently with this paid entitlement and may not treat it as an ordinary monthly or annual subscription.

This is a hosted-service licence only. It is not a sale, assignment or transfer of the software or any intellectual property.

## 3. One-time price and what it covers
The Customer pays the one-time price shown in the accepted Order Summary. No monthly or annual MsikaFlo licence subscription fee and no recurring standard-support subscription fee is payable to maintain the Lifetime Hosted Licence.

The licence includes:
- hosted access to the standard MsikaFlo modules expressly listed in the Order Summary;
- the stated user, branch, storage, transaction or other usage limits;
- standard technical support described in section 6;
- ordinary maintenance and generally released updates to the included standard service, subject to section 8.

The Order Summary must state any feature exclusions, limits, taxes and optional charges before payment. The word "lifetime" does not mean unlimited users, branches, storage, transactions, customisation or third-party services.

## 4. No transfer of ownership or infrastructure
The Customer receives no right or ownership in:
- source code, repositories, software copyright, trademarks, designs, proprietary know-how or other intellectual property;
- Firebase, Cloudflare, hosting, database, cloud, domain, email, payment-provider or other infrastructure accounts;
- deployment pipelines, production credentials, administrative keys or platform-wide Super Admin privileges;
- another tenant's environment or information.

The Customer must not copy, modify, reverse engineer, decompile, resell, sublicense, distribute, independently host or create a competing product from MsikaFlo, except to the extent a restriction is prohibited by law. A private deployment, source-code licence, intellectual-property assignment or transfer of system ownership requires a separate written agreement and price.

## 5. Payment verification and activation
Payment is made only through a channel identified in the Order Summary or an authorised written quotation. The Customer must submit the transaction reference and reasonable evidence requested for reconciliation. A screenshot, receipt or submitted reference is not by itself confirmation that funds have settled.

The licence becomes active only when an authorised Provider reviewer:
1. verifies that the payment has been received;
2. confirms the amount, currency and transaction reference;
3. records the purchase against the correct Customer and tenant; and
4. confirms activation to the Customer.

The Provider must maintain an auditable record of the verification and activation. A transaction reference must not be used to activate more than one purchase. If payment is received but attached to the wrong tenant, the Provider must investigate and correct the record without charging the Customer again.

## 6. Standard technical support included
Standard technical support is included in the one-time Lifetime Hosted Licence price at no additional recurring support subscription charge. Support is provided remotely through indelibletechnologiesmw@gmail.com or another support channel that the Provider formally publishes.

Included standard support covers reasonable assistance with:
- account access and ordinary use of included standard features;
- explaining existing product functionality;
- investigating reproducible defects in the standard hosted service;
- guidance on supported configuration and routine service updates.

Support is not a promise of 24-hour staffing, instant response, a guaranteed resolution time, uninterrupted availability or unlimited assistance. The Provider will acknowledge and handle requests within its published support arrangements and will communicate material progress where reasonably practicable.

Unless expressly included in the Order Summary, standard support does not include custom feature development, bespoke reports, new integrations, data-entry services, recovery of information that the Customer deleted or failed to preserve, on-site visits, hardware repair or replacement, internet/mobile-network service, payment-provider charges, third-party subscriptions, extensive training or work made necessary by unauthorised modification, misuse or unsupported equipment. Such work may be separately quoted and will not be charged without the Customer's prior approval.

No internal operational SLA is incorporated merely because it exists. Uptime targets, service credits, emergency hotlines and fixed response or resolution times apply only if a current customer-facing SLA is specifically identified and incorporated in the Order Summary.

## 7. Customer data and data protection
As between the parties, the Customer retains its rights in business data that it submits to MsikaFlo. The Customer authorises the Provider to host, store, transmit, back up and otherwise process that data only as reasonably necessary to provide, secure, maintain and support the service, comply with law and perform this Agreement.

The parties' data-protection roles depend on the activity. The Customer will generally determine why it processes information about its own staff, customers and suppliers; the Provider may process that information on the Customer's instructions to operate MsikaFlo. The Provider may separately determine purposes for its own account administration, billing, security, fraud prevention and support records. The Privacy Policy and any applicable data-processing agreement describe the arrangement.

The Customer is responsible for ensuring it is entitled to enter the data and has given individuals required notices. The Provider will use the data only consistently with the applicable contract, documented instructions and law.

Data export, retention, deletion, backup and offline-device handling are governed by the Privacy Policy and the data procedures published for the service. Before purchase, the Provider must make available a practical description of the available export method and any limits. A Customer should maintain its own appropriate business records and independent copies of critical information.

## 8. Maintenance, updates and service changes
The Provider may maintain, secure, repair and update MsikaFlo. It will use reasonable efforts to minimise disruption and, where practicable, give advance notice of planned maintenance likely to materially affect use. Emergency work may be performed without advance notice where reasonably necessary to protect security, data integrity or service stability.

The Provider may change or replace technology and infrastructure where reasonably necessary, provided it does not use that power to remove the substance of a paid entitlement arbitrarily. If a material change significantly reduces an included feature or materially affects the Customer's ability to use the service, the Provider will give notice where practicable and consider a reasonable alternative or remedy consistent with the Agreement and mandatory law.

## 9. Product retirement and continuity
The Provider intends to operate MsikaFlo as a continuing product but does not promise perpetual operation or perpetual availability of any third-party platform. If the Provider decides to discontinue MsikaFlo, it will, where practicable:
- provide reasonable advance notice explaining the proposed retirement;
- allow a reasonable period for the Customer to access and export its available data;
- explain the available export format and any practical limitations;
- take reasonable steps to protect and then securely dispose of data in accordance with the Privacy Policy and applicable retention duties; and
- communicate any migration option or other remedy being offered.

The Provider must approve a minimum notice period, export window and remedy for early retirement before offering this licence. Nothing in this section authorises arbitrary cancellation or removes a remedy that the Customer has under mandatory law.

## 10. Customer responsibilities
The Customer must:
- keep account and contact details accurate;
- protect passwords, devices and access credentials and promptly report suspected compromise;
- assign staff access only where needed and remove access when no longer authorised;
- use MsikaFlo lawfully and within the Order Summary limits;
- review sales, stock, financial and other business records and maintain any records required by law;
- avoid entering information it has no right to process;
- not attempt to access another tenant, bypass security or interfere with the service.

The Customer remains responsible for its business decisions, statutory filings, tax treatment, accounting review, prices, stock counts and the accuracy of information it enters.

## 11. Suspension and termination
The Provider may temporarily restrict or suspend access where reasonably necessary to address a serious security risk, suspected fraud, unlawful use, a binding legal requirement or a material breach of this Agreement. Where practicable, the Provider will give notice, explain the reason and allow a reasonable opportunity to remedy the issue. Urgent action may be taken first where delay would create material risk.

Any suspension or termination must be proportionate, documented and consistent with mandatory law. A Lifetime Hosted Licence must not expire merely because a monthly or annual renewal date passes or because the Customer does not pay a recurring licence fee that is not due. The Provider must not use suspension to avoid its obligations under a paid lifetime entitlement.

## 12. Transfer, business sale and tenant changes
The licence is issued to the Customer and tenant identified in the Order Summary. It may not be sold, transferred or moved to another legal person or tenant without the Provider's written approval. The Provider will consider reasonable requests arising from a genuine business restructuring, sale, succession or change of legal form, subject to identity verification, continuity of the business, security and applicable law.

The Provider must publish a consistent process for business sale, death or incapacity of a sole proprietor, insolvency and tenant migration before offering this licence. Approval must not be unreasonably withheld where the transfer can be completed safely and lawfully.

## 13. Refunds and other remedies
The Refund and Cancellation Policy and mandatory Malawi law apply. Nothing in this Agreement excludes a statutory withdrawal, refund, correction, repair or other remedy that cannot lawfully be excluded.

A Lifetime Hosted Licence does not renew monthly or annually. That does not make it automatically non-refundable. Requests will be assessed against the applicable law, the accepted contract and the circumstances, including non-activation after verified payment, duplicate payment, material failure to provide the contracted entitlement and product retirement. Where a statutory or contractual refund is due, it will be processed within the applicable period.

## 14. Confidentiality, intellectual property and liability
Each party must take reasonable care of confidential information received from the other and use it only for the purposes of the relationship, except where disclosure is required by law or authorised by the other party. All platform intellectual property remains with the Provider or its licensors.

Nothing in this Agreement excludes liability or a consumer right that cannot lawfully be excluded. No liability cap, indemnity or exclusion is created by this draft; any such provision must be expressly written, fair and approved for compliance with Malawi law.

## 15. Complaints, notices and governing law
Contract, billing, support and privacy complaints may be sent to indelibletechnologiesmw@gmail.com. The Provider will review the complaint and respond through the contact details held for the Customer. Formal notices may be sent electronically where permitted by law.

This Agreement is intended to be governed by the laws of the Republic of Malawi, subject to mandatory consumer protections and the jurisdiction of competent courts.

## 16. Order Summary — mandatory record
Each sale must have an Order Summary recording at least:
- Customer's legal/trading name and authorised contact;
- tenant name or identifier;
- plan name and one-time price, currency and applicable taxes;
- included modules and excluded modules;
- maximum users, branches, storage and any transaction or usage limits;
- payment channel, recipient, transaction reference and verification date;
- activation date;
- included support channel and support scope;
- any customer-facing SLA expressly incorporated;
- Agreement and policy versions accepted, and acceptance date/time.

## 17. Approval items before customer use
The Provider must complete and approve: its registered legal name, registration number and physical/business address; signatory authority; exact lifetime continuity and retirement remedy; plan limits; support hours and practical service channel; transfer/succession rules; data export formats and process; backup, retention and deletion procedures; tax treatment; customer acceptance flow; and any liability or indemnity wording. These are not to be invented or implied by a sales representative.

---
Review note: Version 1.1-review reflects the intended commercial arrangement: lifetime hosted access only and standard technical support included in the one-time price. It is not lawyer-approved and must not be represented as legally certified.`,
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
