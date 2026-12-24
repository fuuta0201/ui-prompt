"use strict";

const fixture = window.shiftFixture;
const storageKey = "store-shift-adjustments-v1";
const storeNames = new Map(fixture.stores.map(store => [store.id, store.name]));
const staffNames = new Map(fixture.staff.map(person => [person.id, person.name]));
const get = id => document.getElementById(id);
const storePicker = get("store");
const staffPicker = get("staff");
const startField = get("start");
const endField = get("end");
const saveButton = get("save");
const roster = get("roster");
const preview = get("preview");
const feedback = get("feedback");
const weekday = new Intl.DateTimeFormat("ja-JP", { weekday: "short", timeZone: "UTC" });
const validTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

const openIcon = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 4 4 4-4 4"/></svg>';
const addIcon = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>';

function dayAt(date, offset) {
  const day = new Date(date + "T00:00:00Z");
  day.setUTCDate(day.getUTCDate() + offset);
  return day.toISOString().slice(0, 10);
}

function daysFor(week) {
  return Array.from({ length: 7 }, (_, index) => dayAt(week, index));
}

function shortDate(date) {
  return Number(date.slice(5, 7)) + "/" + Number(date.slice(8));
}

function dayName(date) {
  return weekday.format(new Date(date + "T00:00:00Z"));
}

function period(shift) {
  return shift.start + "–" + shift.end;
}

function timesOverlap(first, second) {
  return first.start < second.end && second.start < first.end;
}

function hasValidTimes(start, end) {
  return validTime.test(start) && validTime.test(end) && start < end;
}

function readSavedShifts() {
  const saved = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
  const days = fixture.weeks.flatMap(daysFor);
  return Array.isArray(saved) ? saved.filter(shift =>
    shift && typeof shift.id === "string" && storeNames.has(shift.storeId) &&
    staffNames.has(shift.staffId) && days.includes(shift.date) &&
    hasValidTimes(shift.start, shift.end)) : [];
}

function combined(saved) {
  return [...fixture.shifts, ...saved];
}

function getConflicts(candidate, shifts) {
  return {
    shifts: shifts.filter(shift =>
      shift.id !== candidate.id && shift.staffId === candidate.staffId &&
      shift.date === candidate.date && timesOverlap(shift, candidate)),
    timeOff: fixture.timeOff.filter(leave =>
      leave.staffId === candidate.staffId && leave.date === candidate.date &&
      timesOverlap(leave, candidate))
  };
}

function completeCoverage(ranges, requirement) {
  let through = requirement.start;
  for (const range of ranges.sort((a, b) => a.start.localeCompare(b.start))) {
    if (range.start > through) break;
    if (range.end > through) through = range.end;
    if (through >= requirement.end) return true;
  }
  return false;
}

function coverageAt(store, date, requirement, shifts) {
  return fixture.staff.filter(person => {
    const assigned = shifts.filter(shift => shift.date === date && shift.staffId === person.id);
    const workingHere = assigned.filter(shift => shift.storeId === store);
    if (!completeCoverage(workingHere, requirement)) return false;

    const away = assigned.filter(shift => shift.storeId !== store);
    const leave = fixture.timeOff.filter(entry => entry.date === date && entry.staffId === person.id);
    return ![...away, ...leave].some(entry => timesOverlap(entry, requirement));
  }).length;
}

function viewFromUrl() {
  const params = new URLSearchParams(location.hash.slice(1));
  const store = storeNames.has(params.get("store")) ? params.get("store") : fixture.stores[0].id;
  const week = fixture.weeks.includes(params.get("week")) ? params.get("week") : fixture.weeks[0];
  return { store, week };
}

let { store, week } = viewFromUrl();
let savedShifts;
try {
  savedShifts = readSavedShifts();
} catch {
  savedShifts = [];
}
let allShifts = combined(savedShifts);
let selection;
const expandedDates = new Set();

