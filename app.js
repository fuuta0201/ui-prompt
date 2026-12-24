"use strict";

const { expenses, categoryLimits } = window.expenseFixture;
const storageKey = "expense-approval-decisions-v1";
const statusNames = { pending: "審査待ち", approved: "承認済み", returned: "差し戻し済み" };
const pageSize = 6;
const money = new Intl.NumberFormat("ja-JP");
const yen = (amount) => money.format(amount) + "円";
const field = (id) => document.getElementById(id);
const tabs = [...document.querySelectorAll("[data-status]")];
const queue = field("queue");
const query = field("query");
const exceptionFilter = field("exceptions");
const notice = field("notice");
const form = field("return-form");
const reason = field("reason");
const startReturn = field("start-return");
const approve = field("approve");

let decisions = readDecisions();
let visibleCount = pageSize;
let state = readLocation();

function readDecisions() {
  try {
    return JSON.parse(localStorage.getItem(storageKey)) || {};
  } catch {
    return {};
  }
}

function readLocation() {
  const params = new URLSearchParams(location.hash.slice(1));
  const status = params.get("status");
  return {
    status: Object.hasOwn(statusNames, status) ? status : "pending",
    query: params.get("q") || "",
    exceptions: params.get("exceptions") === "1",
    id: params.get("id") || ""
  };
}

function paramsFor(status, id) {
  const params = new URLSearchParams({ status });
  if (state.query) params.set("q", state.query);
  if (state.exceptions) params.set("exceptions", "1");
  if (id) params.set("id", id);
  return "#" + params.toString();
}

function expenseStatus(expense) {
  return decisions[expense.id]?.status || expense.status;
}

function exceptionsFor(expense) {
  const issues = [];
  if (!expense.receipt) issues.push("領収書なし");
  if (expense.amount > categoryLimits[expense.category]) issues.push("上限超過");
  return issues;
}

function normalize(value) {
  return value.normalize("NFKC").toLowerCase().replace(/\s/g, "");
}

function filteredExpenses() {
  const phrase = normalize(state.query);
  return expenses.filter((expense) => {
    if (expenseStatus(expense) !== state.status) return false;
    if (state.exceptions && !exceptionsFor(expense).length) return false;
    const searchableFields = [
      expense.id, expense.title, expense.name, expense.department, expense.category, expense.description
    ];
    return searchableFields.some((value) => normalize(value).includes(phrase));
  });
}

function createRow(expense) {
  const row = document.createElement("button");
  row.type = "button";
  row.className = "row";
  row.setAttribute("aria-pressed", String(expense.id === state.id));
  row.innerHTML = `
    <span class="row-purpose"><span class="row-title"></span></span>
    <span class="row-name"></span>
    <span class="row-amount"></span>
    <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="m6 3 5 5-5 5"/></svg>
  `;
  row.querySelector(".row-title").textContent = expense.title;
  row.querySelector(".row-name").textContent = expense.name;
  row.querySelector(".row-amount").textContent = yen(expense.amount);

  for (const issue of exceptionsFor(expense)) {
    const badge = document.createElement("span");
    badge.className = "exception-badge";
    badge.textContent = issue;
    row.querySelector(".row-purpose").append(badge);
  }

  row.addEventListener("click", () => {
    if (state.id === expense.id) return;
    state.id = expense.id;
    clearNotice();
    render();
    queue.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
  });

  const item = document.createElement("li");
  item.append(row);
  return item;
}

function showDetail(expense) {
  field("record").hidden = !expense;
  form.hidden = true;
  form.reset();
  reason.setCustomValidity("");
  if (!expense) return;

  field("expense-title").textContent = expense.title;
  field("expense-amount").textContent = yen(expense.amount);
  for (const property of ["name", "department", "category", "description"]) {
    field(property).textContent = expense[property];
  }
  field("description-field").hidden = !expense.description ||
    expense.description === expense.title + "にかかった費用です。";
  field("date").textContent = expense.date.replaceAll("-", "/");

  const receipt = field("receipt");
  receipt.textContent = expense.receipt ? "あり" : "なし";
  receipt.classList.toggle("issue", !expense.receipt);

  const limit = categoryLimits[expense.category];
  const overLimit = expense.amount > limit;
  field("limit").textContent = yen(limit);
  if (overLimit) {
    const badge = document.createElement("span");
    badge.className = "exception-badge";
    badge.textContent = "上限超過";
    field("limit").append(badge);
  }

  const status = expenseStatus(expense);
  field("actions").hidden = status !== "pending";
  approve.disabled = exceptionsFor(expense).length > 0;
  approve.title = approve.disabled ? "例外がある申請は承認できません" : "";
  field("saved-reason").hidden = status !== "returned";
  field("reason-text").textContent = decisions[expense.id]?.returnReason ?? expense.returnReason;
}

