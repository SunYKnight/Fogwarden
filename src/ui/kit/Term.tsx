import type { ReactNode } from 'react';
import { CONDITION_RULES, GLOSSARY, type GlossaryKey } from '@/core/rules/glossary';
import type { Condition } from '@/core/model';

/** A rules word with its explanation on hover and focus (dotted underline), for players and DMs new to 5e. */
export function Term({ k, children }: { k: GlossaryKey; children: ReactNode }) {
  return (
    <abbr className="term" title={GLOSSARY[k]} tabIndex={0}>
      {children}
    </abbr>
  );
}

/** The rules text of a condition, for `title` attributes on condition chips. */
export function conditionRule(condition: Condition): string {
  return CONDITION_RULES[condition];
}
