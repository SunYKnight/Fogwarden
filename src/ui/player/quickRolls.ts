import { ABILITIES, SKILLS } from '@/core/model';
import { formatModifier } from '@/core/rules/abilities';
import type { RollMode } from '@/core/rules/dice';
import { PLAYER_DICE_PATTERN, type CharacterDetails, type PlayerAttack, type PlayerSheet } from '@/sync/protocol';
import { titleCase } from '../creature/StatBlock';

/** A roll behind one button: `text` on the button, `label` in the log, `dice` sent to the DM. */
export interface QuickRoll {
  text: string;
  label: string;
  dice: string;
  /** A d20 roll, so the roll mode (advantage, disadvantage) applies. */
  d20: boolean;
}

/** An attack's to-hit roll and, where its formula is one players may send, its damage roll. */
export interface AttackRolls {
  key: string;
  hit: QuickRoll;
  damage: QuickRoll | null;
  /** Damage types and reach or range, e.g. "slashing · 5 ft"; empty for spell attacks. */
  detail: string;
  bonusAction: boolean;
}

export interface QuickRolls {
  attacks: AttackRolls[];
  saves: QuickRoll[];
  skills: QuickRoll[];
}

function d20(text: string, label: string, bonus: number): QuickRoll {
  const modifier = formatModifier(bonus);
  return { text: `${text} ${modifier}`, label, dice: `1d20${modifier}`, d20: true };
}

function reachText({ reachFt, rangeFt }: PlayerAttack): string {
  const parts = [
    reachFt === null ? null : `${reachFt} ft`,
    rangeFt === null ? null : `${rangeFt.normal}/${rangeFt.long} ft`,
  ];
  return parts.filter((part) => part !== null).join(' or ');
}

function attackRolls(attack: PlayerAttack, index: number): AttackRolls {
  const formula = attack.damage.map((d) => d.formula.replace(/\s+/g, '')).join('+');
  const types = [...new Set(attack.damage.map((d) => d.type))].join(', ');
  return {
    key: `attack-${index}`,
    hit: d20(attack.name, `${attack.name} attack`, attack.toHit),
    damage:
      formula !== '' && PLAYER_DICE_PATTERN.test(formula)
        ? { text: formula, label: `${attack.name} damage`, dice: formula, d20: false }
        : null,
    detail: [types, reachText(attack)].filter((part) => part !== '').join(' · '),
    bonusAction: attack.bonusAction,
  };
}

/**
 * What the character can roll with one tap: its attacks (stat block, plus the spell attacks of a shared sheet),
 * saves and skills, from the shared sheet when the DM sends it, else from the stat block's bonuses.
 */
export function quickRolls(sheet: PlayerSheet, details: CharacterDetails | null): QuickRolls {
  const checks = sheet.checks;
  const spellAttacks = (details?.sheet.spellcasting ?? []).map((s, index) => ({
    key: `spell-${index}`,
    hit: d20('Spell attack', `Spell attack (${s.source})`, s.attackBonus),
    damage: null,
    detail: s.source,
    bonusAction: false,
  }));
  const full = details?.sheet;
  const known = full !== undefined || checks !== undefined;
  return {
    attacks: [...(sheet.attacks ?? []).map(attackRolls), ...spellAttacks],
    saves: known
      ? ABILITIES.map((a) => {
          const bonus = full?.savingThrows[a].bonus ?? checks?.saves[a] ?? 0;
          return d20(titleCase(a), `${titleCase(a)} save`, bonus);
        })
      : [],
    skills: known
      ? SKILLS.map((s) => d20(titleCase(s), titleCase(s), full?.skills[s].bonus ?? checks?.skills[s] ?? 0))
      : [],
  };
}

const MODE_WORDS: Record<string, RollMode> = {
  adv: 'advantage',
  advantage: 'advantage',
  dis: 'disadvantage',
  disadvantage: 'disadvantage',
};

/**
 * A typed roll: "1d20+5", optionally followed by "adv" or "dis" (or the full words), which then overrides the
 * chosen roll mode; null mode keeps it.
 */
export function typedRoll(text: string): { dice: string; mode: RollMode | null } {
  const match = /^(.*?)\s+([a-z]+)$/i.exec(text.trim());
  const mode = match ? (MODE_WORDS[match[2]!.toLowerCase()] ?? null) : null;
  return { dice: mode && match ? match[1]!.trim() : text.trim(), mode };
}
