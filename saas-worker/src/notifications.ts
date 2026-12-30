import type { CustomerNotificationRecord } from './types';
import { escapeHtml } from './security';

function formatMoney(amount: number, currency: string): string {
  return `${currency || 'MWK'} ${Number(amount || 0).toLocaleString()}`;
}

export function buildPendingVerificationNotification(params: {
  txRef: string;
  tenantId: string;
  businessName: string;
  planName: string;
  planType: 'MONTHLY' | 'ANNUAL' | 'LIFETIME_LICENCE';
  amount: number;
  currency: string;
  paymentReference: string;
  nowMs?: number;
}): CustomerNotificationRecord {
  const nowMs = params.nowMs || Date.now();
  const amountFormatted = formatMoney(params.amount, params.currency);
  const message = `Payment Submitted Successfully!

Dear ${params.businessName},

Your payment reference has been submitted successfully.

Our team will review your payment and verify the transaction.

Your selected plan: ${params.planName}

Amount submitted: ${amountFormatted}

Payment reference: ${params.paymentReference}

Status: Pending Verification.

You will receive a notification once your payment has been reviewed.

Thank you for choosing MsikaFlo.

MsikaFlo – Powered by Indelible Technologies.`;

  return {
    id: `pay_sub_${params.txRef}`,
    tenantId: params.tenantId,
    type: 'PAYMENT_SUBMITTED',
    category: params.planType === 'LIFETIME_LICENCE' ? 'LIFETIME' : 'BILLING',
    title: 'Payment Submitted Successfully!',
    headline: 'Payment Pending Verification',
    message,
    planType: params.planType,
    txRef: params.txRef,
    paymentReference: params.paymentReference,
    amountFormatted,
    celebratory: false,
    actionUrl: '/billing',
    actionLabel: 'View Payment History',
    read: false,
    readAt: null,
    createdAt: nowMs,
  };
}

