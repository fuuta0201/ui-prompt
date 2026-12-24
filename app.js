"use strict";

const { today, weeks, stores, staff, requirements, timeOff, shifts: baseShifts } = window.shiftFixture;
const storageKey = "shift-adjustment-view-2";
const otherSlot = { id: "other", name: "時間帯外", start: "13:00", end: "16:00" };
const dayFormat = new Intl.DateTimeFormat("ja-JP", { timeZone: "UTC", weekday: "short" });
const dateFormat = new Intl.DateTimeFormat("ja-JP", { timeZone: "UTC", month: "long", day: "numeric", weekday: "short" });
const staffById = new Map(staff.map(person => [person.id, person]));
const storeById = new Map(stores.map(store => [store.id, store]));
const element = id => document.getElementById(id);
const controls = {
  store: element("store"),
  week: element("week"),
  schedule: element("schedule"),
  date: element("selected-date"),
  form: element("shift-form"),
  staff: element("staff"),
  start: element("start"),
  end: element("end"),
  preview: element("preview"),
  save: element("save"),
  status: element("status"),
  previous: element("previous-week"),
  next: element("next-week"),
  today: element("today-week")
};
let additions = readAdditions();
let selection;

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function formatTime(entry) {
  return `${entry.start}–${entry.end}`;
}

function addDays(day, offset) {
  const date = new Date(day);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function weekDays(week) {
  return Array.from({ length: 7 }, (_, index) => addDays(week, index));
}

function weekLabel(week) {
  const last = addDays(week, 6);
  return `${week.slice(0, 4)}年 ${shortDate(week)}〜${shortDate(last)}`;
}

function shortDate(day) {
  return `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`;
}

function readAdditions() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey)) ?? [];
    return Array.isArray(saved) ? saved.filter(shift =>
      shift && typeof shift.id === "string" && staffById.has(shift.staffId) &&
      storeById.has(shift.storeId) && weeks.some(week => weekDays(week).includes(shift.date)) &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(shift.start) &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(shift.end) && shift.start < shift.end
    ) : [];
  } catch {
    return [];
  }
}

function allShifts() {
  return [...baseShifts, ...additions];
}

function overlaps(left, right) {
  return left.start < right.end && right.start < left.end;
}

function conflictsFor(entry, shifts) {
  return {
    shifts: shifts.filter(shift => shift.id !== entry.id && shift.date === entry.date &&
      shift.staffId === entry.staffId && overlaps(entry, shift)),
    timeOff: timeOff.filter(leave => leave.date === entry.date &&
      leave.staffId === entry.staffId && overlaps(entry, leave))
  };
}

function conflictLabels(conflicts) {
  return [
    ...conflicts.shifts.map(shift => `勤務重複 ${storeById.get(shift.storeId).name} ${formatTime(shift)}`),
    ...conflicts.timeOff.map(leave => `休暇重複 ${formatTime(leave)}`)
  ];
}

function assignedTo(shifts, storeId, date, slot) {
  const day = shifts.filter(shift => shift.date === date && shift.storeId === storeId);
  if (slot.id === otherSlot.id) {
    return day.filter(shift => !requirements.some(requirement => overlaps(shift, requirement)));
  }
  return day.filter(shift => overlaps(shift, slot));
}

function headcount(shifts, storeId, date, slot) {
  const staffAssignments = new Map();
  for (const shift of assignedTo(shifts, storeId, date, slot)) {
    const clipped = {
      ...shift,
      start: shift.start > slot.start ? shift.start : slot.start,
      end: shift.end < slot.end ? shift.end : slot.end
    };
    const conflicts = conflictsFor(clipped, shifts);
    if (conflicts.shifts.length || conflicts.timeOff.length) continue;

    const intervals = staffAssignments.get(shift.staffId) ?? [];
    intervals.push(clipped);
    staffAssignments.set(shift.staffId, intervals);
  }

  let count = 0;
  for (const intervals of staffAssignments.values()) {
    intervals.sort((left, right) => left.start.localeCompare(right.start));
    let through = slot.start;
    for (const entry of intervals) {
      if (entry.start > through) break;
      if (entry.end > through) through = entry.end;
    }
    if (through >= slot.end) count += 1;
  }
  return count;
}

