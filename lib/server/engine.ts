import { nanoid } from "nanoid";
import { money } from "@/lib/format";
import { cols } from "@/lib/server/db";
import { verifyPassword } from "@/lib/server/password";
import { knownItemCost, snapshotItemCost, summarizeItemSales } from "@/lib/server/item-profit";
import { memberSpendById } from "@/lib/server/customer-spend";
import { orderLinesFilter, uncoveredRewards } from "@/lib/server/sale-member";
import { venueNow, venueDayRange, venueDateOnlyEpoch, venueDateTimeEpoch, venueTimeEpoch, saleHour, DEFAULT_TZ, minutesLabel } from "@/lib/server/tz";
import type { SessionCtx } from "@/lib/server/session";
import type { Attendant, Game, Item, MemberChange, Player, Purchase, Reward } from "@/lib/server/types";

// Server-side domain engine over MongoDB. Mirrors the previous localStorage
// engine, but async and cookie-session based (session identity comes in via ctx;
// the API route sets/clears the cookies for login/logout).

export class HttpError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const newId = (p: string) => `${p}_${nanoid(12)}`;
const iso = (ms: number | null | undefined) => (ms == null ? null : new Date(ms).toISOString());
const firstNameOf = (name: string | null) => (name ? (name.trim().split(/\s+/)[0] ?? null) : null);
const ngn = (kobo: number) => money(kobo, "NGN");
const durationLabel = (s: number) => (Math.round(s / 60) >= 1 ? `${Math.round(s / 60)} min` : `${s}s`);
const normPhone = (v: unknown) => String(v ?? "").replace(/\s+/g, "");
function pageParams(query: URLSearchParams, size: number) {
  const page = Math.max(1, Math.floor(Number(query.get("page")) || 1));
  return { page, size, skip: (page - 1) * size };
}
const pagesOf = (total: number, size: number) => Math.max(1, Math.ceil(total / size));

// ── serializers ───────────────────────────────────────────────────────────
function sGame(g: Game) {
  return {
    id: g._id, slug: g.slug, name: g.name, description: g.description, category: g.category, icon: g.icon,
    location: g.location, priceKobo: g.priceKobo, priceLabel: ngn(g.priceKobo), durationMinutes: g.durationMinutes,
    minAge: g.minAge, minHeightCm: g.minHeightCm, instructions: g.instructions, rules: g.rules, safety: g.safety,
    status: g.status, featured: g.featured, available: g.status === "active",
  };
}
function sItem(i: Item) {
  const lowStockAt = i.lowStockAt ?? 5;
  return { id: i._id, name: i.name, description: i.description, icon: i.icon, priceKobo: i.priceKobo, priceLabel: ngn(i.priceKobo), active: i.active, stock: i.stock ?? null, lowStockAt, low: i.stock != null && i.stock <= lowStockAt };
}
function sAdminItem(i: Item) {
  return { ...sItem(i), costPriceKobo: i.costPriceKobo ?? null, costPriceLabel: i.costPriceKobo == null ? null : ngn(i.costPriceKobo) };
}
function gameStatus(p: Purchase): "heads_up" | "active" | "completed" | null {
  if (p.kind !== "game" || p.mainEndsAt == null) return null;
  const t = Date.now();
  if (p.headsUpEndsAt != null && t < p.headsUpEndsAt) return "heads_up";
  if (t < p.mainEndsAt) return "active";
  return "completed";
}
function sPurchase(p: Purchase) {
  return {
    id: p._id, kind: p.kind, name: p.name, icon: p.icon, amountKobo: p.amountKobo, amountLabel: ngn(p.amountKobo),
    walkIn: p.playerId == null,
    quantity: p.quantity, createdAt: iso(p.createdAt), location: p.location,
    entrySource: p.entrySource ?? null, recordedAt: iso(p.recordedAt), recordedByName: p.recordedByName ?? null, entryNote: p.entryNote ?? null,
    occurredDate: p.occurredDate ?? null, occurredTime: p.occurredTime ?? null, entryTimezone: p.entryTimezone ?? null,
    headsUpEndsAt: iso(p.headsUpEndsAt), mainEndsAt: iso(p.mainEndsAt), sessionStatus: gameStatus(p),
    voided: p.voidedAt != null,
  };
}
function sMemberChanges(p: Purchase) {
  return (p.memberChanges ?? []).map((m) => ({ at: iso(m.at), byName: m.byName, fromPhone: m.fromPhone, toPhone: m.toPhone }));
}
function sPlayer(p: Player) {
  return { id: p._id, phone: p.phone, name: p.name, firstName: firstNameOf(p.name), createdAt: iso(p.createdAt) };
}

// ── helpers ───────────────────────────────────────────────────────────────
type Cols = Awaited<ReturnType<typeof cols>>;

async function spentOf(c: Cols, playerId: string): Promise<number> {
  const agg = await c.purchases.aggregate([{ $match: { playerId, voidedAt: null } }, { $group: { _id: null, total: { $sum: "$amountKobo" } } }]).toArray();
  return agg[0]?.total ?? 0;
}
// Names of rewards this member already claimed but whose spend they no longer have,
// e.g. after a sale of theirs was voided or moved to someone else.
async function uncoveredRewardNames(c: Cols, playerId: string): Promise<string[]> {
  const reds = await c.redemptions.find({ playerId }).toArray();
  if (reds.length === 0) return [];
  const [spent, claimed] = await Promise.all([
    spentOf(c, playerId),
    c.rewards.find({ _id: { $in: reds.map((x) => x.rewardId) } }).toArray(),
  ]);
  return uncoveredRewards(claimed, spent).map((rw) => rw.name);
}
function gamesPlayedOf(c: Cols, playerId: string): Promise<number> {
  return c.purchases.countDocuments({ playerId, kind: "game", mainEndsAt: { $lte: Date.now() }, voidedAt: null });
}
function activeSessionsOf(c: Cols, playerId: string): Promise<Purchase[]> {
  return c.purchases.find({ playerId, kind: "game", mainEndsAt: { $gt: Date.now() }, voidedAt: null }).sort({ mainEndsAt: 1 }).toArray();
}
function activeRewards(c: Cols): Promise<Reward[]> {
  return c.rewards.find({ active: true }).sort({ spendRequiredKobo: 1 }).toArray();
}
function parseTerms(v: unknown): string[] | null {
  const arr = Array.isArray(v) ? v : typeof v === "string" ? v.split("\n") : [];
  const out = arr.map((s) => String(s).trim()).filter(Boolean);
  return out.length ? out : null;
}
async function redeemedIds(c: Cols, playerId: string): Promise<Set<string>> {
  const reds = await c.redemptions.find({ playerId }).toArray();
  return new Set(reds.map((r) => r.rewardId));
}
function nextRewardFor(rewards: Reward[], spent: number) {
  const nr = rewards.find((r) => r.spendRequiredKobo > spent); // rewards sorted asc
  if (!nr) return null;
  return { name: nr.name, spendRequiredKobo: nr.spendRequiredKobo, spendRequiredLabel: ngn(nr.spendRequiredKobo), remainingKobo: nr.spendRequiredKobo - spent, remainingLabel: ngn(nr.spendRequiredKobo - spent), progressPct: Math.min(100, Math.round((spent / nr.spendRequiredKobo) * 100)) };
}
function rewardCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 5; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return `GP-${s}`;
}

async function requirePlayer(ctx: SessionCtx, c: Cols): Promise<Player> {
  if (!ctx.playerId) throw new HttpError(401, "unauthorized", "Please sign in with your phone number.");
  const p = await c.players.findOne({ _id: ctx.playerId });
  if (!p) throw new HttpError(401, "unauthorized", "Session no longer valid.");
  return p;
}
const ROLE_RANK: Record<string, number> = { staff: 1, manager: 2, admin: 3 };
async function requireAdmin(ctx: SessionCtx, c: Cols, minRole?: "admin" | "manager") {
  if (!ctx.adminId) throw new HttpError(401, "unauthorized", "Admin sign-in required.");
  const a = await c.admins.findOne({ _id: ctx.adminId });
  if (!a) throw new HttpError(401, "unauthorized", "Session no longer valid.");
  if (a.active === false) throw new HttpError(403, "deactivated", "This account has been deactivated.");
  if (minRole && (ROLE_RANK[a.role] ?? 0) < ROLE_RANK[minRole]) {
    throw new HttpError(403, "forbidden", minRole === "admin" ? "This action requires an admin account." : "You don't have access to this.");
  }
  return a;
}
// admin + staff, but NOT managers — managers get a limited catalogue-only view
async function requireNonManager(ctx: SessionCtx, c: Cols) {
  const a = await requireAdmin(ctx, c);
  if (a.role === "manager") throw new HttpError(403, "forbidden", "Managers don't have access to this.");
  return a;
}
async function requireAttendant(ctx: SessionCtx, c: Cols): Promise<Attendant> {
  if (!ctx.attendantId) throw new HttpError(401, "unauthorized", "Attendant sign-in required.");
  const a = await c.attendants.findOne({ _id: ctx.attendantId });
  if (!a) throw new HttpError(401, "unauthorized", "Session no longer valid.");
  if (a.active === false) throw new HttpError(403, "deactivated", "This attendant account has been deactivated.");
  return a;
}

