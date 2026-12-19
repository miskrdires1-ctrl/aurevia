'use client';

import { useEffect, useMemo, useState } from 'react';
import { Modal } from '@/components/Modal';
import { formatMinor } from '@/lib/format';
import type { ModifierGroup } from '@/lib/restaurant';

export interface ChosenLine {
  menuItemId: string;
  quantity: number;
  variantId?: string;
  modifierIds?: string[];
  specialInstructions?: string;
}

export interface LinePreview {
  itemId: string;
  name: string;
  variantName: string | null;
  modifierNames: string[];
  unitPriceMinor: number;
  quantity: number;
  specialInstructions: string | null;
}

/** Item shape shared by the staff menu tree and the public guest menu. */
export interface ConfigurableItem {
  id: string;
  name: string;
  description?: string | null;
  basePriceMinor: number;
  isAvailable?: boolean;
  dietaryTags?: string[];
  allergens?: string[];
  variants?: Array<{ id: string; name: string; priceMinor: number | null; priceDeltaMinor: number; isDefault?: boolean }>;
  modifierGroups?: Array<{ group: Pick<ModifierGroup, 'id' | 'name' | 'selectionType' | 'isRequired' | 'minSelections' | 'maxSelections'> & { modifiers: Array<{ id: string; name: string; priceDeltaMinor: number; isDefault?: boolean }> } }>;
}

export function groupBounds(g: { selectionType: 'SINGLE' | 'MULTIPLE'; isRequired: boolean; minSelections: number; maxSelections: number | null }) {
  const min = g.isRequired ? Math.max(g.minSelections ?? 0, 1) : (g.minSelections ?? 0);
  const max = g.selectionType === 'SINGLE' ? 1 : g.maxSelections;
  return { min, max };
}

