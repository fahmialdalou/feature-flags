import { useState, type SubmitEvent } from 'react';
import { api, ApiError, type ApiKey, type Environment } from '../api';
import { Alert, Badge, Button, Field, formatDate, Input, Loading, PageHeader, Select } from '../components/ui';
import { useCan } from '../session';
import { useResource } from '../use-resource';

export function KeysPage() {
  const can = useCan();
  const environments = useResource<Environment[]>('/api/environments');
  const [selected, setSelected] = useState<string | null>(null);
  const environmentKey = selected ?? environments.data?.[0]?.key ?? null;
  const environment = environments.data?.find((candidate) => candidate.key === environmentKey);
  const allowed = environment ? can.editEnvironment(environment) : false;
  const keys = useResource<ApiKey[]>(allowed && environmentKey ? `/api/environments/${environmentKey}/keys` : null);
  const [secret, setSecret] = useState<{ name: string; value: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function create(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!environmentKey) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      const created = await api<{ name: string; secret: string }>(`/api/environments/${environmentKey}/keys`, {
        method: 'POST',
        body: { name: form.get('name'), kind: form.get('kind') },
      });
      setSecret({ name: created.name, value: created.secret });
      formElement.reset();
      await keys.reload();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not create the key');
    }
  }

  async function revoke(key: ApiKey) {
    if (!window.confirm(`Revoke “${key.name}”? Services using it stop receiving flags immediately.`)) return;
    setError(null);
    try {
      await api(`/api/keys/${key.id}`, { method: 'DELETE' });
      await keys.reload();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not revoke the key');
    }
  }

  return (
    <>
      <PageHeader
        title="API keys"
        description="Server keys download rules and evaluate locally. Client keys only receive evaluated values, for flags marked as available to client keys."
      />
      <div className="mb-6 max-w-xs">
        <Field label="Environment">
          {(id) => (
            <Select
              id={id}
              value={environmentKey ?? ''}
              onChange={(event) => {
                setSelected(event.target.value);
                setSecret(null);
              }}
            >
              {environments.data?.map((candidate) => (
                <option key={candidate.key} value={candidate.key}>
                  {candidate.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      {!environment ? (
        <Loading />
      ) : !allowed ? (
        <Alert tone="info">
          {environment.protected
            ? 'Only owners can manage keys for protected environments.'
            : 'Your role cannot manage API keys.'}
        </Alert>
      ) : (
        <div className="flex flex-col gap-6">
          {secret && (
            <Alert tone="success">
              <p className="font-medium">Copy the key “{secret.name}” now. It is not shown again.</p>
              <code className="mt-2 block rounded bg-white p-2 font-mono text-xs break-all" data-testid="new-secret">
                {secret.value}
              </code>
            </Alert>
          )}
          {error && <Alert>{error}</Alert>}
          <form
            onSubmit={(event) => void create(event)}
            aria-label="Create API key"
            className="flex flex-wrap items-end gap-3"
          >
            <Field label="Key name">
              {(id) => <Input id={id} name="name" required maxLength={80} placeholder="checkout-service" />}
            </Field>
            <Field label="Kind">
              {(id) => (
                <Select id={id} name="kind" defaultValue="SERVER">
                  <option value="SERVER">Server</option>
                  <option value="CLIENT">Client</option>
                </Select>
              )}
            </Field>
            <Button type="submit" tone="primary">
              Create key
            </Button>
          </form>
          <div className="border-line overflow-x-auto rounded-lg border bg-white">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">API keys for {environment.name}</caption>
              <thead className="border-line border-b bg-stone-50">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Name
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Kind
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Key
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Last used
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {keys.data?.map((key) => (
                  <tr key={key.id} className="border-line border-b last:border-0">
                    <td className="px-4 py-3">{key.name}</td>
                    <td className="px-4 py-3">
                      <Badge tone={key.kind === 'SERVER' ? 'signal' : 'neutral'}>{key.kind.toLowerCase()}</Badge>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">{key.prefix}…</td>
                    <td className="px-4 py-3">{formatDate(key.lastUsedAt)}</td>
                    <td className="px-4 py-3 text-right">
                      {key.revokedAt ? (
                        <span className="text-stone-600">Revoked {formatDate(key.revokedAt)}</span>
                      ) : (
                        <Button tone="danger" onClick={() => void revoke(key)} aria-label={`Revoke ${key.name}`}>
                          Revoke
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
