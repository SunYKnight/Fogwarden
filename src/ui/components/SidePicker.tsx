import { useRef, useState } from 'react';
import type { MapTexture } from '@/core/model';
import {
  BUILTIN_SIDE_ORDER,
  BUILTIN_SIDES,
  IMPORTED_WALL_MATERIAL,
  PROJECTED_NAME,
  sideLook,
  sideLookName,
  type SideChoice,
  type SideLook,
} from '@/core/sideLooks';
import { SIDE_TEXTURE_URLS } from '@/render/materials/textures';
import { useAppStore } from '@/state/appStore';
import { Button, Icon, Popover } from '../kit';
import { AssetImage } from './AssetImage';
import { ColorField, Field, NumberField, TextField } from './fields';

const PICTURE_ACCEPT = 'image/png,image/jpeg,image/webp';

/** The open map's own textures and what the picker may do with them. */
export interface OwnTextures {
  textures: MapTexture[];
  /** Copies the picture into the map and adds it to the map's textures. */
  importImage(file: File): Promise<MapTexture>;
  update(id: string, patch: Partial<Pick<MapTexture, 'name' | 'sizeFt' | 'tint'>>): void;
  /** Removes the texture; whatever wore it shows its built-in material again. */
  remove(id: string): void;
}

/** Small picture of a look; null stands for several looks at once. */
export function SideSwatch({ look }: { look: SideLook | null }) {
  let swatch = <span className="side-swatch mixed" />;
  if (look?.texture) {
    swatch = (
      <span className="side-swatch" style={{ backgroundColor: look.texture.tint }}>
        <AssetImage asset={look.texture.asset} alt="" />
      </span>
    );
  } else if (look && look.material !== 'projected') {
    swatch = (
      <span className="side-swatch" style={{ backgroundImage: `url("${SIDE_TEXTURE_URLS[look.material].color}")` }} />
    );
  } else if (look) {
    swatch = <span className="side-swatch projected" />;
  }
  return swatch;
}

// The 72 px high preview strip stands for a 10 ft wall.
const PREVIEW_PX_PER_FT = 7.2;

/** A stretch of wall wearing a built-in material, in proportion; streaks for the projected battlemap. */
export function WallPreview({ material }: { material: SideChoice['material'] }) {
  const name = material === 'projected' ? PROJECTED_NAME : BUILTIN_SIDES[material].name;
  const style =
    material === 'projected'
      ? undefined
      : {
          backgroundImage: `url("${SIDE_TEXTURE_URLS[material].color}")`,
          backgroundSize: `${BUILTIN_SIDES[material].sizeFt * PREVIEW_PX_PER_FT}px`,
        };
  return (
    <div
      className={material === 'projected' ? 'wall-preview projected' : 'wall-preview'}
      style={style}
      role="img"
      aria-label={`Wall preview: ${name}`}
    />
  );
}

interface OptionProps {
  look: SideLook;
  name: string;
  active: boolean;
  onPick: () => void;
}

function Option({ look, name, active, onPick }: OptionProps) {
  return (
    <button
      type="button"
      className={active ? 'side-option active' : 'side-option'}
      aria-pressed={active}
      title={name}
      onClick={onPick}
    >
      <SideSwatch look={look} />
      <span>{name}</span>
    </button>
  );
}

/** Scale, tint and name of the chosen own texture; they apply wherever the map uses it. */
function OwnTextureFields({ texture, own }: { texture: MapTexture; own: OwnTextures }) {
  return (
    <div className="side-own">
      <TextField label="Name" value={texture.name} onChange={(name) => own.update(texture.id, { name })} />
      <NumberField
        label="Scale"
        value={texture.sizeFt}
        min={0.5}
        max={100}
        step={0.5}
        suffix="ft"
        title="Feet one repeat of the picture covers"
        onChange={(sizeFt) => own.update(texture.id, { sizeFt })}
      />
      <ColorField label="Tint" value={texture.tint} onChange={(tint) => own.update(texture.id, { tint })} />
      <div className="row">
        <span className="muted small">Changes apply wherever this map uses the texture.</span>
        <div className="spacer" />
        <Button icon="trash" label="Remove" variant="danger" onClick={() => own.remove(texture.id)} />
      </div>
    </div>
  );
}

interface SidePickerProps {
  label: string;
  /** Null: the objects edited together wear different looks. */
  value: SideChoice | null;
  onChange: (choice: SideChoice) => void;
  /** Without it only the built-in materials are offered (no map to keep a picture in). */
  own?: OwnTextures;
  title?: string;
}

/**
 * Swatch grid for what wall sides, roofs and cliffs show: the projected battlemap first, the built-in
 * materials, the map's own textures and "Import image…" last.
 */
export function SidePicker({ label, value, onChange, own, title }: SidePickerProps) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const textures = own?.textures ?? [];
  const look = value && sideLook(textures, value);
  const chosenOwn = look?.texture ?? null;
  // An own texture keeps the built-in material as its fallback.
  const fallback = value?.material ?? IMPORTED_WALL_MATERIAL;

  const importFile = (file: File) => {
    if (own) {
      setBusy(true);
      own
        .importImage(file)
        .then((texture) => onChange({ material: fallback, texture: texture.id }))
        .catch(useAppStore.getState().reportError)
        .finally(() => setBusy(false));
    }
  };

  return (
    <Field label={label} title={title}>
      <Popover
        label={label}
        trigger={(open, toggle) => (
          <button type="button" className="side-picker-trigger" aria-expanded={open} onClick={toggle}>
            <SideSwatch look={look} />
            <span className="side-name">{look ? sideLookName(look) : 'Mixed'}</span>
            <Icon name="chevronDown" size={14} />
          </button>
        )}
      >
        {(close) => (
          <div className="side-popover">
            <div className="side-grid">
              <Option
                look={{ material: 'projected', texture: null }}
                name={PROJECTED_NAME}
                active={look !== null && !chosenOwn && look.material === 'projected'}
                onPick={() => {
                  onChange({ material: 'projected', texture: null });
                  close();
                }}
              />
              {BUILTIN_SIDE_ORDER.map((material) => (
                <Option
                  key={material}
                  look={{ material, texture: null }}
                  name={BUILTIN_SIDES[material].name}
                  active={look !== null && !chosenOwn && look.material === material}
                  onPick={() => {
                    onChange({ material, texture: null });
                    close();
                  }}
                />
              ))}
              {textures.map((texture) => (
                <Option
                  key={texture.id}
                  look={{ material: fallback, texture }}
                  name={texture.name}
                  active={chosenOwn?.id === texture.id}
                  onPick={() => onChange({ material: fallback, texture: texture.id })}
                />
              ))}
              {own && (
                <button
                  type="button"
                  className="side-option import"
                  disabled={busy}
                  title="Your own tiling picture (PNG, JPEG, WebP); it is copied into the map"
                  onClick={() => input.current?.click()}
                >
                  <span className="side-swatch">
                    <Icon name="upload" size={20} />
                  </span>
                  <span>{busy ? 'Copying…' : 'Import image…'}</span>
                </button>
              )}
            </div>
            {own && chosenOwn && <OwnTextureFields texture={chosenOwn} own={own} />}
            <input
              ref={input}
              type="file"
              accept={PICTURE_ACCEPT}
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) importFile(file);
              }}
            />
          </div>
        )}
      </Popover>
    </Field>
  );
}
