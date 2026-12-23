import type { AuroraIndex } from '@/core/import/aurora';
import { auroraElementsByType, type AuroraBuildInput, type AuroraExpansion } from '@/core/import/auroraBuilder';
import { auroraCharacter } from '@/core/import/auroraCharacter';
import { writeAuroraCharacter } from '@/core/import/auroraWriter';
import type { Creature } from '@/core/model';
import { parseXml, type XmlElement } from '@/core/xml';
import { readAuroraElements, type AuroraProblem, type AuroraSource } from './auroraImport';
import type { Repository } from './repository';

/**
 * Character creation and level-up from Aurora Builder's element files: the files come from the picked folder
 * (Aurora's documents folder with `custom/`, or any folder of element files); the character goes into My
 * content as stat block, sheet and `.dnd5e` build, so a pack character levelled up here keeps its original.
 */

export interface AuroraElements {
  folder: string;
  index: AuroraIndex;
  byType: Map<string, XmlElement[]>;
  problems: AuroraProblem[];
}

class NoAuroraClassesError extends Error {
  constructor(folder: string) {
    super(`"${folder}" holds no Aurora Builder element files with classes (expected in custom/ or the folder itself)`);
    this.name = 'NoAuroraClassesError';
  }
}

/** Reads the element files of `folder` (its `custom/` when it has one). */
export async function loadAuroraElements(source: AuroraSource, folder: string): Promise<AuroraElements> {
  const top = await source.list(folder);
  const custom = top.find((e) => e.isDir && e.name.toLowerCase() === 'custom');
  const { index, problems } = await readAuroraElements(source, folder, custom ? `${folder}/${custom.name}` : folder);
  const byType = auroraElementsByType(index);
  if ((byType.get('Class') ?? []).length === 0) {
    throw new NoAuroraClassesError(folder);
  }
  return { folder, index, byType, problems };
}

/**
 * Writes the built character `id` into My content: the `.dnd5e` file, the stat block computed from it like an
 * Aurora import and the sheet. `previous` is the file the build was read from; `existing` the creature it
 * replaces, whose pictures stay.
 */
export async function saveAuroraCharacter(
  repository: Repository,
  index: AuroraIndex,
  build: { input: AuroraBuildInput; expansion: AuroraExpansion },
  target: { id: string; previous: string | null; existing: Creature | null },
): Promise<Creature> {
  const { id, previous, existing } = target;
  const text = writeAuroraCharacter(index, build.input, build.expansion, previous === null ? null : parseXml(previous));
  const { creature, sheet } = auroraCharacter(text, `${id}.dnd5e`, index);
  const saved = await repository.save('creature', {
    ...creature,
    createdAt: existing?.createdAt ?? creature.createdAt,
    image: existing?.image ?? null,
    token: existing?.token ?? null,
  });
  await repository.storeCharacterSheet(id, sheet);
  await repository.storeCharacterBuild(id, text);
  return saved;
}
