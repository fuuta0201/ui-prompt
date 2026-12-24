"use strict";

const fixture = window.shiftFixture;
const storageKey = "shift-adjustment-v1";
const app = document.querySelector("#app");
const dialog = document.querySelector("#dialog");
const feedback = document.querySelector("#feedback");
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[char]);

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(saved?.shifts) && Array.isArray(saved?.publications)) return saved;
  } catch {
    // The schedule remains available when saved data cannot be read.
  }
  return { shifts: fixture.shifts, publications: fixture.publications };
}

let state = loadState();
let selection = readLocation();
let dialogOpener;
let editing;
let expanded = false;
let storageError = "";

function readLocation() {
  const params = new URLSearchParams(location.hash.slice(1));
  const store = params.get("store");
  const week = params.get("week");
  const chosenWeek = fixture.weeks.includes(week) ? week : fixture.weeks[0];
  const days = weekDays(chosenWeek);
  const day = params.get("day");
  return {
    store: fixture.stores.some(item => item.id === store) ? store : fixture.stores[0].id,
    week: chosenWeek,
    day: days.includes(day) ? day : days.includes(fixture.today) ? fixture.today : days[0],
    view: params.get("view") === "published" ? "published" : "draft"
  };
}

function writeSelection(update, replace = false) {
  selection = { ...selection, ...update };
  const locationHash = "#" + new URLSearchParams(selection).toString();
  if (location.hash !== locationHash) {
    if (replace) history.replaceState(null, "", locationHash);
    else history.pushState(null, "", locationHash);
  }
}

function weekDays(week) {
  return Array.from({ length: 7 }, (_, offset) => {
    const date = new Date(week + "T00:00:00Z");
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0, 10);
  });
}

function monthDay(date) {
  return Number(date.slice(5, 7)) + "/" + Number(date.slice(8));
}

function weekday(date) {
  return "日月火水木金土"[new Date(date + "T00:00:00Z").getUTCDay()];
}

function dateLabel(date) {
  return monthDay(date) + "（" + weekday(date) + "）";
}

function weekLabel(week) {
  return week.slice(0, 4) + "年 " + monthDay(week) + "〜" + monthDay(weekDays(week)[6]);
}

function storeName(id) {
  return fixture.stores.find(store => store.id === id).name;
}

function staffName(id) {
  return fixture.staff.find(person => person.id === id).name;
}

function timeLabel(item) {
  return item.start + "〜" + item.end;
}

function sameShift(left, right) {
  return left && right && ["date", "storeId", "staffId", "start", "end"].every(key => left[key] === right[key]);
}

function ordered(shifts) {
  return [...shifts].sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
}

function scopeShifts(shifts, store = selection.store, week = selection.week) {
  const days = weekDays(week);
  return shifts.filter(shift => shift.storeId === store && days.includes(shift.date));
}

function latestPublication() {
  return state.publications.find(publication => publication.storeId === selection.store && publication.weekStart === selection.week);
}

function overlaps(a, b) {
  return a.start < b.end && b.start < a.end;
}

function collisions(shift, shifts) {
  const work = shifts.filter(other =>
    other.id !== shift.id && other.date === shift.date && other.staffId === shift.staffId && overlaps(shift, other)
  );
  const leave = fixture.timeOff.filter(other =>
    other.date === shift.date && other.staffId === shift.staffId && overlaps(shift, other)
  );
  return { work, leave };
}

function coverage(shifts, store, date, period) {
  return new Set(shifts.filter(shift =>
    shift.storeId === store && shift.date === date && shift.start <= period.start && shift.end >= period.end
  ).map(shift => shift.staffId)).size;
}

