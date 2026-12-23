import { lightLevelSchema, type AreaEffect, type LightLevel } from '@/core/model';
import { CheckboxField, SelectField, TextField } from '../components/fields';
import { Term } from '../kit';
import { LIGHT_RULES } from './AreaBadges';

const NO_LIGHT = 'none';
type LightChoice = LightLevel | typeof NO_LIGHT;
const LIGHT_CHOICES: readonly LightChoice[] = [NO_LIGHT, ...lightLevelSchema.options];

export const NO_EFFECT: AreaEffect = { sight: 'clear', light: null, difficultTerrain: false, note: '' };

/** An effect that changes nothing and says nothing is no effect: the area is then only a shape. */
function meaningful(effect: AreaEffect): AreaEffect | undefined {
  const plain =
    effect.sight === 'clear' && effect.light === null && !effect.difficultTerrain && effect.note.trim() === '';
  return plain ? undefined : effect;
}

interface AreaEffectFieldsProps {
  effect: AreaEffect | undefined;
  onChange: (effect: AreaEffect | undefined) => void;
}

/**
 * What an area does to the creatures in and around it: sight, light, movement and a reminder for the DM.
 * Shared by the custom effect of Play, the placed areas of the Areas tab and the Compendium's templates.
 */
export function AreaEffectFields({ effect, onChange }: AreaEffectFieldsProps) {
  const value = effect ?? NO_EFFECT;
  const set = (patch: Partial<AreaEffect>) => onChange(meaningful({ ...value, ...patch }));
  return (
    <>
      <CheckboxField
        label="Fog or smoke"
        value={value.sight === 'obscured'}
        onChange={(on) => set({ sight: on ? 'obscured' : 'clear' })}
      />
      <SelectField
        label="Light inside"
        value={value.light ?? NO_LIGHT}
        options={LIGHT_CHOICES}
        format={(l) => (l === NO_LIGHT ? 'Unchanged' : LIGHT_RULES[l].text)}
        onChange={(l) => set({ light: l === NO_LIGHT ? null : l })}
      />
      <CheckboxField
        label="Difficult terrain"
        value={value.difficultTerrain}
        onChange={(difficultTerrain) => set({ difficultTerrain })}
      />
      <TextField
        label="Reminder"
        placeholder="e.g. 2d4 piercing per 5 ft moved"
        value={value.note}
        onChange={(note) => set({ note })}
      />
      <p className="muted small">
        Fog or smoke is <Term k="heavilyObscured">heavily obscured</Term>: nobody sees in, out or through.{' '}
        <Term k="magicalDarkness">Magical darkness</Term> beats darkvision and lights.{' '}
        <Term k="difficultTerrain">Difficult terrain</Term> costs double movement. Only you read the reminder.
      </p>
    </>
  );
}
