import { handleSquareCallback, handleTapCardClick } from "./square-tx.js";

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

const EXPENSE_ITEMS = [
  { id: "expense-sausages", name: "Sausages" },
  { id: "expense-drinks-30-pk", name: "Drinks 30 pk" },
  { id: "expense-drinks-24-pk", name: "Drinks 24 pk" },
  { id: "expense-serviettes", name: "Serviettes" },
  { id: "expense-foil-trays", name: "Foil trays" },
  { id: "expense-garbage-bags", name: "Garbage bags" }
];

const PROTECTED_PIN = "1234";
const PIN_LENGTH = 4;
const PROTECTED_PANELS = new Set(["panelExpenses", "panelReports"]);
const MAX_DONATION_CENTS = 999999;
const MAX_EXPENSE_CENTS = 999999;

const cart = new Map();
const selectedCoins = new Set();
const unlockedPanels = new Set();
let selectedRoundUpId = null;
let donationCentsBuffer = 0;
let expenseCentsBuffer = 0;
let latestDbEventDate = null;
let pendingCashTx = null;
let pinBuffer = "";
let pendingProtectedTab = null;

let foodGrid, drinksGrid, expenseItemsGrid, orderList, orderTotal, clearBtn, tapCardBtn;
let cashGrid, tenderedSummary, tenderCashBtn, statusMsg;
let reportEventDate, reportRadioInputs, reportStatus, reportTableWrap;
let expenseEventDate, expenseKeypadDisplay, expenseKeypadGrid, expenseError, clearExpenseBtn, recordExpenseBtn;
let expensePinModal, expensePinDisplay, expensePinKeypadGrid, expensePinError, cancelExpensePinBtn, unlockExpensePinBtn;
let donationModal, keypadDisplay, keypadGrid, donationError, cancelDonationBtn, addDonationBtn;
let changeModal, changeAmount, modalBreakdown, keepChangeBtn, completeCashBtn;

function getFallbackLocalDateYMD() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Australia/Melbourne",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const year = parts.find((p) => p.type === "year")?.value;
  const month = parts.find((p) => p.type === "month")?.value;
  const day = parts.find((p) => p.type === "day")?.value;
  return `${year}-${month}-${day}`;
}

function isValidYMD(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    return false;
  }
  const [year, month, day] = value.trim().split("-").map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

async function syncExpenseDateFromDatabase(forceRefresh = false) {
  if (!expenseEventDate) return;
  if (!latestDbEventDate || forceRefresh) {
    const dbDate = await window.SquareDB?.getLatestEventDate?.();
    if (isValidYMD(dbDate)) {
      latestDbEventDate = dbDate;
    }
  }
  expenseEventDate.value = latestDbEventDate || getFallbackLocalDateYMD();
}

async function populateReportEventDates() {
  if (!reportEventDate) return;
  const previousValue = reportEventDate.value;
  const dates = (await window.SquareDB?.getEventDates?.()) || [];
  const validDates = dates.filter(isValidYMD);

  reportEventDate.innerHTML = `<option value="">All dates</option>`;
  for (const dateStr of validDates) {
    const opt = document.createElement("option");
    opt.value = dateStr;
    opt.textContent = dateStr;
    reportEventDate.appendChild(opt);
  }

  if (previousValue && validDates.includes(previousValue)) {
    reportEventDate.value = previousValue;
  } else {
    reportEventDate.value = "";
  }
}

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

function getSelectedReportType() {
  const checked = Array.from(reportRadioInputs || []).find((r) => r.checked);
  return checked?.value === "totals" ? "totals" : "items";
}

function renderReportRows(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    reportTableWrap.innerHTML = `<p class="status">No matching rows found.</p>`;
    return;
  }

  const columns = Object.keys(rows[0]);
  const thead = `<thead><tr>${columns.map((col) => `<th>${escapeHtml(col)}</th>`).join("")}</tr></thead>`;
  const tbody = `<tbody>${rows
    .map(
      (row) =>
        `<tr>${columns.map((col) => `<td>${escapeHtml(row[col])}</td>`).join("")}</tr>`
    )
    .join("")}</tbody>`;

  reportTableWrap.innerHTML = `<table class="report-table">${thead}${tbody}</table>`;
}

