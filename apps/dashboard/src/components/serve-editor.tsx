import type { Serve, Variation } from '../api';
import { Field, Input, Select } from './ui';

const BUCKETS = 100_000;

export function rolloutTotal(serve: Serve): number {
  return 'rollout' in serve ? serve.rollout.reduce((sum, entry) => sum + entry.weight, 0) : BUCKETS;
}

export function ServeEditor({
  serve,
  variations,
  onChange,
  disabled,
  label,
}: {
  serve: Serve;
  variations: Variation[];
  onChange: (serve: Serve) => void;
  disabled: boolean;
  label: string;
}) {
  const isRollout = 'rollout' in serve;
  const total = rolloutTotal(serve);

  function setMode(mode: string) {
    if (mode === 'rollout') {
      const share = Math.floor(BUCKETS / variations.length);
      onChange({
        rollout: variations.map((variation, index) => ({
          variation: variation.key,
          weight: index === 0 ? BUCKETS - share * (variations.length - 1) : share,
        })),
      });
    } else {
      onChange({ variation: mode });
    }
  }

  return (
    <fieldset className="flex flex-col gap-3" disabled={disabled}>
      <legend className="mb-1 text-sm font-medium">{label}</legend>
      <Select
        aria-label={`${label}: variation or percentage rollout`}
        value={isRollout ? 'rollout' : serve.variation}
        onChange={(event) => setMode(event.target.value)}
      >
        {variations.map((variation) => (
          <option key={variation.key} value={variation.key}>
            {variation.name || variation.key}
          </option>
        ))}
        <option value="rollout">Percentage rollout</option>
      </Select>
      {isRollout && (
        <div className="flex flex-col gap-2 rounded-md bg-stone-50 p-3">
          {serve.rollout.map((entry, index) => {
            const variation = variations.find((candidate) => candidate.key === entry.variation);
            return (
              <Field key={entry.variation} label={`${variation?.name || entry.variation} (%)`}>
                {(id) => (
                  <Input
                    id={id}
                    type="number"
                    min={0}
                    max={100}
                    step={0.001}
                    value={entry.weight / 1000}
                    onChange={(event) => {
                      const weight = Math.round(Number(event.target.value) * 1000);
                      onChange({
                        ...serve,
                        rollout: serve.rollout.map((other, otherIndex) =>
                          otherIndex === index ? { ...other, weight } : other,
                        ),
                      });
                    }}
                  />
                )}
              </Field>
            );
          })}
          <Field label="Bucket by attribute" hint="Who stays in the same group. Defaults to the context key.">
            {(id, hint) => (
              <Input
                id={id}
                aria-describedby={hint}
                placeholder="key"
                value={serve.bucketBy ?? ''}
                onChange={(event) => {
                  const { bucketBy: _previous, ...rest } = serve;
                  onChange(event.target.value ? { ...rest, bucketBy: event.target.value } : rest);
                }}
              />
            )}
          </Field>
          <p className={`text-sm ${total === BUCKETS ? 'text-stone-600' : 'text-stop font-medium'}`} aria-live="polite">
            Total {total / 1000} %{total === BUCKETS ? '' : ' — must be exactly 100 %'}
          </p>
        </div>
      )}
    </fieldset>
  );
}
