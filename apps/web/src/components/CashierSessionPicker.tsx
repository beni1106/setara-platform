'use client';

import { useEffect, useState } from 'react';
import { useSetaraSession } from '@/context/SetaraSessionContext';
import { createSessionApiClient, sessionCode, type CoreSessionPayload } from '@/services/setaraLiveAdapter';
import { formatTimeID } from '@/utils/format';

export function CashierSessionPicker() {
  const { state, selectSession, isApproving, isMutating, isOnline, syncError } = useSetaraSession();
  const [sessions, setSessions] = useState<CoreSessionPayload[]>([]);
  const [failed, setFailed] = useState(false);
  const selected = sessionCode(state.sessionId) ? state.sessionId : '';

  useEffect(() => {
    const api = createSessionApiClient(process.env.NEXT_PUBLIC_CORE_API_URL ?? '/core');
    let stopped = false;
    let timer: number;
    async function refresh() {
      try {
        const list = await api.listOpenSessionsForBarista();
        if (!stopped) {
          setSessions(list);
          setFailed(false);
        }
      } catch {
        if (!stopped) setFailed(true);
      } finally {
        if (!stopped) timer = window.setTimeout(refresh, 2500);
      }
    }
    void refresh();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, []);

  return (
    <section className="nb-card-sm rounded-xl bg-surface p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <label htmlFor="cashier-session" className="font-display text-sm font-extrabold">
            Sesi pelanggan
          </label>
          <p className="text-xs text-ink-secondary">Cocokkan kode dengan layar pelanggan.</p>
        </div>
        <select
          id="cashier-session"
          className="min-h-11 max-w-full rounded-lg border-2 border-ink bg-canvas px-3 font-mono text-sm font-bold"
          value={selected}
          disabled={!isOnline || isApproving || isMutating}
          onChange={event => selectSession(event.target.value)}
        >
          <option value="">Pilih sesi ({sessions.length})</option>
          {selected && !sessions.some(s => s.session_id === selected) && (
            <option value={selected}>{sessionCode(selected)}{state.ticket ? ' · Tiket terbit' : ''}</option>
          )}
          {sessions.map(s => (
            <option key={s.session_id} value={s.session_id}>
              {sessionCode(s.session_id)} · {formatTimeID(s.created_at)}
            </option>
          ))}
        </select>
      </div>
      {(failed || syncError) && (
        <p role="alert" className="mt-2 text-sm font-bold text-status-err">
          {syncError || 'Antrean belum tersambung. Mencoba kembali.'}
        </p>
      )}
    </section>
  );
}
