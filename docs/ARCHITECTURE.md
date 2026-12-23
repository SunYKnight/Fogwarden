# Architecture

Companion to `PLAN.md` (goals, milestones). This file describes how the code is organised and the contracts
between modules.

## Units and coordinates

- All lengths are **feet**. One grid square = `map.grid.feetPerSquare` (5).
- Map plane points (`Vec2`): `x` east, `y` south, origin at the map's north-west corner.
- Three.js world: X east, **Y up**, Z south. `Vec2 {x, y}` at height `h` is world `(x, h, y)`.
- `MapPoint` = `{x, y, elevationFt}`; `elevationFt` is absolute (not above terrain).
- Terrain heights are absolute feet in a `HeightField` (`src/core/terrain/heightfield.ts`), sampled every
  `feetPerSquare / samplesPerSquare` feet, row-major (rows = south, columns = east).

## Layers of the code

| Folder        | Rule                                                                                                        |
| ------------- | ----------------------------------------------------------------------------------------------------------- |
| `src/core`    | Pure TypeScript. No DOM, React or three.js imports. Schemas, rules, geometry, parsers. Unit-tested in node. |
| `src/data`    | Storage abstraction + `Repository` (load/save/list documents, migrations).                                  |
| `src/state`   | Zustand stores: `appStore`, `editorStore`, `encounterStore`, `libraryStore`, `autosave`.                    |
| `src/render`  | three.js / react-three-fiber. `MapView` + layers. May import core and state.                                |
| `src/editor`  | Map editor tools (`EditorTool`), selection panels.                                                          |
| `src/sync`    | DM → player protocol and transports.                                                                        |
| `src/ui`      | React pages and components.                                                                                 |
| `src/workers` | Web workers (visibility).                                                                                   |
| `src-tauri`   | Rust shell: storage and version history commands, LAN server, relay deployment (SSH).                       |
| `tools`       | Node CLI scripts (run with `pnpm tsx tools/<script>.ts`).                                                   |
| `content`     | Shipped, read-only content packs in `content/packs/` (SRD 5.1 area templates, CC0 models, the sample map).  |

## Documents and storage

- Schemas: `src/core/model/*` (zod). Every document has `{schema, version, id, name, createdAt, updatedAt}`.
  Bumping a schema version requires one migration step in `src/data/migrations.ts`: a pure function, or `LAYOUT`
  when data moved into other files (`src/data/layoutMigration.ts` converts those once per data root).
  In-memory documents keep terrain heights and fog bitsets as base64 (`mapSchema`, `encounterSchema`, also the
  sync payload); the files hold them as PNGs (`mapFileSchema`, `encounterFileSchema`, `campaignFileSchema`).
- Factories: `src/core/model/factories.ts` (`createMap`, `createCreature`, `createEncounter`, ...).
- `Repository` (`src/data/repository.ts`): `list(kind)`, `load(kind, ref)`, `save(kind, doc, pack?)` (My content
  unless an imported pack is named; stamps `updatedAt`), `store*` (write as given; migration), `remove` (My content),
  `duplicateMap`, `importMapAsset`, `importMapModel`, `importCreaturePicture`, `storeCreaturePictures`, campaigns/encounters,
  settings. Library documents come from content packs (see "Content packs" below). File formats: see "Data
  formats" below.
- New document ids: factories give a ULID placeholder; every create path (new, duplicate, import, first save of a
  new creature) takes `newLibraryId(kind, name)`, `newCampaignId(name)` or `newEncounterId(campaignId, name)`
  instead. They apply `freeDocumentId` (`src/core/import/ids.ts`: slug cut to 60 characters, fallback for an empty
  slug, `-2`, `-3` … while the folder has that id in any case or it is a Windows device name such as `con`) to the
  folder listing; library ids also skip ids of every installed pack and picture file names. Renames keep the id.
  Existing ULID documents keep theirs: encounters (campaign, map, creature refs) and settings refer to them.
- `Storage` (`src/data/storage.ts`): area `'data'` (user data root) or `'content'` (shipped). Implementations:
  `TauriStorage` (desktop), `BrowserStorage` (IndexedDB, dev in a browser), `MemoryStorage` (tests),
  `NodeStorage` (`tools/nodeStorage.ts`, CLI tools; same path rules, atomic writes and version history as the Rust
  side: it refuses writes and removes in `history/` and leaves `history` out of data root listings).
  `readBytes` (Rust `storage_read_bytes`, raw IPC response) reads PNG blobs.
- Desktop storage and history commands are `#[tauri::command(async)]`, so file work never blocks the windows. A data
  write goes to a unique temp file (`<name>.<pid>-<n>.tmp`), `sync_all`, then the rename, so a power loss leaves the
  old or the new file, never an empty one. `storage_set_data_root` and `storage_copy_data_root` take
  picked folders (or one left this session) that do not contain the secrets file; the copy copies
  `history/` with `history::copy_history` (objects once, dated files hard-linked). A `bootstrap.json` naming a
  missing folder, or one that does not parse, makes that session use the app data folder with a native warning
  dialog; the file stays, so the next start tries the chosen folder again.
- Command permissions: `src-tauri/build.rs` lists every app command in `AppManifest::commands`, so each needs an
  `allow-*` grant. `capabilities/default.json` (DM and player window): `core:default`, `core:window:allow-close` and
  the read-only storage commands (`storage_roots`, `_read_text`, `_read_bytes`, `_list`, `_exists`, `_asset_path`).
  `capabilities/dm.json`: every other command, player window placement, `core:window:allow-destroy`, dialogs, updater
  and restart. The monitor number windows (`identify-*`) get no commands. A new command goes into `build.rs` and a
  capability.
