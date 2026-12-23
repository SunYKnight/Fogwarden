import { nowIso, type LibraryKind } from '@/core/model';
import { MY_CONTENT } from '@/data/packs';
import type { LibraryDocs, LibraryEntry } from '@/data/repository';
import { useAppStore } from '@/state/appStore';
import { packName, useLibraryStore } from '@/state/libraryStore';
import { Button, confirmDialog, type MenuItem } from '../kit';

interface RemovalTexts {
  /** Title of the delete question. */
  title: string;
  message: (name: string) => string;
  confirmLabel: string;
  revertTitle: string;
  /** `pack`: name of the pack whose version comes back. */
  revertMessage: (name: string, pack: string) => string;
  /** Also says so once it is done, for lists without a selection that shows it. */
  notify: boolean;
}

const SHARED = {
  revertTitle: 'Revert to pack version',
  revertMessage: (name: string, pack: string) =>
    `Your copy of "${name}" is deleted and the version from "${pack}" comes back.`,
  notify: false,
};
const compendiumMessage = (name: string) => `"${name}" is removed from your compendium.`;
const plainMessage = (name: string) => `"${name}" is deleted.`;

const REMOVAL_TEXTS: Record<LibraryKind, RemovalTexts> = {
  creature: { ...SHARED, title: 'Delete creature', message: compendiumMessage, confirmLabel: 'Delete creature' },
  item: { ...SHARED, title: 'Delete item', message: compendiumMessage, confirmLabel: 'Delete item' },
  spell: { ...SHARED, title: 'Delete spell', message: compendiumMessage, confirmLabel: 'Delete spell' },
  marker: { ...SHARED, title: 'Delete template', message: plainMessage, confirmLabel: 'Delete' },
  table: {
    ...SHARED,
    title: 'Delete table',
    message: plainMessage,
    confirmLabel: 'Delete',
    revertTitle: 'Revert table',
  },
  map: {
    title: 'Delete map',
    message: (name) => `"${name}" is deleted with its images and models. Encounters using it will have no map.`,
    confirmLabel: 'Delete map',
    revertTitle: 'Revert to pack version',
    revertMessage: (name, pack) =>
      `Your edits to "${name}" are deleted with their images and models; the version from "${pack}" comes back.`,
    notify: true,
  },
};

/** Copies a document into My content under "<name> copy"; returns the copy's id. */
export async function duplicateEntry<K extends LibraryKind>(kind: K, entry: LibraryEntry<K>): Promise<string> {
  const { repository, notify } = useAppStore.getState();
  const name = `${entry.doc.name} copy`;
  let copy: { id: string; name: string };
  if (kind === 'map') {
    // Its images and models are files of the map's folder.
    copy = await repository.duplicateMap(entry.ref, name);
  } else {
    const at = nowIso();
    const id = await repository.newLibraryId(kind, name);
    const doc: LibraryDocs[K] = { ...entry.doc, id, name, createdAt: at, updatedAt: at };
    copy = await repository.save(kind, doc);
  }
  await useLibraryStore.getState().refresh(kind);
  notify(`Created "${copy.name}"`);
  return copy.id;
}

/**
 * Deletes a document of My content after asking. For a user copy of a pack's document that is a revert, which
 * brings the pack's version back; pack documents themselves are read-only.
 */
export async function removeEntry<K extends LibraryKind>(kind: K, entry: LibraryEntry<K>): Promise<void> {
  const { name } = entry.doc;
  const texts = REMOVAL_TEXTS[kind];
  const original = entry.overrides[0] && packName(useLibraryStore.getState().packs, entry.overrides[0]);
  const ok = await confirmDialog(
    original
      ? {
          title: texts.revertTitle,
          message: texts.revertMessage(name, original),
          confirmLabel: 'Revert',
          danger: true,
        }
      : { title: texts.title, message: texts.message(name), confirmLabel: texts.confirmLabel, danger: true },
  );
  if (ok) {
    const { repository, notify } = useAppStore.getState();
    await repository.remove(kind, entry.ref.id);
    await useLibraryStore.getState().refresh(kind);
    if (texts.notify) notify(original ? `Reverted "${name}"` : `Deleted "${name}"`);
  }
}

/** Row menu item that deletes or reverts `entry`. */
export function removeMenuItem<K extends LibraryKind>(kind: K, entry: LibraryEntry<K>): MenuItem {
  const reverts = entry.overrides.length > 0;
  return {
    label: reverts ? 'Revert to pack version' : 'Delete',
    icon: reverts ? 'undo' : 'trash',
    danger: true,
    disabled: entry.pack !== MY_CONTENT,
    run: () => removeEntry(kind, entry).catch(useAppStore.getState().reportError),
  };
}

/** Delete or Revert button of a preview; nothing for pack documents. */
export function RemoveButton<K extends LibraryKind>({ kind, entry }: { kind: K; entry: LibraryEntry<K> }) {
  const reportError = useAppStore((s) => s.reportError);
  const reverts = entry.overrides.length > 0;
  return (
    entry.pack === MY_CONTENT && (
      <Button
        icon={reverts ? 'undo' : 'trash'}
        label={reverts ? 'Revert' : 'Delete'}
        variant="danger"
        onClick={() => removeEntry(kind, entry).catch(reportError)}
      />
    )
  );
}

export interface LibraryActions<K extends LibraryKind> {
  edit(entry: LibraryEntry<K>): void;
  /** Duplicates the document and shows the copy; failures are reported. */
  duplicate(entry: LibraryEntry<K>): void;
  menuItems(entry: LibraryEntry<K>): MenuItem[];
}

/** Edit, duplicate and delete or revert for one kind's rows; `select` shows a new duplicate. */
export function libraryActions<K extends LibraryKind>(
  kind: K,
  edit: (entry: LibraryEntry<K>) => void,
  select: (id: string) => void,
): LibraryActions<K> {
  const duplicate = (entry: LibraryEntry<K>) => {
    duplicateEntry(kind, entry).then(select).catch(useAppStore.getState().reportError);
  };
  return {
    edit,
    duplicate,
    menuItems: (entry) => [
      { label: 'Edit', icon: 'edit', run: () => edit(entry) },
      { label: 'Duplicate', icon: 'copy', run: () => duplicate(entry) },
      removeMenuItem(kind, entry),
    ],
  };
}
