// Dedicated async SQLite connection keeps cache contention off the pickup database.
module.exports = function openCache(path, ttl, cleanupMinutes) {
  const sqlite = require("sqlite3");
  let db;
  const ready = new Promise((resolve, reject) => {
    db = new sqlite.Database(path, err => err ? reject(err) : resolve());
  });
  function query(method, sql, ...params) {
    return new Promise((resolve, reject) => {
      db[method](sql, params, (err, row) => err ? reject(err) : resolve(row));
    });
  }
  const initialized = ready.then(() => {
    db.configure("busyTimeout", 250);
    return query("run", "CREATE TABLE IF NOT EXISTS translations (digest TEXT PRIMARY KEY, language TEXT, text TEXT, created INTEGER)");
  });
  async function cleanup() {
    await initialized;
    await query("run", "DELETE FROM translations WHERE created <= ?", Date.now() - ttl);
  }
  const sweep = () => cleanup().catch(() => console.warn("[translation] cache maintenance failed"));
  sweep();
  const timer = setInterval(sweep, cleanupMinutes * 60000);
  timer.unref();
  return {
    async get(key) {
      await initialized;
      return query("get", "SELECT language, text FROM translations WHERE digest = ? AND created > ?", key, Date.now() - ttl);
    },
    async put(key, result) {
      await initialized;
      await query("run", "INSERT OR REPLACE INTO translations VALUES (?, ?, ?, ?)", key, result.language, result.text, Date.now());
    },
    cleanup,
    close() {
      clearInterval(timer);
      return new Promise((resolve, reject) => db.close(err => err ? reject(err) : resolve()));
    },
  };
};
