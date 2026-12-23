"use client";

import { useEffect, useRef, useState } from "react";
import { Check, MagnifyingGlass, UserPlus, Warning, X, ClockCounterClockwise as History } from "@phosphor-icons/react";
import { api, ApiClientError } from "@/lib/client";
import { formatPhone, timeAgo } from "@/lib/format";
import { ErrorNote, Spinner } from "@/components/ui";

export type MemberChangeNote = { at: string; byName: string; fromPhone: string | null; toPhone: string | null };

type Preview = {
  lines: { id: string; kind: string; name: string; quantity: number; amountLabel: string }[];
  totalLabel: string;
  playerId: string | null;
  current: { firstName: string | null; phone: string } | null;
  target: { phone: string; found: boolean; same: boolean; name: string | null; spentLabel: string | null } | null;
};

const digits = (phone: string) => phone.replace(/\s+/g, "");

// Audit line under a sale that was moved from one number to another.
export function MemberChangeNotes({ changes }: { changes: MemberChangeNote[] }) {
  return changes.map((c) => (
    <p key={c.at} className="mt-2 flex w-fit items-center gap-1.5 rounded-xl bg-amber-400/10 px-2.5 py-1 text-xs text-amber-300">
      <History size={12} className="shrink-0" />
      <span>Number changed from {c.fromPhone ?? "walk-in"} to {c.toPhone ?? "walk-in"} by {c.byName} · {timeAgo(c.at)}</span>
    </p>
  ));
}

