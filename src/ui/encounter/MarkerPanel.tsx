import { useState } from 'react';
import type { AreaMarker, Encounter, Region } from '@/core/model';
import { regionEffect } from '@/core/rules/areaEffects';
import { areaSourceName, describeAreaLife, roundsLeft, setAreaLife, type AreaSource } from '@/state/areaLifetime';
import { useEncounterStore } from '@/state/encounterStore';
import { useRemoteDmStore } from '@/sync/dmMirror';
import { CheckboxField, NumberField, SelectField, TextField } from '../components/fields';
import { Button, Section, Term } from '../kit';
import { EffectBadges, LIGHT_RULES } from './AreaBadges';
import { endAreaById, patchMapRegion, removeMapRegion } from './areaCommands';
import { AreaEffectFields } from './AreaEffectFields';
import { AreaTemplatePicker } from './AreaPicker';
import { AreaTargets } from './AreaTargets';
import { useEncounterFields } from './encounterFields';
import { FROM_COMBATANT, FROM_ITEM, FROM_NONE, useEncounterUi } from './encounterUiStore';
import { MapSwitchPanel } from './MapSwitchPanel';

/** What placed areas are shown by: who made them and how long they last. */
type AreaEncounter = Pick<Encounter, 'markers' | 'combatants' | 'round' | 'turnIndex'>;

/** Region kinds that change the game where they lie; the map editor has the others too. */
const MAP_EFFECT_KINDS = ['obscured', 'light', 'difficult', 'hazard'] as const;
type MapEffectKind = (typeof MAP_EFFECT_KINDS)[number];
const MAP_EFFECT_LABEL: Record<MapEffectKind, string> = {
  obscured: 'Fog or smoke',
  light: 'Light or darkness',
  difficult: 'Difficult terrain',
  hazard: 'Hazard',
};
const LIGHT_LEVELS = Object.keys(LIGHT_RULES) as (keyof typeof LIGHT_RULES)[];

function isMapEffect(region: Region): region is Region & { kind: MapEffectKind } {
  return MAP_EFFECT_KINDS.some((k) => k === region.kind);
}

function patchMarker(id: string, label: string, recipe: (marker: AreaMarker) => void): void {
  useEncounterStore.getState().update((d) => {
    const marker = d.markers.find((m) => m.id === id);
    if (marker) recipe(marker);
  }, label);
}

function sourceCode(marker: AreaMarker): string {
  return marker.sourceCombatantId !== undefined
    ? FROM_COMBATANT + marker.sourceCombatantId
    : marker.sourceText !== undefined
      ? FROM_ITEM
      : FROM_NONE;
}

/** Name, rules and reminder of an effect that is part of the map; every change is saved into the map. */
function MapEffectForm({ region }: { region: Region & { kind: MapEffectKind } }) {
  const patch = (label: string, change: Partial<Region>) => patchMapRegion(region.id, label, change);
  return (
    <div className="area-edit">
      <TextField label="Name" value={region.name} onChange={(name) => patch(`Rename ${region.name}`, { name })} />
      <SelectField
        label="Does"
        value={region.kind}
        options={MAP_EFFECT_KINDS}
        format={(k) => MAP_EFFECT_LABEL[k]}
        onChange={(kind) =>
          patch(`Kind of ${region.name}`, { kind, light: kind === 'light' ? (region.light ?? 'darkness') : null })
        }
      />
      {region.kind === 'light' && (
        <SelectField
          label="Light inside"
          value={region.light ?? 'darkness'}
          options={LIGHT_LEVELS}
          format={(l) => LIGHT_RULES[l].text}
          onChange={(light) => patch(`Light of ${region.name}`, { light })}
        />
      )}
      <TextField
        label="Reminder"
        value={region.notes}
        onChange={(notes) => patch(`Reminder of ${region.name}`, { notes })}
      />
      <p className="muted small">Shape and place change in the map editor (step 3, Areas).</p>
    </div>
  );
}

