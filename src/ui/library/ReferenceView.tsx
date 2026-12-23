import { Markdown } from '../components/Markdown';

interface ReferenceViewProps {
  name: string;
  /** "3rd-level necromancy (ritual)", "Wondrous item, rare". */
  subtitle: string;
  /** Label and value; blank values are left out. */
  facts: [string, string][];
  /** Markdown. */
  description: string;
}

/** An item or spell as the Compendium shows it; the editor previews with it, so both read alike. */
export function ReferenceView({ name, subtitle, facts, description }: ReferenceViewProps) {
  return (
    <>
      <strong>{name}</strong>
      {subtitle !== '' && <em className="muted">{subtitle}</em>}
      <dl className="reference-facts">
        {facts
          .filter(([, value]) => value !== '')
          .map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
      </dl>
      <Markdown text={description} empty="No description." />
    </>
  );
}
