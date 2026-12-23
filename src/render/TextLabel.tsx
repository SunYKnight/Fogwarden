import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { CanvasTexture, PerspectiveCamera, SRGBColorSpace, Sprite, Vector3 } from 'three';
import { noRaycast } from './structures/hooks';

export interface LabelLine {
  text: string;
  color?: string;
  bold?: boolean;
  /** Pill behind this line's text, making it a badge. */
  background?: string;
}

interface TextLabelProps {
  position: [number, number, number];
  lines: LabelLine[];
  /** Health-style bar under the text: filled fraction 0..1 in `color`. */
  bar?: { fraction: number; color: string } | null;
  opacity?: number;
  /** Clicks on the label count as clicks on its parent (a token's name). */
  pickable?: boolean;
  /** Fill behind the text; dark by default. */
  background?: string;
  /** Longer lines are cut with an ellipsis. */
  maxTextPx?: number;
  /** World width the label shrinks to when zoomed out, so neighbours' labels do not overlap. */
  maxWidthFt?: number;
  /** Which edge sits at `position`: 0.5 the middle, 0 the bottom edge, 1 the top edge. */
  anchorY?: number;
}

const FONT_PX = 12;
const LINE_PX = 15;
const PAD_PX = 4;
const BAR_PX = 3;
const PILL_PAD_PX = 4;
// Below this share of its screen size text turns unreadable; overlapping a
// neighbour's label is the lesser evil.
const MIN_FIT = 0.85;
const LABEL_BACKGROUND = 'rgba(0, 0, 0, 0.65)';

interface LabelImage {
  texture: CanvasTexture;
  widthPx: number;
  heightPx: number;
}

/** `text` cut to `maxPx` with an ellipsis, measured in the context's current font. */
function fitText(ctx: CanvasRenderingContext2D, text: string, maxPx: number): string {
  let kept = text;
  const shown = () => (kept.length < text.length ? `${kept.trimEnd()}…` : kept);
  while (kept.length > 1 && ctx.measureText(shown()).width > maxPx) {
    kept = kept.slice(0, -1);
  }
  return shown();
}

function drawLabel(input: LabelLine[], bar: TextLabelProps['bar'], background: string, maxTextPx: number): LabelImage {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('2D canvas is unavailable');
  }
  const font = (bold: boolean) => `${bold ? 600 : 400} ${FONT_PX}px 'Segoe UI', system-ui, sans-serif`;
  const lines = input.map((l) => {
    ctx.font = font(l.bold ?? false);
    return { ...l, text: fitText(ctx, l.text, maxTextPx) };
  });
  const textWidth = Math.max(
    ...lines.map((l) => {
      ctx.font = font(l.bold ?? false);
      return ctx.measureText(l.text).width + (l.background ? PILL_PAD_PX * 2 : 0);
    }),
  );
  const widthPx = Math.ceil(textWidth) + PAD_PX * 2;
  const heightPx = lines.length * LINE_PX + PAD_PX * 2 + (bar ? BAR_PX + 2 : 0);
  // One texel per device pixel keeps the text sharp; mipmaps keep it clean
  // when the label shrinks.
  const supersample = Math.max(1, Math.ceil(window.devicePixelRatio));
  canvas.width = widthPx * supersample;
  canvas.height = heightPx * supersample;
  ctx.scale(supersample, supersample);
  ctx.fillStyle = background;
  ctx.beginPath();
  ctx.roundRect(0, 0, widthPx, heightPx, 3);
  ctx.fill();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  lines.forEach((line, i) => {
    const y = PAD_PX + LINE_PX * (i + 0.5);
    ctx.font = font(line.bold ?? false);
    if (line.background) {
      const pillWidth = ctx.measureText(line.text).width + PILL_PAD_PX * 2;
      ctx.fillStyle = line.background;
      ctx.beginPath();
      ctx.roundRect((widthPx - pillWidth) / 2, y - LINE_PX / 2 + 1, pillWidth, LINE_PX - 2, 3);
      ctx.fill();
    }
    ctx.fillStyle = line.color ?? '#ffffff';
    ctx.fillText(line.text, widthPx / 2, y);
  });
  if (bar) {
    const y = PAD_PX + lines.length * LINE_PX + 1;
    ctx.fillStyle = '#333333';
    ctx.fillRect(PAD_PX, y, widthPx - PAD_PX * 2, BAR_PX);
    ctx.fillStyle = bar.color;
    ctx.fillRect(PAD_PX, y, (widthPx - PAD_PX * 2) * Math.max(0, Math.min(1, bar.fraction)), BAR_PX);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return { texture, widthPx, heightPx };
}

const scratch = new Vector3();

/**
 * Screen-sized text drawn inside the scene; DOM overlays (drei Html) break when the canvas
 * unmounts under React 19, and in-scene labels also show up in the player view's rendering.
 */
export function TextLabel(props: TextLabelProps) {
  const { position, lines, bar = null, opacity = 1, pickable = false, background = LABEL_BACKGROUND } = props;
  const { maxTextPx = Infinity, maxWidthFt = Infinity, anchorY = 0.5 } = props;
  const sprite = useRef<Sprite>(null);
  // Parsing the key back keeps the memo honest without a lint suppression.
  const key = JSON.stringify([lines, bar, background, maxTextPx]);
  const image = useMemo(() => {
    const [l, b, fill, max] = JSON.parse(key) as [LabelLine[], TextLabelProps['bar'], string, number | null];
    // JSON turns Infinity into null.
    return drawLabel(l, b, fill, max ?? Infinity);
  }, [key]);
  useEffect(() => () => image.texture.dispose(), [image]);

  useFrame(({ camera, size }) => {
    const current = sprite.current;
    if (current) {
      const distance = camera.position.distanceTo(current.getWorldPosition(scratch));
      const perPixel =
        camera instanceof PerspectiveCamera
          ? (2 * distance * Math.tan((camera.fov * Math.PI) / 360)) / size.height
          : 1 / camera.zoom;
      const fit = Math.max(Math.min(perPixel, maxWidthFt / image.widthPx), perPixel * MIN_FIT);
      current.scale.set(image.widthPx * fit, image.heightPx * fit, 1);
    }
  });

  return (
    <sprite
      ref={sprite}
      position={position}
      center={[0.5, anchorY]}
      raycast={pickable ? Sprite.prototype.raycast : noRaycast}
      renderOrder={10}
    >
      <spriteMaterial map={image.texture} transparent opacity={opacity} depthTest={false} depthWrite={false} />
    </sprite>
  );
}