function getSlots(storeId, week, shifts) {
  const hasOther = weekDays(week).some(date => assignedTo(shifts, storeId, date, otherSlot).length);
  return hasOther ? [...requirements, otherSlot] : requirements;
}

function chooseSelection(storeId, week, date, slotId) {
  const shifts = allShifts();
  const days = weekDays(week);
  const slots = getSlots(storeId, week, shifts);
  if (days.includes(date) && slots.some(slot => slot.id === slotId)) {
    return { storeId, week, date, slotId };
  }

  const orderedDays = days.includes(today) ? [today, ...days.filter(day => day !== today)] : days;
  for (const day of orderedDays) {
    const shortage = requirements.find(slot => headcount(shifts, storeId, day, slot) < slot.required);
    if (shortage) return { storeId, week, date: day, slotId: shortage.id };
  }
  return { storeId, week, date: orderedDays[0], slotId: requirements[0].id };
}

function writeRoute(replace = false) {
  const { storeId, week, date, slotId } = selection;
  const hash = "#" + new URLSearchParams({ store: storeId, week, date, slot: slotId });
  if (location.hash === hash) return;
  if (replace) history.replaceState(null, "", hash);
  else history.pushState(null, "", hash);
}

function readRoute() {
  const route = new URLSearchParams(location.hash.slice(1));
  const store = route.get("store");
  const week = route.get("week");
  selection = chooseSelection(
    storeById.has(store) ? store : stores[0].id,
    weeks.includes(week) ? week : weeks[0],
    route.get("date"),
    route.get("slot")
  );
  writeRoute(true);
  refresh();
}

function navigate(store, week, date, slot) {
  const next = chooseSelection(store, week, date, slot);
  if (Object.keys(next).every(key => next[key] === selection[key])) return;
  selection = next;
  writeRoute();
  refresh();
}

function setStatus(message = "", error = false) {
  controls.status.textContent = message;
  controls.status.classList.toggle("error", error);
}

function refresh() {
  const { storeId, week, date, slotId } = selection;
  controls.store.value = storeId;
  controls.week.value = week;
  controls.previous.disabled = week === weeks[0];
  controls.next.disabled = week === weeks.at(-1);
  controls.today.disabled = weekDays(week).includes(today);

  const slot = [...requirements, otherSlot].find(entry => entry.id === slotId);
  controls.date.textContent = dateFormat.format(new Date(date));
  controls.start.value = slot.start;
  controls.end.value = slot.end;
  controls.staff.value = "";
  setStatus();
  renderSchedule();
  updateForm();
}

function renderPerson(shift, slot, shifts) {
  const name = escapeHtml(staffById.get(shift.staffId).name);
  const conflicts = conflictsFor(shift, shifts);
  const kinds = [
    conflicts.shifts.length ? "勤務重複" : "",
    conflicts.timeOff.length ? "休暇重複" : ""
  ].filter(Boolean);
  const details = slot.id === otherSlot.id || shift.start !== slot.start || shift.end !== slot.end
    ? `<span class="person-detail">${formatTime(shift)}</span>` : "";
  const issue = kinds.length
    ? `<span class="issue" title="${escapeHtml(conflictLabels(conflicts).join("\n"))}">${kinds.join("、")}</span>` : "";
  return `<span class="person">${name}${details}${issue}</span>`;
}

