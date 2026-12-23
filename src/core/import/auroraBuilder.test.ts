import { describe, expect, it } from 'vitest';
import { parseXml } from '../xml';
import { indexAuroraElements, type AuroraIndex } from './aurora';
import {
  auroraBuildFromCharacter,
  auroraHitPointLevels,
  expandAuroraBuild,
  newAuroraBuild,
  openAuroraChoices,
  withAuroraHitPointRoll,
  type AuroraBuildInput,
} from './auroraBuilder';
import { addAuroraBuiltins } from './auroraBuiltins';
import { auroraCharacter } from './auroraCharacter';
import { writeAuroraCharacter } from './auroraWriter';

const ELEMENTS = `<elements>
  <element name="Elf" type="Race" source="Test" id="ID_T_RACE_ELF">
    <rules>
      <grant type="Size" id="ID_SIZE_MEDIUM" />
      <stat name="dexterity" value="2" />
      <stat name="innate speed" value="30" bonus="base" />
      <select type="Sub Race" name="Subrace" supports="Elf Subrace" />
    </rules>
  </element>
  <element name="Wood Elf" type="Sub Race" source="Test" id="ID_T_SUB_WOOD">
    <supports>Elf Subrace</supports>
    <rules><stat name="wisdom" value="1" /><stat name="innate speed" value="35" bonus="base" /></rules>
  </element>
  <element name="Stealth" type="Proficiency" source="Test" id="ID_PROFICIENCY_SKILL_STEALTH"><supports>Skill, Ranger</supports></element>
  <element name="Nature" type="Proficiency" source="Test" id="ID_PROFICIENCY_SKILL_NATURE"><supports>Skill, Ranger</supports></element>
  <element name="Arcana" type="Proficiency" source="Test" id="ID_PROFICIENCY_SKILL_ARCANA"><supports>Skill, Wizard</supports></element>
  <element name="Ranger" type="Class" source="Test" id="ID_T_CLASS_RANGER">
    <setters><set name="hd">d10</set></setters>
    <rules>
      <grant type="Proficiency" id="ID_PROFICIENCY_SAVINGTHROW_DEXTERITY" />
      <select type="Proficiency" name="Skill Proficiency (Ranger)" supports="Skill,Ranger" />
      <grant type="Class Feature" id="ID_T_FIGHTING_STYLE" level="2" />
      <grant type="Class Feature" id="ID_T_SPELLCASTING" level="2" />
      <grant type="Class Feature" id="ID_T_ARCHETYPE" level="3" />
      <grant type="Class Feature" id="ID_T_ASI" level="4" />
    </rules>
    <multiclass id="ID_T_MULTICLASS_RANGER"><requirements>[dex:13]</requirements></multiclass>
  </element>
  <element name="Fighting Style" type="Class Feature" source="Test" id="ID_T_FIGHTING_STYLE">
    <rules><select type="Class Feature" name="Fighting Style" supports="Fighting Style, Ranger" level="2" /></rules>
  </element>
  <element name="Archery" type="Class Feature" source="Test" id="ID_T_ARCHERY">
    <supports>Fighting Style, Ranger</supports>
    <rules><stat name="ranged:attack" value="2" /></rules>
  </element>
  <element name="Spellcasting" type="Class Feature" source="Test" id="ID_T_SPELLCASTING">
    <spellcasting name="Ranger" ability="Wisdom"><list>Ranger</list></spellcasting>
    <rules>
      <stat name="ranger:spellcasting:slots:1" value="2" level="2" />
      <stat name="ranger:spellcasting:slots:1" value="1" level="3" />
      <select type="Spell" name="Spellcasting (Ranger)" supports="$(spellcasting:list),$(spellcasting:slots)" level="2" number="2" spellcasting="Ranger" />
    </rules>
  </element>
  <element name="Ranger Archetype" type="Class Feature" source="Test" id="ID_T_ARCHETYPE">
    <rules><select type="Archetype" name="Ranger Archetype" supports="Ranger Archetype" /></rules>
  </element>
  <element name="Swarmkeeper" type="Archetype" source="Test" id="ID_T_SWARMKEEPER">
    <supports>Ranger Archetype</supports>
    <rules>
      <grant type="Archetype Feature" id="ID_T_SWARM_MAGIC" level="3" />
    </rules>
  </element>
  <element name="Swarmkeeper Magic" type="Archetype Feature" source="Test" id="ID_T_SWARM_MAGIC">
    <rules>
      <grant type="Spell" id="ID_T_SPELL_MAGE_HAND" spellcasting="Ranger" />
      <grant type="Spell" id="ID_T_SPELL_FAERIE_FIRE" level="3" spellcasting="Ranger" />
    </rules>
  </element>
  <element name="Ability Score Improvement" type="Class Feature" source="Test" id="ID_T_ASI">
    <rules><select type="Class Feature" name="Improvement Option (Ranger 4)" supports="Improvement Option,Ranger,4" level="4" /></rules>
  </element>
  <element name="Sharpshooter" type="Feat" source="Test" id="ID_T_FEAT_SHARP"><requirements>[dex:18]</requirements></element>
  <element name="Tough" type="Feat" source="Test" id="ID_T_FEAT_TOUGH"><rules><stat name="hp" value="level:2" /></rules></element>
  <element name="Mage Hand" type="Spell" source="Test" id="ID_T_SPELL_MAGE_HAND">
    <supports>Wizard</supports><setters><set name="level">0</set></setters>
  </element>
  <element name="Faerie Fire" type="Spell" source="Test" id="ID_T_SPELL_FAERIE_FIRE">
    <supports>Druid</supports><setters><set name="level">1</set></setters>
  </element>
  <element name="Hunter's Mark" type="Spell" source="Test" id="ID_T_SPELL_HUNTERS_MARK">
    <supports>Ranger</supports><setters><set name="level">1</set></setters>
  </element>
  <element name="Hunter's Mark" type="Spell" source="Test 2024" id="ID_T24_SPELL_HUNTERS_MARK">
    <supports>Ranger</supports><setters><set name="level">1</set></setters>
  </element>
  <element name="Cure Wounds" type="Spell" source="Test" id="ID_T_SPELL_CURE_WOUNDS">
    <supports>Ranger, Druid</supports><setters><set name="level">1</set></setters>
  </element>
  <element name="Pass without Trace" type="Spell" source="Test" id="ID_T_SPELL_PASS">
    <supports>Ranger</supports><setters><set name="level">2</set></setters>
  </element>
  <element name="Outlander" type="Background" source="Test" id="ID_T_BACKGROUND_OUTLANDER">
    <rules><grant type="Proficiency" id="ID_PROFICIENCY_SKILL_NATURE" /></rules>
  </element>
  <element name="Longbow" type="Weapon" source="Test" id="ID_T_LONGBOW">
    <supports>ID_INTERNAL_WEAPON_CATEGORY_MARTIAL_RANGED, ID_INTERNAL_WEAPON_PROPERTY_AMMUNITION</supports>
    <setters>
      <set name="slot">twohand</set><set name="range">150/600</set>
      <set name="damage" type="piercing">1d8</set><set name="proficiency">ID_T_PROF_LONGBOW</set>
    </setters>
  </element>
  <element name="Leather" type="Armor" source="Test" id="ID_T_LEATHER">
    <supports>ID_INTERNAL_ARMOR_GROUP_LIGHT</supports>
    <setters><set name="slot">body</set></setters>
    <rules><stat name="ac:armored:armor" value="11" /></rules>
  </element>
</elements>`;