function render({ preserveDetail = false } = {}) {
  const results = filteredExpenses();
  const previousId = state.id;
  const selected = results.find((expense) => expense.id === state.id) || results[0];
  state.id = selected?.id || "";

  const selectedIndex = results.findIndex((expense) => expense.id === state.id);
  if (selectedIndex >= visibleCount) visibleCount = selectedIndex + 1;

  queue.replaceChildren(...results.slice(0, visibleCount).map(createRow));
  field("more").hidden = results.length <= visibleCount;
  field("empty").hidden = results.length > 0;
  field("empty").textContent = state.query || state.exceptions
    ? "条件に一致する申請はありません。"
    : "申請はありません。";

  if (!preserveDetail || previousId !== state.id) showDetail(selected);

  for (const tab of tabs) {
    const active = tab.dataset.status === state.status;
    tab.href = paramsFor(tab.dataset.status, active ? state.id : "");
    if (active) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }

  const hash = paramsFor(state.status, state.id);
  if (location.hash !== hash) history.replaceState(null, "", hash);
}

function clearNotice() {
  notice.textContent = "";
  notice.classList.remove("error");
}

function notify(message, isError = false) {
  notice.textContent = message;
  notice.classList.toggle("error", isError);
}

function processExpense(status, returnReason = "") {
  const expense = expenses.find((item) => item.id === state.id);
  decisions = readDecisions();
  if (!expense || expenseStatus(expense) !== "pending") {
    render();
    notify("申請は処理済みです。", true);
    return;
  }
  if (status === "approved" && exceptionsFor(expense).length) return;
  if (status === "returned" && !returnReason) return;

  const updated = { ...decisions, [expense.id]: { status, returnReason } };
  try {
    localStorage.setItem(storageKey, JSON.stringify(updated));
  } catch {
    notify("処理結果を保存できませんでした。", true);
    return;
  }

  decisions = updated;
  render();
  queue.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
  notify(status === "approved" ? "申請を承認しました。" : "申請を差し戻しました。");
}

function applyFilters() {
  clearNotice();
  visibleCount = pageSize;
  state.query = query.value;
  state.exceptions = exceptionFilter.checked;
  render({ preserveDetail: true });
}

query.addEventListener("input", applyFilters);
exceptionFilter.addEventListener("change", applyFilters);
field("more").addEventListener("click", () => {
  const firstNewIndex = visibleCount;
  visibleCount += pageSize;
  render({ preserveDetail: true });
  queue.children[firstNewIndex]?.firstElementChild.focus();
});

approve.addEventListener("click", () => processExpense("approved"));
startReturn.addEventListener("click", () => {
  clearNotice();
  field("actions").hidden = true;
  form.hidden = false;
  reason.focus();
});
field("cancel-return").addEventListener("click", () => {
  form.hidden = true;
  form.reset();
  reason.setCustomValidity("");
  field("actions").hidden = false;
  startReturn.focus();
});
reason.addEventListener("input", () => reason.setCustomValidity(""));
form.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = reason.value.trim();
  if (!text) {
    reason.setCustomValidity("差し戻し理由を入力してください。");
    reason.reportValidity();
    return;
  }
  processExpense("returned", text);
});

window.addEventListener("hashchange", () => {
  state = readLocation();
  query.value = state.query;
  exceptionFilter.checked = state.exceptions;
  visibleCount = pageSize;
  clearNotice();
  render();
});
window.addEventListener("storage", (event) => {
  if (event.key === storageKey || event.key === null) {
    decisions = readDecisions();
    render();
  }
});

query.value = state.query;
exceptionFilter.checked = state.exceptions;
render();