function renderCell(date, slot, shifts) {
  const { storeId } = selection;
  const active = selection.date === date && selection.slotId === slot.id;
  const entries = assignedTo(shifts, storeId, date, slot);
  const outsideRequirements = slot.id === otherSlot.id;
  const assigned = outsideRequirements ? 0 : headcount(shifts, storeId, date, slot);
  const count = outsideRequirements ? "" : `<span class="headcount">${assigned} / ${slot.required} <span class="unit">人</span></span>`;
  const shortage = !outsideRequirements && assigned < slot.required;
  const label = `${shortDate(date)} ${slot.name}にシフトを追加`;
  const limit = 3;
  return `<td class="${shortage ? "has-shortage" : ""}">
    <button class="slot ${outsideRequirements ? "extra-slot" : ""}" type="button" data-date="${date}"
      data-slot="${slot.id}" aria-labelledby="label-${date}-${slot.id}" aria-pressed="${active}">
      <span class="slot-top">
        ${count}<span class="slot-plus" title="${label}" aria-hidden="true">+</span>
        <span class="sr-only" id="label-${date}-${slot.id}">${label}${shortage ? "、欠員あり" : ""}</span>
      </span>
      ${outsideRequirements ? "" : `<span class="slot-status">${shortage ? '<span class="issue">欠員</span>' : ""}</span>`}
      <span class="staff-list">${entries.slice(0, limit).map(shift => renderPerson(shift, slot, shifts)).join("")}</span>
    </button>
    ${entries.length > limit ? `<details class="more">
      <summary>もっと見る</summary>
      <div class="staff-list">${entries.slice(limit).map(shift => renderPerson(shift, slot, shifts)).join("")}</div>
    </details>` : ""}
  </td>`;
}

function renderSchedule() {
  const { storeId, week } = selection;
  const days = weekDays(week);
  const shifts = allShifts();
  const slots = getSlots(storeId, week, shifts);
  controls.schedule.innerHTML = `
    <thead><tr>
      <th scope="col">時間帯</th>
      ${days.map(day => `<th scope="col"${day === today ? ' class="today"' : ""}>
        <span class="day"><span class="date-number">${shortDate(day)}</span>
        <span class="weekday">${dayFormat.format(new Date(day))}</span></span>
        ${day === today ? '<span class="today-label">今日</span>' : ""}
      </th>`).join("")}
    </tr></thead>
    <tbody>
      ${slots.map(slot => `<tr>
        <th scope="row">
          <span class="slot-name">${slot.name}</span>
          ${slot.required ? `<span class="slot-time">${formatTime(slot)}</span>` : ""}
        </th>
        ${days.map(day => renderCell(day, slot, shifts)).join("")}
      </tr>`).join("")}
    </tbody>`;
}

function draftFor(staffId = controls.staff.value) {
  const { storeId, date } = selection;
  return { storeId, date, staffId, start: controls.start.value, end: controls.end.value };
}

function validTime(entry) {
  return Boolean(entry.start && entry.end && entry.start < entry.end);
}

function renderOptions(draft, shifts) {
  controls.staff.innerHTML = '<option value="">担当者を選択</option>' + stores.map(store => {
    const people = staff.filter(person => person.homeStoreId === store.id);
    return `<optgroup label="${escapeHtml(store.name)}">${people.map(person => {
      const conflicts = validTime(draft) ? conflictsFor({ ...draft, staffId: person.id }, shifts) : null;
      const labels = conflicts ? [
        ...new Set(conflicts.shifts.map(shift => `${storeById.get(shift.storeId).name}と勤務重複`)),
        ...(conflicts.timeOff.length ? ["休暇重複"] : [])
      ] : [];
      const label = labels.length ? `${person.name}（${labels.join("、")}）` : person.name;
      return `<option value="${person.id}">${escapeHtml(label)}</option>`;
    }).join("")}</optgroup>`;
  }).join("");
  controls.staff.value = draft.staffId;
}

