import { useState, type SubmitEvent } from 'react';
import { api, ApiError, text, type SegmentSummary } from '../api';
import { Alert, Button, Field, formatDate, Input, Loading, PageHeader } from '../components/ui';
import { Link, navigate } from '../router';
import { useCan } from '../session';
import { useResource } from '../use-resource';

export function SegmentsPage() {
  const can = useCan();
  const segments = useResource<SegmentSummary[]>('/api/segments');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      const key = text(form, 'key');
      await api('/api/segments', { method: 'POST', body: { key, name: form.get('name') } });
      navigate(`/segments/${key}`);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not create the segment');
    }
  }

  return (
    <>
      <PageHeader
        title="Segments"
        description="Reusable groups of users. Shared by every environment, so a change reaches all of them."
        actions={
          can.edit && !creating ? (
            <Button tone="primary" onClick={() => setCreating(true)}>
              New segment
            </Button>
          ) : null
        }
      />
      {creating && (
        <form
          onSubmit={(event) => void create(event)}
          aria-label="New segment"
          className="border-line mb-8 grid gap-4 rounded-lg border bg-white p-6 sm:grid-cols-2"
        >
          {error && (
            <div className="sm:col-span-2">
              <Alert>{error}</Alert>
            </div>
          )}
          <Field label="Name">{(id) => <Input id={id} name="name" required />}</Field>
          <Field label="Key">{(id) => <Input id={id} name="key" required pattern="[a-z0-9][a-z0-9\-_.]*" />}</Field>
          <div className="flex gap-2 sm:col-span-2">
            <Button type="submit" tone="primary">
              Create segment
            </Button>
            <Button onClick={() => setCreating(false)}>Cancel</Button>
          </div>
        </form>
      )}
      {segments.loading ? (
        <Loading />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {segments.data?.map((segment) => (
            <li key={segment.key} className="border-line rounded-lg border bg-white p-4">
              <Link href={`/segments/${segment.key}`} className="font-medium hover:underline">
                {segment.name}
              </Link>
              <p className="font-mono text-xs text-stone-600">{segment.key}</p>
              {segment.description && <p className="mt-2 text-sm">{segment.description}</p>}
              <p className="mt-2 text-xs text-stone-600">
                {segment.included} included · {segment.excluded} excluded · {segment.rules} rules · updated{' '}
                {formatDate(segment.updatedAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