- Version history (`src-tauri/src/history.rs`, desktop only): every data area write (`storage_write_text`/
  `_bytes`, `_import_file`, `_copy` file by file, all atomic) first calls `history::keep`:
  unless `history/<YYYY-MM-DD>/<path>` (local date) exists or the new bytes equal the old ones, the current file's
  content goes once into `history/.objects/<sha256>` and the dated path becomes a hard link to it (a copy where the
  file system has no hard links). `storage_remove` keeps the files in a folder of its own,
  `history/<YYYY-MM-DD> <HH-MM-SS> before removal/`, as the day's folder may hold an earlier version already.
  Writes, removes and copies into `history/` are refused; `storage_list` of the data root leaves it out. Commands `history_list` (`{folders: [{name, files: [{path, bytes}]}], bytes}`, oldest first,
  size counting each file identity once via volume + file index / device + inode), `history_prune` (`appStore.init`
  on every start and root switch: folders older than 30 days, then the oldest before today while above 2 GiB, then
  objects no folder links to), `history_clean(olderThanDays)`, `history_restore(files: [{folder, path}])` (keeps the
  replaced file like a write and in `history/<YYYY-MM-DD> <HH-MM-SS> before restore/`, so restores are undoable even
  after earlier changes that day), `history_open_folder`. `src/data/history.ts`: `documentOf(path)` maps a data path
  to its document (kind, id, own file; a map's pictures and terrain belong to the map; rules built from
  `KIND_LAYOUTS` and the file name constants of `repository.ts` and `campaignFiles.ts`), `historyDocuments(folder)`,
  `restorePlan(listing, folder, key)` (per file of the document the version of the first folder from `folder` on,
  i.e. the document as it was before that folder's changes), `historyDocumentName`. UI: `HistorySection`
  (Settings > Data). `BrowserStorage` keeps no history.
- Creature pictures are files named after the creature id next to its text file (`<id>.<png|jpg|jpeg|webp>`,
  `<id>.token.<ext>`); they resolve by pack precedence like documents, so a picture in My content's
  `library/creatures/` pictures a pack's creature without a user copy. Token picture precedence `resolveTokenAsset`:
  combatant token > creature token > creature image; `creaturePortrait` (compendium) prefers the image.
  `combatantToken`/`useCombatantToken` (`libraryStore.ts`) resolve live, so new pictures reach running encounters.
  Desktop-only file access outside the roots: `listFolder(path)`, `importFile(path, to)`, `readFileText(path)`,
  `readFileBytes(path)`, `isFile(path)` (`tauriStorage.ts`, Rust `storage_list_folder`/`_import_file`/
  `_read_file_text`/`_read_file_bytes`/`_is_file`). `Grants` (`src-tauri/src/grants.rs`) refuses every path but what
  a native dialog returned (or the user dropped) this session and anything below it, folders kept with
  `rememberFolder(path)` (`remembered-folders.json` beside the secrets; the Dungeon Alchemist model folder),
  `Documents/5e Character Builder`, and the exact names of Steam's `libraryfolders.vdf` and Dungeon Alchemist's two
  database files. It hears of picks from the asset scope, which the dialog plugin extends in Rust.
- Assets are `AssetRef {area, path}`; display them with `repository.storage.assetUrl(ref)` or `<AssetImage>`.
- PNG: `src/core/png.ts` (`encodePng`/`decodePng`/`readPngSize`, dependency-free, `CompressionStream` deflate,
  every color type and bit depth, Adam7), `src/core/terrain/heightmap.ts`, `src/core/vision/fogMask.ts`.

## Data formats

Every file in a data root is meant to be read and edited with a text editor or an image viewer. JSON is
pretty-printed (2 spaces, schema key order, trailing newline), so an unchanged document saves byte for byte the same.
Packs (`content/packs/<id>/`, `<data root>/packs/<id>/`) use the same folders as `library/` plus `pack.json`.

```text
<data root>/
  settings.json
  library/
    creatures/<id>.txt                 stat block text with a header
    creatures/<id>.png|jpg|jpeg|webp   picture (also for pack creatures)
    creatures/<id>.token.<ext>         token picture
    creatures/<id>.sheet.json          full sheet of a player character
    markers/<id>.json                  area template
    maps/<id>/map.json                 map without heights
    maps/<id>/terrain.png              16-bit grayscale heightmap
    maps/<id>/assets/                  battlemap image, textures, sounds
    maps/<id>/assets/models/<model>/   one .glb/.gltf prop model with its files
    dungeon-alchemist-objects.json     model per Dungeon Alchemist object kind
    dungeon-alchemist-models/<model>/  models picked for those kinds, with their files
    tables/<id>.txt                    random table (one entry per line)
    items/<id>.md                      item (header + Markdown description)
    spells/<id>.md                     spell (header + Markdown description)
    portraits/<name>.<png|jpg|webp>    picture library (picked for creatures and player characters)
    sounds/sounds.json                 moods (playlists) and sound board, file names relative to sounds/
    sounds/<file>.<mp3|ogg|wav|m4a>    imported music and effects
  packs/<id>/
    pack.json                          {id, name, version, author, license, description, url}
    creatures/ markers/ maps/ tables/ items/ spells/ portraits/ sounds/ models/   as in library/
  campaigns/<id>/
    campaign.json
    notes.md                           campaign notes (Markdown)
    encounters/<id>/encounter.json
    encounters/<id>/fog/explored/<combatant id>.png   what that character has explored
    encounters/<id>/fog/revealed.png   cells the DM revealed
    encounters/<id>/fog/hidden.png     cells the DM hid
    handouts/<name>.<png|jpg|webp|mp4|webm|md|txt>   handouts the DM shows players
    journal/<date>-session-<n>.md      session journal entry (header + Markdown)
    people-and-places/<id>.md          person or place (header + Markdown)
    people-and-places/<id>.<ext>       its picture (named in the header)
    quests/<id>.md                     quest (header + Markdown)
    calendar.json                      in-game calendar
    players/<view>/uploads/<id>.<png|jpg|webp>   pictures the DM accepted from that player view
    players/<view>/notes.md            that player's own notes (Markdown; the DM reads them)
    players/<view>/sheet.json          what that player changed on their sheet (hit dice, items, coins) and
                                       where the character stands between encounters (HP, slots, death saves)
    players/<view>/pending.json        that player's sheet edits waiting for the DM ('approve' mode)
  history/<YYYY-MM-DD>/<path>          earlier version of <path> (version history, see Documents and storage)
  history/.objects/<sha256>            its content, stored once
```

- **Sounds** (`sounds/sounds.json` in My content and in every pack, `soundLibraryFileSchema`):
  `{schema: "sounds", version: 1, moods: [{id, name, tracks: [file]}], effects: [{id, name, file, volume}]}`;
  files are relative to that `sounds/` folder. Moods with the same id join their tracks across packs; the default
  moods (exploration, tavern, combat, boss) always exist. Sound region loops and video battlemaps are files in
  the map's `assets/` folder. A folder whose file cannot be read is reported and left out.
  Architecture: "Sound and atmosphere" below.
- File names are ids: renaming `goblin-boss.txt` renames the creature's id (encounters and overrides refer to ids).
- **Creature** (`src/core/import/creatureFile.ts`: `formatCreatureFile`, `parseCreatureFile`, `formatStatBlock`):
  an optional header between `---` lines, then the stat block in the layout `parseStatBlock` reads. Header lines
  are `key: value` with creature field names (case-insensitive): text plain (a multi-line value such as `notes`
  as an indented block under `notes:`), `tags` as a comma list, other values as JSON. The header holds `createdAt`
  and `updatedAt` plus only what the stat block cannot carry (`kind`, `level` of a player character, `source`,
  `license`, `tags`, `notes`, values the block would read back differently); header values win over the block. A
  player character's `level` becomes its combatant's level when added. Unknown or duplicate keys are errors
  naming the line. With a header the block is read exactly (indented lines continue an entry, a bracketed line
  under an action holds attack data its text does not imply); without one, any pasted stat block loads tolerantly
  as a monster. `parseCreatureFile(formatCreatureFile(c))` reproduces every D&D 5e API monster of the fixture
  `src/core/import/fixtures/dnd5e-api-monsters.json` exactly and the text byte for byte (`creatureFile.test.ts`).

  ```text
  ---
  source: SRD 5.1
  license: CC-BY-4.0
  createdAt: 2023-01-27T00:00:00.000Z
  updatedAt: 2023-01-27T00:00:00.000Z
  ---
  Goblin
  Small humanoid (goblinoid), neutral evil

  Armor Class 15 (leather armor, shield)
  Hit Points 7 (2d6)
  Speed 30 ft.
  ...
  ```

- **Character sheet** (`creatures/<id>.sheet.json` beside a player character's stat block, `characterSheetSchema`
  in `src/core/model/character.ts`, schema `character-sheet` v1): `{schema, version, race, classes, background,
proficiencyBonus, abilities, savingThrows: {<ability>: {proficient, bonus}}, skills: {<skill>: {proficiency,
bonus}}, features: [{name, source, text}], spellcasting: [{source, ability, saveDc, attackBonus}], spells: [{name,
level, status, source, spell}], inventory: [{name, item, quantity, equipped, attuned}], currency: {cp, sp, ep, gp,
pp}, personality: {traits, ideals, bonds, flaws}, appearance: {age, height, weight, eyes, skin, hair}, backstory}`.
  `proficiency` is `none`, `proficient` or `expertise`, `status` `known`, `prepared` or `always-prepared`; bonuses
  are totals as rolled; `spell` and `item` are library ids or null; feature texts and the backstory are Markdown.
  The file name is the creature id, so the file holds no id, name or time stamps. Sheets resolve by pack
  precedence like pictures (`repository.characterSheets()`, loaded with the creature listing into
  `useLibraryStore.characterSheets`), belong to the creature in version history, campaign archives and deletes,
  and the layout migration skips them. A character without one gets `sheetFromCreature`
  (`src/core/rules/characterSheet.ts`: scores, saves and skills from the stat block, expertise where a skill bonus
  holds the proficiency bonus twice, traits as features).
- **Area template** (`library/markers/<id>.json`): `{schema: "marker", version, id, name, createdAt, updatedAt,
shape, sizeFt, widthFt, heightFt, color, opacity, notes, save?}`; the optional `save` is `{ability, dc, damage,
damageType, halfOnSuccess}` (`damage` a dice formula rolled once for all targets) and is copied into placed markers.
- **Map** (`map.json`, schema `map` v4): the map document with `terrain.heightmap` instead of the heights:
  `"heightmap": { "file": "terrain.png", "baseFt": -3, "feetPerUnit": 0.0078125 }`. Pixel value `v` (0..65535) of
  `terrain.png` is the height `baseFt + v * feetPerUnit` feet. `heightmap.pending?` is the base64 PNG while a save has
  yet to write it to `terrain.png`, and then counts instead: `storeMap` replaces heights by writing `map.json` with
  it (the commit), `terrain.png`, then `map.json` without it. The image has `squaresX * samplesPerSquare + 1`
  columns (east) and `squaresY * samplesPerSquare + 1` rows (south), north-west corner first. `feetPerUnit` is the
  coarsest power of two the heights lie on, at most 2^-16 ft for small ranges, so saving moves a height by at most
  half a step (whole and half feet stay exact) and a reloaded map saves the same image again. 8-bit and RGB edits load
  too (8-bit value × 257, first channel). v3 → v4 turns `occludesSight` and `blocksMovement` off for plants
  (`isPlant`).
- **Campaign** (`campaign.json`, schema `campaign` v4): `{schema, version, id, name, createdAt, updatedAt,
party: [{id, creature: DocRef, player}], playerFeatures: {uploads, sheets, chat, sharedRolls, playerNotes,
sheetEdits}}`; notes in `notes.md` (missing file = no notes). `sheetEdits` is `off`, `auto` or `approve`, the others
  are booleans. Party members are library creatures (kind player) referenced by `DocRef` plus the player's name;
  v2 → v3 adds `party: []`, v3 → v4 `playerFeatures` with everything off.
- **Player files** (`campaigns/<id>/players/<view>/`, `<view>` the party member id): `notes.md` (the player's
  notes, missing file = none), `sheet.json` (schema `player-sheet` v2, `playerSheetSchema`: `{schema, version,
hitDiceUsed, inventory: {<index>: {name, quantity, equipped}}, currency: {cp?, …}, session: {hp, tempHp,
slotsUsed: {<level>: n}, deathSaves: {successes, failures, stable}} | null}`; missing file = `emptyPlayerSheet()`, missing
  `session` = null) and `pending.json` (schema `player-pending` v1, `playerPendingSchema`: `{schema, version,
edits: [{id, edit, text, before}]}`, the edits waiting for the DM, oldest first, `edit` a `sheetEditSchema` value;
  missing file = none). Inventory keys are indexes into the character sheet's `inventory`; an entry applies only
  while that item still has the stored name (`applySheetOverlay`), so a re-imported sheet never gets a wrong count.
  `session` is where the character stands between encounters (`characterSessionSchema`; null = rested, full hit
  points). The queue has its own file: it holds requests, not accepted values, and `sheet.json` is laid over the
  published sheet, which must never show them. `Repository.loadPlayerNotes`/`storePlayerNotes`/
  `loadPlayerSheet`/`storePlayerSheet`/`loadPlayerPending`/`storePlayerPending`.
- **Journal, people and places, quests** (`src/core/campaign/journal.ts`, `people.ts`, `quests.ts`): Markdown with
  an optional header between `---` lines (`src/core/frontMatter.ts`: one `key: value` per line, lists comma
  separated, unknown or duplicate keys are errors naming the line). Journal keys `title`, `session`, `date`
  (`YYYY-MM-DD`), `encounters` (ids); people and places `name`, `kind` (`person`/`place`), `picture` (file name in
  the same folder), `tags`, `encounters`; quests `name`, `status` (`open`/`done`/`failed`); all with `createdAt`
  and `updatedAt`. A missing header reads as defaults (name = id, status open).
- **Calendar** (`calendar.json`, `calendarSchema` in `src/core/campaign/calendar.ts`, schema `calendar` v1):
  `{schema, version, yearLabel, months: [{name, days}], now: {year, month, day, hour, minute}, events: [{id, at,
title, notes}]}`; months and days count from 1, days have 24 hours, years are the sum of the months.
- **Random table** (`library/tables/<id>.txt`, `src/core/tables.ts`): optional header (`name`, `dice`,
  `createdAt`, `updatedAt`), then one entry per line; `#` lines are comments. `3: text` weighs 3, plain lines 1. A
  `dice` header, any `a-b:` range or the numbers 1, 2, 3 … on every line make a dice table: ranges must follow each
  other without gaps, `00` is 100, without `dice` it rolls `1d<highest>` and must start at 1.
- **Item** (`library/items/<id>.md`, `src/core/items.ts`): header `name`, `type`, `rarity` (empty for mundane
  items), `attunement` (empty, `yes` or the condition such as `by a spellcaster`), `cost`, `weight`, `source`,
  `createdAt`, `updatedAt`, then the description in Markdown.
- **Spell** (`library/spells/<id>.md`, `src/core/spells.ts`): header `name`, `level` (0 = cantrip, to 9), `school`,
  `castingTime`, `range`, `components` (`V, S, M (…)`), `duration`, `ritual` (`yes`/`no`), `classes` (comma list),
  `source`, `createdAt`, `updatedAt`, then the description in Markdown. Items and spells use `frontMatter.ts` like
  the campaign files.
- **Portraits** (`portraits/` in My content or a pack): PNG, JPEG or WebP files offered by the picture library
  (`repository.listPortraits()`); picking one for a creature copies it to the creature's picture name on save.
- **Encounter** (`encounter.json`, schema `encounter` v10): combatants, markers, door states, log, `chat` (v8, see
  Player devices), notes, `turnStart` (where the current combatant began its turn; v7),
  `playersMoveTokens` (players may drag their own token) and `fog.cellsPerSquare`. Since v5 every combatant has
  `level` (player characters, else null), `effects` (`{id, name, condition, expires: {round, turnOf, at:
"start"|"end"} | null}`), `concentrating`, `deathSaves` (`{successes, failures, stable}`; both counts 0 while stable), `resources` (spent ones:
  `legendaryUsed`, `recharging` names, `slotsUsed` by slot level, `dailyUsed` by name) and `light` (`{name, brightFt,
dimFt, color}` or null); log kinds `xp`, `loot` and `death` mark End combat and deaths. Fog masks are 1-bit
  grayscale PNGs with one pixel per fog cell (`squaresX *
cellsPerSquare` × `squaresY * cellsPerSquare`), white = set. Paint white into `fog/revealed.png` to reveal cells.
  Masks of another size than the map's fog grid (map resized) read as empty. While the map cannot be loaded, saves
  leave the mask files alone; in memory `fog.unread` marks an encounter loaded in that state, and
  `refreshPlayMap` reads its fog when the map returns. `partyMemberId?` names the party member
  a combatant was spawned from; such a combatant's `id` is the member's id (`addParty(encounter, members)` in
  `encounterActions.ts`, Add combatants > Add party), so its player view, link token, `settings.playerWindow.view`
  and fog key (`fog.exploredBy`, `fog/explored/<id>.png`) are the same in every encounter of the campaign. Absent
  for everyone else; no encounter schema bump (optional field).
- **Settings** (`settings.json`, schema `settings` v16, `settingsFileSchema`): UI and server preferences, no secrets.
- **Secrets** (`secretsSchema`, one set per computer, unchanged by a data folder switch): `dmKey` (authenticates the
  app at the internet relay as DM) and `linkSecret` (all player links and the DM link are derived from it; changing
  it invalidates every link). In memory they are `Settings.remote.dmKey` and `Settings.playerLinks.secret`. They live
  behind `Storage.secrets`: desktop `secrets.json` beside `bootstrap.json`, or in `<app id>.private/` where that
  folder is the default data root (Windows, macOS), mode 0600 on Unix, commands `secrets_read`/`secrets_write` for
  the DM window only; browser `localStorage`; `NodeStorage` `<data root>.secrets.json`; null for players and the
  remote DM. `Repository.loadSettings` moves secrets out of a settings file older than v16; if the DM link was ever
  in use it drops the link secret and leaves `secretsNotice` for `appStore.init` to show. `saveSettings` refuses
  while the secrets cannot be read. Rust strips them from every write and restore of `settings.json`
  (`secrets::without_secrets`). The player window uses `readSettings`, which has no secrets.
- **Dungeon Alchemist object choices** (`library/dungeon-alchemist-objects.json`, `damObjectChoicesSchema`):
  `{schema: "dungeon-alchemist-objects", version: 1, modelFolder, gameFolder, objects: {<block id>: {name, model,
unitFt, rotationDeg}}}`; `gameFolder` is the Dungeon Alchemist install the DM located (null finds Steam installs),
  `model` is an `AssetRef` (null skips the kind), `unitFt` feet per model unit (5 for models made for Dungeon
  Alchemist, where one unit is one square), `rotationDeg` is added clockwise.
- **Migration** (`migrateDataRoot`, run by `appStore.init` on every start and data root switch, a no-op once
  converted): creature `.json` → `.txt` plus pictures from `library/creatures/assets/` and `library/portraits.json`
  (portrait index, removed) under the convention names; map heights → `terrain.png`; encounter `.json` → encounter
  folder with fog masks (combatant tokens pointing at moved pictures follow them); campaign notes → `notes.md`. Each
  document is written in the new layout, read back and compared with the old one (heights within half a heightmap
  step); only then is the old file replaced or deleted. A failing document keeps its old file and is listed as
  "Kept in the old format: …" in the load problems; old pictures stay until all documents converted. An applied
  entry leaves the portrait index at once, and one whose creature has pictures by name is dropped. Maps and
  campaigns are checked by version on every start, so a conversion cut short before its last
  write (the old JSON) is redone.
- **Pack migration** (`migrateToPacks`, `src/data/packMigration.ts`, after `migrateDataRoot`, only while
  `settings.json` is older than v7 or missing): asset references to shipped files (`content:creatures/…`,
  `markers/`, `maps/`, `models/cc0/`) are rewritten in maps, encounters and `dungeon-alchemist-objects.json` (any
  `{area, path}` object in the JSON). Rewritten documents are read back and restored on a mismatch; any problem is
  listed as "Not moved into packs yet: …" and leaves the settings version, so the next start tries again. Success
  saves the settings as v7.

## Content packs

- A pack is a folder `packs/<id>/` with `pack.json` (`packManifestSchema`: `id`, `name`, `version`, `author`,
  `license`, `description`, `url`) and the library folders. Shipped packs are in the content root
  (`content/packs/srd` (five area templates), `cc0-models`, `sample-map`), imported ones in the data root; the data
  root's `library/` is "My content" (`MY_CONTENT`), always on and first. `src/data/packs.ts`: `LibrarySource {pack,
area, root}`, `MY_CONTENT_SOURCE`, `packSource`, `writableSource`, `orderPacks`, `mapAssetRefs`/`remapJsonAssets`.
- Precedence: My content, then `settings.packs.order` (settings v7), then packs the order does not name (imported
  before shipped, by id); `settings.packs.disabled` hides packs and `settings.packs.hiddenKinds` (v12) single kinds
  of a pack: `packShowsKind(id, kind, settings)` (`data/packs.ts`); `Repository.kindSources(kind)` splits packs into
  `shown` and `held`, and `list`, `load`, `sourceOf` and creature pictures use `shown`; `listing.unavailable[]`
  carries `hidden`, and the inspector/Party tab name the holding pack (`useHeldPackOf`). Name duplicates are only a
  list concern: `libraryStore.withDuplicates()` adds `listed` (entries minus same-name entries of lower packs while
  `settings.packs.hideDuplicates`; `slug` names; My content never hidden; player characters only against player
  characters) and `duplicates[] {id, pack, by}`; lists read `listed`, lookups by id keep reading `entries`.
  `repository.installedPacks()` (all, with
  `enabled`), `librarySources()` (enabled, in order), `listPacks()` (manifest, counts per kind and 3D models,
  problems such as a user folder with a built-in pack's id). The repository takes the pack settings from
  `loadSettings`/`saveSettings`.
- Kinds (`LibraryKind`: creature, marker, map, table, item, spell) are laid out by `KIND_LAYOUTS` (`dir`, file
  suffix, folder, fallback id) and read/written by one codec each (`textCodec` for one text file per document). A
  new kind adds its `LibraryKind`, `LibraryDocs` type, layout and codec. `list(kind)` returns the winner per id
  (`entry.pack`, `entry.overrides`: packs it hides), `shadowed` (`{id, pack, by}`) and `unavailable` (ids only a
  disabled pack holds). `load(kind, ref)` resolves `ref.id` by precedence (`ref.area` only records where it was);
  an id only a disabled pack holds throws naming that pack. Encounters keep working from their combatants' own
  HP/AC/conditions; the inspector says which disabled or hiding pack holds the stat block (`useHeldPackOf`), a map
  in a disabled pack is reported on opening, and its grid still sizes the fog so saving never drops fog.
- Packs are read-only in the app: saving a pack's document writes My content (the user copy that overrides it).
  Imports may write into a user pack: `ensurePack(manifest)` then `save(kind, doc, packId)`,
  `importCreaturePicture(…, packId)`, `importMapAsset(…, packId)` (`import-statblocks.ts --pack <id>`).
- Asset references inside a pack name its own files as `packs/<id>/…`. `src/data/packArchive.ts`: `exportPack`
  (zip with `pack.json` at the top; references into the exported root become `data:packs/<id>/…`; My content
  exports as `my-content-<date>`), `readPackZip`/`packFilesOf` (`pack.json` at the top or in the single top
  folder), `installPack` (staging folder `packs/<id>.importing`, every file read back and compared, then the old
  version replaced; the staging folder stays when swapping in fails, as the only complete copy, and the next import
  clears it; `PackExistsError` asks before replacing; built-in ids refused), `removePack`. ZIP: `src/core/zip.ts`
  (dependency-free, stored/deflate via `CompressionStream('deflate-raw')`, CRC-32 checked, unsafe names and names
  with `:` refused, each entry inflated only up to its stated size, overlapping entries and archives over 2 GiB
  unpacked refused, no ZIP64). LAN and relay serve pack pictures and models like any asset; `pack.json`, stat block
  text and `terrain.png` are documents and never served.
- UI: Settings > Content (`PackLibrary`, `PackActions` in `PackLibrary.tsx`): rows in precedence order (drag or
  Alt+Up/Down to reorder), name, version, author, license, counts (also portraits), "n overridden by …", enable
  switch, Export, Remove (imported packs, confirmed); header actions Import from Aurora Builder… and Import folder…
  (desktop), Import pack… (.zip).
  `OriginBadge` names an entry's pack. Compendium tabs Items and Spells (`ItemSpellLibrary.tsx`): search, filters
  (item type and rarity; spell level, school and class; source book for both), rows with the source book (the
  pack shows in the preview), at most 300 rows at once, preview with the facts and the
  Markdown description. `PictureLibraryDialog` (creature editor Image/Token "Library…", Add combatants' hand-typed
  player character) shows `repository.listPortraits()` as thumbnails. Compendium tab Players (`PlayerLibrary.tsx`,
  `PlayerActions`): library creatures of kind player with `characterSummary` (level, subtype as race, tags but
  `aurora` as class, AC, HP) and their campaigns' parties; edit/duplicate/delete via
  `useCreatureActions`/`CreaturePreview` shared with `CreatureLibrary` (which hides kind player). Route
  `creature-editor` takes `kind` for new creatures (New player character); the editor's Close goes back to the tab
  of the creature's kind. Campaign tab Party (`src/ui/campaign/PartyTab.tsx`): members with picture, summary,
  editable player name, remove; Add characters… picker; Import from Aurora…
- Campaign archives (`src/data/campaignArchive.ts`, `<campaign id>.fogwarden-campaign.zip`) mirror the data root:
  `fogwarden-campaign.json` (`manifestSchema`: `format` 1, `app`, `exportedAt`, `campaign {id, name}`,
  `library [{kind: creature|marker|map, id, files}]`, `assets`, `packs [{id, name}]`), `campaigns/<id>/…` (whole
  folder), `library/…` (My content maps, creatures with pictures and area templates its encounters use) and other
  data files its JSON or bundled maps refer to. `exportCampaign(repository, campaignId, now)` bundles a document when
  My content holds it, else lists its pack; it also bundles the My content creatures of `campaign.json`'s party and
  names the packs holding the others. `readCampaignZip` validates the manifest with zod and the file layout; ids
  must be names Windows keeps as written (no `<>:"|?*`, control characters, trailing dot or space, device names).
  `importCampaign(repository, archive, 'fail' | 'replace' | 'copy')`: `CampaignExistsError` for `'fail'`; a copy is
  `Name (2)`… under `newCampaignId`; documents identical to My content's are shared, others whose id is taken get
  `newLibraryId(kind, id)` and the references follow (party `creature` refs too); assets keep their path when free
  or identical, else go to `campaigns/<id>/imported-assets/<path>`; staged in `campaigns.importing/<id>`, read back,
  then swapped in (the staging folder stays when swapping in fails and the next import clears it); the result names
  `missingPacks`. UI (`src/ui/campaign/campaignArchiveUi.ts`): campaign page
  Export…, campaign card context menu Export…, Campaigns header Import campaign…, Home Import…/drop (`.zip`),
  commands `campaign:import` and `campaign:export`; Replace campaign / Import as copy via `choiceDialog` (kit).
  Sound moods are not bundled.