function issueList(shifts, store, days) {
  const items = [];
  const overlappingPairs = new Set();
  for (const date of days) {
    for (const period of fixture.requirements) {
      const missing = period.required - coverage(shifts, store, date, period);
      if (missing > 0) items.push({
        key: ["vacancy", store, date, period.id].join("/"),
        title: missing + "人不足", detail: timeLabel(period), date, periodId: period.id, missing
      });
    }
    for (const shift of ordered(shifts.filter(item => item.storeId === store && item.date === date))) {
      const { work, leave } = collisions(shift, shifts);
      for (const other of work) {
        const key = "work/" + [shift.id, other.id].sort().join("/");
        if (overlappingPairs.has(key)) continue;
        overlappingPairs.add(key);
        items.push({ key, date, shiftId: shift.id, title: "勤務の重複",
          detail: staffName(shift.staffId) + "、" + storeName(other.storeId) + " " + timeLabel(other) });
      }
      for (const absence of leave) items.push({
        key: "leave/" + shift.id + "/" + timeLabel(absence), date, shiftId: shift.id, title: "休暇との重複",
        detail: staffName(shift.staffId) + "、休暇 " + timeLabel(absence)
      });
    }
  }
  return items;
}

function groupShift(shift) {
  const startingPeriod = fixture.requirements.find(period => shift.start >= period.start && shift.start < period.end);
  return (startingPeriod || fixture.requirements.find(period => overlaps(shift, period)))?.id || "other";
}

function save(next) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(next));
    state = next;
    storageError = "";
    return true;
  } catch {
    storageError = "保存できませんでした。ブラウザでこのページの保存を許可してから、もう一度お試しください。";
    return false;
  }
}

function renderIssue(issue, interactive) {
  const inner = `<span class="issue-date">${dateLabel(issue.date)}</span>
    <span class="issue-title"><span>${escapeHtml(issue.title)}</span></span>
    <span class="issue-detail">${escapeHtml(issue.detail)}</span>`;
  if (!interactive) return `<li class="issue-content">${inner}</li>`;
  return `<li><button class="issue-button" type="button" data-action="${issue.shiftId ? "edit" : "add"}"
    data-date="${issue.date}" data-period="${issue.periodId || ""}" data-id="${issue.shiftId || ""}">${inner}</button></li>`;
}

function renderShift(shift, publication, published) {
  const before = publication?.shifts.find(item => item.id === shift.id);
  const changed = !published && publication && !sameShift(before, shift);
  let flags = [];
  if (!published) {
    const { work, leave } = collisions(shift, state.shifts);
    if (work.length) flags.push("勤務の重複");
    if (leave.length) flags.push("休暇との重複");
  }
  const classes = ["shift", flags.length ? "conflict" : "", changed ? "changed" : ""].join(" ");
  const inner = `<span class="shift-name">${escapeHtml(staffName(shift.staffId))}</span>
    <span class="shift-time">${timeLabel(shift)}</span>
    ${flags.map(flag => `<span class="exception">${flag}</span>`).join("")}
    ${changed ? `<span class="exception">${before ? "変更あり" : "追加"}</span>` : ""}`;
  if (published) return `<div class="${classes}">${inner}</div>`;
  return `<button class="${classes}" type="button" data-action="edit" data-date="${shift.date}" data-id="${shift.id}"
    aria-label="${dateLabel(shift.date)} ${escapeHtml(staffName(shift.staffId))} ${timeLabel(shift)}を編集${flags.length ? " " + flags.join("、") : ""}">
    ${inner}<span class="row-arrow" aria-hidden="true">›</span></button>`;
}

