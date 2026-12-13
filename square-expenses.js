export const EXPENSE_ITEMS = [
  { id: "expense-sausages", name: "Sausages" },
  { id: "expense-drinks-30-pk", name: "Drinks 30 pk" },
  { id: "expense-drinks-24-pk", name: "Drinks 24 pk" },
  { id: "expense-serviettes", name: "Serviettes" },
  { id: "expense-foil-trays", name: "Foil trays" },
  { id: "expense-garbage-bags", name: "Garbage bags" }
];

const MAX_EXPENSE_CENTS = 999999;

export function getFallbackLocalDateYMD() {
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

export function isValidYMD(value) {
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

export function initExpenses({
  els,
  cart,
  formatMoney,
  clearSaleItemsFromCart,
  clearExpenseItemsFromCart,
  hasExpenseCartItems,
  getOrderItemsSnapshot,
  renderOrder,
  resetOrderState,
  setStatus,
}) {
  const {
    expenseItemsGrid,
    expenseEventDate,
    expenseKeypadDisplay,
    expenseKeypadGrid,
    expenseError,
    clearExpenseBtn,
    recordExpenseBtn,
  } = els;

  let expenseCentsBuffer = 0;
  let latestDbEventDate = null;

  function getExpenseCentsBuffer() {
    return expenseCentsBuffer;
  }

  function setExpenseCentsBuffer(cents) {
    expenseCentsBuffer = Math.max(0, Number(cents) || 0);
  }

  function renderExpenseKeypadDisplay() {
    expenseKeypadDisplay.textContent = formatMoney(-expenseCentsBuffer);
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
        setStatus("");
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
    setStatus("Expense cleared.");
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
    setStatus(`Expense recorded for ${chosenDate} (${summary}: ${formatMoney(negativeTotalCents)}).`);
  });

  return {
    getExpenseCentsBuffer,
    setExpenseCentsBuffer,
    renderExpenseItems,
    renderExpenseKeypadDisplay,
    resetExpenseState,
    syncExpenseDateFromDatabase,
  };
}