const currency = new Intl.NumberFormat("en-PH", {style: "currency", currency: "PHP"});
const timeZone = "Asia/Manila";

// Display-only masking. Editable peso fields continue to use pesos().
let hidden = false;
export function maskAmounts(value) {
  hidden = Boolean(value);
}

export function money(item) {
  if (hidden) return "••••";
  return (item.type === "income" ? "+" : "−") + currency.format(item.amount_centavos / 100);
}

export function pesos(cents) {
  const digits = String(cents).padStart(3, "0");
  return digits.slice(0, -2) + "." + digits.slice(-2);
}

const pesoText = /^(?:\d{1,8}|\d{1,3}(?:,\d{3}){1,2})(?:\.\d{0,2})?$/;

export function centavos(value) {
  const text = value.trim();
  if (!pesoText.test(text)) return 0;
  const [whole, fraction = ""] = text.replaceAll(",", "").split(".");
  const cents = Number(whole + fraction.padEnd(2, "0"));
  return cents <= 1000000000 ? cents : 0;
}

export function formatPesoInput(node) {
  node.inputMode = "decimal";
  function group(event) {
    if (event?.isComposing) return;
    const text = node.value;
    // Reject malformed pasted separators instead of silently changing the amount.
    if (event?.inputType === "insertFromPaste" && !pesoText.test(text.trim())) return;
    const raw = text.replaceAll(",", "");
    if (!/^\d{1,8}(?:\.\d{0,2})?$/.test(raw)) return;
    const formatted = raw.replace(/^\d+/, digits => digits.replace(/\B(?=(\d{3})+$)/g, ","));
    if (text === formatted) return;
    // Keep the same number of non-separator characters before the cursor.
    let left = text.slice(0, node.selectionStart).replaceAll(",", "").length;
    let pos = 0;
    while (left && pos < formatted.length) {
      if (formatted[pos++] !== ",") left--;
    }
    node.value = formatted;
    node.setSelectionRange(pos, pos);
  }
  node.addEventListener("beforeinput", event => {
    const pos = node.selectionStart;
    if (pos !== node.selectionEnd) return;
    // Delete the adjacent digit along with a separator so the cursor never gets stuck.
    if (event.inputType === "deleteContentBackward" && node.value[pos - 1] === ",") {
      node.setSelectionRange(pos - 2, pos);
    } else if (event.inputType === "deleteContentForward" && node.value[pos] === ",") {
      node.setSelectionRange(pos, pos + 2);
    }
  });
  node.addEventListener("input", group);
  node.addEventListener("blur", () => {
    const text = node.value.trim();
    if (!pesoText.test(text)) return;
    const cents = centavos(text);
    if (!cents && !/^0+(?:\.0{0,2})?$/.test(text)) return;
    node.value = pesos(cents);
    group();
  });
  group();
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
  if (hidden) return "••••";
  return currency.format(cents / 100);
}

export function percent(part, total) {
  return String((BigInt(part) * 100n + BigInt(total) / 2n) / BigInt(total)) + "%";
}

export function axisAmount(cents) {
  if (hidden) return "••••";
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
  if (hidden) return "••••";
  return (cents < 0 || Object.is(cents, -0) ? "−" : "+") + amount(Math.abs(cents));
}
