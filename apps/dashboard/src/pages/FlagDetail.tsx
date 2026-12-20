import { useMemo, useState, type SubmitEvent } from 'react';
import {
  api,
  ApiError,
  describeError,
  type AuditEntry,
  type Environment,
  type Evaluation,
  type FlagDetail,
  type FlagEnvironment,
  type Rule,
  type SegmentSummary,
} from '../api';
import { RuleEditor } from '../components/rule-editor';
import { rolloutTotal, ServeEditor } from '../components/serve-editor';
import { Alert, Badge, Button, Field, formatDate, Loading, PageHeader, Select, Toggle } from '../components/ui';
import { Link, navigate, useLocation } from '../router';
import { useCan } from '../session';
import { useResource } from '../use-resource';

type Draft = Omit<FlagEnvironment, 'version' | 'updatedAt'>;

const toDraft = (state: FlagEnvironment): Draft => ({
  enabled: state.enabled,
  offVariation: state.offVariation,
  targets: state.targets,
  rules: state.rules,
  fallthrough: state.fallthrough,
});

const newRuleId = () => `rule-${Math.random().toString(36).slice(2, 8)}`;

function Preview({ flagKey, environment }: { flagKey: string; environment: string }) {
  const [context, setContext] = useState('{\n  "key": "user-42",\n  "country": "DE"\n}');
  const [result, setResult] = useState<Evaluation | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(event: SubmitEvent) {
    event.preventDefault();
    setError(null);
    try {
      const parsed: unknown = JSON.parse(context);
      setResult(
        await api<Evaluation>(`/api/flags/${flagKey}/environments/${environment}/preview`, {
          method: 'POST',
          body: { context: parsed },
        }),
      );
    } catch (caught) {
      setResult(null);
      setError(caught instanceof SyntaxError ? 'The context is not valid JSON.' : describeError(caught));
    }
  }

  return (
    <section aria-labelledby="preview-title" className="border-line rounded-lg border bg-white p-4">
      <h2 id="preview-title" className="font-semibold">
        Try it
      </h2>
      <p className="mb-3 text-sm text-stone-600">Evaluates the saved configuration, exactly as an SDK would.</p>
      <form onSubmit={(event) => void run(event)} className="flex flex-col gap-3">
        <Field label="Context (JSON)">
          {(id) => (
            <textarea
              id={id}
              value={context}
              onChange={(event) => setContext(event.target.value)}
              rows={5}
              spellCheck={false}
              className="border-line rounded-md border p-2 font-mono text-sm"
            />
          )}
        </Field>
        <Button type="submit">Evaluate</Button>
      </form>
      <div role="status" className="mt-3">
        {error && <Alert inLiveRegion>{error}</Alert>}
        {result && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm" data-testid="preview-result">
            <dt className="text-stone-600">Value</dt>
            <dd className="font-mono">{JSON.stringify(result.value)}</dd>
            <dt className="text-stone-600">Variation</dt>
            <dd className="font-mono">{result.variation ?? '—'}</dd>
            <dt className="text-stone-600">Reason</dt>
            <dd>
              {result.reason.kind}
              {result.reason.ruleId ? ` (${result.reason.ruleId})` : ''}
              {result.reason.inRollout ? ', in rollout' : ''}
            </dd>
          </dl>
        )}
      </div>
    </section>
  );
}

function History({ flagKey, version }: { flagKey: string; version: number }) {
  const audit = useResource<{ entries: AuditEntry[] }>(
    `/api/audit?entityType=flag&entityKey=${flagKey}&limit=8&v=${String(version)}`,
  );
  return (
    <section aria-labelledby="history-title" className="border-line rounded-lg border bg-white p-4">
      <h2 id="history-title" className="mb-3 font-semibold">
        Recent changes
      </h2>
      <ol className="flex flex-col gap-2 text-sm">
        {audit.data?.entries.map((entry) => (
          <li key={entry.id}>
            <span className="font-medium">{entry.action.replace('flag.', '')}</span>
            {entry.environment && <span className="text-stone-600"> in {entry.environment}</span>}
            <div className="text-xs text-stone-600">
              {entry.actorEmail} · {formatDate(entry.at)}
            </div>
          </li>
        ))}
      </ol>
      <Link href={`/audit?entityKey=${flagKey}`} className="mt-3 inline-block text-sm underline">
        Full history with changes
      </Link>
    </section>
  );
}

