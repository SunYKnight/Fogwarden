import type { PlayerFeatures, SheetEditMode } from '@/core/model';

type KeysOf<T> = { [K in keyof PlayerFeatures]: PlayerFeatures[K] extends T ? K : never }[keyof PlayerFeatures];

/** A campaign switch: on/off, or a mode deciding whether the DM accepts each change first. */
export type FeatureLine =
  | { kind: 'toggle'; key: KeysOf<boolean>; label: string; hint: string }
  | { kind: 'mode'; key: KeysOf<SheetEditMode>; label: string; hint: string };

/**
 * The campaign's player switches in the order shown, each with a line saying what players get; a new switch
 * adds its line here, and the Party tab and every summary show it.
 */
export const PLAYER_FEATURES: FeatureLine[] = [
  {
    kind: 'toggle',
    key: 'sheets',
    label: 'Full character sheet',
    hint: 'They see their skills, spells, inventory and features.',
  },
  {
    kind: 'mode',
    key: 'sheetEdits',
    label: 'Change HP, slots and items',
    hint: 'They change HP, temporary HP, slots, death saves and hit dice; with full sheets also items and coins.',
  },
  {
    kind: 'mode',
    key: 'selfEffects',
    label: 'Set own conditions',
    hint: 'They mark their own conditions and concentration.',
  },
  {
    kind: 'toggle',
    key: 'ownInitiative',
    label: 'Roll own initiative',
    hint: 'Connected players get a Roll button when combat starts; you roll for the rest.',
  },
  {
    kind: 'toggle',
    key: 'chat',
    label: 'Chat',
    hint: 'They write to everyone or whisper to you; you read every line in the Chat tab.',
  },
  {
    kind: 'toggle',
    key: 'sharedRolls',
    label: 'Share rolls',
    hint: 'They show a roll to the whole party; other rolls stay between you and them.',
  },
  {
    kind: 'toggle',
    key: 'playerNotes',
    label: 'Private notes',
    hint: 'They keep notes you can read on this tab; other players never see them.',
  },
  {
    kind: 'toggle',
    key: 'uploads',
    label: 'Send pictures',
    hint: 'They send a portrait or token picture; you accept it under Requests on the Play page.',
  },
];

export const MODE_LABELS: Record<SheetEditMode, string> = {
  off: 'Never',
  auto: 'At once',
  approve: 'After you accept',
};

/** What players may do besides map, rolls and pings, one short entry per switch that is on. */
export function featureSummary(features: PlayerFeatures): string[] {
  return PLAYER_FEATURES.flatMap((line) => {
    const mode = line.kind === 'mode' ? features[line.key] : null;
    const on = line.kind === 'toggle' ? features[line.key] : mode !== 'off';
    const text = mode === 'approve' ? `${line.label} (you accept)` : line.label;
    return on ? [text] : [];
  });
}
