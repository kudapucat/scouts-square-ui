const ITEMS_REPORT_SQL = `
SELECT
  CASE
    WHEN t.payment_method = 'EXPENSE' THEN 'Expense'
    WHEN LOWER(json_extract(item.value, '$.name')) IN ('sausage', 'sausage and onion', 'onion in bread') THEN 'Food'
    WHEN LOWER(json_extract(item.value, '$.name')) IN ('solo', 'pepsi max', 'lemonade', 'water') THEN 'Drink'
    ELSE 'Other'
  END AS entry_type,
  json_extract(item.value, '$.name') AS item_name,
  SUM(COALESCE(CAST(json_extract(item.value, '$.qty') AS INTEGER), 1)) AS total_qty
FROM transactions t,
  json_each(t.items_json) AS item
WHERE t.items_json IS NOT NULL
  AND json_valid(t.items_json)
  AND t.status IN ('COMPLETED', 'APPROVED')
  AND (? IS NULL OR TRIM(t.event_date) = ?)
GROUP BY
  entry_type,
  item_name
ORDER BY
  CASE entry_type
    WHEN 'Food' THEN 1
    WHEN 'Drink' THEN 2
    WHEN 'Expense' THEN 4
    ELSE 3
  END ASC,
  total_qty DESC,
  item_name ASC
`;

const TOTALS_REPORT_SQL = `
WITH categories (sort_order, category) AS (
  VALUES
    (1, 'Cash Sales'),
    (2, 'Square Sales'),
    (3, 'Expenses')
),
filtered_tx AS (
  SELECT
    CASE
      WHEN payment_method = 'CASH' THEN 'Cash Sales'
      WHEN payment_method = 'CARD' THEN 'Square Sales'
      WHEN payment_method = 'EXPENSE' THEN 'Expenses'
    END AS category,
    total_cents
  FROM transactions
  WHERE status IN ('COMPLETED', 'APPROVED')
    AND payment_method IN ('CASH', 'CARD', 'EXPENSE')
    AND (? IS NULL OR TRIM(event_date) = ?)
),
grouped AS (
  SELECT
    c.sort_order,
    c.category,
    COUNT(t.total_cents) AS transaction_count,
    COALESCE(SUM(t.total_cents), 0) AS total_cents
  FROM categories c
  LEFT JOIN filtered_tx t
    ON t.category = c.category
  GROUP BY
    c.sort_order,
    c.category
)
SELECT
  category,
  transaction_count,
  ROUND(total_cents / 100.0, 2) AS Total
FROM (
  SELECT
    sort_order,
    category,
    transaction_count,
    total_cents
  FROM grouped

  UNION ALL

  SELECT
    4 AS sort_order,
    'Total' AS category,
    COALESCE(SUM(transaction_count), 0) AS transaction_count,
    COALESCE(SUM(total_cents), 0) AS total_cents
  FROM grouped
)
ORDER BY sort_order
`;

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

    if (url.pathname === "/api/latest-event-date" && request.method === "GET") {
      try {
        const row = await env.DB.prepare(
          `SELECT MAX(event_date) AS max_event_date
           FROM transactions
           WHERE event_date IS NOT NULL
             AND TRIM(event_date) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'`
        ).first();
        const latestDate = normalizeEventDate(row?.max_event_date);
        return Response.json({ ok: true, event_date: latestDate });
      } catch (err) {
        return Response.json({ ok: false, error: "Failed to fetch latest event date" }, { status: 500 });
      }
    }

    if (url.pathname === "/api/event-dates" && request.method === "GET") {
      try {
        const result = await env.DB.prepare(
          `SELECT DISTINCT TRIM(event_date) AS event_date
           FROM transactions
           WHERE event_date IS NOT NULL
             AND TRIM(event_date) GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
           ORDER BY event_date DESC`
        ).all();

        const eventDates = (result?.results ?? [])
          .map((r) => normalizeEventDate(r?.event_date))
          .filter(Boolean);

        return Response.json({ ok: true, event_dates: eventDates });
      } catch (err) {
        return Response.json({ ok: false, error: "Failed to load event dates" }, { status: 500 });
      }
    }

    if (url.pathname === "/api/reports" && request.method === "GET") {
      try {
        const reportType = url.searchParams.get("type") === "totals" ? "totals" : "items";
        const eventDateFilter = normalizeEventDate(url.searchParams.get("event_date"));
        const sql = reportType === "totals" ? TOTALS_REPORT_SQL : ITEMS_REPORT_SQL;
        const result = await env.DB.prepare(sql)
          .bind(eventDateFilter, eventDateFilter)
          .all();
        return Response.json({
          ok: true,
          type: reportType,
          event_date: eventDateFilter,
          rows: result?.results ?? [],
        });
      } catch (err) {
        return Response.json({ ok: false, error: "Failed to load report" }, { status: 500 });
      }
    }

    if (url.pathname === "/api/transactions" && request.method === "GET") {
      try {
        const eventDateFilter = normalizeEventDate(url.searchParams.get("event_date"));
        const rawLimit = Number.parseInt(url.searchParams.get("limit") || "100", 10);
        const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 200) : 100;

        const sql = eventDateFilter
          ? `SELECT id, payment_method, status, total_cents, tendered_cents, change_cents, currency_code, square_transaction_id, error_code, items_json, event_date
             FROM transactions
             WHERE TRIM(event_date) = ?
             ORDER BY id DESC
             LIMIT ?`
          : `SELECT id, payment_method, status, total_cents, tendered_cents, change_cents, currency_code, square_transaction_id, error_code, items_json, event_date
             FROM transactions
             ORDER BY id DESC
             LIMIT ?`;

        const stmt = eventDateFilter
          ? env.DB.prepare(sql).bind(eventDateFilter, limit)
          : env.DB.prepare(sql).bind(limit);

        const result = await stmt.all();
        return Response.json({
          ok: true,
          transactions: result?.results ?? [],
        });
      } catch (err) {
        return Response.json({ ok: false, error: "Failed to load transactions" }, { status: 500 });
      }
    }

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