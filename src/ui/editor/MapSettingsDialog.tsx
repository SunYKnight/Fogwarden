import { useRef, useState, type ComponentType } from 'react';
import { isVideoFile, mediaTitle, VIDEO_ACCEPT } from '@/core/atmosphere/media';
import { imageSize } from '@/core/imageSize';
import { lightLevelSchema } from '@/core/model';
import { countOf } from '@/core/plural';
import { cliffChoice, IMPORTED_WALL_MATERIAL, wallChoice } from '@/core/sideLooks';
import { useOwnTextures } from '@/editor/tools/structure/ownTextures';
import { WALL_TOP_LABEL, WALL_TOPS } from '@/editor/tools/structure/propertyFields';
import { GridFields } from '@/editor/tools/terrain/calibrate';
import { useAppStore } from '@/state/appStore';
import { useEditorStore, type MapSettingsTab } from '@/state/editorStore';
import { ColorField, NumberField, SelectField, TextField } from '../components/fields';
import { SidePicker, WallPreview } from '../components/SidePicker';
import { ListField } from '../creature/creatureFields';
import { Button, Dialog, Section, Tabs, type TabSpec } from '../kit';

const SETTINGS_TABS: TabSpec<MapSettingsTab>[] = [
  { id: 'map', label: 'Map', icon: 'map' },
  { id: 'grid', label: 'Grid', icon: 'grid' },
  { id: 'walls', label: 'Wall look', icon: 'wall' },
  { id: 'lighting', label: 'Lighting & ground', icon: 'sun' },
];

const MIXED = 'mixed' as const;
const ALL_TOPS_LABEL = { ...WALL_TOP_LABEL, [MIXED]: 'Mixed' };

const PICTURE_ACCEPT = 'image/png,image/jpeg,image/webp';

function videoSize(file: File): Promise<{ widthPx: number; heightPx: number }> {
  const video = document.createElement('video');
  const url = URL.createObjectURL(file);
  const { promise, resolve, reject } = Promise.withResolvers<{ widthPx: number; heightPx: number }>();
  video.preload = 'metadata';
  video.onloadedmetadata = () => resolve({ widthPx: video.videoWidth, heightPx: video.videoHeight });
  video.onerror = () => reject(new Error(`${file.name} is not a video this app can play`));
  video.src = url;
  return promise.finally(() => URL.revokeObjectURL(url));
}

/**
 * Swaps the battlemap for another picture or a looping video (MP4/WebM). The grid scales with the pixel
 * size, so the same map in another resolution, e.g. its animated version, stays calibrated.
 */
function BattlemapFields() {
  const map = useEditorStore((s) => s.map);
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const replace = async (file: File) => {
    const { repository, notify } = useAppStore.getState();
    const { map: current, edit } = useEditorStore.getState();
    if (!current) {
      throw new Error('No map is open');
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const size = isVideoFile(file.name) ? await videoSize(file) : imageSize(bytes);
    const asset = await repository.importMapAsset(current.id, file.name, bytes);
    if (useEditorStore.getState().map?.id !== current.id) {
      throw new Error('Another map was opened while the battlemap was copied; replace it again');
    }
    edit('Replace battlemap', (d) => {
      const scale = d.image ? size.widthPx / d.image.widthPx : 1;
      d.grid.pxPerSquare *= scale;
      d.grid.offsetPx = { x: d.grid.offsetPx.x * scale, y: d.grid.offsetPx.y * scale };
      d.image = { asset, ...size };
    });
    notify(isVideoFile(file.name) ? 'Battlemap is now a video' : 'Battlemap replaced');
  };
  return (
    <div className="row">
      <span className="muted">{map?.image ? mediaTitle(map.image.asset.path) : 'No battlemap'}</span>
      <div className="spacer" />
      <Button
        icon="upload"
        label={busy ? 'Copying…' : 'Replace with picture or video…'}
        disabled={busy}
        onClick={() => input.current?.click()}
      />
      <input
        ref={input}
        type="file"
        accept={`${PICTURE_ACCEPT},${VIDEO_ACCEPT}`}
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) {
            setBusy(true);
            replace(file)
              .catch(useAppStore.getState().reportError)
              .finally(() => setBusy(false));
          }
        }}
      />
    </div>
  );
}

function MapFields() {
  const map = useEditorStore((s) => s.map);
  const edit = useEditorStore((s) => s.edit);
  if (!map) {
    throw new Error('MapFields needs an open map');
  }
  return (
    <>
      <TextField label="Name" value={map.name} onChange={(v) => edit('Rename map', (d) => void (d.name = v))} />
      <ListField label="Tags" value={map.tags} onChange={(v) => edit('Edit tags', (d) => void (d.tags = v))} />
      <TextField
        label="Notes"
        multiline
        value={map.notes}
        onChange={(v) => edit('Map notes', (d) => void (d.notes = v))}
      />
      <Section title="Battlemap">
        <BattlemapFields />
      </Section>
    </>
  );
}

