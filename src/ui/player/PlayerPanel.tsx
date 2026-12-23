import { useState } from 'react';
import type { RollMode } from '@/core/rules/dice';
import type { PlayerEncounter, PlayerSheet } from '@/sync/protocol';
import { AssetImage } from '../components/AssetImage';
import { Button, Icon, Tabs, type TabSpec } from '../kit';
import { InitiativePrompt } from './actions/InitiativePrompt';
import { TurnHelper } from './actions/TurnHelper';
import { PictureUpload, type UploadTarget } from './PictureUpload';
import { PlayerChat } from './PlayerChat';
import { DiceTab, usePlayerRoll } from './PlayerDice';
import type { PlayerSend } from './playerSend';
import { PlayerSheetTab } from './PlayerSheet';
import { VolumeControl } from './PlayerSound';
import { sheetDetails, usePlayerStore } from './playerStore';
import { quickRolls } from './quickRolls';

type PanelTab = 'sheet' | 'chat' | 'dice';

// Laptops have room beside the map; phones open the panel on demand.
const OPEN_ABOVE_PX = 700;

/**
 * The character's own panel on its player link: a header (portrait, hit points and armour class, volume, a
 * "More" menu to send a picture while allowed) over the turn helper during the character's turn and the tabs
 * Sheet, Chat (while the campaign has chat or shared rolls, with an unread count) and Dice. A column beside the
 * map on laptops, a bottom sheet below 700 px; both collapse to the header (and the turn helper).
 */
export function PlayerPanel(props: {
  encounter: PlayerEncounter;
  sheet: PlayerSheet;
  send: PlayerSend;
  uploadTo: UploadTarget | null;
}) {
  const { encounter, sheet, send, uploadTo } = props;
  const [open, setOpen] = useState(() => window.innerWidth > OPEN_ABOVE_PX);
  const [tab, setTab] = useState<PanelTab>('sheet');
  const [mode, setMode] = useState<RollMode>('normal');
  const [shareOn, setShareOn] = useState(false);
  const unread = usePlayerStore((s) => s.chatUnread);
  const share = encounter.sharedRolls ? { on: shareOn, set: setShareOn } : null;
  const { roll, problem } = usePlayerRoll(send, share?.on === true);
  const dice = { roll, mode, setMode, share };
  const chat = encounter.chat === true || encounter.sharedRolls === true;
  const shown: PanelTab = tab === 'chat' && !chat ? 'sheet' : tab;
  const badge = unread > 0 && !(open && shown === 'chat') ? String(unread) : undefined;
  const tabs: TabSpec<PanelTab>[] = [
    { id: 'sheet', label: 'Sheet', icon: 'user' },
    ...(chat ? [{ id: 'chat' as const, label: 'Chat', icon: 'chat' as const, badge }] : []),
    { id: 'dice', label: 'Dice', icon: 'dice' },
  ];
  const portrait = encounter.combatants.find((c) => c.id === sheet.id)?.token ?? null;
  const details = sheetDetails(
    usePlayerStore((s) => s.details),
    sheet,
  );
  const rolls = quickRolls(sheet, details);
  const myTurn = encounter.round > 0 && encounter.activeCombatantId === sheet.id;
  const { hp } = sheet;

  return (
    <aside className={open ? 'player-panel open' : 'player-panel'} aria-label={`${sheet.name}'s panel`}>
      <div className="player-panel-head">
        {portrait ? (
          <AssetImage asset={portrait} alt="" className="player-portrait" />
        ) : (
          <span className="player-portrait">
            <Icon name="user" size={22} />
          </span>
        )}
        <button className="player-panel-title" aria-expanded={open} onClick={() => setOpen(!open)}>
          <strong>{sheet.name}</strong>
          <span className="sheet-summary">
            <Icon name="heart" size={14} /> {hp.current}/{hp.max}
            {hp.temp > 0 && ` +${hp.temp}`} <Icon name="shield" size={14} /> {sheet.armorClass}
            {!open && badge && (
              <span className="badge" title="Unread chat messages">
                <Icon name="chat" size={12} /> {badge}
              </span>
            )}
          </span>
        </button>
        <VolumeControl />
        {encounter.uploads && uploadTo && <PictureUpload target={uploadTo} />}
        <Button
          className="player-panel-toggle"
          icon="chevronDown"
          label={open ? 'Hide the panel' : 'Show the panel'}
          iconOnly
          variant="ghost"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        />
      </div>
      <InitiativePrompt send={send} />
      {myTurn && (
        <TurnHelper
          key={`${encounter.encounterId}:${encounter.round}`}
          sheet={sheet}
          attacks={rolls.attacks}
          dice={dice}
        />
      )}
      {!open && problem && <div className="error-text player-roll-problem">{problem}</div>}
      {open && (
        <>
          <Tabs tabs={tabs} value={shown} onChange={setTab} label="Panel" />
          <div className={`player-panel-body ${shown}`}>
            {shown === 'sheet' && <PlayerSheetTab sheet={sheet} flags={encounter} send={send} dice={dice} />}
            {shown === 'chat' && <PlayerChat canWrite={encounter.chat === true} send={send} />}
            {shown === 'dice' && <DiceTab {...dice} rolls={rolls} />}
            {problem && <div className="error-text player-roll-problem">{problem}</div>}
          </div>
        </>
      )}
    </aside>
  );
}
