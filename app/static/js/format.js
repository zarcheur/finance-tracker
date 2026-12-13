const currency = new Intl.NumberFormat("en-PH", {style: "currency", currency: "PHP"});
const timeZone = "Asia/Manila";

export function money(item) {
  return (item.type === "income" ? "+" : "−") + currency.format(item.amount_centavos / 100);
}

export function pesos(cents) {
  const digits = String(cents).padStart(3, "0");
  return digits.slice(0, -2) + "." + digits.slice(-2);
}

export function centavos(value) {
  const match = /^(\d{1,8})(?:\.(\d{0,2}))?$/.exec(value.trim());
  if (!match) return 0;
  const cents = Number(match[1] + (match[2] ?? "").padEnd(2, "0"));
  return cents <= 1000000000 ? cents : 0;
}

export function today() {
  return new Intl.DateTimeFormat("sv-SE", {timeZone}).format(new Date());
}

export function monthLabel(month) {
  return new Intl.DateTimeFormat("en-PH", {timeZone, month: "long", year: "numeric"})
    .format(new Date(month + "-01T00:00:00Z"));
}

export function dayLabel(day) {
  const now = today();
  if (day === now) return "Today";
  const yesterday = new Date(now);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  if (day === yesterday.toISOString().slice(0, 10)) return "Yesterday";
  return new Intl.DateTimeFormat("en-PH", {timeZone, weekday: "short", month: "short", day: "numeric"})
    .format(new Date(day));
}

export function shiftMonth(month, delta) {
  const date = new Date(month + "-01T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + delta);
  return date.toISOString().slice(0, 7);
}

export function shortMonth(month) {
  return new Intl.DateTimeFormat("en-PH", {timeZone, month: "short"})
    .format(new Date(month + "-01"));
}

export function amount(cents) {
  return currency.format(cents / 100);
}

export function percent(part, total) {
  return String((BigInt(part) * 100n + BigInt(total) / 2n) / BigInt(total)) + "%";
}

export function axisAmount(cents) {
  return new Intl.NumberFormat("en-PH", {currency: "PHP", style: "currency",
    notation: "compact", maximumFractionDigits: 2}).format(cents / 100);
}

export function longDate(day) {
  return new Intl.DateTimeFormat("en-PH", {timeZone, weekday: "long", month: "long", day: "numeric"})
    .format(new Date(day));
}

export function monthName(month) {
  return new Intl.DateTimeFormat("en-PH", {timeZone, month: "long"}).format(new Date(month + "-01"));
}

export function signed(cents) {
  return (cents < 0 || Object.is(cents, -0) ? "−" : "+") + amount(Math.abs(cents));
}