/** One look for every wall of this map, and the material the walls of future imports wear. */
function WallLookFields() {
  const map = useEditorStore((s) => s.map);
  const edit = useEditorStore((s) => s.edit);
  const settings = useAppStore((s) => s.settings);
  const own = useOwnTextures();
  if (!map) {
    throw new Error('WallLookFields needs an open map');
  }
  const first = map.walls[0];
  const choice = first ? wallChoice(first) : null;
  const sameLook = map.walls.every((w) => w.material === choice?.material && (w.texture ?? null) === choice?.texture);
  const top = first?.top ?? 'projected';
  const tops = map.walls.every((w) => (w.top ?? 'projected') === top) ? top : MIXED;
  const imported = settings?.importedWalls ?? IMPORTED_WALL_MATERIAL;
  return (
    <>
      <Section title="This map">
        {first ? (
          <>
            <SidePicker
              label="Set all walls to"
              value={sameLook ? choice : null}
              own={own}
              onChange={({ material, texture }) =>
                edit('Set all walls', (d) => {
                  for (const wall of d.walls) {
                    Object.assign(wall, { material, texture });
                  }
                })
              }
            />
            <SelectField
              label="Wall tops"
              value={tops}
              options={tops === MIXED ? [MIXED, ...WALL_TOPS] : WALL_TOPS}
              format={(v) => ALL_TOPS_LABEL[v]}
              onChange={(v) =>
                edit('Set all wall tops', (d) => {
                  for (const wall of d.walls) {
                    wall.top = v === MIXED ? wall.top : v;
                  }
                })
              }
            />
            <p className="muted small">
              Changes {countOf(map.walls.length, 'wall')}; undo brings the former looks back. For some walls only,
              select one and Shift+click the others.
            </p>
          </>
        ) : (
          <p className="muted">This map has no walls yet.</p>
        )}
      </Section>
      <Section title="Imported maps">
        <SidePicker
          label="Imported walls use"
          value={{ material: imported, texture: null }}
          onChange={({ material }) => {
            const { setSettings, reportError } = useAppStore.getState();
            if (settings) setSettings({ ...settings, importedWalls: material }).catch(reportError);
          }}
        />
        <WallPreview material={imported} />
        <p className="muted small">
          For the maps you import from now on (Universal VTT, Dungeon Alchemist); the new map wizard offers it as its
          choice. Wall tops keep the battlemap.
        </p>
      </Section>
    </>
  );
}

function LightingFields() {
  const map = useEditorStore((s) => s.map);
  const edit = useEditorStore((s) => s.edit);
  const own = useOwnTextures();
  if (!map) {
    throw new Error('LightingFields needs an open map');
  }
  return (
    <>
      <SelectField
        label="Ambient light"
        value={map.ambientLight}
        options={lightLevelSchema.options}
        onChange={(v) => edit('Ambient light', (d) => void (d.ambientLight = v))}
      />
      <ColorField
        label="Ground color"
        value={map.terrain.baseColor}
        onChange={(v) => edit('Ground color', (d) => void (d.terrain.baseColor = v))}
      />
      <SidePicker
        label="Cliff material"
        value={cliffChoice(map)}
        own={own}
        onChange={({ material, texture }) =>
          edit('Cliff material', (d) => {
            Object.assign(d.terrain, { cliffMaterial: material, cliffTexture: texture });
          })
        }
      />
      <NumberField
        label="Cliff from"
        value={map.terrain.cliffSlopeDeg}
        min={10}
        max={89}
        suffix="°"
        title="Slopes steeper than this show the cliff material instead of the battlemap"
        onChange={(v) => edit('Cliff slope', (d) => void (d.terrain.cliffSlopeDeg = v))}
      />
    </>
  );
}

const TAB_BODIES: Record<MapSettingsTab, ComponentType> = {
  map: MapFields,
  grid: GridFields,
  walls: WallLookFields,
  lighting: LightingFields,
};

/** Everything about the map as a whole: name, battlemap, grid calibration, lighting and ground. */
export function MapSettingsDialog() {
  const tab = useEditorStore((s) => s.settingsTab);
  const setTab = useEditorStore((s) => s.setSettingsTab);
  const Body = TAB_BODIES[tab];
  const close = () => useEditorStore.getState().setSettingsOpen(false);
  return (
    <Dialog
      title="Map settings"
      onClose={close}
      width={560}
      footer={<Button label="Done" variant="primary" onClick={close} />}
    >
      <Tabs tabs={SETTINGS_TABS} value={tab} onChange={setTab} label="Map settings" />
      <div className="map-settings-body">
        <Body />
      </div>
    </Dialog>
  );
}
