import { useState } from 'react';
import { Icon } from '../../kit';
import type { BuilderStep, StepId } from './flow';

export interface RuleOption {
  id: string;
  name: string;
  /** What the option allows, as a tooltip. */
  short: string;
}

interface StepRailProps {
  steps: BuilderStep[];
  current: StepId;
  visited: ReadonlySet<StepId>;
  progress: { done: number; total: number };
  onGo: (step: StepId) => void;
  ruleOptions: RuleOption[];
  /** Options of the build: id → name. */
  enabled: Record<string, string>;
  onRuleOption: (option: RuleOption, on: boolean) => void;
}

/** The steps of the flow with what is open in each, the progress over all, and the table's rule options. */
export function StepRail(props: StepRailProps) {
  const { steps, current, visited, progress, onGo, ruleOptions, enabled, onRuleOption } = props;
  const [showOptions, setShowOptions] = useState(false);
  const percent = progress.total === 0 ? 100 : Math.round((progress.done / progress.total) * 100);
  return (
    <nav className="cb-rail" aria-label="Steps">
      <div className="cb-progress">
        <div
          className="cb-progress-bar"
          role="progressbar"
          aria-label="Choices made"
          aria-valuemin={0}
          aria-valuemax={progress.total}
          aria-valuenow={progress.done}
        >
          <span style={{ width: `${percent}%` }} />
        </div>
        <span className="muted small">
          {progress.done} of {progress.total} choices made
        </span>
      </div>
      <ol className="cb-steps">
        {steps.map((step, i) => {
          const done = step.open === 0 && visited.has(step.id) && step.id !== current && step.id !== 'review';
          const classes = ['cb-step', step.id === current ? 'active' : '', done ? 'done' : ''];
          const state = step.open > 0 ? `${step.open} open` : done ? 'done' : '';
          return (
            <li key={step.id}>
              <button
                type="button"
                className={classes.filter((c) => c !== '').join(' ')}
                aria-current={step.id === current ? 'step' : undefined}
                aria-label={state === '' ? step.label : `${step.label}, ${state}`}
                title={state === '' ? undefined : `${step.label}: ${state}`}
                onClick={() => onGo(step.id)}
              >
                <span className={step.open > 0 ? 'cb-step-mark open' : 'cb-step-mark'}>
                  {step.open > 0 ? step.open : done ? <Icon name="check" size={12} /> : i + 1}
                </span>
                <span className="cb-step-label">{step.label}</span>
              </button>
            </li>
          );
        })}
      </ol>
      <div className="cb-rule-options">
        <button
          type="button"
          className="cb-step"
          aria-expanded={showOptions}
          onClick={() => setShowOptions(!showOptions)}
        >
          <Icon name={showOptions ? 'chevronDown' : 'chevronRight'} size={14} />
          <span className="cb-step-label">Rule options</span>
        </button>
        {showOptions &&
          ruleOptions.map((option) => (
            <label key={option.id} className="row small" title={option.short}>
              <input
                type="checkbox"
                checked={option.id in enabled}
                onChange={(e) => onRuleOption(option, e.target.checked)}
              />
              <span>{option.name}</span>
            </label>
          ))}
      </div>
    </nav>
  );
}