// attendant hours + sale-logging grace, all in venue-local time
async function attHours(c: Cols) {
  const s = await c.settings.findOne({ _id: "app" });
  return { tz: s?.timezone || DEFAULT_TZ, open: s?.attendantOpenMin ?? 360, close: s?.attendantCloseMin ?? 1140, grace: s?.attendantGraceMin ?? 30 };
}
async function assertLoggingOpen(c: Cols, att: Attendant): Promise<void> {
  const h = await attHours(c);
  const now = Date.now();
  const [dayStart] = venueDayRange(h.tz, venueNow(h.tz, now).date);
  const openEpoch = dayStart + h.open * 60000;
  const graceEpoch = dayStart + (h.close + h.grace) * 60000;
  if (now >= openEpoch && now < graceEpoch) return; // open hours + default grace
  if (att.graceUntil && now < att.graceUntil) return; // manager-granted grace
  throw new HttpError(403, "logging_closed", "Sale logging is closed. Ask a manager for extra time to finish up.");
}
// purchase/redemption matching for the analytics/stats period: today | all | custom(days=YYYY-MM-DD,...)
async function periodMatch(c: Cols, query: URLSearchParams) {
  const raw = String(query.get("period") ?? "today");
  const tz = (await attHours(c)).tz;
  const all = raw === "all";
  let days: string[] = [];
  let ranges: [number, number][] = [];
  if (!all) {
    if (raw === "custom") days = String(query.get("days") ?? "").split(",").map((d) => d.trim()).filter(Boolean).slice(0, 62);
    else days = [venueNow(tz).date];
    ranges = days.map((d) => venueDayRange(tz, d));
  }
  const dateClause = (field: string): Record<string, unknown> => {
    if (all) return {};
    if (!ranges.length) return { _id: "__none__" }; // custom with no days selected → match nothing
    if (ranges.length === 1) return { [field]: { $gte: ranges[0][0], $lt: ranges[0][1] } };
    return { $or: ranges.map(([s, e]) => ({ [field]: { $gte: s, $lt: e } })) };
  };
  const period = all ? "all" : raw === "custom" ? "custom" : "today";
  return { tz, period, days, all, ranges, dateClause, match: { voidedAt: null, ...dateClause("createdAt") } };
}
// ── router ────────────────────────────────────────────────────────────────
type Body = Record<string, unknown>;

function itemPrice(v: unknown, label: string): number {
  const n = Number(v);
  if (v === "" || v == null || !Number.isSafeInteger(n) || n < 0) {
    throw new HttpError(400, "validation_error", `${label} must be a non-negative amount.`);
  }
  return n;
}

function percent(part: number, total: number): number | null {
  return total > 0 ? Math.round((part / total) * 1000) / 10 : null;
}