function defaultSelection() {
  const days = daysFor(week);
  const ordered = [...days.filter(date => date >= fixture.today), ...days.filter(date => date < fixture.today)];
  for (const date of ordered) {
    for (const requirement of fixture.requirements) {
      if (coverageAt(store, date, requirement, allShifts) < requirement.required) {
        return { date, requirement };
      }
    }
  }
  return { date: ordered[0], requirement: fixture.requirements[0] };
}

function saveViewInUrl() {
  const hash = new URLSearchParams({ store, week }).toString();
  history.replaceState(null, "", "#" + hash);
}

function describeAlerts(conflicts) {
  const labels = [];
  if (conflicts.shifts.length) labels.push("勤務重複");
  if (conflicts.timeOff.length) labels.push("休暇重複");
  return labels;
}

function describeConflicts(conflicts) {
  return [
    ...conflicts.shifts.map(shift => storeNames.get(shift.storeId) + " " + period(shift)),
    ...conflicts.timeOff.map(entry => "休暇 " + period(entry))
  ];
}

function renderShift(shift) {
  const person = staffNames.get(shift.staffId);
  const conflicts = getConflicts(shift, allShifts);
  const labels = describeAlerts(conflicts);
  if (!labels.length) return '<li class="shift-person">' + person + '</li>';

  return '<li class="shift-person"><details class="conflict"><summary>' + person +
    '<span class="conflict-tag">' + labels.join("・") + '</span></summary>' +
    describeConflicts(conflicts).map(text => '<p>' + text + '</p>').join("") +
    '</details></li>';
}

function renderDailyShifts(date) {
  const shifts = allShifts.filter(shift => shift.date === date && shift.storeId === store);
  const groups = Map.groupBy(shifts, shift => shift.start + "–" + shift.end);
  const visible = [...groups].sort(([a], [b]) => a.localeCompare(b));
  const expanded = expandedDates.has(date);
  const limit = 4;
  const sections = (expanded ? visible : visible.slice(0, limit)).map(([time, group]) =>
    '<div class="shift-group"><span class="shift-time">' + time +
    '</span><ul class="shift-list">' + group.map(renderShift).join("") + '</ul></div>');
  if (visible.length > limit) {
    sections.push('<button type="button" class="more-shifts" data-more="' + date +
      '" aria-expanded="' + expanded + '">' + (expanded ? "閉じる" : "もっと見る") + '</button>');
  }
  return '<td class="roster-cell">' + sections.join("") + '</td>';
}

function renderCoverage(date, requirement) {
  const actual = coverageAt(store, date, requirement, allShifts);
  const short = actual < requirement.required;
  const selected = date === selection.date && requirement === selection.requirement;
  const scope = shortDate(date) + " " + dayName(date) + " " + requirement.name + " ";
  const ariaLabel = scope + "勤務 " + actual + "人、必要 " + requirement.required + "人" + (short ? "、欠員" : "");
  return '<td class="coverage-cell"><button type="button" class="coverage" data-date="' + date +
    '" data-requirement="' + requirement.id + '" data-short="' + short + '" aria-pressed="' + selected +
    '" aria-label="' + ariaLabel + '" title="この時間帯にシフトを追加"><span><span class="coverage-count">' +
    actual + ' / ' + requirement.required + '人</span>' + (short ? '<span class="coverage-status">欠員</span>' : '') +
    '</span>' + (short ? addIcon : openIcon) + '</button></td>';
}

