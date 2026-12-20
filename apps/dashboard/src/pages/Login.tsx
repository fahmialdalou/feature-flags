import { useState, type SubmitEvent } from 'react';
import { api, ApiError } from '../api';
import { Alert, Button, Field, Input } from '../components/ui';
import { useSession } from '../session';

export function LoginPage() {
  const { refresh } = useSession();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    try {
      await api('/api/auth/login', {
        method: 'POST',
        body: { email: form.get('email'), password: form.get('password') },
      });
      await refresh();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Sign-in failed. Try again.');
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-6">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-3">
          <img src="/favicon.svg" alt="" className="size-10" />
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Switchyard</h1>
            <p className="text-sm text-stone-600">Feature flags with an audit trail.</p>
          </div>
        </div>
        <form
          onSubmit={(event) => void submit(event)}
          className="border-line flex flex-col gap-4 rounded-lg border bg-white p-6"
        >
          {error && <Alert>{error}</Alert>}
          <Field label="Email">
            {(id) => <Input id={id} name="email" type="email" autoComplete="username" required />}
          </Field>
          <Field label="Password">
            {(id) => <Input id={id} name="password" type="password" autoComplete="current-password" required />}
          </Field>
          <Button type="submit" tone="primary" disabled={pending}>
            {pending ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>
      </div>
    </main>
  );
}
