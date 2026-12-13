
(() => {
  const PENDING_CARD_KEY = "square_pending_card_tx_v1";

  function toCents(amount) {
    const num = Number(amount);
    if (!Number.isFinite(num)) return null;
    return Math.round(num * 100);
  }

  function savePendingCardTransaction(payload) {
    try {
      sessionStorage.setItem(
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
      const raw = sessionStorage.getItem(PENDING_CARD_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  function clearPendingCardTransaction() {
    try {
      sessionStorage.removeItem(PENDING_CARD_KEY);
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

  window.SquareDB = {
    toCents,
    savePendingCardTransaction,
    getPendingCardTransaction,
    clearPendingCardTransaction,
    logTransaction,
    logCashSale,
    logCardSale,
  };
})();