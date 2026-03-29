const SOCRATA_ENDPOINT = "https://data.cityofnewyork.us/resource/rbx6-tga4.json";
const SOCRATA_APP_TOKEN = "";
const FETCH_LIMIT = 500;
const PLUTO_API_BASE = "http://127.0.0.1:8765";

const COLOR_STRUCTURAL = "#cc0000";
const COLOR_NON_STRUCTURAL = "#ff69b4";

const FAR_COLORS = {
  low: "#4f772d",
  borderline: "#c9b458",
  emerging: "#ff8c00",
  strong: "#d64545",
  extreme: "#7f1d1d",
};

const map = L.map("map", {
  center: [40.7128, -74.0060],
  zoom: 11,
  minZoom: 10
});

L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
}).addTo(map);

const farLayer = L.layerGroup().addTo(map);
const permitLayer = L.layerGroup().addTo(map);

let demoVisible = false;
let latestPermits = [];
let latestFarLots = [];
let farRefreshTimer = null;

function normalizeBorough(value) {
  const raw = (value || "").toUpperCase();
  if (raw === "MANHATTAN") return "Manhattan";
  if (raw === "BROOKLYN") return "Brooklyn";
  if (raw === "QUEENS") return "Queens";
  if (raw === "BRONX") return "Bronx";
  if (raw === "STATEN ISLAND") return "Staten Island";
  return value || "Unknown";
}

function boroughToCode(borough) {
  switch ((borough || "").toUpperCase()) {
    case "MANHATTAN":
      return "1";
    case "BRONX":
      return "2";
    case "BROOKLYN":
      return "3";
    case "QUEENS":
      return "4";
    case "STATEN ISLAND":
      return "5";
    default:
      return "";
  }
}

function normalizeNumericKey(value) {
  if (value === undefined || value === null || value === "") return "";
  const text = String(value).trim();
  if (!text) return "";
  return text.endsWith(".0") ? text.slice(0, -2) : text;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#39;");
}

function setStatsHtml(statsHtml) {
  document.getElementById("stats").innerHTML = statsHtml;
}

function buildSelectClause() {
  return [
    ":created_at",
    "job_filing_number",
    "borough",
    "block",
    "lot",
    "bbl",
    "house_no",
    "street_name",
    "bin",
    "work_type",
    "job_description",
    "owner_name",
    "owner_business_name",
    "applicant_first_name",
    "applicant_last_name",
    "applicant_business_name",
    "latitude",
    "longitude"
  ].join(", ");
}

function startLiveDateTime() {
  const node = document.getElementById("live-datetime");
  if (!node) return;

  const formatter = new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit"
  });

  const update = () => {
    node.textContent = formatter.format(new Date());
  };

  update();
  setInterval(update, 1000);
}

function buildQuery() {
  const params = new URLSearchParams({
    $select: buildSelectClause(),
    $where: "latitude is not null and longitude is not null and (upper(work_type) like '%DEMOL%' or upper(job_description) like '%DEMOLITION%')",
    $order: ":created_at DESC",
    $limit: String(FETCH_LIMIT)
  });
  return `${SOCRATA_ENDPOINT}?${params.toString()}`;
}

function buildFallbackQuery() {
  const params = new URLSearchParams({
    $select: buildSelectClause(),
    $where: "latitude is not null and longitude is not null",
    $order: ":created_at DESC",
    $limit: "2000"
  });
  return `${SOCRATA_ENDPOINT}?${params.toString()}`;
}

function formatDate(isoDate) {
  if (!isoDate) return "N/A";
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return isoDate;
  return date.toLocaleDateString();
}

function classifyDemolition(workType, description) {
  const text = `${workType || ""} ${description || ""}`.toLowerCase();
  if (/non[\s-]?structural|interior demolition|non structural/.test(text)) {
    return "non-structural";
  }
  if (/full demolition|partial demolition|structural/.test(text)) {
    return "structural";
  }
  return "structural";
}