// Moves a sale (and the rest of its order) to the right member.
export function ChangeNumberModal({ saleId, onClose, onMoved }: { saleId: string; onClose: () => void; onMoved: () => Promise<void> }) {
  const [sale, setSale] = useState<Preview | null>(null);
  const [walkIn, setWalkIn] = useState(false);
  const [phone, setPhone] = useState("");
  const [target, setTarget] = useState<Preview["target"]>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const loaded = useRef(false);

  const typed = digits(phone);
  useEffect(() => {
    let stale = false;
    const lookup = typed.length >= 6;
    if (!lookup && loaded.current) return; // the order is on screen already, nothing to look up yet
    const t = setTimeout(async () => {
      try {
        const r = await api<Preview>(`/api/admin/sales/${saleId}/member${lookup ? `?phone=${encodeURIComponent(typed)}` : ""}`);
        if (stale) return;
        loaded.current = true;
        setSale(r); setTarget(r.target); setError("");
      } catch (e) {
        if (!stale) setError(e instanceof ApiClientError ? e.message : "Could not load this sale. Check your connection.");
      }
    }, lookup ? 300 : 0);
    return () => { stale = true; clearTimeout(t); };
  }, [saleId, typed]);

  // only trust a result that belongs to the number on screen right now
  const match = target?.phone === typed ? target : null;
  const ready = sale != null && (walkIn || (match != null && !match.same));

  async function move() {
    if (!sale) return;
    setBusy(true); setError("");
    try {
      const r = await api<{ warning: string | null }>(`/api/admin/sales/${saleId}/member`, { method: "POST", body: { phone: walkIn ? "" : typed, walkIn, fromPlayerId: sale.playerId } });
      await onMoved().catch(() => {}); // the move is saved even if the list can't refresh
      if (r.warning) setWarning(r.warning); else onClose();
    } catch (e) { setError(e instanceof ApiClientError ? e.message : "Could not move the sale."); }
    finally { setBusy(false); }
  }

  const tab = (on: boolean) => `rounded-lg border px-3 py-2.5 text-sm font-semibold ${on ? "border-[#2170ed] bg-[#5a95f2] text-[#ffffff]" : "border-[#dfe3e9] bg-white text-[#0d47a1]"}`;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4" onClick={busy ? undefined : onClose}>
      <div role="dialog" aria-modal="true" aria-label="Change number" className="max-h-full w-full max-w-md overflow-y-auto rounded-3xl border border-white/10 bg-[#141a2e] p-6" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xl font-bold">{warning ? "Sale moved" : "Change number"}</h2>
          <button onClick={onClose} disabled={busy} aria-label="Close" className="text-white/50 hover:text-white"><X size={20} /></button>
        </div>

        {warning ? (
          <>
            <p className="flex items-start gap-2 rounded-xl bg-amber-400/10 px-3 py-3 text-sm text-amber-300"><Warning size={18} className="mt-0.5 shrink-0" /> {warning}</p>
            <button className="btn-primary mt-6 w-full" onClick={onClose}>Got it</button>
          </>
        ) : (
          <>
            {error && <div className="mb-4"><ErrorNote message={error} /></div>}

            {sale ? (
              <div className="rounded-xl border border-white/10 bg-white/5 p-3 text-sm">
                <p className="text-white/55">Logged on <b className="text-[#0d47a1]">{sale.current ? formatPhone(sale.current.phone) : "walk-in, no phone"}</b>{sale.current?.firstName ? ` · ${sale.current.firstName}` : ""}</p>
                <div className="mt-2 max-h-32 space-y-1 overflow-y-auto border-t border-white/10 pt-2">
                  {sale.lines.map((l) => (
                    <div key={l.id} className="flex justify-between gap-2">
                      <span className="truncate text-white/80">{l.name}{l.kind === "game" ? ` · ${l.quantity}h` : l.quantity > 1 ? ` ×${l.quantity}` : ""}</span>
                      <span className="shrink-0 text-white/60">{l.amountLabel}</span>
                    </div>
                  ))}
                </div>
                {sale.lines.length > 1 && <div className="mt-2 flex justify-between border-t border-white/10 pt-2 font-bold"><span>Whole order</span><span className="text-[#0d47a1]">{sale.totalLabel}</span></div>}
              </div>
            ) : !error && <div className="skel h-24 w-full rounded-xl" />}

            {sale?.playerId != null && (
              <div className="mt-4 grid grid-cols-2 gap-2">
                <button type="button" aria-pressed={!walkIn} className={tab(!walkIn)} onClick={() => setWalkIn(false)}>Another number</button>
                <button type="button" aria-pressed={walkIn} className={tab(walkIn)} onClick={() => setWalkIn(true)}>Walk-in · no phone</button>
              </div>
            )}

            {walkIn ? (
              <p className="mt-3 rounded-lg bg-[#e3f3fd] px-3 py-2 text-sm text-[#0d47a1]">The sale stays in revenue, but won&apos;t count toward anyone&apos;s spend or rewards.</p>
            ) : (
              <div className="mt-4">
                <label className="label" htmlFor="right-number">Right number</label>
                <div className="relative">
                  <MagnifyingGlass size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40" />
                  <input id="right-number" className="input pl-9 text-lg" inputMode="tel" autoComplete="off" placeholder="e.g. 08012345678" value={phone} onChange={(e) => setPhone(e.target.value)} autoFocus />
                </div>
                {typed.length >= 6 && !error && (
                  <div className="mt-3 rounded-xl border border-[#bbdefb] bg-[#e3f3fd] px-3 py-2.5 text-[#0d47a1]">
                    <p className="break-all text-2xl font-black tabular-nums">{formatPhone(typed)}</p>
                    {!match ? <p className="text-sm">Checking this number…</p>
                      : match.same ? <p className="text-sm">The sale is already on this number.</p>
                      : match.found ? <p className="flex items-center gap-1.5 text-sm"><Check size={15} className="shrink-0" /> {match.name ?? "Member, no name saved"} · {match.spentLabel} spent</p>
                      : <p className="flex items-start gap-1.5 text-sm"><UserPlus size={15} className="mt-0.5 shrink-0" /> Not a member yet. Moving the sale will create an account for this number.</p>}
                  </div>
                )}
              </div>
            )}

            <p className="mt-4 text-xs text-white/55">The sale time, game timers, stock and attendant stay the same.</p>
            <div className="mt-4 flex gap-3">
              <button className="btn-ghost flex-1" onClick={onClose} disabled={busy}>Cancel</button>
              <button className="btn-primary flex-1" onClick={move} disabled={busy || !ready}>{busy ? <Spinner /> : (sale?.lines.length ?? 0) > 1 ? "Move order" : "Move sale"}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
