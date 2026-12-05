// Jembatan sederhana ke Socket.IO supaya modul lain tidak perlu tahu instance `io`.
let io = null;
module.exports = {
  setIO(instance) {
    io = instance;
  },
  emit(event, payload) {
    if (io) io.emit(event, payload);
  },
};
