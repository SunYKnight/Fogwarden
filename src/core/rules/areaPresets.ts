import { MARKER_SCHEMA_VERSION, type AreaEffect, type MarkerTemplate } from '../model/marker';

/**
 * Ready-made effects of the Area picker: the fog, darkness and difficult-terrain areas a table needs most,
 * with the rules of the SRD 5.1 spells they stand for (CC-BY-4.0). They are built in, so a new library has
 * them too; DMs make their own as area templates in the Compendium.
 */

// Durations in rounds: 1 minute is 10 rounds.
const MINUTE = 10;
const HOUR = 600;
// A typical caster's spell save DC (8 + proficiency 2 + ability 3); the DM
// sets the real one with the targets.
const SAVE_DC = 13;
const RELEASED = '2023-01-27T00:00:00.000Z';

const CLEAR: AreaEffect = { sight: 'clear', light: null, difficultTerrain: false, note: '' };

type Preset = Pick<MarkerTemplate, 'name' | 'shape' | 'sizeFt' | 'color' | 'effect'> &
  Partial<Pick<MarkerTemplate, 'save' | 'durationRounds' | 'concentration' | 'opacity'>>;

const PRESETS: Preset[] = [
  {
    name: 'Smoke',
    shape: 'sphere',
    sizeFt: 10,
    color: '#b9bec6',
    effect: { ...CLEAR, sight: 'obscured', note: 'A strong wind disperses it.' },
    durationRounds: MINUTE,
  },
  {
    name: 'Fog Cloud',
    shape: 'sphere',
    sizeFt: 20,
    color: '#dfe6ee',
    effect: { ...CLEAR, sight: 'obscured', note: 'Spreads around corners. A wind of 10 mph or more disperses it.' },
    durationRounds: HOUR,
    concentration: true,
  },
  {
    name: 'Darkness',
    shape: 'sphere',
    sizeFt: 15,
    color: '#101014',
    effect: {
      ...CLEAR,
      light: 'magical-darkness',
      note: 'Spreads around corners. Dispels light of spells of 2nd level or lower it overlaps.',
    },
    durationRounds: 10 * MINUTE,
    concentration: true,
  },
  {
    name: 'Web',
    shape: 'cube',
    sizeFt: 20,
    color: '#e8e8e0',
    effect: {
      ...CLEAR,
      difficultTerrain: true,
      note: 'Lightly obscured. DEX save on entering or starting a turn inside, or restrained; STR check to break free.',
    },
    save: { ability: 'dex', dc: SAVE_DC, damage: '', damageType: 'bludgeoning', halfOnSuccess: false },
    durationRounds: HOUR,
    concentration: true,
  },
  {
    name: 'Spike Growth',
    shape: 'sphere',
    sizeFt: 20,
    color: '#6b8f3a',
    effect: {
      ...CLEAR,
      difficultTerrain: true,
      note: '2d4 piercing for every 5 ft moved inside. Camouflaged until noticed (Perception against the save DC).',
    },
    durationRounds: 10 * MINUTE,
    concentration: true,
  },
  {
    name: 'Grease',
    shape: 'cube',
    sizeFt: 10,
    color: '#c9b458',
    effect: {
      ...CLEAR,
      difficultTerrain: true,
      note: 'DEX save when it appears, on entering or ending a turn inside, or fall prone.',
    },
    save: { ability: 'dex', dc: SAVE_DC, damage: '', damageType: 'bludgeoning', halfOnSuccess: false },
    durationRounds: MINUTE,
  },
  {
    name: 'Difficult terrain',
    shape: 'cube',
    sizeFt: 10,
    color: '#8b6b3d',
    effect: { ...CLEAR, difficultTerrain: true },
  },
  {
    name: 'Dim light',
    shape: 'sphere',
    sizeFt: 20,
    color: '#3a3f55',
    effect: { ...CLEAR, light: 'dim' },
  },
];

export const AREA_PRESETS: readonly MarkerTemplate[] = PRESETS.map((preset): MarkerTemplate => ({
  schema: 'marker',
  version: MARKER_SCHEMA_VERSION,
  id: `preset-${preset.name.toLowerCase().replaceAll(' ', '-')}`,
  createdAt: RELEASED,
  updatedAt: RELEASED,
  widthFt: 5,
  // Spheres are domes over the ground, cubes as high as wide.
  heightFt: preset.sizeFt,
  opacity: 0.4,
  notes: '',
  ...preset,
}));
