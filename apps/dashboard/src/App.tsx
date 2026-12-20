import { useEffect, useRef } from 'react';
import { Loading } from './components/ui';
import { AuditPage } from './pages/Audit';
import { FlagDetailPage } from './pages/FlagDetail';
import { FlagsPage } from './pages/Flags';
import { KeysPage } from './pages/Keys';
import { LoginPage } from './pages/Login';
import { SegmentDetailPage } from './pages/SegmentDetail';
import { SegmentsPage } from './pages/Segments';
import { Link, match, navigate, useLocation } from './router';
import { useSession } from './session';

const NAV = [
  { href: '/flags', label: 'Flags' },
  { href: '/segments', label: 'Segments' },
  { href: '/keys', label: 'API keys' },
  { href: '/audit', label: 'Audit log' },
];

function Page({ path }: { path: string }) {
  let params: Record<string, string> | null;
  if ((params = match('/flags/:key', path))) return <FlagDetailPage flagKey={params['key'] ?? ''} />;
  if ((params = match('/segments/:key', path))) return <SegmentDetailPage segmentKey={params['key'] ?? ''} />;
  if (match('/segments', path)) return <SegmentsPage />;
  if (match('/keys', path)) return <KeysPage />;
  if (match('/audit', path)) return <AuditPage />;
  if (match('/flags', path)) return <FlagsPage />;
  return (
    <div>
      <h1 className="text-2xl font-semibold">Not found</h1>
      <p className="mt-2">
        <Link href="/flags" className="underline">
          Back to flags
        </Link>
      </p>
    </div>
  );
}

export function App() {
  const { me, loading, signOut } = useSession();
  const { path } = useLocation();
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!loading && me && (path === '/' || path === '/login')) navigate('/flags', { replace: true });
  }, [loading, me, path]);

  // Move focus to the new page's content on client-side navigation, as a full page load would.
  useEffect(() => {
    main.current?.focus();
  }, [path]);

  if (loading) return <Loading />;
  if (!me) return <LoginPage />;

  const section = `/${path.split('/')[1] ?? ''}`;
  return (
    <div className="min-h-screen">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:bg-white focus:p-2"
      >
        Skip to content
      </a>
      <header className="border-line border-b bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-3">
          <Link href="/flags" className="flex items-center gap-2 font-semibold tracking-tight">
            <img src="/favicon.svg" alt="" className="size-6" />
            Switchyard
          </Link>
          <nav aria-label="Main">
            <ul className="flex gap-1">
              {NAV.map((item) => (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={section === item.href ? 'page' : undefined}
                    className="rounded-md px-3 py-1.5 text-sm hover:bg-stone-100 aria-[current=page]:bg-stone-100 aria-[current=page]:font-semibold"
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <div className="flex items-center gap-3 text-sm">
            <span>
              {me.name} <span className="text-stone-600">· {me.role.toLowerCase()}</span>
            </span>
            <button type="button" onClick={() => void signOut()} className="underline">
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main id="main" ref={main} tabIndex={-1} className="mx-auto max-w-6xl px-6 py-8 focus:outline-none">
        <Page path={path} />
      </main>
    </div>
  );
}
