import { SRD_ID_PREFIX } from '@/core/import/dnd5eApi';
import {
  ABILITIES,
  CHARACTER_SHEET_SCHEMA_VERSION,
  createCreature,
  SKILL_ABILITY,
  SKILLS,
  type Ability,
  type Alignment,
  type AttackKind,
  type CharacterFeature,
  type CharacterSheet,
  type Creature,
  type CreatureAction,
  type DamageType,
  type PartyMember,
  type Senses,
  type Skill,
  type SpellStatus,
  type Trait,
} from '@/core/model';
import { abilityModifier, formatModifier } from '@/core/rules/abilities';
import { proficiencyForLevel } from '@/core/rules/characterSheet';

/**
 * The sample campaign's three level 3 characters: stat blocks with their attacks and spell slots for Play, full
 * sheets for the players' links. Written into My content, so the DM may change or delete them like their own.
 */

export type SamplePc = 'thorin' | 'elara' | 'mirren';

export interface SampleCharacter {
  creature: Creature;
  sheet: CharacterSheet;
}

interface Attack {
  name: string;
  kind: AttackKind;
  toHit: number;
  reachFt: number | null;
  rangeFt: { normal: number; long: number } | null;
  formula: string;
  type: DamageType;
  /** Text after the hit, e.g. what a spell does besides damage. */
  note?: string;
}

interface SampleSpell {
  name: string;
  level: number;
  status: SpellStatus;
}

interface Casting {
  /** Class granting the spells, e.g. "Cleric". */
  source: string;
  ability: Ability;
  /** As builders write it, e.g. "Wisdom". */
  abilityName: string;
  /** Slots by spell level, 1st level first. */
  slots: number[];
  spells: SampleSpell[];
}

interface CharacterSpec {
  id: string;
  name: string;
  race: string;
  classes: string;
  background: string;
  alignment: Alignment;
  abilities: Record<Ability, number>;
  saves: Ability[];
  skills: Skill[];
  armorClass: number;
  armorNote: string;
  maxHp: number;
  walk: number;
  senses: Senses;
  resistances: string[];
  languages: string[];
  traits: Trait[];
  actions: CreatureAction[];
  bonusActions: CreatureAction[];
  reactions: Trait[];
  features: CharacterFeature[];
  casting: Casting | null;
  /** Name, quantity, equipped. */
  inventory: [string, number, boolean][];
  gold: number;
  personality: CharacterSheet['personality'];
  appearance: CharacterSheet['appearance'];
  backstory: string;
}

const LEVEL = 3;
const SOURCE = 'Fogwarden sample';
const LICENSE = 'SRD 5.1, CC-BY-4.0';
const ATTACK_TEXT: Record<AttackKind, string> = {
  'melee-weapon': 'Melee Weapon Attack',
  'ranged-weapon': 'Ranged Weapon Attack',
  'melee-spell': 'Melee Spell Attack',
  'ranged-spell': 'Ranged Spell Attack',
  'melee-or-ranged': 'Melee or Ranged Weapon Attack',
};
const SHORT_REST = '(Recharges after a Short or Long Rest)';

/** "1st", "2nd" … "9th", as stat blocks write slot levels. */
function ordinal(n: number): string {
  return `${n}${['th', 'st', 'nd', 'rd'][n] ?? 'th'}`;
}

function attack(a: Attack): CreatureAction {
  const reach = a.reachFt === null ? [] : [`reach ${a.reachFt} ft.`];
  const range = a.rangeFt === null ? [] : [`range ${a.rangeFt.normal}/${a.rangeFt.long} ft.`];
  const note = a.note ? ` ${a.note}` : '';
  return {
    name: a.name,
    description:
      `${ATTACK_TEXT[a.kind]}: ${formatModifier(a.toHit)} to hit, ${[...reach, ...range].join(' or ')}, one ` +
      `target. Hit: ${a.formula} ${a.type} damage.${note}`,
    attack: {
      kind: a.kind,
      toHit: a.toHit,
      reachFt: a.reachFt,
      rangeFt: a.rangeFt,
      targets: 'one target',
      damage: [{ formula: a.formula, type: a.type }],
    },
  };
}

/** An action without an attack roll, e.g. a spell with a saving throw. */
function feature(name: string, description: string): CreatureAction {
  return { name, description, attack: null };
}

