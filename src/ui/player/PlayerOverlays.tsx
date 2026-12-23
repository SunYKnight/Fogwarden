import { useEffect, useRef, useState } from 'react';
import type { AssetRef } from '@/core/model';
import { SIDE_COLORS } from '@/render/tokens/tokenMaterials';
import { useAppStore } from '@/state/appStore';
import type { PlayerEncounter, PlayerHandout } from '@/sync/protocol';
import { AssetImage } from '../components/AssetImage';
import { Icon } from '../kit';
import { usePlayerStore } from './playerStore';
import { nextUpId } from './turnOrder';

// Two short pulses: noticeable in a pocket, not alarming.
const TURN_VIBRATION_MS = [200, 100, 200];

/**
 * Banner while it is this view's character's turn: "Your turn" stays whole, the name below it shortens with an
 * ellipsis on narrow phones. Phones vibrate when the turn starts.
 */
export function TurnBanner({ encounter }: { encounter: PlayerEncounter }) {
  const sheet = encounter.sheet;
  const mine = sheet !== undefined && encounter.activeCombatantId === sheet.id;
  const turn = mine ? encounter.round : null;
  useEffect(() => {
    if (turn !== null && 'vibrate' in navigator) navigator.vibrate(TURN_VIBRATION_MS);
  }, [turn]);
  return (
    mine && (
      <div className="turn-banner" role="alert" aria-label={`Your turn, ${sheet.name}`}>
        <Icon name="play" />
        <span className="turn-banner-text">
          <span className="turn-banner-title">Your turn</span>
          <span className="turn-banner-name">{sheet.name}</span>
        </span>
      </div>
    )
  );
}

/**
 * The turn order the DM shares, across the top of the map with the current turn highlighted: big names on
 * the shared party screen, a compact strip on a character's own screen, which also says when that character
 * is up next.
 */
export function TurnOrderStrip({ encounter }: { encounter: PlayerEncounter }) {
  const active = useRef<HTMLLIElement>(null);
  const own = encounter.sheet?.id ?? null;
  const next = nextUpId(encounter);
  const upNext = own !== null && next === own;
  // A long order scrolls sideways; the current turn stays in sight.
  useEffect(() => {
    active.current?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [encounter.activeCombatantId]);
  return (
    <div className={own ? 'turn-order compact' : 'turn-order'}>
      <ol className="initiative-ribbon" aria-label={`Turn order, round ${encounter.round}`}>
        <li className="ribbon-round">Round {encounter.round}</li>
        {encounter.combatants.map((c) => {
          const current = c.id === encounter.activeCombatantId;
          const classes = ['ribbon-entry', current && 'active', c.id === next && 'next', c.id === own && 'own'];
          return (
            <li
              key={c.id}
              ref={current ? active : undefined}
              className={classes.filter(Boolean).join(' ')}
              aria-current={current ? 'step' : undefined}
            >
              <span className="side-dot" style={{ background: SIDE_COLORS[c.side] }} />
              <span className="ribbon-name">{c.name === '' ? 'Unknown' : c.name}</span>
            </li>
          );
        })}
      </ol>
      {upNext && (
        <div className="next-up" role="status">
          <Icon name="next" /> You're up next
        </div>
      )}
    </div>
  );
}

function HandoutVideo({ asset, name }: { asset: AssetRef; name: string }) {
  const repository = useAppStore((s) => s.repository);
  const [url, setUrl] = useState<{ path: string; url: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    repository.storage.assetUrl(asset).then(
      (resolved) => current && setUrl({ path: asset.path, url: resolved }),
      (error: unknown) => current && setProblem(error instanceof Error ? error.message : String(error)),
    );
    return () => {
      current = false;
    };
  }, [asset, repository]);
  return problem ? (
    <p className="error-text">
      Cannot play {name}: {problem}
    </p>
  ) : (
    url?.path === asset.path && <video className="handout-media" src={url.url} controls autoPlay playsInline />
  );
}

function HandoutContent({ handout }: { handout: PlayerHandout }) {
  return handout.kind === 'text' ? (
    <div className="handout-text">{handout.text}</div>
  ) : handout.kind === 'video' && handout.asset ? (
    <HandoutVideo asset={handout.asset} name={handout.name} />
  ) : (
    <AssetImage asset={handout.asset} alt={handout.name} className="handout-media" />
  );
}

/** What the DM shows over the map; the player closes it, and the DM's next show opens it again. */
export function HandoutOverlay() {
  const handout = usePlayerStore((s) => s.handout);
  const [closedId, setClosedId] = useState<string | null>(null);
  return (
    handout &&
    handout.id !== closedId && (
      <div className="handout-overlay" role="dialog" aria-label={handout.name}>
        <div className="handout-card">
          <div className="row">
            <strong className="grow">{handout.name}</strong>
            <button onClick={() => setClosedId(handout.id)} aria-label="Close handout">
              <Icon name="close" /> Close
            </button>
          </div>
          <HandoutContent handout={handout} />
        </div>
      </div>
    )
  );
}