function pickFirst(raw, keys) {
  for (const key of keys) {
    const value = raw[key];
    if (value !== undefined && value !== null && String(value).trim() !== "") {
      return String(value).trim();
    }
  }
  return "";
}

function inferContractorName(raw) {
  const business = (raw.applicant_business_name || "").trim();
  if (business) return business;
  const fullName = `${raw.applicant_first_name || ""} ${raw.applicant_last_name || ""}`.replace(/\s+/g, " ").trim();
  return fullName || "N/A";
}

function toPermit(raw) {
  const latitude = Number(raw.latitude);
  const longitude = Number(raw.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return null;
  }

  const houseNo = (raw.house_no || "").trim();
  const street = (raw.street_name || "").replace(/\s+/g, " ").trim();
  const address = `${houseNo} ${street}`.trim() || "Address unavailable";

  return {
    id: raw.job_filing_number || "Unknown",
    borough: normalizeBorough(raw.borough),
    borocode: boroughToCode(raw.borough),
    block: normalizeNumericKey(raw.block),
    lot: normalizeNumericKey(raw.lot),
    bbl: normalizeNumericKey(raw.bbl),
    address,
    bin: raw.bin || "",
    filingDate: formatDate(raw[":created_at"]),
    workType: raw.work_type || "N/A",
    description: raw.job_description || "N/A",
    demolitionCategory: classifyDemolition(raw.work_type, raw.job_description),
    ownerName: (raw.owner_name || raw.owner_business_name || "").trim() || "N/A",
    contractorName: inferContractorName(raw),
    ownerPhone: pickFirst(raw, ["owner_phone", "owner_phone_number", "owner_tel", "owner_telephone"])
      || "N/A (not provided by source dataset)",
    contractorPhone: pickFirst(raw, ["applicant_phone", "applicant_business_phone", "contractor_phone", "permittee_phone"])
      || "N/A (not provided by source dataset)",
    pluto: null,
    latitude,
    longitude
  };
}

async function enrichPermitsWithPluto(permits) {
  const response = await fetch(`${PLUTO_API_BASE}/api/pluto/bulk`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      lots: permits.map((permit) => ({
        bbl: permit.bbl,
        borocode: permit.borocode,
        block: permit.block,
        lot: permit.lot,
        latitude: permit.latitude,
        longitude: permit.longitude,
      })),
    }),
  });

  if (!response.ok) {
    throw new Error(`PLUTO lookup failed (${response.status})`);
  }

  const payload = await response.json();
  const items = Array.isArray(payload.items) ? payload.items : [];
  return permits.map((permit, index) => ({
    ...permit,
    pluto: items[index] || null,
  }));
}

async function loadFarLotsForViewport() {
  const bounds = map.getBounds();
  const params = new URLSearchParams({
    south: String(bounds.getSouth()),
    west: String(bounds.getWest()),
    north: String(bounds.getNorth()),
    east: String(bounds.getEast()),
    ratio_min: "0"
  });
  const response = await fetch(`${PLUTO_API_BASE}/api/pluto/viewport?${params.toString()}`);
  if (!response.ok) {
    throw new Error(`PLUTO viewport lookup failed (${response.status})`);
  }
  const payload = await response.json();
  return Array.isArray(payload.items) ? payload.items : [];
}

function formatFar(value) {
  return typeof value === "number" ? value.toFixed(2) : "N/A";
}

