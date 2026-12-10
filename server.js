const express = require('express');
const path = require('path');
const db = require('./db');
const HttpError = require('./http-error');

const app = express();
const PORT = process.env.PORT || 3008;

app.use(express.json()); // JSON из тела запроса → req.body
app.use(express.static(path.join(__dirname, 'public')));

// ---------- Проверка входных данных ----------

const round2 = (n) => Math.round(n * 100) / 100;

// Сегодняшняя дата по местному времени: ГГГГ-ММ-ДД
function today() {
  const now = new Date();
  return new Date(now - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function parseId(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'id должен быть целым числом больше 0');
  return id;
}

function parseMoney(value, field, allowZero) {
  const amount = Number.isFinite(value) ? round2(value) : NaN;
  const ok = (amount > 0 || (allowZero && amount === 0)) && amount <= 1e12;
  if (!ok) {
    throw new HttpError(400, `Поле ${field}: нужно число ${allowZero ? 'не меньше 0' : 'больше 0'}`);
  }
  return amount;
}

function parseText(value, field, maxLength) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new HttpError(400, `Поле ${field} обязательно`);
  if (text.length > maxLength) throw new HttpError(400, `Поле ${field}: не длиннее ${maxLength} символов`);
  return text;
}

function parseDate(value) {
  if (value === undefined || value === '') return today();
  const date = new Date(value);
  const ok = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  if (!ok) throw new HttpError(400, 'Поле date: нужна дата в формате ГГГГ-ММ-ДД');
  return value;
}

function parseProject(body = {}) {
  return {
    name: parseText(body.name, 'name', 100),
    budget: parseMoney(body.budget, 'budget', true)
  };
}

function parseExpense(body = {}) {
  return {
    amount: parseMoney(body.amount, 'amount', false),
    description: parseText(body.description, 'description', 200),
    date: parseDate(body.date)
  };
}

// ---------- Проекты ----------

app.get('/api/projects', (req, res) => {
  res.json(db.listProjects());
});

app.get('/api/projects/:id', (req, res) => {
  const id = parseId(req.params.id);
  res.json({ ...db.getProject(id), expenses: db.listExpenses(id) });
});

app.post('/api/projects', (req, res) => {
  res.status(201).json(db.createProject(parseProject(req.body)));
});

app.put('/api/projects/:id', (req, res) => {
  res.json(db.updateProject(parseId(req.params.id), parseProject(req.body)));
});

app.delete('/api/projects/:id', (req, res) => {
  db.deleteProject(parseId(req.params.id));
  res.json({ message: 'Проект удалён' });
});

// ---------- Расходы ----------

app.get('/api/projects/:id/expenses', (req, res) => {
  res.json(db.listExpenses(parseId(req.params.id)));
});

app.post('/api/projects/:id/expenses', (req, res) => {
  res.status(201).json(db.addExpense(parseId(req.params.id), parseExpense(req.body)));
});

app.delete('/api/expenses/:id', (req, res) => {
  db.deleteExpense(parseId(req.params.id));
  res.json({ message: 'Расход удалён' });
});

// ---------- Отчёты ----------

app.get('/api/reports/summary', (req, res) => {
  res.json(db.getSummary());
});

// ---------- Ошибки ----------

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Маршрут не найден' });
});

// Обработчик ошибок: у него 4 аргумента, поэтому Express отправляет сюда все ошибки
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Некорректный JSON' });
  }
  const status = err.status || 500;
  if (status === 500) console.error(err);
  res.status(status).json({ error: status === 500 ? 'Внутренняя ошибка сервера' : err.message });
});

app.listen(PORT, () => console.log(`Server: http://localhost:${PORT}`));
