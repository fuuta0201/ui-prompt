"use strict";

const { expenses, categoryLimits } = window.expenseFixture;
const labels = { pending: "審査待ち", approved: "承認済み", returned: "差し戻し済み" };
const storageKey = "expense-approval:v1:" + location.pathname;
const pageSize = 6;
const yen = new Intl.NumberFormat("ja-JP", { style: "currency", currency: "JPY", currencyDisplay: "narrowSymbol" });
const date = new Intl.DateTimeFormat("ja-JP", { dateStyle: "long", timeZone: "UTC" });
const queue = document.querySelector("#queue");
const detail = document.querySelector("#detail");
const query = document.querySelector("#query");
const empty = document.querySelector("#empty");
const more = document.querySelector("#more");
const announcement = document.querySelector("#announcement");
const tabs = [...document.querySelectorAll("[data-status]")];

let results = readResults();
let { status, search, selectedId } = readView();
let showAll = false;
let enteringReason = false;

function readResults() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (saved && typeof saved === "object" && !Array.isArray(saved)) return saved;
  } catch {
    // The fixture can still be reviewed if the browser blocks local storage.
  }
  return {};
}

function readView() {
  const params = new URLSearchParams(location.hash.slice(1));
  const requestedStatus = params.get("status");
  return {
    status: Object.hasOwn(labels, requestedStatus) ? requestedStatus : "pending",
    search: params.get("q") || "",
    selectedId: params.get("id") || ""
  };
}

function viewHash(nextStatus, nextId = "") {
  const params = new URLSearchParams({ status: nextStatus });
  if (search) params.set("q", search);
  if (nextId) params.set("id", nextId);
  return "#" + params.toString();
}

function applyResult(expense) {
  const result = results[expense.id];
  if (expense.status !== "pending" || !result) return expense;
  if (result.status === "approved" && !exceptions(expense).length) {
    return { ...expense, status: "approved" };
  }
  if (result.status === "returned" && typeof result.returnReason === "string" && result.returnReason.trim()) {
    return { ...expense, status: "returned", returnReason: result.returnReason };
  }
  return expense;
}

function exceptions(expense) {
  const warnings = [];
  if (!expense.receipt) warnings.push("領収書なし");
  if (expense.amount > categoryLimits[expense.category]) warnings.push("上限超過");
  return warnings;
}