function renderSchedule(shifts, dates, publication, published) {
  const headers = dates.map(date => `<div class="day-head ${date === fixture.today ? "today" : ""}">
    <strong>${monthDay(date)}</strong><span>${weekday(date)}</span>
    ${date === fixture.today ? '<span class="today-label">今日</span>' : ""}
    </div>`).join("");
  const mobileDates = `<nav class="day-nav" aria-label="日付">${dates.map(date => `<button type="button"
    data-action="day" data-date="${date}" aria-label="${dateLabel(date)}${date === fixture.today ? " 今日" : ""}"
    aria-pressed="${selection.day === date}"><small>${date === fixture.today ? "今日" : weekday(date)}</small>${monthDay(date)}</button>`).join("")}</nav>`;
  const other = shifts.some(shift => groupShift(shift) === "other");
  const periods = other ? [...fixture.requirements, { id: "other", name: "時間外" }] : fixture.requirements;
  const cells = periods.map(period => {
    const axis = `<div class="axis"><h2>${escapeHtml(period.name)}</h2>${period.required ?
      `<p>${timeLabel(period)}</p><p class="required" title="時間帯の全体をカバーする担当者の人数">必要 ${period.required}人</p>` : ""}</div>`;
    return axis + dates.map(date => {
      const group = ordered(shifts.filter(shift => shift.date === date && groupShift(shift) === period.id));
      const assigned = period.required ? coverage(shifts, selection.store, date, period) : null;
      const missing = period.required ? Math.max(0, period.required - assigned) : 0;
      let vacancy = "";
      if (missing) {
        const content = `<span>${missing}人不足</span><span class="shift-time">担当 ${assigned}人</span>`;
        vacancy = published ? `<div class="shift vacancy">${content}</div>`
          : `<button type="button" class="shift vacancy" data-action="add" data-date="${date}" data-period="${period.id}"
          aria-label="${dateLabel(date)} ${period.name}の不足分のシフトを追加">${content}<span class="row-arrow" aria-hidden="true">›</span></button>`;
      }
      const allListedCover = period.required && group.every(shift => shift.start <= period.start && shift.end >= period.end);
      const count = assigned !== null && !missing && (!allListedCover || group.length !== assigned)
        ? `<span class="shift-time">担当 ${assigned}人</span>` : "";
      return `<div class="cell ${date === selection.day ? "selected-day" : ""}" role="group" aria-label="${dateLabel(date)} ${period.name}">
        ${group.map(shift => renderShift(shift, publication, published)).join("")}${count}${vacancy}
        ${published || missing || period.id === "other" ? "" : `<button class="add" type="button" data-action="add"
          data-date="${date}" data-period="${period.id}" aria-label="${dateLabel(date)} ${period.name}のシフトを追加">＋ 追加</button>`}</div>`;
    }).join("");
  }).join("");
  return `<section class="schedule" aria-label="週間シフト">${mobileDates}<div class="corner"></div>${headers}${cells}</section>`;
}

function render() {
  const published = selection.view === "published";
  const dates = weekDays(selection.week);
  const draft = scopeShifts(state.shifts);
  const publication = latestPublication();
  const changes = publication ? draft.filter(shift => !sameShift(shift, publication.shifts.find(previous => previous.id === shift.id))).length : 0;
  const issues = published ? [] : issueList(state.shifts, selection.store, dates);
  const shownIssues = expanded ? issues : issues.slice(0, 3);
  const status = publication ? published || !changes ? "公開済み" : "未公開の変更 " + changes + "件" : "未公開";
  const shifts = published ? publication?.shifts : draft;
  const publishControl = !published && (!publication || changes)
    ? '<button type="button" class="button primary" data-action="publish">公開内容を確認</button>' : "";
  app.innerHTML = `<div class="toolbar">
    <div class="filters">
      <div class="field"><label for="store">店舗</label><select id="store">${fixture.stores.map(store =>
        `<option value="${store.id}" ${store.id === selection.store ? "selected" : ""}>${escapeHtml(store.name)}</option>`).join("")}</select></div>
      <div class="field"><label for="week">週</label><select id="week">${fixture.weeks.map(week =>
        `<option value="${week}" ${week === selection.week ? "selected" : ""}>${weekLabel(week)}</option>`).join("")}</select></div>
    </div>${publishControl}</div>
    ${storageError ? `<p class="failure" role="alert">${storageError}</p>` : ""}
    <div class="schedule-header">
      <div><h1>週間シフト</h1>${published || status === "公開済み" ? "" : `<p class="status">${status}</p>`}</div>
      <nav class="tabs" aria-label="表示するシフト">
        <button type="button" class="tab" data-action="view" data-view="draft" aria-pressed="${!published}">下書き</button>
        <button type="button" class="tab" data-action="view" data-view="published" aria-pressed="${published}">公開済み</button>
      </nav>
    </div>
    <div class="work-area ${issues.length ? "" : "no-issues"}">
      ${shifts ? renderSchedule(shifts, dates, publication, published) : '<p class="empty-publication">この店舗の週はまだ公開されていません。</p>'}
      ${issues.length ? `<aside class="issues" aria-labelledby="issues-title">
        <h2 id="issues-title">未解決の問題（${issues.length}件）</h2>
        <ul class="issue-list">${shownIssues.map(issue => renderIssue(issue, true)).join("")}</ul>
        ${issues.length > 3 ? `<button type="button" class="text-button" data-action="more">${expanded ? "閉じる" : "もっと見る"}</button>` : ""}
      </aside>` : ""}
    </div>`;
}