export function FlagDetailPage({ flagKey }: { flagKey: string }) {
  const can = useCan();
  const { search } = useLocation();
  const flag = useResource<FlagDetail>(`/api/flags/${flagKey}`);
  const environments = useResource<Environment[]>('/api/environments');
  const segments = useResource<SegmentSummary[]>('/api/segments');
  const environmentKey = new URLSearchParams(search).get('env') ?? environments.data?.[0]?.key ?? 'development';
  const environment = environments.data?.find((candidate) => candidate.key === environmentKey);
  const saved = flag.data?.environments[environmentKey];

  // The draft follows the saved state: a new saved version (load, save, switching environment) resets it.
  // `generation` remounts the uncontrolled inputs so they show the reset values too.
  const [editor, setEditor] = useState<{
    source: FlagEnvironment | undefined;
    draft: Draft | null;
    generation: number;
  }>({
    source: undefined,
    draft: null,
    generation: 0,
  });
  if (editor.source !== saved) {
    setEditor({ source: saved, draft: saved ? toDraft(saved) : null, generation: editor.generation + 1 });
  }
  const draft = editor.draft;
  const setDraft = (next: Draft) => setEditor((current) => ({ ...current, draft: next }));
  const discard = () =>
    setEditor((current) => ({ ...current, draft: saved ? toDraft(saved) : null, generation: current.generation + 1 }));
  const [message, setMessage] = useState<{ tone: 'error' | 'success'; text: string; conflict?: boolean } | null>(null);
  const [saving, setSaving] = useState(false);

  const dirty = useMemo(
    () => saved && draft && JSON.stringify(toDraft(saved)) !== JSON.stringify(draft),
    [saved, draft],
  );

  if (flag.error) return <Alert>{flag.error.message}</Alert>;
  if (environments.data && !environment) {
    return (
      <Alert>
        There is no environment called “{environmentKey}”. <Link href={`/flags/${flagKey}`}>Open the first one</Link>.
      </Alert>
    );
  }
  if (!flag.data || !environments.data || !draft || !saved || !environment) return <Loading />;

  const editable = can.editEnvironment(environment);
  const variations = flag.data.variations;
  const invalidRollout = [draft.fallthrough, ...draft.rules.map((rule) => rule.serve)].some(
    (serve) => rolloutTotal(serve) !== 100_000,
  );
  const update = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const setRules = (rules: Rule[]) => update({ rules });

  async function setClientSide(clientSide: boolean) {
    setMessage(null);
    try {
      await api(`/api/flags/${flagKey}`, { method: 'PATCH', body: { clientSide } });
      await flag.reload();
    } catch (caught) {
      setMessage({ tone: 'error', text: describeError(caught) });
    }
  }

  async function save() {
    if (!draft || !saved) return;
    setSaving(true);
    setMessage(null);
    try {
      await api(`/api/flags/${flagKey}/environments/${environmentKey}`, {
        method: 'PATCH',
        body: { version: saved.version, ...draft },
      });
      await flag.reload();
      setMessage({ tone: 'success', text: `Saved. ${environment?.name ?? ''} SDKs pick this up on their next poll.` });
    } catch (caught) {
      const conflict = caught instanceof ApiError && caught.status === 409;
      setMessage({ tone: 'error', text: describeError(caught), conflict });
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <PageHeader
        title={flag.data.name}
        description={flag.data.description || undefined}
        actions={<Badge>{flag.data.key}</Badge>}
      />
      <div className="mb-4 flex items-center gap-3 text-sm">
        <Toggle
          checked={flag.data.clientSide}
          onChange={(next) => void setClientSide(next)}
          label="Available to client keys"
          disabled={!can.edit}
        />
        <span>
          {flag.data.clientSide
            ? 'Browsers and apps with a client key can read this flag.'
            : 'Server-side only: client keys see this flag as not found.'}
        </span>
      </div>
      <nav aria-label="Environments" className="border-line mb-6 flex gap-1 border-b">
        {environments.data.map((candidate) => (
          <Link
            key={candidate.key}
            href={`/flags/${flagKey}?env=${candidate.key}`}
            onClick={(event) => {
              if (
                dirty &&
                candidate.key !== environmentKey &&
                !window.confirm(`Discard unsaved changes in ${environment.name}?`)
              ) {
                event.preventDefault();
              }
            }}
            aria-current={candidate.key === environmentKey ? 'page' : undefined}
            className="aria-[current=page]:border-ink -mb-px border-b-2 border-transparent px-4 py-2 text-sm aria-[current=page]:font-semibold"
          >
            {candidate.name}
            {candidate.protected && <span className="sr-only"> (protected)</span>}
            {candidate.protected && (
              <span aria-hidden="true" className="text-signal ml-1">
                ●
              </span>
            )}
          </Link>
        ))}
      </nav>

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div key={editor.generation} className="flex flex-col gap-6">
          {!editable && (
            <Alert tone="info">
              {environment.protected
                ? `${environment.name} is protected. Only owners can change it; you can still preview.`
                : 'Your role can read flags but not change them.'}
            </Alert>
          )}
          <section className="border-line flex flex-wrap items-center justify-between gap-4 rounded-lg border bg-white p-4">
            <div className="flex items-center gap-3">
              <Toggle
                checked={draft.enabled}
                onChange={(enabled) => update({ enabled })}
                label={`Serve targeting in ${environment.name}`}
                disabled={!editable}
              />
              <span className="text-sm">
                {draft.enabled ? 'Targeting is on' : 'Off: everyone gets the off variation'}
              </span>
            </div>
            <Field label="Off variation">
              {(id) => (
                <Select
                  id={id}
                  value={draft.offVariation}
                  disabled={!editable}
                  onChange={(event) => update({ offVariation: event.target.value })}
                >
                  {variations.map((variation) => (
                    <option key={variation.key} value={variation.key}>
                      {variation.name || variation.key}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </section>

          <section aria-labelledby="targets-title" className="border-line rounded-lg border bg-white p-4">
            <h2 id="targets-title" className="font-semibold">
              Individual targets
            </h2>
            <p className="mb-3 text-sm text-stone-600">
              Context keys listed here get the variation before any rule runs.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {variations.map((variation) => {
                const target = draft.targets.find((entry) => entry.variation === variation.key);
                return (
                  <Field key={variation.key} label={`${variation.name || variation.key}: context keys`}>
                    {(id) => (
                      <textarea
                        id={id}
                        rows={2}
                        disabled={!editable}
                        defaultValue={target?.values.join(', ') ?? ''}
                        onBlur={(event) => {
                          const values = event.target.value
                            .split(/[,\n]/)
                            .map((value) => value.trim())
                            .filter(Boolean);
                          if (JSON.stringify(values) === JSON.stringify(target?.values ?? [])) return;
                          const next = { variation: variation.key, values };
                          // Replace in place, so an edit does not reorder targets and look like a change.
                          const targets = target
                            ? draft.targets.flatMap((entry) =>
                                entry === target ? (values.length ? [next] : []) : [entry],
                              )
                            : [...draft.targets, next];
                          update({ targets });
                        }}
                        className="border-line rounded-md border p-2 font-mono text-sm disabled:bg-stone-100"
                      />
                    )}
                  </Field>
                );
              })}
            </div>
          </section>

          <section aria-labelledby="rules-title" className="flex flex-col gap-3">
            <h2 id="rules-title" className="font-semibold">
              Rules <span className="font-normal text-stone-600">— first match wins</span>
            </h2>
            <ol className="flex flex-col gap-3">
              {draft.rules.map((rule, index) => (
                <RuleEditor
                  key={rule.id}
                  rule={rule}
                  index={index}
                  count={draft.rules.length}
                  variations={variations}
                  segments={segments.data ?? []}
                  disabled={!editable}
                  onChange={(next) => setRules(draft.rules.map((other) => (other.id === rule.id ? next : other)))}
                  onRemove={() => setRules(draft.rules.filter((other) => other.id !== rule.id))}
                  onMove={(direction) => {
                    const rules = [...draft.rules];
                    const [moved] = rules.splice(index, 1);
                    if (moved) rules.splice(index + direction, 0, moved);
                    setRules(rules);
                  }}
                />
              ))}
            </ol>
            <div>
              <Button
                disabled={!editable}
                onClick={() =>
                  setRules([
                    ...draft.rules,
                    {
                      id: newRuleId(),
                      clauses: [{ attribute: 'country', op: 'in', values: [] }],
                      serve: { variation: variations.at(-1)?.key ?? draft.offVariation },
                    },
                  ])
                }
              >
                Add rule
              </Button>
            </div>
          </section>

          <section className="border-line rounded-lg border bg-white p-4">
            <ServeEditor
              label="Everyone else"
              serve={draft.fallthrough}
              variations={variations}
              disabled={!editable}
              onChange={(fallthrough) => update({ fallthrough })}
            />
          </section>

          {editable && (
            <div className="border-line bg-paper/95 sticky bottom-0 flex flex-wrap items-center gap-3 border-t py-4 backdrop-blur">
              <Button tone="primary" onClick={() => void save()} disabled={!dirty || saving || invalidRollout}>
                {saving ? 'Saving…' : `Save ${environment.name}`}
              </Button>
              <Button onClick={discard} disabled={!dirty || saving}>
                Discard changes
              </Button>
              {dirty && <span className="text-sm text-stone-600">Unsaved changes</span>}
            </div>
          )}
          <div role="status">
            {message && (
              <Alert tone={message.tone} inLiveRegion>
                {message.text}{' '}
                {message.conflict && (
                  <button type="button" className="font-medium underline" onClick={() => void flag.reload()}>
                    Load the latest version
                  </button>
                )}
              </Alert>
            )}
          </div>
        </div>

        <aside className="flex flex-col gap-6">
          <Preview flagKey={flagKey} environment={environmentKey} />
          <History flagKey={flagKey} version={saved.version} />
          <p className="text-xs text-stone-600">
            Version {saved.version} · updated {formatDate(saved.updatedAt)}
          </p>
          <button type="button" className="text-left text-sm underline" onClick={() => navigate('/flags')}>
            All flags
          </button>
        </aside>
      </div>
    </>
  );
}
