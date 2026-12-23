import { useState } from 'react';
import { create } from 'zustand';
import { useAppStore } from '@/state/appStore';
import { useEncounterStore } from '@/state/encounterStore';
import { useConnectedViewsStore } from '@/sync/connectedViews';
import { callDm } from '@/sync/dmCalls';
import { buildLinkCards, useLinkServersStore, type LinkCard } from '@/sync/linkCards';
import { useViewLinksStore } from '@/sync/views';
import { SelectField } from '../components/fields';
import { Button, confirmDialog, Dialog, EmptyState } from '../kit';
import { QrCode } from './QrCode';

/** Open while shown; `campaignId`: the campaign page it was opened from, null elsewhere. */
const useHandOutStore = create<{ open: boolean; campaignId: string | null }>(() => ({ open: false, campaignId: null }));

/**
 * Shows every player's link side by side. From a campaign's page, that campaign's party gets the links unless an
 * encounter of another campaign is open, whose players keep theirs.
 */
export function openHandOutLinks(campaignId: string | null = null): void {
  useHandOutStore.setState({ open: true, campaignId });
  const playing = useEncounterStore.getState().encounter !== null;
  if (campaignId !== null && !playing && useViewLinksStore.getState().campaignId !== campaignId) {
    callDm({ type: 'linkCampaign', campaignId }).catch(useAppStore.getState().reportError);
  }
}

const SERVER_LABEL = { lan: 'Same network (LAN)', online: 'Online' } as const;

function LinkCardView({ card }: { card: LinkCard }) {
  const reportError = useAppStore((s) => s.reportError);
  const notify = useAppStore((s) => s.notify);
  const connected = useConnectedViewsStore((s) => s.connected.includes(card.view));

  const replace = async () => {
    const ok = await confirmDialog({
      title: `New link for ${card.name}`,
      message: 'The current link stops working at once; whoever uses it needs the new one.',
      confirmLabel: 'New link',
      danger: true,
    });
    if (ok) await callDm({ type: 'rotateLink', view: card.view });
  };

  return (
    <article className={card.party ? 'link-card party' : 'link-card'} aria-label={card.name}>
      <header className="link-card-head">
        <div className="grow">
          <h3>{card.name}</h3>
          <span className="muted small">
            {card.party ? 'Shared screen: what all characters see' : card.player && `Played by ${card.player}`}
          </span>
        </div>
        {connected && (
          <span className="link-card-live small no-print" title="Someone has this link open now">
            Connected
          </span>
        )}
      </header>
      {card.links.length === 0 && <p className="muted small">Preparing the link…</p>}
      {card.links.map((link) => (
        <div key={link.server} className="link-card-link">
          <span className="small muted">{SERVER_LABEL[link.server]}</span>
          <QrCode text={link.url} />
          <code className="small lan-url">{link.url}</code>
          <Button
            icon="copy"
            label="Copy link"
            className="no-print"
            onClick={() =>
              navigator.clipboard
                .writeText(link.url)
                .then(() => notify(`Link for ${card.name} copied`, 'success'), reportError)
            }
          />
        </div>
      ))}
      <div className="row no-print">
        <Button icon="undo" label="New link" variant="ghost" onClick={() => void replace().catch(reportError)} />
      </div>
    </article>
  );
}

function HandOutLinksDialog({ campaignId, onClose }: { campaignId: string | null; onClose: () => void }) {
  const navigate = useAppStore((s) => s.navigate);
  const linked = useViewLinksStore((s) => s.linked);
  const players = useViewLinksStore((s) => s.players);
  const linkedCampaign = useViewLinksStore((s) => s.campaignId);
  const playingOther = useEncounterStore((s) => s.encounter !== null && s.encounter.campaignId !== campaignId);
  const tokens = useLinkServersStore((s) => s.tokens);
  const lanHosts = useLinkServersStore((s) => s.lanHosts);
  const onlineBase = useLinkServersStore((s) => s.onlineBase);
  const [chosenHost, setChosenHost] = useState('');
  const lanHost = lanHosts.includes(chosenHost) ? chosenHost : (lanHosts[0] ?? null);
  const running = lanHost !== null || onlineBase !== null;
  const cards = buildLinkCards({ linked, players, tokens, lanHost, onlineBase });

  return (
    <Dialog
      title="Hand out links"
      onClose={onClose}
      width={1120}
      footer={
        <>
          <Button icon="printer" label="Print" disabled={!running} onClick={() => window.print()} />
          <Button label="Close" onClick={onClose} />
        </>
      }
    >
      <div className="handout-links col">
        <p className="muted small no-print">
          Each player opens their own link or scans its code and sees what their character sees. Links stay the same
          until you replace one, so a printed card works every session.
        </p>
        {campaignId !== null && linkedCampaign !== campaignId && playingOther && (
          <p className="small no-print">
            An encounter of another campaign is open: these are the links of its party. Close it to hand out this
            campaign&apos;s links.
          </p>
        )}
        {lanHosts.length > 1 && (
          <div className="no-print">
            <SelectField label="LAN address" value={lanHost ?? ''} options={lanHosts} onChange={setChosenHost} />
          </div>
        )}
        {running ? (
          <div className="link-cards">
            {cards.map((card) => (
              <LinkCardView key={card.view} card={card} />
            ))}
          </div>
        ) : (
          <EmptyState
            icon="wifi"
            title="No server is running"
            action={
              <Button
                icon="settings"
                label="Player settings"
                onClick={() => {
                  onClose();
                  navigate({ page: 'settings', section: 'players' });
                }}
              />
            }
          >
            Start the LAN server or connect to your online server; the links then show here.
          </EmptyState>
        )}
      </div>
    </Dialog>
  );
}

/** Mounted once in the app, so the Players menu, Home and the Party tab can open the links. */
export function HandOutLinksHost() {
  const { open, campaignId } = useHandOutStore();
  return open ? (
    <HandOutLinksDialog campaignId={campaignId} onClose={() => useHandOutStore.setState({ open: false })} />
  ) : null;
}