function dialogHeading(title, subtitle) {
  return `<div class="dialog-heading"><h2 id="dialog-title">${title}</h2>
    <p class="status">${escapeHtml(subtitle)}</p>
    <button class="close" type="button" aria-label="閉じる" data-dialog="close">×</button></div>`;
}

function openDialog() {
  dialogOpener = document.activeElement;
  dialog.showModal();
}

function openEditor(date, periodId, id) {
  const original = state.shifts.find(shift => shift.id === id);
  const period = fixture.requirements.find(item => item.id === periodId) || fixture.requirements[0];
  editing = original ? { ...original } : {
    id: "shift-" + crypto.randomUUID(), storeId: selection.store, date, start: period.start, end: period.end, staffId: ""
  };
  dialog.innerHTML = `<form class="dialog-body" id="shift-form">
    ${dialogHeading(original ? "シフトを編集" : "シフトを追加", storeName(editing.storeId) + "　" + dateLabel(editing.date))}
    <div class="time-fields">
      <div class="field"><label for="start">開始時刻</label><input id="start" name="start" required type="time" value="${editing.start}"></div>
      <div class="field"><label for="end">終了時刻</label><input id="end" name="end" required type="time" value="${editing.end}"></div>
    </div>
    <div class="field"><label for="staff">担当者</label><select id="staff" name="staff" required></select></div>
    <p id="candidate-detail" class="conflict-detail" hidden></p>
    <section class="impact" aria-labelledby="impact-title"><h3 id="impact-title">変更の影響</h3><div id="impact-content" aria-live="polite"></div></section>
    <p id="dialog-error" class="failure" role="alert" hidden></p>
    <div class="dialog-actions">
      <button class="button" type="button" data-dialog="close">キャンセル</button>
      <button class="button primary" id="save-shift" type="submit">シフトを保存</button>
    </div></form>`;
  updateEditor(true);
  openDialog();
}

function candidateOptions(shift, staffId) {
  const validTimes = shift.start && shift.end && shift.start < shift.end;
  const groups = [...fixture.stores].sort((a, b) => Number(b.id === shift.storeId) - Number(a.id === shift.storeId));
  return '<option value="">担当者を選択</option>' + groups.map(store => {
    const options = fixture.staff.filter(person => person.homeStoreId === store.id).map(person => {
      const { work, leave } = validTimes ? collisions({ ...shift, staffId: person.id }, state.shifts) : { work: [], leave: [] };
      const warnings = [work.length ? "勤務の重複" : "", leave.length ? "休暇との重複" : ""].filter(Boolean);
      const label = person.name + (warnings.length ? "（" + warnings.join("、") + "）" : "");
      return `<option value="${person.id}" ${staffId === person.id ? "selected" : ""}>${escapeHtml(label)}</option>`;
    }).join("");
    return `<optgroup label="${escapeHtml(store.name)}">${options}</optgroup>`;
  }).join("");
}

function shiftDraft() {
  const form = dialog.querySelector("#shift-form");
  return { ...editing, start: form.elements.start.value, end: form.elements.end.value, staffId: form.elements.staff.value };
}

function withShift(shift) {
  const before = state.shifts.some(item => item.id === shift.id);
  return before ? state.shifts.map(item => item.id === shift.id ? shift : item) : [...state.shifts, shift];
}