function describeZoningCode(code) {
  const value = String(code || "").trim().toUpperCase();
  if (!value) return "Unknown zoning";
  if (value === "PARK") return "Park";
  if (value.startsWith("R1")) return "Residential, single-family";
  if (value.startsWith("R2")) return "Residential, one- and two-family";
  if (value.startsWith("R3")) return "Residential, lower-density one- and two-family";
  if (value.startsWith("R4")) return "Residential, lower-density mixed housing";
  if (value.startsWith("R5")) return "Residential, medium-density mixed housing";
  if (value.startsWith("R6")) return "Residential, medium-density multi-family";
  if (value.startsWith("R7")) return "Residential, higher-density multi-family";
  if (value.startsWith("R8")) return "Residential, high-density multi-family";
  if (value.startsWith("R9")) return "Residential, very high-density multi-family";
  if (value.startsWith("R10")) return "Residential, core high-density multi-family";
  if (value.startsWith("R")) return "Residential district";
  if (value.startsWith("C")) return "Commercial district";
  if (value.startsWith("M")) return "Manufacturing district";
  if (value.startsWith("MX")) return "Mixed use district";
  if (value.startsWith("BPC")) return "Battery Park City district";
  return "Special zoning district";
}

function formatZoningDisplay(zoningList) {
  if (!Array.isArray(zoningList) || zoningList.length === 0) {
    return "N/A";
  }
  return zoningList
    .map((code) => `${code} - ${describeZoningCode(code)}`)
    .join(", ");
}

function classifyFarPressure(ratio) {
  if (typeof ratio !== "number") {
    return { label: "unknown", signal: "unknown", color: "#666666" };
  }
  if (ratio < 1.0) {
    return { label: "< 1.0", signal: "low", color: FAR_COLORS.low };
  }
  if (ratio < 1.5) {
    return { label: "1.0 - 1.5", signal: "low-medium", color: FAR_COLORS.borderline };
  }
  if (ratio < 2.0) {
    return { label: "1.5 - 2.0", signal: "medium", color: FAR_COLORS.emerging };
  }
  if (ratio < 3.0) {
    return { label: "2.0 - 3.0", signal: "high", color: FAR_COLORS.strong };
  }
  return { label: ">= 3.0", signal: "very high", color: FAR_COLORS.extreme };
}

function buildPermitPopupHtml(permit) {
  const googleMapsQuery = encodeURIComponent(`${permit.address}, New York, NY`);
  const googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${googleMapsQuery}`;
  const zoning = formatZoningDisplay(permit.pluto?.zoning);
  const ratio = permit.pluto?.ratio;
  const pressure = classifyFarPressure(ratio);

  return `
    <strong>${escapeHtml(permit.address)}</strong><br/>
    <a href="${googleMapsUrl}" target="_blank" rel="noopener noreferrer">View In Google Maps</a><br/>
    <b>Borough:</b> ${escapeHtml(permit.borough)}<br/>
    <b>Permit:</b> ${escapeHtml(permit.id)}<br/>
    <b>BIN:</b> ${escapeHtml(permit.bin || "N/A")}<br/>
    <b>BBL:</b> ${escapeHtml(permit.bbl || "N/A")}<br/>
    <b>Filed:</b> ${escapeHtml(permit.filingDate)}<br/>
    <b>Demolition Class:</b> ${escapeHtml(permit.demolitionCategory)}<br/>
    <b>Work Type:</b> ${escapeHtml(permit.workType)}<br/>
    <b>Description:</b> ${escapeHtml(permit.description)}<br/>
    <b>Current Allowed Zoning:</b> ${escapeHtml(zoning)}<br/>
    <b>Allowed FAR:</b> ${formatFar(permit.pluto?.allowed_far)}<br/>
    <b>Built FAR:</b> ${formatFar(permit.pluto?.built_far)}<br/>
    <b>Allowed/Built Ratio:</b> ${typeof ratio === "number" ? ratio.toFixed(2) : "N/A"}<br/>
    <b>Pressure Signal:</b> ${escapeHtml(pressure.signal)}<br/>
    <b>PLUTO Match:</b> ${escapeHtml(permit.pluto?.match_method || "none")}<br/>
    <b>Floors:</b> ${permit.pluto?.num_floors ?? "N/A"}<br/>
    <b>Year Built:</b> ${escapeHtml(permit.pluto?.year_built || "N/A")}<br/>
    <b>Owner:</b> ${escapeHtml(permit.ownerName)}<br/>
    <b>Owner Phone:</b> ${escapeHtml(permit.ownerPhone)}<br/>
    <b>Contractor:</b> ${escapeHtml(permit.contractorName)}<br/>
    <b>Contractor Phone:</b> ${escapeHtml(permit.contractorPhone)}
  `;
}

function buildFarPopupHtml(lot) {
  const zoning = formatZoningDisplay(lot.zoning);
  const pressure = classifyFarPressure(lot.ratio);
  const googleMapsQuery = encodeURIComponent(`${lot.address || ""}, New York, NY`);
  const googleMapsUrl = `https://www.google.com/maps/search/?api=1&query=${googleMapsQuery}`;

  return `
    <strong>${escapeHtml(lot.address || "PLUTO lot")}</strong><br/>
    <a href="${googleMapsUrl}" target="_blank" rel="noopener noreferrer">View In Google Maps</a><br/>
    <b>Borough:</b> ${escapeHtml(lot.borough || "N/A")}<br/>
    <b>BBL:</b> ${escapeHtml(lot.bbl || "N/A")}<br/>
    <b>Current Allowed Zoning:</b> ${escapeHtml(zoning)}<br/>
    <b>Allowed FAR:</b> ${formatFar(lot.allowed_far)}<br/>
    <b>Built FAR:</b> ${formatFar(lot.built_far)}<br/>
    <b>Allowed/Built Ratio:</b> ${typeof lot.ratio === "number" ? lot.ratio.toFixed(2) : "N/A"}<br/>
    <b>Interpretation:</b> ${escapeHtml(pressure.label)}<br/>
    <b>Redevelopment Signal:</b> ${escapeHtml(pressure.signal)}<br/>
    <b>Floors:</b> ${lot.num_floors ?? "N/A"}<br/>
    <b>Year Built:</b> ${escapeHtml(lot.year_built || "N/A")}
  `;
}

