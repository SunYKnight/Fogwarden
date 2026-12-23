import type { OpeningState } from '@/core/model';
import type { HitTag } from '@/render/mapRenderContext';
import { useEncounterStore } from '@/state/encounterStore';
import { Button, Section } from '../kit';
import { useEncounterFields } from './encounterFields';
import { useEncounterUi } from './encounterUiStore';
import { fixedLights, lightLit, lightName, openingName, openingState, setLights, setOpeningState } from './mapSwitches';

const OPENING_STATES: readonly OpeningState[] = ['open', 'closed', 'locked'];

/** Pointing at a row highlights its light or door on the map, as pointing at the thing itself does. */
function pointsAt(hit: HitTag) {
  return {
    onMouseEnter: () => useEncounterUi.setState({ hover: hit }),
    onMouseLeave: () => useEncounterUi.setState({ hover: null }),
  };
}

/**
 * Every fixed light and every door of the map as a list with its switch, so nothing depends on hitting a
 * small handle on the map. Clicking them on the map does the same.
 */
export function MapSwitchPanel() {
  const encounter = useEncounterFields('openingStates', 'lightStates');
  const map = useEncounterStore((s) => s.map);
  const lights = map ? fixedLights(map) : [];
  const openings = map?.openings ?? [];
  const lit = lights.filter((l) => encounter && lightLit(encounter, l));
  const ids = lights.map((l) => l.id);
  return (
    encounter && (
      <>
        <Section title={`Lights (${lit.length} of ${lights.length} lit)`} collapsible>
          {lights.length > 0 ? (
            <>
              <div className="row">
                <span className="grow muted small">All lights · or click a light on the map</span>
                <Button label="All lit" disabled={lit.length === lights.length} onClick={() => setLights(ids, true)} />
                <Button label="All out" disabled={lit.length === 0} onClick={() => setLights(ids, false)} />
              </div>
              <ul className="switch-list">
                {lights.map((light) => {
                  const on = lightLit(encounter, light);
                  return (
                    <li key={light.id} {...pointsAt({ kind: 'light', id: light.id })}>
                      <label className="row">
                        <span className="swatch" style={{ background: on ? light.color : 'var(--border)' }} />
                        <span className="grow">
                          {lightName(light)}{' '}
                          <span className="muted small">
                            {light.brightFt} ft + {light.dimFt} ft dim
                          </span>
                        </span>
                        <span className="muted small">{on ? 'lit' : 'out'}</span>
                        <input
                          type="checkbox"
                          role="switch"
                          aria-label={`${lightName(light)} lit`}
                          checked={on}
                          onChange={() => setLights([light.id], !on)}
                        />
                      </label>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : (
            <p className="muted small">
              This map has no fixed lights. Add torches and braziers in the map editor (step 4, Objects); a token
              carries its own light (right-click it).
            </p>
          )}
        </Section>
        <Section title={`Doors and windows (${openings.length})`} collapsible>
          {openings.length > 0 ? (
            <>
              <p className="muted small">
                Point at a row to see the door on the map. There: click opens or closes, Shift+click locks.
              </p>
              <ul className="switch-list">
                {openings.map((opening, index) => (
                  <li key={opening.id} className="row" {...pointsAt({ kind: 'opening', id: opening.id })}>
                    <span className="grow">
                      {openingName(opening)} {index + 1}
                    </span>
                    <select
                      aria-label={`State of ${openingName(opening)} ${index + 1}`}
                      value={openingState(encounter, opening)}
                      onChange={(e) =>
                        setOpeningState(opening.id, OPENING_STATES.find((s) => s === e.target.value) ?? 'closed')
                      }
                    >
                      {OPENING_STATES.map((state) => (
                        <option key={state} value={state}>
                          {state}
                        </option>
                      ))}
                    </select>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="muted small">This map has no doors or windows.</p>
          )}
        </Section>
      </>
    )
  );
}
