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

const MAX_DONATION_CENTS = 999999; // Up to $9,999.99

// Square Point of Sale API configuration
const SQUARE_CLIENT_ID = "sq0idp-b_fdYViQoAU3PcLvoBxcqA";
const SQUARE_CALLBACK_URL = "https://ipad-square-ui.hamish-6a3.workers.dev/";
const CURRENCY_CODE = "AUD";

const cart = new Map();
const selectedCoins = new Set();
let selectedRoundUpId = null;
let donationCentsBuffer = 0;

let foodGrid, drinksGrid, orderList, orderTotal, clearBtn, tapCardBtn;
let cashGrid, tenderedSummary, tenderCashBtn, statusMsg;
let donationModal, keypadDisplay, keypadGrid, donationError, cancelDonationBtn, addDonationBtn;
let changeModal, changeAmount, modalBreakdown, keepChangeBtn, completeCashBtn;

function formatMoney(cents) {
	return `$${(cents / 100).toFixed(2)}`;
}

function getTotalCents() {
	let totalCents = 0;
	for (const entry of cart.values()) {
		totalCents += entry.priceCents * entry.qty;
	}
	return totalCents;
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
      const entryKey = `donation-${cents}`;
      const existing = cart.get(entryKey);
      cart.set(entryKey, {
        id: entryKey,
        name: "Donation",
        priceCents: cents,
        qty: existing ? existing.qty + 1 : 1
      });
      statusMsg.textContent = "";
      renderOrder();
    }

    function openChangeModal(totalCents, tenderedCents) {
      const changeCents = Math.max(0, tenderedCents - totalCents);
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
      closeChangeModal();
      renderOrder();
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
          const existing = cart.get(item.id);
          cart.set(item.id, { ...item, qty: existing ? existing.qty + 1 : 1 });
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

      for (const entry of cart.values()) {
        const lineCents = entry.priceCents * entry.qty;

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

    function buildSquarePaymentUrl(totalCents) {
		const payload = {
			client_id: SQUARE_CLIENT_ID,
			version: "1.3",
			amount_money: {
			  amount: totalCents,
			  currency_code: CURRENCY_CODE
			},
			callback_url: SQUARE_CALLBACK_URL,
			"options":{
				supported_tender_types: ["CREDIT_CARD"]
			}
		};

      return `square-commerce-v1://payment/create?data=${encodeURIComponent(JSON.stringify(payload))}`;
    }

    function handleSquareCallback() {
      const params = new URLSearchParams(window.location.search);
      const rawData = params.get("data");
      if (!rawData) return;

      try {
        const result = JSON.parse(rawData);
        if (result.status === "ok") {
          resetOrderState();
          statusMsg.textContent = `Card payment approved (${result.transaction_id || "completed"}).`;
        } else {
          statusMsg.textContent = `Card payment not completed (${result.error_code || result.status || "cancelled"}).`;
        }
      } catch {
        statusMsg.textContent = "Received response from Square.";
      } finally {
        window.history.replaceState({}, document.title, SQUARE_CALLBACK_URL);
      }
    }

    document.addEventListener("DOMContentLoaded", () => {
      foodGrid 			= document.getElementById("foodGrid");
      drinksGrid 		= document.getElementById("drinksGrid");
      orderList 		= document.getElementById("orderList");
      orderTotal 		= document.getElementById("orderTotal");
      clearBtn 			= document.getElementById("clearBtn");
      tapCardBtn 		= document.getElementById("tapCardBtn");
      cashGrid 			= document.getElementById("cashGrid");
      tenderedSummary 	= document.getElementById("tenderedSummary");
      tenderCashBtn 	= document.getElementById("tenderCashBtn");
      statusMsg 		= document.getElementById("statusMsg");
      donationModal 	= document.getElementById("donationModal");
      keypadDisplay 	= document.getElementById("keypadDisplay");
      keypadGrid 		= document.getElementById("keypadGrid");
      donationError 	= document.getElementById("donationError");
      cancelDonationBtn = document.getElementById("cancelDonationBtn");
      addDonationBtn 	= document.getElementById("addDonationBtn");
      changeModal 		= document.getElementById("changeModal");
      changeAmount 		= document.getElementById("changeAmount");
      modalBreakdown 	= document.getElementById("modalBreakdown");
      keepChangeBtn 	= document.getElementById("keepChangeBtn");
      completeCashBtn 	= document.getElementById("completeCashBtn");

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
	  if (totalCents === 0) {
		statusMsg.textContent = "Add at least one item before tapping card.";
		return;
	  }
	  if (!SQUARE_CLIENT_ID || SQUARE_CLIENT_ID === "YOUR_SQUARE_APPLICATION_ID") {
		statusMsg.textContent = "Set your Square Application ID first to launch Square POS.";
		return;
	  }

	  const squareUrl = buildSquarePaymentUrl(totalCents);
	  const rawData = new URL(squareUrl).searchParams.get("data");
	  const parsed = rawData ? JSON.parse(rawData) : {};

	  statusMsg.textContent =
		`${rawData}`;
	  console.log("Square POS URL:", squareUrl);
	  console.log("Square POS payload:", parsed);

	  window.location.href = squareUrl;
    });

    tenderCashBtn.addEventListener("click", () => {
      const totalCents = getTotalCents();
      const options = getCashOptions(totalCents);
      const tenderedCents = getTenderedCents(options);
      if (totalCents <= 0 || tenderedCents < totalCents) return;
      openChangeModal(totalCents, tenderedCents);
    });

    keepChangeBtn.addEventListener("click", () => {
      const keptChange = changeAmount.textContent;
      resetOrderState();
      statusMsg.textContent = `Cash tendered (Kept the change: ${keptChange}).`;
    });

    completeCashBtn.addEventListener("click", () => {
      const paidChange = changeAmount.textContent;
      resetOrderState();
      statusMsg.textContent = `Cash tendered (Change given: ${paidChange}).`;
    });

    changeModal.addEventListener("click", (e) => {
      if (e.target === changeModal) {
        closeChangeModal();
      }
    });

    renderItems();
    renderOrder();
    handleSquareCallback();
    });
