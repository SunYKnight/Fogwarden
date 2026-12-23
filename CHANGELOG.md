# Changelog

## Unreleased

### Added

- **Hand out links**: one card per character with QR codes for LAN and online, printable.
- Play's **Requests** tab collects players' sheet changes and pictures, with Accept all / Reject all; a toast says
  when one arrives.
- Players can set their own conditions and concentration, and roll their own initiative (both off by default, at once
  or after the DM's OK); the app rolls the dice, so results can't be faked.
- Player page for laptops: map with a Sheet · Chat · Dice side panel, roll history and a large dice result, turn
  order strip with "You're up next", and a ruler only the player sees.
- **Build with Aurora…** (Compendium > Players, desktop): create player characters from Aurora Builder's element
  files, with every choice of race, class, background, feats and features, a live stat block, equipment and spells;
  **Level up…** adds levels (also multiclass) to built and imported Aurora characters. Characters are saved as
  Aurora `.dnd5e` files in My content.
- **Attack target mode**: an attack button asks for the target (crosshair, Esc cancels), rolls against its AC and
  shows "Goblin 1 hits Thorin with Scimitar (18 vs AC 18): 3 slashing" with **Apply damage**; warnings for targets
  beyond reach or range and for attacks out of turn. Selecting a creature never targets it.
- Faster combat: type a number and Enter or `-` to damage the selection, `+` to heal; Shift+click selects a group
  for one damage, heal or half-on-save; **Group identical monsters** for initiative; the Add dialog adds several
  different creatures at once.
- **View as** in Play's toolbar shows the map exactly as the party or one character sees it.
- Player privacy (Play › Table › Players): enemies as real names, "Enemy 1, 2 …" or no names; enemy health hidden
  from players by default.
- Player pages: the map centres on the own token (marked "You") on connect and each turn, **Find me**, a turn helper
  (move, action, bonus action, reaction, attack buttons), the initiative result after rolling, quick rolls for
  attacks, saves and skills, and labelled Measure, Volume and More buttons.
- Rules tooltips on terms such as AC, temporary HP, concentration, adjusted XP and every condition.
- A guided first session in the sample encounter, from placing tokens to showing the players.
- **New item** and **New spell** in the Compendium, with Edit, Duplicate and Delete; editing a pack entry makes your
  copy, which can be reverted.
- Spell and item names in stat blocks, the DM's character sheets and the players' own sheets open their Compendium
  text.
- **Map effects** that change play: Smoke, Fog Cloud, Darkness, Web, Spike Growth, Grease, difficult terrain, dim
  light and custom effects in Play's Area picker. Fog and smoke block sight, magical darkness puts out lights
  inside it, difficult terrain counts double in "Moved". Effects that are always there belong to the map (also
  addable from Play); cast and thrown ones belong to the encounter, with a source, rounds or concentration.
- Fixed lights (torches, fireplaces) switch on and off in Play: click the light, or use the Lights list in the
  Areas tab, which also lists doors and windows; tokens get a one-click torch.
- **Wall textures**: twelve built-in looks (CC0, with relief) and your own pictures as tiling textures for walls,
  roofs and cliffs, chosen from swatches; "Set all walls to" and a wall look for imported maps (stone by default);
  Shift+click selects several walls. **Cutaway** in 3D lowers walls and hides roofs.

### Changed

- The Party tab's player switches are called **What players can do** and are open by default; the Players popover
  and Settings > Players show a summary.
- Player links are handed out from cards instead of picking a view and copying its link.
- The relay needs a redeploy for the new player messages (own conditions and initiative).
- Monsters are numbered 1, 2, 3 … instead of random numbers; token labels are readable and drop the
  "(dwarf fighter)" part; characters without a picture show initials in the top view.
- The creature dock's **Stats** tab shows the stat block (Edit opens the form); **Effects** is the one place for
  conditions (with exhaustion level), concentration and timed effects.
- The log reads oldest first, grouped by round, with dice details muted; the Encounter tab follows Set up · Combat ·
  Wrap up.
- The sample campaign has a party of three level 3 characters with full sheets, attacks and spells.
- One accent button per screen on Home and in the Players popover; the inspector tabs fit one row; party switches
  sit next to their labels; turn order is shown to players by default.
- Markdown keeps wrapped list lines inside their item; shipped maps can't be deleted (your copy can be reverted).
- Player characters' stat blocks show their level instead of "Challenge 0"; the creature editor hides monster-only
  fields for them and puts the speeds on one row.
- Add combatants lists player characters only on the Player character tab; after a fight the Encounter tab keeps
  a "Last fight" summary and agrees with the header's Set up · Combat · Wrap up.
- Players see their exhaustion level; the initiative result on a player page is always the initiative roll.
- Row delete buttons are quiet icons; the D&D 5e API import leaves the monster pictures (580 MB) unticked.
- **Build with Aurora…** is a guided flow (Race, Class, Abilities, Background, Features, Spells, Equipment, Review)
  with searchable pickers that show descriptions before choosing, point buy, standard array or rolled abilities, and
  a live summary; level-up opens on the new level's choices.
- The Aurora import keeps each character's `.dnd5e` file in the pack, so imported characters can level up in
  Fogwarden. Multiclass hit points use each class's own hit die and rolls, `level:<class>` stats count that class's
  levels, and darkvision from element files that define it is no longer counted twice.

### Fixed

Players and online play:

- Any request with a broken address could stop the internet relay. **Run the server setup again** to update it.
- Long player notes no longer disconnect the player, and notes, chat, rolls and moves no longer vanish silently while
  the connection is down.
- Players no longer see furniture, windows, bars, roofs or light from rooms they have not explored.
- Player pages no longer receive area save DCs and damage or the names in your map.
- Player link and relay keys left the data folder. If you ever used the DM link for a laptop, player links change
  once: hand out the new ones and run the server setup again with **New DM key**. On another computer sharing the
  data folder, enter the DM key once.
- One broken picture no longer keeps the others from online players, and replaced pictures reach them.
- Phones that vanish from the LAN are noticed within a minute; a link can be open in at most 8 pages at once.
- Player pages load faster and show current chat and waiting changes after a reconnect; pages from before an app
  update ask for a reload.
- Accepting a player's change no longer loses it when it can't be applied yet, and Accept all counts only what was
  applied.
- A second DM screen can no longer change the wrong creature, refuses changes while disconnected, and stays in step
  with handouts and music.

Your data:

- Changing an area in Play no longer undoes edits made in the map editor.
- Importing a model, sound or picture with a name already used on the map no longer replaces the first one.
- Switching or copying the data folder saves everything first and opens the new folder's own last encounter.
- Closing the window and installing an update wait for all unsaved work, including notes you are typing.
- Deleting or re-importing something keeps its last content in the version history, even if edited the same day;
  restoring a character also brings back its Aurora build.
- Journal lines added by Play are no longer lost while you edit notes, and appear in the open tab.
- Playing an encounter while its map is missing no longer deletes its explored fog.
- One broken `sounds.json` no longer silences the other packs or empties your own sounds.
- Creature pictures you changed are no longer replaced by old ones at start, and a deleted open encounter no longer
  leaves a folder behind.
- A crash while saving a map can no longer distort its terrain.
- The app opens only files and folders you picked; choose your Dungeon Alchemist model folder once more.

Combat and maps:

- Stable characters start again at zero death saves; critical hits at 0 HP count as two failures, and massive damage
  kills outright.
- Incapacitating conditions end concentration and its areas; timed effects keep their remaining rounds after End
  combat; removing the creature whose turn it is starts the next turn in full.
- A typed damage amount no longer carries over to another creature.
- "Occludes sight" and "Blocks movement" work: props hide what is behind them, and players can't drag their token
  through walls, closed doors or blocking props. Trees and other plants on your maps stay see-through.
- Tokens stand on raised floors and walkable props; difficult terrain counts for every square of a Large or bigger
  creature.
- Undoing a grid size change restores the terrain exactly.
- Shadows stay correct when a light's radius changes, and a map where nothing moves no longer keeps the graphics card
  busy.
- Dialogs and popovers work with the keyboard; random tables show the name of their pack.

## 0.2.0

### Added

- Online play is no longer hidden: the relay was set up and tested on a real server.
- Optional per-campaign player features (Party tab, all off by default): full character sheets, chat with whispers,
  shared rolls, player notes, players editing their sheet (at once or after the DM's OK) and picture uploads the DM
  accepts as portrait or token.
- Second DM screen: a laptop on the LAN opens the full DM app from the desktop with a DM link and controls it; the
  desktop keeps the data and computes vision and fog.
- Home shows the player window, LAN and online state in a Players card.
- Party members keep their hit points, temporary HP, used spell slots, death saves and hit dice from one encounter
  to the next (**+ Add > Add party**); the Calendar's long rest restores them. This also applies to your own changes.

### Changed

- The relay needs a redeploy (API version 5, for picture uploads); the app refuses the older relay.
- The relay install script works on servers whose nginx is run by nginx-manager: it registers an HTTPS-only site
  spec and gets the certificate through the existing ACME webroot instead of adding its own nginx site. It also
  refuses a relay port another service already listens on.

## 0.1.3

### Added

- Linux: Fogwarden runs on x86_64 Linux (glibc 2.35+, e.g. Ubuntu 22.04) as a self-updating AppImage or a `.deb`.
  Dungeon Alchemist is also found in Linux Steam libraries (native, `~/.local/share/Steam` and Flatpak).
- Releases are built and published by GitHub Actions for Windows and Linux; every push and pull request to
  `develop` and `main` runs the type check, lint and tests.

### Fixed

- Journal timeline times are always written as 24-hour `HH:MM`; they followed the system language before
  (e.g. `05:10 PM`).

## 0.1.2

### Fixed

- A settings.json the app cannot read (damaged, or written by a newer Fogwarden, e.g. after going back to an older
  version) is no longer replaced by default settings on the next change, which lost the player link secret, pack
  order and graphics choices. Changes are refused with a notice until the file is fixed or restored under Settings
  › Data › Version history.

## 0.1.1

### Added

- Play › Encounter tab: **Notes** for the encounter (setup, tactics, treasure; Markdown with Write/Preview), seen
  only by the DM. Encounter notes were stored before but not shown anywhere.
- Settings › Graphics › Advanced: **texture size** (1024/2048/4096 px for battlemaps, token pictures and 3D model
  textures; exports keep full size, with the graphics memory it saves), **shadow quality** (256/512/1024 px shadow
  maps), **antialiasing** on/off and a **frame rate limit** (15 or 30 fps). Low uses 15 fps, no antialiasing and
  1024 px textures; Medium 30 fps and 2048 px.

## 0.1.0

First release. Fogwarden is a Windows desktop app for a 5e Dungeon Master:

- Turn a 2D battlemap into a 3D scene: calibrate the grid, sculpt terrain, draw walls, doors, windows, rooms and
  lights, place 3D models; the picture stays projected onto every surface.
- Import maps from Dungeon Alchemist, Dungeondraft, DungeonFog and other Universal VTT tools with their walls, doors
  and lights; export maps for Blender or other VTTs.
- Run encounters: initiative, hit points, conditions, attacks and dice with a log, area templates with saves, timed
  effects, concentration, death saves, difficulty, XP and loot.
- Show players a fog-of-war view on a second screen or in browsers on the local network, one view per character,
  with their sheet, dice, pings, handouts, music and weather.
- Keep campaigns: party, a session journal that Play fills in, people and places, quests and an in-game calendar.
- Look up creatures, player characters, items, spells, area templates and random tables; get the SRD 5.1 from the
  D&D 5e API and your characters and books from Aurora Builder.
- Everything is plain files in a data folder you choose, with a 30-day version history; the app updates itself from
  GitHub Releases.

### Added

- **Home and navigation**: Home is the current campaign's dashboard (Continue, Next session with unfinished
  encounters, open quests and a quick journal note, Recent maps; Import… or drop files anywhere). Its first steps
  follow a new DM's order: data folder, SRD rules content, player characters, campaign, map from an image; the
  sample encounter is optional. Rail: Home · Compendium · Campaigns · Maps · Play, with Search, Players and Settings
  at the bottom. Ctrl+K finds every command, creature, spell, item, map, campaign and encounter by name.
- **Map editor**: step tabs Ground · Walls · Areas · Light & objects with labelled tools; terrain sculpting (raise,
  lower, smooth, flatten, ramp, terrace, noise); walls with doors, windows, portcullises and arrow slits; rooms with
  floors and roofs that peel away in play; regions (hazards, notes, light, sound); lights with shadows; glTF/GLB
  props (drop them on the canvas). Map settings: grid, lighting, ground, and replacing the battlemap with another
  picture or a looping MP4/WebM video. Undo/redo, autosave, status bar, `?` lists the keys.
- **New map wizard**: image → grid (drag one square or click two corners) → done, from Home, the Maps page or a
  dropped image. Battlemaps above 4096 px are stored reduced, calibration scaled along; the original stays untouched.
- **Map imports**: Universal VTT (`.dd2vtt`, `.df2vtt`, `.uvtt` from Dungeon Alchemist, Dungeondraft, DungeonFog,
  Arkenforge, MapForge) with walls, doors, windows, lights and ambient light; Dungeon Alchemist Foundry export
  folders as one map per floor. A Dungeon Alchemist project (`.dam`) adds ground heights, the ground level's
  buildings (rooms, storey-high walls on the true outlines, doors, windows, pillars) and its objects as props with a
  model chosen per object kind. With Dungeon Alchemist installed, kinds get its names and sizes; **Auto-assign
  stand-ins** picks shipped CC0 models, **Get realistic models…** downloads 23 CC0 models from Poly Haven. Upper
  floors are not imported.
- **Map export** (Maps page or the editor's ⋯ menu): 3D model (`.glb` in meters, opens in Blender), Universal VTT
  (`.dd2vtt`) or image (`.png`, grid optional).
- **Play**: initiative list with Previous / Next turn, Roll initiative and Start combat; Add combatants (library,
  Add party, player characters, by hand) rates the encounter Trivial to Deadly (DMG 2014). A creature dock under the
  map shows the selected creature: HP, AC, Damage / Heal / Temp, conditions and tabs Actions · Effects · Token ·
  Stats · Notes. Attack rolls show every die and modifier and ask for the target ("vs AC 15: hit"). Timed effects,
  concentration saves, legendary actions, recharge abilities, spell slots and daily uses from the stat block, lair
  action reminder, death saves, carried lights, movement this turn by the diagonal rule. Area templates may carry a
  saving throw; the Areas tab rolls the saves and applies damage with resistances. End combat splits XP and logs
  loot (typed, rolled on a table or a random item). Monsters get random numbers ("Goblin 37"). **Change map…** gives
  an encounter another map. Undo/redo for moves, HP, conditions, initiative, areas and doors.
- **Doors and tokens**: doors and windows are outlined on the DM's map; click opens or closes, Shift+click locks.
  Tokens are discs in the top view and upright standees in 3D (Settings > Rules switches); creatures without a
  picture show a creature type icon with their number. Players see health as the name tag's colour, not as HP bars.
- **Player view**: player window on a second screen (Esc closes it) and browsers on the local network (link and QR
  code). Each link shows the party's view or one character's: line of sight, light levels, darkvision, blindsight,
  tremorsense, truesight, magical darkness, explored areas per character, DM reveal and hide. Links stay valid
  across restarts; party members keep theirs for the whole campaign. A character's link shows its sheet (HP, AC,
  conditions, death saves, spell slots) with dice the DM rolls and logs, a "Your turn" banner, pings (hold the map;
  the DM Alt+clicks), dragging the own token when allowed, and handouts (pictures, videos, text).
- **Sound and atmosphere**: music by mood with crossfades (combat mood on Start combat), a sound board, sound regions
  that fade with distance, time of day following the campaign calendar, weather (rain, snow, fog) and fullscreen
  interlude videos. Players hear it at their own volume.
- **Campaigns**: tabs Encounters · Party · Journal · People & places · Quests · Calendar. Play writes combat start
  and end, fallen combatants, XP, loot and deaths into the session journal. Harptos or Gregorian calendar with
  rests and events. A campaign exports to one `.zip` with the My content maps, creatures and pictures it uses (packs
  are named, not copied) and imports as a replacement or a copy. "Try the sample encounter" builds the sample
  campaign "The chapel in the woods".
- **Compendium**: tabs Creatures, Players, Items, Spells, Area templates and Tables, with filters, source badges and
  pictures. Creature editor and stat block; stat block import from text, checked while typing; pictures from the D&D
  5e API or from a folder, matched by name. Random tables are text files with weights, dice ranges and rolls on
  other tables.
- **D&D 5e API import**: monsters, spells, spell area templates, magic items, equipment and, optionally, the
  monster pictures from dnd5eapi.co (SRD 5.1) into the pack "D&D 5e API (SRD 5.1)"; each part has a checkbox,
  progress and Cancel.
- **Aurora Builder import** (desktop): player characters with AC, HP, saves, skills, attacks, spell slots and
  portrait computed like Aurora, items, spells and the portrait library into the pack "Aurora Builder"; only ticked
  parts are replaced. Import again after a level-up.
- **Content packs** (Settings > Content): folders or `.zip` files with `pack.json`; switch packs or single kinds
  on and off, order them, export, import and remove. **Hide duplicates** keeps one entry per name from the highest
  pack. Shipped packs: five SRD 5.1 area templates, CC0 stand-in models, the sample map.
- **Data folder**: plain files (stat block text, Markdown, JSON, PNG heightmaps and fog masks) named after the
  document (`goblin-boss.txt`) in a folder you choose, e.g. a synced one. Before the app changes or deletes a file it
  keeps the previous version for 30 days (at most 2 GB); Settings > Data > Version history… restores it.
- **Settings**: one section at a time (Data · Players · Graphics · Audio · Rules · Content · About). Graphics presets
  (lights with shadows, resolution, prop shadows) for slow graphics cards.
- **Updates**: Settings > About checks GitHub Releases (also once a day on start, waiting while combat runs) and
  installs signed updates after saving open work.
- **Online play** over the internet through a relay on your own server (set up over SSH) is built but hidden in this
  release until it has been tested against a real server.

### Changed

- Replaces the WPF proof of concept `240722_DnD_DMTool`; its data folder is not imported.
- Release tooling: `pnpm package` refuses a changelog whose newest section is not the released version,
  `pnpm set-version` also bumps `src-tauri/Cargo.lock`, and release builds ship without source maps.

### Fixed

- Closing the DM window saves pending map and encounter edits first; a failed save or a declined "discard changes?"
  keeps the window open. Leaving the map editor after a failed save keeps the map open.
- Autosaves no longer overlap or mark the next map's or encounter's edits as saved; explored fog is no longer lost.
- Campaign notes, journal, people and places, quests, party and campaign name no longer lose an edit to another
  field's save; failed note saves are retried. Calendar Undo, Set date, Rest and double clicks behave.
- Clicking Create, New session, Duplicate, New template or "Save and edit" twice no longer creates two of anything.
- Fields edited while a creature saves are kept; invalid damage dice no longer crash the creature editor.
- A broken `settings.json` or `library/portraits.json` shows an error and uses defaults instead of hanging on
  "Loading…"; a map or encounter that fails to load offers a way back.
- If the chosen data folder is missing or `bootstrap.json` is broken, the app starts with the default data folder
  and says so.
- Saved files are flushed to disk before they replace the old version; saving, history and data folder copies no
  longer freeze the windows; "Copy data root" keeps the history's shared contents shared. Command-line tools keep
  replaced versions in the history and refuse to write into `history/`. Interrupted file layout conversions are
  redone; failed pack or campaign imports keep their verified staging copy.
- Pack and campaign archives that unpack larger than stated, overlap, exceed 2 GiB or have names Windows cannot
  store are refused.
- LAN: DM-only files (fog masks, heightmaps, version history) can no longer be fetched through other spellings of
  their path; imported campaign pictures and models reach players; audio and video play on iPhone and iPad;
  stopping the server no longer hangs.
- The player window can only read the data folder; it cannot call the DM's storage, history, LAN or deploy
  commands.
- Every party member has a working player link, also outside the open encounter and after a restart. Reconnecting
  devices no longer restart interlude videos or make other devices download the map again. A player's unreadable
  dice become a notice to the DM. Link tables pushed to the LAN server and the relay always end with the newest.
- Relay: oversized or malformed player frames no longer crash it; withdrawn links can no longer act while closing;
  disconnecting while connecting really cancels.
- The players' map no longer flashes blank when the DM opens a secret door or hides a combatant.
- Keyboard shortcuts no longer act behind dialogs and menus, and a held key no longer repeats them; dialogs keep
  focus inside, Enter confirms, Esc closes only the innermost one.
- Stat block import, calendar editor, random tables, glTF, Aurora and heightmap imports report bad input instead
  of misreading it or crashing; glTF files needing Draco, meshopt or KTX2 decoders are refused with a message.
- Roofs no longer peel away in top view unless the camera or a token is inside; token name labels no longer
  overlap; a light with no range no longer lights its own square. Sculpting no longer rebuilds walls, rooms and
  lights on every dab; oversized grids are refused instead of exhausting memory; a video battlemap that cannot play
  releases its decoder.
- Dragging across one grid square calibrates the grid; sliders and colour pickers make one undo step per drag.
- Combat: removing the combatant whose turn it is, when last in the order, starts the next round at the top;
  spawned combatants follow creature picture changes; ended fights show "Ended · N rounds".
- Imports: the Dungeon Alchemist folder import waits for its object choices and keeps maps imported before a
  failing floor; an interrupted Poly Haven download is fetched again; a WebP replacement battlemap works.
- Lists no longer show an older listing that finished loading late; random table Revert shows the pack's entries.
- Wording and singular counts ("1 player"), one accent button per screen, list rows selectable with Enter or
  Space, and screen reader labels throughout; underscores inside words no longer turn into italics; a crashing
  dialog shows its error instead of blanking the window.
