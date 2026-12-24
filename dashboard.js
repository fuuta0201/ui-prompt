"use strict";

const fixture = window.salesFixture;
const get = (id) => document.getElementById(id);
const periodSelect = get("period");
const channelSelect = get("channel");
const graph = get("graph");
const number = new Intl.NumberFormat("ja-JP");
const shortDate = new Intl.DateTimeFormat("ja-JP", {
  month: "numeric",
  day: "numeric",
  timeZone: "UTC",
});
const dateWithDay = new Intl.DateTimeFormat("ja-JP", {
  month: "long",
  day: "numeric",
  weekday: "short",
  timeZone: "UTC",
});

const allChannels = { id: "all", name: "全チャネル" };
let days = [];
let selectedDate;
let graphButtons = [];
let selectionLayer;
let graphGeometry;

function sum(points) {
  if (!points.length) return null;

  return points.reduce((totals, point) => ({
    sales: totals.sales + point.sales,
    orders: totals.orders + point.orders,
  }), { sales: 0, orders: 0 });
}

function readFilter(select, key) {
  const value = new URLSearchParams(location.hash.slice(1)).get(key);
  return [...select.options].some((option) => option.value === value)
    ? value
    : select.options[0].value;
}

function writeFilters() {
  const next = new URLSearchParams({
    period: periodSelect.value,
    channel: channelSelect.value,
  });
  location.hash = next.toString();
}

function dailyLabel(day) {
  const date = dateWithDay.format(new Date(day.date));
  if (!day.total) return date + "、未集計";

  const totals = number.format(day.total.sales) + "円、" + number.format(day.total.orders) + "件";
  return day.missing.length ? date + "、" + totals + "、一部未集計" : date + "、" + totals;
}

function showTotal(element, value, unit) {
  if (value === undefined) {
    element.textContent = "—";
    return;
  }

  const unitElement = document.createElement("span");
  unitElement.className = "unit";
  unitElement.textContent = unit;
  element.replaceChildren(number.format(value), unitElement);
}

function missingClass(day) {
  if (!day.total) return "missing";
  return day.missing.length ? "partial" : "";
}

function renderChannels(points, channelId) {
  const rows = fixture.channels.map((channel) => ({
    channel,
    total: sum(points.filter((point) => point.channelId === channel.id)),
  }));
  const mostSales = Math.max(1, ...rows.map(({ total }) => total?.sales ?? 0));

  get("channel-results").replaceChildren(...rows.map(({ channel, total }) => {
    const row = document.createElement("tr");
    row.classList.toggle("selected", channel.id === channelId);

    const title = document.createElement("th");
    title.scope = "row";
    title.textContent = channel.name;

    const sales = row.insertCell();
    sales.className = "sales-cell";
    sales.textContent = total ? number.format(total.sales) + "円" : "—";
    if (total) {
      const track = document.createElement("span");
      track.className = "bar-track";
      track.setAttribute("aria-hidden", "true");
      const fill = document.createElement("i");
      fill.style.width = (total.sales / mostSales) * 100 + "%";
      track.append(fill);
      sales.append(track);
    }

    const orders = row.insertCell();
    orders.textContent = total ? number.format(total.orders) + "件" : "—";
    row.prepend(title);
    return row;
  }));
}

function renderMissing(channelId) {
  const missing = days.filter((day) => day.missing.length);
  get("missing-panel").hidden = missing.length === 0;
  get("missing-results").replaceChildren(...missing.map((day) => {
    const row = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    const date = document.createElement("time");
    date.className = "missing-date";
    date.dateTime = day.date;
    date.textContent = dateWithDay.format(new Date(day.date));

    const channels = document.createElement("span");
    channels.className = "missing-channels";
    if (channelId === allChannels.id) {
      channels.textContent = day.total
        ? day.missing.map((channel) => channel.name).join("、")
        : allChannels.name;
    }

    const arrow = document.createElement("span");
    arrow.className = "arrow";
    arrow.setAttribute("aria-hidden", "true");
    button.append(date, channels, arrow);
    button.addEventListener("click", () => {
      const index = days.indexOf(day);
      showDay(index);
      graphButtons[index].focus({ preventScroll: true });
    });
    row.append(button);
    return row;
  }));
}

function svgElement(tag, attrs) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) {
    element.setAttribute(key, value);
  }
  return element;
}

