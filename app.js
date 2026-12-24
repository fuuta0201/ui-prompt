"use strict";

const fixture = window.shiftFixture;
const app = document.querySelector("#app");
const dialog = document.querySelector("#dialog");
const toast = document.querySelector("#toast");
const storageKey = "shift-adjustment-v1";
const stores = new Map(fixture.stores.map(store => [store.id, store]));
const staff = new Map(fixture.staff.map(person => [person.id, person]));
const weekday = ["日", "月", "火", "水", "木", "金", "土"];
const paths = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  alert: '<path d="M12 8v5m0 3h.01"/><path d="M10.3 4.5 2.4 18a1 1 0 0 0 .9 1.5h17.4a1 1 0 0 0 .9-1.5L13.7 4.5a2 2 0 0 0-3.4 0Z"/>'
};
const icon = (name, size = 16) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">${paths[name]}</svg>`;

function readData() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(saved?.shifts) && Array.isArray(saved?.publications)) return saved;
  } catch {
    // The fixture remains available when browser storage cannot be read.
  }
  return { shifts: fixture.shifts, publications: fixture.publications };
}

let data = readData();
let view;
let moreIssues = false;
let toastTimer;
let restoreFocus;
const datesFor = week => Array.from({ length: 7 }, (_, offset) => {
  const day = new Date(week + "T00:00:00Z");
  day.setUTCDate(day.getUTCDate() + offset);
  return day.toISOString().slice(0, 10);
});
const weekEnd = week => datesFor(week)[6];
const shortDate = date => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
const fullDate = date => `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;
const dow = date => weekday[new Date(date + "T00:00:00Z").getUTCDay()];
const weekLabel = week => `${week.slice(0, 4)}年${fullDate(week)}〜${fullDate(weekEnd(week))}`;
const times = record => `${record.start}〜${record.end}`;
const esc = value => String(value).replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const storeName = id => stores.get(id).name;
const staffName = id => staff.get(id).name;
const publicationFor = ({ storeId, week }) => data.publications.find(
  publication => publication.storeId === storeId && publication.weekStart === week);
const inScope = (shift, { storeId, week }) =>
  shift.storeId === storeId && shift.date >= week && shift.date <= weekEnd(week);
const sameShift = (a, b) => a && b && a.staffId === b.staffId &&
  a.start === b.start && a.end === b.end && a.date === b.date && a.storeId === b.storeId;
const covers = (shift, requirement) => shift.start <= requirement.start && shift.end >= requirement.end;
const overlaps = (a, b) => a.staffId === b.staffId && a.date === b.date &&
  a.start < b.end && b.start < a.end;

function readView() {
  const params = new URLSearchParams(location.hash.slice(1));
  const storeId = stores.has(params.get("store")) ? params.get("store") : fixture.stores[0].id;
  const week = fixture.weeks.includes(params.get("week")) ? params.get("week") : fixture.weeks[0];
  const days = datesFor(week);
  const fallbackDate = days.includes(fixture.today) ? fixture.today : days[0];
  const date = days.includes(params.get("date")) ? params.get("date") : fallbackDate;
  const tab = params.get("view") === "published" && publicationFor({ storeId, week }) ? "published" : "draft";
  return { storeId, week, date, tab };
}

function navigate(next) {
  const changesWeek = next.storeId !== view.storeId || next.week !== view.week;
  if (changesWeek) moreIssues = false;
  const params = new URLSearchParams({ store: next.storeId, week: next.week, view: next.tab });
  if (next.date) params.set("date", next.date);
  const hash = "#" + params.toString();
  if (hash !== location.hash) history.pushState(null, "", hash);
  view = readView();
  render();
}

function notify(message) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toastTimer = setTimeout(() => { toast.textContent = ""; }, 3800);
}

function saveData(next) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(next));
    data = next;
    return true;
  } catch {
    notify("保存できません。ブラウザーの保存設定を確認してください。");
    return false;
  }
}

function coverageFor(shifts, date, requirement) {
  return new Set(shifts.filter(shift => shift.date === date && covers(shift, requirement))
    .map(shift => shift.staffId)).size;
}

function conflictsFor(shift, shifts) {
  const work = shifts.filter(other => other.id !== shift.id && overlaps(shift, other))
    .map(record => ({ type: "work", record }));
  const leave = fixture.timeOff.filter(record => overlaps(shift, record))
    .map(record => ({ type: "leave", record }));
  return [...work, ...leave];
}

const conflictLabel = type => type === "work" ? "勤務の重複" : "休暇との重複";
function conflictDetail(conflict, storeId) {
  const { type, record } = conflict;
  return type === "leave" ? `休暇 ${times(record)}`
    : `${record.storeId === storeId ? "同じ店舗" : storeName(record.storeId)} ${times(record)}`;
}

function issuesFor(scoped, days, allShifts, includeConflicts) {
  return days.flatMap(date => {
    const shortages = fixture.requirements.flatMap(requirement => {
      const remaining = requirement.required - coverageFor(scoped, date, requirement);
      return remaining > 0 ? [{
        date, type: "short", label: `${requirement.name}に${remaining}人不足`,
        detail: times(requirement), requirement: requirement.id
      }] : [];
    });
    if (!includeConflicts) return shortages;

    const seenPairs = new Set();
    const conflicts = scoped.filter(shift => shift.date === date).flatMap(shift =>
      conflictsFor(shift, allShifts).flatMap(conflict => {
        if (conflict.type === "work") {
          const pair = [shift.id, conflict.record.id].sort().join("/");
          if (seenPairs.has(pair)) return [];
          seenPairs.add(pair);
        }
        return [{
          date, type: conflict.type, label: conflictLabel(conflict.type),
          detail: `${staffName(shift.staffId)}（${times(shift)}）と${conflictDetail(conflict, shift.storeId)}`,
          shiftId: shift.id
        }];
      })
    );
    return [...shortages, ...conflicts];
  });
}

function render() {
  const { storeId, week, date, tab } = view;
  const pub = publicationFor(view);
  const draftShifts = data.shifts.filter(shift => inScope(shift, view));
  const publishedById = new Map(pub?.shifts.map(shift => [shift.id, shift]));
  const changed = pub && (draftShifts.length !== pub.shifts.length ||
    draftShifts.some(shift => !sameShift(shift, publishedById.get(shift.id))));
  const draft = tab === "draft";
  const shown = draft ? draftShifts : pub.shifts;
  const days = datesFor(week);
  const issues = issuesFor(shown, days, data.shifts, draft);
  const dayShifts = shown.filter(shift => shift.date === date).sort(
    (a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end) ||
      staffName(a.staffId).localeCompare(staffName(b.staffId), "ja"));
  const status = !pub ? "未公開" : changed ? "未公開の変更あり" : "公開済み";
  const issuePanel = draft && issues.length > 0;
  app.innerHTML = `
    <div class="context">
      <div>
        <h1>週間シフト</h1>
        <div class="filters">
          <label class="field">店舗
            <select id="store">${fixture.stores.map(store =>
              `<option value="${store.id}" ${store.id === storeId ? "selected" : ""}>${esc(store.name)}</option>`).join("")}</select>
          </label>
          <label class="field">対象週
            <select id="week">${fixture.weeks.map(value =>
              `<option value="${value}" ${value === week ? "selected" : ""}>${weekLabel(value)}</option>`).join("")}</select>
          </label>
        </div>
      </div>
      <div class="actions">
        <span class="status">${status}</span>
        ${draft && (!pub || changed) ? '<button type="button" class="button primary" data-action="publish">週のシフトを公開</button>' : ""}
      </div>
    </div>
    ${pub ? `<div class="tabs" role="group" aria-label="シフトの表示">
      <button class="tab" type="button" data-action="tab" data-value="draft" aria-pressed="${draft}">下書き</button>
      <button class="tab" type="button" data-action="tab" data-value="published" aria-pressed="${!draft}">公開したシフト</button>
    </div>` : ""}
    <nav class="week" aria-label="日付">
      ${days.map(day => {
        const dayIssues = issues.filter(issue => issue.date === day);
        const today = day === fixture.today;
        const dayStatus = dayIssues.length ? "要確認" : "問題なし";
        return `<button class="day" type="button" data-action="day" data-value="${day}" aria-pressed="${day === date}" ${today ? 'aria-current="date"' : ""}>
          <span class="day-date">${shortDate(day)}</span><span class="day-weekday ${today ? "today" : ""}">${dow(day)}${today ? " 今日" : ""}</span>
          <span class="day-status ${dayIssues.length ? "warning" : ""}">${dayIssues.length ? icon("alert", 13) : ""}${dayStatus}</span>
        </button>`;
      }).join("")}
    </nav>
    <div class="dashboard ${issuePanel ? "" : "solo"}">
      <section class="panel" aria-labelledby="day-heading">
        <div class="panel-head">
          <h2 id="day-heading">この日のシフト</h2>
          ${draft ? `<button class="button" type="button" data-action="add">${icon("plus")}シフトを追加</button>` : ""}
        </div>
        <div class="coverage" aria-label="時間帯ごとの必要人数">
          ${fixture.requirements.map(requirement => {
            const assigned = coverageFor(shown, date, requirement);
            return `<div class="coverage-card ${assigned < requirement.required ? "short" : ""}" title="時間帯の最初から最後まで担当する人数">
              <div><h3>${esc(requirement.name)}</h3><span class="coverage-time">${times(requirement)}</span></div>
              <div class="coverage-count"><strong>${assigned}</strong>人 / 必要${requirement.required}人</div>
            </div>`;
          }).join("")}
        </div>
        ${dayShifts.length ? `<div class="table-head"><span>勤務時間</span><span>担当者</span><span></span></div>
          <div>${dayShifts.map(shift => {
            const person = staff.get(shift.staffId);
            const conflicts = draft ? [...new Set(conflictsFor(shift, data.shifts).map(conflict => conflictLabel(conflict.type)))] : [];
            const previous = publishedById.get(shift.id);
            const difference = draft && pub && !sameShift(shift, previous)
              ? `<span>${previous ? "変更" : "追加"}</span>` : "";
            const row = `<span class="shift-time">${times(shift)}</span>
              <span class="staff-name">${esc(person.name)}${person.homeStoreId === storeId ? "" :
                `<span class="staff-store">${esc(storeName(person.homeStoreId))}</span>`}</span>
              <span class="row-status">${conflicts.map(label => `<span class="warning">${label}</span>`).join("")}${difference}</span>`;
            return draft
              ? `<button type="button" class="shift-row" data-action="edit" data-value="${esc(shift.id)}">${row}${icon("chevron", 15)}</button>`
              : `<div class="shift-row">${row}</div>`;
          }).join("")}</div>` : draft ? '<p class="empty">この日のシフトはありません。</p>' : ""}
      </section>
      ${issuePanel ? `<aside class="panel" aria-labelledby="issue-heading">
        <div class="panel-head issue-head">${icon("alert", 19)}<h2 id="issue-heading">週の要確認事項</h2></div>
        <div class="issue-list">
          ${(moreIssues ? issues : issues.slice(0, 5)).map(issue => `<button type="button" class="issue" data-action="issue" data-date="${issue.date}"
              data-value="${esc(issue.shiftId || issue.requirement)}" data-type="${issue.type}">
            <span class="issue-main"><span class="issue-date">${shortDate(issue.date)}（${dow(issue.date)}）</span><span class="issue-label">${issue.label}</span></span>${icon("chevron", 15)}
            <span class="issue-detail">${esc(issue.detail)}</span>
          </button>`).join("")}
          ${issues.length > 5 && !moreIssues ? '<button class="more" type="button" data-action="more">もっと見る</button>' : ""}
        </div>
      </aside>` : ""}
    </div>`;
}

function openDialog(title, contents, footer, focusTarget, kind) {
  restoreFocus = focusTarget;
  dialog.innerHTML = `
    <form id="dialog-form" data-kind="${kind}">
      <div class="dialog-head"><h2 id="dialog-title" tabindex="-1">${title}</h2></div>
      <div class="dialog-body">${contents}</div>
      <div class="dialog-actions">
        <button class="button" type="button" data-action="close">キャンセル</button>
        ${footer}
      </div>
    </form>`;
  dialog.showModal();
  dialog.querySelector("h2").focus();
}

function editor(existing, preferred, focusTarget) {
  const date = view.date;
  const { storeId } = view;
  const scoped = data.shifts.filter(shift => shift.storeId === storeId);
  const requirement = preferred || fixture.requirements.find(item =>
    coverageFor(scoped, date, item) < item.required) || fixture.requirements[0];
  const initial = existing || {
    id: "new-" + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36)),
    staffId: "", date, storeId, start: requirement.start, end: requirement.end
  };
  openDialog(existing ? "シフトを編集" : "シフトを追加", `
    <p class="dialog-context">${esc(storeName(storeId))}　${fullDate(date)}（${dow(date)}）</p>
    <div class="form-fields">
      <label class="form-field">開始時刻<input type="time" name="start" value="${initial.start}" required></label>
      <label class="form-field">終了時刻<input type="time" name="end" value="${initial.end}" required></label>
      <label class="form-field form-staff">担当者<select name="staffId" required></select></label>
    </div>
    <div class="preview" id="preview" aria-live="polite"></div>`,
    '<button class="button primary" type="submit">シフトを保存</button>', focusTarget, "edit");

  const form = dialog.querySelector("form");
  const personSelect = form.elements.staffId;
  const preview = form.querySelector("#preview");
  const submit = form.querySelector('[type="submit"]');
  const readShift = () => ({
    ...initial, start: form.elements.start.value, end: form.elements.end.value, staffId: personSelect.value
  });
  const validTimes = shift => shift.start && shift.end && shift.start < shift.end;

  function renderCandidates(current) {
    const groups = new Map();
    for (const person of fixture.staff) {
      const conflicts = validTimes(current)
        ? conflictsFor({ ...current, staffId: person.id }, data.shifts)
        : [];
      const reason = [...new Set(conflicts.map(conflict => conflictLabel(conflict.type)))].join("・");
      const group = reason ? "重複あり" : person.homeStoreId === storeId ? "この店舗のスタッフ" : "他店舗のスタッフ";
      const option = `<option value="${person.id}">${esc(person.name)}（${esc(storeName(person.homeStoreId))}）${reason ? `　${reason}` : ""}</option>`;
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(option);
    }
    const labels = ["この店舗のスタッフ", "他店舗のスタッフ", "重複あり"];
    personSelect.innerHTML = '<option value="">担当者を選択</option>' + labels.filter(label => groups.has(label))
      .map(label => `<optgroup label="${label}">${groups.get(label).join("")}</optgroup>`).join("");
    personSelect.value = current.staffId;
  }

  function renderPreview() {
    const current = readShift();
    const valid = validTimes(current);
    const changed = !sameShift(existing, current);
    submit.disabled = !valid || !current.staffId || !changed;
    if (!valid || !current.staffId || !changed) {
      const message = !valid ? "終了時刻は開始時刻より後にしてください。"
        : !current.staffId ? "担当者を選ぶと、必要人数と重複への影響を確認できます。" : "変更はありません。";
      preview.innerHTML = `<h3>保存前の確認</h3><p class="${valid ? "" : "warning"}">${message}</p>`;
      return;
    }

    const next = [...scoped.filter(shift => shift.id !== current.id), current];
    const coverage = fixture.requirements.filter(item => covers(current, item) || (existing && covers(existing, item)))
      .map(item => {
        const before = coverageFor(scoped, date, item);
        const after = coverageFor(next, date, item);
        const count = before === after ? `${after}人` : `${before}人 → ${after}人`;
        return `<li>${esc(item.name)} ${count}（必要${item.required}人）${after < item.required ?
          ` <span class="warning">${item.required - after}人不足</span>` : ""}</li>`;
      });
    const oldConflicts = existing ? conflictsFor(existing, data.shifts) : [];
    const newConflicts = conflictsFor(current, data.shifts);
    const sameConflict = (a, b) => a.type === b.type && a.record === b.record;
    const resolved = oldConflicts.filter(old => !newConflicts.some(item => sameConflict(old, item)));
    const cleared = resolved.map(item => `<li>解消される${conflictLabel(item.type)}（${esc(conflictDetail(item, storeId))}）</li>`);
    const warnings = newConflicts.map(item =>
      `<li class="warning">${conflictLabel(item.type)}（${esc(conflictDetail(item, storeId))}）</li>`);
    if (!newConflicts.length && !cleared.length) warnings.push("<li>勤務・休暇の重複なし</li>");
    preview.innerHTML = `<h3>保存前の確認</h3><ul>${[...coverage, ...cleared, ...warnings].join("")}</ul>`;
  }

  personSelect.value = initial.staffId;
  renderCandidates(initial);
  renderPreview();
  form.addEventListener("input", event => {
    if (event.target !== personSelect) renderCandidates(readShift());
    renderPreview();
  });
  form.addEventListener("change", event => {
    if (event.target !== personSelect) renderCandidates(readShift());
    renderPreview();
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    const current = readShift();
    if (!validTimes(current) || !staff.has(current.staffId) || sameShift(existing, current)) return;
    const shifts = existing ? data.shifts.map(shift => shift.id === existing.id ? current : shift)
      : [...data.shifts, current];
    if (!saveData({ ...data, shifts })) return;
    restoreFocus = () => app.querySelector(`[data-action="edit"][data-value="${CSS.escape(current.id)}"]`);
    dialog.close();
    render();
    notify("下書きを保存しました。");
  });
}

function confirmPublication() {
  const scope = { ...view };
  const scoped = data.shifts.filter(shift => inScope(shift, scope));
  const issues = issuesFor(scoped, datesFor(scope.week), data.shifts, true);
  openDialog("公開内容を確認", `
    <dl class="publish-target">
      <dt>店舗</dt><dd>${esc(storeName(scope.storeId))}</dd>
      <dt>対象週</dt><dd>${weekLabel(scope.week)}</dd>
    </dl>
    <div class="publish-summary ${issues.length ? "has-issues" : ""}">
      <h3>未解決の問題</h3>
      ${issues.length ? `<ul>${issues.map(issue =>
        `<li>${shortDate(issue.date)} ${issue.label}（${esc(issue.detail)}）</li>`).join("")}</ul>` : "<p>ありません。</p>"}
    </div>`,
    '<button class="button primary" type="submit">この週を公開</button>',
    () => app.querySelector('[data-action="publish"]'), "publish");

  dialog.querySelector("form").addEventListener("submit", event => {
    event.preventDefault();
    const publication = {
      storeId: scope.storeId,
      weekStart: scope.week,
      publishedAt: new Date().toISOString(),
      shifts: scoped.map(shift => ({ ...shift }))
    };
    const publications = data.publications.filter(item =>
      item.storeId !== scope.storeId || item.weekStart !== scope.week);
    if (!saveData({ ...data, publications: [...publications, publication] })) return;
    restoreFocus = () => app.querySelector('[data-action="tab"][data-value="published"]');
    dialog.close();
    navigate({ ...scope, tab: "published" });
    notify("週のシフトを公開しました。");
  });
}

app.addEventListener("change", event => {
  const { id, value } = event.target;
  if (id === "store") navigate({ ...view, storeId: value, tab: "draft" });
  if (id === "week") navigate({ ...view, week: value, date: null, tab: "draft" });
  if (id === "store" || id === "week") document.getElementById(id).focus();
});

app.addEventListener("click", event => {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const { action, value, date, type } = button.dataset;
  if (action === "day" || action === "tab") {
    navigate(action === "day" ? { ...view, date: value } : { ...view, tab: value });
    app.querySelector(`[data-action="${action}"][data-value="${value}"]`)?.focus();
    return;
  }
  if (action === "more") {
    moreIssues = true;
    render();
    app.querySelectorAll(".issue")[5]?.focus();
    return;
  }
  if (action === "publish") {
    confirmPublication();
    return;
  }
  const isIssue = action === "issue";
  if (isIssue) navigate({ ...view, date });
  const existing = data.shifts.find(shift => shift.id === value);
  const preferred = fixture.requirements.find(item => item.id === value);
  if (action === "add" || existing || (isIssue && type === "short")) {
    const focusTarget = () => [...app.querySelectorAll(`[data-action="${action}"]`)]
      .find(item => item.dataset.value === value && item.dataset.date === date);
    editor(existing, preferred, focusTarget);
  }
});

dialog.addEventListener("click", event => {
  if (event.target.closest('[data-action="close"]')) dialog.close();
});
dialog.addEventListener("close", () => restoreFocus?.()?.focus());

function restoreView() {
  view = readView();
  moreIssues = false;
  render();
}

window.addEventListener("hashchange", restoreView);
restoreView();
