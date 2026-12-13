(() => {
  const PENDING_CARD_KEY = "square_pending_card_tx_v1";
  const PENDING_CARD_TTL_MS = 10 * 60 * 1000;

  function toCents(amount) {
    const num = Number(amount);
    if (!Number.isFinite(num)) return null;
    return Math.round(num * 100);
  }

  function savePendingCardTransaction(payload) {
    try {
      localStorage.setItem(
        PENDING_CARD_KEY,
        JSON.stringify({
          saved_at: Date.now(),
          ...payload,
        })
      );
    } catch {
      // Ignore storage errors (e.g., private browsing quota)
    }
  }

  function getPendingCardTransaction() {
    try {
      const raw = localStorage.getItem(PENDING_CARD_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (
        typeof parsed?.saved_at === "number" &&
        Date.now() - parsed.saved_at > PENDING_CARD_TTL_MS
      ) {
        localStorage.removeItem(PENDING_CARD_KEY);
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  function clearPendingCardTransaction() {
    try {
      localStorage.removeItem(PENDING_CARD_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  async function logTransaction(record) {
    try {
      const response = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(record),
      });

      if (!response.ok) {
        const text = await response.text().catch(() => "");
        console.warn("Failed to log transaction:", response.status, text);
        return { ok: false, status: response.status };
      }

      return await response.json().catch(() => ({ ok: true }));
    } catch (err) {
      console.warn("Network error logging transaction:", err);
      return { ok: false, error: err?.message || "Network error" };
    }
  }

  async function getTransactions({ limit = 100, eventDate = null } = {}) {
    try {
      const params = new URLSearchParams();
      if (limit) params.set("limit", String(limit));
      if (eventDate) params.set("event_date", eventDate);
      const query = params.toString();
      const response = await fetch(`/api/transactions${query ? `?${query}` : ""}`);
      if (!response.ok) return [];
      const data = await response.json().catch(() => null);
      return Array.isArray(data?.transactions) ? data.transactions : [];
    } catch {
      return [];
    }
  }

  async function logCashSale({
    totalCents,
    tenderedCents,
    changeCents,
    currencyCode = "AUD",
    items = null,
    status = "COMPLETED",
  }) {
    return logTransaction({
      payment_method: "CASH",
      status,
      total_cents: totalCents,
      tendered_cents: tenderedCents,
      change_cents: changeCents,
      currency_code: currencyCode,
      square_transaction_id: null,
      items,
    });
  }

  async function logCardSale({
    totalCents,
    currencyCode = "AUD",
    squareTransactionId = null,
    errorCode = null,
    items = null,
    status = "APPROVED",
  }) {
    return logTransaction({
      payment_method: "CARD",
      status,
      total_cents: totalCents,
      tendered_cents: null,
      change_cents: null,
      currency_code: currencyCode,
      square_transaction_id: squareTransactionId,
      error_code: errorCode,
      items,
    });
  }

  async function logExpense({
    totalCents,
    currencyCode = "AUD",
    items = null,
    status = "COMPLETED",
    eventDate = null,
  }) {
    const normalizedExpenseCents = -Math.abs(Number(totalCents) || 0);
    return logTransaction({
      payment_method: "EXPENSE",
      status,
      total_cents: normalizedExpenseCents,
      tendered_cents: null,
      change_cents: null,
      currency_code: currencyCode,
      square_transaction_id: null,
      error_code: null,
      items,
      event_date: eventDate,
    });
  }

  async function getLatestEventDate() {
    try {
      const response = await fetch("/api/latest-event-date");
      if (!response.ok) return null;
      const data = await response.json().catch(() => null);
      return typeof data?.event_date === "string" && data.event_date ? data.event_date : null;
    } catch {
      return null;
    }
  }

  async function getEventDates() {
    try {
      const response = await fetch("/api/event-dates");
      if (!response.ok) return [];
      const data = await response.json().catch(() => null);
      return Array.isArray(data?.event_dates) ? data.event_dates : [];
    } catch {
      return [];
    }
  }

  window.SquareDB = {
    toCents,
    savePendingCardTransaction,
    getPendingCardTransaction,
    clearPendingCardTransaction,
    logTransaction,
    getTransactions,
    logCashSale,
    logCardSale,
    logExpense,
    getLatestEventDate,
    getEventDates,
  };
})();