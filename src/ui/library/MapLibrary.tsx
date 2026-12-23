import { useState, type MouseEvent } from 'react';
import type { DocRef } from '@/core/model';
import { HeightField } from '@/core/terrain/heightfield';
import { MY_CONTENT } from '@/data/packs';
import type { LibraryEntry } from '@/data/repository';
import { useAppStore } from '@/state/appStore';
import { packName, useLibraryStore } from '@/state/libraryStore';
import { AssetImage } from '../components/AssetImage';
import { Button, confirmDialog, EmptyState, Icon, openContextMenu, type MenuItem } from '../kit';
import { openNewEncounter } from './compendiumUi';
import { openNewMapWizard } from './NewMapWizard';
import { MapExportDialog } from './MapExportDialog';

async function duplicateMap(ref: DocRef, name: string): Promise<void> {
  const { repository, notify } = useAppStore.getState();
  const copy = await repository.duplicateMap(ref, `${name} copy`);
  await useLibraryStore.getState().refresh('map');
  notify(`Created "${copy.name}"`);
}

/**
 * Deletes a map of My content after asking; for a user copy of a pack's map that is a revert, which brings the
 * pack's version back. Pack maps themselves are read-only, like the compendium's pack entries.
 */
async function removeMap(entry: LibraryEntry<'map'>): Promise<void> {
  const { name } = entry.doc;
  const original = entry.overrides[0] && packName(useLibraryStore.getState().packs, entry.overrides[0]);
  const ok = await confirmDialog(
    original
      ? {
          title: 'Revert to pack version',
          message:
            `Your edits to "${name}" are deleted with their images and models; the version from "${original}" ` +
            'comes back.',
          confirmLabel: 'Revert',
          danger: true,
        }
      : {
          title: 'Delete map',
          message: `"${name}" is deleted with its images and models. Encounters using it will have no map.`,
          confirmLabel: 'Delete map',
          danger: true,
        },
  );
  if (ok) {
    const { repository, notify } = useAppStore.getState();
    await repository.remove('map', entry.ref.id);
    await useLibraryStore.getState().refresh('map');
    notify(original ? `Reverted "${name}"` : `Deleted "${name}"`);
  }
}

function MapCard({ entry }: { entry: LibraryEntry<'map'> }) {
  const navigate = useAppStore((s) => s.navigate);
  const reportError = useAppStore((s) => s.reportError);
  const { ref, doc, pack, overrides } = entry;
  const shipped = pack !== MY_CONTENT;
  const fromPack = useLibraryStore((s) => packName(s.packs, pack));
  const edit = () => navigate({ page: 'map-editor', map: ref });
  const duplicate = () => duplicateMap(ref, doc.name).catch(reportError);
  const remove = () => removeMap(entry).catch(reportError);
  const reverts = overrides.length > 0;
  const [exporting, setExporting] = useState(false);
  const loadForExport = async () => {
    const map = await useAppStore.getState().repository.load('map', ref);
    return { map, terrain: HeightField.fromMap(map) };
  };

  const onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    const items: MenuItem[] = [
      { label: 'Edit', icon: 'edit', run: edit },
      { label: 'Duplicate', icon: 'copy', run: duplicate },
      { label: 'Use in a new encounter…', icon: 'swords', run: () => openNewEncounter(null, ref) },
      { label: 'Export…', icon: 'download', run: () => setExporting(true) },
      {
        label: reverts ? 'Revert to pack version' : 'Delete',
        icon: reverts ? 'undo' : 'trash',
        danger: true,
        disabled: shipped,
        run: remove,
      },
    ];
    openContextMenu(e.clientX, e.clientY, items);
  };

  return (
    <>
      <div className="card map-card" onContextMenu={onContextMenu}>
        <button type="button" className="map-card-thumb" onClick={edit} aria-label={`Edit ${doc.name}`}>
          <AssetImage asset={doc.image?.asset ?? null} alt={doc.name} />
        </button>
        <div className="body">
          <strong className="map-card-name" title={doc.name}>
            {doc.name}
          </strong>
          <div className="row wrap">
            <span className="muted">
              {doc.grid.squaresX} × {doc.grid.squaresY} squares
            </span>
            {shipped && (
              <span className="badge" title={`From the pack "${fromPack}"; editing creates your copy`}>
                <Icon name="lock" size={12} /> {fromPack}
              </span>
            )}
            {reverts && (
              <span className="badge data" title="Your copy of a pack's map">
                your copy
              </span>
            )}
          </div>
          <div className="row map-card-actions">
            <Button icon="edit" label="Edit" onClick={edit} />
            <Button icon="copy" label="Duplicate" iconOnly onClick={duplicate} />
            <div className="spacer" />
            {!shipped && (
              <Button
                icon={reverts ? 'undo' : 'trash'}
                label={reverts ? 'Revert to pack version' : 'Delete'}
                iconOnly
                variant="ghost"
                className="row-delete"
                onClick={remove}
              />
            )}
          </div>
        </div>
      </div>
      {exporting && <MapExportDialog name={doc.name} load={loadForExport} onClose={() => setExporting(false)} />}
    </>
  );
}

export function MapLibrary({ filter }: { filter: string }) {
  const listing = useLibraryStore((s) => s.listings.map);
  const needle = filter.trim().toLowerCase();
  const entries = listing.entries.filter(
    ({ doc }) => doc.name.toLowerCase().includes(needle) || doc.tags.some((t) => t.toLowerCase().includes(needle)),
  );
  const newMap = <Button icon="plus" label="New map" variant="primary" onClick={() => openNewMapWizard()} />;
  let content = (
    <div className="card-grid">
      {entries.map((entry) => (
        <MapCard key={`${entry.ref.area}:${entry.ref.id}`} entry={entry} />
      ))}
    </div>
  );
  if (listing.entries.length === 0) {
    content = (
      <EmptyState icon="map" title="No maps yet." action={newMap}>
        Create a map from a battlemap image, or drop an image anywhere on this page.
      </EmptyState>
    );
  } else if (entries.length === 0) {
    content = <EmptyState icon="search" title={`No maps match "${filter.trim()}".`} />;
  }
  return content;
}
