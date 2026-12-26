// Starts a cook while the cooking app is still waking up: its Pi was just
// switched on, or isn't answering yet. Keeps trying in the background, so
// Harry can still talk, and announces how it went. His part ends there: the app
// starts the cook when it hears both probes, and tells him.
const { sleep } = require("../util");
const { log } = require("../log");

// ask(path, body): one call to the app; errors have down (no answer at all),
// unsure (it may have worked anyway) and status. getFoods(), findFood(foods,
// name) and news(food, cook), what to say or null, come from cooks.js.
// announce(text) says it.
const makeWaker = ({ ask, getFoods, findFood, news, announce, pollMs = 3000, waitMs = 180000 }) => {
  let job = null; // { food, cancelled, posting }

  const start = async j => {
    const deadline = Date.now() + waitMs;
    // Try until the app gives a real answer. null = cancelled.
    const keepTrying = async attempt => {
      while (!j.cancelled) {
        try {
          return await attempt();
        } catch (err) {
          if (!err.down && !(err.status >= 500)) throw err;
          if (Date.now() + pollMs > deadline) throw Object.assign(new Error("it never woke up"), { asleep: true });
        }
        await sleep(pollMs);
      }
      return null;
    };

    const foods = await keepTrying(getFoods);
    if (!foods) return null;
    const food = findFood(foods, j.food);
    if (!food) return `The pizza oven is awake, but it has no single saved cook called ${j.food}. Tell me again what to start.`;

    let unsure = false;
    const cook = await keepTrying(async () => {
      j.posting = true;
      try {
        return (await ask("/api/cooks", { name: food })).cook || {};
      } catch (err) {
        // The answer to an earlier try got lost, but that try worked.
        if (unsure && err.status === 409) {
          const now = (await ask("/api/status")).cook;
          if (now && now.name === food) return now;
        }
        unsure = unsure || Boolean(err.unsure);
        throw err;
      } finally {
        j.posting = false;
      }
    });
    return cook && news(food, cook);
  };

  const begin = food => {
    if (job && job.food === food) return;
    if (job) job.cancelled = true;
    const j = (job = { food, cancelled: false, posting: false });
    log("cooks", `waiting for the cooking app, to start ${food}`);
    start(j)
      .catch(err =>
        err.asleep ? `The pizza oven never woke up, so the ${food} hasn't started. Check its Pi.` : `I couldn't start the ${food}. ${err.message}`
      )
      .then(text => {
        if (job === j) job = null;
        log("cooks", text || `${food}: ${j.cancelled ? "cancelled" : "started; the app announces it"}`);
        if (text) return announce(text);
      })
      .catch(err => log("cooks", `couldn't announce it: ${err.message}`));
  };

  // Returns the food that won't be started now, or null if it's too late.
  const cancel = () => {
    if (!job || job.posting) return null;
    const { food } = job;
    job.cancelled = true;
    job = null;
    return food;
  };

  return { begin, cancel, waitingFor: () => (job ? job.food : null) };
};

module.exports = { makeWaker };
