// Tiny logger: "12:34:56 [body] message {data}". Goes to stdout; pm2 rotates it.
const log = (area, msg, data) => {
  const t = new Date().toTimeString().slice(0, 8);
  if (data === undefined) console.log(`${t} [${area}] ${msg}`);
  else console.log(`${t} [${area}] ${msg}`, data);
};

module.exports = { log };
