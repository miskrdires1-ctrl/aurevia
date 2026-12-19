'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useBranch } from '@/lib/branch';
import { formatMinor } from '@/lib/format';
import {
  majorToMinor,
  minorToMajor,
  type Menu,
  type MenuCategory,
  type MenuItem,
  type Modifier,
  type ModifierGroup,
  type StationRef,
  type Variant,
} from '@/lib/restaurant';
import { Modal } from '@/components/Modal';
import { useToast } from '@/components/Toast';
import { EmptyState, ErrorState, Field, PageHeader, SkeletonRows, Spinner } from '@/components/ui';

interface LocalVariant {
  key: string;
  id?: string;
  name: string;
  price: string;
  delta: string;
  isDefault: boolean;
  isActive: boolean;
}

let keySeq = 1;
const nextKey = () => `k${keySeq++}`;

function variantToLocal(v: Variant): LocalVariant {
  return { key: v.id, id: v.id, name: v.name, price: v.priceMinor !== null ? minorToMajor(v.priceMinor) : '', delta: minorToMajor(v.priceDeltaMinor), isDefault: v.isDefault, isActive: v.isActive };
}

function VariantsEditor({
  variants,
  onChange,
  currency,
  disabled,
}: {
  variants: LocalVariant[];
  onChange: (next: LocalVariant[]) => void;
  currency: string;
  disabled?: boolean;
}) {
  const patch = (key: string, p: Partial<LocalVariant>) => onChange(variants.map((v) => (v.key === key ? { ...v, ...p } : v)));
  const setDefault = (key: string) => onChange(variants.map((v) => ({ ...v, isDefault: v.key === key })));
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <span className="label !mb-0">Options / sizes</span>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          disabled={disabled || variants.length >= 20}
          onClick={() => {
            const hasDefault = variants.some((v) => v.isDefault);
            onChange([...variants, { key: nextKey(), name: '', price: '', delta: '0.00', isDefault: !hasDefault, isActive: true }]);
          }}
        >
          + Add option
        </button>
      </div>
      {variants.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line px-3 py-2.5 text-xs text-ink-2">No options — the dish is sold at its base price. Add sizes such as “Regular / Large”.</p>
      ) : (
        <ul className="space-y-2">
          {variants.map((v) => (
            <li key={v.key} className="rounded-xl border border-line bg-surface-2/40 p-2.5">
              <div className="grid gap-2 sm:grid-cols-[1.2fr_0.9fr_0.9fr_auto]">
                <div>
                  <label className="sr-only" htmlFor={`${v.key}-name`}>
                    Option name
                  </label>
                  <input id={`${v.key}-name`} className="input" placeholder="Name, e.g. Large" value={v.name} onChange={(e) => patch(v.key, { name: e.target.value })} disabled={disabled} />
                </div>
                <div>
                  <label className="sr-only" htmlFor={`${v.key}-price`}>
                    Price override in {currency}
                  </label>
                  <input id={`${v.key}-price`} className="input tabular" inputMode="decimal" placeholder={`Price (${currency})`} value={v.price} onChange={(e) => patch(v.key, { price: e.target.value })} disabled={disabled} />
                </div>
                <div>
                  <label className="sr-only" htmlFor={`${v.key}-delta`}>
                    Price difference in {currency}
                  </label>
                  <input id={`${v.key}-delta`} className="input tabular" inputMode="decimal" placeholder={`+/- vs base`} value={v.delta} onChange={(e) => patch(v.key, { delta: e.target.value })} disabled={disabled} />
                </div>
                <button type="button" className="btn btn-ghost btn-sm px-2" style={{ color: 'var(--danger)' }} onClick={() => onChange(variants.filter((x) => x.key !== v.key))} disabled={disabled} aria-label={`Remove option ${v.name || ''}`}>
                  ✕
                </button>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-4 text-xs text-ink-2">
                <label className="flex items-center gap-1.5">
                  <input type="radio" name="default-variant" className="h-3.5 w-3.5 accent-[var(--gold)]" checked={v.isDefault} onChange={() => setDefault(v.key)} disabled={disabled} />
                  Default choice
                </label>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" className="h-3.5 w-3.5 accent-[var(--gold)]" checked={v.isActive} onChange={(e) => patch(v.key, { isActive: e.target.checked })} disabled={disabled} />
                  Available
                </label>
                <span>Leave price blank to use base price {v.delta.trim() !== '' ? `+ ${v.delta || '0'} ${currency}` : ''}.</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ── Menus & categories ───────────────────────────────────────────────────────
function MenuModal({
  open,
  menu,
  branchId,
  onClose,
  onSaved,
}: {
  open: boolean;
  menu: Menu | null;
  branchId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(menu?.name ?? '');
    setDescription(menu?.description ?? '');
    setIsDefault(menu?.isDefault ?? false);
    setIsActive(menu?.isActive ?? true);
    setError(null);
  }, [open, menu]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setError('Menu name must be at least 2 characters');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (menu) {
        await api(`/menu/menus/${menu.id}`, { method: 'PATCH', body: { name: name.trim(), description: description.trim(), isDefault, isActive } });
        toast.success(`Menu “${name.trim()}” updated`);
      } else {
        await api('/menu', { method: 'POST', body: { branchId, name: name.trim(), description: description.trim() || undefined, isDefault } });
        toast.success(`Menu “${name.trim()}” created`);
      }
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save the menu');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title={menu ? `Edit ${menu.name}` : 'New menu'}
      onClose={() => !saving && onClose()}
      footer={
        <>
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" form="menu-form" className="btn btn-gold" disabled={saving}>
            {saving ? 'Saving…' : menu ? 'Save changes' : 'Create menu'}
          </button>
        </>
      }
    >
      <form id="menu-form" onSubmit={save} className="space-y-4">
        {error && (
          <p role="alert" className="rounded-xl border px-4 py-3 text-sm" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'color-mix(in srgb, var(--danger) 10%, transparent)', color: 'var(--danger)' }}>
            {error}
          </p>
        )}
        <Field label="Menu name" htmlFor="mn-name">
          <input id="mn-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Dinner Menu" disabled={saving} />
        </Field>
        <Field label="Description" htmlFor="mn-desc">
          <input id="mn-desc" className="input" value={description} onChange={(e) => setDescription(e.target.value)} disabled={saving} />
        </Field>
        <label className="flex items-center gap-3 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-[var(--gold)]" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} disabled={saving} />
          <span>
            <span className="font-semibold">Default menu</span>
            <span className="block text-xs text-ink-2">Guests scanning a table QR code see the default menu.</span>
          </span>
        </label>
        {menu && (
          <label className="flex items-center gap-3 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-[var(--gold)]" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} disabled={saving} />
            <span className="font-semibold">Menu is active</span>
          </label>
        )}
      </form>
    </Modal>
  );
}

