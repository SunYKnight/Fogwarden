import { useMemo } from 'react';
import type { AuroraEquipment } from '@/core/import/auroraBuilder';
import { auroraMarkdown } from '@/core/import/auroraMarkdown';
import { firstChild } from '@/core/xml';
import type { AuroraElements } from '@/data/auroraBuilder';
import { Markdown } from '../../components/Markdown';
import { Button } from '../../kit';
import { startingEquipmentText, type FacetKey } from './elementInfo';
import { equipmentCatalog, withItemAdded, withItemChanged } from './equipment';
import { OptionPicker } from './OptionPicker';
import { WholeNumberInput } from './WholeNumberInput';

const FACETS: readonly FacetKey[] = ['kind', 'category', 'source'];
const NO_ROWS: never[] = [];
const MAX_QUANTITY = 9999;

interface EquipmentStepProps {
  elements: AuroraElements;
  equipment: AuroraEquipment[];
  /** Ids of the starting class and the background, whose descriptions name the starting equipment. */
  origins: string[];
  met: (requirements: string) => boolean;
  onChange: (equipment: AuroraEquipment[]) => void;
}

/** What the character carries: the list with quantity and equipped, and the catalogue to add from. */
export function EquipmentStep({ elements, equipment, origins, met, onChange }: EquipmentStepProps) {
  const { index, byType } = elements;
  const catalog = useMemo(() => equipmentCatalog(byType), [byType]);
  const picked = useMemo(() => equipment.flatMap((item) => Array<string>(item.quantity).fill(item.id)), [equipment]);
  const starting = useMemo(
    () =>
      origins
        .map((id) => index.get(id))
        .map((element) => ({
          name: element?.attributes.name ?? '',
          text: startingEquipmentText(
            auroraMarkdown(element && firstChild(element, 'description'), (ref) => index.get(ref)?.attributes.name),
          ),
        }))
        .filter((entry) => entry.text !== ''),
    [index, origins],
  );
  return (
    <>
      <div className={starting.length > 0 ? 'cb-equipment-top split' : 'cb-equipment-top'}>
        <section className="cb-group">
          <h4>Carried ({equipment.length})</h4>
          {equipment.length === 0 && <p className="muted">Nothing yet. Add weapons, armor and gear below.</p>}
          {equipment.map((item, i) => (
            <div key={`${item.id}-${i}`} className="row cb-item-row">
              <span className="cb-item-name">{item.name}</span>
              <WholeNumberInput
                className="cb-number"
                label={`Quantity of ${item.name}`}
                value={item.quantity}
                min={1}
                max={MAX_QUANTITY}
                onChange={(quantity) => onChange(withItemChanged(equipment, i, { quantity }))}
              />
              <label className="row small">
                <input
                  type="checkbox"
                  checked={item.equipped}
                  onChange={(e) => onChange(withItemChanged(equipment, i, { equipped: e.target.checked }))}
                />
                Equipped
              </label>
              <Button
                icon="trash"
                label={`Remove ${item.name}`}
                iconOnly
                variant="ghost"
                className="row-delete"
                onClick={() => onChange(equipment.filter((_, j) => j !== i))}
              />
            </div>
          ))}
        </section>
        {starting.length > 0 && (
          <details className="cb-starting" open>
            <summary>Starting equipment by the book</summary>
            {starting.map((entry) => (
              <div key={entry.name}>
                <strong>{entry.name}</strong>
                <Markdown text={entry.text} empty="" />
              </div>
            ))}
            <p className="muted small">Add what you take from the list below.</p>
          </details>
        )}
      </div>
      <section className="cb-group cb-group-fill">
        <h4>Add items</h4>
        <OptionPicker
          index={index}
          label="Items"
          rows={catalog}
          blocked={NO_ROWS}
          picked={picked}
          capacity={Infinity}
          repeatable
          facets={FACETS}
          accent={false}
          pickLabel="Add"
          met={met}
          onPick={(row) => onChange(withItemAdded(equipment, row))}
          focusSearch={false}
        />
      </section>
    </>
  );
}
