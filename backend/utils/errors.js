class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
// Bungkus handler async supaya error masuk ke error middleware Express.
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

module.exports = { HttpError, wrap };