function impactRows(shift) {
  const before = state.shifts.find(item => item.id === shift.id);
  const after = withShift(shift);
  const rows = [];
  if (before && !sameShift(before, shift)) {
    rows.push(shift.staffId !== before.staffId ? escapeHtml(staffName(before.staffId) + " → " + staffName(shift.staffId)) : "");
    if (shift.start !== before.start || shift.end !== before.end) rows.push(timeLabel(before) + " → " + timeLabel(shift));
  }
  const periods = fixture.requirements.filter(period => overlaps(shift, period) || (before && overlaps(before, period)));
  for (const period of periods) {
    const oldCount = coverage(state.shifts, shift.storeId, shift.date, period);
    const newCount = coverage(after, shift.storeId, shift.date, period);
    if (oldCount !== newCount) rows.push(`${escapeHtml(period.name)}の担当 ${oldCount}人 → ${newCount}人（必要 ${period.required}人）`);
  }
  const oldIssues = fixture.stores.map(store => issueList(state.shifts, store.id, [shift.date]));
  const newIssues = fixture.stores.map(store => issueList(after, store.id, [shift.date]));
  for (const [index, store] of fixture.stores.entries()) {
    const oldByKey = new Map(oldIssues[index].map(issue => [issue.key, issue]));
    const newByKey = new Map(newIssues[index].map(issue => [issue.key, issue]));
    for (const issue of oldIssues[index]) {
      if (!newByKey.has(issue.key)) rows.push(escapeHtml(store.name + "の" + issue.title + "を解消（" + issue.detail + "）"));
    }
    for (const issue of newIssues[index]) {
      const previous = oldByKey.get(issue.key);
      if (!previous || (issue.missing && issue.missing !== previous.missing)) {
        rows.push(escapeHtml(store.name + "で" + issue.title + "（" + issue.detail + "）"));
      }
    }
  }
  const publicShift = latestPublication()?.shifts.find(item => item.id === shift.id);
  if (publicShift && !sameShift(shift, publicShift)) rows.push("公開済みの担当　" + escapeHtml(staffName(publicShift.staffId)) + " " + timeLabel(publicShift));
  return rows.filter(Boolean);
}

function updateEditor(resetOptions = false) {
  const form = dialog.querySelector("#shift-form");
  const staff = form.elements.staff;
  let shift = shiftDraft();
  if (resetOptions) {
    const staffId = staff.options.length ? staff.value : editing.staffId;
    staff.innerHTML = candidateOptions(shift, staffId);
    staff.value = staffId;
    shift = shiftDraft();
  }

  const validTimes = shift.start && shift.end && shift.start < shift.end;
  form.elements.end.setCustomValidity(validTimes || !shift.start || !shift.end ? "" : "終了時刻は開始時刻より後にしてください。");
  const available = validTimes && shift.staffId;
  dialog.querySelector("#save-shift").disabled = !available;
  const detail = dialog.querySelector("#candidate-detail");
  detail.hidden = true;
  const impact = dialog.querySelector("#impact-content");
  if (!available) {
    impact.innerHTML = `<p>${!validTimes ? "開始時刻と終了時刻を確認してください。" : "担当者を選ぶと、変更の影響を確認できます。"}</p>`;
    return;
  }
  const { work, leave } = collisions(shift, state.shifts);
  const candidateWarnings = [
    ...work.map(other => "勤務 " + storeName(other.storeId) + " " + timeLabel(other)),
    ...leave.map(other => "休暇 " + timeLabel(other))
  ];
  detail.hidden = !candidateWarnings.length;
  detail.textContent = candidateWarnings.join("、");
  const rows = impactRows(shift);
  impact.innerHTML = rows.length ? `<ul>${rows.map(row => "<li>" + row + "</li>").join("")}</ul>`
    : "<p>必要人数と未解決の問題に変化はありません。</p>";
}

