import { useState } from 'react';
import { api, type AuditEntry } from '../api';
import { Button, formatDate, Loading, PageHeader } from '../components/ui';
import { useLocation } from '../router';
import { useResource } from '../use-resource';

function changedKeys(entry: AuditEntry): string[] {
  const keys = new Set([...Object.keys(entry.before ?? {}), ...Object.keys(entry.after ?? {})]);
  return [...keys].filter((key) => JSON.stringify(entry.before?.[key]) !== JSON.stringify(entry.after?.[key]));
}

const show = (value: unknown) => (value === undefined ? '—' : JSON.stringify(value, null, 2));

function Diff({ entry }: { entry: AuditEntry }) {
  const keys = changedKeys(entry);
  if (keys.length === 0) return null;
  return (
    <dl className="mt-3 flex flex-col gap-3">
      {keys.map((key) => (
        <div key={key}>
          <dt className="font-mono text-xs font-semibold">{key}</dt>
          <dd className="mt-1 grid gap-2 sm:grid-cols-2">
            {entry.before && (
              <pre className="overflow-x-auto rounded bg-red-50 p-2 text-xs text-red-950">
                <span className="sr-only">Before: </span>
                {show(entry.before[key])}
              </pre>
            )}
            <pre className="overflow-x-auto rounded bg-green-50 p-2 text-xs text-green-950">
              <span className="sr-only">After: </span>
              {show(entry.after?.[key])}
            </pre>
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function AuditPage() {
  const { search } = useLocation();
  const entityKey = new URLSearchParams(search).get('entityKey');
  const query = entityKey ? `&entityKey=${encodeURIComponent(entityKey)}` : '';
  const first = useResource<{ entries: AuditEntry[]; next: string | null }>(`/api/audit?limit=25${query}`);
  const [extra, setMore] = useState<{ query: string; entries: AuditEntry[]; next: string | null } | null>(null);
  // Pages loaded for an earlier filter do not belong to this one.
  const more = extra?.query === query ? extra : null;
  const entries = [...(first.data?.entries ?? []), ...(more?.entries ?? [])];
  const next = more ? more.next : first.data?.next;

  async function loadMore() {
    if (!next) return;
    const page = await api<{ entries: AuditEntry[]; next: string | null }>(
      `/api/audit?limit=25&before=${next}${query}`,
    );
    setMore({ query, entries: [...(more?.entries ?? []), ...page.entries], next: page.next });
  }

  return (
    <>
      <PageHeader
        title="Audit log"
        description={
          entityKey
            ? `Changes to ${entityKey}. Entries cannot be edited or deleted by the application or its database role.`
            : 'Every change, who made it and what it changed. Entries cannot be edited or deleted by the application or its database role.'
        }
      />
      {first.loading ? (
        <Loading />
      ) : (
        <ol className="flex flex-col gap-3">
          {entries.map((entry) => (
            <li key={entry.id} className="border-line rounded-lg border bg-white p-4" data-testid="audit-entry">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-sm">
                  <span className="font-medium">{entry.actorEmail}</span>{' '}
                  <span className="font-mono">{entry.action}</span> <span className="font-mono">{entry.entityKey}</span>
                  {entry.environment && <span className="text-stone-600"> in {entry.environment}</span>}
                </p>
                <time dateTime={entry.at} className="text-xs text-stone-600">
                  {formatDate(entry.at)}
                </time>
              </div>
              <Diff entry={entry} />
            </li>
          ))}
        </ol>
      )}
      {next && (
        <div className="mt-4">
          <Button onClick={() => void loadMore()}>Load older entries</Button>
        </div>
      )}
    </>
  );
}
