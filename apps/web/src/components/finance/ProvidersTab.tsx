'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDate } from '@/lib/format';
import type { ProviderInfo } from '@/lib/finance';
import { SOCKET_URL } from '@/lib/realtime';
import { Modal } from '@/components/Modal';
import { useToast } from '@/components/Toast';
import { ErrorState, Field, SkeletonRows, Spinner } from '@/components/ui';

const MODE_LABEL: Record<string, string> = {
  CASH: 'Built-in cash',
  MANUAL: 'Manual verification',
  EXTERNAL: 'Provider webhook',
};

interface CredRow {
  key: string;
  value: string;
}

function parseCredentialValue(raw: string): string | number | boolean {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(raw.trim()) && raw.trim() === raw) return Number(raw);
  return raw;
}

function ProviderEditModal({
  provider,
  onClose,
  onSaved,
}: {
  provider: ProviderInfo | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [isEnabled, setIsEnabled] = useState(true);
  const [credRows, setCredRows] = useState<CredRow[]>([{ key: '', value: '' }]);
  const [webhookSecret, setWebhookSecret] = useState('');
  const [configText, setConfigText] = useState('{}');
  const [accountName, setAccountName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [bankName, setBankName] = useState('');
  const [instructions, setInstructions] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!provider) return;
    setIsEnabled(provider.isEnabled);
    setCredRows([{ key: '', value: '' }]);
    setWebhookSecret('');
    setConfigText(JSON.stringify(provider.config ?? {}, null, 2));
    const cfg = (provider.config ?? {}) as Record<string, unknown>;
    const str = (k: string) => (typeof cfg[k] === 'string' ? (cfg[k] as string) : '');
    setAccountName(str('accountName'));
    setAccountNumber(str('accountNumber'));
    setBankName(str('bankName'));
    setInstructions(str('instructions'));
    setError(null);
  }, [provider]);

  if (!provider) return null;
  const isExternal = provider.mode === 'EXTERNAL';
  const isManual = provider.mode === 'MANUAL';
  const canEditExternal = provider.mode !== 'CASH';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const body: Record<string, unknown> = { isEnabled };
    if (isExternal) {
      const credentials: Record<string, string | number | boolean> = {};
      for (const row of credRows) {
        const key = row.key.trim();
        if (!key && row.value === '') continue;
        if (!key || row.value === '') {
          setError('Each credential field needs both a key and a value');
          return;
        }
        credentials[key] = parseCredentialValue(row.value);
      }
      if (Object.keys(credentials).length > 0) body.credentials = credentials;
      if (webhookSecret.trim() !== '') {
        if (webhookSecret.trim().length < 16) {
          setError('The webhook signing secret must be at least 16 characters');
          return;
        }
        body.webhookSecret = webhookSecret.trim();
      }
    }
    let config: unknown;
    if (isManual) {
      if (isEnabled && accountNumber.trim().length < 3) {
        setError('Enter the account number guests will pay into before enabling this method');
        return;
      }
      config = {
        ...((provider.config ?? {}) as Record<string, unknown>),
        accountName: accountName.trim(),
        accountNumber: accountNumber.trim(),
        bankName: bankName.trim(),
        instructions: instructions.trim(),
      };
    } else {
      try {
        config = configText.trim() === '' ? {} : JSON.parse(configText);
      } catch {
        setError('Config must be valid JSON (or {})');
        return;
      }
      if (config === null || typeof config !== 'object' || Array.isArray(config)) {
        setError('Config must be a JSON object, e.g. {"timeoutSeconds": 30}');
        return;
      }
    }
    if (JSON.stringify(config).length > 4000) {
      setError('Provider config is too large (max 4 KB)');
      return;
    }
    body.config = config;

    setSaving(true);
    try {
      await api(`/payments/providers/${provider.code}`, { method: 'PUT', body });
      toast.success(`${provider.label} settings saved`);
      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save provider settings');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Configure ${provider.label}`}
      description={MODE_LABEL[provider.mode] ?? provider.mode}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" form="provider-edit-form" className="btn btn-gold" disabled={saving}>
            {saving ? <Spinner size={16} /> : null}
            {saving ? 'Saving…' : 'Save settings'}
          </button>
        </>
      }
    >
      <form id="provider-edit-form" onSubmit={submit} className="space-y-4 text-sm">
        <label className="flex items-start gap-2.5 rounded-xl border border-line p-3">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--gold)]" checked={isEnabled} onChange={(e) => setIsEnabled(e.target.checked)} />
          <span>
            <span className="block font-semibold">Enabled</span>
            <span className="block text-xs text-ink-2">Allow this payment method to be offered at the POS and on bills.</span>
          </span>
        </label>

        {provider.webhookPath && (
          <div className="rounded-xl border border-line bg-surface-2 p-3">
            <p className="label !mb-1">Provider webhook URL</p>
            <p className="break-all font-mono text-xs">{SOCKET_URL}{provider.webhookPath}</p>
            <p className="mt-1 text-xs text-ink-2">Paste this URL into the provider dashboard. Payloads must be signed with HMAC-SHA256 over the raw body and sent in the x-aurevia-signature header.</p>
            <button
              type="button"
              className="btn btn-outline btn-sm mt-2"
              onClick={() => {
                const url = `${SOCKET_URL}${provider.webhookPath}`;
                if (navigator.clipboard?.writeText) {
                  navigator.clipboard.writeText(url).then(
                    () => toast.success('Webhook URL copied'),
                    () => toast.error('Unable to copy — select and copy the URL manually'),
                  );
                } else {
                  toast.info('Copy the URL manually');
                }
              }}
            >
              Copy URL
            </button>
          </div>
        )}

        {isExternal && (
          <div className="space-y-3 rounded-xl border border-line p-3">
            <div>
              <h3 className="font-bold">Provider credentials</h3>
              <p className="mt-0.5 text-xs text-ink-2">
                {provider.hasCredentials
                  ? 'Credentials are already saved (encrypted at rest and never shown). Enter a field only to add or replace it.'
                  : 'Add the API credentials issued by the provider.'}
              </p>
            </div>
            <div className="space-y-2">
              {credRows.map((row, i) => (
                <div key={i} className="flex gap-2">
                  <input
                    aria-label={`Credential ${i + 1} key`}
                    className="input font-mono"
                    placeholder="key, e.g. appId"
                    autoComplete="off"
                    value={row.key}
                    onChange={(e) => setCredRows((rows) => rows.map((r, idx) => (idx === i ? { ...r, key: e.target.value } : r)))}
                  />
                  <input
                    aria-label={`Credential ${i + 1} value`}
                    className="input font-mono"
                    placeholder="value"
                    autoComplete="off"
                    type={row.key.toLowerCase().includes('secret') || row.key.toLowerCase().includes('key') || row.key.toLowerCase().includes('password') ? 'password' : 'text'}
                    value={row.value}
                    onChange={(e) => setCredRows((rows) => rows.map((r, idx) => (idx === i ? { ...r, value: e.target.value } : r)))}
                  />
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    aria-label="Remove credential field"
                    onClick={() => setCredRows((rows) => (rows.length === 1 ? [{ key: '', value: '' }] : rows.filter((_, idx) => idx !== i)))}
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setCredRows((rows) => [...rows, { key: '', value: '' }])}>
              + Add credential field
            </button>
            <p className="text-[11px] text-ink-2">Values of “true” / “false” are stored as booleans, numeric values as numbers, everything else as text.</p>
          </div>
        )}

        {isExternal && (
          <Field
            label="Webhook signing secret"
            htmlFor="provider-webhook-secret"
            hint={provider.hasWebhookSecret ? 'A secret is already saved. Leave blank to keep it; enter at least 16 characters to replace it.' : 'At least 16 characters. Required before this method can accept payments.'}
          >
            <input
              id="provider-webhook-secret"
              type="password"
              className="input font-mono"
              autoComplete="new-password"
              value={webhookSecret}
              onChange={(e) => setWebhookSecret(e.target.value)}
              placeholder={provider.hasWebhookSecret ? '••••••••••••••••' : ''}
            />
          </Field>
        )}

        {isManual && (
          <div className="space-y-3 rounded-xl border border-line p-3">
            <div>
              <h3 className="font-bold">Account shown to guests</h3>
              <p className="mt-0.5 text-xs text-ink-2">
                When a cashier sends a bill to a guest&apos;s table, this account appears on the guest&apos;s phone so they can pay by {provider.label}.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Account number" htmlFor="provider-account-number" hint="Telebirr number, bank account number or birr wallet number.">
                <input id="provider-account-number" className="input font-mono" autoComplete="off" maxLength={64} value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} placeholder="e.g. 0911223344" />
              </Field>
              <Field label="Account name" htmlFor="provider-account-name">
                <input id="provider-account-name" className="input" autoComplete="off" maxLength={120} value={accountName} onChange={(e) => setAccountName(e.target.value)} placeholder="e.g. AUREVIA Hotel & Restaurant" />
              </Field>
              <Field label="Bank / wallet name (optional)" htmlFor="provider-bank-name">
                <input id="provider-bank-name" className="input" autoComplete="off" maxLength={120} value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="e.g. Commercial Bank of Ethiopia" />
              </Field>
              <Field label="Instructions shown to the guest (optional)" htmlFor="provider-instructions">
                <input id="provider-instructions" className="input" autoComplete="off" maxLength={240} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="e.g. Send the exact amount, then show the SMS to your waiter." />
              </Field>
            </div>
          </div>
        )}

        {canEditExternal && !isManual && (
          <Field label="Adapter config (JSON)" htmlFor="provider-config" hint="Optional non-secret settings for the adapter. Must be a JSON object.">
            <textarea id="provider-config" className="input font-mono text-xs" rows={4} spellCheck={false} value={configText} onChange={(e) => setConfigText(e.target.value)} />
          </Field>
        )}

        {error && (
          <p role="alert" className="rounded-lg border px-3 py-2 text-sm" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }}>
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

function Check({ ok }: { ok: boolean }) {
  return ok ? (
    <span className="badge badge-success">Yes</span>
  ) : (
    <span className="badge badge-neutral">No</span>
  );
}

export function ProvidersTab() {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('finance:manage');
  const [providers, setProviders] = useState<ProviderInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<ProviderInfo | null>(null);

  const load = useCallback(() => {
    setError(null);
    api<ProviderInfo[]>('/payments/providers')
      .then(setProviders)
      .catch((err) => setError(err instanceof ApiError ? err.message : 'Unable to load payment methods'));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div>
      <p className="mb-4 rounded-lg border border-line bg-surface-2 px-3 py-2 text-xs text-ink-2">
        Payment adapters are provider-independent. Cash is recorded at the till. Telebirr, CBE Birr, BOA and bank transfer are confirmed manually: the cashier sends the bill with your account numbers to the guest, marks the money received once it arrives, and the waiter photographs the guest&apos;s transaction as proof. Card payments are completed only by a signed provider webhook. AUREVIA never fakes a provider confirmation — a method stays unavailable until it is enabled and configured.
      </p>

      {error ? (
        <div className="card">
          <ErrorState message={error} onRetry={load} />
        </div>
      ) : !providers ? (
        <div className="card">
          <SkeletonRows rows={5} />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {providers.map((p) => (
            <article key={p.code} className="card flex flex-col p-5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold">{p.label}</h3>
                  <p className="text-xs text-ink-2">
                    {MODE_LABEL[p.mode] ?? p.mode} · {p.kind.replace(/_/g, ' ').toLowerCase()}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {p.mode !== 'CASH' && <span className={`badge ${p.isEnabled ? 'badge-success' : 'badge-neutral'}`}>{p.isEnabled ? 'Enabled' : 'Disabled'}</span>}
                  <span className={`badge ${p.available ? 'badge-success' : 'badge-warning'}`}>{p.available ? 'Available' : 'Not available'}</span>
                </div>
              </div>

              <p className="mt-2 text-sm text-ink-2">{p.description}</p>
              {!p.available && p.availabilityReason && (
                <p className="mt-2 rounded-lg border px-3 py-2 text-xs" style={{ borderColor: 'var(--warning)' }}>
                  {p.availabilityReason}
                </p>
              )}
              {p.pendingHint && <p className="mt-2 text-xs text-ink-2">{p.pendingHint}</p>}

              {p.mode !== 'CASH' && (
                <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 rounded-xl border border-line bg-surface-2 p-3 text-xs sm:grid-cols-3">
                  {p.mode === 'EXTERNAL' && (
                    <>
                      <div>
                        <dt className="label !mb-0">Credentials</dt>
                        <dd>
                          <Check ok={p.hasCredentials} />
                        </dd>
                      </div>
                      <div>
                        <dt className="label !mb-0">Webhook secret</dt>
                        <dd>
                          <Check ok={p.hasWebhookSecret} />
                        </dd>
                      </div>
                      <div>
                        <dt className="label !mb-0">Connected</dt>
                        <dd>
                          <Check ok={p.isConnected} />
                        </dd>
                      </div>
                    </>
                  )}
                  <div>
                    <dt className="label !mb-0">Last verified</dt>
                    <dd>{p.lastVerifiedAt ? formatDate(p.lastVerifiedAt, true) : 'Never'}</dd>
                  </div>
                  <div>
                    <dt className="label !mb-0">Updated</dt>
                    <dd>{p.updatedAt ? formatDate(p.updatedAt, true) : '—'}</dd>
                  </div>
                </dl>
              )}

              {p.webhookPath && (
                <div className="mt-3 rounded-xl border border-line bg-surface-2 p-3 text-xs">
                  <p className="label !mb-1">Webhook URL</p>
                  <p className="break-all font-mono">{SOCKET_URL}{p.webhookPath}</p>
                </div>
              )}

              {p.config && Object.keys(p.config).length > 0 && (
                <pre className="mt-3 max-h-32 overflow-auto rounded-xl border border-line bg-surface-2 p-3 font-mono text-[11px]">{JSON.stringify(p.config, null, 2)}</pre>
              )}

              {canManage && p.mode !== 'CASH' && (
                <div className="mt-4 flex justify-end border-t border-line pt-3">
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditing(p)}>
                    Configure
                  </button>
                </div>
              )}
            </article>
          ))}
        </div>
      )}

      <ProviderEditModal provider={editing} onClose={() => setEditing(null)} onSaved={load} />
    </div>
  );
}
