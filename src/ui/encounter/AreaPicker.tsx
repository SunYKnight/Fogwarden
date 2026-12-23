import { useState } from 'react';
import { AREA_SHAPES, createMarkerTemplate, type AreaEffect, type MarkerTemplate } from '@/core/model';
import { countOf } from '@/core/plural';
import { AREA_PRESETS } from '@/core/rules/areaPresets';
import { templateLifetime } from '@/state/areaLifetime';
import { currentCombatant } from '@/state/encounterActions';
import { useEncounterStore } from '@/state/encounterStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useRemoteDmStore } from '@/sync/dmMirror';
import { NumberField, SelectField, TextField } from '../components/fields';
import { Button, Term } from '../kit';
import { EffectBadges, effectSummary } from './AreaBadges';
import { AreaEffectFields, NO_EFFECT } from './AreaEffectFields';
import {
  AREA_LASTS,
  FROM_AUTO,
  FROM_COMBATANT,
  FROM_ITEM,
  FROM_NONE,
  startAreaPlacement,
  useEncounterUi,
  type AreaLasts,
  type AreaOptions,
} from './encounterUiStore';

const LASTS_LABEL: Record<AreaLasts, string> = {
  template: 'As the area says',
  map: 'Always (part of the map)',
  rounds: 'Rounds',
  concentration: 'While its caster concentrates',
  'until-removed': 'Until I remove it',
};

/** `concentration, up to 600 rounds`, `10 rounds` or nothing: what a template says about its lifetime. */
function templateLife(template: MarkerTemplate): string {
  const life = templateLifetime(template);
  const rounds = life.kind === 'until-removed' || life.rounds === undefined ? '' : countOf(life.rounds, 'round');
  return life.kind === 'concentration' ? `concentration${rounds === '' ? '' : `, up to ${rounds}`}` : rounds;
}

/**
 * How long the next area lasts and who it comes from. Presets need no answer here: an area lasts as its
 * template says and comes from the selected creature, else from the one whose turn it is.
 */
function AreaOptionsFields() {
  const options = useEncounterUi((s) => s.areaOptions);
  const combatants = useEncounterStore((s) => s.encounter?.combatants);
  const selectedId = useEncounterStore((s) => s.selectedCombatantId);
  const current = useEncounterStore((s) => (s.encounter ? currentCombatant(s.encounter) : null));
  const desktop = useRemoteDmStore((s) => s.host === null);
  const set = (patch: Partial<AreaOptions>) =>
    useEncounterUi.setState((s) => ({ areaOptions: { ...s.areaOptions, ...patch } }));
  const selected = combatants?.find((c) => c.id === selectedId);
  const auto = selected ? `${selected.name} (selected)` : current ? `${current.name} (its turn)` : 'Nobody';
  const names = new Map((combatants ?? []).map((c) => [FROM_COMBATANT + c.id, c.name]));
  const fromLabel: Record<string, string> = {
    [FROM_AUTO]: auto,
    [FROM_ITEM]: 'An item or trap…',
    [FROM_NONE]: 'Nobody',
  };
  const nobody =
    options.from === FROM_NONE || options.from === FROM_ITEM || (options.from === FROM_AUTO && !selected && !current);
  return (
    <div className="area-options">
      <SelectField
        label="Lasts"
        value={options.lasts}
        // Only the desktop app holds the map files.
        options={AREA_LASTS.filter((l) => l !== 'map' || desktop)}
        format={(l) => LASTS_LABEL[l]}
        onChange={(lasts) => set({ lasts })}
      />
      {options.lasts === 'rounds' && (
        <NumberField label="Rounds" min={1} max={14400} value={options.rounds} onChange={(rounds) => set({ rounds })} />
      )}
      {options.lasts === 'map' ? (
        <p className="muted small">Saved into the map: every encounter on it has it. No source, no duration.</p>
      ) : (
        <>
          <SelectField
            label="From"
            value={options.from}
            options={[FROM_AUTO, ...names.keys(), FROM_ITEM, FROM_NONE]}
            format={(from) => fromLabel[from] ?? names.get(from) ?? from}
            onChange={(from) => set({ from })}
          />
          {options.from === FROM_ITEM && (
            <TextField label="Item" placeholder="Smoke bomb" value={options.item} onChange={(item) => set({ item })} />
          )}
          {options.lasts === 'concentration' && nobody && (
            <p className="muted small">
              <Term k="concentration">Concentration</Term> needs a creature to hold it: pick it under From.
            </p>
          )}
        </>
      )}
    </div>
  );
}

interface TemplateRowProps {
  template: MarkerTemplate;
  /** A preset of the app: no library template stands behind the area it places. */
  builtIn?: boolean;
  onPick?: () => void;
}

