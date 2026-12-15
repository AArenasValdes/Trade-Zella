'use client';

import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { LoaderCircle, ShieldCheck } from 'lucide-react';
import grisIcon from '@/app/lib/icons/gris.png';

export interface SessionUser { id: string; email?: string }

export function PasswordAuthGate({ children }: { children: (user: SessionUser) => ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    const expired = () => { setUser(null); router.replace('/login'); };
    window.addEventListener('martin-os-session-expired', expired);
    void fetch('/api/auth/session', { cache: 'no-store' }).then(async (response) => {
      if (response.ok) {
        const data = await response.json();
        if (active) setUser(data.user);
      }
    }).catch(() => {}).finally(() => { if (active) setReady(true); });
    return () => { active = false; window.removeEventListener('martin-os-session-expired', expired); };
  }, [router]);
  if (!ready) return <main className="grid min-h-screen place-items-center bg-[#09090B] text-zinc-400"><LoaderCircle className="h-6 w-6 animate-spin" aria-label="Validando sesión" /></main>;
  return user ? children(user) : <PasswordLogin />;
}

export function PasswordLogin() {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const response = await fetch('/api/auth/login', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
      if (!response.ok) {
        setError(response.status === 401 ? 'Clave incorrecta.' : response.status === 429
          ? 'Demasiados intentos. Espera 15 minutos.' : 'Acceso no disponible. Inténtalo de nuevo más tarde.');
        return;
      }
      router.replace('/');
      router.refresh();
    } catch { setError('No pudimos conectar. Inténtalo de nuevo.'); }
    finally { setSubmitting(false); }
  }
  return (
    <main className="grid min-h-screen place-items-center bg-[#09090B] px-5 py-10 text-zinc-100">
      <section className="w-full max-w-md rounded-3xl border border-white/10 bg-zinc-950 p-7 shadow-2xl sm:p-9">
        <Image src={grisIcon} alt="" className="mx-auto mb-4 h-16 w-16 object-contain" priority />
        <p className="text-center text-xs font-semibold uppercase tracking-[0.22em] text-cyan-400">MARTIN // TRADER</p>
        <h1 className="mt-3 text-center text-2xl font-semibold">Tu bitácora te espera</h1>
        <p className="mt-2 text-center text-sm text-zinc-400">Una sesión a la vez. Un paso a la vez.</p>
        <form className="mt-7 space-y-4" onSubmit={submit}>
          <label className="block text-sm text-zinc-300">Clave
            <input autoComplete="current-password" className="mt-1.5 w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2.5 text-zinc-100 outline-none focus:border-cyan-400/60"
              onChange={(event) => setPassword(event.target.value)} required type="password" maxLength={1024} value={password} />
          </label>
          {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
          <button className="flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-400 px-4 py-3 text-sm font-bold text-zinc-950 transition hover:bg-cyan-300 disabled:opacity-60" disabled={submitting} type="submit">
            {submitting ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />} Entrar a la bitácora
          </button>
        </form>
      </section>
    </main>
  );
}

export async function signOut() {
  const response = await fetch('/api/auth/logout', { method: 'POST' });
  if (!response.ok && response.status !== 401) throw new Error('No se pudo cerrar la sesión.');
  window.dispatchEvent(new Event('martin-os-session-expired'));
}
