const { channels, dates, points, periods } = window.salesFixture;
const periodSelect = document.querySelector('#period');
const channelSelect = document.querySelector('#channel');
const chart = document.querySelector('#chart');
const canvas = document.querySelector('#plot');
const plot = canvas.getContext('2d');
const dayControls = document.querySelector('#day-controls');
const dayDetail = document.querySelector('#day-detail');
const number = new Intl.NumberFormat('ja-JP');
const colors = getComputedStyle(document.documentElement);

let chartDays = [];
let selectedDay = null;
let visibleDay = null;

function formatDate(date, separator = '/') {
  const [, month, day] = date.split('-').map(Number);
  return separator === '/' ? `${month}/${day}` : `${month}月${day}日`;
}

function totals(records) {
  if (!records.length) return null;
  return records.reduce((sum, record) => ({
    sales: sum.sales + record.sales,
    orders: sum.orders + record.orders,
  }), { sales: 0, orders: 0 });
}

function amount(value, unit) {
  return value == null ? '未集計' : `${number.format(value)}${unit}`;
}

function addOptions(select, entries) {
  select.replaceChildren(...entries.map(({ id, name }) => new Option(name, id)));
}

function readFilters() {
  const state = new URLSearchParams(location.hash.slice(1));
  const period = periods.find(entry => entry.id === state.get('period')) || periods[0];
  const channel = channels.find(entry => entry.id === state.get('channel'));
  periodSelect.value = period.id;
  channelSelect.value = channel?.id || 'all';
  render();
}

function updateFilters() {
  const state = new URLSearchParams({
    period: periodSelect.value,
    channel: channelSelect.value,
  });

  const hash = `#${state}`;
  if (location.hash === hash) return;
  history.pushState(null, '', hash);
  render();
}

function render() {
  selectedDay = null;
  visibleDay = null;
  dayDetail.hidden = true;

  const period = periods.find(entry => entry.id === periodSelect.value);
  const selectedChannels = channels.filter(channel =>
    channelSelect.value === 'all' || channel.id === channelSelect.value
  );
  const periodPoints = points.filter(point => point.date >= period.start && point.date <= period.end);
  const selectedPoints = periodPoints.filter(point =>
    selectedChannels.some(channel => channel.id === point.channelId)
  );

  const periodTotal = totals(selectedPoints);
  document.querySelector('#total-sales').innerHTML = metric(periodTotal?.sales, '円');
  document.querySelector('#total-orders').innerHTML = metric(periodTotal?.orders, '件');

  chartDays = dates.filter(date => date >= period.start && date <= period.end).map(date => {
    const dayPoints = selectedPoints.filter(point => point.date === date);
    const missing = selectedChannels.filter(channel =>
      !dayPoints.some(point => point.channelId === channel.id)
    );
    return { date, total: totals(dayPoints), missing, allMissing: !dayPoints.length };
  });

  dayControls.replaceChildren(...chartDays.map(makeDayControl));
  renderComparison(periodPoints);
  renderExceptions();
  drawChart();
}

function metric(value, unit) {
  return value == null ? '未集計' : `${number.format(value)}<span class="unit">${unit}</span>`;
}

function renderComparison(periodPoints) {
  const channelTotals = channels.map(channel => ({
    ...channel,
    total: totals(periodPoints.filter(point => point.channelId === channel.id)),
  })).sort((first, second) => (second.total?.sales ?? -1) - (first.total?.sales ?? -1));

  const maximum = Math.max(...channelTotals.map(channel => channel.total?.sales ?? 0), 1);
  document.querySelector('#channel-results').replaceChildren(...channelTotals.map(channel => {
    const row = document.createElement('li');
    row.className = 'channel-result';

    const name = document.createElement('span');
    name.textContent = channel.name;
    const sales = document.createElement('span');
    sales.className = 'sales';
    sales.textContent = amount(channel.total?.sales, '円');
    const orders = document.createElement('span');
    orders.textContent = channel.total ? amount(channel.total.orders, '件') : '—';

    row.append(name, sales, orders);
    if (channel.total) {
      const bar = document.createElement('div');
      bar.className = 'bar';
      bar.setAttribute('aria-hidden', 'true');
      bar.style.setProperty('--share', `${100 * channel.total.sales / maximum}%`);
      bar.append(document.createElement('span'));
      row.append(bar);
    }
    return row;
  }));
}

function renderExceptions() {
  const exceptions = chartDays.filter(day => day.missing.length);
  document.querySelector('#exceptions').hidden = !exceptions.length;
  document.querySelector('#exception-days').replaceChildren(...exceptions.map(day => {
    const row = document.createElement('div');
    row.className = 'exception-day';
    const date = document.createElement('dt');
    date.textContent = formatDate(day.date, 'ja');
    const description = document.createElement('dd');
    description.textContent = missingDescription(day);
    row.append(date, description);
    return row;
  }));
}

function missingDescription(day) {
  if (day.allMissing && channelSelect.value === 'all') return '全チャネル';
  return day.missing.map(channel => channel.name).join('、');
}

function detailLines(day) {
  if (day.allMissing) return [`未集計　${missingDescription(day)}`];
  const values = [
    `売上　${amount(day.total.sales, '円')}`,
    `注文件数　${amount(day.total.orders, '件')}`,
  ];
  if (day.missing.length) values.push(`未集計　${missingDescription(day)}`);
  return values;
}