/** Effects that are part of the place: regions of the map, the same in every encounter on it. */
function MapEffects() {
  const regions = useEncounterStore((s) => s.map?.regions);
  const desktop = useRemoteDmStore((s) => s.host === null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const effects = (regions ?? []).filter(isMapEffect);
  return (
    <Section title={`Map (always there) · ${effects.length}`} collapsible>
      <div className="list">
        {effects.map((region) => (
          <div key={region.id} className="area-row">
            <div className="row">
              <span className="swatch" style={{ background: region.color }} />
              <span className="grow">{region.name}</span>
              <EffectBadges effect={regionEffect(region)} />
              <Button
                icon={region.hiddenFromPlayers ? 'eyeOff' : 'eye'}
                label={region.hiddenFromPlayers ? 'Hidden from players' : 'Visible to players'}
                iconOnly
                variant="ghost"
                active={!region.hiddenFromPlayers}
                disabled={!desktop}
                onClick={() =>
                  patchMapRegion(region.id, `${region.hiddenFromPlayers ? 'Show' : 'Hide'} ${region.name}`, {
                    hiddenFromPlayers: !region.hiddenFromPlayers,
                  })
                }
              />
              <Button
                icon="edit"
                label={`Edit ${region.name}`}
                iconOnly
                variant="ghost"
                active={editingId === region.id}
                disabled={!desktop}
                onClick={() => setEditingId(editingId === region.id ? null : region.id)}
              />
              <Button
                icon="trash"
                label={`Remove ${region.name} from the map`}
                iconOnly
                variant="ghost"
                disabled={!desktop}
                onClick={() => removeMapRegion(region)}
              />
            </div>
            <div className="area-row-sub muted small">{MAP_EFFECT_LABEL[region.kind].toLowerCase()} · no end</div>
            {editingId === region.id && desktop && <MapEffectForm region={region} />}
          </div>
        ))}
        {effects.length === 0 && (
          <p className="muted small">
            Nothing is part of this place yet. Place an area with “Lasts: Always”, or draw regions in the map editor.
          </p>
        )}
        {!desktop && effects.length > 0 && (
          <p className="muted small">Only the desktop app changes what is part of the map.</p>
        )}
      </div>
    </Section>
  );
}

/** Label, lifetime, source and rules of a cast or thrown area; every committed field is one undo step. */
function PlacedAreaForm({ marker, encounter }: { marker: AreaMarker; encounter: AreaEncounter }) {
  const names = new Map(encounter.combatants.map((c) => [FROM_COMBATANT + c.id, c.name]));
  const from = sourceCode(marker);
  const rounds = marker.expires ? roundsLeft(encounter, marker.expires) : null;
  const source = (code: string): AreaSource =>
    code.startsWith(FROM_COMBATANT)
      ? { kind: 'combatant', id: code.slice(FROM_COMBATANT.length) }
      : code === FROM_ITEM
        ? { kind: 'text', text: marker.sourceText ?? 'Item' }
        : { kind: 'none' };
  // Lifetime and source hang together (concentration needs a caster), so
  // they change through one rule.
  const life = (change: { rounds?: number | null; concentration?: boolean; source?: AreaSource }) =>
    useEncounterStore.getState().update(
      (d) =>
        setAreaLife(d, marker.id, {
          rounds,
          concentration: marker.concentration === true,
          source: source(from),
          ...change,
        }),
      `Change ${marker.label}`,
    );
  return (
    <div className="area-edit">
      <TextField
        label="Name"
        value={marker.label}
        onChange={(label) => patchMarker(marker.id, `Rename ${marker.label}`, (m) => void (m.label = label))}
      />
      <SelectField
        label="From"
        value={from}
        options={[FROM_NONE, ...names.keys(), FROM_ITEM]}
        format={(code) => (code === FROM_NONE ? 'Nobody' : code === FROM_ITEM ? 'An item or trap' : names.get(code)!)}
        onChange={(code) => life({ source: source(code) })}
      />
      {from === FROM_ITEM && (
        <TextField
          label="Item"
          value={marker.sourceText ?? ''}
          onChange={(text) => life({ source: { kind: 'text', text } })}
        />
      )}
      <CheckboxField
        label="Ends after rounds"
        value={rounds !== null}
        onChange={(on) => life({ rounds: on ? 10 : null })}
      />
      {rounds !== null && (
        <NumberField
          label="Rounds left"
          min={1}
          max={14400}
          value={rounds}
          onChange={(v) => life({ rounds: Math.round(v) })}
        />
      )}
      {marker.sourceCombatantId !== undefined && (
        <CheckboxField
          label="Concentration"
          value={marker.concentration === true}
          onChange={(concentration) => life({ concentration })}
        />
      )}
      <p className="muted small">
        <Term k="areaDuration">Rounds</Term> count down by themselves; an area held by{' '}
        <Term k="concentration">concentration</Term> ends when its caster loses it.
      </p>
      <AreaEffectFields
        effect={marker.effect}
        onChange={(effect) =>
          patchMarker(marker.id, `Rules of ${marker.label}`, (m) => {
            delete m.effect;
            if (effect) m.effect = effect;
          })
        }
      />
    </div>
  );
}

function PlacedAreaRow({ marker, encounter }: { marker: AreaMarker; encounter: AreaEncounter }) {
  const targetsId = useEncounterUi((s) => s.areaTargetsId);
  const [editing, setEditing] = useState(false);
  const listed = marker.id === targetsId;
  return (
    <div className={listed ? 'area-row selected' : 'area-row'}>
      <div className="row">
        <span className="swatch" style={{ background: marker.color }} />
        <span className="grow">{marker.label}</span>
        <EffectBadges effect={marker.effect} />
        <Button
          icon="users"
          label={listed ? 'Hide targets' : 'Targets, saves and damage'}
          iconOnly
          variant="ghost"
          active={listed}
          onClick={() => useEncounterUi.setState({ areaTargetsId: listed ? null : marker.id })}
        />
        <Button
          icon={marker.visibleToPlayers ? 'eye' : 'eyeOff'}
          label={marker.visibleToPlayers ? 'Visible to players' : 'Hidden from players (still shapes their fog)'}
          iconOnly
          variant="ghost"
          active={marker.visibleToPlayers}
          onClick={() =>
            patchMarker(
              marker.id,
              `${marker.visibleToPlayers ? 'Hide' : 'Show'} ${marker.label}`,
              (m) => void (m.visibleToPlayers = !marker.visibleToPlayers),
            )
          }
        />
        <Button
          icon="edit"
          label={`Edit ${marker.label}`}
          iconOnly
          variant="ghost"
          active={editing}
          onClick={() => setEditing(!editing)}
        />
        <Button
          icon="trash"
          label={`End ${marker.label}`}
          iconOnly
          variant="ghost"
          onClick={() => endAreaById(marker.id)}
        />
      </div>
      <div className="area-row-sub muted small">
        {marker.shape} {marker.sizeFt} ft · {describeAreaLife(encounter, marker)}
      </div>
      {editing && <PlacedAreaForm marker={marker} encounter={encounter} />}
    </div>
  );
}

/** Areas cast or thrown during play, under the creature or item they come from. */
function PlacedAreas({ encounter }: { encounter: AreaEncounter }) {
  const sources = [...new Set(encounter.markers.map((m) => areaSourceName(encounter, m)))];
  return (
    <Section title={`Cast and thrown · ${encounter.markers.length}`}>
      {sources.map((source) => (
        <div key={source} className="area-source">
          <h4 className="area-group">{source === '' ? 'No source' : source}</h4>
          <div className="list">
            {encounter.markers
              .filter((m) => areaSourceName(encounter, m) === source)
              .map((m) => (
                <PlacedAreaRow key={m.id} marker={m} encounter={encounter} />
              ))}
          </div>
        </div>
      ))}
      {encounter.markers.length === 0 && (
        <p className="muted small">Nothing cast or thrown yet. Pick an area below and click the map.</p>
      )}
    </Section>
  );
}

/**
 * Areas tab: what is part of the place (map), what was cast or thrown (encounter) with who made it and how
 * long it lasts, the picker for new areas, and the map's lights and doors.
 */
export function MarkerPanel() {
  const encounter = useEncounterFields('markers', 'combatants', 'round', 'turnIndex');
  const targetsId = useEncounterUi((s) => s.areaTargetsId);
  const selected = encounter?.markers.find((m) => m.id === targetsId);
  return (
    encounter && (
      <div className="col">
        {selected && <AreaTargets key={selected.id} marker={selected} combatants={encounter.combatants} />}
        <PlacedAreas encounter={encounter} />
        <MapEffects />
        <Section title="Place an area" collapsible>
          <AreaTemplatePicker />
        </Section>
        <MapSwitchPanel />
      </div>
    )
  );
}
