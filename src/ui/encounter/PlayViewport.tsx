import { useCallback, useMemo, useRef, useState } from 'react';
import { PARTY_VIEW, type BattleMap, type OpeningState } from '@/core/model';
import type { HeightField } from '@/core/terrain/heightfield';
import { fogBrushPointer } from '@/render/fog/fogBrush';
import { useFogViewStore, type FogBrushMode } from '@/render/fog/fogViewStore';
import { SCENE_LAYERS } from '@/render/layers';
import type { HitTag, MapPointerEvent } from '@/render/mapRenderContext';
import { MapView } from '@/render/MapView';
import { useAppStore } from '@/state/appStore';
import { useEncounterStore } from '@/state/encounterStore';
import { usePingStore } from '@/state/pingStore';
import { useDmScene } from '@/state/scene';
import { useDmCameraStore } from '@/sync/cameraStore';
import { CutawayToggle } from '../components/CutawayToggle';
import { CheckboxField, SelectField, SliderField } from '../components/fields';
import { Button, Dialog, Icon, Popover, ToolButton, type IconName } from '../kit';
import { placementNote } from './areaCommands';
import { AreaTemplatePicker } from './AreaPicker';
import { targetWarning } from './combatantCommands';
import { useEncounterFields } from './encounterFields';
import { EncounterOverlay } from './EncounterOverlay';
import { handleEncounterPointer } from './encounterPointer';
import { cancelInteraction, chooseTool, useEncounterUi } from './encounterUiStore';
import { openLightMenu, openOpeningMenu } from './mapMenu';
import { lightLit, lightName } from './mapSwitches';
import { UnplacedChip } from './UnplacedChip';
import { openCombatantMenu } from './tokenMenu';
import { setViewAs, useViewAs, useViewAsFeed, viewAsChoices, type ViewAsChoice } from './viewAs';

// A right release nearer than this to its press is a click (menu), not a pan.
const CLICK_SLOP_PX = 4;

const BRUSHES: { mode: FogBrushMode; label: string; icon: IconName }[] = [
  { mode: 'off', label: 'Off', icon: 'cursor' },
  { mode: 'reveal', label: 'Reveal', icon: 'eye' },
  { mode: 'hide', label: 'Hide', icon: 'eyeOff' },
  { mode: 'erase', label: 'Erase', icon: 'eraser' },
];

const BRUSH_HINT: Record<FogBrushMode, string> = {
  off: '',
  reveal: 'Drag to reveal fog for the players · Esc stops the brush',
  hide: 'Drag to hide areas from the players · Esc stops the brush',
  erase: 'Drag to erase revealed and hidden areas · Esc stops the brush',
};

const OPENING_ACTIONS: Record<OpeningState, string> = {
  open: 'Click: close · Shift+click: lock',
  closed: 'Click: open · Shift+click: lock',
  locked: 'Shift+click: unlock',
};

/** What the DM clicks on the map besides the ground: these show a hand and a hint. */
const CLICKABLE: Record<HitTag['kind'], boolean> = {
  terrain: false,
  wall: false,
  opening: true,
  room: false,
  roof: false,
  region: false,
  light: true,
  prop: false,
  token: true,
  marker: false,
};