function elements(): AuroraIndex {
  const index: AuroraIndex = new Map();
  indexAuroraElements(index, ELEMENTS);
  addAuroraBuiltins(index);
  return index;
}

const SKILL = 'L1/Class@1#1/Skill Proficiency (Ranger)@1';
const STYLE = 'L1/Class@1#1/ID_T_FIGHTING_STYLE/Fighting Style@2';
const SPELLS = 'L1/Class@1#1/ID_T_SPELLCASTING/Spellcasting (Ranger)@2';
const ARCHETYPE = 'L1/Class@1#1/ID_T_ARCHETYPE/Ranger Archetype@1';
const IMPROVEMENT = 'L1/Class@1#1/ID_T_ASI/Improvement Option (Ranger 4)@4';

/** A level 3 wood elf ranger with every choice made. */
function swarmkeeper(): AuroraBuildInput {
  const input = newAuroraBuild('Thorn');
  input.scores = { strength: 12, dexterity: 15, constitution: 14, intelligence: 10, wisdom: 14, charisma: 8 };
  input.classes = Array<string>(3).fill('ID_T_CLASS_RANGER');
  input.choices = {
    'L1/Race@1': ['ID_T_RACE_ELF'],
    'L1/Race@1#1/Subrace@1': ['ID_T_SUB_WOOD'],
    'L1/Background@1': ['ID_T_BACKGROUND_OUTLANDER'],
    [SKILL]: ['ID_PROFICIENCY_SKILL_STEALTH'],
    [STYLE]: ['ID_T_ARCHERY'],
    [SPELLS]: ['ID_T_SPELL_HUNTERS_MARK', 'ID_T_SPELL_CURE_WOUNDS'],
    [ARCHETYPE]: ['ID_T_SWARMKEEPER'],
  };
  input.equipment = [
    { id: 'ID_T_LEATHER', name: 'Leather', quantity: 1, equipped: true, source: null },
    { id: 'ID_T_LONGBOW', name: 'Longbow', quantity: 1, equipped: true, source: null },
  ];
  return input;
}

