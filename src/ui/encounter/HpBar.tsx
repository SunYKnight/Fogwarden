import type { HitPoints } from '@/state/encounterActions';

/** Health as a bar: green above half, yellow above a quarter, red below; temp HP as a blue cap. */
export function HpBar({ hp }: { hp: HitPoints }) {
  const ratio = hp.max > 0 ? Math.max(0, Math.min(1, hp.current / hp.max)) : 0;
  const level = ratio > 0.5 ? 'ok' : ratio > 0.25 ? 'low' : 'critical';
  const temp = hp.temp > 0 ? ` + ${hp.temp} temporary` : '';
  return (
    <div className={`hp-bar ${level}`} aria-hidden="true" title={`HP ${hp.current} of ${hp.max}${temp}`}>
      <div className="hp-fill" style={{ width: `${ratio * 100}%` }} />
      {hp.temp > 0 && <div className="hp-temp" />}
    </div>
  );
}
