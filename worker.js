export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/transactions" && request.method === "POST") {
      try {
        const body = await request.json();

        const paymentMethod = body.payment_method === "CASH" ? "CASH" : "CARD";
        const status = String(body.status || "UNKNOWN");
        const totalCents = Number.isInteger(body.total_cents) ? body.total_cents : 0;
        const tenderedCents = Number.isInteger(body.tendered_cents) ? body.tendered_cents : null;
        const changeCents = Number.isInteger(body.change_cents) ? body.change_cents : null;
        const currencyCode = String(body.currency_code || "AUD");
        const squareTxId = body.square_transaction_id ? String(body.square_transaction_id) : null;
        const itemsJson = body.items ? JSON.stringify(body.items) : null;

        await env.DB.prepare(
          `INSERT INTO transactions (
            payment_method,
            status,
            total_cents,
            tendered_cents,
            change_cents,
            currency_code,
            square_transaction_id,
            items_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
          .bind(
            paymentMethod,
            status,
            totalCents,
            tenderedCents,
            changeCents,
            currencyCode,
            squareTxId,
            itemsJson
          )
          .run();

        return Response.json({ ok: true }, { status: 201 });
      } catch (err) {
        return Response.json({ ok: false, error: "Failed to log transaction" }, { status: 500 });
      }
    }

    return env.ASSETS.fetch(request);
  }
};