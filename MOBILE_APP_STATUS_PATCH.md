# Mobile app: show full payment statuses in Transaction History

The web app and server are already fixed and deployed. The mobile repo
(github.com/prchdev/PayByCardMobile) rejects writes from my access token,
so this one-file change needs to be committed there manually.

## File: src/pages/mobile/MobileMyTransactions.tsx

### 1. Replace the STATUS_CFG block (around line 17)

WITH:

const STATUS_CFG: Record<string, { label: string; color: string; dot: string }> = {
  completed: { label: 'Completed', color: '#15803d', dot: '#22c55e' },
  failed: { label: 'Failed', color: '#dc2626', dot: '#ef4444' },
  cancelled: { label: 'Failed', color: '#dc2626', dot: '#ef4444' },
  processing: { label: 'Processing', color: '#2563eb', dot: '#3b82f6' },
  pending: { label: 'Processing', color: '#2563eb', dot: '#3b82f6' },
  kyc_pending: { label: 'Merchant Onboarding Required', color: '#d97706', dot: '#f59e0b' },
  merchant_kyc_review: { label: 'Merchant KYC Pending', color: '#d97706', dot: '#f59e0b' },
  merchant_kyc_failed: { label: 'Merchant KYC Failed', color: '#dc2626', dot: '#ef4444' },
  card_verification_pending: { label: 'Card Verification Pending', color: '#d97706', dot: '#f59e0b' },
  card_verification_failed: { label: 'Card Verification Failed', color: '#dc2626', dot: '#ef4444' },
  settlement_pending: { label: 'Settlement In Progress', color: '#2563eb', dot: '#60a5fa' },
  settlement_in_progress: { label: 'Settlement In Progress', color: '#2563eb', dot: '#60a5fa' },
  refunded: { label: 'Refunded', color: '#ea580c', dot: '#fb923c' },
  refund_pending: { label: 'Refund Pending', color: '#e11d48', dot: '#f43f5e' },
};

### 2. Replace the filter chips (around line 80) — WITH:

  const filters = [
    { label: 'All', value: 'all' },
    { label: 'Completed', value: 'completed' },
    { label: 'Settlement', value: 'settlement_pending' },
    { label: 'Card Verify', value: 'card_verification_pending' },
    { label: 'KYC', value: 'kyc_pending' },
    { label: 'Failed', value: 'failed' },
    { label: 'Refunded', value: 'refunded' },
  ];

No other mobile changes are needed: the server now returns the correct
display_status for every payment, and the screen renders whatever the
server sends.
