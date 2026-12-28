const PROTECTED_PIN = "1234";
const PIN_LENGTH = 4;
const PROTECTED_PANELS = new Set(["panelExpenses", "panelReports"]);
const CHART_HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
const CURRENT_DAY_COLOR = "#2563eb";
const MAX_PREV_DAYS = 5;
const PREV_DAY_COLOR = "#9ca3af";
const PREV_DAY_COLORS = Array(MAX_PREV_DAYS).fill(PREV_DAY_COLOR);
const Y_STEP_DOLLARS = 100;

function formatHourLabel(hour) {
  if (hour === 12) return "12pm";
  if (hour > 12) return `${hour - 12}pm`;
  return `${hour}am`;
}

function formatShortDate(dateStr) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || "").trim());
  if (!match) return String(dateStr || "");
  return `${match[3]}/${match[2]}`;
}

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
    currentOrderEl,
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
    const dates = (await window.SquareDB?.getEventDates?.()) || [];
    const validDates = dates.filter(isValidYMD);

    reportEventDate.innerHTML = "";
    for (const dateStr of validDates) {
      const opt = document.createElement("option");
      opt.value = dateStr;
      opt.textContent = dateStr;
      reportEventDate.appendChild(opt);
    }

    reportEventDate.value = validDates[0] ?? "";
  }

  function getSelectedReportType() {
    const checked = Array.from(reportRadioInputs || []).find((r) => r.checked);
    return checked?.value === "totals" ? "totals" : "items";
  }

  function renderReportRows(rows) {
    if (!Array.isArray(rows) || rows.length === 0) {
      return `<p class="status">No matching rows found.</p>`;
    }

    const columns = Object.keys(rows[0]);
    const thead = `<thead><tr>${columns.map((col) => `<th>${escapeHtml(col)}</th>`).join("")}</tr></thead>`;
    const tbody = `<tbody>${rows
      .map(
        (row) =>
          `<tr>${columns.map((col) => `<td>${escapeHtml(row[col])}</td>`).join("")}</tr>`
      )
      .join("")}</tbody>`;

    return `<table class="report-table">${thead}${tbody}</table>`;
  }

  function renderHourlySalesChart(hourlyData) {
    const currentDate = hourlyData?.current_date || "Selected Day";
    const previousDates = Array.isArray(hourlyData?.previous_dates)
      ? hourlyData.previous_dates.slice(0, MAX_PREV_DAYS)
      : [];
    const seriesList = Array.isArray(hourlyData?.series) ? hourlyData.series : [];

    const seriesByDate = new Map(seriesList.map((s) => [s.event_date, s.hours || {}]));

    const seriesMeta = [
      {
        date: currentDate,
        label: `${formatShortDate(currentDate)} (Selected)`,
        color: CURRENT_DAY_COLOR,
        isCurrent: true,
      },
      ...previousDates.map((d, idx) => ({
        date: d,
        label: formatShortDate(d),
        color: PREV_DAY_COLORS[idx] || PREV_DAY_COLOR,
        isCurrent: false,
      })),
    ];

    let maxDollars = 0;
    for (const meta of seriesMeta) {
      const hourMap = seriesByDate.get(meta.date) || {};
      for (const h of CHART_HOURS) {
        const val = Number(hourMap[h] ?? hourMap[String(h)] ?? 0);
        if (Number.isFinite(val) && val > maxDollars) {
          maxDollars = val;
        }
      }
    }

    const svgWidth = 720;
    const svgHeight = 250;
    const padLeft = 48;
    const padRight = 14;
    const padTop = 14;
    const padBottom = 32;
    const plotWidth = svgWidth - padLeft - padRight;
    const plotHeight = svgHeight - padTop - padBottom;

    const yMax =
      maxDollars > 0
        ? Math.ceil(maxDollars / Y_STEP_DOLLARS) * Y_STEP_DOLLARS
        : Y_STEP_DOLLARS;
    const yTicks = yMax / Y_STEP_DOLLARS;

    let gridLinesSvg = "";
    for (let i = 0; i <= yTicks; i++) {
      const tickVal = i * Y_STEP_DOLLARS;
      const ratio = 1 - tickVal / yMax;
      const y = padTop + ratio * plotHeight;
      gridLinesSvg += `
        <line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${svgWidth - padRight}" y2="${y.toFixed(1)}" stroke="#e5e7eb" stroke-width="1" />
        <text x="${(padLeft - 6).toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#6b7280">$${tickVal}</text>
      `;
    }

    const groupWidth = plotWidth / CHART_HOURS.length;
    const barCount = Math.max(1, seriesMeta.length);
    const barGap = 1;
    const innerGroupWidth = Math.max(8, groupWidth - 10);
    const barWidth = Math.max(3, (innerGroupWidth - barGap * (barCount - 1)) / barCount);

    let barsSvg = "";
    let xLabelsSvg = "";

    CHART_HOURS.forEach((hour, hIdx) => {
      const groupStartX = padLeft + hIdx * groupWidth + (groupWidth - innerGroupWidth) / 2;

      // Render previous-day bars first, then the selected-day bar on top
      const orderedMeta = [
        ...seriesMeta.map((m, idx) => ({ ...m, slotIdx: idx })).filter((m) => !m.isCurrent),
        ...seriesMeta.map((m, idx) => ({ ...m, slotIdx: idx })).filter((m) => m.isCurrent),
      ];

      for (const meta of orderedMeta) {
        const hourMap = seriesByDate.get(meta.date) || {};
        const val = Number(hourMap[hour] ?? hourMap[String(hour)] ?? 0);
        const clampedVal = Number.isFinite(val) ? Math.max(0, val) : 0;
        const barHeight = yMax > 0 ? (clampedVal / yMax) * plotHeight : 0;
        const x = groupStartX + meta.slotIdx * (barWidth + barGap);
        const y = padTop + plotHeight - barHeight;

        barsSvg += `
          <rect
            x="${x.toFixed(1)}"
            y="${y.toFixed(1)}"
            width="${barWidth.toFixed(1)}"
            height="${barHeight.toFixed(1)}"
            fill="${meta.color}"
            rx="1.5"
          >
            <title>${escapeHtml(meta.label)} • ${escapeHtml(formatHourLabel(hour))}: $${clampedVal.toFixed(2)}</title>
          </rect>
        `;
      }

      const labelX = padLeft + hIdx * groupWidth + groupWidth / 2;
      xLabelsSvg += `
        <text x="${labelX.toFixed(1)}" y="${svgHeight - 10}" text-anchor="middle" font-size="10" fill="#374151" font-weight="600">${escapeHtml(formatHourLabel(hour))}</text>
      `;
    });

    const legendHtml = seriesMeta
      .map(
        (m) => `
          <span class="legend-item">
            <span class="legend-swatch" style="background:${m.color};"></span>
            <span>${escapeHtml(m.label)}</span>
          </span>
        `
      )
      .join("");

    return `
      <div class="hourly-chart-card">
        <h2 class="hourly-chart-title">Total Sales by Hour (8am – 5pm, Excl. Expenses)</h2>
        <div class="hourly-chart-legend">${legendHtml}</div>
        <svg class="hourly-chart-svg" viewBox="0 0 ${svgWidth} ${svgHeight}" role="img" aria-label="Hourly sales comparison chart from 8am to 5pm">
          ${gridLinesSvg}
          ${barsSvg}
          <line x1="${padLeft}" y1="${padTop + plotHeight}" x2="${svgWidth - padRight}" y2="${padTop + plotHeight}" stroke="#9ca3af" stroke-width="1" />
          ${xLabelsSvg}
        </svg>
      </div>
    `;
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
      const tableHtml = renderReportRows(data.rows);
      const chartHtml = reportType === "totals" && data.hourly ? renderHourlySalesChart(data.hourly) : "";
      reportTableWrap.innerHTML = `${tableHtml}${chartHtml}`;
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

  function unlockPanel(panelId) {
    if (panelId) unlockedPanels.add(panelId);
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
    unlockPanel,
  };
}
```[cite: 28]