function TemplateRow({ template, builtIn = false, onPick }: TemplateRowProps) {
  const placing = useEncounterUi((s) => s.placement?.template.id === template.id);
  const rules = effectSummary(template.effect);
  const life = templateLife(template);
  const details = [`${template.shape} ${template.sizeFt} ft`, rules, life].filter((d) => d !== '').join(' · ');
  return (
    <button
      type="button"
      className={placing ? 'list-item selected' : 'list-item'}
      title={`${details}: click the map to place`}
      onClick={() => {
        startAreaPlacement(template, builtIn);
        onPick?.();
      }}
    >
      <span className="swatch" style={{ background: template.color }} />
      <span className="grow">{template.name}</span>
      <EffectBadges effect={template.effect} />
      <span className="muted small">
        {template.shape} {template.sizeFt} ft
      </span>
    </button>
  );
}

const CUSTOM_COLOR = { fog: '#cfd6dd', dark: '#16161c', ground: '#8b6b3d', other: '#8f7fd6' };

function customColor(effect: AreaEffect): string {
  const dark = effect.light === 'magical-darkness' || effect.light === 'darkness';
  return effect.sight === 'obscured'
    ? CUSTOM_COLOR.fog
    : dark
      ? CUSTOM_COLOR.dark
      : effect.difficultTerrain
        ? CUSTOM_COLOR.ground
        : CUSTOM_COLOR.other;
}

/** An effect made up at the table: any shape and size, any mix of rules; it needs no library template. */
function CustomEffectForm({ onPick }: { onPick?: () => void }) {
  const [name, setName] = useState('Difficult terrain');
  const [shape, setShape] = useState<MarkerTemplate['shape']>('cube');
  const [sizeFt, setSizeFt] = useState(10);
  const [widthFt, setWidthFt] = useState(5);
  const [effect, setEffect] = useState<AreaEffect>({ ...NO_EFFECT, difficultTerrain: true });
  const place = () => {
    const template: MarkerTemplate = {
      ...createMarkerTemplate(name.trim() === '' ? 'Effect' : name.trim()),
      shape,
      sizeFt,
      widthFt,
      heightFt: sizeFt,
      color: customColor(effect),
      opacity: 0.4,
      effect,
    };
    startAreaPlacement(template, true);
    onPick?.();
  };
  return (
    <div className="area-custom">
      <TextField label="Name" value={name} onChange={setName} />
      <SelectField label="Shape" value={shape} options={AREA_SHAPES} onChange={setShape} />
      <NumberField
        label={shape === 'sphere' || shape === 'cylinder' ? 'Radius' : shape === 'cube' ? 'Side' : 'Length'}
        suffix="ft"
        min={5}
        step={5}
        value={sizeFt}
        onChange={setSizeFt}
      />
      {shape === 'line' && (
        <NumberField label="Width" suffix="ft" min={5} step={5} value={widthFt} onChange={setWidthFt} />
      )}
      <AreaEffectFields effect={effect} onChange={(next) => setEffect(next ?? NO_EFFECT)} />
      <Button icon="area" label="Place on the map" onClick={place} />
    </div>
  );
}

/**
 * Areas to place: ready-made effects first (fog, darkness, difficult terrain: the built-in presets, then the
 * library's own), a custom one, then the other templates. Picking one waits for its origin click on the map.
 */
export function AreaTemplatePicker({ onPick }: { onPick?: () => void }) {
  const templates = useLibraryStore((s) => s.listings.marker.listed);
  const [custom, setCustom] = useState(false);
  const effects = templates.filter((t) => t.doc.effect !== undefined);
  const others = templates.filter((t) => t.doc.effect === undefined);
  return (
    <div className="area-picker">
      <AreaOptionsFields />
      <h4 className="area-group">Effects</h4>
      <div className="area-templates">
        {AREA_PRESETS.map((preset) => (
          <TemplateRow key={preset.id} template={preset} builtIn onPick={onPick} />
        ))}
        {effects.map(({ ref, doc }) => (
          <TemplateRow key={ref.id} template={doc} onPick={onPick} />
        ))}
        <button
          type="button"
          className={custom ? 'list-item selected' : 'list-item'}
          aria-expanded={custom}
          onClick={() => setCustom(!custom)}
        >
          <span className="grow">Custom effect…</span>
          <span className="muted small">any shape and size</span>
        </button>
      </div>
      {custom && <CustomEffectForm onPick={onPick} />}
      <h4 className="area-group">Spells and shapes</h4>
      {others.length > 0 ? (
        <div className="area-templates">
          {others.map(({ ref, doc }) => (
            <TemplateRow key={ref.id} template={doc} onPick={onPick} />
          ))}
        </div>
      ) : (
        <p className="muted small">Create area templates in the Compendium.</p>
      )}
    </div>
  );
}