function renderBoard() {
  const days = daysFor(week);
  const year = week.slice(0, 4);
  get("week-title").textContent = year + "年 " + shortDate(week) + "〜" + shortDate(days.at(-1));
  const index = fixture.weeks.indexOf(week);
  get("previous-week").disabled = index === 0;
  get("next-week").disabled = index === fixture.weeks.length - 1;
  get("current-week").disabled = days.includes(fixture.today);

  const columns = days.map(date => {
    const today = date === fixture.today;
    return '<th scope="col"' + (today ? ' class="today" aria-current="date"' : '') +
      '><span class="date-wrapper"><span class="date-heading">' + shortDate(date) +
      '<span class="weekday">' + dayName(date) + '</span></span>' +
      (today ? '<span class="today-label">今日</span>' : '') + '</span></th>';
  });
  const requirements = fixture.requirements.map(requirement =>
    '<tr><th scope="row" class="axis">' + requirement.name +
    '<span class="axis-time">' + period(requirement) + '</span></th>' +
    days.map(date => renderCoverage(date, requirement)).join("") + '</tr>');

  roster.innerHTML = '<colgroup><col class="axis-col">' + '<col>'.repeat(days.length) +
    '</colgroup><thead><tr><th scope="col">時間帯</th>' + columns.join("") + '</tr></thead><tbody>' +
    requirements.join("") + '<tr><th scope="row" class="axis roster-heading">勤務</th>' +
    days.map(renderDailyShifts).join("") + '</tr></tbody>';
}

function formShift() {
  return {
    storeId: store,
    date: selection.date,
    staffId: staffPicker.value,
    start: startField.value,
    end: endField.value
  };
}

function renderOptions() {
  const candidate = formShift();
  const previous = staffPicker.value;
  const valid = hasValidTimes(candidate.start, candidate.end);
  staffPicker.replaceChildren(new Option("担当者を選択", ""));

  const groups = new Map();
  for (const [key, label] of [
    ["local", "この店舗"],
    ["visiting", "他店舗"],
    ["busy", "重複あり"]
  ]) {
    const group = document.createElement("optgroup");
    group.label = label;
    groups.set(key, group);
  }

  for (const person of fixture.staff) {
    const labels = valid ? describeAlerts(getConflicts({ ...candidate, staffId: person.id }, allShifts)) : [];
    const isLocal = person.homeStoreId === store;
    const group = labels.length ? "busy" : isLocal ? "local" : "visiting";
    const name = person.name + (group !== "local" ? "（" + storeNames.get(person.homeStoreId) + "）" : "");
    const status = labels.length ? " " + labels.join("・") : "";
    groups.get(group).append(new Option(name + status, person.id));
  }

  for (const group of groups.values()) {
    if (group.childElementCount) staffPicker.append(group);
  }
  staffPicker.value = previous;
  staffPicker.disabled = !valid;
}

function renderPreview() {
  const candidate = formShift();
  const valid = hasValidTimes(candidate.start, candidate.end);
  const chosen = Boolean(candidate.staffId);
  saveButton.disabled = true;

  if (!valid) {
    preview.innerHTML = '<p class="conflict">終了時刻は開始時刻より後にしてください。</p>';
    return;
  }

  if (!chosen) {
    preview.replaceChildren();
    return;
  }

  const conflicts = getConflicts(candidate, allShifts);
  const labels = describeAlerts(conflicts);
  const canSave = labels.length === 0;
  const simulated = canSave ? [...allShifts, candidate] : allShifts;
  const impact = fixture.requirements.map(requirement => ({
    requirement,
    before: coverageAt(store, candidate.date, requirement, allShifts),
    after: coverageAt(store, candidate.date, requirement, simulated)
  })).filter(row => row.requirement === selection.requirement || timesOverlap(candidate, row.requirement));

  const rows = impact.map(({ requirement, before, after }) =>
    '<tr><th scope="row">' + requirement.name + '</th><td>' + before + '人</td><td>' +
    (canSave ? after + '人' : '—') + '</td><td>' + requirement.required + '人</td></tr>');
  const status = canSave ? '<p class="preview-title">重複なし</p>' :
    '<div class="conflict"><p class="preview-title">' + labels.join("・") + '</p><ul>' +
    describeConflicts(conflicts).map(text => '<li>' + text + '</li>').join("") + '</ul></div>';
  preview.innerHTML = status + '<table aria-label="勤務人数の確認"><thead><tr><th scope="col">時間帯</th>' +
    '<th scope="col">現在</th><th scope="col">追加後</th><th scope="col">必要</th></tr></thead><tbody>' +
    rows.join("") + '</tbody></table>';
  saveButton.disabled = !canSave;
}