function ViewportHint() {
  const placement = useEncounterUi((s) => s.placement);
  const placingId = useEncounterUi((s) => s.placingId);
  const placingAll = useEncounterUi((s) => s.placingAll);
  const tool = useEncounterUi((s) => s.tool);
  const hover = useEncounterUi((s) => s.hover);
  const brush = useFogViewStore((s) => s.brush);
  const placingName = useEncounterStore((s) => s.encounter?.combatants.find((c) => c.id === placingId)?.name);
  const opening = useEncounterStore((s) =>
    hover?.kind === 'opening' ? s.map?.openings.find((o) => o.id === hover.id) : undefined,
  );
  const openingState = useEncounterStore((s) =>
    opening ? (s.encounter?.openingStates[opening.id] ?? opening.state) : null,
  );
  const light = useEncounterStore((s) =>
    hover?.kind === 'light' ? s.map?.lights.find((l) => l.id === hover.id) : undefined,
  );
  const lit = useEncounterStore((s) => (light && s.encounter ? lightLit(s.encounter, light) : false));
  const targeting = useEncounterUi((s) => s.targeting);
  const hoverName = useEncounterStore((s) =>
    hover?.kind === 'token' ? s.encounter?.combatants.find((c) => c.id === hover.id)?.name : undefined,
  );
  // Shown before the click, so the DM can still switch to disadvantage.
  const warning = targeting && hover?.kind === 'token' ? targetWarning(hover.id) : null;
  const placing = placement ? placementNote(placement.template) : '';
  const hints: [boolean, string][] = [
    [
      placement !== null && placement.origin === null,
      `Click the origin of ${placement?.template.name} (${placing}) · Esc cancels`,
    ],
    [placement !== null, 'Move the pointer to aim, click to confirm · Esc cancels'],
    [
      targeting !== null && hoverName !== undefined,
      `${hoverName}${warning ? `: ${warning}` : ''} · click to attack with ${targeting?.attack.name}`,
    ],
    [targeting !== null, `Pick the target for ${targeting?.attack.name} · Esc cancels`],
    [
      placingName !== undefined && placingAll,
      `Click a square to place ${placingName}, the next one follows · Esc stops`,
    ],
    [placingName !== undefined, `Click a square to place ${placingName} · Esc cancels`],
    [brush !== 'off', BRUSH_HINT[brush]],
    [tool === 'measure', 'Drag on the map to measure · S returns to Select'],
    [
      opening !== undefined && openingState !== null,
      `${opening?.secret ? 'Secret ' : ''}${opening?.kind} (${openingState}) · ` +
        (openingState ? OPENING_ACTIONS[openingState] : ''),
    ],
    [
      light !== undefined,
      `${light ? lightName(light) : ''} (${lit ? 'lit' : 'out'}) · Click: ${lit ? 'put out' : 'light'}`,
    ],
  ];
  const hint = hints.find(([active]) => active)?.[1];
  return hint && <div className="viewport-hint">{hint}</div>;
}

const MAP_CONTROLS = [
  'Click a token to select it, Shift+click to add it to the selection',
  'Drag a token to move it',
  'Right-click a token for actions',
  'After an attack button, click the target · Esc cancels',
  'Type a number, then Enter or − damages the selected creature, + heals',
  'Click a door to open or close it, Shift+click to lock it; right-click for every state',
  'Click a light to put it out or light it; the Areas tab lists all lights and doors',
  'Alt+click pings the spot for the players',
];

