'use strict';
/** Общие HTTP-хелперы: ошибки, asyncHandler, единый формат ответа об ошибке. */

class HttpError extends Error {
  /**
   * @param {number} status HTTP-статус
   * @param {string} code   машинный код (клиент ориентируется на него)
   * @param {string} message человекочитаемое сообщение
   * @param {object} [extra] доп. поля в ответе
   */
  constructor(status, code, message, extra = {}) {
    super(message || code);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

// eslint-disable-next-line no-unused-vars
function errorMiddleware(logger) {
  return (err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: err.code, message: err.message, ...err.extra });
    }
    // body-parser: некорректный JSON / слишком большое тело
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'bad_json', message: 'Некорректный JSON' });
    }
    if (err && err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'payload_too_large', message: 'Слишком большой запрос' });
    }
    logger.error('unhandled', req.method, req.originalUrl, err && err.stack ? err.stack : err);
    return res.status(500).json({ error: 'internal_error', message: 'Внутренняя ошибка сервера' });
  };
}

function createLogger(prefix = 'premium') {
  const fmt = (lvl, args) => [`[${new Date().toISOString()}] [${prefix}] [${lvl}]`, ...args];
  return {
    info: (...a) => console.log(...fmt('info', a)),
    warn: (...a) => console.warn(...fmt('warn', a)),
    error: (...a) => console.error(...fmt('error', a)),
  };
}

const silentLogger = { info() {}, warn() {}, error() {} };

module.exports = { HttpError, asyncHandler, errorMiddleware, createLogger, silentLogger };
