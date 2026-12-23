import type { AuroraEquipment } from '@/core/import/auroraBuilder';
import type { XmlElement } from '@/core/xml';
import type { PickerRow } from './picker';

/** The builder's equipment: the catalogue of the element files and the list the character carries. */

const ITEM_TYPES = ['Weapon', 'Armor', 'Item', 'Magic Item'];

/** Every weapon, armor, item and magic item of the element files by name. */
export function equipmentCatalog(byType: Map<string, XmlElement[]>): PickerRow[] {
  return ITEM_TYPES.flatMap((type) => byType.get(type) ?? [])
    .filter((e) => (e.attributes.name ?? '') !== '' && (e.attributes.id ?? '') !== '')
    .map((e) => ({ id: e.attributes.id!, name: e.attributes.name!, source: e.attributes.source ?? '' }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.source.localeCompare(b.source));
}

/** The equipment with one more of the item: a further piece of an entry it has, else a new entry. */
export function withItemAdded(equipment: AuroraEquipment[], item: { id: string; name: string }): AuroraEquipment[] {
  const at = equipment.findIndex((e) => e.id === item.id);
  return at === -1
    ? [...equipment, { id: item.id, name: item.name, quantity: 1, equipped: false, source: null }]
    : equipment.map((e, i) => (i === at ? { ...e, quantity: e.quantity + 1 } : e));
}

/** The equipment with entry `at` changed; a quantity stays at 1 or more. */
export function withItemChanged(
  equipment: AuroraEquipment[],
  at: number,
  change: Partial<Pick<AuroraEquipment, 'quantity' | 'equipped'>>,
): AuroraEquipment[] {
  return equipment.map((e, i) =>
    i === at ? { ...e, ...change, quantity: Math.max(1, Math.round(change.quantity ?? e.quantity) || 1) } : e,
  );
}
