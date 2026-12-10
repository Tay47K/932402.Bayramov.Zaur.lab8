// Ошибка с HTTP-кодом: её бросают проверки и функции БД,
// а обработчик ошибок в server.js превращает её в JSON-ответ
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

module.exports = HttpError;
