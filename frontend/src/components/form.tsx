import { type ChangeEvent, type ReactNode, useState } from "react";

import { bytesIn, type Guard } from "../lib/input";

type FieldProps = {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: ReactNode;
  problem?: string;
  /** Say what the problem is now. Otherwise, once they have typed and moved on. */
  tried?: boolean;
  /** What can be typed. */
  guard?: Guard;
  /** The most bytes of text it holds. Shown when little room is left. */
  limit?: number;
  optional?: boolean;
  rows?: number;
  /** Shown inside the box, after the value. */
  unit?: string;
  input?: Record<string, string | number | undefined>;
};

export function Field(props: FieldProps) {
  const { id, label, value, onChange, hint, tried = true, guard, limit, optional, rows, unit, input } = props;
  const [left, setLeft] = useState(false);
  const problem = tried || left ? props.problem : undefined;
  const room = limit === undefined ? Infinity : limit - bytesIn(value);
  const shared = {
    id,
    value,
    onChange: ({ target }: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const next = guard ? guard(target.value, value) : target.value;
      if (next !== target.value) {
        // React moves the cursor to the end when it corrects the box.
        const caret = Math.max(0, (target.selectionStart ?? 0) - (target.value.length - next.length));
        requestAnimationFrame(() => target.setSelectionRange(caret, caret));
      }
      onChange(next);
    },
    onBlur: () => value.trim() !== "" && setLeft(true),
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
      {limit !== undefined && room <= Math.max(12, limit / 10) && (
        <p className="quiet">{room > 0 ? `Room for about ${room} more` : "That’s as long as it can be"}</p>
      )}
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

/** A picture link, and whether badges show it. Used by the create and edit forms. */
export function ImageFields({
  image,
  badgeImage,
  setBadgeImage,
  hasImage,
}: {
  image: ReactNode;
  badgeImage: boolean;
  setBadgeImage: (on: boolean) => void;
  hasImage: boolean;
}) {
  return (
    <>
      {image}
      <label className="checkbox">
        <input
          type="checkbox"
          checked={hasImage && badgeImage}
          disabled={!hasImage}
          onChange={({ target }) => setBadgeImage(target.checked)}
        />
        Use this picture on guests’ badges, instead of the SeatLock logo
      </label>
    </>
  );
}
