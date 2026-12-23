import { useDraft } from '../../components/fields';

interface WholeNumberInputProps {
  label: string;
  /** Null shows an empty field with the placeholder. */
  value: number | null;
  min: number;
  max: number;
  placeholder?: string;
  className?: string;
  onChange: (value: number) => void;
}

/**
 * Number field of the builder: half-typed text stays in the field, only whole numbers within the bounds
 * reach the build, and leaving the field shows the build's value again.
 */
export function WholeNumberInput({ label, value, min, max, placeholder, className, onChange }: WholeNumberInputProps) {
  const committed = value === null ? '' : String(value);
  const [text, setText] = useDraft(committed);
  return (
    <input
      type="number"
      className={className}
      aria-label={label}
      min={min}
      max={max}
      placeholder={placeholder}
      value={text}
      onChange={(e) => {
        const typed = Number(e.target.value);
        setText(e.target.value);
        if (e.target.value.trim() !== '' && Number.isInteger(typed) && typed >= min && typed <= max) {
          onChange(typed);
        }
      }}
      onBlur={() => setText(committed)}
    />
  );
}