function makeDayControl(day, index) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'day-control';
  button.classList.toggle('is-missing', day.allMissing);
  button.classList.toggle('is-partial', !day.allMissing && day.missing.length > 0);
  button.textContent = formatDate(day.date);
  button.setAttribute('aria-label', [formatDate(day.date, 'ja'), ...detailLines(day)].join('、'));
  button.setAttribute('aria-pressed', 'false');

  button.addEventListener('pointerenter', () => showDay(index));
  button.addEventListener('pointerleave', () => {
    if (document.activeElement !== button) showDay(selectedDay);
  });
  button.addEventListener('focus', () => showDay(index));
  button.addEventListener('blur', () => showDay(selectedDay));
  button.addEventListener('click', () => {
    selectedDay = selectedDay === index ? null : index;
    for (const [position, control] of Array.from(dayControls.children).entries()) {
      control.setAttribute('aria-pressed', String(position === selectedDay));
    }
    showDay(index);
  });
  button.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      selectedDay = null;
      for (const control of dayControls.children) control.setAttribute('aria-pressed', 'false');
      showDay(null);
    }

    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      const sibling = event.key === 'ArrowRight' ? button.nextElementSibling : button.previousElementSibling;
      sibling?.focus();
    }
  });
  return button;
}

function showDay(index) {
  visibleDay = index;
  dayDetail.hidden = index === null;
  if (index !== null) {
    const day = chartDays[index];
    const heading = document.createElement('strong');
    heading.textContent = formatDate(day.date, 'ja');
    const lines = detailLines(day).map(line => {
      const detail = document.createElement('p');
      detail.textContent = line;
      detail.classList.toggle('note', line.startsWith('未集計'));
      return detail;
    });
    dayDetail.replaceChildren(heading, ...lines);
  }
  drawChart();
}

function drawChart() {
  if (!chartDays.length) return;

  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const pixelRatio = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * pixelRatio);
  canvas.height = Math.round(height * pixelRatio);
  plot.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);

  const left = dayControls.offsetLeft;
  const chartWidth = dayControls.clientWidth;
  const columnWidth = chartWidth / chartDays.length;
  const x = index => left + columnWidth * (index + .5);
  const top = 7;
  const bottom = height - 29;
  const peak = Math.max(0, ...chartDays.map(day => day.total?.sales ?? 0));
  const tick = [10000, 25000, 50000, 100000, 200000, 500000, 1000000]
    .find(value => value * 4 >= peak) || Math.ceil(peak / 4000000) * 1000000;
  const y = value => bottom - value / (tick * 4) * (bottom - top);

  const color = name => colors.getPropertyValue(name).trim();
  chartDays.forEach((day, index) => {
    if (!day.allMissing && visibleDay !== index) return;
    plot.fillStyle = color(day.missing.length ? '--warning-soft' : '--accent-soft');
    plot.fillRect(x(index) - columnWidth * .27, top, columnWidth * .54, bottom - top);
  });

  plot.font = '11px -apple-system, sans-serif';
  plot.textAlign = 'right';
  plot.textBaseline = 'middle';
  for (let step = 0; step <= 4; step++) {
    const value = step * tick;
    const lineY = y(value);
    plot.fillStyle = color('--muted');
    plot.fillText(number.format(value / 10000), left - 7, lineY);
    plot.strokeStyle = color(step === 0 ? '--border' : '--line');
    plot.lineWidth = 1;
    plot.beginPath();
    plot.moveTo(left, lineY);
    plot.lineTo(left + chartWidth, lineY);
    plot.stroke();
  }

  plot.strokeStyle = color('--accent');
  plot.lineWidth = 2.5;
  plot.beginPath();
  chartDays.forEach((day, index) => {
    const previous = chartDays[index - 1];
    if (!previous || previous.missing.length || day.missing.length) return;
    plot.moveTo(x(index - 1), y(previous.total.sales));
    plot.lineTo(x(index), y(day.total.sales));
  });
  plot.stroke();

  chartDays.forEach((day, index) => {
    if (!day.total) return;
    const size = visibleDay === index ? 9 : 7;
    const markerX = x(index) - size / 2;
    const markerY = y(day.total.sales) - size / 2;
    plot.fillStyle = color(day.missing.length ? '--warning-soft' : '--accent');
    plot.fillRect(markerX, markerY, size, size);
    if (day.missing.length) {
      plot.lineWidth = 1.5;
      plot.strokeStyle = color('--warning');
      plot.strokeRect(markerX, markerY, size, size);
    }
  });

  if (visibleDay !== null) {
    const center = x(visibleDay);
    const leftOfDay = center + dayDetail.offsetWidth + 15 > width;
    const detailX = leftOfDay ? center - dayDetail.offsetWidth - 13 : center + 13;
    dayDetail.style.setProperty('--detail-left', `${Math.max(0, detailX)}px`);
  }
}

addOptions(periodSelect, periods);
addOptions(channelSelect, [{ id: 'all', name: '全チャネル' }, ...channels]);
periodSelect.addEventListener('change', updateFilters);
channelSelect.addEventListener('change', updateFilters);
window.addEventListener('popstate', readFilters);
new ResizeObserver(drawChart).observe(chart);
readFilters();
