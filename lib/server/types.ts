// MongoDB document shapes. IDs are nanoid strings (not ObjectId). Dates are
// epoch-millisecond numbers.

export type Player = { _id: string; phone: string; name: string | null; createdAt: number };

export type GameCategory = "kids" | "teen";
export type Game = {
  _id: string;
  name: string;
  slug: string;
  description: string;
  category: GameCategory;
  icon: string;
  location: string;
  priceKobo: number;
  durationMinutes: number;
  minAge: number | null;
  minHeightCm: number | null;
  instructions: string | null;
  rules: string | null;
  safety: string | null;
  status: string;
  featured: boolean;
  createdAt: number;
};

export type Item = {
  _id: string;
  name: string;
  description: string | null;
  icon: string;
  priceKobo: number;
  costPriceKobo?: number | null; // missing on items created before cost tracking
  active: boolean;
  stock?: number | null; // null/undefined = not stock-tracked
  lowStockAt?: number; // low-stock alert threshold (default 5)
  createdAt: number;
};

export type Purchase = {
  _id: string;
  playerId: string | null; // null for a walk-in sale without a phone number
  orderId?: string; // shared by lines in one attendant order
  kind: "game" | "item";
  refId: string;
  name: string;
  icon: string;
  amountKobo: number;
  unitCostKobo?: number | null; // item cost captured when the sale was logged
  costAmountKobo?: number | null; // total item cost; missing on older sales
  quantity: number;
  attendantId: string | null;
  createdAt: number;
  // Missed sales entered later by an admin/manager. createdAt is when the sale
  // happened; recordedAt is when the operator added it to the system.
  entrySource?: "manual";
  recordedAt?: number;
  recordedById?: string;
  recordedByName?: string;
  entryNote?: string | null;
  occurredDate?: string;
  occurredTime?: string | null; // null means the operator knew only the date
  entryTimezone?: string;
  stockAdjusted?: boolean;
  headsUpEndsAt: number | null;
  mainEndsAt: number | null;
  location: string | null;
  // sale correction audit (set when a manager/admin fixes an attendant's mistake)
  editedAt?: number | null;
  editedByName?: string | null;
  originalQuantity?: number | null;
  originalAmountKobo?: number | null;
  // void (manager/admin) — kept for audit but excluded from revenue & spend
  voidedAt?: number | null;
  voidedByName?: string | null;
  // moved to another member because it was logged on the wrong number
  memberChanges?: MemberChange[];
};

// phone and playerId are null for a walk-in sale
export type MemberChange = {
  at: number;
  byId: string;
  byName: string;
  fromPlayerId: string | null;
  fromPhone: string | null;
  toPlayerId: string | null;
  toPhone: string | null;
};

export type Reward = {
  _id: string;
  name: string;
  description: string | null;
  spendRequiredKobo: number;
  terms: string[] | null;
  active: boolean;
  createdAt: number;
};

export type Redemption = { _id: string; playerId: string; rewardId: string; code: string; redeemedAt: number; fulfilledAt?: number | null; fulfilledByName?: string | null };

export type Admin = { _id: string; email: string; name: string; password: string; role: string; active?: boolean };

export type GalleryPhoto = {
  _id: string;
  url: string;
  cloudinaryId: string;
  alt: string;
  caption: string;
  width: number;
  height: number;
  published: boolean;
  createdAt: number;
};

export type Attendant = { _id: string; name: string; username: string; password: string; createdAt: number; active?: boolean; graceUntil?: number | null };

export type Settings = {
  _id: string;
  headsUpSeconds: number;
  // attendant login window & sale-logging grace, in venue-local time
  attendantOpenMin?: number; // minutes since midnight (default 360 = 6:00)
  attendantCloseMin?: number; // default 1140 = 19:00
  attendantGraceMin?: number; // default 30
  storeCloseMin?: number; // store closing time; unlimited games run until here (default 1020 = 17:00)
  timezone?: string; // IANA tz (default Africa/Lagos)
};