function MapHelp() {
  return (
    <Popover
      label="Map controls"
      trigger={(open, toggle) => <ToolButton icon="help" label="Help" active={open} onClick={toggle} />}
    >
      <ul className="map-help">
        {MAP_CONTROLS.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </Popover>
  );
}

const ALL_CHARACTERS = '';

/** Explored fog is not part of the undo history, so the DM confirms whose memory goes. */
function ResetExploredDialog({ onClose }: { onClose: () => void }) {
  const combatants = useEncounterStore((s) => s.encounter?.combatants ?? null);
  const characters = (combatants ?? []).filter((c) => c.side === 'player' || c.visionSource);
  const selectedId = useEncounterStore((s) => s.selectedCombatantId);
  const [chosen, setChosen] = useState(characters.some((c) => c.id === selectedId) ? selectedId! : ALL_CHARACTERS);
  const name = characters.find((c) => c.id === chosen)?.name;
  const reset = () => {
    useEncounterStore.getState().update((d) => {
      if (chosen === ALL_CHARACTERS) {
        d.fog.exploredBy = {};
      } else {
        delete d.fog.exploredBy[chosen];
      }
    });
    onClose();
  };
  return (
    <Dialog
      title="Reset explored areas"
      onClose={onClose}
      width={440}
      footer={
        <>
          <Button label="Cancel" onClick={onClose} />
          <Button label="Reset" variant="danger" onClick={reset} />
        </>
      }
    >
      <SelectField
        label="Forget what was explored by"
        value={chosen}
        options={[ALL_CHARACTERS, ...characters.map((c) => c.id)]}
        format={(id) => (id === ALL_CHARACTERS ? 'All characters' : (characters.find((c) => c.id === id)?.name ?? id))}
        onChange={setChosen}
      />
      <p>
        {name === undefined
          ? 'Every character forgets the areas they have explored'
          : `${name} forgets the areas they have explored; the party still remembers what the others saw`}
        . What their tokens see now stays visible.
      </p>
    </Dialog>
  );
}

function FogPanel() {
  const showFog = useFogViewStore((s) => s.showFogToDm);
  const brush = useFogViewStore((s) => s.brush);
  const radius = useFogViewStore((s) => s.brushRadiusFt);
  const computeMs = useFogViewStore((s) => s.computeMs);
  const { setShowFogToDm, setBrush, setBrushRadius } = useFogViewStore.getState();
  const [resetting, setResetting] = useState(false);

  return (
    <div className="fog-panel" role="group" aria-label="Fog">
      <div className="row">
        <strong>Fog of war</strong>
        <div className="spacer" />
        <Button
          icon="close"
          label="Close fog menu"
          iconOnly
          variant="ghost"
          shortcut="F"
          onClick={() => useEncounterUi.setState({ fogMenuOpen: false })}
        />
      </div>
      <CheckboxField label="Show fog to DM" value={showFog} onChange={setShowFogToDm} />
      <div className="row" role="group" aria-label="Fog brush">
        {BRUSHES.map(({ mode, label, icon }) => (
          <Button
            key={mode}
            icon={icon}
            label={label}
            active={brush === mode}
            onClick={() => {
              if (mode !== 'off') cancelInteraction();
              setBrush(mode);
            }}
          />
        ))}
      </div>
      <SliderField
        label="Brush radius"
        value={radius}
        min={5}
        max={60}
        step={5}
        suffix=" ft"
        onChange={setBrushRadius}
      />
      <div className="row">
        <Button icon="undo" label="Reset explored…" onClick={() => setResetting(true)} />
        <div className="spacer" />
        <span className="muted small">Visibility {computeMs === null ? '…' : `${Math.round(computeMs)} ms`}</span>
      </div>
      {resetting && <ResetExploredDialog onClose={() => setResetting(false)} />}
    </div>
  );
}

/** Shows the canvas as a player link of the party or of one character shows it. */
function ViewAsPicker({ view }: { view: ViewAsChoice | null }) {
  const encounter = useEncounterFields('combatants');
  const choices = useMemo(() => (encounter ? viewAsChoices(encounter) : []), [encounter]);
  const shown = view?.id ?? null;
  const options = [
    { id: null, name: 'DM', note: 'Everything, fog as a tint' },
    ...choices.map((c) => ({ ...c, note: c.id === PARTY_VIEW ? 'What any character sees' : 'Their player link' })),
  ];
  return (
    <Popover
      label="View as"
      trigger={(open, toggle) => (
        <ToolButton icon="eye" label="View as" active={open || view !== null} onClick={toggle} />
      )}
    >
      {(close) => (
        <div className="view-as-popover" role="group" aria-label="View as">
          {options.map(({ id, name, note }) => (
            <button
              key={id ?? ''}
              type="button"
              className={id === shown ? 'list-item selected' : 'list-item'}
              aria-pressed={id === shown}
              onClick={() => {
                setViewAs(id);
                close();
              }}
            >
              <span className="grow">{name}</span>
              <span className="muted small">{note}</span>
            </button>
          ))}
        </div>
      )}
    </Popover>
  );
}

function ViewAsBanner({ view }: { view: ViewAsChoice }) {
  return (
    <div className="view-as-banner" role="status">
      <Icon name="eye" />
      <span>
        Viewing as <strong>{view.name}</strong>
      </span>
      <Button label="Back to DM view" shortcut="Esc" onClick={() => setViewAs(null)} />
    </div>
  );
}

function CanvasToolbar({ view }: { view: ViewAsChoice | null }) {
  const tool = useEncounterUi((s) => s.tool);
  const camera = useEncounterUi((s) => s.camera);
  const placement = useEncounterUi((s) => s.placement);
  const fogMenuOpen = useEncounterUi((s) => s.fogMenuOpen);
  const brush = useFogViewStore((s) => s.brush);
  const pointerTool = brush === 'off' && placement === null;
  return (
    <div className="canvas-toolbar">
      <div className="canvas-group" role="toolbar" aria-label="Map tools">
        <ToolButton
          icon="cursor"
          label="Select"
          shortcut="S"
          active={pointerTool && tool === 'select'}
          onClick={() => chooseTool('select')}
        />
        <ToolButton
          icon="ruler"
          label="Measure"
          shortcut="M"
          active={pointerTool && tool === 'measure'}
          onClick={() => chooseTool('measure')}
        />
        <Popover
          label="Area templates"
          trigger={(open, toggle) => (
            <ToolButton icon="area" label="Area" active={open || placement !== null} onClick={toggle} />
          )}
        >
          {(close) => (
            <div className="area-popover">
              <AreaTemplatePicker onPick={close} />
              <p className="muted small">Placed areas, lights and doors: the Areas tab.</p>
            </div>
          )}
        </Popover>
      </div>
      <div className="canvas-group" role="toolbar" aria-label="Camera">
        <ToolButton
          icon="grid"
          label="Top"
          active={camera === 'top'}
          onClick={() => useEncounterUi.setState({ camera: 'top' })}
        />
        <ToolButton
          icon="cube"
          label="3D"
          active={camera === 'perspective'}
          onClick={() => useEncounterUi.setState({ camera: 'perspective' })}
        />
        {camera === 'perspective' && view === null && <CutawayToggle />}
      </div>
      <div className="canvas-group" role="toolbar" aria-label="Fog">
        <ToolButton
          icon="fog"
          label="Fog"
          shortcut="F"
          active={fogMenuOpen || brush !== 'off'}
          disabled={view !== null}
          onClick={() => useEncounterUi.setState({ fogMenuOpen: !fogMenuOpen })}
        />
      </div>
      <div className="canvas-group" role="toolbar" aria-label="View">
        <ViewAsPicker view={view} />
      </div>
      <div className="canvas-group" role="toolbar" aria-label="Help">
        <MapHelp />
      </div>
    </div>
  );
}

/**
 * Battle map of Play with its toolbar, fog menu, hint line and token context menu; during combat the
 * unplaced tray chip, which the set-up bar carries before. Viewing as a player, the map renders in player mode
 * from what that player link receives, while the DM's pointer tools keep working on it.
 */
export function PlayViewport({ map, terrain }: { map: BattleMap; terrain: HeightField }) {
  const reportError = useAppStore((s) => s.reportError);
  const camera = useEncounterUi((s) => s.camera);
  const fogMenuOpen = useEncounterUi((s) => s.fogMenuOpen);
  const showFog = useFogViewStore((s) => s.showFogToDm);
  const inCombat = useEncounterStore((s) => (s.encounter?.round ?? 0) > 0);
  const minute = useDmScene()?.minute ?? null;
  const rightDown = useRef<{ x: number; y: number } | null>(null);
  const rightHit = useRef<HitTag | null>(null);
  const view = useViewAs();
  const shownMap = useViewAsFeed(view, map);

  const hover = useEncounterUi((s) => s.hover);
  const targeting = useEncounterUi((s) => s.targeting !== null);
  const onPointer = useCallback(
    (event: MapPointerEvent) => {
      try {
        if (event.type === 'move') {
          const target = event.hit && CLICKABLE[event.hit.kind] ? event.hit : null;
          const { hover: current } = useEncounterUi.getState();
          // Moves arrive every frame; the store changes only between targets.
          if (current?.kind !== target?.kind || current?.id !== target?.id) {
            useEncounterUi.setState({ hover: target });
          }
        }
        if (event.type === 'down' && event.button === 2 && event.hit && CLICKABLE[event.hit.kind]) {
          rightHit.current = event.hit;
        }
        if (event.type === 'down' && event.button === 0 && event.altKey && event.point) {
          usePingStore.getState().add({ at: event.point, by: 'DM', from: null });
        } else if (!fogBrushPointer(event)) {
          handleEncounterPointer(event);
        }
      } catch (error) {
        reportError(error);
      }
    },
    [reportError],
  );

  // Capture phase runs before the canvas' own handler sets the token under the
  // pointer, so a right click on empty ground never reuses an older token.
  return (
    <div
      className={view ? 'play-viewport viewing-as' : 'play-viewport'}
      data-guide="map"
      style={{ cursor: targeting ? 'crosshair' : hover ? 'pointer' : undefined }}
      onPointerLeave={() => useEncounterUi.setState({ hover: null })}
      onPointerDownCapture={(e) => {
        if (e.button === 2) {
          rightDown.current = { x: e.clientX, y: e.clientY };
          rightHit.current = null;
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        const start = rightDown.current;
        const still = start !== null && Math.hypot(e.clientX - start.x, e.clientY - start.y) < CLICK_SLOP_PX;
        const hit = still ? rightHit.current : null;
        if (hit?.kind === 'token') openCombatantMenu(hit.id, e.clientX, e.clientY);
        if (hit?.kind === 'light') openLightMenu(hit.id, e.clientX, e.clientY);
        if (hit?.kind === 'opening') openOpeningMenu(hit.id, e.clientX, e.clientY);
      }}
    >
      <MapView
        map={shownMap}
        terrain={terrain}
        terrainVersion={0}
        mode={view ? 'player' : 'dm'}
        fogMode={view ? 'player' : showFog ? 'dm' : 'off'}
        camera={camera}
        ambient={shownMap.ambientLight}
        minute={minute}
        onCameraChange={useDmCameraStore.getState().setCamera}
        onPointer={onPointer}
      >
        {SCENE_LAYERS.map(({ id, Component }) => (
          <Component key={id} />
        ))}
        <EncounterOverlay />
      </MapView>
      <CanvasToolbar view={view} />
      {fogMenuOpen && !view && <FogPanel />}
      {view && <ViewAsBanner view={view} />}
      {inCombat && <UnplacedChip className="unplaced-chip" />}
      <ViewportHint />
    </div>
  );
}