function build(index: AuroraIndex, input: AuroraBuildInput, previous: string | null = null) {
  const expansion = expandAuroraBuild(index, input);
  const text = writeAuroraCharacter(index, input, expansion, previous === null ? null : parseXml(previous));
  return { expansion, text, ...auroraCharacter(text, 'thorn.dnd5e', index) };
}

describe('Aurora character builder', () => {
  it('offers what the rules allow: supports, level, nothing taken twice, one of same-named spells', () => {
    const index = elements();
    const { expansion } = build(index, swarmkeeper());
    const options = (key: string) => expansion.choices.find((c) => c.key === key)?.options.map((o) => o.id);
    // Nature comes with the background; Arcana is no ranger skill.
    expect(options(SKILL)).toEqual(['ID_PROFICIENCY_SKILL_STEALTH']);
    // Only 1st-level ranger spells while the slots go to 1st; the 2024 Hunter's Mark is the same spell.
    expect(options(SPELLS)).toEqual(['ID_T_SPELL_CURE_WOUNDS', 'ID_T_SPELL_HUNTERS_MARK']);
    expect(openAuroraChoices(expansion)).toEqual([]);
  });

  it('writes a character file whose sheet has the build: scores, speed, AC, attacks, spells and slots', () => {
    const { creature, sheet } = build(elements(), swarmkeeper());
    expect(creature).toMatchObject({
      level: 3,
      subtype: 'wood elf',
      abilities: { dex: 17, wis: 15 },
      speeds: { walk: 35 },
      // Leather 11 + Dex 3
      armorClass: 14,
      // d10: 10 + 6 + 6, Con +2 per level
      hitPoints: { average: 28 },
      skills: { stealth: 5, nature: 2 },
    });
    expect(creature.notes).toContain('Level 3 Wood Elf Ranger (Swarmkeeper)');
    // Dex 3 + proficiency 2 + Archery 2; the bow's own proficiency is missing, the build has none.
    expect(creature.actions[0]!.description).toContain('+5 to hit, range 150/600 ft.');
    expect(creature.actions[0]!.description).toContain('1d8+3 piercing');
    expect(creature.traits[0]!.description).toContain('spell save DC 12, +4 to hit');
    expect(creature.traits[0]!.description).toContain('Cantrips (at will): mage hand');
    expect(creature.traits[0]!.description).toContain("1st level (3 slots): hunter's mark, cure wounds, faerie fire");
    expect(sheet.spells.find((s) => s.name === 'Faerie Fire')?.status).toBe('always-prepared');
  });

  it('reads a written file back to the same build and levels it up with the new choices', () => {
    const index = elements();
    const input = swarmkeeper();
    const first = build(index, input);
    const back = auroraBuildFromCharacter(parseXml(first.text), index);
    expect(back.choices).toEqual({ ...input.choices, 'L1/Class@1': ['ID_T_CLASS_RANGER'] });
    expect(back.classes).toEqual(input.classes);

    back.classes.push('ID_T_CLASS_RANGER');
    const open = openAuroraChoices(expandAuroraBuild(index, back));
    expect(open.map((c) => [c.key, c.characterLevel, c.options.map((o) => o.name)])).toEqual([
      [IMPROVEMENT, 4, ['Ability Score Improvement', 'Feat']],
    ]);
    back.choices[IMPROVEMENT] = ['ID_INTERNAL_CLASS_FEATURE_ASI_4_RANGER'];
    const scores = `${IMPROVEMENT}#1/Ability Score Increase (RANGER 4)@4`;
    back.choices[scores] = ['ID_INTERNAL_ASI_DEXTERITY', 'ID_INTERNAL_ASI_DEXTERITY'];
    const levelFour = build(index, back, first.text);
    expect(levelFour.creature).toMatchObject({ level: 4, abilities: { dex: 19 }, hitPoints: { average: 36 } });
    // A feat with a Dexterity 18 prerequisite opens once the improvement is taken.
    back.choices[IMPROVEMENT] = ['ID_INTERNAL_CLASS_FEATURE_FEAT_4_RANGER'];
    const feats = expandAuroraBuild(index, back).choices.find((c) => c.name === 'Feat (RANGER 4)');
    expect(feats?.options.map((o) => o.name)).toEqual(['Tough']);
  });

  it('keeps rolled hit points per class level without the average option', () => {
    const index = elements();
    const input = swarmkeeper();
    input.choices = { 'L1/Race@1': ['ID_T_RACE_ELF'] };
    input.classes = ['ID_T_CLASS_RANGER', 'ID_T_CLASS_RANGER'];
    input.options = {};
    input.hpRolls = { ID_T_CLASS_RANGER: [10, 4] };
    const { text, creature } = build(index, input);
    expect(creature.hitPoints.average).toBe(10 + 4 + 2 * 2);
    expect(text).toContain('rndhp="10,4"');
  });

  it('names what the build rules out and the class a choice belongs to', () => {
    const index = elements();
    const input = swarmkeeper();
    input.classes.push('ID_T_CLASS_RANGER');
    input.choices[IMPROVEMENT] = ['ID_INTERNAL_CLASS_FEATURE_FEAT_4_RANGER'];
    const { choices } = expandAuroraBuild(index, input);
    const blocked = (name: string) => choices.find((c) => c.name === name)?.unavailable.map((o) => [o.name, o.reason]);
    // Dexterity is 15 + 2; Nature comes with the background.
    expect(blocked('Feat (RANGER 4)')).toEqual([['Sharpshooter', 'Requires Dexterity 18']]);
    expect(blocked('Skill Proficiency (Ranger)')).toEqual([['Nature', 'Already in the build']]);
    expect(choices.find((c) => c.key === STYLE)?.classId).toBe('ID_T_CLASS_RANGER');
    expect(choices.find((c) => c.key === 'L1/Background@1')?.classId).toBeNull();
    // Without the feats option the improvement offers no feat and says which option is missing.
    delete input.options.ID_INTERNAL_OPTION_ALLOW_FEATS;
    const improvement = expandAuroraBuild(index, input).choices.find((c) => c.key === IMPROVEMENT);
    expect(improvement?.unavailable.map((o) => [o.name, o.reason])).toEqual([['Feat', 'Requires the Feats option']]);
  });

  it('lists the hit points per level and stores single rolls', () => {
    const index = elements();
    const input = swarmkeeper();
    const gains = (build: AuroraBuildInput) => auroraHitPointLevels(index, build).map((l) => l.gain);
    expect(gains(input)).toEqual([10, 6, 6]);
    expect(auroraHitPointLevels(index, input)[2]).toMatchObject({ level: 3, classLevel: 3, die: 10, roll: null });
    input.options = {};
    // The third level's roll leaves the unrolled second at its average; rolls stay within the die.
    const rolled = withAuroraHitPointRoll(index, input, 3, 12);
    expect(rolled.hpRolls).toEqual({ ID_T_CLASS_RANGER: [6, 6, 10] });
    expect(gains(withAuroraHitPointRoll(index, rolled, 2, 3))).toEqual([10, 3, 10]);
    expect(build(index, withAuroraHitPointRoll(index, rolled, 2, 3)).creature.hitPoints.average).toBe(23 + 3 * 2);
  });
});
