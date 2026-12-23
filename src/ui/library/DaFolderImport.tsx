import { open } from '@tauri-apps/plugin-dialog';
import { useEffect, useMemo, useState } from 'react';
import { errorMessage } from '@/core/errors';
import { damMargin, parseDamProject, type DamProject } from '@/core/import/damProject';
import type { DamObjectChoices } from '@/core/import/damObjects';
import { collectDaMaps, daFloorName, parseDaFloor, type DaFloor } from '@/core/import/dungeonAlchemist';
import { countOf } from '@/core/plural';
import { fitSquaresToImage } from '@/core/terrain/calibration';
import { listFolder, readFileBytes, readFileText } from '@/data/tauriStorage';
import { useAppStore } from '@/state/appStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CheckboxField } from '../components/fields';
import { Button, Dialog } from '../kit';
import { projectChoices } from './daCatalog';
import { damPropsFor, loadDamObjectChoices, saveDamObjectChoices } from './daObjects';
import { DamObjectsPanel, type DamPreview } from './DamObjectsPanel';
import { saveImportedMap, storeMapImage } from './mapImport';

interface FloorPlan {
  name: string;
  imagePath: string;
  imageName: string;
  floor: DaFloor;
}

interface MapPlan {
  floors: FloorPlan[];
  project: DamProject | null;
}

export interface FolderPlan {
  folder: string;
  maps: MapPlan[];
}

/** Reads every floor JSON and project file up front, so a broken file fails before anything is saved. */
async function planFolder(folder: string): Promise<FolderPlan> {
  const names = (await listFolder(folder)).filter((e) => !e.isDir).map((e) => e.name);
  const groups = collectDaMaps(names);
  if (groups.length === 0) {
    throw new Error(`No Dungeon Alchemist Foundry export (<map>.json with its picture) in ${folder}`);
  }
  const maps = await Promise.all(
    groups.map(async (files) => ({
      project: files.project ? parseDamProject(await readFileText(`${folder}/${files.project}`), files.project) : null,
      floors: await Promise.all(
        files.floors.map(async (f) => ({
          name: daFloorName(files, f),
          imagePath: `${folder}/${f.image}`,
          imageName: f.image,
          floor: parseDaFloor(await readFileText(`${folder}/${f.json}`), f.json),
        })),
      ),
    })),
  );
  maps.forEach(({ project, floors: [ground] }) => {
    if (project && ground) {
      damMargin(project, fitSquaresToImage(ground.floor.image, ground.floor.calibration.pxPerSquare));
    }
  });
  return { folder, maps };
}

/** Picks a Dungeon Alchemist Foundry export folder and returns its plan, or null when cancelled. */
export async function pickDaFolder(): Promise<FolderPlan | null> {
  const folder = await open({ directory: true, title: 'Dungeon Alchemist Foundry export folder' });
  return folder === null ? null : planFolder(folder);
}

function floorSummary(floor: DaFloor): string {
  const { walls, openings, lights } = floor.content;
  return [countOf(walls.length, 'wall'), countOf(openings.length, 'door'), countOf(lights.length, 'light')].join(', ');
}

/**
 * Creates one map per floor of every export in the folder. A project file with the export's name
 * adds terrain and objects to the lowest floor; upper floors stand on their own.
 */