export function buildApprovalNotification(params: {
  txRef: string;
  tenantId: string;
  businessName: string;
  planType: 'MONTHLY' | 'ANNUAL' | 'LIFETIME_LICENCE';
  amount: number;
  currency: string;
  paymentReference: string;
  activatedAtMs: number;
  nextRenewalAtMs?: number;
}): {
  notification: CustomerNotificationRecord;
  emailSubject: string;
  emailHtml: string;
} {
  const amountFormatted = formatMoney(params.amount, params.currency);
  const activationDate = new Date(params.activatedAtMs).toDateString();
  const nextRenewalDate = params.nextRenewalAtMs
    ? new Date(params.nextRenewalAtMs).toDateString()
    : 'N/A';

  if (params.planType === 'LIFETIME_LICENCE') {
    const title = 'Congratulations! You Are Now a MsikaFlo Lifetime Licence Owner!';
    const message = `${title}

Dear ${params.businessName},

Excellent news!

Your Lifetime Licence payment has been successfully verified and your permanent MsikaFlo hosted licence has been activated.

You have successfully purchased permanent access to MsikaFlo under the Lifetime Licence Agreement.

There are no monthly or annual licence renewal payments required for this licence.

Your Purchase Details

- Business: ${params.businessName}
- Licence: Lifetime
- Amount Paid: ${amountFormatted}
- Payment Reference: ${params.paymentReference}
- Purchase Date: ${activationDate}
- Activation Status: Active
- Licence Expiry: None
- Recurring Licence Payment: None

Thank you for making MsikaFlo part of your business journey.

We are delighted to have you as a Lifetime Licence customer.

MsikaFlo – Powered by Indelible Technologies.`;

    return {
      notification: {
        id: `pay_app_${params.txRef}`,
        tenantId: params.tenantId,
        type: 'LIFETIME_LICENCE_ACTIVATED',
        category: 'LIFETIME',
        title,
        headline: 'Lifetime Licence Active — Permanent Access',
        message,
        planType: 'LIFETIME_LICENCE',
        txRef: params.txRef,
        paymentReference: params.paymentReference,
        amountFormatted,
        activationDate,
        nextRenewalDate: 'None',
        celebratory: true,
        celebrationDismissed: false,
        actionUrl: '/',
        actionLabel: 'Continue to MsikaFlo',
        read: false,
        readAt: null,
        createdAt: params.activatedAtMs,
      },
      emailSubject: title,
      emailHtml: `<div style="font-family:sans-serif;line-height:1.6;color:#0f172a"><h2>${escapeHtml(title)}</h2><pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(message)}</pre></div>`,
    };
  }

  if (params.planType === 'ANNUAL') {
    const title = 'Congratulations! Your MsikaFlo Annual Subscription Is Active!';
    const message = `${title}

Dear ${params.businessName},

Congratulations! Your payment has been successfully verified.

Your MsikaFlo Annual Subscription is now active for the full purchased billing period.

Thank you for choosing MsikaFlo for your business operations.

Subscription Details

- Business: ${params.businessName}
- Plan: Annual Subscription
- Amount Paid: ${amountFormatted}
- Payment Reference: ${params.paymentReference}
- Activation Date: ${activationDate}
- Next Renewal Date: ${nextRenewalDate}

We appreciate your trust in MsikaFlo.

MsikaFlo – Powered by Indelible Technologies.`;

    return {
      notification: {
        id: `pay_app_${params.txRef}`,
        tenantId: params.tenantId,
        type: 'SUBSCRIPTION_ACTIVATED',
        category: 'SUBSCRIPTION',
        title,
        headline: 'Annual Subscription Active',
        message,
        planType: 'ANNUAL',
        txRef: params.txRef,
        paymentReference: params.paymentReference,
        amountFormatted,
        activationDate,
        nextRenewalDate,
        celebratory: true,
        celebrationDismissed: false,
        actionUrl: '/',
        actionLabel: 'Continue to MsikaFlo',
        read: false,
        readAt: null,
        createdAt: params.activatedAtMs,
      },
      emailSubject: title,
      emailHtml: `<div style="font-family:sans-serif;line-height:1.6;color:#0f172a"><h2>${escapeHtml(title)}</h2><pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(message)}</pre></div>`,
    };
  }

  const title = 'Congratulations! Your MsikaFlo Monthly Subscription Is Active!';
  const message = `${title}

Dear ${params.businessName},

Congratulations! Your payment has been successfully verified.

Your MsikaFlo Monthly Subscription has now been activated.

You can continue using MsikaFlo and enjoy the tools designed to help your business operate more efficiently.

Subscription Details

- Business: ${params.businessName}
- Plan: Monthly Subscription
- Amount Paid: ${amountFormatted}
- Payment Reference: ${params.paymentReference}
- Activation Date: ${activationDate}
- Next Renewal Date: ${nextRenewalDate}

Thank you for choosing MsikaFlo.

MsikaFlo – Powered by Indelible Technologies.`;

  return {
    notification: {
      id: `pay_app_${params.txRef}`,
      tenantId: params.tenantId,
      type: 'SUBSCRIPTION_ACTIVATED',
      category: 'SUBSCRIPTION',
      title,
      headline: 'Monthly Subscription Active',
      message,
      planType: 'MONTHLY',
      txRef: params.txRef,
      paymentReference: params.paymentReference,
      amountFormatted,
      activationDate,
      nextRenewalDate,
      celebratory: true,
      celebrationDismissed: false,
      actionUrl: '/',
      actionLabel: 'Continue to MsikaFlo',
      read: false,
      readAt: null,
      createdAt: params.activatedAtMs,
    },
    emailSubject: title,
    emailHtml: `<div style="font-family:sans-serif;line-height:1.6;color:#0f172a"><h2>${escapeHtml(title)}</h2><pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(message)}</pre></div>`,
  };
}

export function buildRejectedPaymentNotification(params: {
  txRef: string;
  tenantId: string;
  businessName: string;
  reason: string;
  paymentReference: string;
  nowMs?: number;
}): {
  notification: CustomerNotificationRecord;
  emailSubject: string;
  emailHtml: string;
} {
  const nowMs = params.nowMs || Date.now();
  const title = 'Payment Verification Unsuccessful';
  const message = `${title}

Dear ${params.businessName},

We could not verify your submitted payment.

Reason: ${params.reason}

Please review the information and contact our support team if you need assistance.

Your plan has not been activated.`;

  return {
    notification: {
      id: `pay_rej_${params.txRef}`,
      tenantId: params.tenantId,
      type: 'PAYMENT_REJECTED',
      category: 'BILLING',
      title,
      headline: 'Action Needed: Payment Rejected',
      message,
      txRef: params.txRef,
      paymentReference: params.paymentReference,
      rejectionReason: params.reason,
      celebratory: false,
      actionUrl: '/billing',
      actionLabel: 'Submit Corrected Payment',
      read: false,
      readAt: null,
      createdAt: nowMs,
    },
    emailSubject: `MsikaFlo — ${title} (Ref: ${params.paymentReference})`,
    emailHtml: `<div style="font-family:sans-serif;line-height:1.6;color:#0f172a"><h2>${escapeHtml(title)}</h2><pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(message)}</pre></div>`,
  };
}
