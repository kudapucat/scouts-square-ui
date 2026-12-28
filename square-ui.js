import { handleSquareCallback, handleTapCardClick } from "./square-tx.js";
import { getFallbackLocalDateYMD, initExpenses, isValidYMD } from "./square-expenses.js";
import { initReports } from "./square-reports.js";

const FOOD_ITEMS = [
  { id: "sausage", name: "Sausage", priceCents: 350 },
  { id: "sausage-and-onion", name: "Sausage and Onion", priceCents: 350 },
  { id: "onion-in-bread", name: "Onion in Bread", priceCents: 200 },
  { id: "donation", name: "Donation", priceCents: null }
];

const DRINK_ITEMS = [
  { id: "solo", name: "Solo", priceCents: 200 },
  { id: "pepsi-max", name: "Pepsi Max", priceCents: 200 },
  { id: "lemonade", name: "Lemonade", priceCents: 200 },
  { id: "water", name: "Water", priceCents: 200 }
];

const MAX_DONATION_CENTS = 999999;

const cart = new Map();
const selectedCoins = new Set();
let selectedRoundUpId = null;
let donationCentsBuffer = 0;
let pendingCashTx = null;

let historyOrders = [];
let historyIndex = -1;
let isOldOrderMode = false;

let foodGrid, drinksGrid, orderList, orderTotal, clearBtn, tapCardBtn, currentOrderEl;
let prevOrderBtn, nextOrderBtn, exitHistoryBtn;
let cashGrid, tenderedSummary, tenderCashBtn, statusMsg;
let donationModal, keypadDisplay, keypadGrid, donationError, cancelDonationBtn, addDonationBtn;
let changeModal, changeAmount, modalBreakdown, keepChangeBtn, completeCashBtn;
let expensesApi = null;
let reportsApi = null;

