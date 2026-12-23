import type { Condition } from '../model';

/**
 * Short plain-language explanations of rules terms for tooltips, so a new DM or player can read what a word means
 * where it appears. Condition texts summarise the SRD 5.1 conditions (CC-BY-4.0).
 */

export const CONDITION_RULES: Record<Condition, string> = {
  blinded: "Can't see: fails checks that need sight. Attacks against it have advantage, its attacks disadvantage.",
  charmed: "Can't attack the charmer or target it with harmful effects; the charmer has advantage on social checks.",
  deafened: "Can't hear: fails any check that needs hearing.",
  exhaustion:
    'Six levels: 1 disadvantage on checks, 2 speed halved, 3 disadvantage on attacks and saves, 4 HP maximum ' +
    'halved, 5 speed 0, 6 death. A long rest removes one level.',
  frightened:
    "Disadvantage on checks and attacks while it can see the source of its fear; can't willingly move closer.",
  grappled: 'Speed 0. Ends when the grappler is incapacitated or the creature is moved out of reach.',
  incapacitated: "Can't take actions or reactions.",
  invisible: "Can't be seen without magic. Attacks against it have disadvantage, its attacks advantage.",
  paralyzed:
    "Incapacitated, can't move or speak; fails Str and Dex saves. Attacks have advantage; hits from within 5 ft " +
    'are critical.',
  petrified:
    'Turned to stone: incapacitated, unaware, resists all damage; fails Str and Dex saves; attacks against it ' +
    'have advantage.',
  poisoned: 'Disadvantage on attack rolls and ability checks.',
  prone:
    'Can only crawl (standing up costs half its speed); its attacks have disadvantage. Attacks within 5 ft have ' +
    'advantage, ranged attacks disadvantage.',
  restrained: 'Speed 0; its attacks and Dex saves have disadvantage; attacks against it have advantage.',
  stunned: "Incapacitated, can't move, speaks falteringly; fails Str and Dex saves; attacks against it have advantage.",
  unconscious:
    'Incapacitated, drops what it holds and falls prone; fails Str and Dex saves. Attacks have advantage; hits ' +
    'from within 5 ft are critical.',
};

/** Rules words outside the conditions, by key. */
export const GLOSSARY = {
  ac: 'Armor Class: an attack hits when its roll (d20 + bonus) is at least this number.',
  hp: 'Hit points: damage lowers them; at 0 a monster dies and a character falls unconscious.',
  tempHp: 'Temporary hit points: a buffer lost before real hit points; they do not stack and vanish after a rest.',
  concentration:
    'Some spells last only while the caster concentrates. Taking damage asks for a Constitution save ' +
    '(DC 10 or half the damage, whichever is higher); failing ends the spell. Only one at a time.',
  initiative: 'Turn order: everyone rolls d20 + Dexterity modifier at the start of combat; highest goes first.',
  advantage: 'Roll two d20 and keep the higher (disadvantage: the lower). Both at once cancel out.',
  cr: 'Challenge rating: how dangerous a monster is; a party of four of that level should beat it.',
  adjustedXp:
    "Monster XP multiplied for their number (more monsters are harder than their XP alone): it decides the fight's " +
    'difficulty against the thresholds of the party.',
  hitDice: 'Dice a character spends during a short rest to regain hit points (roll + Constitution modifier).',
  deathSaves:
    'At 0 HP a character rolls a d20 each turn: 10 or more is a success. Three successes stabilise, three failures kill.',
  reach: 'How far a melee attack goes, usually 5 ft.',
  turn:
    'On your turn: move up to your speed, take one action (attack, cast a spell, dash, dodge, help, hide …), ' +
    'maybe one bonus action; one reaction per round, also on other turns.',
  action:
    'The main thing you do on your turn: attack, cast a spell, Dash, Disengage, Dodge, Help, Hide, Ready or use an object.',
  bonusAction: 'A quick extra action that only some features and spells give you; at most one per turn.',
  reaction: 'An instant response, e.g. an opportunity attack when an enemy leaves your reach; one per round.',
  movement:
    'Move up to your speed each turn, before and after your action as you like; difficult terrain costs double.',
  srd: 'System Reference Document: the part of the 5e rules (monsters, spells, items) free to use under CC-BY-4.0.',
  heavilyObscured:
    'Heavily obscured (thick fog, smoke, darkness): nobody sees into, out of or through it. Attacks against a ' +
    'creature you cannot see have disadvantage, attacks by one you cannot see advantage; both at once cancel out.',
  magicalDarkness:
    'Magical darkness: darkvision and ordinary lights do not get through it, only truesight sees inside. ' +
    'Creatures in it count as heavily obscured.',
  darkness: 'Darkness: heavily obscured for everyone without darkvision or a light; darkvision sees it as dim light.',
  dimLight: 'Dim light (lightly obscured): disadvantage on Wisdom (Perception) checks that rely on sight.',
  difficultTerrain:
    'Difficult terrain (rubble, webs, undergrowth): every foot moved in it costs one extra foot, so each square ' +
    'counts double.',
  areaDuration:
    'A round is one turn of everyone in the fight, about 6 seconds: 1 minute is 10 rounds. An area with rounds ' +
    'left ends by itself; one held by concentration ends when its caster stops concentrating.',
} as const;

export type GlossaryKey = keyof typeof GLOSSARY;