function openPublication() {
  const issues = issueList(state.shifts, selection.store, weekDays(selection.week));
  dialog.innerHTML = `<div class="dialog-body">
    ${dialogHeading("公開内容を確認", storeName(selection.store) + "　" + weekLabel(selection.week))}
    <section class="impact" aria-labelledby="publish-issues"><h3 id="publish-issues">未解決の問題${issues.length ? "（" + issues.length + "件）" : ""}</h3>
      ${issues.length ? `<ul class="issue-list publish-list">${issues.map(issue => renderIssue(issue, false)).join("")}</ul>` : "<p>未解決の問題はありません。</p>"}
    </section>
    <p id="dialog-error" class="failure" role="alert" hidden></p>
    <div class="dialog-actions">
      <button class="button" type="button" data-dialog="close" autofocus>キャンセル</button>
      <button class="button primary" type="button" data-dialog="publish">この週を公開</button>
    </div></div>`;
  openDialog();
}

function showSaveError() {
  const element = dialog.querySelector("#dialog-error");
  element.hidden = false;
  element.textContent = storageError;
}

app.addEventListener("change", event => {
  const control = event.target;
  if (control.id === "store") writeSelection({ store: control.value });
  else if (control.id === "week") {
    const days = weekDays(control.value);
    writeSelection({ week: control.value, day: days.includes(fixture.today) ? fixture.today : days[0] });
  } else return;
  expanded = false;
  render();
  app.querySelector("#" + control.id).focus();
});

app.addEventListener("click", event => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const { action, view, date, period, id } = button.dataset;
  if (action === "view") {
    writeSelection({ view });
    expanded = false;
    render();
    app.querySelector(`[data-view="${view}"]`).focus();
  } else if (action === "day") {
    writeSelection({ day: date });
    render();
    app.querySelector(`.day-nav [data-date="${date}"]`).focus();
  } else if (action === "edit" || action === "add") {
    openEditor(date, period, id);
  } else if (action === "publish") {
    openPublication();
  } else if (action === "more") {
    expanded = !expanded;
    render();
    app.querySelector('[data-action="more"]').focus();
  }
});

dialog.addEventListener("input", event => {
  if (event.target.closest("#shift-form")) updateEditor(event.target.type === "time");
});

dialog.addEventListener("submit", event => {
  event.preventDefault();
  const shift = shiftDraft();
  if (!shift.staffId || !shift.start || !shift.end || shift.start >= shift.end) return;
  if (!save({ ...state, shifts: withShift(shift) })) {
    showSaveError();
    return;
  }
  dialog.close();
  writeSelection({ day: shift.date }, true);
  render();
  app.querySelector(`[data-id="${shift.id}"]`)?.focus();
  feedback.textContent = "下書きにシフトを保存しました。";
});

dialog.addEventListener("click", event => {
  const button = event.target.closest("button[data-dialog]");
  if (!button) return;
  if (button.dataset.dialog === "close") {
    dialog.close();
    return;
  }
  const { store, week } = selection;
  const publication = { storeId: store, weekStart: week, shifts: scopeShifts(state.shifts).map(shift => ({ ...shift })) };
  const publications = state.publications.filter(item => item.storeId !== store || item.weekStart !== week);
  if (!save({ ...state, publications: [...publications, publication] })) {
    showSaveError();
    return;
  }
  dialog.close();
  writeSelection({ view: "published" });
  render();
  app.querySelector('[data-view="published"]').focus();
  feedback.textContent = storeName(store) + "の" + weekLabel(week) + "のシフトを公開しました。";
});

dialog.addEventListener("close", () => {
  if (!dialog.open && dialogOpener?.isConnected) dialogOpener.focus();
});

function syncLocation() {
  if (dialog.open) dialog.close();
  selection = readLocation();
  expanded = false;
  render();
}

window.addEventListener("popstate", syncLocation);
window.addEventListener("hashchange", syncLocation);
window.addEventListener("storage", event => {
  if (event.key !== storageKey) return;
  if (dialog.open) dialog.close();
  state = loadState();
  render();
});

writeSelection(selection, true);
render();
