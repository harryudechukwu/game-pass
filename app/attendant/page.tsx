"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Scan, Check, UserPlus, MagnifyingGlass as Search, Gift, ArrowCounterClockwise as RotateCcw, Minus, Plus, Timer, ShoppingBag, GameController as Gamepad2, SignOut as LogOut, Trash as Trash2, ShoppingCart, List, ClockCounterClockwise, IconContext, Warning } from "@phosphor-icons/react";
import Link from "next/link";
import { X } from "lucide-react";
import { api, ApiClientError } from "@/lib/client";
import { money, durationLabel, formatPhone } from "@/lib/format";
import { Spinner, ErrorNote } from "@/components/ui";
import { TimeKeeper } from "@/components/attendant/TimeKeeper";

type Cat = { id: string; name: string; icon: string; priceKobo: number; priceLabel: string; category?: string; location?: string; durationMinutes?: number };
type Lookup = { phone: string; found: boolean; player: { name: string | null; firstName: string | null; spentLabel: string; gamesPlayed: number } | null };
type OrderLine = { kind: string; name: string; quantity: number; amountLabel: string };
type OrderResult = {
  purchases: OrderLine[];
  totalLabel: string;
  player: { firstName: string | null; phone: string; spentLabel: string } | null;
  isNewPlayer: boolean;
  headsUpSeconds: number;
  hasGame: boolean;
  unlockedRewards: { id: string; name: string }[];
};
type RedeemResult = { code: string; reward: { name: string }; player: { firstName: string | null; phone: string } | null };
type CartLine = { key: string; kind: "game" | "item"; ref: Cat; qty: number };

const MAIN_TABS = [
  { key: "items", label: "Items", icon: ShoppingBag },
  { key: "games", label: "Games", icon: Gamepad2 },
] as const;

