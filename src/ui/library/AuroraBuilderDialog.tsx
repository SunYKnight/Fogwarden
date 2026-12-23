import { isTauri } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { useEffect, useState } from 'react';
import { auroraBuildFromCharacter, newAuroraBuild } from '@/core/import/auroraBuilder';
import { countOf } from '@/core/plural';
import { parseXml } from '@/core/xml';
import { loadAuroraElements, type AuroraElements } from '@/data/auroraBuilder';
import { useAppStore } from '@/state/appStore';
import { useLibraryStore } from '@/state/libraryStore';
import { Button, Dialog } from '../kit';
import { defaultFolder, PICKED_FOLDER } from './AuroraImportDialog';
import { Builder } from './builder/Builder';
import type { BuilderTarget } from './builder/useBuild';

/** The element files stay loaded for the session: reading them takes a moment and they rarely change. */
let loaded: AuroraElements | null = null;

/**
 * Creates a player character from Aurora Builder's element files, or levels up one with a `.dnd5e` build
 * (`characterId`). The element files come from a picked folder, like the Aurora import; the guided flow is
 * `builder/Builder`.
 */
export function AuroraBuilderDialog({ characterId, onClose }: { characterId: string | null; onClose: () => void }) {
  const repository = useAppStore((s) => s.repository);
  const reportError = useAppStore((s) => s.reportError);
  const [elements, setElements] = useState<AuroraElements | null>(loaded);
  const [reading, setReading] = useState<string | null>(null);
  const [suggested, setSuggested] = useState<string | null>(null);
  const [target, setTarget] = useState<BuilderTarget | null>(null);

  useEffect(() => {
    if (isTauri() && !loaded) {
      defaultFolder().then(setSuggested, reportError);
    }
  }, [reportError]);

  useEffect(() => {
    let ignore = false;
    const prepare = async (): Promise<BuilderTarget> => {
      let result: BuilderTarget = {
        id: null,
        previous: null,
        existing: null,
        input: newAuroraBuild(''),
        startLevel: 0,
      };
      if (characterId !== null && elements) {
        const previous = await repository.characterBuild(characterId);
        if (previous === null) {
          throw new Error('This character has no Aurora Builder build; import it again from Aurora Builder first.');
        }
        const entry = useLibraryStore.getState().listings.creature.listed.find((e) => e.ref.id === characterId);
        const input = auroraBuildFromCharacter(parseXml(previous), elements.index);
        result = { id: characterId, previous, existing: entry?.doc ?? null, input, startLevel: input.classes.length };
      }
      return result;
    };
    if (elements) {
      prepare().then(
        (t) => {
          if (!ignore) setTarget(t);
        },
        (error: unknown) => {
          reportError(error);
          onClose();
        },
      );
    }
    return () => {
      ignore = true;
    };
  }, [characterId, elements, repository, reportError, onClose]);

  const read = async (folder: string) => {
    setReading(folder);
    try {
      loaded = await loadAuroraElements(PICKED_FOLDER, folder);
      setElements(loaded);
    } catch (error) {
      reportError(error);
    } finally {
      setReading(null);
    }
  };

  const choose = async () => {
    const folder = await open({
      directory: true,
      defaultPath: suggested ?? undefined,
      title: 'Aurora Builder folder or element files',
    });
    if (typeof folder === 'string') {
      await read(folder);
    }
  };

  return elements && target ? (
    <Builder elements={elements} target={target} onClose={onClose} />
  ) : (
    <Dialog
      title={characterId ? 'Level up from Aurora Builder' : 'New character from Aurora Builder'}
      onClose={onClose}
      width={560}
      footer={
        reading === null && !elements ? (
          <>
            <Button
              icon="folder"
              label="Choose folder…"
              variant={suggested ? 'default' : 'primary'}
              disabled={!isTauri()}
              onClick={() => choose().catch(reportError)}
            />
            {suggested && (
              <Button
                icon="search"
                label="Read Documents folder"
                variant="primary"
                onClick={() => void read(suggested)}
              />
            )}
          </>
        ) : null
      }
    >
      <div className="col">
        {reading !== null ? (
          <p>Reading the element files in {reading} …</p>
        ) : elements ? (
          <p>Reading the character …</p>
        ) : (
          <>
            <p>
              Races, classes, spells and items come from Aurora Builder&apos;s element files: the <code>custom</code>{' '}
              folder in <code>Documents/5e Character Builder</code>, which Aurora fills from its content sources, or any
              folder of such <code>.xml</code> files.
            </p>
            <p className="muted small">
              The character goes into My content with its <code>.dnd5e</code> build, which Aurora Builder opens too. The
              files are read once and stay loaded until the app closes.
            </p>
            {suggested ? (
              <p className="muted small">Found: {suggested}</p>
            ) : (
              !isTauri() && <p className="hint-bar">Needs the desktop app.</p>
            )}
          </>
        )}
        {elements && elements.problems.length > 0 && (
          <p className="muted small">{countOf(elements.problems.length, 'element file')} could not be read.</p>
        )}
      </div>
    </Dialog>
  );
}