function renderPermits(permits) {
  permitLayer.clearLayers();
  if (!demoVisible) return;

  for (const permit of permits) {
    const color = permit.demolitionCategory === "non-structural"
      ? COLOR_NON_STRUCTURAL
      : COLOR_STRUCTURAL;

    const marker = L.circleMarker([permit.latitude, permit.longitude], {
      radius: 7,
      fillColor: color,
      color: "#17212b",
      weight: 1,
      fillOpacity: 0.9
    }).addTo(permitLayer);

    marker.bindPopup(buildPermitPopupHtml(permit));
  }
}

function renderFarLots(lots) {
  farLayer.clearLayers();

  for (const lot of lots) {
    if (!Number.isFinite(lot.latitude) || !Number.isFinite(lot.longitude)) {
      continue;
    }
    const pressure = classifyFarPressure(lot.ratio);
    if (pressure.signal !== "medium" && pressure.signal !== "high" && pressure.signal !== "very high") {
      continue;
    }
    const marker = L.circleMarker([lot.latitude, lot.longitude], {
      radius: 4,
      fillColor: pressure.color,
      color: "#1f1f1f",
      weight: 0.5,
      fillOpacity: 0.85,
    }).addTo(farLayer);
    marker.bindPopup(buildFarPopupHtml(lot));
  }
}