function setSelection(date, requirement) {
  selection = { date, requirement };
  get("selected-date").textContent = shortDate(date) + "（" + dayName(date) + "）";
  startField.value = requirement.start;
  endField.value = requirement.end;
  staffPicker.value = "";
  feedback.textContent = "";
  renderOptions();
  renderPreview();
  for (const button of roster.querySelectorAll(".coverage")) {
    button.setAttribute("aria-pressed", button.dataset.date === date && button.dataset.requirement === requirement.id);
  }
}

function changeView(nextStore, nextWeek) {
  store = nextStore;
  week = nextWeek;
  storePicker.value = store;
  expandedDates.clear();
  saveViewInUrl();
  selection = defaultSelection();
  renderBoard();
  setSelection(selection.date, selection.requirement);
}

storePicker.replaceChildren(...fixture.stores.map(entry => new Option(entry.name, entry.id)));
storePicker.addEventListener("change", () => changeView(storePicker.value, week));
get("previous-week").addEventListener("click", () => changeView(store, fixture.weeks[fixture.weeks.indexOf(week) - 1]));
get("next-week").addEventListener("click", () => changeView(store, fixture.weeks[fixture.weeks.indexOf(week) + 1]));
get("current-week").addEventListener("click", () => {
  const current = fixture.weeks.find(entry => daysFor(entry).includes(fixture.today));
  if (current) changeView(store, current);
});
window.addEventListener("hashchange", () => {
  const view = viewFromUrl();
  if (view.store !== store || view.week !== week) changeView(view.store, view.week);
});
window.addEventListener("storage", event => {
  if (event.key !== storageKey && event.key !== null) return;
  try {
    savedShifts = readSavedShifts();
    allShifts = combined(savedShifts);
    renderBoard();
    renderOptions();
    renderPreview();
  } catch {
    feedback.textContent = "保存済みのシフトを読み込めませんでした。";
  }
});

roster.addEventListener("click", event => {
  const coverage = event.target.closest("button[data-date]");
  if (coverage) {
    setSelection(coverage.dataset.date, fixture.requirements.find(item => item.id === coverage.dataset.requirement));
    if (window.matchMedia("(max-width: 1040px)").matches) {
      startField.focus();
    }
  }

  const more = event.target.closest("button[data-more]");
  if (more) {
    const date = more.dataset.more;
    if (expandedDates.has(date)) expandedDates.delete(date);
    else expandedDates.add(date);
    renderBoard();
    roster.querySelector('[data-more="' + date + '"]').focus();
  }
});

for (const field of [startField, endField]) {
  field.addEventListener("input", () => {
    feedback.textContent = "";
    renderOptions();
    renderPreview();
  });
}

staffPicker.addEventListener("change", () => {
  feedback.textContent = "";
  renderPreview();
});

get("shift-form").addEventListener("submit", event => {
  event.preventDefault();
  const candidate = formShift();
  if (!hasValidTimes(candidate.start, candidate.end) || !candidate.staffId) return;
  try {
    savedShifts = readSavedShifts();
    allShifts = combined(savedShifts);
    if (describeAlerts(getConflicts(candidate, allShifts)).length) {
      renderBoard();
      renderOptions();
      renderPreview();
      feedback.textContent = "重複するシフトは保存できません。";
      return;
    }
    const newShift = { ...candidate, id: crypto.randomUUID() };
    const next = [...savedShifts, newShift];
    localStorage.setItem(storageKey, JSON.stringify(next));
    savedShifts = next;
    allShifts = combined(next);
  } catch {
    feedback.textContent = "シフトを保存できませんでした。";
    return;
  }
  renderBoard();
  setSelection(selection.date, selection.requirement);
  feedback.textContent = staffNames.get(candidate.staffId) + "のシフトを保存しました。";
});

changeView(store, week);
