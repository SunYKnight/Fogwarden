import type { AreaEffect, LightLevel } from '@/core/model';
import type { StandingKind } from '@/core/rules/areaEffects';
import { GLOSSARY, type GlossaryKey } from '@/core/rules/glossary';
import { Icon, type IconName } from '../kit';

/** One rule an area carries, as the DM reads it: a name, its icon and the glossary text behind it. */
export interface AreaRule {
  text: string;
  icon: IconName;
  /** Null for rules that need no explanation. */
  term: GlossaryKey | null;
}

const OBSCURED: AreaRule = { text: 'Heavily obscured', icon: 'fog', term: 'heavilyObscured' };
const DIFFICULT: AreaRule = { text: 'Difficult terrain', icon: 'noise', term: 'difficultTerrain' };

export const LIGHT_RULES: Record<LightLevel, AreaRule> = {
  'magical-darkness': { text: 'Magical darkness', icon: 'eyeOff', term: 'magicalDarkness' },
  darkness: { text: 'Darkness', icon: 'eyeOff', term: 'darkness' },
  dim: { text: 'Dim light', icon: 'sun', term: 'dimLight' },
  bright: { text: 'Bright light', icon: 'sun', term: null },
};

/** The rules of an effect in the order the DM meets them: sight, light, movement. */
export function effectRules(effect: AreaEffect | null | undefined): AreaRule[] {
  return effect
    ? [
        ...(effect.sight === 'obscured' ? [OBSCURED] : []),
        ...(effect.light === null ? [] : [LIGHT_RULES[effect.light]]),
        ...(effect.difficultTerrain ? [DIFFICULT] : []),
      ]
    : [];
}

/** `heavily obscured, difficult terrain` for tooltips and list rows; empty without rules. */
export function effectSummary(effect: AreaEffect | null | undefined): string {
  return effectRules(effect)
    .map((r) => r.text.toLowerCase())
    .join(', ');
}

/** The rules of an effect as small icons, each explained on hover; the DM's reminder follows as an info icon. */
export function EffectBadges({ effect }: { effect: AreaEffect | null | undefined }) {
  const rules = effectRules(effect);
  const note = effect?.note.trim() ?? '';
  return rules.length > 0 || note !== '' ? (
    <span className="effect-badges">
      {rules.map((rule) => (
        <span key={rule.text} title={rule.term ? `${rule.text}. ${GLOSSARY[rule.term]}` : rule.text}>
          <Icon name={rule.icon} size={14} title={rule.text} />
        </span>
      ))}
      {note !== '' && (
        <span title={note}>
          <Icon name="info" size={14} title="Reminder" />
        </span>
      )}
    </span>
  ) : null;
}

/** What the dock says about the ground a creature stands on, by the kind `standingIn` reports. */
export const STANDING_RULES: Record<StandingKind, AreaRule> = {
  obscured: { ...OBSCURED, text: 'Heavily obscured' },
  'magical-darkness': { ...LIGHT_RULES['magical-darkness'], text: 'In magical darkness' },
  darkness: { ...LIGHT_RULES.darkness, text: 'In a dark area' },
  dim: { ...LIGHT_RULES.dim, text: 'In dim light' },
  difficult: { ...DIFFICULT, text: 'In difficult terrain' },
  hazard: { text: 'In a hazard', icon: 'alert', term: null },
};
