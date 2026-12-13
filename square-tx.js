// Square Point of Sale API configuration
export const SQUARE_CLIENT_ID = "sq0idp-b_fdYViQoAU3PcLvoBxcqA";
export const SQUARE_CALLBACK_URL = "https://ipad-square-ui.hamish-6a3.workers.dev/";
export const CURRENCY_CODE = "AUD";

export function buildSquarePaymentUrl(totalCents) {
  const payload = {
    client_id: SQUARE_CLIENT_ID,
    version: "1.3",
    amount_money: {
      amount: totalCents,
      currency_code: CURRENCY_CODE
    },
    callback_url: SQUARE_CALLBACK_URL,
    options: {
      supported_tender_types: ["CREDIT_CARD"]
    }
  };

  return `square-commerce-v1://payment/create?data=${encodeURIComponent(JSON.stringify(payload))}`;
}

export function startSquareCardPayment(totalCents) {
  if (!totalCents || totalCents <= 0) {
    return { ok: false, message: "Add at least one item before tapping card." };
  }

  if (!SQUARE_CLIENT_ID || SQUARE_CLIENT_ID === "YOUR_SQUARE_APPLICATION_ID") {
    return { ok: false, message: "Set your Square Application ID first to launch Square POS." };
  }

  const squareUrl = buildSquarePaymentUrl(totalCents);
  const rawData = new URL(squareUrl).searchParams.get("data");
  const parsed = rawData ? JSON.parse(rawData) : {};

  console.log("Square POS URL:", squareUrl);
  console.log("Square POS payload:", parsed);

  window.location.href = squareUrl;

  return {
    ok: true,
    url: squareUrl,
    payload: parsed,
    message: rawData || ""
  };
}

export function handleTapCardClick({ getTotalCents, onStatus }) {
  const totalCents = typeof getTotalCents === "function" ? getTotalCents() : 0;
  const result = startSquareCardPayment(totalCents);
  if (typeof onStatus === "function") {
    onStatus(result.message);
  }
  return result;
}

export function handleSquareCallback({ onApproved, onNonApproved, onStatus } = {}) {
  const params = new URLSearchParams(window.location.search);
  const rawData = params.get("data");
  if (!rawData) return;

  try {
    const result = JSON.parse(rawData);
    if (result.status === "ok") {
      if (typeof onApproved === "function") {
        onApproved(result);
      }
      if (typeof onStatus === "function") {
        onStatus(`Card payment approved (${result.transaction_id || "completed"}).`);
      }
    } else {
      if (typeof onNonApproved === "function") {
        onNonApproved(result);
      }
      if (typeof onStatus === "function") {
        onStatus(`Card payment not completed (${result.error_code || result.status || "cancelled"}).`);
      }
    }
  } catch {
    if (typeof onStatus === "function") {
      onStatus("Received response from Square.");
    }
  } finally {
    window.history.replaceState({}, document.title, SQUARE_CALLBACK_URL);
  }
}