export async function handle(path: string, method: string, body: Body, ctx: SessionCtx, query: URLSearchParams): Promise<unknown> {
  const c = await cols();
  const r = path.split("/").filter(Boolean).slice(1); // drop "api"
  const b = body ?? {};

  // Venue photos are managed by the owner; hiding a photo is reversible and
  // leaves its original Cloudinary file untouched.
  if (r[0] === "admin" && r[1] === "gallery" && !r[2]) {
    await requireAdmin(ctx, c, "admin");
    if (method === "GET") {
      return {
        photos: await c.gallery.find({}).sort({ createdAt: -1 }).toArray(),
        uploadConfigured: Boolean(process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET),
      };
    }
    if (method === "PATCH") {
      const id = String(b.id ?? "");
      const photo = await c.gallery.findOne({ _id: id });
      if (!photo) throw new HttpError(404, "not_found", "Photo not found.");
      const updates: { alt?: string; caption?: string; published?: boolean } = {};
      if ("alt" in b) {
        const alt = String(b.alt ?? "").trim();
        if (alt.length < 5 || alt.length > 140) throw new HttpError(400, "validation_error", "Describe the photo in 5–140 characters.");
        updates.alt = alt;
      }
      if ("caption" in b) {
        const caption = String(b.caption ?? "").trim();
        if (caption.length > 120) throw new HttpError(400, "validation_error", "Caption must be 120 characters or fewer.");
        updates.caption = caption;
      }
      if ("published" in b) {
        if (typeof b.published !== "boolean") throw new HttpError(400, "validation_error", "Choose whether to show the photo.");
        updates.published = b.published;
      }
      if (!Object.keys(updates).length) throw new HttpError(400, "validation_error", "Nothing to update.");
      await c.gallery.updateOne({ _id: id }, { $set: updates });
      return { photo: { ...photo, ...updates } };
    }
  }

  // ── player auth ──
  if (r[0] === "auth" && r[1] === "login" && method === "POST") {
    const phone = normPhone(b.phone);
    if (phone.length < 6) throw new HttpError(400, "validation_error", "Enter a valid phone number.");
    let player = await c.players.findOne({ phone });
    let isNew = false;
    if (!player) {
      player = { _id: newId("ply"), phone, name: (b.name as string)?.trim() || null, createdAt: Date.now() };
      await c.players.insertOne(player);
      isNew = true;
    }
    return { player: sPlayer(player), isNew };
  }
  if (r[0] === "auth" && r[1] === "logout" && method === "POST") return { loggedOut: true };

  if (r[0] === "me" && method === "GET") {
    const p = await requirePlayer(ctx, c);
    const spent = await spentOf(c, p._id);
    const [rewards, redeemed, active] = await Promise.all([
      activeRewards(c),
      redeemedIds(c, p._id),
      c.purchases.countDocuments({ playerId: p._id, kind: "game", mainEndsAt: { $gt: Date.now() }, voidedAt: null }),
    ]);
    const claimable = rewards.filter((x) => spent >= x.spendRequiredKobo && !redeemed.has(x._id)).length;
    return { player: sPlayer(p), spentKobo: spent, spentLabel: ngn(spent), activeSessions: active, claimable };
  }

  if (r[0] === "home" && method === "GET") {
    const p = await requirePlayer(ctx, c);
    const spent = await spentOf(c, p._id);
    const [active, purchases, rewards, redeemed, gp] = await Promise.all([
      activeSessionsOf(c, p._id),
      c.purchases.find({ playerId: p._id, voidedAt: null }).sort({ createdAt: -1 }).toArray(),
      activeRewards(c),
      redeemedIds(c, p._id),
      gamesPlayedOf(c, p._id),
    ]);
    const claimable = rewards.filter((x) => spent >= x.spendRequiredKobo && !redeemed.has(x._id)).map((x) => ({ id: x._id, name: x.name }));
    const upcomingRewards = rewards
      .filter((x) => spent < x.spendRequiredKobo)
      .slice(0, 4)
      .map((x) => ({ id: x._id, name: x.name, remainingLabel: ngn(x.spendRequiredKobo - spent), spendRequiredLabel: ngn(x.spendRequiredKobo), progressPct: Math.min(100, Math.round((spent / x.spendRequiredKobo) * 100)) }));
    return {
      spentKobo: spent, spentLabel: ngn(spent), gamesPlayed: gp,
      activeSessions: active.map(sPurchase), purchases: purchases.map(sPurchase),
      nextReward: nextRewardFor(rewards, spent), claimable, upcomingRewards,
    };
  }

  if (r[0] === "rewards" && !r[1] && method === "GET") {
    const p = await requirePlayer(ctx, c);
    const spent = await spentOf(c, p._id);
    const [rewards, redDocs] = await Promise.all([activeRewards(c), c.redemptions.find({ playerId: p._id }).toArray()]);
    const codeMap = new Map(redDocs.map((d) => [d.rewardId, d.code]));
    const list = rewards.map((x) => {
      const code = codeMap.get(x._id) ?? null;
      const unlocked = spent >= x.spendRequiredKobo;
      return { id: x._id, name: x.name, description: x.description, spendRequiredKobo: x.spendRequiredKobo, spendRequiredLabel: ngn(x.spendRequiredKobo), terms: x.terms ?? null, unlocked, redeemed: !!code, code, claimable: unlocked && !code, progressPct: Math.min(100, Math.round((spent / x.spendRequiredKobo) * 100)) };
    });
    return { spentKobo: spent, spentLabel: ngn(spent), nextReward: nextRewardFor(rewards, spent), rewards: list };
  }
  if (r[0] === "rewards" && r[1] && r[2] === "redeem" && method === "POST") {
    const p = await requirePlayer(ctx, c);
    const reward = await c.rewards.findOne({ _id: r[1] });
    if (!reward || !reward.active) throw new HttpError(404, "reward_not_found", "Reward not found.");
    const spent = await spentOf(c, p._id);
    if (spent < reward.spendRequiredKobo) throw new HttpError(403, "reward_locked", `Spend ${ngn(reward.spendRequiredKobo)} to unlock this reward.`);
    if (await c.redemptions.findOne({ playerId: p._id, rewardId: reward._id })) throw new HttpError(409, "already_redeemed", "You've already redeemed this reward.");
    const code = rewardCode();
    try {
      await c.redemptions.insertOne({ _id: newId("red"), playerId: p._id, rewardId: reward._id, code, redeemedAt: Date.now() });
    } catch {
      throw new HttpError(409, "already_redeemed", "You've already redeemed this reward.");
    }
    return { redeemed: true, code, reward: { name: reward.name, description: reward.description } };
  }

  // member's full purchase history (paginated)
  if (r[0] === "purchases" && method === "GET") {
    const p = await requirePlayer(ctx, c);
    const { page, size, skip } = pageParams(query, 15);
    const filter = { playerId: p._id, voidedAt: null };
    const [items, total] = await Promise.all([
      c.purchases.find(filter).sort({ createdAt: -1 }).skip(skip).limit(size).toArray(),
      c.purchases.countDocuments(filter),
    ]);
    return { purchases: items.map(sPurchase), total, page, pages: pagesOf(total, size) };
  }

  // ── attendant auth ──
  if (r[0] === "attendant" && r[1] === "login" && method === "POST") {
    const att = await c.attendants.findOne({ username: String(b.username ?? "").trim().toLowerCase() });
    if (!att || !verifyPassword(att.password, String(b.password ?? ""))) throw new HttpError(401, "invalid_credentials", "Incorrect username or password.");
    if (att.active === false) throw new HttpError(403, "deactivated", "This attendant account has been deactivated. Ask your manager.");
    const h = await attHours(c);
    const nowMin = venueNow(h.tz).minutes;
    if (nowMin < h.open || nowMin >= h.close) throw new HttpError(403, "access_denied", `Access denied — attendant login is open ${minutesLabel(h.open)}–${minutesLabel(h.close)}.`);
    return { attendant: { id: att._id, name: att.name, username: att.username } };
  }
  if (r[0] === "attendant" && r[1] === "logout" && method === "POST") return { loggedOut: true };
  if (r[0] === "attendant" && r[1] === "me" && method === "GET") {
    const att = await requireAttendant(ctx, c);
    return { attendant: { id: att._id, name: att.name, username: att.username } };
  }

  // ── attendant console (requires an attendant session) ──
  if (r[0] === "attendant" && r[1] === "catalogue" && method === "GET") {
    await requireAttendant(ctx, c);
    const [games, items, settings] = await Promise.all([
      c.games.find({ status: "active" }).toArray(),
      c.items.find({ active: true }).toArray(),
      c.settings.findOne({ _id: "app" }),
    ]);
    games.sort((a, z) => Number(z.featured) - Number(a.featured) || a.name.localeCompare(z.name));
    return { games: games.map(sGame), items: items.map(sItem), headsUpSeconds: settings?.headsUpSeconds ?? 60 };
  }

  // live game timers for the time-keeping tab (including walk-in sessions)
  if (r[0] === "attendant" && r[1] === "sessions" && method === "GET") {
    await requireAttendant(ctx, c);
    const now = Date.now();
    const since = now - 30 * 60 * 1000;
    const rows = await c.purchases.find({ kind: "game", voidedAt: null, mainEndsAt: { $gt: since } }).sort({ mainEndsAt: 1 }).toArray();
    const ids = Array.from(new Set(rows.map((p) => p.playerId).filter((id): id is string => id != null)));
    const players = ids.length ? await c.players.find({ _id: { $in: ids } }).toArray() : [];
    return {
      sessions: rows.map((p) => {
        const pl = players.find((x) => x._id === p.playerId);
        return { id: p._id, game: p.name, quantity: p.quantity, name: p.playerId == null ? `Walk-in guest · ${p._id.slice(-5)}` : pl?.name ?? null, phone: pl?.phone ?? "", headsUpEndsAt: p.headsUpEndsAt, mainEndsAt: p.mainEndsAt };
      }),
    };
  }
  if (r[0] === "attendant" && r[1] === "lookup" && method === "GET") {
    await requireAttendant(ctx, c);
    const phone = normPhone(query.get("phone"));
    const p = await c.players.findOne({ phone });
    if (!p) return { phone, found: false, player: null };
    const [spent, gp] = await Promise.all([spentOf(c, p._id), gamesPlayedOf(c, p._id)]);
    return { phone, found: true, player: { ...sPlayer(p), spentKobo: spent, spentLabel: ngn(spent), gamesPlayed: gp } };
  }
  if (r[0] === "attendant" && r[1] === "purchase" && method === "POST") {
    const att = await requireAttendant(ctx, c);
    await assertLoggingOpen(c, att);
    const walkIn = b.walkIn === true;
    const phone = normPhone(b.phone);
    if (!walkIn && phone.length < 6) throw new HttpError(400, "validation_error", "Enter the player's phone number or select walk-in guest.");
    const kind = b.kind === "item" ? "item" : "game";
    let player: Player | null = walkIn ? null : await c.players.findOne({ phone });
    let isNewPlayer = false;
    if (!walkIn && !player) {
      player = { _id: newId("ply"), phone, name: (b.name as string)?.trim() || null, createdAt: Date.now() };
      await c.players.insertOne(player);
      isNewPlayer = true;
    } else if (player && !player.name && (b.name as string)?.trim()) {
      await c.players.updateOne({ _id: player._id }, { $set: { name: (b.name as string).trim() } });
    }
    const settings = await c.settings.findOne({ _id: "app" });
    const headsUpSeconds = settings?.headsUpSeconds ?? 60;
    const now = Date.now();
    const orderId = newId("ord");
    let purchase: Purchase;
    if (kind === "game") {
      const game = await c.games.findOne({ _id: String(b.refId) });
      if (!game) throw new HttpError(404, "game_not_found", "Pick a game.");
      if (game.status !== "active") throw new HttpError(409, "game_unavailable", "That game is not active.");
      const hours = Math.max(1, Math.floor(Number(b.hours ?? 1)) || 1);
      // Timed games count down the purchased duration after a heads-up; unlimited
      // games run from now until the store's closing time on the day of purchase.
      let headsUpEndsAt: number | null = null;
      let mainEndsAt: number | null = null;
      if (game.durationMinutes > 0) {
        headsUpEndsAt = now + headsUpSeconds * 1000;
        mainEndsAt = headsUpEndsAt + hours * game.durationMinutes * 60 * 1000;
      } else {
        mainEndsAt = venueTimeEpoch(settings?.timezone || DEFAULT_TZ, settings?.storeCloseMin ?? 1020, now);
      }
      purchase = { _id: newId("pur"), playerId: player?._id ?? null, orderId, kind: "game", refId: game._id, name: game.name, icon: game.icon, amountKobo: hours * game.priceKobo, quantity: hours, attendantId: att._id, createdAt: now, headsUpEndsAt, mainEndsAt, location: game.location };
    } else {
      const item = await c.items.findOne({ _id: String(b.refId) });
      if (!item) throw new HttpError(404, "item_not_found", "Pick an item.");
      if (!item.active) throw new HttpError(409, "item_unavailable", "That item is not available.");
      const qty = Math.max(1, Math.floor(Number(b.quantity ?? 1)) || 1);
      purchase = { _id: newId("pur"), playerId: player?._id ?? null, orderId, kind: "item", refId: item._id, name: item.name, icon: item.icon, amountKobo: qty * item.priceKobo, ...snapshotItemCost(item.costPriceKobo, qty), quantity: qty, attendantId: att._id, createdAt: now, headsUpEndsAt: null, mainEndsAt: null, location: null };
      if (item.stock != null) await c.items.updateOne({ _id: item._id }, { $inc: { stock: -qty } });
    }
    await c.purchases.insertOne(purchase);
    if (!player) return { purchase: sPurchase(purchase), player: null, isNewPlayer: false, headsUpSeconds, unlockedRewards: [] };
    const spent = await spentOf(c, player._id);
    const rewards = await activeRewards(c);
    const redeemed = await redeemedIds(c, player._id);
    const unlocked = rewards.filter((x) => spent >= x.spendRequiredKobo && !redeemed.has(x._id)).map((x) => ({ id: x._id, name: x.name }));
    return { purchase: sPurchase(purchase), player: { ...sPlayer(player), spentKobo: spent, spentLabel: ngn(spent) }, isNewPlayer, headsUpSeconds, unlockedRewards: unlocked };
  }

  // batch: record several games/items for a member or walk-in guest in one order
  if (r[0] === "attendant" && r[1] === "order" && method === "POST") {
    const att = await requireAttendant(ctx, c);
    await assertLoggingOpen(c, att);
    const walkIn = b.walkIn === true;
    const phone = normPhone(b.phone);
    if (!walkIn && phone.length < 6) throw new HttpError(400, "validation_error", "Enter the player's phone number or select walk-in guest.");
    const lines = Array.isArray(b.lines) ? (b.lines as Record<string, unknown>[]) : [];
    if (lines.length === 0) throw new HttpError(400, "validation_error", "Add at least one game or item.");
    if (lines.length > 30) throw new HttpError(400, "validation_error", "That's too many lines for one order.");
    let player: Player | null = walkIn ? null : await c.players.findOne({ phone });
    let isNewPlayer = false;
    if (!walkIn && !player) {
      player = { _id: newId("ply"), phone, name: (b.name as string)?.trim() || null, createdAt: Date.now() };
      await c.players.insertOne(player);
      isNewPlayer = true;
    } else if (player && !player.name && (b.name as string)?.trim()) {
      await c.players.updateOne({ _id: player._id }, { $set: { name: (b.name as string).trim() } });
    }
    const settings = await c.settings.findOne({ _id: "app" });
    const headsUpSeconds = settings?.headsUpSeconds ?? 60;
    const now = Date.now();
    const orderId = newId("ord");
    const toInsert: Purchase[] = [];
    for (const line of lines) {
      const kind = line.kind === "item" ? "item" : "game";
      if (kind === "game") {
        const game = await c.games.findOne({ _id: String(line.refId) });
        if (!game) throw new HttpError(404, "game_not_found", "One of the games wasn't found.");
        if (game.status !== "active") throw new HttpError(409, "game_unavailable", `${game.name} is not active.`);
        const hours = Math.max(1, Math.floor(Number(line.hours ?? 1)) || 1);
        let headsUpEndsAt: number | null = null;
        let mainEndsAt: number | null = null;
        if (game.durationMinutes > 0) {
          headsUpEndsAt = now + headsUpSeconds * 1000;
          mainEndsAt = headsUpEndsAt + hours * game.durationMinutes * 60 * 1000;
        } else {
          mainEndsAt = venueTimeEpoch(settings?.timezone || DEFAULT_TZ, settings?.storeCloseMin ?? 1020, now);
        }
        toInsert.push({ _id: newId("pur"), playerId: player?._id ?? null, orderId, kind: "game", refId: game._id, name: game.name, icon: game.icon, amountKobo: hours * game.priceKobo, quantity: hours, attendantId: att._id, createdAt: now, headsUpEndsAt, mainEndsAt, location: game.location });
      } else {
        const item = await c.items.findOne({ _id: String(line.refId) });
        if (!item) throw new HttpError(404, "item_not_found", "One of the items wasn't found.");
        if (!item.active) throw new HttpError(409, "item_unavailable", `${item.name} is not available.`);
        const qty = Math.max(1, Math.floor(Number(line.quantity ?? 1)) || 1);
        toInsert.push({ _id: newId("pur"), playerId: player?._id ?? null, orderId, kind: "item", refId: item._id, name: item.name, icon: item.icon, amountKobo: qty * item.priceKobo, ...snapshotItemCost(item.costPriceKobo, qty), quantity: qty, attendantId: att._id, createdAt: now, headsUpEndsAt: null, mainEndsAt: null, location: null });
        if (item.stock != null) await c.items.updateOne({ _id: item._id }, { $inc: { stock: -qty } });
      }
    }
    await c.purchases.insertMany(toInsert);
    const totalKobo = toInsert.reduce((s, p) => s + p.amountKobo, 0);
    if (!player) return { purchases: toInsert.map(sPurchase), totalKobo, totalLabel: ngn(totalKobo), player: null, isNewPlayer: false, headsUpSeconds, hasGame: toInsert.some((p) => p.kind === "game" && p.mainEndsAt != null), unlockedRewards: [] };
    const spent = await spentOf(c, player._id);
    const rewards = await activeRewards(c);
    const redeemed = await redeemedIds(c, player._id);
    const unlocked = rewards.filter((x) => spent >= x.spendRequiredKobo && !redeemed.has(x._id)).map((x) => ({ id: x._id, name: x.name }));
    return { purchases: toInsert.map(sPurchase), totalKobo, totalLabel: ngn(totalKobo), player: { ...sPlayer(player), spentKobo: spent, spentLabel: ngn(spent) }, isNewPlayer, headsUpSeconds, hasGame: toInsert.some((p) => p.kind === "game" && p.mainEndsAt != null), unlockedRewards: unlocked };
  }

  // reward redemption at the desk — attendant enters the code the guest shows
  if (r[0] === "attendant" && r[1] === "redeem" && method === "POST") {
    const att = await requireAttendant(ctx, c);
    const raw = String(b.code ?? "").trim().toUpperCase().replace(/\s+/g, "");
    if (!raw) throw new HttpError(400, "validation_error", "Enter the reward code.");
    const code = raw.startsWith("GP-") ? raw : `GP-${raw}`;
    const red = await c.redemptions.findOne({ code });
    if (!red) throw new HttpError(404, "code_not_found", "No reward matches that code.");
    if (red.fulfilledAt) throw new HttpError(409, "already_fulfilled", `Already given${red.fulfilledByName ? ` by ${red.fulfilledByName}` : ""}.`);
    const [reward, player] = await Promise.all([
      c.rewards.findOne({ _id: red.rewardId }),
      c.players.findOne({ _id: red.playerId }),
    ]);
    await c.redemptions.updateOne({ _id: red._id }, { $set: { fulfilledAt: Date.now(), fulfilledByName: att.name } });
    return {
      code,
      reward: { name: reward?.name ?? "Reward" },
      player: player ? { firstName: firstNameOf(player.name), phone: player.phone } : null,
    };
  }

  if (r[0] === "attendant" && r[1] === "recent" && method === "GET") {
    await requireAttendant(ctx, c);
    const purchases = await c.purchases.find({}).sort({ createdAt: -1 }).limit(12).toArray();
    const players = await c.players.find({ _id: { $in: [...new Set(purchases.map((p) => p.playerId).filter((id): id is string => id != null))] } }).toArray();
    const pmap = new Map(players.map((p) => [p._id, p]));
    return { purchases: purchases.map((p) => ({ ...sPurchase(p), player: p.playerId == null ? null : { firstName: firstNameOf(pmap.get(p.playerId)?.name ?? null), phone: pmap.get(p.playerId)?.phone ?? "" } })) };
  }

  // member history for the attendant desk (purchases, balance = total spent, rewards)
  if (r[0] === "attendant" && r[1] === "member" && method === "GET") {
    await requireAttendant(ctx, c);
    const phone = normPhone(query.get("phone"));
    const p = await c.players.findOne({ phone });
    if (!p) throw new HttpError(404, "member_not_found", "No member with that phone number.");
    const [spent, gp, purchases, redDocs, rewards] = await Promise.all([
      spentOf(c, p._id),
      gamesPlayedOf(c, p._id),
      c.purchases.find({ playerId: p._id, voidedAt: null }).sort({ createdAt: -1 }).limit(50).toArray(),
      c.redemptions.find({ playerId: p._id }).toArray(),
      activeRewards(c),
    ]);
    const redMap = new Map(redDocs.map((d) => [d.rewardId, d]));
    const rewardList = rewards.map((x) => {
      const red = redMap.get(x._id);
      const unlocked = spent >= x.spendRequiredKobo;
      return { id: x._id, name: x.name, spendRequiredLabel: ngn(x.spendRequiredKobo), unlocked, redeemed: !!red, code: red?.code ?? null, status: red?.fulfilledAt ? "Given" : red ? "Redeemed" : unlocked ? "Ready to redeem" : `${ngn(x.spendRequiredKobo - spent)} to go` };
    });
    return { member: { ...sPlayer(p), spentKobo: spent, spentLabel: ngn(spent), gamesPlayed: gp }, purchases: purchases.map(sPurchase), rewards: rewardList };
  }

  if (r[0] === "admin") return adminApi(c, r, method, b, query, ctx);

  throw new HttpError(404, "not_found", `No handler for ${method} /${r.join("/")}`);
}