/** Spellcasting as a stat block trait, worded so `creatureResources` reads the slots from it. */
function castingTrait(name: string, casting: Casting, dc: number, toHit: number): Trait {
  const names = (level: number) =>
    casting.spells
      .filter((s) => s.level === level)
      .map((s) => s.name.toLowerCase())
      .join(', ');
  const lines = [
    `${name} is a ${ordinal(LEVEL)}-level spellcaster. Its spellcasting ability is ` +
      `${casting.abilityName} (spell save DC ${dc}, ${formatModifier(toHit)} to hit with spell attacks).`,
    `Cantrips (at will): ${names(0)}`,
    ...casting.slots.map((count, i) => `${ordinal(i + 1)} level (${count} slots): ${names(i + 1)}`),
  ];
  return { name: `Spellcasting (${casting.source})`, description: lines.join('\n') };
}

/** Stat block and sheet of one character; bonuses follow from scores, proficiencies and the level. */
function character(spec: CharacterSpec): SampleCharacter {
  const proficiencyBonus = proficiencyForLevel(LEVEL);
  const mod = (a: Ability) => abilityModifier(spec.abilities[a]);
  const savingThrows = Object.fromEntries(
    ABILITIES.map((a) => {
      const proficient = spec.saves.includes(a);
      return [a, { proficient, bonus: mod(a) + (proficient ? proficiencyBonus : 0) }];
    }),
  ) as CharacterSheet['savingThrows'];
  const skills = Object.fromEntries(
    SKILLS.map((s) => {
      const proficient = spec.skills.includes(s);
      const bonus = mod(SKILL_ABILITY[s]) + (proficient ? proficiencyBonus : 0);
      return [s, { proficiency: proficient ? 'proficient' : 'none', bonus }];
    }),
  ) as CharacterSheet['skills'];
  const { casting } = spec;
  const dc = casting ? 8 + proficiencyBonus + mod(casting.ability) : 0;
  const spellAttack = casting ? proficiencyBonus + mod(casting.ability) : 0;
  const creature: Creature = {
    ...createCreature(spec.name),
    id: spec.id,
    kind: 'player',
    level: LEVEL,
    source: SOURCE,
    license: LICENSE,
    tags: [spec.classes.split(' ')[0]!.toLowerCase()],
    subtype: spec.race.toLowerCase(),
    alignmentText: spec.alignment.replace(/-/g, ' '),
    alignmentWeights: { [spec.alignment]: 1 },
    armorClass: spec.armorClass,
    armorNote: spec.armorNote,
    hitPoints: { average: spec.maxHp, formula: '' },
    speeds: { walk: spec.walk },
    abilities: { ...spec.abilities },
    savingThrows: Object.fromEntries(spec.saves.map((a) => [a, savingThrows[a].bonus])),
    skills: Object.fromEntries(spec.skills.map((s) => [s, skills[s].bonus])),
    damageResistances: spec.resistances,
    senses: spec.senses,
    passivePerception: 10 + skills.perception.bonus,
    languages: spec.languages,
    traits: [...(casting ? [castingTrait(spec.name, casting, dc, spellAttack)] : []), ...spec.traits],
    actions: spec.actions,
    bonusActions: spec.bonusActions,
    reactions: spec.reactions,
    notes: `Level ${LEVEL} ${spec.race} ${spec.classes}. Background: ${spec.background}.`,
  };
  const sheet: CharacterSheet = {
    schema: 'character-sheet',
    version: CHARACTER_SHEET_SCHEMA_VERSION,
    race: spec.race,
    classes: spec.classes,
    background: spec.background,
    proficiencyBonus,
    abilities: { ...spec.abilities },
    savingThrows,
    skills,
    features: spec.features,
    spellcasting: casting
      ? [{ source: casting.source, ability: casting.abilityName, saveDc: dc, attackBonus: spellAttack }]
      : [],
    // SRD import ids: the sheet shows spell texts once they are downloaded.
    spells: (casting?.spells ?? []).map((s) => ({
      ...s,
      source: casting!.source,
      spell: `${SRD_ID_PREFIX}${s.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    })),
    inventory: spec.inventory.map(([name, quantity, equipped]) => ({
      name,
      item: null,
      quantity,
      equipped,
      attuned: false,
    })),
    currency: { cp: 0, sp: 0, ep: 0, gp: spec.gold, pp: 0 },
    personality: spec.personality,
    appearance: spec.appearance,
    backstory: spec.backstory,
  };
  return { creature, sheet };
}

const THORIN = character({
  id: 'sample-thorin',
  name: 'Thorin',
  race: 'Hill dwarf',
  classes: 'Fighter (Champion)',
  background: 'Soldier',
  alignment: 'lawful-good',
  abilities: { str: 16, dex: 12, con: 16, int: 10, wis: 13, cha: 8 },
  saves: ['str', 'con'],
  skills: ['athletics', 'intimidation', 'perception', 'survival'],
  armorClass: 18,
  armorNote: 'chain mail, shield',
  maxHp: 34,
  walk: 25,
  senses: { darkvision: 60 },
  resistances: ['poison'],
  languages: ['Common', 'Dwarvish'],
  traits: [
    { name: 'Dwarven Resilience', description: 'Advantage on saving throws against poison; resistance to poison.' },
    { name: 'Improved Critical', description: 'Weapon attacks score a critical hit on a roll of 19 or 20.' },
    {
      name: `Action Surge ${SHORT_REST}`,
      description: 'On his turn, Thorin takes one additional action.',
    },
  ],
  actions: [
    attack({
      name: 'Battleaxe',
      kind: 'melee-weapon',
      toHit: 5,
      reachFt: 5,
      rangeFt: null,
      formula: '1d8+5',
      type: 'slashing',
    }),
    attack({
      name: 'Handaxe',
      kind: 'melee-or-ranged',
      toHit: 5,
      reachFt: 5,
      rangeFt: { normal: 20, long: 60 },
      formula: '1d6+3',
      type: 'slashing',
    }),
  ],
  bonusActions: [feature(`Second Wind ${SHORT_REST}`, 'Thorin regains 1d10 + 3 hit points.')],
  reactions: [],
  features: [
    { name: 'Darkvision', source: 'Hill dwarf', text: 'Sees 60 ft. in dim light as if bright, in darkness as dim.' },
    { name: 'Dwarven Resilience', source: 'Hill dwarf', text: 'Advantage on saves against poison; resistant.' },
    { name: 'Dwarven Toughness', source: 'Hill dwarf', text: 'Hit point maximum +1 per level.' },
    { name: 'Stonecunning', source: 'Hill dwarf', text: 'Double proficiency on History checks about stonework.' },
    { name: 'Fighting Style: Dueling', source: 'Fighter', text: '+2 damage with a one-handed melee weapon.' },
    { name: 'Second Wind', source: 'Fighter', text: 'Bonus action: regain 1d10 + level hit points; once per rest.' },
    { name: 'Action Surge', source: 'Fighter', text: 'One additional action on your turn; once per rest.' },
    { name: 'Improved Critical', source: 'Champion', text: 'Weapon attacks crit on 19 or 20.' },
    { name: 'Military Rank', source: 'Soldier', text: 'Soldiers loyal to your old company still salute you.' },
  ],
  casting: null,
  inventory: [
    ['Chain mail', 1, true],
    ['Shield', 1, true],
    ['Battleaxe', 1, true],
    ['Handaxe', 2, false],
    ["Explorer's pack", 1, false],
    ['Insignia of rank', 1, false],
  ],
  gold: 12,
  personality: {
    traits: 'Says little, polishes his shield when nervous.',
    ideals: 'Responsibility: a promise to a village is a promise.',
    bonds: 'His shield carries the crest of his fallen company.',
    flaws: 'Never backs down from a goblin.',
  },
  appearance: { age: '87', height: '4\'5"', weight: '170 lb.', eyes: 'Grey', skin: 'Ruddy', hair: 'Copper, braided' },
  backstory: 'Veteran of the border wars, now guarding the roads around Oakhollow for coin and honour.',
});

const ELARA = character({
  id: 'sample-elara',
  name: 'Elara',
  race: 'Human',
  classes: 'Cleric (Life Domain)',
  background: 'Acolyte',
  alignment: 'neutral-good',
  abilities: { str: 14, dex: 11, con: 15, int: 9, wis: 16, cha: 13 },
  saves: ['wis', 'cha'],
  skills: ['insight', 'religion', 'medicine', 'persuasion'],
  armorClass: 16,
  armorNote: 'scale mail, shield',
  maxHp: 24,
  walk: 30,
  senses: {},
  resistances: [],
  languages: ['Common', 'Celestial', 'Dwarvish'],
  traits: [
    {
      name: 'Disciple of Life',
      description: 'Healing spells of 1st level or higher restore an additional 2 + the spell level hit points.',
    },
    {
      name: `Channel Divinity ${SHORT_REST}`,
      description:
        'Turn Undead: undead within 30 ft. that fail a DC 13 Wisdom save are turned for 1 minute. Preserve ' +
        'Life: restores 15 hit points, split among creatures within 30 ft.',
    },
  ],
  actions: [
    attack({
      name: 'Mace',
      kind: 'melee-weapon',
      toHit: 4,
      reachFt: 5,
      rangeFt: null,
      formula: '1d6+2',
      type: 'bludgeoning',
    }),
    attack({
      name: 'Guiding Bolt (1st-level spell)',
      kind: 'ranged-spell',
      toHit: 5,
      reachFt: null,
      rangeFt: { normal: 120, long: 120 },
      formula: '4d6',
      type: 'radiant',
      note: 'The next attack against the target before the end of her next turn has advantage.',
    }),
    feature('Sacred Flame (cantrip)', 'One creature within 60 ft. makes a DC 13 Dexterity save or takes 1d8 radiant.'),
  ],
  bonusActions: [
    attack({
      name: 'Spiritual Weapon (2nd-level spell)',
      kind: 'melee-spell',
      toHit: 5,
      reachFt: 5,
      rangeFt: null,
      formula: '1d8+3',
      type: 'force',
      note: 'The weapon lasts 1 minute and moves 20 ft. each turn.',
    }),
    feature('Healing Word (1st-level spell)', 'A creature within 60 ft. regains 1d4 + 3 hit points (+3 Disciple).'),
  ],
  reactions: [],
  features: [
    { name: 'Spellcasting', source: 'Cleric', text: 'Wisdom; prepares spells after a long rest.' },
    { name: 'Disciple of Life', source: 'Life Domain', text: 'Healing spells restore 2 + spell level extra.' },
    {
      name: 'Channel Divinity',
      source: 'Cleric',
      text: 'Once per rest: **Turn Undead** or **Preserve Life** (15 hit points among creatures within 30 ft.).',
    },
    { name: 'Shelter of the Faithful', source: 'Acolyte', text: 'Temples of her faith give free healing and care.' },
  ],
  casting: {
    source: 'Cleric',
    ability: 'wis',
    abilityName: 'Wisdom',
    slots: [4, 2],
    spells: [
      { name: 'Guidance', level: 0, status: 'known' },
      { name: 'Sacred Flame', level: 0, status: 'known' },
      { name: 'Spare the Dying', level: 0, status: 'known' },
      { name: 'Bless', level: 1, status: 'always-prepared' },
      { name: 'Cure Wounds', level: 1, status: 'always-prepared' },
      { name: 'Guiding Bolt', level: 1, status: 'prepared' },
      { name: 'Healing Word', level: 1, status: 'prepared' },
      { name: 'Sanctuary', level: 1, status: 'prepared' },
      { name: 'Shield of Faith', level: 1, status: 'prepared' },
      { name: 'Lesser Restoration', level: 2, status: 'always-prepared' },
      { name: 'Spiritual Weapon', level: 2, status: 'always-prepared' },
      { name: 'Aid', level: 2, status: 'prepared' },
      { name: 'Hold Person', level: 2, status: 'prepared' },
    ],
  },
  inventory: [
    ['Scale mail', 1, true],
    ['Shield', 1, true],
    ['Mace', 1, true],
    ['Holy symbol (amulet)', 1, true],
    ["Priest's pack", 1, false],
    ['Prayer book', 1, false],
    ['Potion of healing', 2, false],
  ],
  gold: 15,
  personality: {
    traits: 'Quotes scripture at the worst moments.',
    ideals: 'Charity: the weak deserve protection.',
    bonds: 'Owes her life to Sister Wren.',
    flaws: 'Trusts anyone in priestly robes.',
  },
  appearance: { age: '24', height: '5\'6"', weight: '130 lb.', eyes: 'Brown', skin: 'Olive', hair: 'Black, short' },
  backstory: 'Raised at the shrine in Oakhollow, Elara left to find the pilgrims who never came back.',
});

const MIRREN = character({
  id: 'sample-mirren',
  name: 'Mirren',
  race: 'Half-elf',
  classes: 'Druid (Circle of the Land)',
  background: 'Hermit',
  alignment: 'neutral',
  abilities: { str: 10, dex: 14, con: 14, int: 12, wis: 16, cha: 10 },
  saves: ['int', 'wis'],
  skills: ['perception', 'stealth', 'nature', 'survival', 'medicine', 'religion'],
  armorClass: 14,
  armorNote: 'hide armor',
  maxHp: 24,
  walk: 30,
  senses: { darkvision: 60 },
  resistances: [],
  languages: ['Common', 'Elvish', 'Druidic', 'Sylvan'],
  traits: [
    { name: 'Fey Ancestry', description: "Advantage on saves against being charmed; magic can't put Mirren to sleep." },
    {
      name: `Wild Shape ${SHORT_REST}`,
      description: 'Mirren turns into a beast of challenge rating 1/4 or lower without a flying speed, for 1 hour.',
    },
  ],
  actions: [
    attack({
      name: 'Quarterstaff',
      kind: 'melee-weapon',
      toHit: 2,
      reachFt: 5,
      rangeFt: null,
      formula: '1d6',
      type: 'bludgeoning',
      note: 'With Shillelagh: +5 to hit, 1d8+3.',
    }),
    attack({
      name: 'Produce Flame (cantrip)',
      kind: 'ranged-spell',
      toHit: 5,
      reachFt: null,
      rangeFt: { normal: 30, long: 30 },
      formula: '1d8',
      type: 'fire',
    }),
    feature(
      'Moonbeam (2nd-level spell)',
      'A 5-ft.-radius beam within 120 ft.; a creature entering it or starting its turn there makes a DC 13 ' +
        'Constitution save, taking 2d10 radiant on a failure or half on a success. Concentration, 1 minute.',
    ),
  ],
  bonusActions: [feature('Shillelagh (cantrip)', 'Her quarterstaff uses Wisdom for attack and damage for 1 minute.')],
  reactions: [],
  features: [
    { name: 'Darkvision', source: 'Half-elf', text: 'Sees 60 ft. in dim light as if bright, in darkness as dim.' },
    { name: 'Fey Ancestry', source: 'Half-elf', text: "Advantage against being charmed; magic can't cause sleep." },
    { name: 'Druidic', source: 'Druid', text: 'Knows the secret language of druids.' },
    { name: 'Wild Shape', source: 'Druid', text: 'Twice per short rest: a beast of CR 1/4 without flying speed.' },
    { name: 'Natural Recovery', source: 'Circle of the Land', text: 'Once a day: regain slots of total level 2.' },
    { name: 'Discovery', source: 'Hermit', text: 'Knows a secret about the chapel from years of solitude.' },
  ],
  casting: {
    source: 'Druid',
    ability: 'wis',
    abilityName: 'Wisdom',
    slots: [4, 2],
    spells: [
      { name: 'Druidcraft', level: 0, status: 'known' },
      { name: 'Produce Flame', level: 0, status: 'known' },
      { name: 'Shillelagh', level: 0, status: 'known' },
      { name: 'Entangle', level: 1, status: 'prepared' },
      { name: 'Faerie Fire', level: 1, status: 'prepared' },
      { name: 'Healing Word', level: 1, status: 'prepared' },
      { name: 'Thunderwave', level: 1, status: 'prepared' },
      { name: 'Barkskin', level: 2, status: 'always-prepared' },
      { name: 'Spider Climb', level: 2, status: 'always-prepared' },
      { name: 'Flaming Sphere', level: 2, status: 'prepared' },
      { name: 'Moonbeam', level: 2, status: 'prepared' },
    ],
  },
  inventory: [
    ['Hide armor', 1, true],
    ['Quarterstaff', 1, true],
    ['Druidic focus (yew wand)', 1, true],
    ['Herbalism kit', 1, false],
    ["Explorer's pack", 1, false],
    ['Scroll case of notes', 1, false],
  ],
  gold: 5,
  personality: {
    traits: 'Talks to trees more than to people.',
    ideals: 'Balance: the dead belong in the ground.',
    bonds: 'The woods around the chapel are her home.',
    flaws: 'Distrusts anyone from a city.',
  },
  appearance: { age: '41', height: '5\'7"', weight: '125 lb.', eyes: 'Green', skin: 'Pale', hair: 'Ash blond' },
  backstory: 'A hermit of the Oakhollow woods, Mirren felt the dead stir under the chapel and came to stop it.',
});

export const SAMPLE_CHARACTERS: Record<SamplePc, SampleCharacter> = {
  thorin: THORIN,
  elara: ELARA,
  mirren: MIRREN,
};

/** The sample campaign's party; stable ids keep each player's link the same in every sample encounter. */
export const SAMPLE_PARTY: Record<SamplePc, PartyMember> = {
  thorin: { id: 'sample-member-thorin', creature: { area: 'content', id: THORIN.creature.id }, player: '' },
  elara: { id: 'sample-member-elara', creature: { area: 'content', id: ELARA.creature.id }, player: '' },
  mirren: { id: 'sample-member-mirren', creature: { area: 'content', id: MIRREN.creature.id }, player: '' },
};