export default function AttendantPage() {
  const [games, setGames] = useState<Cat[]>([]);
  const [items, setItems] = useState<Cat[]>([]);
  const [headsUp, setHeadsUp] = useState(60);
  const [mainTab, setMainTab] = useState<"games" | "items">("items");
  const [phone, setPhone] = useState("");
  const [walkIn, setWalkIn] = useState(false);
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<OrderResult | null>(null);
  const [review, setReview] = useState(false);
  const [me, setMe] = useState<{ name: string } | null>(null);
  const [itemQuery, setItemQuery] = useState("");
  const [redeemMode, setRedeemMode] = useState(false);
  const [redeemCode, setRedeemCode] = useState("");
  const [redeemBusy, setRedeemBusy] = useState(false);
  const [redeemError, setRedeemError] = useState("");
  const [redeemResult, setRedeemResult] = useState<RedeemResult | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [blockReason, setBlockReason] = useState<string | null>(null);
  const [view, setView] = useState<"order" | "time">("order");
  const [activeTimers, setActiveTimers] = useState(0);
  const draftRef = useRef(false);
  const router = useRouter();

  const loadStatic = useCallback(async () => {
    const c = await api<{ games: Cat[]; items: Cat[]; headsUpSeconds: number }>("/api/attendant/catalogue");
    setGames(c.games);
    setItems(c.items);
    setHeadsUp(c.headsUpSeconds);
  }, []);

  useEffect(() => {
    api<{ attendant: { name: string } }>("/api/attendant/me")
      .then((r) => { setMe(r.attendant); return loadStatic(); })
      .catch((e) => { if (e instanceof ApiClientError && e.status === 401) router.replace("/attendant/login"); });
  }, [loadStatic, router]);

  // Save the in-progress sale (phone + cart) so an interrupted attendant can pick
  // up where they left off after a refresh, a lock screen, or navigating away.
  useEffect(() => {
    try {
      const raw = localStorage.getItem("cc_att_draft");
      if (raw) {
        const d = JSON.parse(raw) as { phone?: string; walkIn?: boolean; cart?: CartLine[] };
        if (typeof d.phone === "string") setPhone(d.phone);
        if (d.walkIn === true) setWalkIn(true);
        if (Array.isArray(d.cart)) setCart(d.cart);
      }
    } catch { /* ignore an unreadable draft */ }
    draftRef.current = true;
  }, []);
  useEffect(() => {
    if (!draftRef.current) return; // don't write until the initial restore has run
    try {
      if (!phone && !walkIn && cart.length === 0) localStorage.removeItem("cc_att_draft");
      else localStorage.setItem("cc_att_draft", JSON.stringify({ phone, walkIn, cart }));
    } catch { /* storage unavailable */ }
  }, [phone, walkIn, cart]);

  function logout() {
    void api("/api/attendant/logout", { method: "POST" }).catch(() => {});
    router.replace("/attendant/login");
  }

  useEffect(() => {
    if (walkIn || phone.replace(/\s+/g, "").length < 6) { setLookup(null); return; }
    const t = setTimeout(() => { api<Lookup>(`/api/attendant/lookup?phone=${encodeURIComponent(phone)}`).then(setLookup).catch(() => setLookup(null)); }, 300);
    return () => clearTimeout(t);
  }, [phone, walkIn]);

  const list = mainTab === "items"
    ? items.filter((i) => i.name.toLowerCase().includes(itemQuery.trim().toLowerCase()))
    : games;

  function addToCart(kind: "game" | "item", ref: Cat) {
    setCart((prev) => {
      const existing = prev.find((l) => l.kind === kind && l.ref.id === ref.id);
      if (existing) return prev.map((l) => (l === existing ? { ...l, qty: l.qty + 1 } : l));
      return [...prev, { key: `${kind}:${ref.id}:${Date.now()}`, kind, ref, qty: 1 }];
    });
  }
  function setQty(key: string, qty: number) {
    setCart((prev) => prev.map((l) => (l.key === key ? { ...l, qty: Math.max(1, qty) } : l)));
  }
  function removeLine(key: string) {
    setCart((prev) => prev.filter((l) => l.key !== key));
  }

  const total = cart.reduce((s, l) => s + l.ref.priceKobo * l.qty, 0);
  const cartCount = cart.reduce((s, l) => s + l.qty, 0);
  // the lookup lags behind typing, so only trust it for the number on screen
  const customer = lookup?.phone === phone.replace(/\s+/g, "") ? lookup : null;
  const canReview = walkIn || phone.replace(/\s+/g, "").length >= 6;

  async function submitOrder() {
    if (cart.length === 0) return;
    setBusy(true);
    setError("");
    try {
      const res = await api<OrderResult>("/api/attendant/order", {
        method: "POST",
        body: {
          phone: walkIn ? "" : phone,
          walkIn,
          lines: cart.map((l) => ({ kind: l.kind, refId: l.ref.id, ...(l.kind === "game" ? { hours: l.qty } : { quantity: l.qty }) })),
        },
      });
      setResult(res);
      setCart([]);
      await loadStatic();
    } catch (e) {
      setError(e instanceof ApiClientError ? e.message : "Could not record the order.");
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setPhone(""); setWalkIn(false); setLookup(null); setCart([]); setResult(null); setReview(false); setError("");
  }

  async function redeemReward() {
    setRedeemBusy(true); setRedeemError("");
    try {
      const res = await api<RedeemResult>("/api/attendant/redeem", { method: "POST", body: { code: redeemCode } });
      setRedeemResult(res);
    } catch (e) {
      setRedeemError(e instanceof ApiClientError ? e.message : "Could not redeem the code.");
    } finally {
      setRedeemBusy(false);
    }
  }
  function closeRedeem() { setRedeemMode(false); setRedeemCode(""); setRedeemResult(null); setRedeemError(""); }

  const showTime = view === "time" && !redeemMode && !result && !review;

  return (
    <IconContext.Provider value={{ weight: "duotone" }}>
    <main className="min-h-screen">
      <div className="border-b border-[#bbdefb] bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#e3f3fd] text-[#0d47a1]"><Scan size={26} weight="duotone" /></div>
            <div>
              <p className="font-black tracking-tight">Attendant Console</p>
              <p className="text-xs text-white/40">Log games and items bought</p>
            </div>
          </div>
          {/* desktop actions */}
          <div className="hidden items-center gap-3 md:flex">
            {me && <span className="pill">{me.name}</span>}
            <button onClick={logout} className="inline-flex items-center gap-1.5 text-sm text-white/40 hover:text-white"><LogOut size={18} /> Sign out</button>
          </div>
          {/* mobile hamburger */}
          <button onClick={() => setMenuOpen(true)} aria-label="Menu" className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#e3f3fd] text-[#0d47a1] md:hidden"><List size={22} weight="duotone" /></button>
        </div>
      </div>

      {/* mobile expanded nav — like the customer overlay */}
      {menuOpen && (
        <div className="pop-in fixed inset-0 z-50 flex flex-col bg-[#e9f2fb]/95 p-6 backdrop-blur-md md:hidden">
          <div className="flex items-center justify-between">
            {me ? <span className="pill">{me.name}</span> : <span />}
            <button onClick={() => setMenuOpen(false)} aria-label="Close" className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#e3f3fd] text-[#0d47a1]"><X size={22} /></button>
          </div>
          <div className="mt-8 space-y-3">
            <button onClick={() => { setMenuOpen(false); logout(); }} className="flex w-full items-center gap-3 rounded-2xl border border-b-[3px] border-[#e3f3fd] bg-white px-4 py-4 text-left text-lg font-semibold text-[#0d47a1]"><LogOut size={22} weight="duotone" /> Sign out</button>
          </div>
        </div>
      )}

      {/* explains why a gated action button didn't respond, instead of leaving it silently disabled */}
      {blockReason && (
        <div className="pop-in fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setBlockReason(null)}>
          <div className="w-full max-w-sm rounded-3xl border border-b-[3px] border-[#e3f3fd] bg-white p-6 text-center" onClick={(e) => e.stopPropagation()}>
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-400/15 text-amber-500"><Warning size={24} weight="duotone" /></div>
            <h2 className="text-lg font-black text-[#0d47a1]">Not quite ready</h2>
            <p className="mt-2 text-sm text-[#0d47a1]/70">{blockReason}</p>
            <button className="btn-primary mt-5 w-full" onClick={() => setBlockReason(null)}>Got it</button>
          </div>
        </div>
      )}

      <div className="mx-auto max-w-6xl px-6 py-8">
        {!redeemMode && !result && !review && (
          <div className="mb-6 flex flex-wrap items-center gap-2">
            <button onClick={() => setView("order")} className={`inline-flex items-center gap-2 rounded-lg border border-b-[3px] px-4 py-2.5 ${view === "order" ? "border-[#2170ed] bg-[#5a95f2] font-semibold text-[#ffffff]" : "border-[#dfe3e9] bg-white text-white/60 hover:bg-[#f5f8fd]"}`}><ShoppingCart size={18} /> New order</button>
            <button onClick={() => setView("time")} className={`inline-flex items-center gap-2 rounded-lg border border-b-[3px] px-4 py-2.5 ${view === "time" ? "border-[#2170ed] bg-[#5a95f2] font-semibold text-[#ffffff]" : "border-[#dfe3e9] bg-white text-white/60 hover:bg-[#f5f8fd]"}`}><Timer size={18} /> Time keeping{activeTimers > 0 ? ` · ${activeTimers}` : ""}</button>
            <button onClick={() => setRedeemMode(true)} className="inline-flex items-center gap-2 rounded-lg border border-b-[3px] border-[#dfe3e9] bg-white px-4 py-2.5 font-semibold text-[#0d47a1] hover:bg-[#f5f8fd] sm:ml-auto"><Gift size={18} /> Redeem reward</button>
          </div>
        )}
        <TimeKeeper visible={showTime} onActiveCount={setActiveTimers} />
        {showTime ? null : result ? (
          <div className="card mx-auto max-w-lg border-2 border-emerald-400/30 p-8 text-center">
            <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-400/15 text-emerald-300"><Check size={34} /></div>
            <h1 className="text-2xl font-black">Order logged</h1>
            <p className="mt-1 text-white/60">{result.purchases.length} item{result.purchases.length > 1 ? "s" : ""} for <b className="text-white">{result.player ? result.player.firstName ?? (result.isNewPlayer ? "a new member" : "a member") : "Walk-in guest"}</b>.</p>
            {result.player && <p className="mt-1 text-xl font-black tabular-nums text-[#0d47a1]">{formatPhone(result.player.phone)}</p>}
            <div className="mx-auto mt-4 max-w-sm space-y-1 rounded-xl border border-white/10 bg-white/5 p-3 text-left text-sm">
              {result.purchases.map((p, i) => (
                <div key={i} className="flex items-center justify-between gap-2">
                  <span className="truncate text-white/80">{p.name}{p.quantity > 1 ? ` ×${p.quantity}` : ""}</span>
                  <span className="shrink-0 text-white/60">{p.amountLabel}</span>
                </div>
              ))}
              <div className="mt-1 flex items-center justify-between border-t border-white/10 pt-2 font-bold"><span>Total</span><span className="text-[#0d47a1]">{result.totalLabel}</span></div>
            </div>
            {result.hasGame && (
              <p className="mx-auto mt-3 inline-flex items-center gap-2 rounded-full bg-amber-400/10 px-4 py-2 text-sm text-amber-300"><Timer size={15} /> Game timers start after a {result.headsUpSeconds}s heads-up. Track them in Time keeping.</p>
            )}
            {!result.player && <p className="mt-3 text-sm text-white/55">This sale counts in revenue, but not toward member spend or rewards.</p>}
            {result.unlockedRewards.length > 0 && (
              <div className="mx-auto mt-4 max-w-sm rounded-xl border border-[#ffc800]/30 bg-[#ffc800]/10 p-3 text-sm text-[#ffc800]"><Gift size={14} className="mr-1 inline" /> Unlocked: {result.unlockedRewards.map((r) => r.name).join(", ")}</div>
            )}
            <button className="btn-primary mt-6" onClick={reset}><RotateCcw size={16} /> New order</button>
          </div>
        ) : review ? (
          <div className="card mx-auto max-w-lg p-6">
            <h1 className="text-2xl font-black">Review order</h1>
            <p className="mt-1 text-white/55">Check the details before you log it.</p>
            {error && <div className="mt-4"><ErrorNote message={error} /></div>}
            <div className="mt-4 rounded-xl border border-white/10 bg-white/5 p-4">
              <p className="text-sm text-white/50">Customer</p>
              {walkIn ? (
                <p className="text-2xl font-black text-[#0d47a1]">Walk-in · no phone</p>
              ) : (
                <>
                  <p className="break-all text-3xl font-black tabular-nums text-[#0d47a1]">{formatPhone(phone.trim())}</p>
                  {customer?.found && <p className="mt-0.5 flex items-center gap-1.5 text-base font-semibold"><Check size={16} className="shrink-0" /> {customer.player?.name ?? "Registered, no name saved"}</p>}
                  {customer && !customer.found && <p className="mt-2 flex items-start gap-2 rounded-lg bg-amber-400/10 px-3 py-2 text-sm text-amber-300"><UserPlus size={16} className="mt-0.5 shrink-0" /> New number. Read it back to the customer before you log this.</p>}
                </>
              )}
              <div className="mt-3 space-y-2 border-t border-white/10 pt-3">
                {cart.map((l) => (
                  <div key={l.key} className="flex items-center justify-between gap-2 text-sm">
                    <span className="truncate text-white/80">{l.ref.name}{l.kind === "game" ? ` · ${durationLabel(l.ref.durationMinutes)}${l.qty > 1 ? ` ×${l.qty}` : ""}` : l.qty > 1 ? ` ×${l.qty}` : ""}</span>
                    <span className="shrink-0 text-white/70">{money(l.ref.priceKobo * l.qty, "NGN")}</span>
                  </div>
                ))}
              </div>
              <div className="mt-3 flex items-center justify-between border-t border-white/10 pt-3 font-bold">
                <span>Total</span><span className="text-xl text-[#0d47a1]">{money(total, "NGN")}</span>
              </div>
            </div>
            {cart.some((l) => l.kind === "game" && (l.ref.durationMinutes ?? 0) > 0) && (
              <p className="mt-3 rounded-lg bg-amber-400/10 px-3 py-2 text-xs text-amber-300"><Timer size={13} className="mr-1 inline" /> Game timers start after a {headsUp}s heads-up. Track them in Time keeping.</p>
            )}
            {walkIn && <p className="mt-3 text-xs text-white/55">This sale counts in revenue, but not toward member spend or rewards.</p>}
            <div className="mt-6 flex gap-3">
              <button className="btn-ghost flex-1" onClick={() => setReview(false)} disabled={busy}>Back to edit</button>
              <button className="btn-primary flex-1" onClick={submitOrder} disabled={busy}>{busy ? <Spinner /> : "Confirm & log"}</button>
            </div>
          </div>
        ) : redeemMode ? (
          <div className="card mx-auto max-w-lg p-6">
            <h1 className="text-2xl font-black">Redeem a reward</h1>
            <p className="mt-1 text-white/55">Enter the code the guest shows you at the desk.</p>
            {redeemError && <div className="mt-4"><ErrorNote message={redeemError} /></div>}
            {redeemResult ? (
              <div className="mt-5 text-center">
                <div className="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-2xl bg-[#e3f3fd] text-[#0d47a1]"><Gift size={32} weight="duotone" /></div>
                <p className="text-xl font-black">{redeemResult.reward.name}</p>
                <p className="mt-1 text-sm text-white/55">for {redeemResult.player?.firstName ?? redeemResult.player?.phone ?? "the guest"}</p>
                <p className="mx-auto mt-4 max-w-xs rounded-xl bg-[#e3f3fd] px-3 py-2 text-sm font-semibold text-[#0d47a1]">Hand the reward over — it&apos;s now marked as given.</p>
                <div className="mt-6 flex gap-3">
                  <button className="btn-ghost flex-1" onClick={() => { setRedeemResult(null); setRedeemCode(""); }}>Redeem another</button>
                  <button className="btn-primary flex-1" onClick={closeRedeem}>Done</button>
                </div>
              </div>
            ) : (
              <div className="mt-5">
                <label className="label">Reward code</label>
                <input className="input text-center text-2xl font-black uppercase tracking-[0.3em]" placeholder="25FZ7" value={redeemCode} onChange={(e) => setRedeemCode(e.target.value)} autoFocus />
                <div className="mt-5 flex gap-3">
                  <button className="btn-ghost flex-1" onClick={closeRedeem} disabled={redeemBusy}>Cancel</button>
                  <button
                    type="button"
                    className={`btn-primary flex-1 ${redeemCode.trim().length < 4 ? "opacity-60" : ""}`}
                    disabled={redeemBusy}
                    onClick={() => {
                      if (redeemCode.trim().length < 4) { setBlockReason("Enter the full reward code the guest shows you — it needs at least 4 characters."); return; }
                      void redeemReward();
                    }}
                  >
                    {redeemBusy ? <Spinner /> : "Redeem"}
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-2">
            {/* Left: player + catalogue */}
            <div className="space-y-4">
              <div className="card p-5">
                <h2 className="mb-3 font-bold">1 · Customer</h2>
                <div className="mb-3 grid grid-cols-2 gap-2 text-sm">
                  <button type="button" aria-pressed={!walkIn} onClick={() => setWalkIn(false)} className={`rounded-lg border px-3 py-2.5 font-semibold ${!walkIn ? "border-[#2170ed] bg-[#5a95f2] text-white" : "border-[#dfe3e9] bg-white text-[#0d47a1]"}`}>With phone number</button>
                  <button type="button" aria-pressed={walkIn} onClick={() => { setWalkIn(true); setPhone(""); setLookup(null); }} className={`rounded-lg border px-3 py-2.5 font-semibold ${walkIn ? "border-[#2170ed] bg-[#5a95f2] text-white" : "border-[#dfe3e9] bg-white text-[#0d47a1]"}`}>Walk-in · no phone</button>
                </div>
                {walkIn ? (
                  <p className="rounded-lg bg-[#e3f3fd] px-3 py-2 text-sm text-[#0d47a1]">No phone needed. The sale will count in revenue, but won&apos;t earn member rewards.</p>
                ) : <div className="relative">
                  <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40" />
                  <input className="input pl-9 text-lg" inputMode="tel" placeholder="e.g. 08012345678" value={phone} onChange={(e) => setPhone(e.target.value)} autoFocus />
                </div>}
                {!walkIn && customer && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {customer.found && customer.player ? (
                      <>
                        <span className="pill"><Check size={14} /> Registered</span>
                        <Link href={`/attendant/history/${encodeURIComponent(phone.replace(/\s+/g, ""))}`} className="inline-flex items-center gap-1.5 rounded-lg border border-b-[3px] border-[#dfe3e9] bg-white px-3 py-1.5 text-sm font-semibold text-[#0d47a1]"><ClockCounterClockwise size={15} /> View history</Link>
                      </>
                    ) : (
                      <span className="pill"><UserPlus size={14} /> New guest</span>
                    )}
                  </div>
                )}
              </div>

              <div className="card p-5">
                <h2 className="mb-3 font-bold">2 · Add games &amp; items</h2>
                <div className="mb-3 flex gap-2">
                  {MAIN_TABS.map((t) => (
                    <button key={t.key} onClick={() => setMainTab(t.key)} className={`flex flex-1 items-center justify-center gap-2 rounded-lg border border-b-[3px] px-4 py-2 text-base ${mainTab === t.key ? "border-[#2170ed] bg-[#5a95f2] font-semibold text-[#ffffff]" : "border-transparent bg-white/5 text-white/60 hover:bg-white/10"}`}>
                      <t.icon size={20} /> {t.label}
                    </button>
                  ))}
                </div>
                {mainTab === "items" && (
                  <div className="relative mb-3 mt-3">
                    <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-white/40" />
                    <input className="input pl-9" placeholder="Search items…" value={itemQuery} onChange={(e) => setItemQuery(e.target.value)} />
                  </div>
                )}
                <div key={mainTab} className={`cc-rise mt-5 grid grid-cols-2 gap-3 ${mainTab === "items" ? "sm:grid-cols-3" : ""}`}>
                  {list.map((c) => {
                    const kind = mainTab === "items" ? "item" : "game";
                    const inCart = cart.find((l) => l.kind === kind && l.ref.id === c.id);
                    return (
                      <button key={c.id} onClick={() => addToCart(kind, c)} className={`relative flex min-h-[84px] flex-col justify-start rounded-2xl border border-b-[3px] border-[#dfe3e9] p-4 text-left transition ${inCart ? "bg-[#5a95f2]/10" : "hover:bg-[#f5f8fd]"}`}>
                        {inCart && <span className="absolute right-3 top-3 z-10 flex h-6 min-w-6 items-center justify-center rounded-full bg-[#5a95f2] px-1.5 text-sm font-bold text-white">{inCart.qty}</span>}
                        <p className="line-clamp-2 pr-6 text-base font-bold leading-snug sm:text-lg">{c.name}</p>
                        <p className="mt-1 text-sm font-semibold text-white/45 sm:text-base">{c.priceLabel}{mainTab !== "items" && c.durationMinutes != null ? ` · ${durationLabel(c.durationMinutes)}` : ""}</p>
                      </button>
                    );
                  })}
                  {list.length === 0 && <p className="col-span-full py-6 text-center text-sm text-white/40">{mainTab === "games" ? "No games here yet — add them in admin." : "No items yet — add them in admin."}</p>}
                </div>
              </div>
            </div>

            {/* Right: order (cart) + recent */}
            <div className="space-y-4">
              <div className="card p-5 lg:sticky lg:top-6">
                <h2 className="mb-3 flex items-center gap-2 font-bold"><ShoppingCart size={20} /> Order {cartCount > 0 && <span className="pill bg-white/10 text-white/70">{cartCount}</span>}</h2>
                {error && <div className="mb-3"><ErrorNote message={error} /></div>}
                {cart.length === 0 ? (
                  <p className="text-sm text-white/45">Tap games or items on the left to add them to the order.</p>
                ) : (
                  <div className="space-y-3">
                    {cart.map((l) => (
                      <div key={l.key} className="flex items-center gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-base font-semibold">{l.ref.name}</p>
                          <p className="text-sm text-white/45">{money(l.ref.priceKobo * l.qty, "NGN")}{l.kind === "game" && l.ref.durationMinutes != null ? ` · ${durationLabel(l.ref.durationMinutes)}` : ""}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button className="rounded-lg border border-[#bbdefb] bg-white p-2 text-[#0d47a1] hover:bg-[#0d47a1]/5" onClick={() => setQty(l.key, l.qty - 1)}><Minus size={18} /></button>
                          <span className="w-6 text-center text-base font-bold">{l.qty}</span>
                          <button className="rounded-lg border border-[#bbdefb] bg-white p-2 text-[#0d47a1] hover:bg-[#0d47a1]/5" onClick={() => setQty(l.key, l.qty + 1)}><Plus size={18} /></button>
                          <button className="ml-1 rounded-lg p-2 text-white/40 hover:text-red-500" onClick={() => removeLine(l.key)}><Trash2 size={20} /></button>
                        </div>
                      </div>
                    ))}
                    <div className="flex items-center justify-between border-t border-white/10 pt-3">
                      <span className="text-base font-semibold">Total</span>
                      <span className="text-2xl font-black text-[#0d47a1]">{money(total, "NGN")}</span>
                    </div>
                    {cart.some((l) => l.kind === "game" && (l.ref.durationMinutes ?? 0) > 0) && (
                      <p className="rounded-lg bg-amber-400/10 px-3 py-2 text-xs text-amber-300">Game timers start after a {headsUp}s heads-up. Track them in Time keeping.</p>
                    )}
                    <button
                      type="button"
                      className={`btn-primary w-full py-4 ${!canReview ? "opacity-60" : ""}`}
                      onClick={() => {
                        if (!canReview) { setBlockReason("Enter the customer's phone number, or tap “Walk-in · no phone” in step 1, before you can review and log this order."); return; }
                        setError(""); setReview(true);
                      }}
                    >
                      Review order
                    </button>
                  </div>
                )}
              </div>

            </div>
          </div>
        )}
      </div>
    </main>
    </IconContext.Provider>
  );
}