function renderImpact(draft, shifts, conflicting) {
  const eligibleSlots = requirements.filter(slot => overlaps(draft, slot));
  const nextShifts = conflicting ? shifts : [...shifts, draft];
  if (!eligibleSlots.length) {
    return '<div class="preview">必要人数が設定された時間帯への影響はありません</div>';
  }

  return `<div class="preview">
    <p class="preview-heading">保存前後の担当人数</p>
    ${eligibleSlots.map(slot => {
      const before = headcount(shifts, draft.storeId, draft.date, slot);
      const after = headcount(nextShifts, draft.storeId, draft.date, slot);
      return `<div class="preview-row"><span>${slot.name}</span>
        <span class="preview-count">${before} → <strong>${after}</strong> / ${slot.required}人</span></div>`;
    }).join("")}
  </div>`;
}

function updateForm(refreshOptions = true) {
  const draft = draftFor();
  const shifts = allShifts();
  const timeIsValid = validTime(draft);
  if (refreshOptions) renderOptions(draft, shifts);

  controls.save.disabled = true;
  if (!timeIsValid) {
    controls.preview.innerHTML = '<div class="notice">終了は開始より後にしてください</div>';
    return;
  }
  if (!draft.staffId) {
    controls.preview.replaceChildren();
    return;
  }
  const labels = conflictLabels(conflictsFor(draft, shifts));
  const notice = labels.length
    ? `<div class="notice">${labels.map(label => `<span>${escapeHtml(label)}</span>`).join("")}</div>` : "";
  controls.preview.innerHTML = notice + renderImpact(draft, shifts, labels.length > 0);
  controls.save.disabled = labels.length > 0;
}

controls.store.innerHTML = stores.map(store => `<option value="${store.id}">${escapeHtml(store.name)}</option>`).join("");
controls.week.innerHTML = weeks.map(week => `<option value="${week}">${weekLabel(week)}</option>`).join("");
controls.store.addEventListener("change", () => navigate(controls.store.value, selection.week));
controls.week.addEventListener("change", () => navigate(selection.storeId, controls.week.value));
controls.previous.addEventListener("click", () => navigate(selection.storeId, weeks[weeks.indexOf(selection.week) - 1]));
controls.next.addEventListener("click", () => navigate(selection.storeId, weeks[weeks.indexOf(selection.week) + 1]));
controls.today.addEventListener("click", () => navigate(selection.storeId, weeks.find(week => weekDays(week).includes(today))));
controls.schedule.addEventListener("click", event => {
  const slot = event.target.closest("button[data-slot]");
  if (!slot) return;
  navigate(selection.storeId, selection.week, slot.dataset.date, slot.dataset.slot);
  controls.staff.focus({ preventScroll: true });
  controls.staff.scrollIntoView({ block: "nearest" });
});
for (const input of [controls.start, controls.end, controls.staff]) {
  input.addEventListener("input", () => {
    setStatus();
    updateForm(input !== controls.staff);
  });
}
controls.form.addEventListener("submit", event => {
  event.preventDefault();
  const shift = draftFor();
  if (!validTime(shift) || !staffById.has(shift.staffId)) return;
  additions = readAdditions();
  const conflicts = conflictsFor(shift, allShifts());
  if (conflicts.shifts.length || conflicts.timeOff.length) {
    renderSchedule();
    updateForm();
    return;
  }
  const next = [...additions, { ...shift, id: `added-${crypto.randomUUID()}` }];
  try {
    localStorage.setItem(storageKey, JSON.stringify(next));
  } catch {
    setStatus("保存できませんでした。", true);
    return;
  }
  additions = next;
  controls.staff.value = "";
  renderSchedule();
  updateForm();
  setStatus("シフトを保存しました");
  controls.staff.focus();
});
window.addEventListener("popstate", readRoute);
window.addEventListener("hashchange", readRoute);
window.addEventListener("storage", event => {
  if (event.key !== storageKey && event.key !== null) return;
  additions = readAdditions();
  renderSchedule();
  updateForm();
});

readRoute();
