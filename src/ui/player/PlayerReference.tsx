import { Markdown } from '../components/Markdown';
import { Button, Popover } from '../kit';
import type { SheetLinkProps, SheetLinks } from '../sheet/CharacterSheetTabs';
import { usePlayerStore } from './playerStore';
import { itemReference, spellReference, type ReferenceText } from './referenceTexts';

/**
 * Spell and item names of the player's own sheet that open their text. The player page cannot read the DM's
 * library, so the texts are those the DM sent with the sheet; a name without one stays plain text.
 */

function ReferencePopover({ name, text }: { name: string; text: ReferenceText }) {
  const facts = text.facts.filter(([, value]) => value !== '');
  return (
    <Popover
      label={name}
      trigger={(open, toggle) => (
        <button
          type="button"
          className="reference-link player-reference-link"
          aria-expanded={open}
          title={`Show ${name}`}
          onClick={toggle}
        >
          {name}
        </button>
      )}
    >
      {(close) => (
        <div className="player-reference">
          <div className="row">
            <strong className="grow">{name}</strong>
            <Button icon="close" label="Close" iconOnly variant="ghost" onClick={close} />
          </div>
          <div className="col player-reference-text">
            {text.subtitle !== '' && <em className="muted">{text.subtitle}</em>}
            {facts.length > 0 && (
              <dl className="reference-facts">
                {facts.map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            )}
            <Markdown text={text.description} empty="No description." />
          </div>
        </div>
      )}
    </Popover>
  );
}

function ReferenceName({ name, text }: { name: string; text: ReferenceText | null }) {
  return text ? <ReferencePopover name={name} text={text} /> : <>{name}</>;
}

function PlayerSpellLink({ id, name }: SheetLinkProps) {
  const details = usePlayerStore((s) => s.details?.content ?? null);
  return <ReferenceName name={name} text={spellReference(details, id)} />;
}

function PlayerItemLink({ name }: SheetLinkProps) {
  const details = usePlayerStore((s) => s.details?.content ?? null);
  return <ReferenceName name={name} text={itemReference(details, name)} />;
}

/** The links the shared sheet tabs render spell and item names with on the player page. */
export const PLAYER_SHEET_LINKS: SheetLinks = { Spell: PlayerSpellLink, Item: PlayerItemLink };