export function DaFolderImportDialog({ plan, onClose }: { plan: FolderPlan; onClose: () => void }) {
  const repository = useAppStore((s) => s.repository);
  const reportError = useAppStore((s) => s.reportError);
  const [useProjects, setUseProjects] = useState(true);
  const [choices, setChoices] = useState<DamObjectChoices | null>(null);
  const [choicesError, setChoicesError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const projects = useMemo(() => plan.maps.flatMap((m) => (m.project ? [m.project] : [])), [plan]);
  const withObjects = useMemo(() => projects.filter((p) => p.objects.length > 0), [projects]);
  const [previews, setPreviews] = useState<Record<string, DamPreview>>({});
  // Importing before the choices load would place no objects without saying so.
  const choicesPending = useProjects && withObjects.length > 0 && choices === null;

  const count = plan.maps.reduce((n, m) => n + m.floors.length, 0);

  useEffect(() => {
    if (withObjects.length > 0) {
      loadDamObjectChoices(repository)
        .then((kept) =>
          withObjects.reduce(async (all, p) => {
            const current = await all;
            return (await projectChoices(repository, p, current.gameFolder, false))(current);
          }, Promise.resolve(kept)),
        )
        .then(setChoices)
        .catch((error: unknown) => {
          setChoicesError(errorMessage(error));
          reportError(error);
        });
    }
  }, [withObjects, repository, reportError]);

  // The lowest floor's picture shows where each object kind stands.
  useEffect(() => {
    const urls: string[] = [];
    let mounted = true;
    plan.maps.forEach(({ project, floors: [ground] }) => {
      if (project && project.objects.length > 0 && ground) {
        readFileBytes(ground.imagePath).then((bytes) => {
          if (mounted) {
            const url = URL.createObjectURL(new Blob([bytes]));
            urls.push(url);
            const { image, calibration } = ground.floor;
            setPreviews((all) => ({ ...all, [project.fileName]: { url, image, calibration } }));
          }
        }, reportError);
      }
    });
    return () => {
      mounted = false;
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [plan, reportError]);

  const run = async () => {
    setBusy(true);
    try {
      if (useProjects && choices) {
        await saveDamObjectChoices(repository, choices);
      }
      for (const map of plan.maps) {
        const project = useProjects ? map.project : null;
        for (const [i, f] of map.floors.entries()) {
          const ground = i === 0 ? project : null;
          await saveImportedMap(repository, {
            name: f.name,
            image: f.floor.image,
            calibration: f.floor.calibration,
            content: f.floor.content,
            sources: f.floor.sources,
            project: ground,
            // The folder import asks nothing: the last choice, else stone.
            wallMaterial: useAppStore.getState().settings?.importedWalls,
            props: ground && choices ? damPropsFor(repository, ground, choices) : undefined,
            writeImage: async (mapId) =>
              storeMapImage(
                repository,
                mapId,
                f.imageName,
                new Blob([await readFileBytes(f.imagePath)]),
                f.floor.image,
              ),
          });
        }
      }
    } finally {
      setBusy(false);
      // Maps saved before a failing floor must still show in the library.
      await useLibraryStore.getState().refresh('map').catch(reportError);
    }
    useAppStore.getState().notify(`${countOf(count, 'map')} imported from ${plan.folder}`);
    onClose();
  };

  return (
    <Dialog
      title="Import Dungeon Alchemist folder"
      onClose={onClose}
      width={withObjects.length > 0 && useProjects ? 1000 : 640}
      footer={
        <>
          <Button label="Cancel" onClick={onClose} />
          <div className="spacer" />
          <Button
            icon="check"
            label={busy ? 'Importing…' : `Import ${countOf(count, 'map')}`}
            variant="primary"
            disabled={busy || choicesPending}
            onClick={() => run().catch(reportError)}
          />
        </>
      }
    >
      <div className="col">
        <p className="muted portrait-folder">{plan.folder}</p>
        <ul className="portrait-list" aria-label="Floors">
          {plan.maps.flatMap((m) =>
            m.floors.map((f) => (
              <li key={f.imagePath}>
                <span className="row-name">{f.name}</span>
                <span className="muted">
                  {f.imageName} · {floorSummary(f.floor)}
                </span>
              </li>
            )),
          )}
        </ul>
        {projects.length > 0 && (
          <CheckboxField
            label={`Terrain and objects from ${projects.map((p) => p.fileName).join(', ')} (lowest floor)`}
            value={useProjects}
            onChange={setUseProjects}
          />
        )}
        {choicesPending && (
          <p className={choicesError === null ? 'muted' : 'error-text'}>
            {choicesError === null
              ? 'Loading the object choices…'
              : `The object choices could not be loaded: ${choicesError}. Untick the terrain and objects to ` +
                'import the maps without them.'}
          </p>
        )}
        {useProjects &&
          choices &&
          withObjects.map((p) => (
            <DamObjectsPanel
              key={p.fileName}
              project={p}
              choices={choices}
              preview={previews[p.fileName] ?? null}
              onChange={(update) => setChoices((prev) => prev && update(prev))}
            />
          ))}
      </div>
    </Dialog>
  );
}
