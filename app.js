'use strict';

const $ = (selector) => document.querySelector(selector);
const money = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 2 });

const state = {
  projects: [],
  editingId: null,      // id проекта в окне редактирования (null — новый проект)
  expenseProjectId: null // id проекта в окне расходов
};

// ---------- Вспомогательные функции ----------

// Запрос к API. При ошибке бросает Error с текстом от сервера
async function api(method, url, body) {
  const options = { method };
  if (body) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(body);
  }
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Ошибка ${res.status}`);
  return data;
}

// Создание элемента: el('button', { textContent: 'OK', dataset: { id: 1 } }, ...дети)
// Текст всегда идёт через textContent, поэтому HTML из данных не выполнится
function el(tag, props = {}, ...children) {
  const { dataset, attrs, ...rest } = props;
  const node = Object.assign(document.createElement(tag), rest);
  if (dataset) Object.assign(node.dataset, dataset);
  for (const [name, value] of Object.entries(attrs || {})) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

function today() {
  const now = new Date();
  return new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

const formatDate = (iso) => new Date(`${iso}T00:00`).toLocaleDateString('ru-RU');
const formatMonth = (month) =>
  new Date(`${month}-01T00:00`).toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' });
const percentSpent = (p) => (p.budget > 0 ? Math.round((p.spent / p.budget) * 100) : 100);
const isLow = (p) => p.remaining <= p.budget * 0.2;

let toastTimer;
function toast(message, isError = false) {
  const box = $('#toast');
  box.textContent = message;
  box.classList.toggle('error', isError);
  box.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove('show'), 3000);
}

// ---------- Таблица проектов ----------

async function loadProjects() {
  try {
    state.projects = await api('GET', '/api/projects');
    renderProjects();
    if (!$('#panel-reports').hidden) await loadReport();
  } catch (err) {
    toast(err.message, true);
  }
}

function renderProjects() {
  const query = $('#search').value.trim().toLowerCase();
  const filter = $('#filter').value;
  const visible = state.projects.filter((p) =>
    p.name.toLowerCase().includes(query) &&
    (filter === 'all' || (filter === 'low') === isLow(p)));

  $('#project-rows').replaceChildren(...visible.map(projectRow));
  $('#empty').hidden = visible.length > 0;
}

function actionButton(text, action, project, label, extraClass = '') {
  return el('button', {
    type: 'button',
    className: `btn btn-small ${extraClass}`,
    textContent: text,
    dataset: { action, id: project.id },
    attrs: { 'aria-label': `${label} «${project.name}»` }
  });
}

function projectRow(p) {
  const meter = el('meter', {
    min: 0, max: p.budget || 1, low: p.budget * 0.5, high: p.budget * 0.8, optimum: 0, value: p.spent,
    attrs: { 'aria-label': `Израсходовано ${percentSpent(p)}%`, title: `Израсходовано ${percentSpent(p)}%` }
  });

  return el('tr', { className: isLow(p) ? 'is-low' : '' },
    el('th', { scope: 'row', textContent: p.name }),
    el('td', { className: 'num', textContent: money.format(p.budget), dataset: { label: 'Бюджет' } }),
    el('td', { className: 'num', textContent: money.format(p.spent), dataset: { label: 'Потрачено' } }),
    el('td', { dataset: { label: 'Остаток' } },
      el('div', { className: 'remaining-cell' }, el('span', { textContent: money.format(p.remaining) }), meter)),
    el('td', { className: 'actions' },
      el('div', { className: 'row-actions' },
        actionButton('Расходы', 'expenses', p, 'Расходы проекта', 'btn-primary'),
        actionButton('Изменить', 'edit', p, 'Изменить проект'),
        actionButton('Удалить', 'delete', p, 'Удалить проект', 'btn-danger'))));
}

// Один обработчик на всю таблицу (делегирование событий)
$('#project-rows').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const project = state.projects.find((p) => p.id === Number(button.dataset.id));
  if (button.dataset.action === 'expenses') openExpenses(project);
  if (button.dataset.action === 'edit') openProjectDialog(project);
  if (button.dataset.action === 'delete') deleteProject(project);
});

$('#search').addEventListener('input', renderProjects);
$('#filter').addEventListener('change', renderProjects);

async function deleteProject(project) {
  if (!confirm(`Удалить проект «${project.name}» вместе со всеми расходами?`)) return;
  try {
    await api('DELETE', `/api/projects/${project.id}`);
    toast('Проект удалён');
    loadProjects();
  } catch (err) {
    toast(err.message, true);
  }
}

// ---------- Окно «Проект» (создание и редактирование) ----------

function openProjectDialog(project = null) {
  const form = $('#project-form');
  form.reset();
  form.querySelector('.form-error').textContent = '';
  state.editingId = project ? project.id : null;
  $('#project-dialog-title').textContent = project ? 'Изменить проект' : 'Новый проект';
  if (project) {
    form.elements.namedItem('name').value = project.name;
    form.elements.namedItem('budget').value = project.budget;
  }
  $('#project-dialog').showModal();
}

$('#new-project').addEventListener('click', () => openProjectDialog());

$('#project-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  const data = Object.fromEntries(new FormData(form));
  const body = { name: data.name, budget: Number(data.budget) };
  try {
    if (state.editingId) {
      await api('PUT', `/api/projects/${state.editingId}`, body);
      toast('Проект обновлён');
    } else {
      await api('POST', '/api/projects', body);
      toast('Проект создан');
    }
    $('#project-dialog').close();
    loadProjects();
  } catch (err) {
    form.querySelector('.form-error').textContent = err.message;
  }
});

// ---------- Окно «Расходы» ----------

async function openExpenses(project) {
  state.expenseProjectId = project.id;
  const form = $('#expense-form');
  form.reset();
  form.querySelector('.form-error').textContent = '';
  form.elements.namedItem('date').value = today();
  try {
    await renderExpenses();
    $('#expense-dialog').showModal();
  } catch (err) {
    toast(err.message, true);
  }
}

async function renderExpenses() {
  const project = await api('GET', `/api/projects/${state.expenseProjectId}`);
  $('#expense-dialog-title').textContent = `Расходы: ${project.name}`;
  $('#expense-remaining').textContent =
    `Бюджет ${money.format(project.budget)} · осталось ${money.format(project.remaining)}`;

  const items = project.expenses.map((e) =>
    el('li', {},
      el('div', { className: 'expense-info' },
        el('span', {}, el('strong', { textContent: money.format(e.amount) }), ` — ${e.description}`),
        el('time', { dateTime: e.date, textContent: formatDate(e.date) })),
      el('button', {
        type: 'button',
        className: 'btn btn-small btn-danger',
        textContent: 'Удалить',
        dataset: { id: e.id },
        attrs: { 'aria-label': `Удалить расход «${e.description}»` }
      })));

  $('#expense-list').replaceChildren(
    ...(items.length ? items : [el('li', { className: 'muted', textContent: 'Расходов пока нет' })]));
}

$('#expense-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  const data = Object.fromEntries(new FormData(form));
  const errorBox = form.querySelector('.form-error');
  try {
    await api('POST', `/api/projects/${state.expenseProjectId}/expenses`, {
      amount: Number(data.amount),
      description: data.description,
      date: data.date
    });
    errorBox.textContent = '';
    form.elements.namedItem('amount').value = '';
    form.elements.namedItem('description').value = '';
    await renderExpenses();
    loadProjects();
  } catch (err) {
    errorBox.textContent = err.message;
  }
});

$('#expense-list').addEventListener('click', async (event) => {
  const button = event.target.closest('button[data-id]');
  if (!button || !confirm('Удалить этот расход?')) return;
  try {
    await api('DELETE', `/api/expenses/${button.dataset.id}`);
    await renderExpenses();
    loadProjects();
  } catch (err) {
    $('#expense-form .form-error').textContent = err.message;
  }
});

// ---------- Общее для модальных окон ----------

for (const dialog of document.querySelectorAll('dialog')) {
  // клик по затемнённому фону закрывает окно
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
}
for (const button of document.querySelectorAll('[data-close]')) {
  button.addEventListener('click', () => button.closest('dialog').close());
}

// ---------- Табы ----------

const tabs = [...document.querySelectorAll('[role="tab"]')];

function selectTab(tab) {
  for (const t of tabs) {
    const selected = t === tab;
    t.setAttribute('aria-selected', String(selected));
    t.tabIndex = selected ? 0 : -1;
    document.getElementById(t.getAttribute('aria-controls')).hidden = !selected;
  }
  tab.focus();
  if (tab.id === 'tab-reports') loadReport().catch((err) => toast(err.message, true));
}

tabs.forEach((tab, index) => {
  tab.addEventListener('click', () => selectTab(tab));
  // стрелки влево и вправо переключают табы
  tab.addEventListener('keydown', (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (step) selectTab(tabs[(index + step + tabs.length) % tabs.length]);
  });
});

// ---------- Отчёты и диаграмма ----------

async function loadReport() {
  const { totals, byProject, byMonth } = await api('GET', '/api/reports/summary');

  $('#totals').replaceChildren(...[
    ['Проектов', totals.projects],
    ['Общий бюджет', money.format(totals.budget)],
    ['Потрачено', money.format(totals.spent)],
    ['Остаток', money.format(totals.remaining)]
  ].map(([label, value]) =>
    el('div', { className: 'card' }, el('dt', { textContent: label }), el('dd', { textContent: value }))));

  renderChart(byProject);

  $('#month-rows').replaceChildren(...byMonth.map((m) =>
    el('tr', {},
      el('th', { scope: 'row', textContent: formatMonth(m.month) }),
      el('td', { className: 'num', textContent: m.count }),
      el('td', { className: 'num', textContent: money.format(m.total) }))));
}

// Горизонтальная диаграмма: полоса = бюджет, заливка = потрачено
function renderChart(projects) {
  if (projects.length === 0) {
    $('#chart').replaceChildren(el('li', { className: 'muted', textContent: 'Нет данных' }));
    return;
  }
  const maxBudget = Math.max(...projects.map((p) => p.budget), 1);

  $('#chart').replaceChildren(...projects.map((p) => {
    const percent = percentSpent(p);
    const track = el('div', { className: 'bar-track' },
      el('div', { className: percent >= 80 ? 'bar-fill warn' : 'bar-fill' }));
    track.style.width = `${(p.budget / maxBudget) * 100}%`;
    track.firstChild.style.width = `${Math.min(percent, 100)}%`;

    return el('li', {},
      el('div', { className: 'bar-head' },
        el('span', { textContent: p.name }),
        el('span', { textContent: `${money.format(p.spent)} из ${money.format(p.budget)} · ${percent}%` })),
      track);
  }));
}

loadProjects();