## Rules and imports

- `src/core/rules`: `dice.ts` (`parseDice`, `rollDice` with seeded rng and advantage, `averageDice`),
  `abilities.ts` (modifiers, proficiency/XP by CR, `formatCr`), `distance.ts` (`gridDistanceFt`, 5-5-5 / 5-10-5),
  `movement.ts` (`moveCostFt`: a step costs double with any footprint square on difficult terrain), `obstacles.ts`
  (`moveObstacle`: first wall, shut opening or prop on the straight way of the footprint's centre),
  `templates.ts` (`areaCells`: squares at least half covered; `areaOutline`; 0° = east, 90° = south),
  `space.ts` (`CREATURE_SPACE_FT`, token `footprintCells`), `difficulty.ts` (DMG 2014 `partyThresholds`,
  `xpMultiplier` by monster count and party size, `encounterDifficulty`, `splitXp`), `areaEffects.ts`
  (`combatantsInArea`: any footprint square in `areaCells`; `saveBonus`; `damageResponse` from plain resistance,
  immunity and vulnerability entries, qualified weapon entries ignored; `areaDamage`: save first, then resistance),
  `resources.ts` (`creatureResources`: legendary count from the intro, `(Recharge 5-6)` and rest recharges,
  `(3/Day)` features, slots from "1st level (4 slots)", innate `N/day [each]` lists, lair flag).
- `src/core/import/statblock.ts`: `parseStatBlock(text, meta)` reads raw stat block text and throws
  `StatBlockError` naming the failing line. Imported documents get readable stable ids (`slugId`), so re-imports
  overwrite. `src/core/imageSize.ts` reads PNG/JPEG pixel sizes from the header.
- `src/core/import/portraitMatch.ts`: `matchPortraits(fileNames, creatures)` pairs picture files with creatures by
  `portraitKey` (slug without extension and `source--` prefixes): id beats name beats family name ("Werewolf, Human
  Form" → "werewolf"); a file fits all creatures sharing the key, the first sorted file wins per creature.
  UI: `AttachPortraitsDialog` (Compendium header) previews, then copies each file to `library/creatures/<id>.<ext>`.
- Aurora Builder (`src/core/xml.ts`: dependency-free XML reader; `src/core/import/aurora.ts`,
  `auroraMarkdown.ts`, `auroraCharacter.ts`; `src/data/auroraImport.ts`): `indexAuroraElements` reads the element
  files of `custom/**/*.xml` by Aurora id; `auroraItem` (types Item, Weapon, Armor, Magic Item: type from the
  `type` setter or category, weapon category and armor group from internal supports, damage/properties/AC as a
  first description line, rarity title-cased, attunement with its condition) and `auroraSpell` map them;
  `auroraMarkdown` turns description markup (`p`, `h1`-`h6`, lists, tables, `b`/`i`, sidebars as quotes,
  `div class="reference"` as "See _name_.") into Markdown. Ids are the Aurora id as a slug
  (`ID_PHB_SPELL_AID` → `phb-spell-aid`), characters' the file name (`Varis_6.dnd5e` → `varis-6`), so re-imports
  overwrite. `auroraCharacter(text, fileName, index)`: `.dnd5e` files hold the build, not the sheet, so it collects
  the ids of the chosen elements and the equipped items and evaluates their `<stat>` rules like Aurora (sum per
  name, highest per `bonus` group, `level`, `requirements` and `equipped` conditions, values referring to other
  stats); Aurora's built-ins are applied directly (ability score improvements `ID_INTERNAL_ASI_*`, save and skill
  proficiency and expertise ids, darkvision ids, proficiency bonus, armor: light full Dex, medium at most +2,
  heavy none, `ac:calculation` alternatives, shield, `ac:misc`). Hit points: first level die in full, then the
  average (Aurora option) or Aurora's stored rolls (`rndhp`), plus Con and `hp` stats. The result is a creature of
  kind `player` with `level`, attacks as actions, spellcasting as a trait with slots, the portrait file name and
  the embedded portrait, plus its sheet (`auroraSheet`, `src/core/import/auroraSheet.ts`: every save and skill with
  its proficiency, features, racial traits and feats in build order with the race, class or background they were
  chosen under as source and without those Aurora keeps off its sheet (`<sheet display="false">`), spellcasting
  per class with the cantrips and the marked spells, equipment with quantity, equipped and attuned, coins, and the
  player's texts from the build's `input` and `appearance`). Checked against Aurora's own sheets of four characters
  (AC, HP, speed, scores, saves, skills, passive Perception equal). `planAuroraImport(source, folder)` reads
  everything without writing (problems per unreadable file); `runAuroraImport(plan, parts, source, repository,
onProgress)` writes the ticked `AuroraParts` {characters, items, spells, portraits} into the pack `aurora-builder`
  (`AURORA_PACK`, license "see source books"): portraits (all with `portraits`, else only those the imported
  characters reference), items, spells, characters with their sheets and their `.dnd5e` text (`<id>.dnd5e`, read
  back by `Repository.characterBuild` for level-ups; portrait from the folder by file name, else the embedded one),
  then deletes the files of the ticked parts the import did not write; unticked parts keep their files.
  `auroraBooks(docs)` lists source books. `readAuroraElements` indexes element files and adds Aurora's built-ins
  (`addAuroraBuiltins`, `src/core/import/auroraBuiltins.ts`: `ID_INTERNAL_ASI_*`, sizes, alignments, the
  `Improvement Option,<Class>,<level>` choices `ID_INTERNAL_CLASS_FEATURE_{ASI,FEAT}_<level>_<CLASS>`, a `Multiclass`
  element per class `<multiclass id>` with the class's rules and setters). Characters' hit points follow each level's
  class (`auroraLevelClasses`: a level with `class="<multiclass id>"` is of that class) with that class's die and
  its own `rndhp` rolls; `level:<class>` counts that class's levels.
  UI: `AuroraImportDialog` (Settings > Content, Compendium > Players, campaign Party tab, Add combatants > Player
  character > From Aurora…; folder dialog starting in `Documents/5e Character Builder`, counts preview, progress,
  report).
- Aurora character builder (`src/core/import/auroraBuilder.ts`, `auroraWriter.ts`; `src/data/auroraBuilder.ts`;
  `src/ui/library/AuroraBuilderDialog.tsx`): a build (`AuroraBuildInput`: name, base scores, class element id per
  level, choices, prepared spells, Aurora options, hit point rolls, equipment) expands like Aurora
  (`expandAuroraBuild`): from the level 1 selects Race, Class (from `classes[0]`), Background, Alignment, Deity and
  a `Multiclass (Level n)` select on the level a new class starts, each chosen element's `<rules>` apply: `grant`
  adds its element, `select` asks for `number` elements of its `type` whose supports match (`,` and, `||` or, `!`
  not; ids, supports names, spell level and school, `$(spellcasting:list)`/`$(spellcasting:slots)`), both from
  their `level` of the owning class (`requirements` attributes and elements' `<requirements>` decide, with
  `[stat:n]` checks against the stats). Options exclude elements already in the build (by name for spells, feats,
  languages and proficiencies); ability score improvements and `allow duplicate` elements repeat. Requirements
  depend on the build, so it walks again with the ids and `auroraStats` of the walk before until the ids settle (at
  most 5 walks). Choice keys follow the file's nesting (`L1/Class@1#1/<feature id>/<select name>@<level>#<slot>`),
  so `auroraBuildFromCharacter` reads Aurora's own files back to the same keys (checked on four real characters,
  multiclass ones included: same AC, HP and scores after a rewrite). `writeAuroraCharacter` writes the `.dnd5e`:
  display properties, abilities, the element tree (`registered` for chosen, `id` for granted elements,
  `requiredLevel`, `number`), equipment, attacks per equipped weapon (ability by finesse/ranged, proficiency by the
  weapon's or its category's proficiency id, `ranged:attack`/`melee:attack`), `<magic>` per spellcasting (DC and
  attack from ability, proficiency and `spellcasting:dc`/`:attack` stats, slots from `<name>:spellcasting:slots:<n>`
  or the multiclass table when two classes cast with slots, pact slots, cantrips, chosen, granted and prepared
  spells) and `<sum>`; an existing file keeps its other parts. `saveAuroraCharacter` writes it into My content with
  the stat block and sheet `auroraCharacter` computes from it, keeping the replaced creature's pictures.
- **D&D 5e API import** (`src/core/import/dnd5eApi.ts` pure conversion, `src/data/dnd5eApiImport.ts` I/O,
  `src/ui/library/DndApiImportDialog.tsx`): lists `/api/2014/{monsters,spells,magic-items,equipment}`, fetches
  each document (4 at a time; HTTP 429 waits 1 s and retries since CORS hides `Retry-After`) and writes it into the
  user pack `dnd5e-api` as it arrives. Monsters are rendered to stat block text and read back with `parseStatBlock`
  (`srdCreature`, cross-checked against the API's numbers); spells → `Spell` (`srdSpell`), spell
  `area_of_effect` → `MarkerTemplate` (`srdAreaTemplate`), magic items and equipment → `Item` (`srdMagicItem`,
  `srdEquipment`). Ids `srd-<index>`. Spells and their areas share one download. `importApiMonsters(repository,
indexes | 'all')` imports single monsters the pack lacks (sample campaign). Opened by `openDndApiImport()`
  (Compendium Creatures Import ▾, Items and Spells header and empty states, empty Creatures list, Add combatants
  with an empty library, first step `srdData`); `attachPortraitsFromApi()` fetches monster pictures alone.
- Map imports (`src/core/import`, all positions end in feet from the map's north-west corner):
  - `uvtt.ts` `parseUvtt(text, fileName)`: Universal VTT (`.dd2vtt`/`.df2vtt`/`.uvtt`). Squares minus
    `map_origin` × 5 ft; `pixels_per_grid` is the calibration; the base64 picture is sniffed (`sniffImage`: PNG,
    JPEG, WebP; Dungeon Alchemist writes JPEG). `line_of_sight` → full walls (10 ft, `FULL_WALL`),
    `objects_line_of_sight` → 6 ft sight-blocking walls (`SIGHT_OBJECT`, above medium eye height), portals →
    doors, not `closed` ones → windows (Dungeondraft's light-passing portals), lights: `range` squares is the full
    reach, half bright and half dim, ARGB colors. Ambient tint luminance → level (`lightLevelOfColor`);
    `baked_lighting` makes it one level lighter with a map note (`bakedLighting`).
  - `dungeonAlchemist.ts`: Foundry export folders. `collectDaMaps(fileNames)` pairs `<name>[_NN|-_NN].json` with
    the picture of the same name (webp > png > jpg), groups floors by name (" - Foundry_Export" dropped) and finds
    the `.dam` whose name starts the export's. `parseDaFloor(text, fileName)`: wall segments in scene pixels minus
    Foundry padding (`ceil(size * padding / grid) * grid`); `door` 1/2 = door/secret door with `ds` state;
    `sense` 1 → 10 ft wall, 2 (limited) → 3 ft sight-blocking wall, 0 → 3 ft railing; `move` 0 → passable;
    light radii in grid units (`dim` includes `bright`); `shiftX/Y` → grid offset; scene darkness → ambient,
    always treated as baked lighting. One map per floor (`daFloorName`: "<name> – Floor N").
  - `mapStructures.ts` `buildStructures(walls, portals)`: joins polylines of the same `WallProfile` where exactly
    two ends meet (closed when a chain returns to its start), drops colinear vertices (0.05 ft), turns portals whose
    ends lie on a source wall into openings there and every other portal into a wall piece that joins the walls at
    its ends (a door between two runs gives one wall); freestanding portals keep their own wall.
  - `damProject.ts` `parseDamProject(text, fileName)`: Dungeon Alchemist project files, readers per `Version`
    (`READERS`, 11 so far; others throw). One unit is one tile = one square = 5 ft (Dungeon Alchemist's custom
    model guide: 1 Blender meter is one square). `terrainLayers[0].terrain` is base64: int32 header `-1, 0, cols,
rows, count`, then `count` float32 heights in tiles, rows from the south edge, 8 samples per tile
    (`decodeDamTerrain`; the second layer repeats the first 0.1 tiles lower). Objects are the
    `buildingBlockInstances` that `objects[]` lists (walls, floors, pillars and openings have their own blocks):
    kind (`blockId`), center (tiles, y from the south), base `height`, `scale`, `rotation` (clockwise, missing =
    0). Only the ground level is read: the foundation that is its own base on layer 0 (`foundations[]`; layer -1
    is a cellar, layer 1 the floor above); parts on other foundations count as `otherLevelParts`. Buildings
    (`DamStructure`): `walls[].wall {p1, p2}` are tile-corner pieces one tile long; `wallOpenings[].wallPieceSection`
    `"x1 y1 x2 y2 level;offset;width"` is a run of `width` pieces from p1 towards p2 (offset 0 in every file seen);
    `rooms[].parts` are the floor tiles, outlined by `cellOutline` (`geometry/polygon.ts`, holes left out);
    `pillars[].position.positionInCm` are wall corners in cm (100 per tile; one entry per corner quadrant, read
    once). Floor = ground foundation height (0.2 tiles = 1 ft; the terrain under buildings lies at it), storey =
    height of the foundation above minus it (2.4 tiles = 12 ft), else 12 ft. `floors[].height` is no height (it
    counts up per tile) and is not read; door or window is not in the file (only the opening's model id).
    Exports add the same border around the project (4 squares in the default), so `damMargin` derives it from
    the map size; `damTerrainField` resamples onto the map's height grid, the border repeats the nearest edge.
    Dungeon Alchemist's meshes are never read.
  - `damStructures.ts` `withDamStructures(content, sources, project, grid)`: the picture is a perspective render
    from above the map centre; the ground lies true to the grid (project tile `(x, y)` → map square
    `(margin + x, margin + height - y)`), wall tops appear scaled about the centre, and `.dd2vtt`/Foundry/Fantasy
    Grounds lines are drawn at the wall tops (`Untitled Map2`: factor 1.0534, lines up within 0.05 ft; 2.6 ft off
    unscaled). `fitWallTopScale` finds the factor from the export's own lines (`ImportedMap.sources`, as drawn).
    Export lines and portals within 0.75 ft of the scaled project walls are dropped, the rest stay; project walls
    (`wallRuns`: touching colinear pieces merged) become storey-high walls on the true lines, openings take door or
    window from the export portals on them (door without one), free pillars become 1.5 ft closed walls, rooms get
    floor, storey ceiling and a roof. Other levels add "Upper floors … are not imported yet" to the notes.
  - `damObjects.ts`: `damObjectKinds`, `damProps` (props at the object positions, Y turn negated because three.js
    turns counter-clockwise, `unitFt × scale`, no sight or movement blocking; the export's walls do that).
  - UI: `mapImport.ts` `saveImportedMap` (content, terrain, project buildings via `withDamStructures` when
    `sources` come along, `props(mapId, grid)`; terrain and buildings are checked before any
    file is written; `writeImage` returns the stored picture's size and the calibration is scaled to it, squares
    stay those of the original), `storeMapImage` (pictures above `MAX_TEXTURE_PX` are stored reduced to it:
    `reducedImageSize`/`scaleCalibration` in `calibration.ts`, `OffscreenCanvas`, JPEG, PNG if any pixel is
    transparent; players never download more than the 3D view shows), `daObjects.ts` (choices file, library
    models, `CC0_MODELS` from the pack `content/packs/cc0-models`, `damPropsFor` copies each chosen model with its
    glTF side files to `assets/models/<folder>/`, `damObjectPixels` places a kind's objects on the export picture),
    `DamObjectsPanel` (one row per kind: CC0 stand-in, own file, a file from a picked folder such as Dungeon
    Alchemist's custom models, or Skip; beside it the picture with dots on every object of the hovered or selected
    kind), `DaFolderImport.tsx` (Maps page, desktop: reads every floor up front and checks each project fits its
    lowest floor; terrain and objects go to the lowest floor). `NewMapWizard.tsx`: `.dd2vtt` drafts get a "Project"
    step after the image (pick or drop the `.dam`, Skip creates the map without it); `.df2vtt`/`.uvtt` come from
    other tools and have no project.
- CLI (`pnpm tsx tools/<script>.ts`, default data root = the desktop app's, override with `--data-root`):
  `import-statblocks.ts <folder> [--source <name>] [--pack <id>]`, `build-srd.ts` regenerates the pack
  `content/packs/srd` (five area templates; attribution in its `LICENSE.md`), `build-sample.ts` regenerates the
  pack `content/packs/sample-map` with the map `sample-chapel` (procedural drawing, PNG encoder `src/core/png.ts`).

## Map rendering

- `MapView` (`src/render/MapView.tsx`) owns the `<Canvas>`, camera rig, base lights, terrain and pointer events.
  Extra content is passed as children. Every view (editor, DM encounter, player) renders
  `SCENE_LAYERS` (`src/render/layers.ts`) as children; a layer reads `useMapRender()`:
  `{ map, terrain, terrainVersion, uniforms, mode }` and decides from `mode` (`'editor' | 'dm' | 'player'`)
  what to draw. Register a layer by appending `{ id, Component }` to `SCENE_LAYERS`.
- Graphics settings (`settings.graphics`, Settings > Graphics; player windows without settings use
  `defaultGraphicsSettings()`): `MapView` sets the Canvas `dpr` from `resolutionScale`, `gl.antialias` from
  `antialias` (the Canvas is keyed by it, since WebGL fixes antialiasing at context creation). `maxFps` limits
  animations only (see "Frames"). `textureSizePx` (1024/2048/4096) caps battlemap textures
  (`useProjectionUniforms`), token pictures (`tokenTextureEdgePx`: half of it, at most 1024 px) and glTF textures
  (`useModel`); each cache key includes the size, so a change reloads them. `shadowMapSizePx` sizes each shadowed
  light's cube map (lights are keyed by it, as three never resizes a cube shadow map).
- Frames: `frameloop="demand"` always. r3f requests a frame for changed elements, resizes and camera moves; code that
  mutates three.js objects, buffers or shared uniforms (effects, texture loads) must call r3f's `invalidate()`, or the
  picture stays old. Pictures that change with time alone call `useAnimation(active)` (`src/render/animation.tsx`:
  weather, cloud drift, pings, video battlemaps); `AnimationFrames` in `MapView` then requests at most `maxFps` a second.
- Shadow maps: `shadowMap.autoUpdate` is off; `ShadowWatch` (`src/render/shadowWatch.ts`) compares lights and casting
  meshes before each frame and asks for new maps when they changed.
- Projected material: `createProjectedMaterial(uniforms, { side, sideFromSlopeDeg, sideTint })`
  (`src/render/materials/projectedMaterial.ts`). Every surface that should show the battlemap from above uses it with
  the shared `uniforms` from the render context, so calibration, grid and fog changes apply everywhere.
  Faces steeper than `sideFromSlopeDeg` show the tileable side material instead (`SideMaterial`). In player views it
  cuts every surface away over unexplored cells except the terrain (`ground: true`), which turns black.
- Fog: `uniforms.uFog` is a `DataTexture` (R8) covering the whole map (`uMapSizeFt`), row-major from the north-west
  corner, values `FOG_UNKNOWN`/`FOG_EXPLORED`/`FOG_VISIBLE` (`src/core/vision/fog.ts`). `FogLayer` writes it (player:
  received fog; DM: the computed player fog). `useProjectionUniforms(map, 'off' | 'dm' | 'player')` sets the mode.
  Any other material placed in the world needs `hideUnexplored(material, uniforms)`
  (`src/render/materials/playerFog.ts`); shared ones (glTF, glass, iron) go through `useFogMaterials()`, which keeps
  one fogged copy per material and player view and frees it with the original or the view.
- Hit testing: set `userData.hit: HitTag` (`{kind, id}`) on an object; `MapView` reports the nearest tagged ancestor
  in `MapPointerEvent.hit`. Pointer events carry the world point as `MapPoint`.
- Terrain meshes use three-mesh-bvh accelerated raycasting (patched in `src/render/terrain/terrainGeometry.ts`).
- Camera: `CameraRig` with `'top'` (orthographic, north up) and `'perspective'`; left mouse belongs to tools/tokens,
  right pans, middle rotates, wheel zooms. `CameraState` is serialisable for the player view.
- Structures (`src/render/structures/`, `src/render/props/`): `StructureLayer` (mitered wall prisms, openings cut out
  and filled by door/pane/bars; players see shut secret doors as wall), `RoomLayer` (floors, roofs peeled per room in
  play views while the camera or a token is inside), `RegionLayer` (draped polygons; players only see non-hidden
  hazard/note regions, discarded in unknown fog), `LightLayer` (point lights, the first `graphics.shadowedLights`
  (default 4) lit ones cast shadows with `graphics.shadowMapSizePx` maps; `lightSlots` keeps as many point lights
  mounted as were ever placed, dark ones without shadow passes, so switching compiles no shader; carried lights
  follow their combatant, also those combatants carry themselves via `useCarriedLights`; editor gizmos), `PropLayer`
  (glTF/GLB via `useModel`: one parse per file and texture size, images above `graphics.textureSizePx` replaced by
  scaled `createImageBitmap` copies before upload, parses freed 10 s after the last prop or export let go; exports use
  `exportModels(storage)` for the stored textures; optional battlemap projection).
  Editor `layers` toggles apply in mode `'editor'` only (`useLayerVisible`). Live door states: `useOpeningStates()`
  (`src/render/useOpeningStates.ts`). `MapLight.dimFt` is dim light beyond the bright radius (5e torch 20/20).
- Labels in the scene: `TextLabel` (`src/render/TextLabel.tsx`), a screen-sized canvas-texture sprite. drei `<Html>`
  is not used: its DOM roots throw on unmount under React 19 and would not appear in the rendered player image.
- Images: `loadImageTexture(url, sizePx, maxEdgePx)` (`src/render/loadImageTexture.ts`) decodes off the main thread
  and scales images above `maxEdgePx` down while decoding (battlemaps: `graphics.textureSizePx`); huge exports
  otherwise freeze the UI for seconds. `MAX_TEXTURE_PX` (4096) caps stored battlemaps and exported pictures.

## Shared geometry

- `wallSegments(map, terrain, { openingStates, secretAsWall })` (`src/core/geometry/walls.ts`): every wall piece with
  its blocking flags and bottom/top heights; openings split their segment. Used by structure rendering, vision and
  movement. Also `pointInPolygon`, `segmentIntersection`, `wallSegmentEnds`, `lerp2`, `distance2`.
- `ground.ts`: `groundAt` (room floor, else terrain; vision and tokens share it), `surfaceAt` (also walkable props),
  `movedElevation` (keeps a flyer's height above the ground). `propVolume.ts`: `propVolume(prop)`, the convex outline
  and heights of a prop from its stored model box (`Prop.bounds`: set when placed, else measured by
  `Repository.load`).
- `wallPieces(map)` splits segments at openings (segment index + `t0..t1`); `wallCorners`/`wallSection`/`wallOutline`
  (`wallOutline.ts`) give mitered face points (ends meeting exactly one other wall end join like one polyline);
  `snapPoint` (`snapping.ts`: wall vertex > grid corner > square-edge midpoint); `nearestWallSegment`, `closedWallAt`,
  `splitWallAtVertex` (`wallEdit.ts`); `signedPolygonArea`, `polygonWinding`, `closestPointOnSegment` (`polygon.ts`).

## Map editor

- `useEditorStore` holds the open map, the live `HeightField` and history. Every change goes through
  `edit(label, recipe)` (immer patches, undoable), `replaceTerrain(label, field, recipe?)` (resize/resample), or a
  sculpt stroke `beginTerrainStroke()` → mutate `terrain.data` + `terrainChanged()` → `endTerrainStroke(label)`
  (undo and redo do nothing meanwhile).
  Autosave writes `snapshot()` about 800 ms after the last change. Edits to the same fields under one label within
  1 s join one undo step (sliders, colour pickers). Saves of one store run one after another and revisions never
  reset, so a late save of the previous document cannot mark the next one's edits saved. The editor's and Play's map
  saves share one queue: Play's (`flushPlayMap`) merges its region changes by id into the stored map, and Play's copy is
  replaced (`replaceMap`: encounter, its undo steps and explored fog stay) on leaving the editor and when a library
  listing holds another version of it (remote DM, restore, import).
- `src/state/pendingWrites.ts` is the registry of unsaved work: `registerPendingWrite({pending, flush, reset?})` for
  documents and drafts, `trackWrites()` for write queues. `flushPendingWrites()` repeats until nothing is pending (a
  draft's flush may leave its document unsaved) and rejects with the first failure. The DM window's close request
  (Tauri `onCloseRequested`; a failure keeps the window open), the browser's `beforeunload`, the updater, restores,
  `forgetEncounter` and the data folder switch use it; code that writes user data later or in a queue registers there.
- Data folder switch and copy (`switchDataFolder`, `src/ui/settings/dataFolder.ts`): flush, set the encounter aside,
  `settings: null` (no page shows, `appStore.loading` stands in), refuse data writes (`holdDataWrites`,
  `tauriStorage.ts`), change the root, `resetPendingWrites`, a new `Repository`, then load as on a start. A failure goes
  back to the old root and puts the encounter back with its undo steps. Writes of a remote DM go through `lan.rs` and
  are not held.
- Sculpt brushes are pure functions in `src/core/terrain/brushes.ts` returning the touched `SampleRect`. Before each
  `terrainChanged()` of a stroke call `markTerrainDirty(field, rect)` (`src/render/terrain/terrainDirty.ts`); the
  terrain mesh then rewrites only that region (positions, normals, BVH nodes). Unmarked version bumps (undo, load)
  rebuild the whole mesh. Grid size/resolution changes go through `resampleHeightField` (`src/core/terrain/resample.ts`).
- Tools receive pointer down/up only for the left button; right and middle belong to the camera.
- Tools implement `EditorTool` (`src/editor/tool.ts`: kit `icon`, `step` tab, `shortcut` letter, `hint`, `cursor`) and
  are listed in `TERRAIN_TOOLS` (`src/editor/tools/terrain/index.ts`) or `STRUCTURE_TOOLS`
  (`src/editor/tools/structure/index.ts`); `TOOLS` adds select and calibration, which belong to no step.
  `Overlay` renders inside the canvas (cursor, previews), `Panel` inline in the tool bar (compact fields).
- Page (`src/ui/editor/MapEditorPage.tsx`): header (undo/redo, map settings, export, Top/3D, player look), step tabs
  (`editorStore.step`), tool bar, canvas, inspector (selection panel, else step help + layers), status bar
  (hint, cursor x/y/height, snapping, save state). Map-wide settings live in `MapSettingsDialog`; its grid section
  (`GridFields` in `calibrate.tsx`) starts the calibrate tool with `startGridPick()` and reopens after the pick.
- Keys go through `useShortcuts('Map editor', …)`: Ctrl+Z/Y, 1-4 steps, tool letters, T camera, Del/Backspace
  delete the selection (`deleteSelection`), Esc deselects then returns to Select. Tools register higher-priority
  keys only while they have something to cancel (`useDraftKeys`, grid pick, pending prop).
- Selection panels: `SELECTION_PANELS[kind]` (`src/editor/selectionPanels.ts`), rendered for `editorStore.selection`.
  The select tool sets `editorStore.hover` (what a click would select); `SelectionOverlay` outlines it.
- Structure tools draw with `src/editor/tools/structure/drafting.tsx` (click points, double-click/Enter/first point
  finishes, Esc cancels, tool bar buttons as mouse-free alternatives). The select tool drags vertices of the selected
  wall/room/region (`selectionEditing.tsx`, one undo step per drop); the prop tool's TransformControls write back on
  release. `ModelDropTarget` imports `.glb`/`.gltf` files dropped on the canvas and places them at the drop point.

## Map export

- UI: `MapExportDialog` (`src/ui/library/`), opened from the Maps page card menu (_Export…_, the saved map) and the
  editor header (`editorStore.exportOpen`, the live map; editor keys pause while it is open). `exportMap` in
  `mapExport.ts` asks for the target with the dialog plugin's `save` first, then builds the bytes and writes them with
  `writeFileBytes(path, bytes)` (`tauriStorage.ts`, Rust `storage_write_file_bytes`: absolute path, extension
  `glb`/`dd2vtt`/`png`/`zip`, existing folder outside the data and content roots and system folders, atomic write).
  The browser build downloads instead.
- `renderMapPicture(map, battlemap, {grid, mimeType})` (`src/render/export/mapPicture.ts`): the map's squares as one
  picture from the north-west corner (battlemap turned and moved by the inverse calibration over the ground color,
  at most `MAX_TEXTURE_PX`, grid lines on request). Image export (PNG), UVTT image (JPEG) and GLB texture (JPEG, grid
  when `grid.show`) use it; video battlemaps give their first frame.
- Universal VTT: `formatUvtt(map, {bytes, pxPerSquare})` (`src/core/export/uvtt.ts`). Sight-blocking walls are split
  at their openings (`wallPieces`; a closed wall's last run continues into its first): full height (≥ 10 ft) as
  `line_of_sight`, lower as `objects_line_of_sight`; every opening on them is a portal (`closed` false for windows,
  portcullises and arrow slits, which let sight through); enabled unattached lights with `range` = bright + dim in
  squares; ambient level as a gray tint (black for magical darkness, which reads back as plain darkness).
  `parseUvtt` reads the result back to the same walls, openings, lights and
  grid (`uvtt.test.ts`).
- GLB: `exportMapGlb(map, terrain, sources, {lights})` (`src/render/export/mapGlb.ts`) builds the scene from the
  render code's geometry: `createTerrainGeometry`, `buildWallGeometry`, `openingFrame` (`openingShape.ts`, also used
  by `StructureLayer`; doors, panes and bars closed), `roomFloorGeometry`/`roomRoofGeometry` (`roomGeometry.ts`,
  also used by `RoomLayer`), props from `sources.model` (`loadGltf` clone) with their transform. Every projected
  surface is split like the projected material: faces more upright than the slope limit get the battlemap by map
  position, steeper ones the side texture (`sideTexture` canvas as PNG) tiled every 5 ft along their dominant axis,
  with their own vertices; projected props are baked into map space for that. Everything is in feet under one root
  node scaled by 0.3048 (meters); lights are KHR_lights_punctual point lights (range in meters, intensity lighting
  the reach to about 25 lux). An exporter plugin embeds the encoded pictures as they are (no canvas re-encode), so
  `mapGlb.test.ts` runs in node: it re-imports the sample map with `GLTFLoader` and checks node names, textured
  materials and bounds in meters. Checked once by importing an export in Blender 2.83 (objects, 0.3048 root scale,
  30.48 × 24.38 m bounds, images and lights as expected).

## Encounters and player view

- `useEncounterStore`: open encounter + its map + terrain; `update(recipe, label?)` (immer); autosaved.
  Door states during play live in `encounter.openingStates`, never in the map. Every update that changes more than
  `log` and `fog` becomes one labelled undo step (`undo()`/`redo()` return the label; bounded `History`); log and
  fog patches are left out of the steps, so undo never erases log lines or re-fogs explored ground, and fog
  tracking, fog brush strokes and dice rolls don't flood the history.
- Encounter rules (`src/state/encounterActions.ts`): pure helpers used inside `update` recipes — damage/healing/temp
  HP, `spawnCombatant` (average or rolled HP, unique numbered names), initiative order (ties by Dex), turns and rounds,
  log entries, `rollAttack` (critical hits double the dice).
- Combat upkeep (`src/state/combatRules.ts`, same style): `effectExpiry` turns a duration (rounds from the current
  turn, or the start/end of a combatant's next turn) into a turn boundary; `advanceTurn` (Next turn) expires effects
  at the ending and starting turn (or once their round is over, when their combatant left), lifts conditions no
  remaining effect imposes, reminds of lair actions when initiative 20 passes (also across the round wrap) and runs
  `startOfTurn` (legendary actions back, d6 per spent recharge ability); `removeFromFight` does the same when the
  combatant whose turn it is leaves. `leaveCombat` (End combat) recounts running durations for the next fight's
  round 1. `settleHpChange` after every HP change: damage at 0 HP fails a player character's death save (two from a
  critical hit), damage of at least the maximum beyond 0 HP kills, HP above 0 clears death saves, concentration ends
  at 0 HP and with an incapacitating condition, else damage owes a concentration save (`concentrationDc`). `rollDeathSave`, `stabilize`, `rollConcentrationSave`,
  `rollAreaSaves`, `applyAreaDamage`, `combatXp`/`describeXp`.
- Play page (`src/ui/encounter/EncounterPage.tsx`, shown by `PlayPage` for `settings.lastEncounter`): header with
  breadcrumb, round and undo/redo; `InitiativeStrip` (turn order, inline initiative, drag to reorder, "+ Add" →
  `AddCombatantsDialog`); `PlayViewport` (map, canvas toolbar with Select/Measure/Area/camera/Fog menu, "n not on
  map" chip that places unplaced combatants one after another, right click without drag → `openCombatantMenu`);
  `TurnBar` (attacks of the current combatant, quick damage/heal for the selection, turn buttons); `Inspector` tabs
  Encounter/Table/Dice/Log/Chat/Areas/Requests (the tab bar wraps to two rows in a narrow inspector). Commands
  shared by these (HP, conditions, turns, initiative, removal, End combat) are in
  `combatantCommands.ts`; keys are registered with `useShortcuts('Play', …)`. Map interaction (token
  select/drag/place, ruler, marker placement, door toggling with Shift+click to lock) goes through
  `handleEncounterPointer` with transient state in `useEncounterUi`.
- Combat rules UI: `DifficultyBadge` (`EncounterDifficulty.tsx`) in the Play header and the Add combatants dialog
  (pending monsters count); `CombatantRules.tsx` in the Creature tab (Level for player characters, `DeathSaves` at
  0 HP, `EffectsSection` with concentration, `ResourcesSection`, `CarriedLightField` under Players and map);
  `AreaTargets` in the Areas tab for `useEncounterUi.areaTargetsId` (set when a marker is placed or its Targets
  button is pressed); `ConcentrationDialog` works through `useEncounterUi.concentrationChecks` (queued by
  `changeHp` and area damage); `EndCombatDialog` (End combat in the turn bar) logs XP and loot (typed with item
  names suggested, rolled on random tables via `rollTable`, or a random library item of a chosen rarity) before
  `endCombat`. The Add combatants dialog's Player character tab lists library creatures of kind `player`
  (spawned with their `level`) and keeps the hand-typed form under "Enter by hand".
- `TokenLayer` / `MarkerLayer` (`src/render/tokens`, `src/render/markers`): read `useEncounterStore` in `dm` mode and
  `usePlayerStore` in `player` mode. Tokens snap to whole squares by 5e size (`snapTokenPoint`, `dragTokenPoint`)
  and stand on `surfaceAt`.
- `TokenView`: disc with the picture in the top view; in the perspective camera a standee (side-colored base, card
  in a side/current/selected frame, height from `CREATURE_SPACE_FT` and the picture aspect, `standee.ts` crop math)
  turned around Y each frame with a module-level scratch vector. Card meshes report hits at the token base
  (`raycastToBase`) and DM tokens ignore the pointer while a token is dragged or placed. `settings.tokenStandees`
  (DM) and `PlayerEncounter.standees` (players) choose standees. Geometry and materials are shared
  (`tokenMaterials.ts`; per-texture materials die with the texture); `useAssetTexture` reference-counts one texture
  per asset and size, decoded at most `tokenTextureEdgePx(graphics.textureSizePx)` (1024 px, 512 px at 1024).
- Creature type icons: `creatureTypeIcon(type, typeText)` / `creatureIconOf(creature)` (`src/core/creatureTypeIcon.ts`)
  map a creature to one of 14 type icons or `swarm` (tag or text "swarm"; unknown → humanoid). The SVGs
  (game-icons.net, CC BY 3.0, `src/ui/creatureTypes/icons/LICENSE.md`, shown in Settings > About) are bundled; their
  path data (`CREATURE_ICON_PATHS`) feeds `CreatureThumb` (picture, else icon: Compendium rows and preview, Add
  combatants) and `typeIconTexture` (token without picture: icon in the side color plus the combatant's number).
  Ad-hoc combatants without a library creature keep initials. Players get the icon key as `PlayerCombatant.typeIcon`
  (`typeIconOf` beside `tokenOf`).
- Sync (`src/sync/protocol.ts`, protocol 5): the DM sends `terrain` (base64 heights with a `revision`, only when the
  heights or their grid change, always before the map standing on them), `map` (filtered for players, with a
  `revision`, without heights), `encounter` (`PlayerEncounter`), `fog` (`PlayerFog`), `camera` and `view` (the
  view's name, shown in the player page's status corner; first in every resend); the player sends `hello` to request
  a resend and the requests of "Player devices" below. `hello` may carry `mapRevision`, the map the page already
  has; `onResend(view, mapRevision)` and `startDmPublisher` then leave out that map and the terrain it stands on. A
  message of another protocol gets `version` back, and a page that receives another protocol shows "The app was
  updated; reload this page" and sends nothing more. Messages are parsed with zod: the DM side with
  `playerMessageSchema`, the player side with an envelope schema (`protocol`, `from`, payload with a string `type`).
  Filtering happens on the DM side; the player never receives hidden combatants, secret doors, hidden regions or
  notes. `filterMapForPlayers` and `markerForPlayers` list every field they pass on, so a new field stays with the
  DM until added there; names, tags, area saves, locks and what blocks sight or movement are blanked (token picture
  paths can still name a creature). Combatant tokens are sent resolved
  (`filterEncounterForPlayers(..., { showTurnOrder, standees, tokenOf, typeIconOf })`).
- Player views (`src/sync/views.ts`): `PARTY_VIEW` (`'party'`, all vision sources) or one player character's
  combatant id, which for party members is their member id (`playerViews` uses `partyMemberId ?? id`); only that
  character's vision. View id = combatant id everywhere (fog, sheets, moves, `rebuildPlayerMessage`, `lan.rs`,
  relay), so nothing needs translating. `playerViews(encounter)` lists Party plus the encounter's player
  characters; `useViewLinksStore` keeps them as `views` (Show, player window; also while no encounter
  is open, so leaving Play withdraws no link) and as `linked`: those views, the open campaign's party members (id =
  member id, name = the character's name from the creature library, else the player's name; read with
  `repository.listCampaigns()` when an encounter opens or the page changes, since the campaign page saves straight
  to the repository) and characters of the campaign's earlier encounters this session; `players` maps those party
  members to who plays them. Opening another campaign's encounter drops the old campaign's views; so does
  `linkCampaign(id)` (Hand out links from a campaign's Party tab) while no encounter is open, which links that
  campaign's party instead. Tokens never change by switching, so the other campaign's printed links work again once
  its party is linked. `linkTable` and the derived tokens cover `linked`, one link token each.
  `startViewLinks()` (in `DmApp`) derives the tokens: `linkToken(secret, view, rotation)`
  is HMAC-SHA256 under `settings.playerLinks.secret` (created on first start), truncated to 128 bits; `rotateLink`
  bumps `settings.playerLinks.rotations[view]`. The servers only get the token → view table (`linkTable`), so no
  token reveals or leads to another view's. In a character's view every player character stays visible (the table
  knows where its party is), other combatants only in cells that character sees; the map, shared markers and door
  states are the same for every view. Assets stay shared: any valid link may load any uploaded asset by path, but a
  view only learns the paths in its own payload, so it never asks for a token picture of a combatant it cannot see.
- Transports. Player side (`SyncTransport`): `TauriEventTransport`, `BroadcastChannelTransport`
  (`createLocalTransport(role)`), `WebSocketTransport` (`src/sync/wsTransport.ts`; reconnects with backoff,
  announces every connect with `hello` naming the last map revision it received, stops for good on close code
  `RELAY_LINK_REVOKED` and the page says the link no longer works; `watchLink` reports open, closed, revoked or
  outdated). `send` returns whether the payload left. DM side (`DmTransport`: `send(views, payload)`,
  `onResend`, `onPlayerRequest`, `watchViews`):
  `LocalViewTransport` (player window; `DmApp` sets its view from `settings.playerWindow.view`, Party when that
  character is not in the encounter, none while the window is closed) and `ViewSocketTransport` (LAN and relay
  socket: view frames out, per-view hellos, player requests and status frames in; the first status after every
  connect asks for a
  full resend).
- Player window: `player.html` → `PlayerApp` with `usePlayerStore` built only from received messages.
- Vision (`src/core/vision/`): `computeVisibility(map, terrain, {openingStates, combatants, cellsPerSquare})` returns
  the cells each vision source sees now, by combatant id (rays vs wall spans with heights, props that occlude sight
  (only when a ray passes through one: never from or into its outline) and terrain via `RayGrid`
  buckets; light regions replace the ambient level, magical darkness wins, lights add bright/dim with shadows and
  light every source alike; darkvision, truesight, blindsight, tremorsense by range). `fog.ts` holds explored
  accumulation per source (`exploreBySource`), `viewFog(sources, ids)` (union of the given sources' sight and memory
  with the DM overrides), DM overrides, brush painting.
- DM side, started in `DmApp`: `startFogTracker()` (`src/sync/fogTracker.ts`) runs visibility in
  `src/workers/visibility.worker.ts` (latest request wins), adds each source's cells to its own explored set, puts
  the party's fog into `useFogViewStore.fog` and the per-source parts into `useFogViewStore.sources`, and persists
  `encounter.fog.exploredBy` (base64 bitset per combatant id, on disk one PNG mask each) at most once per second.
  `startDmPublisher(transports)` computes only views some transport has receivers for; a character's fog is
  composed from `sources` once per tracker result. It sends the map to all watched views, each view's encounter and
  fog on change, the full state of the requested views to one transport on its resend request. Cost
  (`pnpm tsx tools/bench-visibility.ts`, sample encounter with 2 PCs, 2 cells per square): visibility about 1.1 ms
  (1.0 ms before per-source results), party fog 0.04 ms, each connected character view +0.06 ms; at 8 cells per
  square 15-16 ms, 0.6 ms and +1 ms. The Play page feeds `useDmCameraStore` (camera),
  `useFogViewStore.showFogToDm` (fog mode) and `fogBrushPointer` (reveal/hide brush, both from the canvas Fog
  menu); "Reset explored" forgets one character's or everyone's explored cells.

## Campaign tools

- Campaign page (`CampaignDetail` in `src/ui/library/CampaignLibrary.tsx`): tab bar under the header (Encounters ·
  Party · Journal · People & places · Quests · Calendar, `CAMPAIGN_TABS`/`TAB_BODIES`; a campaign without a party
  opens on Party), each tab's primary action inside its
  body. Tabs live in `src/ui/campaign/` and share `useCampaignDocs`, `NotesEditor` (Write/Preview, saves 800 ms
  after typing, on blur, on close and by `flushPendingWrites`; follows a changed `value` while nothing is
  unsaved), `EncounterLinks` and `NameDialog` (`campaignUi.tsx`). Markdown preview:
  `src/ui/components/Markdown.tsx` (headings, lists, quotes, code, bold, italic; React elements only, never HTML;
  links are shown, not followed).
- Files: `CampaignFiles` (`src/data/campaignFiles.ts`) per campaign: `list`/`load`/`save` (stamps `updatedAt`)/
  `remove`/`newId` for the kinds `JOURNAL`, `CAST`, `QUESTS`; `importPicture`/`removePicture`/`pictureRef` for
  people and places; `loadCalendar` (null without one)/`saveCalendar`. All changes run in one queue
  (`queueCampaignWrite`, `src/state/campaignDocs.ts`) and read the file first; notes are merged line by line with
  what was stored since (`mergeText`). `campaignDocsChanged()` makes open tabs read again (journal recorder,
  calendar, mirror frame `campaignDocs`).
- Journal recorder (`src/state/journalRecorder.ts`, started in `DmApp`): diffs consecutive states of the running
  encounter (`notableEvents`: round 0 → 1 starts combat, back to 0 ends it, a combatant reaching 0 HP falls, new log
  entries of kind `xp`, `loot`, `death`) and appends them via `appendToJournal(campaignId, lines, encounterId)`:
  under `## Timeline` of the current session (`currentSession`: newest entry when from today or under 12 hours
  old), else in the next session's new entry; appends run in the campaign queue.
- Calendar: `useCalendarStore` (`src/state/calendarStore.ts`, `startCalendarSync` in `DmApp`) holds the running
  encounter's campaign calendar (null without one); the Scene's time of day reads `minuteOfDay(calendar)` and writes
  `setCalendarTimeOfDay(minute)`. `updateCampaignCalendar(campaignId, change)` changes the stored calendar and
  keeps the store in step with the Calendar tab.
  Arithmetic: `toMinutes`/`fromMinutes`, `advanceCalendar`, `ADVANCE_STEPS` (short rest 1 h, long rest 8 h). The
  Calendar tab's Long rest also rests the party (`longRestParty`, below); a short rest changes no values.
- Party session state (`src/sync/partySession.ts`): what a party member's last encounter left (HP, temporary HP,
  spell slots used, death saves; hit dice already in `hitDiceUsed`) lives in its `sheet.json` as `session`.
  `startPartySessions` (`DmApp`, desktop only) diffs consecutive states of the open encounter like the journal
  recorder (`changedSessions`: combatants with `partyMemberId` whose values changed, whoever changed them: DM,
  player, undo) and writes them `SESSION_WRITE_DELAY_MS` (1 s) after the last change, at once when the encounter
  closes or another opens, and by `flushPendingWrites`, through `updatePlayerSheet`. "Add party"
  (`AddParty` in `AddCombatants.tsx`) reads them with `partySessions(campaignId, views)` (after due writes) and
  `addParty` starts each member with `withSession` (hit points capped by the current maximum); a member without
  one (null: rested) starts at full hit points. `sessionOf(combatant)` is the inverse. Combatants without a party
  member (hand-entered, library characters added one by one) keep no state. `longRestParty(campaignId)`: the open
  encounter of that campaign rests its party as one undo step "Long rest" (`longRest`: full HP, no temporary HP,
  slots and death saves cleared), then every member's file gets `session: null` and `hitDiceUsed` lowered by half
  the creature's level, at least 1 (`hitDiceAfterLongRest`; all of them without a level). Moving the calendar
  back does not undo it.
- Random tables: library kind `table`, Compendium tab Tables (`TableLibrary`/`TableActions`,
  `src/ui/library/TableLibrary.tsx`). `rollTable(tableRef)` (`src/state/randomTables.ts`, by id or name) rolls on
  the library listing, `[name]` references resolve there (8 levels at most, so loops end in an error);
  `useRandomTables()` lists them for pickers.

## LAN player view

- `src-tauri/src/lan.rs`: axum server on `0.0.0.0:<settings.lan.port>`, commands
  `lan_start(port, links, uploads, remoteDm)`, `lan_set_links(links, uploads, remoteDm)` (token → view, the views
  that may upload and the remote DM token or null, checked like the relay's patterns), `lan_stop()`, `lan_status()`
  → `LanInfo {port, hosts, dmUrl, players}` (`hosts`: base URLs, LAN addresses first, localhost last),
  `lan_player_upload(id)` (bytes) and `lan_delete_player_upload(id)`. Each start generates a DM token (in `dmUrl`,
  accepted from loopback only); player tokens are the links' keys, the remote DM token sits among them under the
  reserved view `@dm` (see "Remote DM").
- Routes: `/player.html?token=` (sets an `/asset`-scoped cookie with that token so relative `.gltf` resources load),
  `/assets/*` (Vite bundle, public; HTML, JS, CSS and JSON files of the bundle go out as gzip where accepted,
  compressed once), `/asset/{area}/{path}?token=` (images and models only, path stays inside the
  storage root via `storage::resolve`; the canonical path below the canonical root decides, so case, `./`, trailing
  dots, 8.3 short names and links cannot reach a DM-only file; documents are never served, nor the PNGs inside
  campaign folders (fog masks) except a campaign's `handouts/` and `imported-assets/`, or `terrain.png`, nor anything
  in `history/`; a single `Range: bytes=` request gets 206 or 416 with `Accept-Ranges: bytes` via `byte_range`,
  mirroring the relay's `byteRange`), `/ws?token=` (relay), `PUT /api/player-upload/{name}?token=` (player
  pictures, see "Player devices"; streamed into a temporary folder removed with the server, read by the DM only
  through the commands, so no HTTP route gives them out). `lan_stop` waits at most 2 s for open responses, then
  aborts the server task. The DM socket speaks the internet relay's view frames, status frames and uploads frames
  (see below); a player gets only frames of its
  link's view, and only the player messages `rebuild_player_message` accepts pass, rebuilt and at most 10 at once
  then one per 500 ms per link (more are dropped); any other player message closes its socket. A link has at most 8
  sockets (then 429); a ping every 30 s drops sockets that did not answer the one before. Changed links close the
  sockets of withdrawn tokens with `RELAY_LINK_REVOKED` and of reassigned ones with 1013.
- Bundle files come from `app.asset_resolver()` (`src-tauri/src/frontend.rs`): release builds embed `dist/`; dev
  builds (devUrl set) read `dist/` from disk, so run `pnpm build` before testing the LAN view under `pnpm app:dev`.
  For player-code work, open `http://localhost:1420/player.html?token=<t>&ws=ws://127.0.0.1:<port>/ws` on the Vite
  dev server instead.
- DM side: `useLanStore` (`src/state/lanStore.ts`) holds the DM's `LanTransport` (a `ViewSocketTransport` that is a
  `PlayerUploadSource` through the commands), takes the player count from its status frames and pushes `linkTable`
  and `uploadViews` whenever the links or the campaign's player features change; `DmApp` adds the transport to
  `startDmPublisher`. UI: `LanControls` (`src/ui/shell/LanControls.tsx`) in Settings > Players > LAN (start/stop,
  _Hand out links_, `LanDmLink`: address and DM link) and `LanLine` in the rail's Players popover and the Home
  Players card (start/stop, DM link on demand); the port is under Settings > Players > LAN > Advanced.
- Hand out links (`src/ui/players/HandOutLinks.tsx`, `openHandOutLinks(campaignId?)`, `HandOutLinksHost` in
  `DmApp`; opened from the Players popover, Home, Settings > Players, the Party tab): one card per linked character,
  then the party view, each with name, player, a link with QR code (`QrCode`, `uqr`) and Copy per running server
  (LAN address picker when the server has several, online), Connected while `useConnectedViewsStore` lists the
  view, and New link (`rotateLink`). `buildLinkCards` (`src/sync/linkCards.ts`) builds the cards from
  `useViewLinksStore` and `useLinkServersStore {tokens, lanHosts, onlineBase}`, which `startLinkServers()`
  (`DesktopServices`) keeps in step with the tokens, `useLanStore` and `useRelayStore`. Print shows only the cards
  (`@media print` with `:has(.handout-links)`), two per row, black on white, without the party card.
- Browser client: `player.html?token=` → `src/app/player.tsx` sets `useAppStore`'s repository to a read-only
  `LanStorage` (`src/data/lanStorage.ts`, `assetUrl` → `/asset/...`) before rendering `PlayerApp`.

## Remote DM

A second device of the DM on the LAN (a laptop at the table) runs the full DM UI in a browser and controls the
desktop app, which stays the authority: files, undo history, fog worker, autosave, journal, sound, player window,
LAN players and relay all stay on the desktop.

- Link: `settings.dmRemote {enabled, rotation}` (off by default). While on, `useLanStore` derives the
  token `linkToken(playerLinks.secret, '@remote-dm', rotation)` and passes it as `remoteDm` to
  `lan_start`/`lan_set_links`; New link raises `rotation`, which kicks a connected remote DM with
  `RELAY_LINK_REVOKED`. UI: DM link (on/off, copy, QR, New link) in `LanDmLink` while the server runs (Settings >
  Players > LAN, and behind the link button of `LanLine`); the LAN line says "Remote DM connected".
- `lan.rs`: `Role::RemoteDm` is accepted from any peer (the loopback-only DM token is unchanged). `GET
/dm.html?token=` serves `index.html` and sets `fogwarden-dm=<token>; Path=/; HttpOnly; SameSite=Strict`; players and
  the loopback DM get 403, and the DM link gets 403 on `/player.html`. Storage routes, remote DM only, token from
  `?token=` or that cookie: `GET /dm/storage/roots`, `GET read?area&path` (bytes), `PUT write?path` (512 MiB body
  limit, the body is read after the link check), `GET list?area&path`, `GET exists?area&path`, `POST remove?path`,
  `POST copy?area&from&to`, all below `/dm/storage/`, running `storage.rs`'s own functions in `spawn_blocking`
  (`storage::resolve` refuses paths leaving the root, `write_data`/`remove_data` keep the version history and refuse
  writes into it; errors are 400). Every route refuses `history/`, by the real path, and a copy of a whole area; while
  the desktop changes its data folder (`storage_pause_remote`, held by `switchDataFolder`) all answer 503. The link
  cannot be turned on while the data root holds secrets (`secrets::check_remote_dm`). `/asset` serves a remote DM the
  pictures inside documents too (terrain, fog masks), with the same type check and canonical-path containment.
- Socket: the remote DM's `/ws` (8 MiB message limit) is a third channel. A DM frame `@dm\n<text>` reaches every
  remote DM as `<text>`; a remote DM's text reaches the DM as `@dm\n<text>`; every join and leave sends the DM
  `@dm-count\n<n>`, also in its greeting while n > 0. `LanTransport` takes these frames before the view-frame
  parser and exposes them as `remoteDms`, a `MirrorChannel` that is open only while a remote DM is connected.
- Browser side: `src/app/dm.tsx` sees `?token=`, sets the repository to `RemoteDmStorage`
  (`src/data/remoteDmStorage.ts`, kind `remote-dm`, the routes above, `assetUrl` → `/asset/...?token=`) and
  `useRemoteDmStore.host`. `DmApp` then renders `RemoteDmServices` instead of `DesktopServices`: no
  `useActiveEncounter`, fog tracker, view links, player uploads, calendar sync, journal, dmSound (the library is
  loaded once), updater, publishers, LAN refresh or player window; `RemoteDmBanner` shows "Remote DM — controlled
  desktop: <host>" with the connection state and Reconnect (Reload when outdated). Autosave runs for the map editor;
  `setSettings` writes nothing and `init` runs no data conversions (the desktop owns both).
- Mirror (`src/sync/dmMirror.ts` wires it; messages in `mirrorProtocol.ts`, the encounter's two halves in
  `mirrorEncounter.ts`, the session's in `mirrorSession.ts`): every message carries `MIRROR_PROTOCOL_VERSION`; the
  desktop answers another version with `version`, and a page that receives one becomes `outdated` and asks for a
  reload. The desktop's `startDmMirrorPublisher(lan.remoteDms, {changeMap})` sends
  `map{mapKey, map}` once per map object (the remote DM says which it holds in `hello{mapKey}`),
  `snapshot{encounter, revision, base, epoch, canUndo, canRedo, mapKey, rejected}` after a hello, an encounter switch
  (`onEncounterChange` with null patches from `open`/`close`) or a refused update,
  `patches{patches, from, to, base, epoch, canUndo, canRedo, origin}` after every `update`/`undo`/`redo`,
  `fog{fog, computeMs}` from the visibility worker,
  `session{change: {values, revisions}}` (shown handout, turn order, camera push, music, interlude, campaign
  calendar, `lastEncounter`: all after a hello, then each changed field alone, whoever changed it),
  `views{views, linked, campaignId, features, players}` (the desktop's `useViewLinksStore` without the link tokens, so
  Show and Chat offer the same audiences; on a hello and whenever it changes),
  `inbox{edits, uploads, accepted}` (`usePlayerDataStore.pending`, `usePlayerUploadStore`),
  `links{tokens, lanHosts, onlineBase}` (`useLinkServersStore`: the remote DM is the DM's own device and may hand
  out links), `connected{connected}` (`useConnectedViewsStore`), `campaignDocs` (open tabs read their documents
  again), `answer{id, value, error}` and pings. The remote DM sends
  `hello`, `update{id, encounterId, base, epoch, label, patches}`, `undo{epoch}`, `redo{epoch}`, `session` (one
  field with the revision it was changed on), `ping`, `effect` (sound board), `changeMap` (Play's map dialog), `call{id,
call}` (a `DmCall`, see "Player devices"; pending calls fail when the socket closes) and `refresh` (after its
  writes; the desktop reloads library and sounds).
- Conflicts: `base` counts the desktop's tracked changes (patches outside `log`, `fog`, `chat`), undo, redo and
  encounter switches. The desktop applies an update through its real `update(recipe, label)` (one undo history) only
  if it is for the open encounter and has no tracked patch or the same base; log and chat lines the remote DM
  appended go to the end of the desktop's list. Otherwise, or when the patches no longer apply, it sends a snapshot
  with `rejected`. Every refusal and encounter or map switch raises `epoch`; tracked updates (and undo, redo) of an
  older epoch are ignored, so none made on top of a refused one ever applies. The remote DM's store
  (`setEncounterRemote`) applies its own changes at once and marks them saved; the client keeps the confirmed state
  plus pending updates, drops one when its patches come back (`origin`), predicts `base` from the tracked updates
  still on their way, tells the user when a snapshot voids pending ones, and starts over with a hello when a patch
  frame does not follow the last revision. Until the desktop's snapshot arrives after a connect, encounter changes
  are refused before they show (`EncounterRemote.accepts`) and session changes are taken back, both with a notice.
- Session conflicts: the desktop counts a revision per field and takes a remote change only on the current one; the
  remote DM counts its own changes ahead and ignores older revisions, so every side ends with the desktop's value.
- Clocks: music and interlude positions use each machine's `Date.now()`; LAN machines keep close enough time.

## Internet relay

- The DM app connects out to a relay on a server the DM controls; the relay only receives what the player filter
  already produced. Contract shared by both sides: `src/sync/relayApi.ts` (`RELAY_API_VERSION` 5, routes, limits,
  file type allowlists, schemas, view frames); player messages are validated and rebuilt by `rebuildPlayerMessage`
  (`protocol.ts`) and rate-limited like on the LAN server, and DM messages pass unparsed behind their view list, so
  sync protocol bumps need no relay redeploy unless players send something new.
- View frames on the DM socket: `<view>[,<view>...]\n<message>`; DM → relay goes to the players of those views,
  relay → DM carries a player's rebuilt message under its view. Status frames `{relay: {players, views}}` (players per
  view) go to the DM on connect and whenever players or links change; uploads frames `{uploads: [PlayerUpload]}`
  (every waiting player upload, oldest first) on connect and whenever one arrives or is deleted
  (`relayNoticeSchema`).
- Relay (`server/`, Node 20+, `ws`): `createRelay({dmKey, dataDir})` (`relayServer.ts`: routes and DM login;
  `assets.ts`: bundle and assets, `playerUploads.ts`, `sockets.ts`, `links.ts`: links table and rates, `http.ts`: file
  answers), entry `relay.ts` (env `FOGWARDEN_DM_KEY`, `FOGWARDEN_RELAY_PORT`, `FOGWARDEN_RELAY_HOST`,
  `FOGWARDEN_RELAY_DATA`), bundled by `pnpm build:server` (`tools/build-server.ts`, esbuild) into
  `dist-server/relay.mjs`. Routes: `/health`; `/?t=<token>` and `/player.html` (uploaded player page, sets the
  `/asset` token cookie); `/assets/*` (uploaded bundle, public); `/asset/{area}/{path}?token=` (uploaded assets);
  `/ws` (players with `?token=`, the DM with the subprotocols `fogwarden-dm` + DM key, never in a logged URL); `PUT
/api/player-upload/{name}?token=` (player pictures, see "Player devices"). Player tokens are the keys of the links
  table. DM API with `Authorization: Bearer <key>`: `GET /api/session` (`{api, players}`), `PUT /api/links` (replaces
  the token → view table and the views that may upload, kept in `dataDir/links.json` across restarts; withdrawn
  tokens' sockets close with `RELAY_LINK_REVOKED`, reassigned ones with 1013), `POST /api/missing` (which upload
  targets differ by SHA-256), `PUT /api/asset/{area}/{path}` and `PUT /api/bundle/{path}` (hash header checked, 1 GiB
  limit `RELAY_MAX_UPLOAD_BYTES`, nginx `client_max_body_size 1024m` without request buffering, so refused bodies
  never reach the disk, 3 h request timeout, extension allowlist, `containedPath`, atomic rename), `GET` and `DELETE
/api/player-upload/{id}` (a waiting player upload; deleting a gone one is no error). The relay pings every 30 s,
  takes 8 sockets per link, drops players more than 16 MiB behind and compresses bundle text like the LAN server.
- Player bundle: `tools/vite-relay-plugin.ts` copies `relay.mjs` into `dist/` (so `pnpm build` fails without
  `build:server`, which `pnpm build` runs first) and writes `dist/player-bundle.json` (`playerFiles`: every built file
  reachable from the player page, which comes last). On connect the app reads them through the `frontend_file`
  command, hashes the bytes it read (the asset resolver rewrites HTML for the CSP, so the page differs from `dist/`)
  and uploads what changed, so app updates never need a relay redeploy.
- DM side: `useRelayStore` (`src/state/relayStore.ts`: `link`, `players`, `baseUrl`, `lastError`, `transport`) and
  `src/sync/relayClient.ts`: `fetchRelaySession` (refuses a relay of another API version with an "update the server"
  or "update the app" message), `pushRelayLinks` (links and `uploadViews`, on connect and whenever the links or the
  campaign's player features change), `RelayUploader` (`ensure(refs)` uploads assets plus glTF/GLB side files found by
  `modelSideFiles`, remembered per connection until `forget(path)`, which `watchDataFiles` calls for every data file
  the app writes or removes; broken assets hold no others back; refuses `history/` paths; `uploadBundle`) and
  `RelayTransport` (a `ViewSocketTransport` whose sends wait for the assets `collectAssetRefs` finds anywhere in the
  payload, and a `PlayerUploadSource` with the DM key). `DmApp` adds the transport to `startDmPublisher`. Plain
  `http://` URLs are refused except for loopback (the DM key would travel unencrypted).
- Setup (`src-tauri/src/deploy.rs`, `russh` with `ring`): templates `src-tauri/src/deploy/install.sh` and
  `fogwarden-relay.nginx.conf` filled with the validated domain, email and port; commands `deploy_write_files(folder,
setup)`, `deploy_host_key(host, port)` (`SHA256:` fingerprint, confirmed and stored in `settings.remote.knownHosts`
  by the UI), `deploy_run(request, events)` (uploads to `~/fogwarden-relay-setup/` with `cat` over exec, runs the
  script as root, directly or via `sudo`, streams lines to a `Channel`, returns the DM key from the
  `FOGWARDEN_DM_KEY=` line, which never reaches the log). The script refuses a relay port another process listens on,
  installs Node 22 (NodeSource) when needed, user and systemd unit `fogwarden-relay`, `/etc/fogwarden-relay/relay.env`
  with the DM key (kept on re-runs unless `newDmKey` is set), the nginx site (WebSocket upgrade on `/ws`) and, given
  an email, a certbot certificate. With `nginx-manager` on the path (HTTPS-only nginx built from site specs) it writes
  no nginx site: it validates `/etc/fogwarden-relay/fogwarden-relay.site.env` first, gets the certificate with
  `certbot certonly --webroot` (webroot read from the `acme-challenge` location in `nginx -T`, deploy hook reloads
  nginx), then `nginx-manager register` + `apply` and checks `/health` over HTTPS on 127.0.0.1.
- UI: `src/ui/server/OnlineSection.tsx` in Settings > Players (`src/ui/settings/PlayersSection.tsx`): Online (URL,
  DM key, connect, connection test via `/health` + `/api/session`, _Hand out links_) and _Set up a server…_ (dialog with
  domain, email, relay port and `DeployDialog`). Settings `remote` (schema
  v5): `url`, `dmKey` (stored with the secrets), `setup`, `ssh` (no password), `knownHosts`.

## Player devices

What players do on their own screens (player window, LAN and relay links); all of it reaches the DM through the
transports' `onPlayerRequest`, tagged with the view of the link it came over.

- Player requests (`PlayerRequest` in `protocol.ts`): `roll` (dice text, mode, label), `point` (map point), `move`
  (own combatant id, map point). `playerMessageSchema` bounds every field (dice `PLAYER_DICE_PATTERN`, label 40
  characters, coordinates within ±1,000,000 ft); `rebuildPlayerMessage(text, view)` additionally refuses rolls and
  moves from the party view and moves of another view's token. The LAN server (`rebuild_player_message` in
  `lan.rs`) and the relay apply the same rules and the same rate limit per link (`RateLimit`, `LinkTable.allow`).
- DM side: `startDmPublisher` passes requests to `handlePlayerRequest` (`src/sync/playerRequests.ts`): a roll is
  rolled with `rollDice`, logged ("Thorin rolls Perception 1d20+3: …", no undo step) and answered to that view as
  `rolled`; a point becomes a ping; a move is checked by `checkPlayerMove` (encounter `playersMoveTokens`, own
  visible placed player character, map present, no `moveObstacle`; the DM's drags skip the checks), snapped like a DM
  drag (`dragTokenPoint`, height above the ground kept), measured with the diagonal rule and applied as one undo step "Move <name>" with a log line; a refused move
  is a notice for the DM and that player. Errors go to `reportError`. Chat, notes and sheet edits: see below.
- Sheet: a character's view gets `PlayerEncounter.sheet` (`playerSheet`: exact hit points, AC, speeds and spell
  slots of the library creature via `creatureResources`, conditions, concentration, death saves at 0 HP) and, while
  the encounter allows moves, `ownMoves` (the diagonal rule). Only the view whose id is a shown player character's
  gets one (`ownCharacter`; never the party view). While the campaign shares full sheets
  (`campaign.playerFeatures.sheets`, off by default), `sheet.details` adds the full sheet (`characterDetails`:
  the sheet file or `sheetFromCreature`, plus the library texts of its spells): its `content` travels only when the
  view's `revision` changes (sheet file, creature or spell library changed) and in every resend, so encounter
  updates stay small; `usePlayerStore.details` keeps the content of the current revision. The Sheet tab of the
  player panel (`PlayerSheetTab`, `src/ui/player/PlayerSheet.tsx`) shows it: the Combat part and, with details,
  the parts of `SHEET_TABS` (`src/ui/sheet/CharacterSheetTabs.tsx`: Skills · Spells · Inventory · Features ·
  Notes; a new tab adds one entry), whose save and skill rows send `roll` (`1d20±bonus`, the name as label, the
  roll mode chosen there or in the Dice tab).
  The DM sees the same tabs read-only (`DmCharacterSheet`) in the campaign Party tab (book button per member) and
  Compendium > Players. In a campaign (the Party tab; in the Compendium for a member of the linked campaign's
  party) it shows the player's file: the sheet merged like the publisher's (`dmSheetDetails` →
  `detailsWithOverlay`), a line where the character stands between encounters (`sessionSummary`: HP, temporary HP,
  slots used, death saves at 0 HP, hit dice used), live from `usePlayerDataStore` or else from the file.
  `TurnBanner` shows while `activeCombatantId` is the sheet's character and vibrates phones
  (`navigator.vibrate`) once per turn.
- Player page layout (`PlayerApp`): the map fills a `.player-stage`; a character's own view adds `PlayerPanel`
  (`src/ui/player/PlayerPanel.tsx`), a 380 px column beside the map on laptops and a bottom sheet (75 % high)
  below 700 px, both collapsing to their header (on laptops a card over the map's top right corner). Header:
  portrait (the token picture), `PictureUpload` while allowed, name with hit points and AC (a chat unread count
  while collapsed), `VolumeControl` (`src/ui/player/PlayerSound.tsx`: speaker button, slider in a `Popover`; views
  without a panel have it bottom left) and the collapse button; below it `InitiativePrompt`
  (`src/ui/player/actions/`, shown while the DM asks). Tabs: Sheet (with `SelfEffects` under the condition chips
  while `selfEffects` is set),
  Chat (while the campaign has chat or shared rolls; unread count as the tab badge) and Dice (`DiceTab` in
  `src/ui/player/PlayerDice.tsx`: dice text, label, quick dice, roll modes, "Show everyone" while `sharedRolls`,
  then the roll history). `usePlayerRoll` checks a roll like the DM before sending; its refusal shows under the
  tab. `usePlayerStore.rollHistory` (`src/ui/player/rollHistory.ts`, `addSeenRoll`, newest first, 30 kept)
  holds the `rolled` answers and the roll lines of the chat; this view's shared roll merges its answer and its
  chat line into one entry whichever arrives first, and a resend adds nothing. `rollShown` is the newest roll
  that arrived live; `DiceOverlay` shows its total big over the map for 1.5 s (no movement under
  `prefers-reduced-motion`). The DM's own rolls are not marked shared in the log, so only player rolls show.
  The status corner shows only connection problems or "Waiting for the DM to show a map"; the first map on a
  device adds the view's name and "Hold the map to point at a spot" for 10 s once (`takeHint` and
  `POINT_HINT_KEY` in `src/ui/player/deviceHints.ts`, kept in `localStorage`).
- Turn order: while the DM shows it (`showTurnOrder`, in combat), `TurnOrderStrip` (`PlayerOverlays.tsx`) runs
  across the top of the map with the current combatant highlighted: big names in the party view, a compact strip
  scrolling sideways to the current turn in a character's view, which marks its own entry and the next one
  (`nextUpId` in `src/ui/player/turnOrder.ts`: the shown combatant after the current one, wrapping into the next
  round) and says "You're up next" when that is its character.
- Ruler: the Measure button top left of the map (M toggles it, Esc puts it away; `ShortcutHost` runs in the
  player page) sets `usePlayerPointer.measuring`; a press then starts `measure` instead of a ping or a token drag,
  dragging stretches it and it stays until the next press. `PlayerRuler` draws `MeasureRuler`
  (`src/render/MeasureRuler.tsx`, shared with the DM's ruler) with `measureLabel` (`src/core/rules/distance.ts`:
  grid distance by `encounter.diagonalRule`, then the straight distance). Nothing is sent.
- Pings: `usePingStore` (`src/state/pingStore.ts`, 3 s each) on both sides, drawn by `PingLayer`
  (`src/render/pings/`, every mode but the editor). The DM pings with Alt+click on the Play canvas; players hold the
  map 500 ms without moving 8 px (`playerPointer`, `src/ui/player/playerPointer.ts`; not while measuring). The
  publisher sends every new
  ping to `pingAudience(at, from, views, fogOf)`: the view that pointed and every view whose fog cell there is not
  unknown (no fog: every view).
- Own token moves: with `ownMoves` set, the player drags their token (`usePlayerPointer.drag`, ghost and distance in
  `PlayerDragOverlay`) and the drop is sent as `move`; the token moves when the DM's encounter update arrives. The
  switch is "Players move their own tokens" in Play's Table tab (`PlayerMovesToggle`, undoable).
- Handouts: files in `campaigns/<id>/handouts/` (`src/data/handouts.ts`: `listHandouts`, `importHandout`; kinds by
  extension in `src/core/handouts.ts`). Show to players in Play's Table tab (`ShowPanel` in `ShowMenu.tsx`, rendered
  by `TableTab`) picks one, an audience
  (everyone or one view) and shows or hides it through `useHandoutStore`; videos can also start Atmosphere's
  interlude. The publisher sends `handout` (text inline, pictures and videos as assets, which the relay transport
  uploads) to the audience and null to the other views; `HandoutOverlay` shows it until the player closes it, and a
  new show (new id) opens it again.
- Picture uploads: while the campaign allows it (`campaign.playerFeatures.uploads`, off by default; switches in
  the campaign Party tab, see Switches below), a character's view gets `PlayerEncounter.uploads` and `PictureUpload`
  (`src/ui/player/PictureUpload.tsx`, an icon button by the portrait in the panel header, progress and answer on a
  line below; only browser players, `uploadTo` from
  `src/app/player.tsx`) sends a picture with progress as `PUT /api/player-upload/<playerUploadName(file name)>?token=`.
  The LAN server and the relay take it only from a link whose view is in the pushed `uploadViews` (the linked
  characters while the switch is on; never the party view), by the first bytes (`sniffPicture`: PNG, JPEG,
  WebP; `sniff_picture`), at most 10 MB (`PLAYER_UPLOAD_MAX_BYTES`, refused as soon as exceeded), at most 20
  waiting per view (`PLAYER_UPLOAD_MAX_PENDING`, uploads still streaming count), with the player message rate
  limit per link, a name `isPlayerUploadName` accepts (shown only; the stored file is named by a random 128-bit
  id) and streamed to disk (relay: `dataDir/player-uploads/<view>/<id>` plus `<id>.json`, kept across restarts).
  Nothing reaches another player: only the DM reads or deletes uploads. DM side: `startPlayerUploads()` (`DmApp`,
  `src/state/playerUploadStore.ts`) merges the LAN server's and the relay's uploads frames into
  `usePlayerUploadStore.pending`; the Requests tab (below) previews each through `callDm({type: 'previewUpload'})`
  (a JPEG of at most 480 px, null when the webview cannot decode it, which blocks Accept), Accept
  (`acceptPlayerUpload`: needs the linked campaign and one of its characters, `checkPlayerUpload` compares bytes,
  size and type with the announcement, `storePlayerUpload` writes `campaigns/<id>/players/<view>/uploads/<id>.<type>`,
  then the server copy is deleted) or Reject (deleted). Accepted pictures of the session offer Portrait and Token
  (`applyPlayerPicture` → `importCreaturePicture` of the view's library character, then the creature listing
  refreshes); only then do players see it, like any token picture. Aurora `.dnd5e` files are not taken:
  `planAuroraImport` needs Aurora's element files, which only the DM's machine has.
- Switches: `PLAYER_FEATURES` (`src/ui/campaign/playerFeatureList.ts`: key, label, one line in player terms; a
  toggle per boolean, a mode select Never/At once/After you accept for `sheetEdits` and `selfEffects`) drives
  `PlayerFeaturesSection` (`src/ui/campaign/PlayerFeatures.tsx`, "What players can do" on the campaign Party tab)
  and `featureSummary` (`FeatureSummary` in `src/ui/players/`: one line for the linked campaign with Change → its
  Party tab, in the Players popover and Settings > Players). The publisher sends the matching flags only in a
  character's own `PlayerEncounter` (`featureFlags`); the party view gets none of them. Requests for a switched-off
  feature are refused by the DM with an app notice and a `notice` to that view ("Not done: …").
- Requests (`src/ui/players/RequestsPanel.tsx`): the Play Inspector's Requests tab (shown while the campaign
  reviews something or a request waits; badge = waiting count, `useRequestCount`) lists waiting sheet and condition
  changes and pictures oldest first, each with Accept and Reject (focused row: A, R, ↑ ↓), Accept all and Reject
  all per kind (`runEach`, one after another; Reject all asks first), and the pictures kept this session with
  Portrait and Token. The Play page lists them too while no encounter is open; the Players popover and Home show
  only the count (`RequestsLine`) with Review. `startRequestNotices()` (`DmApp`, desktop and remote DM) toasts
  once per arriving request (`requestNotice`, batched per tick). Every action is a `DmCall` (`src/sync/dmCalls.ts`:
  accept or reject an edit or upload, apply a picture, preview, rotate a link, link a campaign); `callDm` runs it
  here (`runDmCall`) or, on a remote DM, sends it through the mirror to the desktop, which runs it and answers.
- Requests beyond roll, point and move: `chat` (text 1..500, to `all` or `dm`), `note` (whole text ≤ 20,000),
  `roll.share`, `sheetEdit` (own combatant id, `sheetEditSchema` in `src/core/model/character.ts`, as the queue
  file stores it: `hp`, `tempHp`, `slotsUsed` {level 1..9},
  `hitDiceUsed`, `deathSaves` {0..3, 0..3}, `itemQuantity`/`itemEquipped` {index < 1000}, `currency` {coin};
  numbers 0..1,000,000), `selfEffect` (own combatant id, `selfEffectSchema`: `condition` {one of `CONDITIONS`,
  value} or `concentration` {spell ≤ 40 characters, value}) and `initiative` (own combatant id only).
  `rebuildPlayerMessage` and `rebuild_player_message` refuse chat, notes, rolls, sheet edits, own conditions and
  initiative from the party view and any of them naming another combatant; ranges and ownership are the DM's
  checks. `rolled` and roll chat lines carry the rolled `total`; every view's `PlayerEncounter` has the DM's
  `diagonalRule` (sync protocol 4).
- Chat (`src/sync/chat.ts`): lines live in `encounter.chat` (`chatLineSchema` `{id, at, from: view|null, name, to,
kind: say|roll, text}`, at most `CHAT_MAX_LINES` 200, `appendChat` drops the oldest with one whole-field
  replace; untracked by undo like the log). `to` is `all`, `dm` (a player's whisper) or a view id (the DM's
  whisper). `chatVisibleTo(line, view)`: never the party view; `all` reaches every character view, a player's
  whisper only its writer, a DM whisper only its view. `playerChatLines` also needs `chat` for said lines and
  `sharedRolls` for roll lines. The publisher sends `chatLines` per view: the lines after the last one that view
  got, or all of them with `reset` when that line is gone (other encounter, switch off) and in every resend of a
  character's view, even without lines; a page whose `view` changes character drops the old one's chat, notes and
  rolls. A shared roll (`roll.share` while `sharedRolls`) adds a `roll` line to everyone besides the log.
  DM: Chat tab next to Log in the Play inspector (`ChatPanel`, `src/ui/encounter/ChatPanel.tsx`: every line with
  its receivers, "Send to" everyone or one character view via `AudienceField`, shared with `ShowPanel`). Player:
  the Chat tab of the player panel (`PlayerChat`, `src/ui/player/PlayerChat.tsx`): lines, marked read while the
  tab shows, and with `chat` a box with "Only to the DM". Layout: `.player-bottom` holds the `.player-tools`
  stack bottom left of the map (the volume without a panel, "Tap to enable sound") and the status bottom right,
  wrapping the status below the stack where both do not fit; below 700 px it sits above the collapsed panel, and
  while the panel is open it hides everything but a broken-link status, which moves to the top.
- Player data (`src/sync/playerData.ts`, `usePlayerDataStore {campaignId, notes, overlays, pending}`): the
  publisher calls `ensurePlayerData(campaignId, view)` for each active character view, and `startViewLinks` for
  every party member of the open encounter's campaign once its party is read, so edits waiting since the last run
  show in the Requests tab before their players are back. It loads `notes.md`, `sheet.json` and `pending.json`
  once per campaign and view, sets the store only when read (so it is safe while publishing; text a player sent
  meanwhile wins, a newer queued edit of the same value replaces the stored one) and resolves then. Each view's
  file work runs one after the other (the load too, so a write asked for meanwhile keeps what the files held).
  `storePlayerNotes`/`storePlayerSheet` update the store and write through the repository; `updatePlayerSheet`
  changes an overlay in the store while it holds that campaign and view, else the file alone;
  `readPlayerSheet` reads one after earlier writes. `sendPlayerNotice(view, text)` reaches the view through every
  running publisher (`onPlayerNotice`).
- Notes: `note` needs `playerNotes` and a linked character view; the publisher sends `notes` to that view alone
  when they change and in resends. Player: the Notes tab of `SHEET_TABS` (`kind: 'notes'`, shown without the full
  sheet too; `sheetTabsFor`, `SheetTabBody`) uses `NotesEditor` (saves 800 ms after typing) and says the DM reads
  them. The text counts as saved once the DM's `notes` repeat it; until then `usePlayerStore.ownNote` keeps it,
  the tab says when it waits for a connection, and it goes out again after every resend (`resendNote`). Other
  requests that cannot leave show a notice (`createPlayerSend`), and the chat box keeps its text.
  DM: the campaign Party tab's sheet (`DmCharacterSheet` with `campaignId` and the member id) shows them read-only, live
  from the store or else from the file.
- Sheet edits (`src/sync/sheetEdits.ts`): `checkSheetEdit(ctx, view, request)` refuses unless `sheetEdits` is on,
  the combatant is the view's own shown character (`ownCharacter`) and the value is in range: HP ≤ max, temp HP
  ≤ 999, a slot level the creature has (`creatureResources`) and used ≤ its slots, hit dice used ≤ `level`, death
  saves only at 0 HP, items and coins only with full sheets and a loaded overlay, and not unchanged. Its `text`
  ("Thorin: HP 12 → 7") names the undo step and, with "(player)", the log line; `before` is the current value as
  JSON. Encounter values (`hp` with `settleHpChange` and `queueConcentrationChecks`, `tempHp`, `slotsUsed`,
  `deathSaves`) change in one `update`; overlay values (`hitDiceUsed`, items, coins; `overlayAfter`) go to
  `storePlayerSheet` with a log line. In `approve` mode `handleSheetEdit` queues the edit (`queueSheetEdit`: a
  newer edit of the same value, `sheetEditTarget`, replaces it; written to `pending.json`) and answers "Waiting for
  the DM"; asking for the value the character already has takes the queued edit back ("Taken back").
  The Requests tab (above) offers Accept
  (`acceptSheetEdit`: checks again; it throws and keeps the edit while something it needs is missing: no encounter
  open, the character not in it, the sheet or library not loaded, the switch off; it drops the edit with a notice
  and throws when it is no longer valid or the value is no longer `before`) and Reject (`rejectSheetEdit`); a
  finished edit leaves the queue and its file (`takeSheetEdit`). Every notice that answers
  an edit for good (refused, taken back, accepted, dropped, declined) carries it as `settles`. The publisher merges
  the overlay into the sent sheet (`detailsWithOverlay` → `applySheetOverlay`, memoised per overlay and library
  sheet) and sends `sheet.hitDice {used, max: level}`. Player: with `encounter.sheetEdits` the Combat tab shows
  `SheetNumber` steppers (`SheetEditNumber`) for HP, temp HP, death saves, slots used and hit dice spent, the
  Inventory tab for counts and coins plus an Equipped checkbox; in `approve` mode a hint says the DM accepts each
  change, and `usePlayerStore.waitingEdits` (`src/ui/player/waitingEdits.ts`) keeps each sent edit until a notice
  `settles` it, a resend's `waitingEdits` (the DM's queue for that view) replaces the list or the view's character
  changes: the field shows it "(waiting for the DM)" and the next step
  starts from it, while the DM's sheet still shows the value the player saw. Answers arrive as `notice` and show
  briefly at the top (`PlayerNotice`).
- Own conditions and concentration: `campaign.playerFeatures.selfEffects` (`off`/`auto`/`approve`, campaign v5,
  off by default) is a second switch over the sheet-edit machinery: `PlayerChange` (`playerChangeSchema`) is a
  `SheetEdit` or a `SelfEffect`, `changeMode(features, edit)` picks the switch, and `selfEffect` requests go to
  `handleSheetEdit` as `{combatantId, edit: effect}`. `checkSheetEdit` refuses unchanged values and concentration
  at 0 HP; the text reads "Thorin: poisoned", "Thorin: no longer poisoned", "Thorin: concentrating on Bless"
  (the spell only names it; `combatant.concentrating` stays a flag). Applied in one `update` (`setCondition` in
  `combatRules.ts`, shared with the DM's `toggleCondition`, also ends timed effects imposing a lifted condition)
  with the "(player)" log line; queued in `approve` mode in the same `pending.json` (player-pending v2) and
  accepted or rejected in the same DM list. The publisher sends `selfEffects` in the character's own
  `PlayerEncounter`. Player: `SelfEffects` (`src/ui/player/actions/SelfEffects.tsx`, in the Sheet tab under the
  condition chips) has a chip per condition and Concentrate / Stop concentrating with an optional spell box; in
  `approve` mode a change shows dashed until a notice `settles` it (`waitingEdits` keyed by `sheetEditTarget`,
  e.g. `condition:prone`).
- Own initiative: while `campaign.playerFeatures.ownInitiative` is on (off by default), `rollInitiativeFor(null)`
  (`combatantCommands.ts`, Roll initiative and Roll for everyone) rolls every combatant except the shown player
  characters whose view is connected (`useConnectedViewsStore` in `src/sync/connectedViews.ts`: the views with a
  receiver on any transport, set by the publisher, mirrored to the remote DM); those get `initiative: null` and
  their ids in `encounter.initiativeAsked` (encounter v9), all in the one "Roll initiative" undo step.
  `missingInitiative(encounter)` (asked and still without initiative, so a typed value ends the asking too) gives
  that view `askInitiative` in its own `PlayerEncounter`; `InitiativePrompt`
  (`src/ui/player/actions/InitiativePrompt.tsx`, top of the player panel) sends `initiative`. The DM app refuses
  it unless the switch is on, the combatant is the view's own character and still missing, then rolls
  `1d20 + Dex modifier` from the creature itself (`rollAskedInitiative`: log line "… (player)", undo step
  "Initiative of Thorin", sorted) and answers `rolled` with the total, so a player cannot choose a number. The
  Initiative strip shows "Waiting for …" with Roll for them (`rollInitiativeFor(ids)`, which also clears the
  asking) and "player" in the empty initiative boxes; disconnected characters and monsters roll at once as before.
  End combat clears the list. Everything is encounter state, so the remote DM sees and does the same.

## UI registries

- Compendium tabs: `COMPENDIUM_TABS` (`src/ui/pages/CompendiumPage.tsx`: id, label, icon, library kinds for load
  problems, `Body`, optional `Actions` shown after the tab bar, so switching tabs never moves a tab) and the
  `CompendiumTab` union in `appStore.ts`.
- Routes: `Route` union in `src/state/appStore.ts` + `Page` switch in `src/ui/DmApp.tsx`; `campaigns` takes an
  optional `tab` (`CampaignTab`) to open a campaign on that tab.
- Home (`src/ui/home/HomePage.tsx`, default route): Continue card (`settings.lastEncounter`), recent maps and
  encounters, `FirstSteps` (progress in `settings.onboarding`, `completeOnboardingStep(step)`; step `srdData` opens
  the D&D 5e API import and is done when an import wrote something), drop zone, a Players card (`WindowLine`,
  `LanLine`, `OnlineLine`, `HandOutLine`, `RequestsLine` from `src/ui/shell/PlayerLines.tsx`, shared with the rail's
  `PlayersMenu`, which adds `FeatureSummary`; live from `usePlayerWindowStore`, `useLanStore`, `useRelayStore`).
  `openSampleEncounter()`
  (`onboarding.ts`) calls `ensureSampleCampaign(repository)` (`sampleCampaign.ts`). Before building encounters it
  imports the sample's monsters (`SAMPLE_MONSTER_INDEXES`) with `importApiMonsters`, which skips present ones; a
  failed download becomes an error asking to check the internet connection. While campaign `sample-campaign` does
  not exist it creates all of it (notes, journal, quests, people and places, calendar; encounters
  `sample-goblin-ambush`, `sample-night-vigil`, `sample-midnight-rite` built in `sampleContent.ts`; `campaign.json`
  written last so a failed run starts over); afterwards it only recreates a missing `sample-goblin-ambush`. Then it
  opens the goblin ambush. A shipped map's Delete (`MapLibrary.tsx`) turns its pack off after a confirm naming the
  rest of the pack.
- New map wizard: `openNewMapWizard(files?)` (`src/ui/library/NewMapWizard.tsx`, host in `DmApp`); image → grid
  (`calibrateFromSquare` from a drag or two clicks, SVG overlay in image pixels) → `createCalibratedMap`
  (`mapImport.ts`) saves the map already calibrated. A Universal VTT file skips the grid ("Check grid" opens it with
  the file's calibration), takes an optional `.dam` (picked or dropped with it), shows the Objects step when the
  project has objects and summarises walls, doors, windows and lights. File drops use `useFileDrop`
  (`src/ui/library/fileDrop.ts`, `isMapSourceFile`, `isDamFile`).
- Form fields: `src/ui/components/fields.tsx` (`NumberField`, `TextField`, `SelectField`, `CheckboxField`,
  `SliderField`, `ColorField`, `Field`); errors: `useAppStore.getState().reportError(error)`.

## Conventions

One `return` per function (error `throw`s allowed), no
`continue`, `break` only in `switch`, lines ≤ 120, `//` comments ≤ 80 columns and explain _why_, no swallowed errors,
no stubs/TODOs. Format with `pnpm format`; check with `pnpm typecheck`, `pnpm lint`, `pnpm test`.

## Sound and atmosphere

- Pure rules in `src/core/atmosphere/`: `playlist.ts` (`MusicState`, `activeMood(atmosphere, inCombat)`,
  `followMood`, `nextTrack`, `setPlaying`, `musicPosition`, equal-power `crossfadeGains`), `ambient.ts`
  (`distanceToPolygon`, `ambientGain`: full inside, `(1 - d/radius)^2` beyond, nearest listener;
  `ambientListeners`: the viewing character, or every placed PC for the party), `timeOfDay.ts` (`dayPhase`,
  `daylight`, `sceneLightLevel`: the darker of map and daylight, `sceneMinute`: the calendar wins),
  `soundLibrary.ts`, `media.ts` (`isVideoAsset`, audio and video extensions).
- Scene state per encounter: `encounter.atmosphere` `{mood, combatMood, minute, weather}`; the music follows
  `activeMood` (combat = `round > 0`), so Start/End combat switch it without hooks. DM runtime `startDmSound()`
  (`src/sound/dmSound.ts`, in `DmApp`) loads `useSoundStore` (`src/sound/soundStore.ts`; files via
  `src/data/soundFiles.ts` from `repository.librarySources()`; edits read the user's `sounds.json` first, one after
  another, and fail while it cannot be read) and plays through `AudioOutput`
  (`src/sound/audioOutput.ts`: media elements, 2.5 s crossfade, effects, ambient loops, blocked autoplay reported
  by `onBlocked`) at `settings.audio.volume * dmVolume`. Interludes: `startInterlude(asset)` / `stopInterlude()`
  (`src/sound/interlude.ts`, used by Show).
- Sync: `startAtmospherePublisher(transports)` (`src/sync/atmospherePublisher.ts`) sends `audio` (track, position
  at sending time, playing, master volume), `sfx`, `scene` (`minute`, `weather`) and `interlude` (with `id`, the
  DM's `startedAtMs`, so a resend of the same interlude does not restart it in `usePlayerStore`) to every view, on
  change and on resend; `view` carries `combatantId`. The player page keeps them in `usePlayerStore`;
  `PlayerSound` plays them at master × the device's own volume (`localStorage`) and computes the ambience from the
  received map, combatants and `viewCombatantId`; `InterludeVideo` shows the interlude fullscreen.
- Light: `MapView` takes `minute` (intensity from `daylight`, color `skyTint`); `startFogTracker` gives the worker
  `sceneLightLevel(minute, map.ambientLight)`. Weather: `WeatherLayer` (`src/render/weather/`) is one full-screen
  shader quad (procedural rain streaks, snow flakes, value-noise fog): one draw call and one uniform update per
  frame whatever the map size; editor views draw none.
- Video battlemaps: `useProjectionUniforms` loads `.mp4`/`.webm` images with `loadVideoTexture` (muted, looping,
  no mipmaps); `AssetImage` shows their first frame. LAN `asset_mime` and `RELAY_ASSET_TYPES` include audio and
  video; LAN (`byte_range`) and relay (`byteRange`) serve single byte ranges.

## Updates

- `tauri-plugin-updater` reads `latest.json` of the latest GitHub release (`plugins.updater` in `tauri.conf.json`:
  endpoint, public key, passive NSIS install); `tauri-plugin-process` restarts. Only the DM window has the
  `updater:default` and `process:allow-restart` permissions. On Linux it replaces the running AppImage, or installs
  the `.deb` with `pkexec dpkg -i` when the app was installed from it: the plugin looks up
  `<os>-<arch>-<bundle type>` (`linux-x86_64-deb`) before `<os>-<arch>` (`linux-x86_64`, the AppImage).
- `src/core/updates.ts`: `autoCheckDecision(settings.updates, now, playing)` → `check` | `wait` | `skip` (switched
  off or checked within 24 h: skip; Play with combat running: wait).
- `src/state/updateStore.ts`: `useUpdateStore` (`status`, `check()`, `install()`: `flushPendingWrites`, `download`,
  flush, `install`, flush, `relaunch`); check and install failures become a `failed` status with a plain message.
  `startAutoUpdateCheck()` (desktop, started in `DmApp`) decides once per app start, stamps
  `settings.updates.lastCheck` and reports a found version or a failure as a notice.
- Bundles: `tauri.conf.json` builds the NSIS installer (`icons/icon.ico`); `tauri.linux.conf.json`, which Tauri
  merges over it on Linux, builds an AppImage and a `.deb` with the PNG icons (the Linux window icon is the first
  `.png`, so the build fails without one). The AppImage bundles GStreamer (`bundleMediaFramework`) because WebKitGTK
  plays audio and video through it; the `.deb` recommends the GStreamer plugins instead. `createUpdaterArtifacts`
  signs every bundle.
- Release: `tools/package.ts` builds with the signing key (`TAURI_SIGNING_PRIVATE_KEY*` env or
  `data-local/signing/fogwarden.key`) for this OS (`windows-x86_64` or `linux-x86_64`, x64 only) and copies its
  installers (`platformInstallers`) with their `.sig` to `artifacts/`, named with `-<revision>` before the
  extension. It writes `latest-<platform>.json` and the same content as `latest.json` (`tools/updateManifest.ts`:
  notes = the newest `CHANGELOG.md` section, which must be headed `## <version>`, else packaging stops before the
  build; URL = asset of release `v<version>`), so a one-OS release needs nothing else. `tools/mergeManifests.ts`
  (`pnpm release:manifest`) merges every `latest-*.json` in `artifacts/` into `latest.json` (newest `pub_date`,
  all platforms; differing versions or notes throw). Release builds ship without source maps.
  `tools/set-version.ts` sets the version in `package.json`, `tauri.conf.json`, `Cargo.toml` and `Cargo.lock`.
- CI (`.github/workflows/`): `ci.yml` runs typecheck, lint, the Vitest suite and `cargo test --no-default-features`
  on Ubuntu 22.04 for pushes and pull requests to `develop` and `main`. `release.yml` (tags `v*`, or by hand with
  `publish` off for a dry run) runs `pnpm package` on `windows-latest` and `ubuntu-22.04` with the signing secrets,
  merges the manifests and publishes the release `v<version>` with `gh release create`, the notes from
  `latest.json`. Ubuntu 22.04 is the oldest base with WebKitGTK 4.1, which keeps the AppImage's glibc floor low.
