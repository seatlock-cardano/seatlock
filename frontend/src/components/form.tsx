import type { ReactNode } from "react";

type FieldProps = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: ReactNode;
  problem?: string;
  optional?: boolean;
  rows?: number;
  /** Shown inside the box, after the value. */
  unit?: string;
  input?: Record<string, string | number | undefined>;
};

export function Field(props: FieldProps) {
  const { id, label, value, onChange, hint, problem, optional, rows, unit, input } = props;
  const shared = {
    id,
    value,
    onChange: ({ target }: { target: { value: string } }) => onChange(target.value),
    "aria-invalid": problem !== undefined,
    "aria-describedby": `${id}-hint`,
    ...input,
  };
  return (
    <div className="field">
      <label htmlFor={id}>
        {label} {optional && <span className="optional">Optional</span>}
      </label>
      {rows ? (
        <textarea rows={rows} {...shared} />
      ) : unit ? (
        <span className="with-unit">
          <input {...shared} />
          <span>{unit}</span>
        </span>
      ) : (
        <input {...shared} />
      )}
      <p id={`${id}-hint`} className={problem ? "problem" : "quiet"}>
        {problem ?? hint}
      </p>
    </div>
  );
}

/** Two or more big choices, each with a line about what it means. */
export function Choice<T extends string>({
  legend,
  name,
  value,
  onChange,
  options,
}: {
  legend: string;
  name: string;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; title: string; text: string; later?: boolean }[];
}) {
  return (
    <fieldset className="choice">
      <legend>{legend}</legend>
      {options.map((option) => (
        <label key={option.value} className={option.later ? "later" : undefined}>
          <input
            type="radio"
            name={name}
            checked={option.value === value}
            disabled={option.later}
            onChange={() => onChange(option.value)}
          />
          <span>
            <strong>
              {option.title} {option.later && <span className="tag">Planned</span>}
            </strong>
            <span className="quiet">{option.text}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** Move to the first field with a problem, once it has been drawn. */
export function focusProblem(): void {
  requestAnimationFrame(() =>
    document.querySelector<HTMLElement>("[aria-invalid=true]")?.focus(),
  );
}
