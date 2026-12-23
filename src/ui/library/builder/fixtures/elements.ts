import { indexAuroraElements, type AuroraIndex } from '@/core/import/aurora';
import { auroraElementsByType } from '@/core/import/auroraBuilder';
import { addAuroraBuiltins } from '@/core/import/auroraBuiltins';
import type { XmlElement } from '@/core/xml';

/** A small set of Aurora elements for the builder's tests: a ranger and a fighter, an elf, a background. */
const ELEMENTS = `<elements>
  <element name="Elf" type="Race" source="Test Book" id="ID_T_RACE_ELF">
    <description><p>Elves are a magical people of otherworldly grace.</p><p>They love nature.</p></description>
    <rules>
      <grant type="Size" id="ID_SIZE_MEDIUM" />
      <stat name="dexterity" value="2" />
      <stat name="innate speed" value="30" bonus="base" />
      <grant type="Language" id="ID_T_LANGUAGE_ELVISH" />
      <grant type="Racial Trait" id="ID_T_TRAIT_WEAPONS" />
      <select type="Sub Race" name="Subrace" supports="Elf Subrace" />
    </rules>
  </element>
  <element name="Elf Weapon Training" type="Racial Trait" source="Test Book" id="ID_T_TRAIT_WEAPONS">
    <sheet><description>Proficiency with the longbow.</description></sheet>
    <rules><grant type="Proficiency" id="ID_T_PROF_LONGBOW" /></rules>
  </element>
  <element name="Weapon Proficiency (Longbow)" type="Proficiency" source="Test Book" id="ID_T_PROF_LONGBOW" />
  <element name="Elvish" type="Language" source="Test Book" id="ID_T_LANGUAGE_ELVISH"><supports>Standard</supports></element>
  <element name="Dwarvish" type="Language" source="Test Book" id="ID_T_LANGUAGE_DWARVISH"><supports>Standard</supports></element>
  <element name="Wood Elf" type="Sub Race" source="Test Book" id="ID_T_SUB_WOOD">
    <supports>Elf Subrace</supports>
    <rules><stat name="wisdom" value="1" /><stat name="innate speed" value="35" bonus="base" /></rules>
  </element>
  <element name="High Elf" type="Sub Race" source="Other Book" id="ID_T_SUB_HIGH">
    <supports>Elf Subrace</supports>
    <rules>
      <stat name="intelligence" value="1" />
      <select type="Spell" name="Cantrip (High Elf)" supports="Wizard,0" />
    </rules>
  </element>
  <element name="Stealth" type="Proficiency" source="Test Book" id="ID_PROFICIENCY_SKILL_STEALTH"><supports>Skill, Ranger</supports></element>
  <element name="Nature" type="Proficiency" source="Test Book" id="ID_PROFICIENCY_SKILL_NATURE"><supports>Skill, Ranger</supports></element>
  <element name="Survival" type="Proficiency" source="Test Book" id="ID_PROFICIENCY_SKILL_SURVIVAL"><supports>Skill, Ranger</supports></element>
  <element name="Ranger" type="Class" source="Test Book" id="ID_T_CLASS_RANGER">
    <description>
      <p>A warrior of the wilds.</p>
      <h5>EQUIPMENT</h5>
      <p>You start with the following equipment:</p>
      <ul><li>A longbow and a quiver of 20 arrows</li></ul>
      <h5>THE RANGER</h5>
      <p>Table.</p>
    </description>
    <setters><set name="short">A warrior who uses martial prowess and nature magic.</set><set name="hd">d10</set></setters>
    <rules>
      <grant type="Proficiency" id="ID_PROFICIENCY_SAVINGTHROW_DEXTERITY" />
      <select type="Proficiency" name="Skill Proficiency (Ranger)" supports="Skill,Ranger" number="2" />
      <grant type="Class Feature" id="ID_T_FIGHTING_STYLE" level="2" />
      <grant type="Class Feature" id="ID_T_SPELLCASTING" level="2" />
      <grant type="Class Feature" id="ID_T_ARCHETYPE" level="3" />
      <grant type="Class Feature" id="ID_T_ASI" level="4" />
    </rules>
    <multiclass id="ID_T_MULTICLASS_RANGER">
      <prerequisite>Dexterity 13 and Wisdom 13</prerequisite>
      <requirements>[dex:13],[wis:13]</requirements>
    </multiclass>
  </element>
  <element name="Fighter" type="Class" source="Test Book" id="ID_T_CLASS_FIGHTER">
    <setters><set name="short">A master of martial combat.</set><set name="hd">d10</set></setters>
    <rules><grant type="Class Feature" id="ID_T_FIGHTING_STYLE_FIGHTER" level="1" /></rules>
    <multiclass id="ID_T_MULTICLASS_FIGHTER">
      <prerequisite>Strength 13 or Dexterity 13</prerequisite>
      <requirements>[str:13]||[dex:13]</requirements>
    </multiclass>
  </element>
  <element name="Wizard" type="Class" source="Test Book" id="ID_T_CLASS_WIZARD">
    <setters><set name="hd">d6</set></setters>
    <multiclass id="ID_T_MULTICLASS_WIZARD">
      <prerequisite>Intelligence 13</prerequisite>
      <requirements>[int:13]</requirements>
    </multiclass>
  </element>
  <element name="Fighting Style" type="Class Feature" source="Test Book" id="ID_T_FIGHTING_STYLE_FIGHTER">
    <rules><select type="Class Feature" name="Fighting Style" supports="Fighting Style, Fighter" /></rules>
  </element>
  <element name="Fighting Style" type="Class Feature" source="Test Book" id="ID_T_FIGHTING_STYLE">
    <rules><select type="Class Feature" name="Fighting Style" supports="Fighting Style, Ranger" level="2" /></rules>
  </element>
  <element name="Archery" type="Class Feature" source="Test Book" id="ID_T_ARCHERY">
    <supports>Fighting Style, Ranger, Fighter</supports>
    <description><p>You gain a +2 bonus to attack rolls you make with ranged weapons.</p></description>
    <sheet><description>+2 to attack rolls with ranged weapons.</description></sheet>
    <rules><stat name="ranged:attack" value="2" /></rules>
  </element>
  <element name="Defense" type="Class Feature" source="Test Book" id="ID_T_DEFENSE">
    <supports>Fighting Style, Ranger, Fighter</supports>
    <description><p>While you are wearing armor, you gain a +1 bonus to AC.</p></description>
  </element>
  <element name="Spellcasting" type="Class Feature" source="Test Book" id="ID_T_SPELLCASTING">
    <spellcasting name="Ranger" ability="Wisdom"><list>Ranger</list></spellcasting>
    <rules>
      <stat name="ranger:spellcasting:slots:1" value="2" level="2" />
      <stat name="ranger:spellcasting:slots:1" value="1" level="3" />
      <select type="Spell" name="Spellcasting (Ranger)" supports="$(spellcasting:list),$(spellcasting:slots)" level="2" number="2" spellcasting="Ranger" />
      <select type="Spell" name="Spellcasting (Ranger)" supports="$(spellcasting:list),$(spellcasting:slots)" level="3" spellcasting="Ranger" />
    </rules>
  </element>
  <element name="Ranger Archetype" type="Class Feature" source="Test Book" id="ID_T_ARCHETYPE">
    <rules><select type="Archetype" name="Ranger Archetype" supports="Ranger Archetype" /></rules>
  </element>
  <element name="Swarmkeeper" type="Archetype" source="Other Book" id="ID_T_SWARMKEEPER">
    <supports>Ranger Archetype</supports>
    <rules><grant type="Archetype Feature" id="ID_T_SWARM" level="3" /></rules>
  </element>
  <element name="Gathered Swarm" type="Archetype Feature" source="Other Book" id="ID_T_SWARM">
    <rules><select type="Archetype Feature" name="Swarm Appearance" supports="Swarm Look" optional="true" /></rules>
  </element>
  <element name="Bees" type="Archetype Feature" source="Other Book" id="ID_T_SWARM_BEES"><supports>Swarm Look</supports></element>
  <element name="Ability Score Improvement" type="Class Feature" source="Test Book" id="ID_T_ASI">
    <rules><select type="Class Feature" name="Improvement Option (Ranger 4)" supports="Improvement Option,Ranger,4" level="4" /></rules>
  </element>
  <element name="Sharpshooter" type="Feat" source="Test Book" id="ID_T_FEAT_SHARP">
    <prerequisite>Dexterity 18 or higher</prerequisite><requirements>[dex:18]</requirements>
  </element>
  <element name="Tough" type="Feat" source="Test Book" id="ID_T_FEAT_TOUGH"><rules><stat name="hp" value="level:2" /></rules></element>
  <element name="Mage Hand" type="Spell" source="Test Book" id="ID_T_SPELL_MAGE_HAND">
    <supports>Wizard</supports>
    <setters><set name="level">0</set><set name="school">Conjuration</set><set name="time">1 action</set><set name="range">30 feet</set></setters>
  </element>
  <element name="Hunter’s Mark" type="Spell" source="Test Book" id="ID_T_SPELL_HUNTERS_MARK">
    <supports>Ranger</supports>
    <description><p>You mark a creature as your quarry.</p></description>
    <setters>
      <set name="level">1</set><set name="school">Divination</set><set name="time">1 bonus action</set>
      <set name="range">90 feet</set><set name="duration">Concentration, up to 1 hour</set>
      <set name="hasVerbalComponent">true</set><set name="isConcentration">true</set>
      <set name="keywords">damage, quarry</set>
    </setters>
  </element>
  <element name="Cure Wounds" type="Spell" source="Other Book" id="ID_T_SPELL_CURE_WOUNDS">
    <supports>Ranger, Druid</supports>
    <setters><set name="level">1</set><set name="school">Evocation</set><set name="time">1 action</set><set name="range">Touch</set></setters>
  </element>
  <element name="Goodberry" type="Spell" source="Test Book" id="ID_T_SPELL_GOODBERRY">
    <supports>Ranger, Druid</supports>
    <setters><set name="level">1</set><set name="school">Transmutation</set></setters>
  </element>
  <element name="Outlander" type="Background" source="Test Book" id="ID_T_BACKGROUND_OUTLANDER">
    <description>
      <p>You grew up in the wilds.</p>
      <ul><li><strong>Skill Proficiencies:</strong> Nature</li><li><strong>Equipment:</strong> A staff and a hunting trap</li></ul>
    </description>
    <setters><set name="short">Nature, Language</set></setters>
    <rules>
      <grant type="Proficiency" id="ID_PROFICIENCY_SKILL_NATURE" />
      <select type="Language" name="Language (Outlander)" supports="Standard" />
      <select name="Personality Trait" type="List" number="2">
        <item id="1">I watch over my friends.</item><item id="2">I was raised by wolves.</item>
      </select>
    </rules>
  </element>
  <element name="Longbow" type="Weapon" source="Test Book" id="ID_T_LONGBOW">
    <supports>ID_INTERNAL_WEAPON_CATEGORY_MARTIAL_RANGED, ID_INTERNAL_WEAPON_PROPERTY_AMMUNITION, ID_INTERNAL_WEAPON_PROPERTY_TWOHANDED</supports>
    <setters>
      <set name="category">Weapons</set><set name="slot">twohand</set><set name="range">150/600</set>
      <set name="damage" type="piercing">1d8</set><set name="cost" currency="gp">50</set><set name="weight" lb="2">2 lb.</set>
    </setters>
  </element>
  <element name="Leather" type="Armor" source="Test Book" id="ID_T_LEATHER">
    <supports>ID_INTERNAL_ARMOR_GROUP_LIGHT</supports>
    <setters>
      <set name="category">Armor</set><set name="armor">Light</set><set name="armorClass">11 + Dex modifier</set>
      <set name="slot">body</set><set name="cost" currency="gp">10</set>
    </setters>
    <rules><stat name="ac:armored:armor" value="11" /></rules>
  </element>
  <element name="Arrows" type="Item" source="Test Book" id="ID_T_ARROWS">
    <setters><set name="category">Ammunition</set><set name="cost" currency="gp">1</set></setters>
  </element>
  <element name="Bag of Holding" type="Magic Item" source="Other Book" id="ID_T_BAG">
    <setters>
      <set name="category">Wondrous Items</set><set name="rarity">Uncommon</set><set name="cost" currency="gp">0</set>
    </setters>
  </element>
</elements>`;

export const RANGER = 'ID_T_CLASS_RANGER';
export const FIGHTER = 'ID_T_CLASS_FIGHTER';

export function fixtureElements(): { index: AuroraIndex; byType: Map<string, XmlElement[]> } {
  const index: AuroraIndex = new Map();
  indexAuroraElements(index, ELEMENTS);
  addAuroraBuiltins(index);
  return { index, byType: auroraElementsByType(index) };
}