function formatMoney(cents) {
  const sign = cents < 0 ? "-" : "";
  return `${sign}$${(Math.abs(cents) / 100).toFixed(2)}`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function setStatus(message) {
  if (statusMsg) {
    statusMsg.textContent = message;
  }
}

function parseTransactionItems(tx) {
  if (!tx?.items_json) return [];
  try {
    const parsed = typeof tx.items_json === "string" ? JSON.parse(tx.items_json) : tx.items_json;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function syncOrderActionButtons() {
  if (clearBtn) clearBtn.disabled = isOldOrderMode;
  if (tapCardBtn) tapCardBtn.disabled = isOldOrderMode;

  if (prevOrderBtn) {
    const atOldest = isOldOrderMode && historyIndex >= historyOrders.length - 1;
    prevOrderBtn.disabled = atOldest;
  }
  if (nextOrderBtn) {
    nextOrderBtn.disabled = !isOldOrderMode;
  }
  if (exitHistoryBtn) {
    exitHistoryBtn.disabled = !isOldOrderMode;
  }
}

function exitOldOrderMode({ clearCart = true } = {}) {
  if (!isOldOrderMode) {
    syncOrderActionButtons();
    return;
  }
  isOldOrderMode = false;
  historyIndex = -1;
  if (clearCart) {
    cart.clear();
    selectedCoins.clear();
    selectedRoundUpId = null;
    expensesApi?.setExpenseCentsBuffer?.(0);
    expensesApi?.renderExpenseItems?.();
    expensesApi?.renderExpenseKeypadDisplay?.();
  }
  renderOrder();
  setStatus("Returned to new order.");
}

async function showHistoryOrderAt(targetIndex) {
  if (historyOrders.length === 0) {
    historyOrders = (await window.SquareDB?.getTransactions?.({ limit: 100 })) || [];
  }

  if (historyOrders.length === 0) {
    setStatus("No past orders found.");
    syncOrderActionButtons();
    return;
  }

  if (targetIndex < 0) {
    exitOldOrderMode({ clearCart: true });
    return;
  }

  if (targetIndex >= historyOrders.length) {
    targetIndex = historyOrders.length - 1;
  }

  historyIndex = targetIndex;
  isOldOrderMode = true;
  renderOrder();

  const tx = historyOrders[historyIndex];
  const metaParts = [
    `#${tx.id}`,
    tx.event_date || "",
    tx.payment_method || "",
    tx.status || ""
  ].filter(Boolean);
  setStatus(`Viewing past order (${historyIndex + 1} of ${historyOrders.length}): ${metaParts.join(" • ")}`);
}

function hasExpenseCartItems() {
  for (const entry of cart.values()) {
    if (entry.isExpense) return true;
  }
  return false;
}

function getExpenseCents() {
  return expensesApi?.getExpenseCentsBuffer?.() ?? 0;
}

function getTotalCents() {
  if (hasExpenseCartItems()) {
    return -Math.abs(getExpenseCents());
  }
  let totalCents = 0;
  for (const entry of cart.values()) {
    totalCents += entry.priceCents * entry.qty;
  }
  return totalCents;
}

function getOrderItemsSnapshot() {
  const isExpense = hasExpenseCartItems();
  const negativeTotalCents = -Math.abs(getExpenseCents());
  const items = [];
  let firstExpenseAssigned = false;

  for (const entry of cart.values()) {
    let unitCents = entry.priceCents;
    let lineCents = entry.priceCents * entry.qty;

    if (isExpense) {
      if (!firstExpenseAssigned) {
        lineCents = negativeTotalCents;
        unitCents = Math.round(negativeTotalCents / Math.max(1, entry.qty));
        firstExpenseAssigned = true;
      } else {
        unitCents = 0;
        lineCents = 0;
      }
    }

    items.push({
      id: entry.id,
      name: entry.name,
      price_cents: unitCents,
      qty: entry.qty,
      line_total_cents: lineCents
    });
  }
  return items;
}

function roundUpToStep(cents, stepCents) {
  if (cents <= 0) return 0;
  return Math.ceil(cents / stepCents) * stepCents;
}

function getCashOptions(totalCents) {
  const fixedCoins = [
    { id: "coin-050", label: "Coin", cents: 50, requiresOrder: false, isRoundUp: false },
    { id: "coin-1", label: "Coin", cents: 100, requiresOrder: false, isRoundUp: false },
    { id: "coin-2", label: "Coin", cents: 200, requiresOrder: false, isRoundUp: false }
  ];

  if (totalCents <= 0) {
    return fixedCoins;
  }

  const rawRoundUps = [
    { id: "exact", label: "Exact", cents: totalCents, requiresOrder: true, isRoundUp: true },
    { id: "next-5", label: "Next $5", cents: roundUpToStep(totalCents, 500), requiresOrder: true, isRoundUp: true },
    { id: "next-10", label: "Next $10", cents: roundUpToStep(totalCents, 1000), requiresOrder: true, isRoundUp: true },
    { id: "next-20", label: "Next $20", cents: roundUpToStep(totalCents, 2000), requiresOrder: true, isRoundUp: true },
    { id: "next-50", label: "Next $50", cents: roundUpToStep(totalCents, 5000), requiresOrder: true, isRoundUp: true }
  ];

  const seenAmounts = new Set();
  const uniqueRoundUps = [];
  for (const opt of rawRoundUps) {
    if (!seenAmounts.has(opt.cents)) {
      seenAmounts.add(opt.cents);
      uniqueRoundUps.push(opt);
    }
  }

  return [...fixedCoins, ...uniqueRoundUps];
}

function isOptionSelected(opt) {
  return opt.isRoundUp ? selectedRoundUpId === opt.id : selectedCoins.has(opt.id);
}

function getTenderedCents(options) {
  let sum = 0;
  for (const opt of options) {
    if (isOptionSelected(opt)) {
      sum += opt.cents;
    }
  }
  return sum;
}

function updateTenderedDisplay(totalCents, options) {
  if (isOldOrderMode) {
    tenderedSummary.textContent = "Tendered: $0.00";
    tenderCashBtn.disabled = true;
    tenderCashBtn.textContent = "Tender cash";
    return;
  }

  const tenderedCents = getTenderedCents(options);
  tenderedSummary.textContent = `Tendered: ${formatMoney(tenderedCents)}`;
  tenderCashBtn.disabled = totalCents <= 0 || tenderedCents < totalCents;
  if (totalCents <= 0) {
    tenderCashBtn.textContent = "Tender cash";
  } else if (tenderedCents < totalCents) {
    const shortCents = totalCents - tenderedCents;
    tenderCashBtn.textContent = `Tender cash (need ${formatMoney(shortCents)} more)`;
  } else {
    tenderCashBtn.textContent = `Tender cash (${formatMoney(tenderedCents)})`;
  }
}

function renderCashButtons(totalCents) {
  cashGrid.innerHTML = "";
  const options = getCashOptions(totalCents);
  const validRoundUpIds = new Set(options.filter((o) => o.isRoundUp).map((o) => o.id));

  if (totalCents <= 0 || !validRoundUpIds.has(selectedRoundUpId)) {
    selectedRoundUpId = null;
  }

  for (const opt of options) {
    const isDisabled = isOldOrderMode || (opt.requiresOrder && totalCents <= 0);
    const isSelected = !isDisabled && isOptionSelected(opt);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `cash-btn${isSelected ? " selected" : ""}`;
    btn.setAttribute("role", opt.isRoundUp ? "radio" : "switch");
    btn.setAttribute("aria-checked", String(isSelected));
    btn.disabled = isDisabled;
    btn.innerHTML = `
      <span class="cash-sub">${opt.label}</span>
      <span>${formatMoney(opt.cents)}</span>
    `;
    btn.addEventListener("click", () => {
      if (isOldOrderMode) return;
      if (opt.isRoundUp) {
        selectedRoundUpId = selectedRoundUpId === opt.id ? null : opt.id;
      } else if (selectedCoins.has(opt.id)) {
        selectedCoins.delete(opt.id);
      } else {
        selectedCoins.add(opt.id);
      }
      setStatus("");
      renderCashButtons(getTotalCents());
    });
    cashGrid.appendChild(btn);
  }

  updateTenderedDisplay(totalCents, options);
}

function renderKeypadDisplay() {
  keypadDisplay.textContent = formatMoney(donationCentsBuffer);
}

function clearSaleItemsFromCart() {
  for (const [key, entry] of cart.entries()) {
    if (!entry.isExpense) {
      cart.delete(key);
    }
  }
}

function clearExpenseItemsFromCart() {
  for (const [key, entry] of cart.entries()) {
    if (entry.isExpense) {
      cart.delete(key);
    }
  }
}

function openDonationModal() {
  donationCentsBuffer = 0;
  donationError.textContent = "";
  renderKeypadDisplay();
  donationModal.classList.add("open");
}

function closeDonationModal() {
  donationModal.classList.remove("open");
}

function addCustomDonation(cents) {
  clearExpenseItemsFromCart();
  const entryKey = `donation-${cents}`;
  const existing = cart.get(entryKey);
  cart.set(entryKey, {
    id: entryKey,
    name: "Donation",
    priceCents: cents,
    qty: existing ? existing.qty + 1 : 1,
    isExpense: false
  });
  setStatus("");
  renderOrder();
}

function openChangeModal(totalCents, tenderedCents) {
  const changeCents = Math.max(0, tenderedCents - totalCents);
  pendingCashTx = {
    totalCents,
    tenderedCents,
    changeCents,
    items: getOrderItemsSnapshot()
  };
  changeAmount.textContent = formatMoney(changeCents);
  modalBreakdown.textContent =
    `Total: ${formatMoney(totalCents)} • Tendered: ${formatMoney(tenderedCents)}`;
  changeModal.classList.add("open");
}

function closeChangeModal() {
  changeModal.classList.remove("open");
}

function resetOrderState() {
  cart.clear();
  selectedCoins.clear();
  selectedRoundUpId = null;
  pendingCashTx = null;
  isOldOrderMode = false;
  historyIndex = -1;
  historyOrders = [];
  closeChangeModal();
  expensesApi?.setExpenseCentsBuffer?.(0);
  expensesApi?.renderExpenseItems?.();
  expensesApi?.renderExpenseKeypadDisplay?.();
  renderOrder();
}

async function finalizeCashSale({ keptChange }) {
  const snapshot = pendingCashTx;
  const changeLabel = changeAmount.textContent;
  resetOrderState();
  setStatus(
    keptChange
      ? `Cash tendered (Kept the change: ${changeLabel} logged as donation).`
      : `Cash tendered (Change given: ${changeLabel}).`
  );

  if (snapshot && window.SquareDB?.logCashSale) {
    const loggedChangeCents = snapshot.changeCents;

    await window.SquareDB.logCashSale({
      totalCents: snapshot.totalCents,
      tenderedCents: snapshot.tenderedCents,
      changeCents: loggedChangeCents,
      currencyCode: "AUD",
      items: snapshot.items,
      status: "COMPLETED"
    });

    if (keptChange && loggedChangeCents > 0) {
      await window.SquareDB.logCashSale({
        totalCents: loggedChangeCents,
        tenderedCents: loggedChangeCents,
        changeCents: 0,
        currencyCode: "AUD",
        items: [
          {
            id: "donation",
            name: "Donation",
            price_cents: loggedChangeCents,
            qty: 1,
            line_total_cents: loggedChangeCents
          }
        ],
        status: "COMPLETED"
      });
    }
  }
}

function renderItemGrid(container, items) {
  container.innerHTML = "";
  for (const item of items) {
    const isOpenPrice = item.priceCents === null;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `item-btn${isOpenPrice ? " donation-btn" : ""}`;
    btn.innerHTML = isOpenPrice
      ? `<span>${item.name}</span><span class="donation-tag">Custom keypad</span>`
      : `<span>${item.name}</span><span class="price">${formatMoney(item.priceCents)}</span>`;
    btn.addEventListener("click", () => {
      if (isOldOrderMode) {
        exitOldOrderMode({ clearCart: true });
      }
      if (isOpenPrice) {
        openDonationModal();
        return;
      }
      clearExpenseItemsFromCart();
      expensesApi?.renderExpenseItems?.();
      const existing = cart.get(item.id);
      cart.set(item.id, { ...item, qty: existing ? existing.qty + 1 : 1, isExpense: false });
      setStatus("");
      renderOrder();
    });
    container.appendChild(btn);
  }
}

function renderItems() {
  renderItemGrid(foodGrid, FOOD_ITEMS);
  renderItemGrid(drinksGrid, DRINK_ITEMS);
}

function renderOldOrderView() {
  orderList.innerHTML = "";
  const tx = historyOrders[historyIndex];
  if (!tx) {
    orderList.innerHTML = `<li class="status">Past order unavailable.</li>`;
    orderTotal.textContent = formatMoney(0);
    renderCashButtons(0);
    syncOrderActionButtons();
    return;
  }

  const items = parseTransactionItems(tx);
  const txTotalCents = Number(tx.total_cents) || 0;

  if (items.length === 0) {
    orderList.innerHTML = `
      <li class="order-row">
        <div>
          <strong>${escapeHtml(tx.payment_method || "Transaction")}</strong>
          <div class="price">${escapeHtml(tx.status || "")}</div>
        </div>
        <div><strong>${formatMoney(txTotalCents)}</strong></div>
      </li>
    `;
  } else {
    for (const item of items) {
      const qty = Math.max(1, Number(item.qty) || 1);
      const lineCents =
        typeof item.line_total_cents === "number"
          ? item.line_total_cents
          : (Number(item.price_cents) || 0) * qty;

      const li = document.createElement("li");
      li.className = "order-row";
      li.innerHTML = `
        <div>
          <strong>${escapeHtml(item.name || "Item")}</strong>
          <div class="price">${formatMoney(lineCents)}</div>
        </div>
        <div class="qty-controls">
          <span>x${qty}</span>
        </div>
      `;
      orderList.appendChild(li);
    }
  }

  orderTotal.textContent = formatMoney(txTotalCents);
  renderCashButtons(0);
  syncOrderActionButtons();
}

function renderOrder() {
  if (isOldOrderMode) {
    renderOldOrderView();
    return;
  }

  orderList.innerHTML = "";
  const totalCents = getTotalCents();

  if (cart.size === 0) {
    selectedCoins.clear();
    selectedRoundUpId = null;
    orderList.innerHTML = `<li class="status">No items selected yet.</li>`;
    orderTotal.textContent = formatMoney(0);
    renderCashButtons(0);
    syncOrderActionButtons();
    return;
  }

  const isExpense = hasExpenseCartItems();
  const negativeTotalCents = -Math.abs(getExpenseCents());
  let firstExpenseAssigned = false;

  for (const entry of cart.values()) {
    let lineCents = entry.priceCents * entry.qty;
    if (isExpense) {
      if (!firstExpenseAssigned) {
        lineCents = negativeTotalCents;
        firstExpenseAssigned = true;
      } else {
        lineCents = 0;
      }
    }

    const li = document.createElement("li");
    li.className = "order-row";
    li.innerHTML = `
      <div>
        <strong>${entry.name}</strong>
        <div class="price">${formatMoney(lineCents)}</div>
      </div>
      <div class="qty-controls">
        <button type="button" class="qty-btn" data-action="dec" data-id="${entry.id}">-</button>
        <span>${entry.qty}</span>
        <button type="button" class="qty-btn" data-action="inc" data-id="${entry.id}">+</button>
      </div>
    `;
    orderList.appendChild(li);
  }

  orderTotal.textContent = formatMoney(totalCents);
  renderCashButtons(totalCents);
  syncOrderActionButtons();
}

function resolveCallbackTotalCents(pending, callbackData) {
  if (Number.isInteger(pending?.totalCents)) {
    return pending.totalCents;
  }
  if (Number.isInteger(callbackData?.amount_money?.amount)) {
    return callbackData.amount_money.amount;
  }
  if (Number.isInteger(callbackData?.totalCents)) {
    return callbackData.totalCents;
  }
  return getTotalCents();
}

function initTabs() {
  const tabs = Array.from(document.querySelectorAll('[role="tab"]'));
  const panels = Array.from(document.querySelectorAll('[role="tabpanel"]'));

  function activateTab(selectedTab) {
    const targetId = selectedTab.dataset.tabTarget;
    for (const tab of tabs) {
      const isSelected = tab === selectedTab;
      tab.setAttribute("aria-selected", String(isSelected));
      tab.tabIndex = isSelected ? 0 : -1;
    }
    for (const panel of panels) {
      panel.hidden = panel.id !== targetId;
    }
    reportsApi?.onTabActivated?.(targetId);
	
	currentOrderEl = document.getElementById("currentOrderEl");
	switch (targetId) 
	{
		case "panelSales":
			currentOrderEl.hidden = false;
			if (hasExpenseCartItems())
			{
				expensesApi?.resetExpenseState?.();
				renderOrder();
			}
			break;
		case "panelExpenses":
			expensesApi?.syncExpenseDateFromDatabase?.(true);
			currentOrderEl.hidden = true;
			break;
		case "panelReports":
			if (currentOrderEl) currentOrderEl.hidden = true;
			break;
    }
  }

  for (const tab of tabs) {
    tab.tabIndex = tab.getAttribute("aria-selected") === "true" ? 0 : -1;
    tab.addEventListener("click", () => {
      if (reportsApi?.handleTabSelectionAttempt?.(tab) === false) {
        return;
      }
      activateTab(tab);
    });
  }

  return activateTab;
}

document.addEventListener("DOMContentLoaded", () => {
  foodGrid              = document.getElementById("foodGrid");
  drinksGrid            = document.getElementById("drinksGrid");
  orderList             = document.getElementById("orderList");
  orderTotal            = document.getElementById("orderTotal");
  clearBtn              = document.getElementById("clearBtn");
  tapCardBtn            = document.getElementById("tapCardBtn");
  currentOrderEl        = document.querySelector(".order-panel");
  prevOrderBtn          = document.getElementById("prevOrderBtn");
  nextOrderBtn          = document.getElementById("nextOrderBtn");
  exitHistoryBtn        = document.getElementById("exitHistoryBtn");
  cashGrid              = document.getElementById("cashGrid");
  tenderedSummary       = document.getElementById("tenderedSummary");
  tenderCashBtn         = document.getElementById("tenderCashBtn");
  statusMsg             = document.getElementById("statusMsg");
  donationModal         = document.getElementById("donationModal");
  keypadDisplay         = document.getElementById("keypadDisplay");
  keypadGrid            = document.getElementById("keypadGrid");
  donationError         = document.getElementById("donationError");
  cancelDonationBtn     = document.getElementById("cancelDonationBtn");
  addDonationBtn        = document.getElementById("addDonationBtn");
  changeModal           = document.getElementById("changeModal");
  changeAmount          = document.getElementById("changeAmount");
  modalBreakdown        = document.getElementById("modalBreakdown");
  keepChangeBtn         = document.getElementById("keepChangeBtn");
  completeCashBtn       = document.getElementById("completeCashBtn");

  const activateTab = initTabs();

  reportsApi = initReports({
    els: {
      reportEventDate: document.getElementById("reportEventDate"),
      reportRadioInputs: document.querySelectorAll('input[name="reportType"]'),
      reportStatus: document.getElementById("reportStatus"),
      reportTableWrap: document.getElementById("reportTableWrap"),
      expensePinModal: document.getElementById("expensePinModal"),
      expensePinDisplay: document.getElementById("expensePinDisplay"),
      expensePinKeypadGrid: document.getElementById("expensePinKeypadGrid"),
      expensePinError: document.getElementById("expensePinError"),
      cancelExpensePinBtn: document.getElementById("cancelExpensePinBtn"),
      unlockExpensePinBtn: document.getElementById("unlockExpensePinBtn"),
    },
    isValidYMD,
    escapeHtml,
    onPanelActivated: activateTab,
  });

  expensesApi = initExpenses({
    els: {
      expenseItemsGrid: document.getElementById("expenseItemsGrid"),
      expenseEventDate: document.getElementById("expenseEventDate"),
      expenseKeypadDisplay: document.getElementById("expenseKeypadDisplay"),
      expenseKeypadGrid: document.getElementById("expenseKeypadGrid"),
      expenseError: document.getElementById("expenseError"),
      clearExpenseBtn: document.getElementById("clearExpenseBtn"),
      recordExpenseBtn: document.getElementById("recordExpenseBtn"),
    },
    cart,
    formatMoney,
    clearSaleItemsFromCart,
    clearExpenseItemsFromCart,
    hasExpenseCartItems,
    getOrderItemsSnapshot,
    renderOrder,
    resetOrderState,
    setStatus,
  });

  prevOrderBtn.addEventListener("click", () => {
    const nextIdx = isOldOrderMode ? historyIndex + 1 : 0;
    showHistoryOrderAt(nextIdx);
  });

  nextOrderBtn.addEventListener("click", () => {
    if (!isOldOrderMode) return;
    showHistoryOrderAt(historyIndex - 1);
  });

  exitHistoryBtn.addEventListener("click", () => {
    exitOldOrderMode({ clearCart: true });
  });

  orderList.addEventListener("click", (e) => {
    if (isOldOrderMode) return;
    const btn = e.target.closest(".qty-btn");
    if (!btn) return;
    const item = cart.get(btn.dataset.id);
    if (!item) return;

    if (btn.dataset.action === "inc") {
      item.qty += 1;
    } else if (btn.dataset.action === "dec") {
      item.qty -= 1;
      if (item.qty <= 0) cart.delete(item.id);
    }
    if (item.isExpense) {
      expensesApi?.renderExpenseItems?.();
    }
    renderOrder();
  });

  keypadGrid.addEventListener("click", (e) => {
    const btn = e.target.closest(".key-btn");
    if (!btn) return;
    donationError.textContent = "";

    if (btn.dataset.digit !== undefined) {
      const digit = Number(btn.dataset.digit);
      const nextCents = donationCentsBuffer * 10 + digit;
      if (nextCents > MAX_DONATION_CENTS) {
        donationError.textContent = `Maximum amount is ${formatMoney(MAX_DONATION_CENTS)}.`;
        return;
      }
      donationCentsBuffer = nextCents;
      renderKeypadDisplay();
    } else if (btn.dataset.action === "backspace") {
      donationCentsBuffer = Math.floor(donationCentsBuffer / 10);
      renderKeypadDisplay();
    } else if (btn.dataset.action === "clear") {
      donationCentsBuffer = 0;
      renderKeypadDisplay();
    }
  });

  cancelDonationBtn.addEventListener("click", closeDonationModal);

  addDonationBtn.addEventListener("click", () => {
    if (donationCentsBuffer <= 0) {
      donationError.textContent = "Enter an amount above $0.00.";
      return;
    }
    const amountToAdd = donationCentsBuffer;
    closeDonationModal();
    addCustomDonation(amountToAdd);
  });

  donationModal.addEventListener("click", (e) => {
    if (e.target === donationModal) {
      closeDonationModal();
    }
  });

  clearBtn.addEventListener("click", () => {
    if (isOldOrderMode) return;
    resetOrderState();
    setStatus("Order cleared.");
  });

  tapCardBtn.addEventListener("click", () => {
    if (isOldOrderMode) return;
    const totalCents = getTotalCents();
    const items = getOrderItemsSnapshot();
    const isDebug = new URLSearchParams(window.location.search).has("debug");

    const result = handleTapCardClick({
      getTotalCents,
      onStatus: () => {}
    });

    if (result?.ok === true) {
      window.SquareDB?.savePendingCardTransaction({
        totalCents,
        currencyCode: "AUD",
        items
      });
      if (!isDebug) {
        window.setTimeout(() => {
          window.close();
        }, 1500);
      }
    }
  });

  tenderCashBtn.addEventListener("click", () => {
    if (isOldOrderMode) return;
    const totalCents = getTotalCents();
    const options = getCashOptions(totalCents);
    const tenderedCents = getTenderedCents(options);
    if (totalCents <= 0 || tenderedCents < totalCents) return;
    openChangeModal(totalCents, tenderedCents);
  });

  keepChangeBtn.addEventListener("click", () => {
    finalizeCashSale({ keptChange: true });
  });

  completeCashBtn.addEventListener("click", () => {
    finalizeCashSale({ keptChange: false });
  });

  changeModal.addEventListener("click", (e) => {
    if (e.target === changeModal) {
      closeChangeModal();
    }
  });

  if (!document.getElementById("expenseEventDate")?.value && document.getElementById("expenseEventDate")) {
    document.getElementById("expenseEventDate").value = getFallbackLocalDateYMD();
  }

  renderItems();
  expensesApi.renderExpenseItems();
  expensesApi.renderExpenseKeypadDisplay();
  expensesApi.syncExpenseDateFromDatabase(true);
  renderOrder();

  const requestedView = new URLSearchParams(window.location.search).get("view");
  if (requestedView === "reports") {
    const reportsTab = document.querySelector('[role="tab"][data-tab-target="panelReports"]');
    if (reportsTab) {
      reportsApi?.unlockPanel?.("panelReports");
      activateTab(reportsTab);
    }
  }

  handleSquareCallback({
    onApproved: (callbackData) => {
      const pending = window.SquareDB?.getPendingCardTransaction?.();
      const totalCents = resolveCallbackTotalCents(pending, callbackData);
      const squareTransactionId =
        callbackData?.transactionId ||
        callbackData?.square_transaction_id ||
        callbackData?.clientTransactionId ||
        null;

      if (window.SquareDB?.logCardSale) {
        window.SquareDB.logCardSale({
          totalCents,
          currencyCode: pending?.currencyCode || callbackData?.amount_money?.currency_code || "AUD",
          squareTransactionId,
          errorCode: null,
          items: pending?.items || getOrderItemsSnapshot(),
          status: "APPROVED"
        });
      }

      window.SquareDB?.clearPendingCardTransaction?.();
      resetOrderState();
    },
    onNonApproved: (callbackData) => {
      const pending = window.SquareDB?.getPendingCardTransaction?.();
      const totalCents = resolveCallbackTotalCents(pending, callbackData);
      const rawErrorCode = callbackData?.error_code || callbackData?.errorCode || null;
      const normalizedError = String(rawErrorCode || "").toLowerCase();
      const isCancel =
        !rawErrorCode ||
        normalizedError.includes("cancel") ||
        String(callbackData?.status || "").toLowerCase().includes("cancel");

      if (window.SquareDB?.logCardSale) {
        window.SquareDB.logCardSale({
          totalCents,
          currencyCode: pending?.currencyCode || callbackData?.amount_money?.currency_code || "AUD",
          squareTransactionId: null,
          errorCode: rawErrorCode,
          items: pending?.items || getOrderItemsSnapshot(),
          status: isCancel ? "CANCELLED" : "FAILED"
        });
      }

      window.SquareDB?.clearPendingCardTransaction?.();
      resetOrderState();
    },
    onStatus: (msg) => {
      setStatus(msg);
    }
  });
});