export function ItemConfigurator({
  item,
  currency,
  confirmLabel = 'Add to order',
  onClose,
  onConfirm,
}: {
  item: ConfigurableItem | null;
  currency: string;
  confirmLabel?: string;
  onClose: () => void;
  onConfirm: (line: ChosenLine, preview: LinePreview) => void;
}) {
  const groups = useMemo(() => (item ? (item.modifierGroups ?? []).map((mg) => mg.group) : []), [item]);
  const [variantId, setVariantId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [quantity, setQuantity] = useState(1);
  const [instructions, setInstructions] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!item) return;
    const vs = item.variants ?? [];
    const def = vs.find((v) => v.isDefault) ?? (vs.length === 1 ? vs[0] : undefined);
    setVariantId(def?.id ?? null);
    const defaults: string[] = [];
    for (const g of item.modifierGroups ?? []) {
      const mods = g.group.modifiers;
      const { max } = groupBounds(g.group);
      const picked = mods.filter((m) => m.isDefault).slice(0, max ?? mods.length);
      picked.forEach((m) => defaults.push(m.id));
    }
    setSelected(defaults);
    setQuantity(1);
    setInstructions('');
    setError(null);
  }, [item]);

  if (!item) return null;

  const activeVariants = item.variants ?? [];
  const variant = activeVariants.find((v) => v.id === variantId) ?? null;
  const unitBase = variant ? (variant.priceMinor ?? item.basePriceMinor + variant.priceDeltaMinor) : item.basePriceMinor;
  const selectedMods = groups.flatMap((g) => g.modifiers.filter((m) => selected.includes(m.id)));
  const unitPriceMinor = unitBase + selectedMods.reduce((s, m) => s + m.priceDeltaMinor, 0);

  const toggle = (g: (typeof groups)[number], modifierId: string) => {
    setError(null);
    const { max } = groupBounds(g);
    setSelected((prev) => {
      if (prev.includes(modifierId)) return prev.filter((id) => id !== modifierId);
      if (max === 1) {
        const groupIds = new Set(g.modifiers.map((m) => m.id));
        return [...prev.filter((id) => !groupIds.has(id)), modifierId];
      }
      const inGroup = prev.filter((id) => g.modifiers.some((m) => m.id === id));
      if (max != null && inGroup.length >= max) return prev;
      return [...prev, modifierId];
    });
  };

  const submit = () => {
    if (activeVariants.length > 0 && !variant) {
      setError('Please choose an option');
      return;
    }
    for (const g of groups) {
      const { min, max } = groupBounds(g);
      const count = g.modifiers.filter((m) => selected.includes(m.id)).length;
      if (count < min) {
        setError(`Choose at least ${min} option${min === 1 ? '' : 's'} for ${g.name}`);
        return;
      }
      if (max != null && count > max) {
        setError(g.selectionType === 'SINGLE' ? `Only one option can be selected for ${g.name}` : `Choose at most ${max} options for ${g.name}`);
        return;
      }
    }
    const modifierIds = groups.flatMap((g) => g.modifiers.filter((m) => selected.includes(m.id)).map((m) => m.id));
    const line: ChosenLine = {
      menuItemId: item.id,
      quantity: Math.min(99, Math.max(1, Math.floor(quantity) || 1)),
      ...(variant ? { variantId: variant.id } : {}),
      ...(modifierIds.length ? { modifierIds } : {}),
      ...(instructions.trim() ? { specialInstructions: instructions.trim() } : {}),
    };
    onConfirm(line, {
      itemId: item.id,
      name: item.name,
      variantName: variant?.name ?? null,
      modifierNames: selectedMods.map((m) => m.name),
      unitPriceMinor,
      quantity: line.quantity,
      specialInstructions: line.specialInstructions ?? null,
    });
  };

  return (
    <Modal
      open
      title={item.name}
      description={item.description ?? undefined}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-outline" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-gold" onClick={submit}>
            {confirmLabel} · {formatMinor(unitPriceMinor * Math.max(1, Math.floor(quantity) || 1), currency)}
          </button>
        </>
      }
    >
      <div className="space-y-5">
        {activeVariants.length > 0 && (
          <fieldset>
            <legend className="label">Choose an option</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {activeVariants.map((v) => {
                const price = v.priceMinor ?? item.basePriceMinor + v.priceDeltaMinor;
                const active = variantId === v.id;
                return (
                  <label
                    key={v.id}
                    className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-sm transition ${active ? 'border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_10%,transparent)]' : 'border-line hover:bg-surface-2'}`}
                  >
                    <span className="flex items-center gap-2.5">
                      <input type="radio" name="cfg-variant" className="h-4 w-4 accent-[var(--gold)]" checked={active} onChange={() => setVariantId(v.id)} />
                      <span className="font-medium">{v.name}</span>
                    </span>
                    <span className="tabular text-ink-2">{formatMinor(price, currency)}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        )}

        {groups.map((g) => {
          const { min, max } = groupBounds(g);
          const count = g.modifiers.filter((m) => selected.includes(m.id)).length;
          return (
            <fieldset key={g.id}>
              <legend className="mb-1 flex flex-wrap items-center gap-2 text-sm font-semibold">
                {g.name}
                <span className="badge badge-neutral font-normal">
                  {g.selectionType === 'SINGLE' ? 'Choose one' : max != null ? `Choose up to ${max}` : 'Choose any'}
                </span>
                {min > 0 && <span className="badge badge-gold font-normal">Required</span>}
                {g.selectionType === 'MULTIPLE' && max != null && (
                  <span className="text-xs font-normal text-ink-2">
                    {count}/{max} selected
                  </span>
                )}
              </legend>
              <div className="mt-2 space-y-1.5">
                {g.modifiers.map((m) => {
                  const active = selected.includes(m.id);
                  // Single-choice groups replace the selection, so alternatives stay selectable.
                  const atMax = !active && max != null && max > 1 && count >= max;
                  return (
                    <label
                      key={m.id}
                      className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-sm transition ${active ? 'border-[var(--gold)]' : 'border-line'} ${atMax ? 'cursor-not-allowed opacity-55' : 'cursor-pointer hover:bg-surface-2'}`}
                    >
                      <span className="flex items-center gap-2.5">
                        <input
                          type={g.selectionType === 'SINGLE' ? 'radio' : 'checkbox'}
                          name={`cfg-${g.id}`}
                          className="h-4 w-4 accent-[var(--gold)]"
                          checked={active}
                          disabled={atMax}
                          onChange={() => toggle(g, m.id)}
                        />
                        <span>{m.name}</span>
                      </span>
                      {m.priceDeltaMinor !== 0 && (
                        <span className="tabular text-ink-2">
                          {m.priceDeltaMinor > 0 ? '+' : ''}
                          {formatMinor(m.priceDeltaMinor, currency)}
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
            </fieldset>
          );
        })}

        <div className="grid gap-4 sm:grid-cols-[140px_1fr]">
          <div>
            <label className="label" htmlFor="cfg-qty">
              Quantity
            </label>
            <div className="flex items-center gap-1.5">
              <button type="button" className="btn btn-outline btn-sm px-2.5" onClick={() => setQuantity((q) => Math.max(1, q - 1))} aria-label="Decrease quantity">
                −
              </button>
              <input
                id="cfg-qty"
                className="input text-center tabular"
                inputMode="numeric"
                value={quantity}
                onChange={(e) => {
                  const n = Number(e.target.value.replace(/\D/g, ''));
                  setQuantity(Number.isFinite(n) && n > 0 ? Math.min(99, n) : 1);
                }}
              />
              <button type="button" className="btn btn-outline btn-sm px-2.5" onClick={() => setQuantity((q) => Math.min(99, q + 1))} aria-label="Increase quantity">
                +
              </button>
            </div>
          </div>
          <div>
            <label className="label" htmlFor="cfg-notes">
              Special instructions <span className="font-normal">(optional)</span>
            </label>
            <input id="cfg-notes" className="input" maxLength={240} value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="e.g. no onions, extra spicy" />
          </div>
        </div>

        {error && (
          <p role="alert" className="text-sm font-medium" style={{ color: 'var(--danger)' }}>
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