function CategoryModal({
  open,
  category,
  menuId,
  stations,
  onClose,
  onSaved,
}: {
  open: boolean;
  category: MenuCategory | null;
  menuId: string;
  stations: StationRef[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [stationId, setStationId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(category?.name ?? '');
    setDescription(category?.description ?? '');
    setStationId(category?.stationId ?? '');
    setError(null);
  }, [open, category]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Category name is required');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      if (category) {
        await api(`/menu/categories/${category.id}`, { method: 'PATCH', body: { name: name.trim(), description: description.trim(), stationId: stationId || null } });
        toast.success(`Category “${name.trim()}” updated`);
      } else {
        await api('/menu/categories', { method: 'POST', body: { menuId, name: name.trim(), description: description.trim() || undefined, ...(stationId ? { stationId } : {}) } });
        toast.success(`Category “${name.trim()}” created`);
      }
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save the category');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title={category ? `Edit ${category.name}` : 'New category'}
      onClose={() => !saving && onClose()}
      footer={
        <>
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" form="cat-form" className="btn btn-gold" disabled={saving}>
            {saving ? 'Saving…' : category ? 'Save changes' : 'Create category'}
          </button>
        </>
      }
    >
      <form id="cat-form" onSubmit={save} className="space-y-4">
        {error && (
          <p role="alert" className="rounded-xl border px-4 py-3 text-sm" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'color-mix(in srgb, var(--danger) 10%, transparent)', color: 'var(--danger)' }}>
            {error}
          </p>
        )}
        <Field label="Category name" htmlFor="cat-name">
          <input id="cat-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Desserts" disabled={saving} />
        </Field>
        <Field label="Description" htmlFor="cat-desc">
          <input id="cat-desc" className="input" value={description} onChange={(e) => setDescription(e.target.value)} disabled={saving} />
        </Field>
        {stations.length > 0 && (
          <Field label="Kitchen station" htmlFor="cat-station" hint="Dishes in this category are routed to this station on the kitchen display.">
            <select id="cat-station" className="input" value={stationId} onChange={(e) => setStationId(e.target.value)} disabled={saving}>
              <option value="">Default station (Main Kitchen)</option>
              {stations.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.code})
                </option>
              ))}
            </select>
          </Field>
        )}
      </form>
    </Modal>
  );
}

// ── Item modal ───────────────────────────────────────────────────────────────
interface ItemFormState {
  categoryId: string;
  name: string;
  description: string;
  basePrice: string;
  prepMinutes: string;
  dietary: string;
  allergens: string;
  isAvailable: boolean;
  isActive: boolean;
  groupIds: string[];
  variants: LocalVariant[];
}