async function loadSelectedReport() {
  const reportType = getSelectedReportType();
  const selectedDate = reportEventDate?.value?.trim() || "";
  const dateLabel = selectedDate ? ` for ${selectedDate}` : " (All dates)";

  reportStatus.textContent = `Loading ${reportType === "totals" ? "Totals" : "Items"} report${dateLabel}...`;
  reportTableWrap.innerHTML = "";

  try {
    const params = new URLSearchParams({ type: reportType });
    if (selectedDate) {
      params.set("event_date", selectedDate);
    }
    const response = await fetch(`/api/reports?${params.toString()}`);
    const data = await response.json();
    if (!response.ok || !data?.ok) {
      reportStatus.textContent = data?.error || "Failed to load report.";
      return;
    }

    reportStatus.textContent = `${reportType === "totals" ? "Totals" : "Items"} report${dateLabel} (${data.rows.length} row${data.rows.length === 1 ? "" : "s"})`;
    renderReportRows(data.rows);
  } catch {
    reportStatus.textContent = "Network error loading report.";
  }
}

function hasExpenseCartItems() {
  for (const entry of cart.values()) {
    if (entry.isExpense) return true;
  }
  return false;
}

function getTotalCents() {
  if (hasExpenseCartItems()) {
    return -Math.abs(expenseCentsBuffer);
  }
  let totalCents = 0;
  for (const entry of cart.values()) {
    totalCents += entry.priceCents * entry.qty;
  }
  return totalCents;
}

function getOrderItemsSnapshot() {
  const isExpense = hasExpenseCartItems();
  const negativeTotalCents = -Math.abs(expenseCentsBuffer);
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
    const isDisabled = opt.requiresOrder && totalCents <= 0;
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
      if (opt.isRoundUp) {
        selectedRoundUpId = selectedRoundUpId === opt.id ? null : opt.id;
      } else if (selectedCoins.has(opt.id)) {
        selectedCoins.delete(opt.id);
      } else {
        selectedCoins.add(opt.id);
      }
      statusMsg.textContent = "";
      renderCashButtons(getTotalCents());
    });
    cashGrid.appendChild(btn);
  }

  updateTenderedDisplay(totalCents, options);
}

function renderKeypadDisplay() {
  keypadDisplay.textContent = formatMoney(donationCentsBuffer);
}

function renderExpenseKeypadDisplay() {
  expenseKeypadDisplay.textContent = formatMoney(-expenseCentsBuffer);
}

function renderPinDisplay() {
  if (!pinBuffer) {
    expensePinDisplay.textContent = "••••";
    return;
  }
  const masked = "•".repeat(pinBuffer.length);
  const remaining = "·".repeat(Math.max(0, PIN_LENGTH - pinBuffer.length));
  expensePinDisplay.textContent = `${masked}${remaining}`;
}

function openPinModal(targetTab) {
  pendingProtectedTab = targetTab;
  pinBuffer = "";
  expensePinError.textContent = "";
  renderPinDisplay();
  expensePinModal.classList.add("open");
}

function closePinModal() {
  expensePinModal.classList.remove("open");
  pendingProtectedTab = null;
  pinBuffer = "";
  expensePinError.textContent = "";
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

function renderExpenseItems() {
  expenseItemsGrid.innerHTML = "";
  for (const item of EXPENSE_ITEMS) {
    const existing = cart.get(item.id);
    const qty = existing ? existing.qty : 0;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `item-btn${qty > 0 ? " donation-btn" : ""}`;
    btn.innerHTML = qty > 0
      ? `<span>${item.name}</span><span class="donation-tag">In order: ${qty}</span>`
      : `<span>${item.name}</span><span class="price">Tap to add</span>`;
    btn.addEventListener("click", () => {
      clearSaleItemsFromCart();
      const current = cart.get(item.id);
      cart.set(item.id, {
        id: item.id,
        name: item.name,
        priceCents: 0,
        qty: current ? current.qty + 1 : 1,
        isExpense: true
      });
      expenseError.textContent = "";
      statusMsg.textContent = "";
      renderExpenseItems();
      renderOrder();
    });
    expenseItemsGrid.appendChild(btn);
  }
}

function resetExpenseState() {
  clearExpenseItemsFromCart();
  expenseCentsBuffer = 0;
  expenseError.textContent = "";
  if (expenseEventDate) {
    expenseEventDate.value = latestDbEventDate || getFallbackLocalDateYMD();
  }
  renderExpenseItems();
  renderExpenseKeypadDisplay();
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
  statusMsg.textContent = "";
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
  expenseCentsBuffer = 0;
  pendingCashTx = null;
  closeChangeModal();
  if (expenseEventDate) {
    expenseEventDate.value = latestDbEventDate || getFallbackLocalDateYMD();
  }
  renderExpenseItems();
  renderExpenseKeypadDisplay();
  renderOrder();
}

function finalizeCashSale({ keptChange }) {
  const snapshot = pendingCashTx;
  const changeLabel = changeAmount.textContent;
  resetOrderState();
  statusMsg.textContent = keptChange
    ? `Cash tendered (Kept the change: ${changeLabel}).`
    : `Cash tendered (Change given: ${changeLabel}).`;

  if (snapshot && window.SquareDB?.logCashSale) {
    const loggedTotalCents = keptChange ? snapshot.tenderedCents : snapshot.totalCents;
    const loggedChangeCents = keptChange ? 0 : snapshot.changeCents;

    window.SquareDB.logCashSale({
      totalCents: loggedTotalCents,
      tenderedCents: snapshot.tenderedCents,
      changeCents: loggedChangeCents,
      currencyCode: "AUD",
      items: snapshot.items,
      status: "COMPLETED"
    });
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
      if (isOpenPrice) {
        openDonationModal();
        return;
      }
      clearExpenseItemsFromCart();
      renderExpenseItems();
      const existing = cart.get(item.id);
      cart.set(item.id, { ...item, qty: existing ? existing.qty + 1 : 1, isExpense: false });
      statusMsg.textContent = "";
      renderOrder();
    });
    container.appendChild(btn);
  }
}

