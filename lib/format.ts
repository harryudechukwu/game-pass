// Client-safe formatting helpers (no server imports).

export function pts(n: number): string {
  return n.toLocaleString();
}

export function money(kobo: number, currency = "NGN"): string {
  const symbol = currency === "NGN" ? "₦" : "";
  const fractionDigits = Math.abs(kobo) % 100 === 0 ? 0 : 2;
  const amount = (Math.abs(kobo) / 100).toLocaleString(undefined, { minimumFractionDigits: fractionDigits, maximumFractionDigits: 2 });
  return `${kobo < 0 ? "-" : ""}${symbol}${amount}`;
}

// A game's duration label: 0 (or less) = unlimited, whole hours shown as hours,
// anything else as minutes.
export function durationLabel(min: number | null | undefined): string {
  if (!min || min <= 0) return "Unlimited";
  if (min % 60 === 0) { const h = min / 60; return `${h} hr${h > 1 ? "s" : ""}`; }
  return `${min} min`;
}

// Groups a Nigerian mobile number so it's easy to read back to a customer.
// Anything else is shown exactly as it was typed.
export function formatPhone(phone: string): string {
  const m = /^(0|\+?234)(\d{3})(\d{3})(\d{4})$/.exec(phone.replace(/\s+/g, ""));
  if (!m) return phone;
  return m[1] === "0" ? `0${m[2]} ${m[3]} ${m[4]}` : `${m[1]} ${m[2]} ${m[3]} ${m[4]}`;
}

export function timeAgo(date: string | Date): string {
  const d = typeof date === "string" ? new Date(date) : date;
  const diff = Date.now() - d.getTime();
  const s = Math.round(diff / 1000);
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const days = Math.round(h / 24);
  if (days < 7) return `${days}d ago`;
  return d.toLocaleDateString();
}

export function saleTimeLabel(sale: { createdAt: string; entrySource?: string | null; occurredDate?: string | null; occurredTime?: string | null }): string {
  if (sale.entrySource === "manual" && sale.occurredDate && !sale.occurredTime) return `${sale.occurredDate} · time not recorded`;
  return timeAgo(sale.createdAt);
}

export function dayLabel(date: string | Date): string {
  const d = typeof date === "string" ? new Date(date) : date;
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  const same = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
  if (same(d, today)) return "Today";
  if (same(d, yesterday)) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
}

export function clockTime(date: string | Date | null | undefined): string {
  if (!date) return "—";
  const d = typeof date === "string" ? new Date(date) : date;
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export function mmss(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, "0")}`;
}

// H:MM:SS when there's an hour or more, otherwise M:SS.
export function hms(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0
    ? `${h}:${m.toString().padStart(2, "0")}:${r.toString().padStart(2, "0")}`
    : `${m}:${r.toString().padStart(2, "0")}`;
}
