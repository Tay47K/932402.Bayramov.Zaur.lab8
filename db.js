// База данных: таблицы, CRUD-функции и отчёты
const path = require('path');
const { DatabaseSync } = require('node:sqlite'); // SQLite, встроенный в Node.js
const HttpError = require('./http-error');

const db = new DatabaseSync(path.join(__dirname, 'expenses.db'));

db.exec('PRAGMA foreign_keys = ON'); // включаем проверку внешних ключей
db.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    id     INTEGER PRIMARY KEY AUTOINCREMENT,
    name   TEXT    NOT NULL,
    budget REAL    NOT NULL CHECK (budget >= 0)
  );

  CREATE TABLE IF NOT EXISTS project_expenses (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id  INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    amount      REAL    NOT NULL CHECK (amount > 0),
    description TEXT    NOT NULL,
    date        TEXT    NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_expenses_project ON project_expenses(project_id);
`);

// Проект вместе с суммой расходов (spent) и остатком (remaining)
const PROJECT_WITH_TOTALS = `
  SELECT p.id, p.name, p.budget,
         ROUND(COALESCE(SUM(e.amount), 0), 2)            AS spent,
         ROUND(p.budget - COALESCE(SUM(e.amount), 0), 2) AS remaining
  FROM projects p
  LEFT JOIN project_expenses e ON e.project_id = p.id`;

// Запросы подготавливаются один раз и потом переиспользуются
const sql = {
  listProjects:  db.prepare(`${PROJECT_WITH_TOTALS} GROUP BY p.id ORDER BY p.name`),
  getProject:    db.prepare(`${PROJECT_WITH_TOTALS} WHERE p.id = ? GROUP BY p.id`),
  insertProject: db.prepare('INSERT INTO projects (name, budget) VALUES (?, ?)'),
  updateProject: db.prepare('UPDATE projects SET name = ?, budget = ? WHERE id = ?'),
  deleteProject: db.prepare('DELETE FROM projects WHERE id = ?'),

  listExpenses:  db.prepare('SELECT * FROM project_expenses WHERE project_id = ? ORDER BY date DESC, id DESC'),
  getExpense:    db.prepare('SELECT * FROM project_expenses WHERE id = ?'),
  insertExpense: db.prepare('INSERT INTO project_expenses (project_id, amount, description, date) VALUES (?, ?, ?, ?)'),
  deleteExpense: db.prepare('DELETE FROM project_expenses WHERE id = ?'),

  totalBudget:   db.prepare('SELECT COUNT(*) AS projects, ROUND(COALESCE(SUM(budget), 0), 2) AS budget FROM projects'),
  totalSpent:    db.prepare('SELECT COUNT(*) AS expenses, ROUND(COALESCE(SUM(amount), 0), 2) AS spent FROM project_expenses'),
  byMonth:       db.prepare(`
    SELECT substr(date, 1, 7) AS month, COUNT(*) AS count, ROUND(SUM(amount), 2) AS total
    FROM project_expenses GROUP BY month ORDER BY month`)
};

// Сравниваем деньги в копейках, чтобы не мешали ошибки округления дробей
const toCents = (value) => Math.round(value * 100);

// Выполнить fn в транзакции: либо всё сохранится, либо ничего
function transaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// ---------- Проекты ----------

function listProjects() {
  return sql.listProjects.all();
}

function getProject(id) {
  const project = sql.getProject.get(id);
  if (!project) throw new HttpError(404, 'Проект не найден');
  return project;
}

function createProject({ name, budget }) {
  const result = sql.insertProject.run(name, budget);
  return getProject(result.lastInsertRowid);
}

function updateProject(id, { name, budget }) {
  const project = getProject(id);
  if (toCents(budget) < toCents(project.spent)) {
    throw new HttpError(400, `Бюджет не может быть меньше уже потраченного (${project.spent})`);
  }
  sql.updateProject.run(name, budget, id);
  return getProject(id);
}

// Расходы проекта удалятся автоматически (ON DELETE CASCADE)
function deleteProject(id) {
  getProject(id);
  sql.deleteProject.run(id);
}

// ---------- Расходы ----------

function listExpenses(projectId) {
  getProject(projectId);
  return sql.listExpenses.all(projectId);
}

// Проверка остатка и вставка идут в одной транзакции
function addExpense(projectId, { amount, description, date }) {
  return transaction(() => {
    const project = getProject(projectId);
    if (toCents(amount) > toCents(project.remaining)) {
      throw new HttpError(400, `Сумма превышает остаток бюджета (доступно ${project.remaining})`);
    }
    const result = sql.insertExpense.run(projectId, amount, description, date);
    return sql.getExpense.get(result.lastInsertRowid);
  });
}

function deleteExpense(id) {
  const result = sql.deleteExpense.run(id);
  if (result.changes === 0) throw new HttpError(404, 'Расход не найден');
}

// ---------- Отчёты ----------

function getSummary() {
  const { projects, budget } = sql.totalBudget.get();
  const { expenses, spent } = sql.totalSpent.get();
  return {
    totals: { projects, expenses, budget, spent, remaining: Math.round((budget - spent) * 100) / 100 },
    byProject: listProjects(),
    byMonth: sql.byMonth.all()
  };
}

// ---------- Тестовые данные, если база пустая ----------

if (listProjects().length === 0) {
  const seed = [
    ['Сайт для клиента', 150000, [
      [45000, 'Дизайн макетов', '2026-10-05'],
      [60000, 'Вёрстка и фронтенд', '2026-11-12'],
      [12000, 'Хостинг и домен на год', '2026-12-01']
    ]],
    ['Мобильное приложение', 300000, [
      [120000, 'Разработка API', '2026-10-20'],
      [95000, 'Клиент для Android', '2026-11-25']
    ]],
    ['Маркетинг', 50000, [
      [18000, 'Реклама в соцсетях', '2026-11-03'],
      [24500, 'Контекстная реклама', '2026-12-02']
    ]]
  ];
  for (const [name, budget, expenses] of seed) {
    const project = createProject({ name, budget });
    for (const [amount, description, date] of expenses) {
      addExpense(project.id, { amount, description, date });
    }
  }
}

module.exports = {
  listProjects, getProject, createProject, updateProject, deleteProject,
  listExpenses, addExpense, deleteExpense, getSummary
};
