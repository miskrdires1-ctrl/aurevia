import { PaymentMethod } from '../dto/finance.dto';

/**
 * Payment adapters are provider-independent descriptors of how each payment method is
 * captured and verified. Three modes exist:
 *  - CASH:     completed at the till on explicit cashier confirmation (requires an open shift).
 *  - MANUAL:   created PENDING; a user with payments:verify confirms it against the bank statement.
 *  - EXTERNAL: created PENDING; only a valid HMAC-signed provider webhook can complete it.
 * A payment is never marked completed without one of these verification sources.
 */
export type PaymentMode = 'CASH' | 'MANUAL' | 'EXTERNAL';

export interface ProviderRuntime {
  code: PaymentMethod;
  providerId: string | null;
  hasRow: boolean;
  isEnabled: boolean;
  hasCredentials: boolean;
  hasWebhookSecret: boolean;
  providerKind: 'MOBILE_MONEY' | 'BANK' | 'CARD' | 'AGGREGATOR' | 'MANUAL' | null;
  config: Record<string, unknown> | null;
}

export interface Availability {
  available: boolean;
  reason: string | null;
}

export interface PaymentAdapter {
  code: PaymentMethod;
  label: string;
  kind: 'MANUAL' | 'MOBILE_MONEY' | 'BANK' | 'CARD';
  mode: PaymentMode;
  description: string;
  pendingHint: string;
  availability(runtime: ProviderRuntime | null): Availability;
}

const ok: Availability = { available: true, reason: null };

/**
 * Manual account-number method: the guest pays into the business's Telebirr / CBE Birr / BOA / bank account,
 * then a cashier confirms the received transaction reference (payments:verify). No webhook required.
 */
function manualAccountAdapter(code: PaymentMethod, label: string, kind: PaymentAdapter['kind'], description: string, pendingHint: string): PaymentAdapter {
  return {
    code,
    label,
    kind,
    mode: 'MANUAL',
    description,
    pendingHint,
    availability(rt) {
      if (rt && rt.hasRow && !rt.isEnabled) {
        return { available: false, reason: `${label} has been disabled for this business.` };
      }
      return ok;
    },
  };
}

function externalAdapter(code: PaymentMethod, label: string, kind: PaymentAdapter['kind'], description: string, pendingHint: string): PaymentAdapter {
  return {
    code,
    label,
    kind,
    mode: 'EXTERNAL',
    description,
    pendingHint,
    availability(rt) {
      if (!rt || !rt.hasRow || !rt.isEnabled) {
        return { available: false, reason: `${label} is not configured for this business yet. An administrator can enable it in Finance → Payment methods.` };
      }
      if (!rt.hasCredentials || !rt.hasWebhookSecret) {
        return { available: false, reason: `${label} still needs provider credentials and a webhook signing secret before it can accept payments.` };
      }
      return ok;
    },
  };
}

export const PAYMENT_ADAPTERS: readonly PaymentAdapter[] = [
  {
    code: 'CASH',
    label: 'Cash',
    kind: 'MANUAL',
    mode: 'CASH',
    description: 'Physical cash handed over at the till. Recorded immediately against the cashier’s open shift.',
    pendingHint: 'Cash payments are recorded immediately.',
    availability(rt) {
      if (rt && rt.hasRow && !rt.isEnabled) return { available: false, reason: 'Cash has been disabled for this business.' };
      return ok;
    },
  },
  manualAccountAdapter(
    'BANK_TRANSFER',
    'Bank transfer',
    'BANK',
    'Customer transfers to the business bank account. The payment stays pending until a verifier confirms the transfer reference.',
    'Record the bank slip reference, then verify the transfer against the bank statement before it counts as collected.',
  ),
  manualAccountAdapter(
    'TELEBIRR',
    'Telebirr',
    'MOBILE_MONEY',
    'Ethio Telecom mobile money paid to the business Telebirr account number. A cashier confirms it once the transaction reference is checked (or when a signed provider webhook arrives).',
    'Waiting for the cashier to confirm the Telebirr transaction reference. The bill is settled only after confirmation.',
  ),
  manualAccountAdapter(
    'CBE_BIRR',
    'CBE Birr',
    'MOBILE_MONEY',
    'Commercial Bank of Ethiopia mobile money paid to the business CBE Birr account number. A cashier confirms it once the transaction reference is checked (or when a signed provider webhook arrives).',
    'Waiting for the cashier to confirm the CBE Birr transaction reference. The bill is settled only after confirmation.',
  ),
  manualAccountAdapter(
    'BOA',
    'Bank of Abyssinia (BOA)',
    'BANK',
    'Bank of Abyssinia account transfer paid to the business BOA account number. A cashier confirms it once the transaction reference is checked.',
    'Waiting for the cashier to confirm the BOA transaction reference. The bill is settled only after confirmation.',
  ),
  externalAdapter(
    'CARD',
    'Card',
    'CARD',
    'Debit / credit card via a card acquirer. Stays pending until the acquirer’s signed webhook confirms the transaction.',
    'Waiting for the card acquirer to confirm this payment. The bill is settled only after the verified provider webhook arrives.',
  ),
];

const BY_CODE = new Map<PaymentMethod, PaymentAdapter>(PAYMENT_ADAPTERS.map((a) => [a.code, a]));

export function getPaymentAdapter(code: PaymentMethod): PaymentAdapter {
  const adapter = BY_CODE.get(code);
  if (!adapter) throw new Error(`Unknown payment method ${code}`);
  return adapter;
}

export function isExternalMethod(code: PaymentMethod): boolean {
  return getPaymentAdapter(code).mode === 'EXTERNAL';
}
