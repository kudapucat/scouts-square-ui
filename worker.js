function getLocalDateYMD(timeZone = "Australia/Melbourne") {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;
  return `${year}-${month}-${day}`;
}

function normalizeEventDate(rawValue) {
  if (typeof rawValue !== "string") return null;
  const trimmed = rawValue.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;

  const [year, month, day] = trimmed.split("-").map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  const isValidCalendarDate =
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day;

  return isValidCalendarDate ? trimmed : null;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/transactions" && request.method === "POST") {
      try {
        const body = await request.json();

        let paymentMethod = "CARD";
        if (body.payment_method === "CASH") {
          paymentMethod = "CASH";
        } else if (body.payment_method === "EXPENSE") {
          paymentMethod = "EXPENSE";
        }

        const status = String(body.status || "UNKNOWN");
        const totalCents = Number.isInteger(body.total_cents) ? body.total_cents : 0;
        const tenderedCents = Number.isInteger(body.tendered_cents) ? body.tendered_cents : null;
        const changeCents = Number.isInteger(body.change_cents) ? body.change_cents : null;
        const currencyCode = String(body.currency_code || "AUD");
        const squareTxId = body.square_transaction_id ? String(body.square_transaction_id) : null;
        const errorCode = body.error_code ? String(body.error_code) : null;
        const itemsJson = body.items ? JSON.stringify(body.items) : null;
        const eventDate = normalizeEventDate(body.event_date) ?? getLocalDateYMD("Australia/Melbourne");

        await env.DB.prepare(
          `INSERT INTO transactions (
            payment_method,
            status,
            total_cents,
            tendered_cents,
            change_cents,
            currency_code,
            square_transaction_id,
            error_code,
            items_json,
            event_date
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(
            paymentMethod,
            status,
            totalCents,
            tenderedCents,
            changeCents,
            currencyCode,
            squareTxId,
            errorCode,
            itemsJson,
            eventDate
          )
          .run();

        return Response.json({ ok: true, event_date: eventDate }, { status: 201 });
      } catch (err) {
        return Response.json({ ok: false, error: "Failed to log transaction" }, { status: 500 });
      }
    }

    return env.ASSETS.fetch(request);
  }
};