function renderGraph() {
  if (!days.length) return;

  const width = graph.clientWidth;
  const height = graph.clientHeight;
  const left = 34;
  const right = width - 3;
  const top = 24;
  const bottom = height - 31;
  const columnWidth = (right - left) / days.length;
  const largest = Math.max(1, ...days.map((day) => day.total?.sales ?? 0));
  const roughStep = largest / 4;
  const magnitude = 10 ** Math.floor(Math.log10(roughStep));
  const step = ([1, 2, 2.5, 5, 10].find((size) => size * magnitude >= roughStep)) * magnitude;
  const x = (index) => left + (index + 0.5) * columnWidth;
  const y = (sales) => bottom - (sales / (step * 4)) * (bottom - top);
  const svg = svgElement("svg", { viewBox: `0 0 ${width} ${height}`, "aria-hidden": "true" });

  selectionLayer = svgElement("g", {});
  svg.append(selectionLayer);

  for (let index = 0; index <= 4; index += 1) {
    const amount = index * step;
    const lineY = y(amount);
    const tick = svgElement("text", {
      x: left - 9, y: lineY + 4, "text-anchor": "end", class: "tick",
    });
    tick.textContent = number.format(amount / 10000);
    svg.append(tick, svgElement("line", {
      x1: left, y1: lineY, x2: right, y2: lineY,
      class: index === 0 ? "grid-line baseline" : "grid-line",
    }));
  }

  for (let index = 1; index < days.length; index += 1) {
    const previous = days[index - 1];
    const current = days[index];
    if (!previous.total || !current.total) continue;

    const partial = previous.missing.length || current.missing.length;
    svg.append(svgElement("line", {
      x1: x(index - 1), y1: y(previous.total.sales), x2: x(index), y2: y(current.total.sales),
      class: partial ? "series partial-line" : "series",
    }));
  }

  days.forEach((day, index) => {
    if (!day.total) return;

    svg.append(svgElement("rect", {
      x: x(index) - 3.5, y: y(day.total.sales) - 3.5, width: 7, height: 7,
      class: day.missing.length ? "marker partial" : "marker",
    }));
  });

  graphButtons = days.map((day, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = missingClass(day);
    button.style.left = (left + index * columnWidth) + "px";
    button.style.width = columnWidth + "px";
    const label = dailyLabel(day);
    button.setAttribute("aria-label", label);
    button.title = label;

    const text = document.createElement("span");
    text.textContent = shortDate.format(new Date(day.date));
    button.append(text);

    button.addEventListener("click", () => showDay(index));
    button.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;

      event.preventDefault();
      const target = index + (event.key === "ArrowLeft" ? -1 : 1);
      if (graphButtons[target]) {
        showDay(target);
        graphButtons[target].focus();
      }
    });
    return button;
  });

  graphGeometry = { x, y, top, bottom, columnWidth };
  graph.replaceChildren(svg, ...graphButtons);

  const selected = days.findIndex((day) => day.date === selectedDate);
  showDay(selected < 0 ? days.length - 1 : selected);
}

function showDay(index) {
  const day = days[index];
  selectedDate = day.date;
  const { x, y, top, bottom, columnWidth } = graphGeometry;
  const center = x(index);
  selectionLayer.replaceChildren(svgElement("rect", {
    x: center - columnWidth * 0.32, y: top, width: columnWidth * 0.64,
    height: bottom - top,
    class: "selection-band " + (day.missing.length ? "missing" : ""),
  }));

  if (day.total) {
    selectionLayer.append(svgElement("line", {
      x1: center, x2: center, y1: y(day.total.sales), y2: bottom,
      class: "selected-guide",
    }));
  }

  graphButtons.forEach((button, buttonIndex) => {
    button.setAttribute("aria-pressed", String(buttonIndex === index));
    button.querySelector("span").hidden = columnWidth < 30
      && buttonIndex % 2 !== 0 && buttonIndex !== days.length - 1 && buttonIndex !== index;
  });
  const date = get("detail-date");
  date.dateTime = day.date;
  date.textContent = dateWithDay.format(new Date(day.date));
  const status = get("detail-status");
  status.hidden = !day.missing.length;
  status.textContent = day.total ? "一部未集計" : "未集計";
  get("detail-sales").textContent = day.total ? number.format(day.total.sales) + "円" : "—";
  get("detail-orders").textContent = day.total ? number.format(day.total.orders) + "件" : "—";
}

function render() {
  const periodId = readFilter(periodSelect, "period");
  const channelId = readFilter(channelSelect, "channel");
  periodSelect.value = periodId;
  channelSelect.value = channelId;

  const period = fixture.periods.find(({ id }) => id === periodId);
  const inPeriod = (date) => date >= period.start && date <= period.end;
  const periodPoints = fixture.points.filter(({ date }) => inPeriod(date));
  const selectedChannels = channelId === allChannels.id
    ? fixture.channels
    : fixture.channels.filter(({ id }) => id === channelId);
  const channelIds = new Set(selectedChannels.map(({ id }) => id));
  const points = periodPoints.filter(({ channelId: id }) => channelIds.has(id));

  days = fixture.dates.filter(inPeriod).map((date) => {
    const recorded = points.filter((point) => point.date === date);
    return {
      date,
      total: sum(recorded),
      missing: selectedChannels.filter(({ id }) => !recorded.some((point) => point.channelId === id)),
    };
  });

  const total = sum(points);
  showTotal(get("total-sales"), total?.sales, "円");
  showTotal(get("total-orders"), total?.orders, "件");
  renderChannels(periodPoints, channelId);
  renderMissing(channelId);
  renderGraph();
}

fixture.periods.forEach(({ name, id }) => periodSelect.add(new Option(name, id)));
[allChannels, ...fixture.channels].forEach(({ name, id }) => channelSelect.add(new Option(name, id)));
periodSelect.addEventListener("change", writeFilters);
channelSelect.addEventListener("change", writeFilters);
window.addEventListener("hashchange", render);
render();
new ResizeObserver(renderGraph).observe(graph);