function ItemModal({
  open,
  item,
  defaultCategoryId,
  categories,
  groups,
  currency,
  onClose,
  onSaved,
}: {
  open: boolean;
  item: MenuItem | null;
  defaultCategoryId: string;
  categories: MenuCategory[];
  groups: ModifierGroup[];
  currency: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [form, setForm] = useState<ItemFormState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (item) {
      setForm({
        categoryId: item.categoryId,
        name: item.name,
        description: item.description ?? '',
        basePrice: minorToMajor(item.basePriceMinor),
        prepMinutes: item.prepMinutes !== null && item.prepMinutes !== undefined ? String(item.prepMinutes) : '',
        dietary: (item.dietaryTags ?? []).join(', '),
        allergens: (item.allergens ?? []).join(', '),
        isAvailable: item.isAvailable,
        isActive: item.isActive,
        groupIds: (item.modifierGroups ?? []).map((mg) => mg.group.id),
        variants: (item.variants ?? []).map(variantToLocal),
      });
    } else {
      setForm({
        categoryId: defaultCategoryId,
        name: '',
        description: '',
        basePrice: '',
        prepMinutes: '',
        dietary: '',
        allergens: '',
        isAvailable: true,
        isActive: true,
        groupIds: [],
        variants: [],
      });
    }
  }, [open, item, defaultCategoryId]);

  if (!form) {
    return null;
  }

  const set = <K extends keyof ItemFormState>(k: K, v: ItemFormState[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));
  const splitTags = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 20);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    if (!form.categoryId) {
      setError('Choose a category');
      return;
    }
    if (!form.name.trim()) {
      setError('Dish name is required');
      return;
    }
    const basePriceMinor = majorToMinor(form.basePrice);
    if (basePriceMinor === null || basePriceMinor > 100_000_000) {
      setError(`Enter a valid price in ${currency}, e.g. 250.00`);
      return;
    }
    let prepMinutes: number | null = null;
    if (form.prepMinutes.trim() !== '') {
      const n = Number(form.prepMinutes);
      if (!Number.isInteger(n) || n < 0 || n > 600) {
        setError('Prep time must be a whole number of minutes (0–600)');
        return;
      }
      prepMinutes = n;
    }
    const variantsPayload: Array<{ name: string; priceMinor?: number; priceDeltaMinor?: number; isDefault?: boolean; isActive?: boolean }> = [];
    const seenNames = new Set<string>();
    for (const v of form.variants) {
      const name = v.name.trim();
      if (!name) {
        setError('Every option needs a name');
        return;
      }
      if (seenNames.has(name.toLowerCase())) {
        setError(`Option “${name}” is duplicated`);
        return;
      }
      seenNames.add(name.toLowerCase());
      let priceMinor: number | undefined;
      if (v.price.trim() !== '') {
        const p = majorToMinor(v.price);
        if (p === null) {
          setError(`Option “${name}” has an invalid price`);
          return;
        }
        priceMinor = p;
      }
      const delta = v.delta.trim() === '' ? 0 : majorToMinor(v.delta, true);
      if (delta === null) {
        setError(`Option “${name}” has an invalid price difference`);
        return;
      }
      variantsPayload.push({ name, ...(priceMinor !== undefined ? { priceMinor } : {}), priceDeltaMinor: delta, isDefault: v.isDefault, isActive: v.isActive });
    }
    if (variantsPayload.filter((v) => v.isDefault && v.isActive !== false).length > 1) {
      setError('Only one option can be the default');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      if (!item) {
        await api('/menu/items', {
          method: 'POST',
          body: {
            categoryId: form.categoryId,
            name: form.name.trim(),
            description: form.description.trim() || undefined,
            basePriceMinor,
            ...(prepMinutes !== null ? { prepMinutes } : {}),
            isAvailable: form.isAvailable,
            dietaryTags: splitTags(form.dietary),
            allergens: splitTags(form.allergens),
            ...(variantsPayload.length ? { variants: variantsPayload } : {}),
            ...(form.groupIds.length ? { modifierGroupIds: form.groupIds } : {}),
          },
        });
        toast.success(`“${form.name.trim()}” added to the menu`);
      } else {
        await api(`/menu/items/${item.id}`, {
          method: 'PATCH',
          body: {
            categoryId: form.categoryId,
            name: form.name.trim(),
            description: form.description.trim(),
            basePriceMinor,
            prepMinutes,
            isAvailable: form.isAvailable,
            isActive: form.isActive,
            dietaryTags: splitTags(form.dietary),
            allergens: splitTags(form.allergens),
          },
        });
        // Sync modifier group links
        const prevGroups = (item.modifierGroups ?? []).map((mg) => mg.group.id).sort().join(',');
        const nextGroups = [...form.groupIds].sort().join(',');
        if (prevGroups !== nextGroups) {
          await api(`/menu/items/${item.id}/modifier-groups`, { method: 'PUT', body: { groupIds: form.groupIds } });
        }
        // Sync variants: delete removed, patch changed, create new
        const original = item.variants ?? [];
        const keptIds = new Set(form.variants.filter((v) => v.id).map((v) => v.id));
        for (const orig of original) {
          if (!keptIds.has(orig.id)) await api(`/menu/variants/${orig.id}`, { method: 'DELETE' });
        }
        for (const v of form.variants) {
          const p = variantsPayload.find((x) => x.name === v.name.trim())!;
          if (!v.id) {
            await api(`/menu/items/${item.id}/variants`, { method: 'POST', body: { ...p, isActive: v.isActive } });
          } else {
            const orig = original.find((o) => o.id === v.id);
            if (!orig) continue;
            const origPrice = orig.priceMinor !== null ? minorToMajor(orig.priceMinor) : '';
            const changed = orig.name !== v.name.trim() || origPrice !== (p.priceMinor !== undefined ? minorToMajor(p.priceMinor) : '') || orig.priceDeltaMinor !== (p.priceDeltaMinor ?? 0) || orig.isDefault !== Boolean(p.isDefault) || orig.isActive !== v.isActive;
            if (changed) {
              await api(`/menu/variants/${v.id}`, { method: 'PATCH', body: { name: p.name, priceMinor: p.priceMinor ?? null, priceDeltaMinor: p.priceDeltaMinor ?? 0, isDefault: Boolean(p.isDefault), isActive: v.isActive } });
            }
          }
        }
        toast.success(`“${form.name.trim()}” updated`);
      }
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save the dish');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title={item ? `Edit ${item.name}` : 'New dish'}
      onClose={() => !saving && onClose()}
      wide
      footer={
        <>
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" form="item-form" className="btn btn-gold" disabled={saving}>
            {saving ? 'Saving…' : item ? 'Save changes' : 'Add dish'}
          </button>
        </>
      }
    >
      <form id="item-form" onSubmit={save} className="space-y-4" noValidate>
        {error && (
          <div role="alert" className="rounded-xl border px-4 py-3 text-sm" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'color-mix(in srgb, var(--danger) 10%, transparent)', color: 'var(--danger)' }}>
            {error}
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Dish name" htmlFor="it-name">
            <input id="it-name" className="input" value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Doro Wat" disabled={saving} />
          </Field>
          <Field label="Category" htmlFor="it-cat">
            <select id="it-cat" className="input" value={form.categoryId} onChange={(e) => set('categoryId', e.target.value)} disabled={saving}>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Description" htmlFor="it-desc" className="sm:col-span-2">
            <input id="it-desc" className="input" maxLength={500} value={form.description} onChange={(e) => set('description', e.target.value)} disabled={saving} />
          </Field>
          <Field label={`Base price (${currency})`} htmlFor="it-price" hint="Use format 250.00 — amounts are stored in integer minor units">
            <input id="it-price" className="input tabular" inputMode="decimal" placeholder="0.00" value={form.basePrice} onChange={(e) => set('basePrice', e.target.value)} disabled={saving} />
          </Field>
          <Field label="Prep time (minutes)" htmlFor="it-prep" hint="Optional — sets the kitchen ticket due time">
            <input id="it-prep" className="input tabular" inputMode="numeric" placeholder="15" value={form.prepMinutes} onChange={(e) => set('prepMinutes', e.target.value.replace(/\D/g, '').slice(0, 3))} disabled={saving} />
          </Field>
          <Field label="Dietary tags" htmlFor="it-diet" hint="Comma separated, e.g. vegetarian, gluten-free">
            <input id="it-diet" className="input" value={form.dietary} onChange={(e) => set('dietary', e.target.value)} placeholder="spicy, vegetarian" disabled={saving} />
          </Field>
          <Field label="Allergens" htmlFor="it-allergens" hint="Comma separated, e.g. dairy, nuts">
            <input id="it-allergens" className="input" value={form.allergens} onChange={(e) => set('allergens', e.target.value)} placeholder="dairy, gluten" disabled={saving} />
          </Field>
        </div>

        <div className="flex flex-wrap gap-5">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-[var(--gold)]" checked={form.isAvailable} onChange={(e) => set('isAvailable', e.target.checked)} disabled={saving} />
            <span className="font-medium">Available to order</span>
          </label>
          {item && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-[var(--gold)]" checked={form.isActive} onChange={(e) => set('isActive', e.target.checked)} disabled={saving} />
              <span className="font-medium">Shown on the menu</span>
            </label>
          )}
        </div>

        <VariantsEditor variants={form.variants} onChange={(next) => set('variants', next)} currency={currency} disabled={saving} />

        <fieldset>
          <legend className="label">Modifier groups</legend>
          {groups.length === 0 ? (
            <p className="rounded-lg border border-dashed border-line px-3 py-2.5 text-xs text-ink-2">No modifier groups yet. Create groups like “Portion” or “Spice level” from the Modifier groups button.</p>
          ) : (
            <div className="grid gap-1.5 sm:grid-cols-2">
              {groups.filter((g) => g.isActive).map((g) => (
                <label key={g.id} className="flex items-center gap-2.5 rounded-lg border border-line px-3 py-2 text-sm hover:bg-surface-2">
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-[var(--gold)]"
                    checked={form.groupIds.includes(g.id)}
                    onChange={(e) => set('groupIds', e.target.checked ? [...form.groupIds, g.id] : form.groupIds.filter((id) => id !== g.id))}
                    disabled={saving}
                  />
                  <span className="flex-1">{g.name}</span>
                  <span className="text-xs text-ink-2">
                    {g.selectionType === 'SINGLE' ? 'choose one' : 'multiple'}
                    {g.isRequired ? ' · required' : ''} · {g.modifiers.length} option{g.modifiers.length === 1 ? '' : 's'}
                  </span>
                </label>
              ))}
            </div>
          )}
        </fieldset>
      </form>
    </Modal>
  );
}