function renderStats(permits, farLots, sourceMode, plutoStatus) {
  const permitStats = permits.reduce(
    (acc, row) => {
      acc.total += 1;
      acc.byClass[row.demolitionCategory] = (acc.byClass[row.demolitionCategory] || 0) + 1;
      return acc;
    },
    { total: 0, byClass: {} }
  );

  const farStats = farLots.reduce(
    (acc, row) => {
      const pressure = classifyFarPressure(row.ratio);
      if (pressure.signal !== "medium" && pressure.signal !== "high" && pressure.signal !== "very high") {
        return acc;
      }
      acc.total += 1;
      acc.bySignal[pressure.signal] = (acc.bySignal[pressure.signal] || 0) + 1;
      return acc;
    },
    { total: 0, bySignal: {} }
  );

  const permitRows = Object.entries(permitStats.byClass)
    .sort((a, b) => b[1] - a[1])
    .map(([klass, count]) => `<p><strong>${klass} demo permits:</strong> ${count}</p>`)
    .join("");

  const farRows = Object.entries(farStats.bySignal)
    .sort((a, b) => b[1] - a[1])
    .map(([signal, count]) => `<p><strong>${signal} FAR lots:</strong> ${count}</p>`)
    .join("");

  setStatsHtml(`
    <p><strong>FAR lots in view:</strong> ${farStats.total}</p>
    <p><strong>Demo permits loaded:</strong> ${permitStats.total}</p>
    <p><strong>Source:</strong> DOB NOW Build Approved Permits</p>
    <p><strong>PLUTO:</strong> ${escapeHtml(plutoStatus)}</p>
    ${farRows}
    ${permitRows}
    ${sourceMode !== "server-filtered" ? `<p><strong>Data mode:</strong> ${sourceMode}</p>` : ""}
  `);
}

async function loadLivePermits() {
  const headers = SOCRATA_APP_TOKEN
    ? { "X-App-Token": SOCRATA_APP_TOKEN }
    : {};

  let rawRows = [];
  let sourceMode = "server-filtered";

  try {
    const primaryResponse = await fetch(buildQuery(), { headers });
    if (!primaryResponse.ok) {
      throw new Error(`Primary query failed (${primaryResponse.status})`);
    }
    rawRows = await primaryResponse.json();
  } catch (primaryError) {
    console.warn("Primary query failed, trying fallback query.", primaryError);
    const fallbackResponse = await fetch(buildFallbackQuery(), { headers });
    if (!fallbackResponse.ok) {
      throw new Error(`Fallback query failed (${fallbackResponse.status})`);
    }
    const fallbackRows = await fallbackResponse.json();
    rawRows = fallbackRows.filter((row) => {
      const text = `${row.work_type || ""} ${row.job_description || ""}`;
      return /demol/i.test(text);
    });
    sourceMode = "client-filtered fallback";
  }

  let permits = rawRows.map(toPermit).filter(Boolean);
  let plutoStatus = "Local API not connected";

  if (permits.length) {
    try {
      permits = await enrichPermitsWithPluto(permits);
      plutoStatus = "Connected";
    } catch (error) {
      console.warn("PLUTO enrichment failed.", error);
    }
  }

  latestPermits = permits;
  renderPermits(latestPermits);
  return { sourceMode, plutoStatus };
}

async function refreshFarLayer() {
  const lots = await loadFarLotsForViewport();
  latestFarLots = lots;
  renderFarLots(latestFarLots);
}

function scheduleFarRefresh(renderContext) {
  if (farRefreshTimer) {
    clearTimeout(farRefreshTimer);
  }
  farRefreshTimer = setTimeout(async () => {
    try {
      await refreshFarLayer();
      renderStats(latestPermits, latestFarLots, renderContext.sourceMode, renderContext.plutoStatus);
    } catch (error) {
      console.error(error);
      renderStats(latestPermits, [], renderContext.sourceMode, "Viewport FAR lookup failed");
    }
  }, 200);
}

async function initialize() {
  setStatsHtml("<p>Loading demolition permits and FAR lots...</p>");
  const renderContext = await loadLivePermits();
  scheduleFarRefresh(renderContext);

  document.getElementById("toggle-demo").addEventListener("change", (event) => {
    demoVisible = event.target.checked;
    renderPermits(latestPermits);
    renderStats(latestPermits, latestFarLots, renderContext.sourceMode, renderContext.plutoStatus);
  });

  map.on("moveend", () => {
    scheduleFarRefresh(renderContext);
  });
}

startLiveDateTime();

initialize().catch((error) => {
  console.error(error);
  setStatsHtml(`<p>Could not load data. ${escapeHtml(error.message)}</p>`);
});