function renderItems() {
  renderItemGrid(foodGrid, FOOD_ITEMS);
  renderItemGrid(drinksGrid, DRINK_ITEMS);
}

function renderOrder() {
  orderList.innerHTML = "";
  const totalCents = getTotalCents();

  if (cart.size === 0) {
    selectedCoins.clear();
    selectedRoundUpId = null;
    orderList.innerHTML = `<li class="status">No items selected yet.</li>`;
    orderTotal.textContent = formatMoney(0);
    renderCashButtons(0);
    return;
  }

  const isExpense = hasExpenseCartItems();
  const negativeTotalCents = -Math.abs(expenseCentsBuffer);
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
    for (const panelId of unlockedPanels) {
      if (panelId !== targetId) {
        unlockedPanels.delete(panelId);
      }
    }
    if (targetId !== "panelExpenses" && hasExpenseCartItems()) {
      resetExpenseState();
      renderOrder();
    }
    for (const tab of tabs) {
      const isSelected = tab === selectedTab;
      tab.setAttribute("aria-selected", String(isSelected));
      tab.tabIndex = isSelected ? 0 : -1;
    }
    for (const panel of panels) {
      panel.hidden = panel.id !== targetId;
    }
    if (targetId === "panelExpenses") {
      syncExpenseDateFromDatabase(true);
    } else if (targetId === "panelReports") {
      populateReportEventDates().then(() => loadSelectedReport());
    }
  }

  for (const tab of tabs) {
    tab.tabIndex = tab.getAttribute("aria-selected") === "true" ? 0 : -1;
    tab.addEventListener("click", () => {
      const targetId = tab.dataset.tabTarget;
      if (PROTECTED_PANELS.has(targetId) && !unlockedPanels.has(targetId)) {
        openPinModal(tab);
        return;
      }
      activateTab(tab);
    });
  }

  function submitPin() {
    if (pinBuffer.length !== PIN_LENGTH) {
      expensePinError.textContent = `Enter a ${PIN_LENGTH}-digit PIN.`;
      return;
    }
    if (pinBuffer !== PROTECTED_PIN) {
      pinBuffer = "";
      renderPinDisplay();
      expensePinError.textContent = "Incorrect PIN. Try again.";
      return;
    }
    const tabToOpen = pendingProtectedTab;
    if (tabToOpen?.dataset.tabTarget) {
      unlockedPanels.add(tabToOpen.dataset.tabTarget);
    }
    closePinModal();
    if (tabToOpen) {
      activateTab(tabToOpen);
    }
  }

  expensePinKeypadGrid.addEventListener("click", (e) => {
    const btn = e.target.closest(".key-btn");
    if (!btn) return;
    expensePinError.textContent = "";

    if (btn.dataset.digit !== undefined) {
      if (pinBuffer.length >= PIN_LENGTH) return;
      pinBuffer += btn.dataset.digit;
      renderPinDisplay();
    } else if (btn.dataset.action === "backspace") {
      pinBuffer = pinBuffer.slice(0, -1);
      renderPinDisplay();
    } else if (btn.dataset.action === "clear") {
      pinBuffer = "";
      renderPinDisplay();
    }
  });

  cancelExpensePinBtn.addEventListener("click", closePinModal);
  unlockExpensePinBtn.addEventListener("click", submitPin);

  expensePinModal.addEventListener("click", (e) => {
    if (e.target === expensePinModal) {
      closePinModal();
    }
  });
}