async function adminApi(c: Cols, r: string[], method: string, b: Body, query: URLSearchParams, ctx: SessionCtx): Promise<unknown> {
  if (r[1] === "login" && method === "POST") {
    const admin = await c.admins.findOne({ email: String(b.email ?? "").toLowerCase() });
    if (!admin || !verifyPassword(admin.password, String(b.password ?? ""))) throw new HttpError(401, "invalid_credentials", "Incorrect email or password.");
    if (admin.active === false) throw new HttpError(403, "deactivated", "This account has been deactivated.");
    return { admin: { id: admin._id, name: admin.name, email: admin.email, role: admin.role } };
  }
  if (r[1] === "logout" && method === "POST") return { loggedOut: true };
  if (r[1] === "me" && method === "GET") {
    const a = await requireAdmin(ctx, c);
    return { admin: { id: a._id, name: a.name, email: a.email, role: a.role } };
  }
  // low-stock notification count for the console (active, stock-tracked items at/under their threshold)
  if (r[1] === "alerts" && method === "GET") {
    await requireAdmin(ctx, c);
    const items = await c.items.find({ active: true }).toArray();
    const lowStock = items.filter((i) => i.stock != null && i.stock <= (i.lowStockAt ?? 5)).length;
    return { lowStock };
  }

  if (r[1] === "settings" && method === "GET") {
    await requireNonManager(ctx, c);
    const s = await c.settings.findOne({ _id: "app" });
    return { headsUpSeconds: s?.headsUpSeconds ?? 60, attendantOpenMin: s?.attendantOpenMin ?? 360, attendantCloseMin: s?.attendantCloseMin ?? 1140, attendantGraceMin: s?.attendantGraceMin ?? 30, storeCloseMin: s?.storeCloseMin ?? 1020, timezone: s?.timezone || DEFAULT_TZ };
  }
  if (r[1] === "settings" && method === "PATCH") {
    await requireNonManager(ctx, c);
    const set: Record<string, unknown> = {};
    if ("headsUpSeconds" in b) set.headsUpSeconds = Math.max(0, Math.min(600, Math.floor(Number(b.headsUpSeconds))));
    if ("attendantOpenMin" in b) set.attendantOpenMin = Math.max(0, Math.min(1439, Math.floor(Number(b.attendantOpenMin))));
    if ("attendantCloseMin" in b) set.attendantCloseMin = Math.max(0, Math.min(1439, Math.floor(Number(b.attendantCloseMin))));
    if ("attendantGraceMin" in b) set.attendantGraceMin = Math.max(0, Math.min(240, Math.floor(Number(b.attendantGraceMin))));
    if ("storeCloseMin" in b) set.storeCloseMin = Math.max(0, Math.min(1439, Math.floor(Number(b.storeCloseMin))));
    if ("timezone" in b && String(b.timezone).trim()) set.timezone = String(b.timezone).trim();
    if (Object.keys(set).length) await c.settings.updateOne({ _id: "app" }, { $set: set }, { upsert: true });
    const s = await c.settings.findOne({ _id: "app" });
    return { headsUpSeconds: s?.headsUpSeconds ?? 60, attendantOpenMin: s?.attendantOpenMin ?? 360, attendantCloseMin: s?.attendantCloseMin ?? 1140, attendantGraceMin: s?.attendantGraceMin ?? 30, storeCloseMin: s?.storeCloseMin ?? 1020, timezone: s?.timezone || DEFAULT_TZ };
  }

  // full analysis for admin/staff — figures scoped to ?period=today|week|month|all
  if (r[1] === "stats" && method === "GET") {
    await requireNonManager(ctx, c);
    const { match, dateClause, period } = await periodMatch(c, query);
    const now = Date.now();
    const [totalPlayers, periodPurchases, popularAgg, activeSessions, rewardsRedeemed, settings] = await Promise.all([
      c.players.estimatedDocumentCount(),
      c.purchases.find(match).toArray(),
      c.purchases.aggregate([{ $match: { kind: "game", ...match } }, { $group: { _id: "$refId", plays: { $sum: 1 } } }, { $sort: { plays: -1 } }, { $limit: 5 }]).toArray(),
      c.purchases.countDocuments({ kind: "game", mainEndsAt: { $gt: now }, voidedAt: null }),
      c.redemptions.countDocuments(dateClause("redeemedAt")),
      c.settings.findOne({ _id: "app" }),
    ]);
    const games = await c.games.find({ _id: { $in: popularAgg.map((x) => x._id as string) } }).toArray();
    const gmap = new Map(games.map((g) => [g._id, g.name]));
    const revenue = periodPurchases.reduce((n, p) => n + p.amountKobo, 0);
    return {
      period,
      totalPlayers,
      revenueKobo: revenue, revenueLabel: money(revenue, "NGN"),
      gamesLogged: periodPurchases.filter((p) => p.kind === "game").length,
      itemsSold: periodPurchases.filter((p) => p.kind === "item").reduce((n, p) => n + p.quantity, 0),
      activeSessions,
      rewardsRedeemed,
      popularGames: popularAgg.map((x) => ({ gameId: x._id as string, name: gmap.get(x._id as string) ?? "—", plays: x.plays as number })),
      headsUpSeconds: settings?.headsUpSeconds ?? 60,
    };
  }
  // limited daily overview — managers may see it (today only, no all-time revenue)
  if (r[1] === "overview" && method === "GET") {
    await requireAdmin(ctx, c);
    const h = await attHours(c);
    const [t0, t1] = venueDayRange(h.tz, venueNow(h.tz).date);
    const now = Date.now();
    const [todayPurchases, activeSessions, rewardsToday] = await Promise.all([
      c.purchases.find({ createdAt: { $gte: t0, $lt: t1 }, voidedAt: null }).toArray(),
      c.purchases.countDocuments({ kind: "game", mainEndsAt: { $gt: now }, voidedAt: null }),
      c.redemptions.countDocuments({ redeemedAt: { $gte: t0, $lt: t1 } }),
    ]);
    const revToday = todayPurchases.reduce((n, p) => n + p.amountKobo, 0);
    return {
      revenueTodayKobo: revToday, revenueTodayLabel: money(revToday, "NGN"),
      gamesToday: todayPurchases.filter((p) => p.kind === "game").length,
      itemsToday: todayPurchases.filter((p) => p.kind === "item").reduce((n, p) => n + p.quantity, 0),
      activeSessions,
      rewardsToday,
    };
  }

  // deep analytics for admin/staff — trends, top sellers, staff & customers
  if (r[1] === "analytics" && method === "GET") {
    await requireAdmin(ctx, c); // managers may see analytics
    const { match, tz, period, days, all, ranges } = await periodMatch(c, query);
    const purchases = await c.purchases.find(match).toArray();

    // Trend buckets keyed by venue-local day; today's chart also uses venue-local hours.
    const bmap = new Map<string, { rev: number; games: number; items: number; itemRev: number; coveredRev: number; itemCost: number; coveredLines: number }>();
    const hourlyTotals = period === "today" ? Array<number>(24).fill(0) : [];
    let unknownHourKobo = 0;
    for (const p of purchases) {
      const localTime = venueNow(tz, p.createdAt);
      const d = localTime.date;
      if (period === "today") {
        const hour = saleHour(tz, p);
        if (hour == null) unknownHourKobo += p.amountKobo;
        else hourlyTotals[hour] += p.amountKobo;
      }
      const b = bmap.get(d) ?? { rev: 0, games: 0, items: 0, itemRev: 0, coveredRev: 0, itemCost: 0, coveredLines: 0 };
      b.rev += p.amountKobo;
      if (p.kind === "game") b.games += 1;
      else {
        b.items += p.quantity;
        b.itemRev += p.amountKobo;
        const cost = knownItemCost(p);
        if (cost != null) { b.coveredRev += p.amountKobo; b.itemCost += cost; b.coveredLines += 1; }
      }
      bmap.set(d, b);
    }
    let axis: string[];
    if (all) {
      axis = [...bmap.keys()].sort(); // include every day with sales, even beyond the old 92-day cap
    } else {
      axis = [...days].sort();
    }
    const trends = axis.map((d) => {
      const b = bmap.get(d) ?? { rev: 0, games: 0, items: 0, itemRev: 0, coveredRev: 0, itemCost: 0, coveredLines: 0 };
      const itemProfitKobo = b.coveredLines ? b.coveredRev - b.itemCost : null;
      return { date: d, revenueKobo: b.rev, revenueLabel: money(b.rev, "NGN"), games: b.games, items: b.items,
        itemRevenueKobo: b.itemRev, itemRevenueLabel: money(b.itemRev, "NGN"), itemProfitKobo,
        itemProfitLabel: itemProfitKobo == null ? null : ngn(itemProfitKobo), itemCoveragePct: percent(b.coveredRev, b.itemRev) };
    });
    const hourlyRevenue = hourlyTotals.map((revenueKobo, hour) => ({ hour, revenueKobo, revenueLabel: money(revenueKobo, "NGN") }));

    // top games / items
    const gStats = new Map<string, { name: string; plays: number; rev: number }>();
    const iStats = new Map<string, { name: string; qty: number; rev: number; coveredRev: number; cost: number; coveredLines: number }>();
    for (const p of purchases) {
      if (p.kind === "game") {
        const s = gStats.get(p.refId) ?? { name: p.name, plays: 0, rev: 0 };
        s.plays += 1; s.rev += p.amountKobo; gStats.set(p.refId, s);
      } else {
        const s = iStats.get(p.refId) ?? { name: p.name, qty: 0, rev: 0, coveredRev: 0, cost: 0, coveredLines: 0 };
        s.qty += p.quantity; s.rev += p.amountKobo;
        const cost = knownItemCost(p);
        if (cost != null) { s.coveredRev += p.amountKobo; s.cost += cost; s.coveredLines += 1; }
        iStats.set(p.refId, s);
      }
    }
    const topGames = [...gStats.values()].sort((a, b) => b.rev - a.rev).slice(0, 6).map((s) => ({ name: s.name, plays: s.plays, revenueKobo: s.rev, revenueLabel: money(s.rev, "NGN") }));
    const topItems = [...iStats.values()].sort((a, b) => b.rev - a.rev).slice(0, 6).map((s) => ({ name: s.name, qty: s.qty, revenueKobo: s.rev, revenueLabel: money(s.rev, "NGN") }));
    const itemProfit = [...iStats.entries()].sort((a, b) => b[1].rev - a[1].rev).map(([id, s]) => ({
      id, name: s.name, qty: s.qty, revenueKobo: s.rev, revenueLabel: money(s.rev, "NGN"),
      coveredRevenueKobo: s.coveredRev, costKobo: s.cost,
      costLabel: s.coveredLines ? money(s.cost, "NGN") : null,
      profitKobo: s.coveredLines ? s.coveredRev - s.cost : null,
      profitLabel: s.coveredLines ? ngn(s.coveredRev - s.cost) : null,
      coveragePct: percent(s.coveredRev, s.rev),
    }));

    // category (kids/teen) + type (games/items) splits
    const games = await c.games.find({ _id: { $in: [...gStats.keys()] } }).toArray();
    const gcat = new Map(games.map((g) => [g._id, g.category]));
    let kidsKobo = 0, teenKobo = 0;
    for (const [refId, s] of gStats) { if (gcat.get(refId) === "kids") kidsKobo += s.rev; else teenKobo += s.rev; }
    const gamesKobo = purchases.filter((p) => p.kind === "game").reduce((n, p) => n + p.amountKobo, 0);
    const { itemRevenueKobo: itemsKobo, coveredRevenueKobo: coveredItemRevenueKobo, costKobo: itemCostKobo,
      grossProfitKobo: itemGrossProfitKobo, costedItemLines, itemLines } = summarizeItemSales(purchases);

    // attendant performance (new orders have IDs; older sales use player+timestamp)
    const aStats = new Map<string, { orders: Set<string>; rev: number }>();
    for (const p of purchases) {
      const aid = p.entrySource === "manual" ? "__manual__" : p.attendantId ?? "—";
      const s = aStats.get(aid) ?? { orders: new Set<string>(), rev: 0 };
      s.orders.add(p.orderId ?? `${p.playerId}:${p.createdAt}`); s.rev += p.amountKobo; aStats.set(aid, s);
    }
    const atts = await c.attendants.find({ _id: { $in: [...aStats.keys()].filter((k) => k !== "—" && k !== "__manual__") } }).toArray();
    const amap = new Map(atts.map((a) => [a._id, a.name]));
    const attendants = [...aStats.entries()].map(([aid, s]) => ({ name: aid === "__manual__" ? "Manual entries" : aid === "—" ? "Unassigned" : amap.get(aid) ?? "Removed", orders: s.orders.size, revenueKobo: s.rev, revenueLabel: money(s.rev, "NGN") })).sort((a, b) => b.revenueKobo - a.revenueKobo);

    // customer insights
    const spend = memberSpendById(purchases);
    const playerIds = [...spend.keys()];
    const players = await c.players.find({ _id: { $in: playerIds } }).toArray();
    const pmap = new Map(players.map((pl) => [pl._id, pl]));
    let newCount = 0, returningCount = 0;
    for (const pid of playerIds) {
      const pl = pmap.get(pid);
      if (pl && !all && ranges.some(([s, e]) => pl.createdAt >= s && pl.createdAt < e)) newCount += 1; else returningCount += 1;
    }
    const topSpenders = playerIds.map((pid) => { const pl = pmap.get(pid); return { name: pl?.name ?? pl?.phone ?? "Guest", revenueKobo: spend.get(pid) ?? 0 }; }).sort((a, b) => b.revenueKobo - a.revenueKobo).slice(0, 6).map((s) => ({ name: s.name, revenueKobo: s.revenueKobo, revenueLabel: money(s.revenueKobo, "NGN") }));

    return {
      period, days,
      totalRevenueLabel: money(gamesKobo + itemsKobo, "NGN"),
      trends, hourlyRevenue, unknownHourKobo, unknownHourLabel: ngn(unknownHourKobo), topGames, topItems, itemProfit,
      itemFinancials: {
        itemRevenueKobo: itemsKobo, itemRevenueLabel: money(itemsKobo, "NGN"),
        coveredRevenueKobo: coveredItemRevenueKobo, coveredRevenueLabel: money(coveredItemRevenueKobo, "NGN"),
        costKobo: itemCostKobo, costLabel: money(itemCostKobo, "NGN"),
        grossProfitKobo: itemGrossProfitKobo, grossProfitLabel: ngn(itemGrossProfitKobo),
        marginPct: percent(itemGrossProfitKobo, coveredItemRevenueKobo),
        coveragePct: percent(coveredItemRevenueKobo, itemsKobo),
        costedItemLines, itemLines,
      },
      categorySplit: { kidsKobo, teenKobo, kidsLabel: money(kidsKobo, "NGN"), teenLabel: money(teenKobo, "NGN") },
      typeSplit: { gamesKobo, itemsKobo, gamesLabel: money(gamesKobo, "NGN"), itemsLabel: money(itemsKobo, "NGN") },
      attendants, newCount, returningCount, topSpenders,
    };
  }

  // games
  if (r[1] === "games" && !r[2] && method === "GET") { await requireAdmin(ctx, c); return { games: (await c.games.find({}).toArray()).map(sGame) }; }
  if (r[1] === "games" && !r[2] && method === "POST") { await requireAdmin(ctx, c); const g = await buildGame(c, b); await c.games.insertOne(g); return { game: sGame(g) }; }
  if (r[1] === "games" && r[2] && method === "PATCH") {
    await requireAdmin(ctx, c);
    const set = pickGameFields(b);
    const res = await c.games.findOneAndUpdate({ _id: r[2] }, { $set: set }, { returnDocument: "after" });
    if (!res) throw new HttpError(404, "game_not_found", "Game not found.");
    return { game: sGame(res) };
  }
  if (r[1] === "games" && r[2] && method === "DELETE") {
    await requireAdmin(ctx, c, "admin");
    if (await c.purchases.findOne({ kind: "game", refId: r[2] })) throw new HttpError(409, "game_in_use", "This game has purchase history. Deactivate it instead of deleting.");
    await c.games.deleteOne({ _id: r[2] });
    return { deleted: true };
  }

  // items
  if (r[1] === "items" && !r[2] && method === "GET") { await requireAdmin(ctx, c); return { items: (await c.items.find({}).toArray()).map(sAdminItem) }; }
  if (r[1] === "items" && !r[2] && method === "POST") {
    await requireAdmin(ctx, c);
    const name = String(b.name ?? "").trim();
    if (!name) throw new HttpError(400, "validation_error", "Name is required.");
    const stock = b.stock === "" || b.stock == null ? null : Math.max(0, Math.round(Number(b.stock)));
    const lowStockAt = Math.max(0, Math.round(Number(b.lowStockAt)) || 5);
    const item: Item = { _id: newId("item"), name, description: (b.description as string) || null, icon: String(b.icon ?? "coins"), priceKobo: itemPrice(b.priceKobo, "Selling price"), costPriceKobo: itemPrice(b.costPriceKobo, "Cost price"), active: b.active !== false, stock, lowStockAt, createdAt: Date.now() };
    await c.items.insertOne(item);
    return { item: sAdminItem(item) };
  }
  if (r[1] === "items" && r[2] && method === "PATCH") {
    await requireAdmin(ctx, c);
    const set: Record<string, unknown> = {};
    if ("name" in b) set.name = String(b.name);
    if ("description" in b) set.description = (b.description as string) || null;
    if ("icon" in b) set.icon = String(b.icon);
    if ("priceKobo" in b) set.priceKobo = itemPrice(b.priceKobo, "Selling price");
    if ("costPriceKobo" in b) set.costPriceKobo = b.costPriceKobo == null || b.costPriceKobo === "" ? null : itemPrice(b.costPriceKobo, "Cost price");
    if ("active" in b) set.active = Boolean(b.active);
    if ("stock" in b) set.stock = b.stock === "" || b.stock == null ? null : Math.max(0, Math.round(Number(b.stock)));
    if ("lowStockAt" in b) set.lowStockAt = Math.max(0, Math.round(Number(b.lowStockAt)) || 5);
    const res = await c.items.findOneAndUpdate({ _id: r[2] }, { $set: set }, { returnDocument: "after" });
    if (!res) throw new HttpError(404, "item_not_found", "Item not found.");
    return { item: sAdminItem(res) };
  }
  if (r[1] === "items" && r[2] && method === "DELETE") {
    await requireAdmin(ctx, c, "admin");
    if (await c.purchases.findOne({ kind: "item", refId: r[2] })) { await c.items.updateOne({ _id: r[2] }, { $set: { active: false } }); return { disabled: true }; }
    await c.items.deleteOne({ _id: r[2] });
    return { deleted: true };
  }

  // rewards
  if (r[1] === "rewards" && !r[2] && method === "GET") { await requireNonManager(ctx, c); const rewards = await c.rewards.find({}).sort({ spendRequiredKobo: 1 }).toArray(); return { rewards: rewards.map((x) => ({ id: x._id, name: x.name, description: x.description, spendRequiredKobo: x.spendRequiredKobo, spendRequiredLabel: money(x.spendRequiredKobo, "NGN"), terms: x.terms ?? null, active: x.active })) }; }
  if (r[1] === "rewards" && !r[2] && method === "POST") {
    await requireNonManager(ctx, c);
    const name = String(b.name ?? "").trim();
    if (!name) throw new HttpError(400, "validation_error", "Name is required.");
    const reward: Reward = { _id: newId("rwd"), name, description: (b.description as string) || null, spendRequiredKobo: Math.max(100, Math.round(Number(b.spendRequiredKobo ?? 100))), terms: parseTerms(b.terms), active: b.active !== false, createdAt: Date.now() };
    await c.rewards.insertOne(reward);
    return { reward: { id: reward._id, ...reward } };
  }
  if (r[1] === "rewards" && r[2] && method === "PATCH") {
    await requireNonManager(ctx, c);
    const set: Record<string, unknown> = {};
    if ("name" in b) set.name = String(b.name);
    if ("description" in b) set.description = (b.description as string) || null;
    if ("spendRequiredKobo" in b) set.spendRequiredKobo = Math.max(100, Math.round(Number(b.spendRequiredKobo)));
    if ("terms" in b) set.terms = parseTerms(b.terms);
    if ("active" in b) set.active = Boolean(b.active);
    const res = await c.rewards.findOneAndUpdate({ _id: r[2] }, { $set: set }, { returnDocument: "after" });
    if (!res) throw new HttpError(404, "reward_not_found", "Reward not found.");
    return { reward: { id: res._id, ...res } };
  }
  if (r[1] === "rewards" && r[2] && method === "DELETE") {
    await requireAdmin(ctx, c, "admin");
    if (await c.redemptions.findOne({ rewardId: r[2] })) { await c.rewards.updateOne({ _id: r[2] }, { $set: { active: false } }); return { disabled: true }; }
    await c.rewards.deleteOne({ _id: r[2] });
    return { deleted: true };
  }

  // attendants
  if (r[1] === "attendants" && !r[2] && method === "GET") {
    await requireAdmin(ctx, c);
    const atts = await c.attendants.find({}).sort({ createdAt: -1 }).toArray();
    return { attendants: atts.map((a) => ({ id: a._id, name: a.name, username: a.username, password: a.password, active: a.active !== false, graceUntil: a.graceUntil ?? null, createdAt: iso(a.createdAt) })) };
  }
  if (r[1] === "attendants" && !r[2] && method === "POST") {
    await requireAdmin(ctx, c); // admin, staff or manager may add attendants
    const name = String(b.name ?? "").trim();
    const username = String(b.username ?? "").trim().toLowerCase();
    const password = String(b.password ?? "");
    if (!name || !username || !password) throw new HttpError(400, "validation_error", "Name, username and password are all required.");
    if (await c.attendants.findOne({ username })) throw new HttpError(409, "username_taken", "That username is already taken.");
    const att: Attendant = { _id: newId("att"), name, username, password, active: true, createdAt: Date.now() };
    await c.attendants.insertOne(att);
    return { attendant: { id: att._id, name: att.name, username: att.username, active: true, createdAt: iso(att.createdAt) } };
  }
  // manager/admin grant a one-off grace window for an attendant to finish logging
  if (r[1] === "attendants" && r[2] && r[3] === "grace" && method === "POST") {
    await requireAdmin(ctx, c);
    const minutes = Math.max(1, Math.min(240, Math.floor(Number(b.minutes ?? 30)) || 30));
    const until = Date.now() + minutes * 60000;
    const res = await c.attendants.findOneAndUpdate({ _id: r[2] }, { $set: { graceUntil: until } }, { returnDocument: "after" });
    if (!res) throw new HttpError(404, "not_found", "Attendant not found.");
    return { graceUntil: until, minutes };
  }
  // activate / deactivate (soft delete — we keep former-employee records)
  if (r[1] === "attendants" && r[2] && method === "PATCH") {
    await requireAdmin(ctx, c);
    const set: Record<string, unknown> = {};
    if ("active" in b) set.active = b.active !== false;
    if ("password" in b) {
      const pw = String(b.password ?? "").trim();
      if (pw.length < 4) throw new HttpError(400, "validation_error", "Password must be at least 4 characters.");
      set.password = pw; // stored as-is so managers/admins can still reveal it
    }
    if (!Object.keys(set).length) throw new HttpError(400, "validation_error", "Nothing to update.");
    const res = await c.attendants.findOneAndUpdate({ _id: r[2] }, { $set: set }, { returnDocument: "after" });
    if (!res) throw new HttpError(404, "not_found", "Attendant not found.");
    return { attendant: { id: res._id, active: res.active !== false, password: res.password } };
  }

  // managers — limited operators, stored as admin docs with role "manager" (admin only)
  if (r[1] === "managers" && !r[2] && method === "GET") {
    await requireAdmin(ctx, c, "admin");
    const mgrs = await c.admins.find({ role: "manager" }).toArray();
    return { managers: mgrs.map((m) => ({ id: m._id, name: m.name, email: m.email, password: m.password, active: m.active !== false })) };
  }
  if (r[1] === "managers" && !r[2] && method === "POST") {
    await requireAdmin(ctx, c, "admin");
    const name = String(b.name ?? "").trim();
    const email = String(b.email ?? "").trim().toLowerCase();
    const password = String(b.password ?? "");
    if (!name || !email || !password) throw new HttpError(400, "validation_error", "Name, email and password are all required.");
    if (await c.admins.findOne({ email })) throw new HttpError(409, "email_taken", "That email is already in use.");
    const mgr = { _id: newId("mgr"), name, email, password, role: "manager", active: true };
    await c.admins.insertOne(mgr);
    return { manager: { id: mgr._id, name: mgr.name, email: mgr.email } };
  }
  if (r[1] === "managers" && r[2] && method === "PATCH") {
    await requireAdmin(ctx, c, "admin");
    const res = await c.admins.findOneAndUpdate({ _id: r[2], role: "manager" }, { $set: { active: b.active !== false } }, { returnDocument: "after" });
    if (!res) throw new HttpError(404, "not_found", "Manager not found.");
    return { manager: { id: res._id, active: res.active !== false } };
  }

  // players
  if (r[1] === "players" && !r[2] && method === "GET") {
    await requireAdmin(ctx, c); // managers may view members
    const q = (query.get("q") ?? "").trim();
    // escape regex metacharacters so a search term can't inject a costly/greedy pattern
    const rx = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const filter = q ? { $or: [{ name: { $regex: rx, $options: "i" } }, { phone: { $regex: rx } }] } : {};
    const [players, spendAgg, gpAgg, redAgg] = await Promise.all([
      c.players.find(filter).limit(300).toArray(),
      c.purchases.aggregate([{ $match: { voidedAt: null } }, { $group: { _id: "$playerId", total: { $sum: "$amountKobo" } } }]).toArray(),
      c.purchases.aggregate([{ $match: { kind: "game", mainEndsAt: { $lte: Date.now() }, voidedAt: null } }, { $group: { _id: "$playerId", n: { $sum: 1 } } }]).toArray(),
      c.redemptions.aggregate([{ $group: { _id: "$playerId", n: { $sum: 1 } } }]).toArray(),
    ]);
    const spendMap = new Map(spendAgg.map((s) => [s._id as string, s.total as number]));
    const gpMap = new Map(gpAgg.map((s) => [s._id as string, s.n as number]));
    const redMap = new Map(redAgg.map((s) => [s._id as string, s.n as number]));
    const { page, size, skip } = pageParams(query, 20);
    const allRows = players
      .map((p) => ({ id: p._id, phone: p.phone, name: p.name, firstName: firstNameOf(p.name), spentKobo: spendMap.get(p._id) ?? 0, spentLabel: ngn(spendMap.get(p._id) ?? 0), gamesPlayed: gpMap.get(p._id) ?? 0, redemptions: redMap.get(p._id) ?? 0, createdAt: iso(p.createdAt) }))
      .sort((a, z) => z.spentKobo - a.spentKobo);
    return { players: allRows.slice(skip, skip + size), total: allRows.length, page, pages: pagesOf(allRows.length, size) };
  }
  if (r[1] === "players" && r[2] && method === "GET") {
    await requireAdmin(ctx, c); // managers may view members
    const p = await c.players.findOne({ _id: r[2] });
    if (!p) throw new HttpError(404, "player_not_found", "Member not found.");
    const [spent, gp, purchases, reds, allRewards] = await Promise.all([
      spentOf(c, p._id), gamesPlayedOf(c, p._id),
      c.purchases.find({ playerId: p._id }).sort({ createdAt: -1 }).toArray(),
      c.redemptions.find({ playerId: p._id }).sort({ redeemedAt: -1 }).toArray(),
      activeRewards(c),
    ]);
    const rmap = new Map(allRewards.map((x) => [x._id, x.name]));
    const redSet = new Map(reds.map((x) => [x.rewardId, x]));
    const dueRewards = allRewards.map((x) => {
      const red = redSet.get(x._id);
      const unlocked = spent >= x.spendRequiredKobo;
      return { id: x._id, name: x.name, spendRequiredLabel: ngn(x.spendRequiredKobo), unlocked, redeemed: !!red, status: red?.fulfilledAt ? "Given" : red ? "Redeemed" : unlocked ? "Ready to redeem" : `${ngn(x.spendRequiredKobo - spent)} to go` };
    });
    return {
      player: { ...sPlayer(p), spentKobo: spent, spentLabel: ngn(spent), gamesPlayed: gp },
      purchases: purchases.map(sPurchase),
      redemptions: reds.map((x) => ({ id: x._id, rewardName: rmap.get(x.rewardId) ?? "—", code: x.code, redeemedAt: iso(x.redeemedAt) })),
      dueRewards,
    };
  }

  // Sales entered after the fact use the sale's venue-local time for reporting,
  // but retain a separate audit timestamp and operator. They never start timers.
  if (r[1] === "sales" && r[2] === "options" && method === "GET") {
    await requireAdmin(ctx, c, "manager");
    const [games, items, h] = await Promise.all([c.games.find({}).toArray(), c.items.find({}).toArray(), attHours(c)]);
    const now = venueNow(h.tz);
    return {
      timezone: h.tz, date: now.date, time: `${String(Math.floor(now.minutes / 60)).padStart(2, "0")}:${String(now.minutes % 60).padStart(2, "0")}`,
      games: games.map((g) => ({ id: g._id, name: g.name, priceKobo: g.priceKobo, active: g.status === "active" })),
      items: items.map((i) => ({ id: i._id, name: i.name, priceKobo: i.priceKobo, costPriceKobo: i.costPriceKobo ?? null, stock: i.stock ?? null, active: i.active })),
    };
  }
  if (r[1] === "sales" && !r[2] && method === "POST") {
    const me = await requireAdmin(ctx, c, "manager");
    const h = await attHours(c);
    const occurredDate = String(b.occurredDate ?? "");
    const occurredTime = String(b.occurredTime ?? "").trim();
    const occurredAt = occurredTime ? venueDateTimeEpoch(h.tz, occurredDate, occurredTime) : venueDateOnlyEpoch(h.tz, occurredDate);
    const now = Date.now();
    if (occurredAt == null) throw new HttpError(400, "validation_error", "Enter a valid sale date and, if known, time in the venue timezone.");
    if (occurredAt > now) throw new HttpError(400, "validation_error", "A missed sale cannot be dated in the future.");
    const phone = normPhone(b.phone);
    if (phone.length > 0 && phone.length < 6) throw new HttpError(400, "validation_error", "Enter a valid phone number or leave it blank for a walk-in sale.");
    if (b.kind !== "game" && b.kind !== "item") throw new HttpError(400, "validation_error", "Choose a game or item.");
    const kind = b.kind;
    const quantity = Number(b.quantity);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1000) throw new HttpError(400, "validation_error", "Quantity must be between 1 and 1000.");
    const amountKobo = itemPrice(b.amountKobo, "Sale amount");
    const note = String(b.note ?? "").trim();
    if (note.length > 500) throw new HttpError(400, "validation_error", "Note must be 500 characters or fewer.");
    const refId = String(b.refId ?? "");
    const product = kind === "game" ? await c.games.findOne({ _id: refId }) : await c.items.findOne({ _id: refId });
    if (!product) throw new HttpError(404, "not_found", "Choose a game or item from the catalogue.");
    const item = kind === "item" ? product as Item : null;
    if (item && typeof b.adjustStock !== "boolean") throw new HttpError(400, "validation_error", "Choose whether to adjust current stock.");
    const adjustStock = item != null && b.adjustStock === true && item.stock != null;
    if (item && adjustStock && item.stock != null && item.stock < quantity) throw new HttpError(409, "insufficient_stock", "Current stock is lower than this quantity. Turn off stock adjustment if it was already reconciled.");
    const unitCostKobo = item && b.unitCostKobo !== "" && b.unitCostKobo != null ? itemPrice(b.unitCostKobo, "Unit cost") : null;
    if (unitCostKobo != null && !Number.isSafeInteger(unitCostKobo * quantity)) throw new HttpError(400, "validation_error", "Total item cost is too large.");
    const name = String(b.name ?? "").trim();
    let player: Player | null = null;
    if (phone) {
      player = await c.players.findOne({ phone });
      if (!player) {
        player = { _id: newId("ply"), phone, name: name || null, createdAt: now };
        await c.players.insertOne(player);
      }
    }
    const purchase: Purchase = {
      _id: newId("pur"), playerId: player?._id ?? null, kind, refId: product._id, name: product.name, icon: product.icon,
      amountKobo, quantity, attendantId: null, createdAt: occurredAt,
      entrySource: "manual", recordedAt: now, recordedById: me._id, recordedByName: me.name, entryNote: note || null,
      occurredDate, occurredTime: occurredTime || null, entryTimezone: h.tz, stockAdjusted: adjustStock,
      headsUpEndsAt: null, mainEndsAt: kind === "game" ? occurredAt : null, location: kind === "game" ? (product as Game).location : null,
      ...(item ? snapshotItemCost(unitCostKobo, quantity) : {}),
    };
    if (adjustStock) {
      const updated = await c.items.updateOne({ _id: product._id, stock: { $gte: quantity } }, { $inc: { stock: -quantity } });
      if (updated.modifiedCount !== 1) throw new HttpError(409, "insufficient_stock", "Current stock is lower than this quantity. Turn off stock adjustment if it was already reconciled.");
    }
    try {
      await c.purchases.insertOne(purchase);
    } catch (error) {
      if (adjustStock) await c.items.updateOne({ _id: product._id }, { $inc: { stock: quantity } });
      throw error;
    }
    return { sale: sPurchase(purchase) };
  }

  // sales — recent purchases that managers/admin can view and correct (attendant mistakes)
  if (r[1] === "sales" && !r[2] && method === "GET") {
    await requireAdmin(ctx, c);
    const { page, size, skip } = pageParams(query, 20);
    const manualOnly = query.get("source") === "manual";
    const filter = manualOnly ? { entrySource: "manual" as const } : {};
    const [purchases, total] = await Promise.all([
      c.purchases.find(filter).sort(manualOnly ? { recordedAt: -1 } : { createdAt: -1 }).skip(skip).limit(size).toArray(),
      c.purchases.countDocuments(filter),
    ]);
    const ids = [...new Set(purchases.map((p) => p.playerId).filter((id): id is string => id != null))];
    const players = await c.players.find({ _id: { $in: ids } }).toArray();
    const pmap = new Map(players.map((pl) => [pl._id, pl]));
    return {
      sales: purchases.map((p) => {
        const pl = p.playerId == null ? null : pmap.get(p.playerId);
        return {
          id: p._id, kind: p.kind, name: p.name, quantity: p.quantity, amountLabel: ngn(p.amountKobo), walkIn: p.playerId == null,
          createdAt: iso(p.createdAt),
          entrySource: p.entrySource ?? null, recordedAt: iso(p.recordedAt), recordedByName: p.recordedByName ?? null, entryNote: p.entryNote ?? null,
          occurredDate: p.occurredDate ?? null, occurredTime: p.occurredTime ?? null, entryTimezone: p.entryTimezone ?? null,
          player: pl ? { firstName: firstNameOf(pl.name), phone: pl.phone } : null,
          edited: p.editedAt != null, editedByName: p.editedByName ?? null,
          originalQuantity: p.originalQuantity ?? null,
          originalAmountLabel: p.originalAmountKobo != null ? ngn(p.originalAmountKobo) : null,
          voided: p.voidedAt != null, voidedByName: p.voidedByName ?? null,
          memberChanges: sMemberChanges(p),
        };
      }),
      total, page, pages: pagesOf(total, size),
    };
  }
  if (r[1] === "sales" && r[2] && method === "PATCH") {
    const me = await requireAdmin(ctx, c);
    const purchase = await c.purchases.findOne({ _id: r[2] });
    if (!purchase) throw new HttpError(404, "not_found", "Sale not found.");
    if (purchase.voidedAt != null) throw new HttpError(409, "sale_voided", "A voided sale cannot be edited.");
    const newQty = Number(b.quantity ?? purchase.quantity);
    if (!Number.isSafeInteger(newQty) || newQty < 1 || newQty > 1000) throw new HttpError(400, "validation_error", "Quantity must be between 1 and 1000.");
    if (newQty === purchase.quantity) return { ok: true, unchanged: true };
    const unit = Math.round(purchase.amountKobo / Math.max(1, purchase.quantity));
    if (!Number.isSafeInteger(unit * newQty)) throw new HttpError(400, "validation_error", "Sale amount is too large.");
    const set: Record<string, unknown> = { quantity: newQty, amountKobo: unit * newQty, editedAt: Date.now(), editedByName: me.name };
    let stockDelta = 0;
    if (purchase.entrySource === "manual" && purchase.kind === "item" && purchase.stockAdjusted) {
      const extraUnits = newQty - purchase.quantity;
      if (extraUnits > 0) {
        const updated = await c.items.updateOne({ _id: purchase.refId, stock: { $gte: extraUnits } }, { $inc: { stock: -extraUnits } });
        if (updated.modifiedCount !== 1) throw new HttpError(409, "insufficient_stock", "Current stock is too low for this correction.");
      } else {
        const updated = await c.items.updateOne({ _id: purchase.refId, stock: { $ne: null } }, { $inc: { stock: -extraUnits } });
        if (updated.modifiedCount !== 1) throw new HttpError(409, "stock_unavailable", "Tracked stock is unavailable for this correction.");
      }
      stockDelta = -extraUnits;
    }
    if (purchase.kind === "item" && purchase.unitCostKobo != null) set.costAmountKobo = snapshotItemCost(purchase.unitCostKobo, newQty).costAmountKobo;
    if (purchase.originalQuantity == null) { set.originalQuantity = purchase.quantity; set.originalAmountKobo = purchase.amountKobo; }
    if (purchase.kind === "game" && purchase.headsUpEndsAt != null && purchase.mainEndsAt != null) {
      const perUnit = (purchase.mainEndsAt - purchase.headsUpEndsAt) / Math.max(1, purchase.quantity);
      set.mainEndsAt = Math.round(purchase.headsUpEndsAt + perUnit * newQty);
    }
    try {
      const changed = await c.purchases.updateOne({ _id: r[2], voidedAt: null, quantity: purchase.quantity }, { $set: set });
      if (changed.modifiedCount !== 1) throw new HttpError(409, "sale_changed", "This sale changed while you were editing it. Reload and try again.");
    } catch (error) {
      if (stockDelta !== 0) await c.items.updateOne({ _id: purchase.refId, stock: { $ne: null } }, { $inc: { stock: -stockDelta } });
      throw error;
    }
    return { ok: true };
  }
  // void a sale (manager/admin) — kept for audit, removed from revenue & spend
  if (r[1] === "sales" && r[2] && r[3] === "void" && method === "POST") {
    const me = await requireAdmin(ctx, c);
    const purchase = await c.purchases.findOne({ _id: r[2] });
    if (!purchase) throw new HttpError(404, "not_found", "Sale not found.");
    if (purchase.voidedAt) return { ok: true, alreadyVoided: true };
    const set: Record<string, unknown> = { voidedAt: Date.now(), voidedByName: me.name };
    if (purchase.kind === "game" && purchase.mainEndsAt && purchase.mainEndsAt > Date.now()) set.mainEndsAt = Date.now(); // stop a live timer
    const changed = await c.purchases.updateOne({ _id: r[2], voidedAt: null, quantity: purchase.quantity }, { $set: set });
    if (changed.modifiedCount !== 1) {
      const latest = await c.purchases.findOne({ _id: r[2] });
      if (latest?.voidedAt != null) return { ok: true, alreadyVoided: true };
      throw new HttpError(409, "sale_changed", "This sale changed. Reload and try again.");
    }
    let stockWarning: string | null = null;
    if (purchase.entrySource === "manual" && purchase.kind === "item" && purchase.stockAdjusted) {
      try {
        const restored = await c.items.updateOne({ _id: purchase.refId, stock: { $ne: null } }, { $inc: { stock: purchase.quantity } });
        if (restored.modifiedCount !== 1) stockWarning = "The sale was voided, but tracked stock could not be restored. Check inventory.";
      } catch {
        stockWarning = "The sale was voided, but tracked stock could not be restored. Check inventory.";
      }
    }
    let rewardWarning: string | null = null;
    if (purchase.playerId != null) {
      const shortfall = await uncoveredRewardNames(c, purchase.playerId);
      rewardWarning = shortfall.length ? `Heads up: this member is now below the threshold for already-claimed reward(s): ${shortfall.join(", ")}.` : null;
    }
    return { ok: true, warning: [stockWarning, rewardWarning].filter(Boolean).join(" ") || null };
  }
  // change number (manager/admin) — moves a whole order logged on the wrong number
  // to the right member. Only who it belongs to changes: the sale time, timers,
  // stock and the attendant's credit stay as they were.
  if (r[1] === "sales" && r[2] && r[3] === "member" && (method === "GET" || method === "POST")) {
    const me = await requireAdmin(ctx, c, "manager");
    const sale = await c.purchases.findOne({ _id: r[2] });
    if (!sale) throw new HttpError(404, "not_found", "Sale not found.");
    if (sale.voidedAt != null) throw new HttpError(409, "sale_voided", "A voided sale can't be moved to another number.");
    const [lines, from] = await Promise.all([
      c.purchases.find(orderLinesFilter(sale)).toArray(),
      sale.playerId == null ? null : c.players.findOne({ _id: sale.playerId }),
    ]);

    if (method === "GET") {
      const phone = normPhone(query.get("phone"));
      const found = phone.length >= 6 ? await c.players.findOne({ phone }) : null;
      return {
        lines: lines.map((p) => ({ id: p._id, kind: p.kind, name: p.name, quantity: p.quantity, amountLabel: ngn(p.amountKobo) })),
        totalLabel: ngn(lines.reduce((s, p) => s + p.amountKobo, 0)),
        playerId: sale.playerId,
        current: from ? { firstName: firstNameOf(from.name), phone: from.phone } : null,
        target: phone.length < 6 ? null : {
          phone, found: found != null, same: found != null && found._id === sale.playerId,
          name: found?.name ?? null, spentLabel: found ? ngn(await spentOf(c, found._id)) : null,
        },
      };
    }

    const changedMeanwhile = () => new HttpError(409, "sale_changed", "This sale changed while you were editing it. Close this and try again.");
    if (b.fromPlayerId !== undefined && b.fromPlayerId !== sale.playerId) throw changedMeanwhile();
    const walkIn = b.walkIn === true;
    const phone = normPhone(b.phone);
    if (!walkIn && phone.length < 6) throw new HttpError(400, "validation_error", "Enter the right phone number or choose walk-in guest.");
    let to = walkIn ? null : await c.players.findOne({ phone });
    if (walkIn ? sale.playerId == null : to != null && to._id === sale.playerId) {
      throw new HttpError(409, "same_member", walkIn ? "This is already a walk-in sale." : "This sale is already on that number.");
    }
    if (!walkIn && !to) {
      to = { _id: newId("ply"), phone, name: null, createdAt: Date.now() };
      await c.players.insertOne(to);
    }
    const change: MemberChange = {
      at: Date.now(), byId: me._id, byName: me.name,
      fromPlayerId: sale.playerId, fromPhone: from?.phone ?? null,
      toPlayerId: to?._id ?? null, toPhone: to?.phone ?? null,
    };
    const moved = await c.purchases.updateMany(orderLinesFilter(sale), { $set: { playerId: change.toPlayerId }, $push: { memberChanges: change } });
    if (moved.modifiedCount === 0) throw changedMeanwhile();
    const shortfall = sale.playerId == null ? [] : await uncoveredRewardNames(c, sale.playerId);
    return {
      ok: true, moved: moved.modifiedCount,
      warning: shortfall.length ? `${from?.phone ?? "The old number"} already claimed ${shortfall.join(", ")}, and no longer has enough spend for it.` : null,
    };
  }

  if (r[1] === "logs" && method === "GET") {
    await requireNonManager(ctx, c);
    const kind = query.get("kind");
    const filter = kind && kind !== "all" ? { kind: kind as "game" | "item" } : {};
    const { page, size, skip } = pageParams(query, 20);
    const [purchases, total] = await Promise.all([
      c.purchases.find(filter).sort({ createdAt: -1 }).skip(skip).limit(size).toArray(),
      c.purchases.countDocuments(filter),
    ]);
    const [players, attendants] = await Promise.all([
      c.players.find({ _id: { $in: [...new Set(purchases.map((p) => p.playerId).filter((id): id is string => id != null))] } }).toArray(),
      c.attendants.find({ _id: { $in: [...new Set(purchases.map((p) => p.attendantId).filter(Boolean) as string[])] } }).toArray(),
    ]);
    const pmap = new Map(players.map((p) => [p._id, p]));
    const amap = new Map(attendants.map((a) => [a._id, a.name]));
    return {
      logs: purchases.map((p) => ({
        ...sPurchase(p),
        player: p.playerId == null ? null : { id: p.playerId, firstName: firstNameOf(pmap.get(p.playerId)?.name ?? null), phone: pmap.get(p.playerId)?.phone ?? "" },
        attendant: (p.attendantId && amap.get(p.attendantId)) || "—",
        edited: p.editedAt != null, editedAt: iso(p.editedAt), editedByName: p.editedByName ?? null,
        originalQuantity: p.originalQuantity ?? null,
        originalAmountLabel: p.originalAmountKobo != null ? ngn(p.originalAmountKobo) : null,
        voidedAt: iso(p.voidedAt), voidedByName: p.voidedByName ?? null,
        memberChanges: sMemberChanges(p),
      })),
      total, page, pages: pagesOf(total, size),
    };
  }

  throw new HttpError(404, "not_found", `No admin handler for ${method} /${r.join("/")}`);
}

