const PROTECTED_PIN = "1234";
const PIN_LENGTH = 4;
const PROTECTED_PANELS = new Set(["panelExpenses", "panelReports"]);

export function initReports({
  els,
  isValidYMD,
  escapeHtml,
  onPanelActivated,
}) {
  const {
    reportEventDate,
    reportRadioInputs,
    reportStatus,
    reportTableWrap,
    expensePinModal,
    expensePinDisplay,
    expensePinKeypadGrid,
    expensePinError,
    cancelExpensePinBtn,
    unlockExpensePinBtn,
  } = els;

  const unlockedPanels = new Set();
  let pinBuffer = "";
  let pendingProtectedTab = null;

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
      onPanelActivated?.(tabToOpen);
    }
  }

  async function populateReportEventDates() {
    if (!reportEventDate) return;
    const previousValue = reportEventDate.value;
    const dates = (await window.SquareDB?.getEventDates?.()) || [];
    const validDates = dates.filter(isValidYMD);

    reportEventDate.innerHTML = "";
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

  function canActivateTab(targetId) {
    if (!PROTECTED_PANELS.has(targetId)) return true;
    return unlockedPanels.has(targetId);
  }

  function handleTabSelectionAttempt(tab) {
    const targetId = tab.dataset.tabTarget;
    if (canActivateTab(targetId)) {
      return true;
    }
    openPinModal(tab);
    return false;
  }

  function onTabActivated(targetId) {
    for (const panelId of unlockedPanels) {
      if (panelId !== targetId) {
        unlockedPanels.delete(panelId);
      }
    }
    if (targetId === "panelReports") {
      populateReportEventDates().then(() => loadSelectedReport());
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

  return {
    handleTabSelectionAttempt,
    onTabActivated,
  };
}