// ── Modifier groups ──────────────────────────────────────────────────────────
interface LocalModifier {
  key: string;
  name: string;
  delta: string;
  isDefault: boolean;
  isActive: boolean;
}

function GroupModal({
  open,
  group,
  currency,
  onClose,
  onSaved,
}: {
  open: boolean;
  group: ModifierGroup | null;
  currency: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [selectionType, setSelectionType] = useState<'SINGLE' | 'MULTIPLE'>('SINGLE');
  const [isRequired, setIsRequired] = useState(false);
  const [minSel, setMinSel] = useState('0');
  const [maxSel, setMaxSel] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [modifiers, setModifiers] = useState<LocalModifier[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(group?.name ?? '');
    setSelectionType(group?.selectionType ?? 'SINGLE');
    setIsRequired(group?.isRequired ?? false);
    setMinSel(String(group?.minSelections ?? 0));
    setMaxSel(group?.maxSelections != null ? String(group.maxSelections) : '');
    setIsActive(group?.isActive ?? true);
    setModifiers((group?.modifiers ?? []).map((m: Modifier) => ({ key: nextKey(), name: m.name, delta: minorToMajor(m.priceDeltaMinor), isDefault: Boolean(m.isDefault), isActive: m.isActive !== false })));
    setError(null);
  }, [open, group]);

  const patch = (key: string, p: Partial<LocalModifier>) => setModifiers((prev) => prev.map((m) => (m.key === key ? { ...m, ...p } : m)));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Group name is required');
      return;
    }
    const payloadMods: Array<{ name: string; priceDeltaMinor: number; isDefault: boolean; isActive: boolean }> = [];
    for (const m of modifiers) {
      const nm = m.name.trim();
      if (!nm) {
        setError('Every modifier needs a name');
        return;
      }
      const delta = m.delta.trim() === '' ? 0 : majorToMinor(m.delta, true);
      if (delta === null) {
        setError(`Modifier “${nm}” has an invalid price`);
        return;
      }
      payloadMods.push({ name: nm, priceDeltaMinor: delta, isDefault: m.isDefault, isActive: m.isActive });
    }
    const min = Number(minSel) || 0;
    const max = selectionType === 'SINGLE' ? 1 : maxSel.trim() === '' ? null : Number(maxSel);
    if (max !== null && (!Number.isInteger(max) || max < 1)) {
      setError('Max selections must be a whole number of 1 or more (or blank for unlimited)');
      return;
    }
    if (max !== null && min > max) {
      setError('Min selections cannot exceed max selections');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const body = {
        name: name.trim(),
        selectionType,
        isRequired,
        minSelections: selectionType === 'SINGLE' ? (isRequired ? 1 : 0) : min,
        maxSelections: max,
        modifiers: payloadMods,
      };
      if (group) {
        await api(`/menu/modifier-groups/${group.id}`, { method: 'PATCH', body: { ...body, isActive } });
        toast.success(`Group “${name.trim()}” updated`);
      } else {
        await api('/menu/modifier-groups', { method: 'POST', body });
        toast.success(`Group “${name.trim()}” created`);
      }
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to save the modifier group');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title={group ? `Edit ${group.name}` : 'New modifier group'}
      onClose={() => !saving && onClose()}
      wide
      footer={
        <>
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" form="group-form" className="btn btn-gold" disabled={saving}>
            {saving ? 'Saving…' : group ? 'Save changes' : 'Create group'}
          </button>
        </>
      }
    >
      <form id="group-form" onSubmit={save} className="space-y-4" noValidate>
        {error && (
          <div role="alert" className="rounded-xl border px-4 py-3 text-sm" style={{ borderColor: 'color-mix(in srgb, var(--danger) 40%, transparent)', background: 'color-mix(in srgb, var(--danger) 10%, transparent)', color: 'var(--danger)' }}>
            {error}
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Group name" htmlFor="grp-name">
            <input id="grp-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Portion" disabled={saving} />
          </Field>
          <Field label="Selection type" htmlFor="grp-type">
            <select id="grp-type" className="input" value={selectionType} onChange={(e) => setSelectionType(e.target.value as 'SINGLE' | 'MULTIPLE')} disabled={saving}>
              <option value="SINGLE">Choose one (single)</option>
              <option value="MULTIPLE">Choose several (multiple)</option>
            </select>
          </Field>
          {selectionType === 'MULTIPLE' && (
            <>
              <Field label="Minimum selections" htmlFor="grp-min">
                <input id="grp-min" className="input tabular" inputMode="numeric" value={minSel} onChange={(e) => setMinSel(e.target.value.replace(/\D/g, '').slice(0, 2))} disabled={saving} />
              </Field>
              <Field label="Maximum selections" htmlFor="grp-max" hint="Leave blank for unlimited">
                <input id="grp-max" className="input tabular" inputMode="numeric" value={maxSel} onChange={(e) => setMaxSel(e.target.value.replace(/\D/g, '').slice(0, 2))} disabled={saving} />
              </Field>
            </>
          )}
        </div>
        <div className="flex flex-wrap gap-5">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-[var(--gold)]" checked={isRequired} onChange={(e) => setIsRequired(e.target.checked)} disabled={saving} />
            <span className="font-medium">Required — guest must choose</span>
          </label>
          {group && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-[var(--gold)]" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} disabled={saving} />
              <span className="font-medium">Group is active</span>
            </label>
          )}
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="label !mb-0">Options</span>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setModifiers((prev) => [...prev, { key: nextKey(), name: '', delta: '0.00', isDefault: false, isActive: true }])} disabled={saving || modifiers.length >= 50}>
              + Add option
            </button>
          </div>
          {modifiers.length === 0 ? (
            <p className="rounded-lg border border-dashed border-line px-3 py-2.5 text-xs text-ink-2">No options yet. Add choices such as “Regular”, “Large”, “Mild”, “Hot”.</p>
          ) : (
            <ul className="space-y-2">
              {modifiers.map((m) => (
                <li key={m.key} className="grid gap-2 rounded-xl border border-line bg-surface-2/40 p-2.5 sm:grid-cols-[1.4fr_0.8fr_auto_auto_auto] sm:items-center">
                  <label className="sr-only" htmlFor={`${m.key}-mname`}>
                    Option name
                  </label>
                  <input id={`${m.key}-mname`} className="input" placeholder="Option name" value={m.name} onChange={(e) => patch(m.key, { name: e.target.value })} disabled={saving} />
                  <label className="sr-only" htmlFor={`${m.key}-mdelta`}>
                    Price change in {currency}
                  </label>
                  <input id={`${m.key}-mdelta`} className="input tabular" inputMode="decimal" placeholder={`+/- ${currency}`} value={m.delta} onChange={(e) => patch(m.key, { delta: e.target.value })} disabled={saving} />
                  <label className="flex items-center gap-1.5 whitespace-nowrap text-xs text-ink-2">
                    <input type="checkbox" className="h-3.5 w-3.5 accent-[var(--gold)]" checked={m.isDefault} onChange={(e) => patch(m.key, { isDefault: e.target.checked })} disabled={saving} />
                    Default
                  </label>
                  <div className="flex items-center gap-1.5">
                    <label className="flex items-center gap-1.5 whitespace-nowrap text-xs text-ink-2">
                      <input type="checkbox" className="h-3.5 w-3.5 accent-[var(--gold)]" checked={m.isActive} onChange={(e) => patch(m.key, { isActive: e.target.checked })} disabled={saving} />
                      Active
                    </label>
                    <button type="button" className="btn btn-ghost btn-sm px-1.5" style={{ color: 'var(--danger)' }} onClick={() => setModifiers((prev) => prev.filter((x) => x.key !== m.key))} disabled={saving} aria-label={`Remove ${m.name || 'option'}`}>
                      ✕
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </form>
    </Modal>
  );
}

function GroupsManager({
  open,
  groups,
  currency,
  canDelete,
  onClose,
  onChanged,
}: {
  open: boolean;
  groups: ModifierGroup[];
  currency: string;
  canDelete: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [formGroup, setFormGroup] = useState<ModifierGroup | null | undefined>(undefined);
  const [deleting, setDeleting] = useState<ModifierGroup | null>(null);
  const [busy, setBusy] = useState(false);

  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await api(`/menu/modifier-groups/${deleting.id}`, { method: 'DELETE' });
      toast.success(`Group “${deleting.name}” deleted`);
      setDeleting(null);
      onChanged();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Unable to delete the group');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Modal open={open} title="Modifier groups" description="Reusable option sets such as portions, spice levels and add-ons." onClose={onClose} wide footer={<button type="button" className="btn btn-outline" onClick={onClose}>Close</button>}>
        <div className="space-y-3">
          <button type="button" className="btn btn-gold btn-sm" onClick={() => setFormGroup(null)}>
            + New group
          </button>
          {groups.length === 0 ? (
            <EmptyState title="No modifier groups yet" description="Create a group to offer choices on dishes." />
          ) : (
            <ul className="space-y-2">
              {groups.map((g) => (
                <li key={g.id} className={`rounded-xl border border-line p-3 ${g.isActive ? '' : 'opacity-60'}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{g.name}</span>
                    <span className="badge badge-neutral">{g.selectionType === 'SINGLE' ? 'Choose one' : 'Multiple'}</span>
                    {g.isRequired && <span className="badge badge-gold">Required</span>}
                    {!g.isActive && <span className="badge badge-danger">Inactive</span>}
                    <span className="ml-auto text-xs text-ink-2">{g._count?.items ?? 0} dish{(g._count?.items ?? 0) === 1 ? '' : 'es'}</span>
                    <button type="button" className="btn btn-outline btn-sm" onClick={() => setFormGroup(g)}>
                      Edit
                    </button>
                    {canDelete && (
                      <button type="button" className="btn btn-ghost btn-sm" style={{ color: 'var(--danger)' }} onClick={() => setDeleting(g)}>
                        Delete
                      </button>
                    )}
                  </div>
                  <p className="mt-1.5 text-xs text-ink-2">
                    {g.modifiers.length === 0
                      ? 'No options'
                      : g.modifiers
                          .map((m) => `${m.name}${m.priceDeltaMinor ? ` (${m.priceDeltaMinor > 0 ? '+' : ''}${formatMinor(m.priceDeltaMinor, currency)})` : ''}${m.isDefault ? ' ★' : ''}${m.isActive === false ? ' (inactive)' : ''}`)
                          .join(' · ')}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Modal>

      {formGroup !== undefined && (
        <GroupModal
          open
          group={formGroup}
          currency={currency}
          onClose={() => setFormGroup(undefined)}
          onSaved={() => {
            setFormGroup(undefined);
            onChanged();
          }}
        />
      )}

      <Modal
        open={Boolean(deleting)}
        title="Delete modifier group"
        onClose={() => !busy && setDeleting(null)}
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setDeleting(null)} disabled={busy}>
              Cancel
            </button>
            <button type="button" className="btn btn-danger" onClick={remove} disabled={busy}>
              {busy ? 'Deleting…' : 'Delete group'}
            </button>
          </>
        }
      >
        <p className="text-sm text-ink-2">
          Delete <span className="font-semibold text-ink">{deleting?.name}</span>? It will be removed from every dish that uses it. Dishes that require a choice in this group will need another required group or none.
        </p>
      </Modal>
    </>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────
export default function MenuPage() {
  const toast = useToast();
  const { me, hasPermission } = useAuth();
  const { branchId } = useBranch();
  const currency = me?.tenant?.currency ?? 'ETB';

  const canCreate = hasPermission('menu:create');
  const canUpdate = hasPermission('menu:update');
  const canDelete = hasPermission('menu:delete');

  const [menus, setMenus] = useState<Menu[] | null>(null);
  const [groups, setGroups] = useState<ModifierGroup[]>([]);
  const [stations, setStations] = useState<StationRef[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);

  const [menuModal, setMenuModal] = useState<{ open: boolean; menu: Menu | null }>({ open: false, menu: null });
  const [catModal, setCatModal] = useState<{ open: boolean; category: MenuCategory | null }>({ open: false, category: null });
  const [itemModal, setItemModal] = useState<{ open: boolean; item: MenuItem | null; categoryId: string }>({ open: false, item: null, categoryId: '' });
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [deletingMenu, setDeletingMenu] = useState<Menu | null>(null);
  const [deletingCategory, setDeletingCategory] = useState<MenuCategory | null>(null);
  const [deletingItem, setDeletingItem] = useState<MenuItem | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [toggleBusy, setToggleBusy] = useState<string | null>(null);

  const loadTree = useCallback(
    (silent = false) => {
      if (!branchId) return;
      if (!silent) setError(null);
      api<Menu[]>('/menu', { query: { branchId } })
        .then((res) => {
          setMenus(res);
          setMenuId((cur) => (cur && res.some((m) => m.id === cur) ? cur : (res.find((m) => m.isDefault) ?? res[0])?.id ?? null));
        })
        .catch((err) => setError(err instanceof ApiError ? err.message : 'Unable to load the menu'));
    },
    [branchId],
  );

  const loadGroups = useCallback(() => {
    api<ModifierGroup[]>('/menu/modifier-groups')
      .then(setGroups)
      .catch(() => setGroups([]));
  }, []);

  useEffect(() => {
    setMenus(null);
    setMenuId(null);
    loadTree();
    loadGroups();
  }, [loadTree, loadGroups]);

  useEffect(() => {
    if (!branchId) return;
    api<StationRef[]>('/kitchen/stations', { query: { branchId } })
      .then((res) => setStations(res.filter((s) => s.isActive !== false)))
      .catch(() => setStations([]));
  }, [branchId]);

  const menu = useMemo(() => menus?.find((m) => m.id === menuId) ?? null, [menus, menuId]);
  const categories = useMemo(() => menu?.categories ?? [], [menu]);
  const itemCount = useMemo(() => categories.reduce((s, c) => s + c.items.length, 0), [categories]);

  const confirmDelete = async () => {
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      if (deletingMenu) {
        await api(`/menu/menus/${deletingMenu.id}`, { method: 'DELETE' });
        toast.success(`Menu “${deletingMenu.name}” deleted`);
        setDeletingMenu(null);
      } else if (deletingCategory) {
        await api(`/menu/categories/${deletingCategory.id}`, { method: 'DELETE' });
        toast.success(`Category “${deletingCategory.name}” deleted`);
        setDeletingCategory(null);
      } else if (deletingItem) {
        await api(`/menu/items/${deletingItem.id}`, { method: 'DELETE' });
        toast.success(`“${deletingItem.name}” removed from the menu`);
        setDeletingItem(null);
      }
      loadTree(true);
      loadGroups();
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : 'Unable to delete');
    } finally {
      setDeleteBusy(false);
    }
  };

  const toggleAvailability = async (item: MenuItem) => {
    setToggleBusy(item.id);
    try {
      await api(`/menu/items/${item.id}`, { method: 'PATCH', body: { isAvailable: !item.isAvailable } });
      toast.success(`“${item.name}” is now ${!item.isAvailable ? 'available' : 'unavailable'}`);
      loadTree(true);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Unable to update availability');
    } finally {
      setToggleBusy(null);
    }
  };

  const deleteTarget = deletingMenu ?? deletingCategory ?? deletingItem;

  return (
    <div>
      <PageHeader
        title="Menu"
        subtitle="Categories, dishes, prices, options and modifier groups that power QR ordering and the kitchen."
        actions={
          <>
            <button type="button" className="btn btn-outline" onClick={() => setGroupsOpen(true)}>
              Modifier groups {groups.length > 0 ? `(${groups.length})` : ''}
            </button>
            {canCreate && (
              <button type="button" className="btn btn-gold" onClick={() => setMenuModal({ open: true, menu: null })} disabled={!branchId}>
                + New menu
              </button>
            )}
          </>
        }
      />

      {!branchId ? (
        <div className="card">
          <EmptyState title="Choose a branch" description="Select a branch in the top bar to edit its menu." />
        </div>
      ) : error ? (
        <div className="card">
          <ErrorState message={error} onRetry={() => loadTree()} />
        </div>
      ) : !menus ? (
        <div className="card">
          <SkeletonRows rows={4} />
        </div>
      ) : menus.length === 0 ? (
        <div className="card">
          <EmptyState
            title="No menu yet"
            description="Create a menu, add categories and dishes — they will appear instantly in the guest QR app."
            action={canCreate ? <button type="button" className="btn btn-gold btn-sm" onClick={() => setMenuModal({ open: true, menu: null })}>+ New menu</button> : undefined}
          />
        </div>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Menus">
            {menus.map((m) => (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={menuId === m.id}
                onClick={() => setMenuId(m.id)}
                className={`badge cursor-pointer border px-3 py-1.5 text-xs ${menuId === m.id ? 'border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_14%,transparent)] text-ink' : 'border-line bg-surface text-ink-2 hover:text-ink'}`}
              >
                {m.name}
                {m.isDefault && <span className="ml-1 opacity-70">· default</span>}
                {!m.isActive && <span className="ml-1 opacity-70">· inactive</span>}
              </button>
            ))}
          </div>

          {menu && (
            <div className="card mb-5 flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div>
                <p className="font-bold">
                  {menu.name}
                  {menu.isDefault && <span className="badge badge-gold ml-2">Default menu</span>}
                  {!menu.isActive && <span className="badge badge-danger ml-2">Inactive</span>}
                </p>
                <p className="text-xs text-ink-2">
                  {categories.length} categor{categories.length === 1 ? 'y' : 'ies'} · {itemCount} dish{itemCount === 1 ? '' : 'es'}
                  {menu.description ? ` · ${menu.description}` : ''}
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {canUpdate && (
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => setMenuModal({ open: true, menu })}>
                    Edit menu
                  </button>
                )}
                {canDelete && menus.length > 1 && (
                  <button type="button" className="btn btn-ghost btn-sm" style={{ color: 'var(--danger)' }} onClick={() => { setDeleteError(null); setDeletingMenu(menu); }}>
                    Delete menu
                  </button>
                )}
                {canCreate && (
                  <button type="button" className="btn btn-gold btn-sm" onClick={() => setCatModal({ open: true, category: null })}>
                    + Add category
                  </button>
                )}
              </div>
            </div>
          )}

          {menu && categories.length === 0 ? (
            <div className="card">
              <EmptyState
                title="This menu is empty"
                description="Add a category such as Breakfast, Mains or Drinks, then add dishes to it."
                action={canCreate ? <button type="button" className="btn btn-gold btn-sm" onClick={() => setCatModal({ open: true, category: null })}>+ Add category</button> : undefined}
              />
            </div>
          ) : (
            <div className="space-y-5">
              {categories.map((c) => (
                <section key={c.id} className="card overflow-hidden">
                  <header className="flex flex-wrap items-center gap-2 border-b border-line bg-surface-2/50 px-4 py-3">
                    <div className="min-w-0">
                      <h2 className="text-sm font-bold">
                        {c.name}
                        {c.station && <span className="badge badge-neutral ml-2">{c.station.name}</span>}
                        {!c.isActive && <span className="badge badge-danger ml-2">Inactive</span>}
                      </h2>
                      {c.description && <p className="text-xs text-ink-2">{c.description}</p>}
                    </div>
                    <div className="ml-auto flex flex-wrap gap-1.5">
                      {canCreate && (
                        <button
                          type="button"
                          className="btn btn-gold btn-sm"
                          onClick={() => setItemModal({ open: true, item: null, categoryId: c.id })}
                        >
                          + Add dish
                        </button>
                      )}
                      {canUpdate && (
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => setCatModal({ open: true, category: c })}>
                          Edit
                        </button>
                      )}
                      {canDelete && (
                        <button type="button" className="btn btn-ghost btn-sm" style={{ color: 'var(--danger)' }} onClick={() => { setDeleteError(null); setDeletingCategory(c); }}>
                          Delete
                        </button>
                      )}
                    </div>
                  </header>
                  {c.items.length === 0 ? (
                    <p className="px-4 py-6 text-center text-sm text-ink-2">No dishes in this category yet.</p>
                  ) : (
                    <ul className="divide-y divide-[var(--line)]">
                      {c.items.map((it) => (
                        <li key={it.id} className={`flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-start ${it.isActive ? '' : 'opacity-60'}`}>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold">{it.name}</span>
                              {!it.isAvailable && <span className="badge badge-danger">Unavailable</span>}
                              {!it.isActive && <span className="badge badge-neutral">Hidden</span>}
                              {(it.dietaryTags ?? []).map((t) => (
                                <span key={t} className="badge badge-success">
                                  {t}
                                </span>
                              ))}
                              {(it.allergens ?? []).length > 0 && (
                                <span className="badge badge-warning" title="Contains allergens">
                                  ⚠ {it.allergens.join(', ')}
                                </span>
                              )}
                            </div>
                            {it.description && <p className="mt-0.5 text-sm text-ink-2">{it.description}</p>}
                            <p className="mt-1 text-xs text-ink-2">
                              {it.variants.length > 0 && (
                                <>
                                  Options:{' '}
                                  {it.variants
                                    .map((v) => `${v.name} ${formatMinor(v.priceMinor ?? it.basePriceMinor + v.priceDeltaMinor, currency)}${v.isDefault ? ' ★' : ''}${!v.isActive ? ' (off)' : ''}`)
                                    .join(' · ')}
                                  {' · '}
                                </>
                              )}
                              {(it.modifierGroups ?? []).length > 0 && (
                                <>Modifiers: {(it.modifierGroups ?? []).map((mg) => mg.group.name).join(', ')}{' · '}</>
                              )}
                              {it.prepMinutes !== null && it.prepMinutes !== undefined ? `${it.prepMinutes} min prep` : 'No prep time set'}
                            </p>
                          </div>
                          <div className="flex shrink-0 flex-wrap items-center gap-2">
                            <span className="tabular mr-1 text-sm font-bold">{formatMinor(it.basePriceMinor, currency)}</span>
                            {canUpdate && (
                              <>
                                <button type="button" className="btn btn-outline btn-sm" onClick={() => toggleAvailability(it)} disabled={toggleBusy === it.id}>
                                  {toggleBusy === it.id ? '…' : it.isAvailable ? 'Mark unavailable' : 'Mark available'}
                                </button>
                                <button type="button" className="btn btn-outline btn-sm" onClick={() => setItemModal({ open: true, item: it, categoryId: it.categoryId })}>
                                  Edit
                                </button>
                              </>
                            )}
                            {canDelete && (
                              <button type="button" className="btn btn-ghost btn-sm" style={{ color: 'var(--danger)' }} onClick={() => { setDeleteError(null); setDeletingItem(it); }}>
                                Delete
                              </button>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              ))}
            </div>
          )}

          {!canCreate && !canUpdate && !canDelete && <p className="mt-4 text-center text-xs text-ink-2">Your role has read-only access to the menu.</p>}
        </>
      )}

      {branchId && (
        <MenuModal
          open={menuModal.open}
          menu={menuModal.menu}
          branchId={branchId}
          onClose={() => setMenuModal({ open: false, menu: null })}
          onSaved={() => {
            setMenuModal({ open: false, menu: null });
            loadTree(true);
          }}
        />
      )}

      {menu && (
        <CategoryModal
          open={catModal.open}
          category={catModal.category}
          menuId={menu.id}
          stations={stations}
          onClose={() => setCatModal({ open: false, category: null })}
          onSaved={() => {
            setCatModal({ open: false, category: null });
            loadTree(true);
          }}
        />
      )}

      <ItemModal
        open={itemModal.open}
        item={itemModal.item}
        defaultCategoryId={itemModal.categoryId || categories[0]?.id || ''}
        categories={categories}
        groups={groups}
        currency={currency}
        onClose={() => setItemModal({ open: false, item: null, categoryId: '' })}
        onSaved={() => {
          setItemModal({ open: false, item: null, categoryId: '' });
          loadTree(true);
          loadGroups();
        }}
      />

      <GroupsManager
        open={groupsOpen}
        groups={groups}
        currency={currency}
        canDelete={canDelete}
        onClose={() => setGroupsOpen(false)}
        onChanged={() => {
          loadGroups();
          loadTree(true);
        }}
      />

      <Modal
        open={Boolean(deleteTarget)}
        title={deletingMenu ? 'Delete menu' : deletingCategory ? 'Delete category' : 'Remove dish'}
        onClose={() => !deleteBusy && (setDeletingMenu(null), setDeletingCategory(null), setDeletingItem(null))}
        footer={
          <>
            <button type="button" className="btn btn-outline" onClick={() => { setDeletingMenu(null); setDeletingCategory(null); setDeletingItem(null); }} disabled={deleteBusy}>
              Cancel
            </button>
            <button type="button" className="btn btn-danger" onClick={confirmDelete} disabled={deleteBusy}>
              {deleteBusy ? 'Working…' : 'Confirm delete'}
            </button>
          </>
        }
      >
        <p className="text-sm text-ink-2">
          {deletingMenu && (
            <>
              Delete the menu <span className="font-semibold text-ink">{deletingMenu.name}</span> and its categories? Dishes are removed from the guest menu. Existing orders keep their history.
            </>
          )}
          {deletingCategory && (
            <>
              Delete the category <span className="font-semibold text-ink">{deletingCategory.name}</span>? Categories that still contain dishes cannot be deleted — move or remove those dishes first.
            </>
          )}
          {deletingItem && (
            <>
              Remove <span className="font-semibold text-ink">{deletingItem.name}</span> from the menu? It will no longer be orderable; past orders are unaffected.
            </>
          )}
        </p>
        {deleteError && (
          <p role="alert" className="mt-3 rounded-lg px-3 py-2 text-sm" style={{ background: 'color-mix(in srgb, var(--danger) 10%, transparent)', color: 'var(--danger)' }}>
            {deleteError}
          </p>
        )}
      </Modal>
    </div>
  );
}
