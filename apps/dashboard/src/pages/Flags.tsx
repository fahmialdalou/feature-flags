import { useState, type SubmitEvent } from 'react';
import { api, ApiError, text, type Environment, type FlagSummary, type JsonValue } from '../api';
import { Alert, Badge, Button, Field, Input, Loading, PageHeader, Select } from '../components/ui';
import { Link, navigate } from '../router';
import { useCan } from '../session';
import { useResource } from '../use-resource';

const TEMPLATES: Record<string, { label: string; variations: Array<{ key: string; name: string; value: JsonValue }> }> =
  {
    boolean: {
      label: 'On / off',
      variations: [
        { key: 'off', name: 'Off', value: false },
        { key: 'on', name: 'On', value: true },
      ],
    },
    string: {
      label: 'Two text values',
      variations: [
        { key: 'control', name: 'Control', value: 'control' },
        { key: 'treatment', name: 'Treatment', value: 'treatment' },
      ],
    },
  };

function NewFlagForm({ onCancel }: { onCancel: () => void }) {
  const [error, setError] = useState<string | null>(null);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const template = TEMPLATES[text(form, 'template')] ?? TEMPLATES['boolean'];
    if (!template) return;
    const [off, on] = template.variations;
    try {
      const key = text(form, 'key');
      await api('/api/flags', {
        method: 'POST',
        body: {
          key,
          name: form.get('name'),
          description: form.get('description'),
          variations: template.variations,
          offVariation: off?.key,
          onVariation: on?.key,
        },
      });
      navigate(`/flags/${key}`);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not create the flag');
    }
  }

  return (
    <form
      onSubmit={(event) => void submit(event)}
      aria-labelledby="new-flag-title"
      className="border-line mb-8 grid gap-4 rounded-lg border bg-white p-6 sm:grid-cols-2"
    >
      <h2 id="new-flag-title" className="text-lg font-semibold sm:col-span-2">
        New flag
      </h2>
      {error && (
        <div className="sm:col-span-2">
          <Alert>{error}</Alert>
        </div>
      )}
      <Field label="Name">{(id) => <Input id={id} name="name" required maxLength={120} />}</Field>
      <Field label="Key" hint="Used in code. Lowercase letters, digits, - _ and .">
        {(id, hint) => (
          <Input id={id} name="key" required pattern="[a-z0-9][a-z0-9\-_.]*" maxLength={64} aria-describedby={hint} />
        )}
      </Field>
      <Field label="Description">{(id) => <Input id={id} name="description" maxLength={1000} />}</Field>
      <Field label="Variations">
        {(id) => (
          <Select id={id} name="template" defaultValue="boolean">
            {Object.entries(TEMPLATES).map(([value, template]) => (
              <option key={value} value={value}>
                {template.label}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" tone="primary">
          Create flag
        </Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

export function FlagsPage() {
  const can = useCan();
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState('');
  const flags = useResource<FlagSummary[]>('/api/flags');
  const environments = useResource<Environment[]>('/api/environments');

  const visible = (flags.data ?? []).filter((flag) =>
    `${flag.key} ${flag.name}`.toLowerCase().includes(query.trim().toLowerCase()),
  );

  return (
    <>
      <PageHeader
        title="Flags"
        description="Each flag is configured separately per environment. Production is protected: only owners can change it."
        actions={
          can.edit && !creating ? (
            <Button tone="primary" onClick={() => setCreating(true)}>
              New flag
            </Button>
          ) : null
        }
      />
      {creating && <NewFlagForm onCancel={() => setCreating(false)} />}
      <div className="mb-4 max-w-xs">
        <Field label="Filter flags">
          {(id) => <Input id={id} type="search" value={query} onChange={(event) => setQuery(event.target.value)} />}
        </Field>
      </div>
      {flags.error && <Alert>{flags.error.message}</Alert>}
      {flags.loading || environments.loading ? (
        <Loading />
      ) : (
        <div className="border-line overflow-x-auto rounded-lg border bg-white">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">Flags and their state in each environment</caption>
            <thead className="border-line border-b bg-stone-50">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Flag
                </th>
                {environments.data?.map((environment) => (
                  <th key={environment.key} scope="col" className="px-4 py-2 font-medium">
                    {environment.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((flag) => (
                <tr key={flag.key} className="border-line border-b last:border-0">
                  <th scope="row" className="px-4 py-3 font-normal">
                    <Link href={`/flags/${flag.key}`} className="font-medium hover:underline">
                      {flag.name}
                    </Link>
                    <div className="font-mono text-xs text-stone-600">{flag.key}</div>
                  </th>
                  {environments.data?.map((environment) => {
                    const state = flag.environments[environment.key];
                    return (
                      <td key={environment.key} className="px-4 py-3">
                        <Badge tone={state?.enabled ? 'on' : 'off'}>{state?.enabled ? 'On' : 'Off'}</Badge>
                        {state && state.rules > 0 && (
                          <span className="ml-2 text-xs text-stone-600">
                            {state.rules} {state.rules === 1 ? 'rule' : 'rules'}
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
              {visible.length === 0 && (
                <tr>
                  <td colSpan={(environments.data?.length ?? 0) + 1} className="px-4 py-6 text-center text-stone-600">
                    No flags match.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