function pickGameFields(b: Body) {
  const out: Record<string, unknown> = {};
  for (const k of ["name", "description", "category", "icon", "location", "priceKobo", "durationMinutes", "minAge", "minHeightCm", "instructions", "rules", "safety", "status", "featured"] as const) {
    if (k in b) out[k] = k === "priceKobo" || k === "durationMinutes" ? Math.max(0, Math.round(Number(b[k]))) : b[k];
  }
  return out;
}
async function buildGame(c: Cols, b: Body): Promise<Game> {
  const name = String(b.name ?? "").trim();
  if (!name) throw new HttpError(400, "validation_error", "Name is required.");
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "game";
  let slug = base;
  let n = 2;
  while (await c.games.findOne({ slug })) slug = `${base}-${n++}`;
  return {
    _id: newId("game"), name, slug,
    description: String(b.description ?? ""), category: b.category === "kids" ? "kids" : "teen", icon: String(b.icon ?? "gamepad"), location: String(b.location ?? ""),
    priceKobo: Math.max(0, Math.round(Number(b.priceKobo ?? 100000))), durationMinutes: Math.max(0, Math.round(Number(b.durationMinutes ?? 60))),
    minAge: b.minAge == null || b.minAge === "" ? null : Number(b.minAge), minHeightCm: b.minHeightCm == null || b.minHeightCm === "" ? null : Number(b.minHeightCm),
    instructions: (b.instructions as string) || null, rules: (b.rules as string) || null, safety: (b.safety as string) || null,
    status: String(b.status ?? "active"), featured: Boolean(b.featured), createdAt: Date.now(),
  };
}