document.addEventListener("DOMContentLoaded", () => {
  foodGrid              = document.getElementById("foodGrid");
  drinksGrid            = document.getElementById("drinksGrid");
  expenseItemsGrid      = document.getElementById("expenseItemsGrid");
  orderList             = document.getElementById("orderList");
  orderTotal            = document.getElementById("orderTotal");
  clearBtn              = document.getElementById("clearBtn");
  tapCardBtn            = document.getElementById("tapCardBtn");
  cashGrid              = document.getElementById("cashGrid");
  tenderedSummary       = document.getElementById("tenderedSummary");
  tenderCashBtn         = document.getElementById("tenderCashBtn");
  statusMsg             = document.getElementById("statusMsg");
  reportEventDate       = document.getElementById("reportEventDate");
  reportRadioInputs     = document.querySelectorAll('input[name="reportType"]');
  reportStatus          = document.getElementById("reportStatus");
  reportTableWrap       = document.getElementById("reportTableWrap");
  expenseEventDate      = document.getElementById("expenseEventDate");
  expenseKeypadDisplay  = document.getElementById("expenseKeypadDisplay");
  expenseKeypadGrid     = document.getElementById("expenseKeypadGrid");
  expenseError          = document.getElementById("expenseError");
  clearExpenseBtn       = document.getElementById("clearExpenseBtn");
  recordExpenseBtn      = document.getElementById("recordExpenseBtn");
  expensePinModal       = document.getElementById("expensePinModal");
  expensePinDisplay     = document.getElementById("expensePinDisplay");
  expensePinKeypadGrid  = document.getElementById("expensePinKeypadGrid");
  expensePinError       = document.getElementById("expensePinError");
  cancelExpensePinBtn   = document.getElementById("cancelExpensePinBtn");
  unlockExpensePinBtn   = document.getElementById("unlockExpensePinBtn");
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

  initTabs();

  reportEventDate.addEventListener("change", () => {
    loadSelectedReport();
  });

  for (const radio of reportRadioInputs) {
    radio.addEventListener("change", () => {
      if (radio.checked) {
        loadSelectedReport();
      }
    });
  }

  expenseEventDate.addEventListener("change", () => {
    expenseError.textContent = "";
    if (!expenseEventDate.value) {
      expenseEventDate.value = latestDbEventDate || getFallbackLocalDateYMD();
    }
  });

  expenseKeypadGrid.addEventListener("click", (e) => {
    const btn = e.target.closest(".key-btn");
    if (!btn) return;
    expenseError.textContent = "";

    if (btn.dataset.digit !== undefined) {
      const digit = Number(btn.dataset.digit);
      const nextCents = expenseCentsBuffer * 10 + digit;
      if (nextCents > MAX_EXPENSE_CENTS) {
        expenseError.textContent = `Maximum amount is ${formatMoney(-MAX_EXPENSE_CENTS)}.`;
        return;
      }
      expenseCentsBuffer = nextCents;
      renderExpenseKeypadDisplay();
      renderOrder();
    } else if (btn.dataset.action === "backspace") {
      expenseCentsBuffer = Math.floor(expenseCentsBuffer / 10);
      renderExpenseKeypadDisplay();
      renderOrder();
    } else if (btn.dataset.action === "clear") {
      expenseCentsBuffer = 0;
      renderExpenseKeypadDisplay();
      renderOrder();
    }
  });

  clearExpenseBtn.addEventListener("click", () => {
    resetExpenseState();
    renderOrder();
    statusMsg.textContent = "Expense cleared.";
  });

  recordExpenseBtn.addEventListener("click", async () => {
    if (!hasExpenseCartItems()) {
      expenseError.textContent = "Select at least one expense item.";
      return;
    }
    if (expenseCentsBuffer <= 0) {
      expenseError.textContent = "Enter a cost above $0.00.";
      return;
    }
    const chosenDate = expenseEventDate?.value?.trim() || "";
    if (!isValidYMD(chosenDate)) {
      expenseError.textContent = "Select a valid event date.";
      return;
    }

    const negativeTotalCents = -Math.abs(expenseCentsBuffer);
    const items = getOrderItemsSnapshot();
    const summary = items.map((i) => `${i.name} x${i.qty}`).join(", ");

    if (window.SquareDB?.logExpense) {
      await window.SquareDB.logExpense({
        totalCents: negativeTotalCents,
        currencyCode: "AUD",
        items,
        status: "COMPLETED",
        eventDate: chosenDate
      });
    }

    if (!latestDbEventDate || chosenDate > latestDbEventDate) {
      latestDbEventDate = chosenDate;
    }

    resetOrderState();
    statusMsg.textContent = `Expense recorded for ${chosenDate} (${summary}: ${formatMoney(negativeTotalCents)}).`;
  });

  orderList.addEventListener("click", (e) => {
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
      renderExpenseItems();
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
    resetOrderState();
    statusMsg.textContent = "Order cleared.";
  });

  tapCardBtn.addEventListener("click", () => {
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

  renderItems();
  renderExpenseItems();
  renderExpenseKeypadDisplay();
  syncExpenseDateFromDatabase(true);
  renderOrder();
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
      statusMsg.textContent = msg;
    }
  });
});