function matchesSearch(expense) {
  const normalize = (value) => value.normalize("NFKC").toLocaleLowerCase("ja");
  const terms = normalize(search).trim().split(/\s+/);
  const searchable = normalize([expense.title, expense.name, expense.department, expense.category, expense.id].join(" "));
  return terms.every((term) => searchable.includes(term));
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function render() {
  const current = expenses.map(applyResult);
  const matching = current.filter((expense) => expense.status === status && matchesSearch(expense));
  const selected = current.find((expense) => expense.id === selectedId && matchesSearch(expense)
    && (expense.status === status || Object.hasOwn(results, expense.id)));
  const shown = selected || matching[0];
  selectedId = shown?.id || "";

  tabs.forEach((tab) => {
    tab.href = viewHash(tab.dataset.status);
    if (tab.dataset.status === status) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  });
  query.value = search;

  const selectedIndex = matching.findIndex((expense) => expense.id === selectedId);
  const visible = showAll || selectedIndex >= pageSize ? matching : matching.slice(0, pageSize);
  queue.innerHTML = visible.map(renderRow).join("");
  empty.textContent = search.trim() ? "検索に一致する申請はありません。" : "該当する申請はありません。";
  empty.hidden = matching.length > 0;
  more.hidden = visible.length === matching.length;

  detail.hidden = !shown;
  detail.innerHTML = shown ? renderDetail(shown) : "";
}

function renderRow(expense) {
  const warnings = exceptions(expense);
  const current = expense.id === selectedId ? ' aria-current="true"' : "";
  return `<li>
    <button type="button" class="expense-row" data-id="${escapeHtml(expense.id)}"${current}>
      <span class="row-title">${escapeHtml(expense.title)}${warnings.length ? "<br>" : ""}
        ${warnings.map((warning) => `<span class="exception">${warning}</span>`).join("")}
      </span>
      <span class="row-name">${escapeHtml(expense.name)}</span>
      <span class="row-amount">${yen.format(expense.amount)}</span>
      <span class="chevron" aria-hidden="true"></span>
    </button>
  </li>`;
}

function renderDetail(expense) {
  const limit = categoryLimits[expense.category];
  const exceedsLimit = expense.amount > limit;
  const hasException = !expense.receipt || exceedsLimit;
  const pending = expense.status === "pending";
  return `
    <header class="detail-header">
      <h2 id="detail-title" class="detail-heading" tabindex="-1">${escapeHtml(expense.title)}</h2>
      <span class="record-id">${escapeHtml(expense.id)}</span>
    </header>
    <dl class="detail-fields">
      <div><dt>申請者</dt><dd>${escapeHtml(expense.name)}</dd></div>
      <div><dt>部門</dt><dd>${escapeHtml(expense.department)}</dd></div>
      <div><dt>日付</dt><dd><time datetime="${escapeHtml(expense.date)}">${date.format(new Date(expense.date))}</time></dd></div>
      <div><dt>分類</dt><dd>${escapeHtml(expense.category)}</dd></div>
    </dl>
    <dl class="checks">
      <div>
        <dt>金額</dt>
        <dd class="${exceedsLimit ? "flagged" : ""}">
          ${yen.format(expense.amount)}
          <span class="limit">${exceedsLimit ? "上限超過" : "上限"} ${yen.format(limit)}</span>
        </dd>
      </div>
      <div>
        <dt>領収書</dt>
        ${expense.receipt
          ? `<dd title="${escapeHtml(expense.receipt.reference)}">あり</dd>`
          : '<dd class="flagged">なし</dd>'}
      </div>
    </dl>
    ${pending ? renderActions(hasException) : renderResult(expense)}
  `;
}

function renderActions(hasException) {
  return `<div class="detail-actions">
    <p class="save-error" role="alert" hidden></p>
    ${enteringReason ? `
      <form class="return-form">
        <label for="reason">差し戻し理由</label>
        <textarea id="reason" name="reason" rows="2" required></textarea>
        <div class="action-row">
          <button class="action" type="button" data-action="cancel">キャンセル</button>
          <button class="action primary" type="submit">差し戻す</button>
        </div>
      </form>
    ` : `
      <div class="action-row">
        <button class="action" type="button" data-action="return">差し戻す</button>
        <button class="action primary" type="button" data-action="approve"${hasException ? " disabled" : ""}>承認する</button>
      </div>
    `}
  </div>`;
}

function renderResult(expense) {
  return `<div class="process-result">
    <p class="result-status">${labels[expense.status]}</p>
    ${expense.status === "returned" ? `
      <div class="reason-display">
        <h3>差し戻し理由</h3>
        <p>${escapeHtml(expense.returnReason)}</p>
      </div>
    ` : ""}
  </div>`;
}

function process(nextStatus, returnReason = "") {
  results = readResults();
  const source = expenses.find((expense) => expense.id === selectedId);
  if (!source) return;
  const expense = applyResult(source);
  if (expense.status !== "pending") {
    enteringReason = false;
    render();
    return;
  }
  if (nextStatus === "approved" && exceptions(expense).length) return;
  if (nextStatus === "returned" && !returnReason) return;

  const next = { ...results, [selectedId]: { status: nextStatus, returnReason } };
  try {
    localStorage.setItem(storageKey, JSON.stringify(next));
  } catch {
    const error = detail.querySelector(".save-error");
    error.textContent = "処理結果を保存できませんでした。";
    error.hidden = false;
    return;
  }
  results = next;
  enteringReason = false;
  render();
  history.replaceState(null, "", viewHash(status, selectedId));
  announcement.textContent = nextStatus === "approved" ? "申請を承認しました。" : "申請を差し戻しました。";
  detail.querySelector("#detail-title").focus({ preventScroll: true });
}

queue.addEventListener("click", (event) => {
  const row = event.target.closest("[data-id]");
  if (!row || row.dataset.id === selectedId) return;
  selectedId = row.dataset.id;
  enteringReason = false;
  render();
  history.replaceState(null, "", viewHash(status, selectedId));
  queue.querySelector("[aria-current]").focus({ preventScroll: true });
});

query.addEventListener("input", () => {
  search = query.value;
  selectedId = "";
  showAll = false;
  enteringReason = false;
  render();
  history.replaceState(null, "", viewHash(status, selectedId));
});

more.addEventListener("click", () => {
  showAll = true;
  render();
  queue.querySelectorAll("button")[pageSize]?.focus();
});

detail.addEventListener("click", (event) => {
  const action = event.target.closest("[data-action]")?.dataset.action;
  if (action === "approve") process("approved");
  if (action === "return" || action === "cancel") {
    enteringReason = action === "return";
    render();
    detail.querySelector(enteringReason ? "#reason" : '[data-action="return"]').focus({ preventScroll: true });
  }
});

detail.addEventListener("input", (event) => {
  if (event.target.id === "reason") event.target.setCustomValidity("");
});

detail.addEventListener("submit", (event) => {
  if (!event.target.matches(".return-form")) return;
  event.preventDefault();
  const input = event.target.elements.reason;
  const reason = input.value.trim();
  if (!reason) {
    input.setCustomValidity("差し戻し理由を入力してください。");
    input.reportValidity();
    return;
  }
  process("returned", reason);
});

window.addEventListener("hashchange", () => {
  ({ status, search, selectedId } = readView());
  showAll = false;
  enteringReason = false;
  render();
});

render();
