import { z } from 'zod';
import { colorSchema, docHeader, idSchema, lightLevelSchema, mapPointSchema } from './common';
import { abilitySchema, damageTypeSchema } from './creature';

export const MARKER_SCHEMA_VERSION = 1;

export const AREA_SHAPES = ['cone', 'cube', 'cylinder', 'line', 'sphere'] as const;
export const areaShapeSchema = z.enum(AREA_SHAPES);
export type AreaShape = z.infer<typeof areaShapeSchema>;

/**
 * 5e area of effect dimensions.
 * `sizeFt`: cone length, cube side, cylinder/sphere radius, line length.
 * `widthFt`: line width. `heightFt`: cylinder height.
 */
export const areaDimensionsSchema = z.object({
  shape: areaShapeSchema,
  sizeFt: z.number().positive(),
  widthFt: z.number().positive(),
  heightFt: z.number().positive(),
});
export type AreaDimensions = z.infer<typeof areaDimensionsSchema>;

/** Saving throw creatures in the area make, e.g. Fireball: DEX 15, 8d6 fire, half on success. */
export const areaSaveSchema = z.object({
  ability: abilitySchema,
  dc: z.number().int().min(1),
  /** Dice rolled once for all targets; empty for saves without damage. */
  damage: z.string(),
  damageType: damageTypeSchema,
  halfOnSuccess: z.boolean(),
});
export type AreaSave = z.infer<typeof areaSaveSchema>;

export const AREA_SIGHTS = ['clear', 'obscured'] as const;

/**
 * What an area changes for the creatures on the map while it lies there. Map regions carry the same rules for
 * effects that are part of the place (`regionSchema` kinds `obscured`, `light`, `difficult`).
 */
export const areaEffectSchema = z.object({
  /** `obscured`: fog or smoke, nobody sees into, out of or through it (heavily obscured). */
  sight: z.enum(AREA_SIGHTS),
  /** Light level inside, as a light region sets it; null leaves the light alone. */
  light: lightLevelSchema.nullable(),
  /** Every square entered costs double movement. */
  difficultTerrain: z.boolean(),
  /** Rules reminder for the DM, e.g. "2d4 piercing per 5 ft moved"; players never get it. */
  note: z.string(),
});
export type AreaEffect = z.infer<typeof areaEffectSchema>;

/**
 * Turn boundary at which a placed area ends: start or end of `turnOf`'s turn in `round`. The shape of an
 * effect's expiry (`effectExpirySchema`), so the turn upkeep ends both the same way.
 */
export const areaExpirySchema = z.object({
  round: z.number().int().positive(),
  turnOf: idSchema,
  at: z.enum(['start', 'end']),
});
export type AreaExpiry = z.infer<typeof areaExpirySchema>;

export const markerTemplateSchema = z.object({
  ...docHeader('marker'),
  ...areaDimensionsSchema.shape,
  color: colorSchema,
  opacity: z.number().min(0).max(1),
  notes: z.string(),
  /** Absent for areas without a saving throw. */
  save: areaSaveSchema.optional(),
  /** Absent for areas that only mark a shape. */
  effect: areaEffectSchema.optional(),
  /** Rounds the area lasts once placed; absent lasts until removed. */
  durationRounds: z.number().int().positive().optional(),
  /** The area ends when its caster stops concentrating. */
  concentration: z.boolean().optional(),
});
export type MarkerTemplate = z.infer<typeof markerTemplateSchema>;

/**
 * Area cast or thrown during play; it belongs to the encounter. Effects that are part of the place live in the
 * map as regions instead.
 */
export const areaMarkerSchema = z.object({
  id: idSchema,
  templateId: idSchema.nullable(),
  label: z.string(),
  ...areaDimensionsSchema.shape,
  origin: mapPointSchema,
  directionDeg: z.number(),
  color: colorSchema,
  opacity: z.number().min(0).max(1),
  visibleToPlayers: z.boolean(),
  /** Copied from the template; absent for areas without a saving throw. */
  save: areaSaveSchema.optional(),
  /** Copied from the template; absent for areas that only mark a shape. */
  effect: areaEffectSchema.optional(),
  /** Combatant that cast or threw it; absent when nobody in the encounter did. */
  sourceCombatantId: idSchema.optional(),
  /** Source that is no combatant, e.g. "Smoke bomb (item)". */
  sourceText: z.string().optional(),
  /** Absent lasts until removed. */
  expires: areaExpirySchema.optional(),
  /** Ends when `sourceCombatantId` stops concentrating or leaves the encounter. */
  concentration: z.boolean().optional(),
});
export type AreaMarker = z.infer<typeof areaMarkerSchema>;
