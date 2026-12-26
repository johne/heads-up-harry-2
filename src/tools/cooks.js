// Talks to the cooking app (another project on the home network): reads the meat
// probes, starts a cook by name and moves it to the next step. Off unless
// cooks.url is set in config. It uses the same web API as the app's own screens,
// described in the README under "Cooking app". The app decides what's allowed;
// Harry only makes sure he understood, and that a "skip it anyway" really came
// from the person.
// If cooks.plug names the smart plug that powers the app's Pi, starting a cook
// switches it on and waits for the app (cook-wake.js), and it isn't switched
// off during a cook without a yes.
const path = require("node:path");
const { makeWaker } = require("./cook-wake");
const { writeFileAtomic, readJson } = require("../util");
const CONFIRM_MS = 120000; // how long a "Skip it anyway?" can be answered

// One call to the app. Resolves with { status, body }; errors are plain words.
const call = async ({ url, timeoutMs = 5000 }, route, body) => {
  let res;
  try {
    res = await fetch(new URL(route, url), {
      method: body ? "POST" : "GET",
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body && JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs)
    });
    const data = await res.json();
    if (!data || typeof data !== "object") throw new Error("not an object");
    return { status: res.status, body: data };
  } catch (err) {
    if (err.name === "TimeoutError") throw Object.assign(new Error("The cooking app didn't answer in time."), { unsure: true, down: true });
    if (res) throw Object.assign(new Error("The cooking app sent back something unreadable."), { unsure: res.ok });
    const refused = ["ECONNREFUSED", "ENOTFOUND", "EHOSTUNREACH", "EAI_AGAIN"].includes(err.cause && err.cause.code);
    throw Object.assign(new Error("I can't reach the cooking app. It may be off."), { unsure: !refused, down: true });
  }
};

const words = s => String(s || "").toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];

// The one saved food that fits what was said: the same name, or the only one
// that contains it or is contained in it. Otherwise null.
const findFood = (foods, name) => {
  const said = words(name).join(" ");
  if (!said) return null;
  const same = foods.filter(f => words(f).join(" ") === said);
  if (same.length) return same[0];
  const inside = (a, b) => ` ${a} `.includes(` ${b} `);
  const close = foods.filter(f => {
    const food = words(f).join(" ");
    return food && (inside(food, said) || inside(said, food));
  });
  return close.length === 1 ? close[0] : null;
};

// A probe that went quiet: its old temperatures are taken out, so he can't
// report them as if they were current.
const STALE_SEC = 120;
const checkProbe = p => {
  if (!p || typeof p !== "object" || !(p.secondsAgo > STALE_SEC)) return p;
  // The app sends a huge number for a probe it has never heard.
  const last = p.secondsAgo < 86400 ? `last heard ${Math.round(p.secondsAgo / 60)} minutes ago` : "not heard lately";
  return { name: p.name, problem: `NO CURRENT READING: ${last}, out of range or off` };
};

// Does what someone said fit the step they'd be finishing? The small Gemini
// model once took "I've put the foil on" as finishing "Check it's tender", so
// this is checked here. Words for the same job count as the same.
const JOBS = [
  /^(wrap\w*|cover\w*|foil\w*|paper|tent\w*)$/,
  /^(bast\w*|mop\w*|spritz\w*|spray\w*|brush\w*|glaz\w*|sauc\w*)$/,
  /^(check\w*|test\w*|tender\w*|look\w*|inspect\w*)$/,
  /^(flip\w*|turn\w*|rotat\w*)$/,
  /^(unwrap\w*|uncover\w*)$/,
  /^(season\w*|rub\w*|salt\w*)$/,
  /^(slic\w*|carv\w*|shred\w*|pull|cut\w*)$/,
  /^(rest|rests|resting|rested|out|took|take|taken|remov\w*)$/ // "Take it out to rest"
];
const GENERAL = /^(next|step|steps|done|finished|finish|complete|completed|ready|continue|advance|skip|forward)$/;
const jobs = text => new Set(words(text).flatMap(w => JOBS.flatMap((job, i) => (job.test(w) ? [i] : []))));
const fits = (said, step) => {
  const did = jobs(said);
  if (did.size) return [...jobs(step)].some(j => did.has(j));
  const inStep = new Set(words(step).filter(w => w.length > 3));
  return words(said).some(w => GENERAL.test(w) || inStep.has(w));
};
const saysNo = text => /^(no|nope|nah|not|dont|wait|stop|leave)$/.test(words(String(text || "").replace(/['’]/g, ""))[0] || "");

// Names of probes without a current reading; "any probe" if none were heard.
const quietProbes = probes => {
  if (!Array.isArray(probes) || !probes.length) return ["any probe"];
  return probes.map(checkProbe).filter(p => p && p.problem).map(p => p.name || "a probe");
};

// The app takes a cook on, but only starts it once it hears both probes.
const NOT_STARTED = "NOT started yet: it starts by itself once the food and both probes are in the oven. Nothing is wrong";
const awaitsProbes = cook => Boolean(cook && cook.step && cook.step.waitingFor === "probes");

// What to say when the app has taken a cook on. Null if the app has Harry say
// it: it announces every start itself, unless his alerts are off for that cook.
const news = (food, cook) => {
  if (awaitsProbes(cook)) return `The pizza oven is ready. Get the ${food} ready, and put both probes in.`;
  if (cook.notify && cook.notify.harry) return null;
  return `The ${food} has started.${cook.step && cook.step.name ? ` First step: ${cook.step.name}.` : ""}`;
};

// The app's estimates are often 10% off and sometimes 30%, so they're rounded
// and always "around".
const roughly = minutes => {
  if (minutes < 3) return "any minute now";
  const m = minutes < 10 ? Math.round(minutes) : Math.round(minutes / 5) * 5;
  const [h, rest] = [Math.floor(m / 60), m % 60];
  return `around ${[h && `${h} hour${h > 1 ? "s" : ""}`, rest && `${rest} minutes`].filter(Boolean).join(" ")}`;
};
const clockTime = (minutes, now) => {
  const five = 300000;
  const at = new Date(Math.round((now + minutes * 60000) / five) * five);
  const time = at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const days = Math.round((new Date(at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86400000);
  return days === 0 ? time : days === 1 ? `${time} tomorrow` : `${time} in ${days} days`;
};

// When everything is done, rests included. If a later step has no estimate the
// app's total is only part of the time. If this step's time isn't known, or
// the temperature has stalled, no time is given at all.
const readyWhen = ({ step, estimate }, now) => {
  const byTemperature = step && step.waitingFor === "temperature";
  if (byTemperature && step.stalled) return "can't say: the temperature is barely rising right now, so don't give a time";
  const unknown = byTemperature && step.minutesLeft === null;
  if (unknown || !Number.isFinite(estimate.minutesLeft)) return "can't tell yet. Don't guess a time";
  const time = clockTime(estimate.minutesLeft, now);
  if (estimate.complete === true) return `around ${time}`;
  // An app that doesn't send this step's time: its total could leave out this step.
  if (byTemperature && step.minutesLeft === undefined) return "unknown: not every step has a time estimate. Don't guess one";
  return `no earlier than ${time} (a later step has no time estimate, so say "no earlier than")`;
};

const OVEN = { good: "just right", hot: "running too hot", cool: "running too cool", warming: "still warming up" };
const ovenNow = (oven, range) => {
  if (!oven || !Number.isFinite(oven.averageF)) return undefined;
  const { averageF, changeF, overMinutes, state } = oven;
  const wanted = range && range.low && range.high ? `, should be ${range.low} to ${range.high}` : "";
  const change = changeF ? `, ${changeF > 0 ? "up" : "down"} ${Math.abs(changeF)} degrees in ${overMinutes} minutes` : "";
  return `${OVEN[state] ? `${OVEN[state]}: ` : ""}${Math.round(averageF)} degrees${wanted}${change}`;
};

// The cook as the brain sees it: the app's estimates and oven readings in
// plain words, without its bookkeeping. Given the numbers, the small Gemini
// model once read a partial total out as the real time left.
const tidy = (cook, now = Date.now()) => {
  if (awaitsProbes(cook)) return { name: cook.name, state: NOT_STARTED, probesNotHeardYet: cook.step.missing };
  if (!cook || !cook.estimate) return cook;
  const { estimate, steps, stepIndex, id, startedAt, notify, oven, step, ...rest } = cook;
  const ovenText = ovenNow(oven, step && step.oven);
  let stepText = step;
  if (step) {
    const { minutesLeft, basis, stalled, estimatedMinutes, endsAt, oven: range, ...known } = step;
    stepText = known;
    if (step.waitingFor === "timer") stepText.minutesLeft = minutesLeft;
    if (step.waitingFor === "temperature") {
      if (stalled) stepText.timeLeft = "the temperature is barely rising right now, so it could take a while";
      else if (Number.isFinite(minutesLeft)) stepText.timeLeft = `${roughly(minutesLeft)}${minutesLeft < 3 ? "" : ` until it hits ${step.targetF} degrees`}`;
      else stepText.timeLeft = "can't tell yet. Don't guess";
    }
  }
  return { ...rest, step: stepText, ...(ovenText ? { ovenNow: ovenText } : {}), everythingReady: readyWhen(cook, now) };
};

// plugTools: Harry's Wyze tools, to switch cooks.plug. announce(text): head up,
// say this. If the plug can be switched, the list includes a more careful
// set_plug to use instead of the normal one.
const makeTools = (config, { plugTools = [], announce = () => {} } = {}) => {
  const options = config.cooks || {};
  if (!options.url) return [];
  const ask = async (route, body) => {
    const r = await call(options, route, body);
    if (r.status >= 400) throw Object.assign(new Error(r.body.error || "The cooking app said no."), { status: r.status });
    return r.body;
  };

  // The saved foods, also kept in a file so he knows them while the app is off.
  const foodsFile = config.dataDir && path.join(config.dataDir, "cooks.json");
  let known = (foodsFile && readJson(foodsFile, null)) || [];
  let knownAt = 0;
  const getFoods = async () => {
    const { foods } = await ask("/api/foods");
    const names = (Array.isArray(foods) ? foods : []).map(f => (f && f.name) || f).filter(f => typeof f === "string");
    if (foodsFile && JSON.stringify(names) !== JSON.stringify(known)) writeFileAtomic(foodsFile, JSON.stringify(names));
    known = names;
    knownAt = Date.now();
    return names;
  };

  const listPlugs = plugTools.find(t => t.name === "list_plugs");
  const setPlug = plugTools.find(t => t.name === "set_plug");
  const same = (a, b) => words(a).join(" ") === words(b).join(" ");
  // The plug that powers the app: { name, on, online }, null if there isn't
  // one, or { error }.
  const getPlug = async () => {
    if (!options.plug || !listPlugs || !setPlug) return null;
    const { plugs, error } = await listPlugs.run();
    if (error) return { error };
    return plugs.find(p => !p.group_of && same(p.name, options.plug)) || { error: `I can't find the ${options.plug} plug.` };
  };
  const waker = makeWaker({ ask, getFoods, findFood, news, announce, ...options.wake });
  // The app isn't answering: switch it on if it's off, and start the food once
  // it's up. err: what went wrong when asking it.
  const wakeAndStart = async (name, err) => {
    let food = name;
    if (known.length) {
      food = findFood(known, name);
      if (!food) return { error: `No single saved cook matches "${name}". Ask the user which one they mean.`, cooks: known };
    }
    const plug = await getPlug();
    if (!plug) throw err;
    if (plug.error) return plug;
    if (!plug.online) return { error: `The ${plug.name} plug isn't connected, so I can't switch it on.` };
    if (plug.on !== true) {
      const r = await setPlug.run({ name: plug.name, on: true });
      if (!r.ok) return r;
    }
    waker.begin(food);
    return {
      cookStarted: false,
      mustMention:
        plug.on === true
          ? `The cook has NOT started yet. Say the pizza oven is on but isn't answering yet, and you'll tell them when it's ready for the ${food}. Don't ask anything.`
          : `The cook has NOT started yet. Say you're waking the pizza oven, and you'll tell them when it's ready for the ${food}. Don't ask anything.`
    };
  };
  // It may have worked even though the answer got lost.
  const orUnsure = (err, what) => {
    if (err.unsure) return { error: `${err.message} ${what} may or may not have worked: check the app.` };
    throw err;
  };

  let said = null; // what the person just said
  let seen = null; // the step he last read, so he never finishes one he hasn't looked at
  let asked = null; // { stepId, skip, at }: what he has to ask them now
  let mayConfirm = null; // ...what he asked just before this, so this may be the "yes"
  let advanced = false; // one step per question
  const look = cook => {
    seen = (cook && cook.step) || null;
    return cook;
  };
  const askThem = (stepId, skip, question) => {
    asked = { stepId, skip, at: Date.now() };
    return { askTheUser: question };
  };

  return [
    {
      name: "get_cook_status",
      description:
        "Read the meat probes and the cook in progress: the temperatures inside the food and of the air around it, the current step and target, and what's next. " +
        "Use it for any question about how the food, meat, probes, smoker or pizza oven is doing. Temperatures are Fahrenheit. For when the food is ready, use everythingReady and keep its \"around\" or \"no earlier than\"; step.timeLeft is only for the current step. If the result has mustMention, say that too.",
      parameters: { type: "object", properties: {} },
      run: async () => {
        let status;
        try {
          status = await ask("/api/status");
        } catch (err) {
          if (!err.down) throw err;
          const food = waker.waitingFor();
          if (food) return { cook: `not started yet: the pizza oven is still waking up for the ${food}` };
          const plug = await getPlug();
          if (plug && plug.on === false) return { cook: "nothing is cooking", pizzaOven: "switched off. Don't switch it on unless they ask." };
          throw err;
        }
        if (Date.now() - knownAt > 600000) getFoods().catch(() => {}); // keep the saved list fresh
        const { cook = null, probes = [] } = status;
        const checked = (Array.isArray(probes) ? probes : []).map(checkProbe);
        // Quiet probes only matter while a step waits for a temperature: with
        // nothing cooking they're put away, and a rest is outside the oven.
        const matters = cook && (!cook.step || !cook.step.waitingFor || cook.step.waitingFor === "temperature");
        const quiet = matters && checked.length ? quietProbes(probes) : [];
        const mention = [
          ...(quiet.length ? [`Tell the user there's no current reading from ${quiet.join(" or ")}.`] : []),
          ...(cook && cook.step && cook.step.stalled ? ["Say the meat's temperature is barely rising right now, so there's no telling when it will be ready."] : [])
        ];
        return {
          cook: tidy(look(cook)) || "nothing is cooking",
          // Before the food is in, a quiet probe is normal: don't call it a problem.
          probes: awaitsProbes(cook) ? checked.filter(p => p && !p.problem) : checked,
          ...(mention.length ? { mustMention: mention.join(" ") } : {})
        };
      }
    },
    {
      name: "list_cooks",
      description: "List the saved cooks (foods with a cooking schedule), only when the user asks which there are.",
      parameters: { type: "object", properties: {} },
      run: async () => {
        try {
          return { cooks: await getFoods() };
        } catch (err) {
          if (!err.down || !known.length) throw err;
          return { cooks: known };
        }
      }
    },
    {
      name: "start_cook",
      description:
        "Start a saved cook by name, such as pulled pork. It switches the pizza oven on by itself if needed. Only when the user clearly asks to start cooking something. " +
        "Call it directly with the user's own words; don't look up the list first or complete the name for them. If it says no single cook matches, ask the user which one they mean and don't call it again until they answer.",
      parameters: {
        type: "object",
        properties: { name: { type: "string", description: "The food in exactly the words the user said: 'pork' if they said pork, not 'pulled pork'." } },
        required: ["name"]
      },
      run: async ({ name } = {}) => {
        if (!words(name).length) return { error: "Ask the user what to cook." };
        let foods;
        try {
          foods = await getFoods();
        } catch (err) {
          if (!err.down) throw err;
          return wakeAndStart(name, err);
        }
        if (!foods.length) return { error: "No foods are saved in the cooking app yet. They have to be added there first." };
        const food = findFood(foods, name);
        if (!food) return { error: `No single saved cook matches "${name || ""}". Ask the user which one they mean.`, cooks: foods };
        try {
          const { cook } = await ask("/api/cooks", { name: food });
          waker.cancel(); // in case it was still waiting to start something
          look(cook);
          const line = news(food, cook || {});
          if (awaitsProbes(cook)) return { ok: true, cookStarted: false, mustMention: `The cook has NOT started yet. Say: "${line}" Don't ask anything.` };
          if (!line) return { ok: true, started: food, mustMention: "Just say okay, in a few words: the start and the first step are announced separately in a moment." };
          return { ok: true, started: food, cook: tidy(cook) };
        } catch (err) {
          return orUnsure(err, `Starting the ${food}`);
        }
      }
    },
    {
      name: "finish_cook_step",
      description:
        "Finish the current step of the cook and move to the next one: when the user says they've done it (\"I've covered the pork\", \"the foil's on\", \"I checked it\") or says \"pizza oven, next step\". " +
        "Pizza oven is what they call the cooking app, whatever is cooking. First call get_cook_status and look at the current step. If the user only said next step, finish it. If they said what they did, finish it only if that's what the current step asks for; otherwise don't: tell them the current step and ask what they want. " +
        "If the result has askTheUser, nothing was done: ask them exactly that and stop. When they then say yes, call get_cook_status and this again with confirmed true.",
      parameters: {
        type: "object",
        properties: {
          stepId: { type: "string", description: "The id of the current step, from get_cook_status." },
          confirmed: { type: "boolean", description: "True only if you asked them about this step and they have just said yes." }
        },
        required: ["stepId"]
      },
      // Called when someone says something new (see src/brain/index.js).
      onQuestion: text => {
        said = text;
        mayConfirm = asked;
        asked = null;
        advanced = false;
      },
      run: async ({ stepId, confirmed } = {}) => {
        if (advanced) return { error: "One step at a time: a step was already finished just now." };
        if (!stepId || !seen || stepId !== seen.id || awaitsProbes({ step: seen })) {
          const cook = look((await ask("/api/status")).cook);
          if (awaitsProbes(cook)) return { error: `There's no step to finish. The ${cook.name} has ${NOT_STARTED}.`, cook: tidy(cook) };
          return cook
            ? { error: "Nothing was done. Look at the current step first, and call this again with its id only if it's the one the user means.", cook: tidy(cook) }
            : { error: "Nothing is cooking." };
        }
        // A yes only counts if he asked about this very step just before, so
        // the person had a chance to say no.
        const yes = confirmed === true && Boolean(mayConfirm) && mayConfirm.stepId === stepId && Date.now() - mayConfirm.at < CONFIRM_MS && !saysNo(said);
        const force = yes && mayConfirm.skip;
        if (!yes && !fits(said, seen.name)) {
          if (seen.waitingFor === "you") return askThem(stepId, false, `The step is "${seen.name}". Is that done?`);
          return { error: `Nothing was done: that isn't the current step. Tell them the current step is "${seen.name}".`, cook: { step: seen } };
        }
        let r;
        try {
          r = await call(options, "/api/cook/advance", { stepId, force });
        } catch (err) {
          return orUnsure(err, "Finishing the step");
        }
        const { reason, error, cook } = r.body;
        if (reason === "needs_confirmation") return askThem(stepId, true, error || "That step isn't finished. Skip it anyway?");
        if (reason === "step_changed") return { error: error || "That step is already finished.", cook: tidy(look(cook)) };
        if (r.status >= 400) return { error: error || "The cooking app said no." };
        advanced = true;
        look(cook);
        return cook
          ? { ok: true, cook: tidy(cook), ...(cook.step ? { mustMention: `Say what's next: "${cook.step.name}".` } : {}) }
          : { ok: true, cook: "that was the last step: the cook is finished" };
      }
    },
    ...(options.plug && listPlugs && setPlug
      ? [
          {
            name: "cancel_cook_start",
            description: "Stop a cook from starting while the pizza oven is still waking up, when the user changes their mind. It can't end a cook that is already going, and it isn't for switching the pizza oven off: use set_plug for that.",
            parameters: { type: "object", properties: {} },
            run: () => {
              const waiting = waker.waitingFor();
              if (!waiting) return { error: "No cook is waiting to start. One that's already going can only be ended in the cooking app. If they want the pizza oven switched off, use set_plug." };
              const food = waker.cancel();
              return food ? { ok: true, cancelled: food, pizzaOven: "still switched on" } : { error: `Too late: the ${waiting} is starting right now. End it in the cooking app.` };
            }
          },
          carefulPlug()
        ]
      : [])
  ];

  // Why the app's power shouldn't just be cut, or null if it's fine. No answer
  // from the app doesn't mean nothing is cooking: it may have crashed.
  async function whyNotOff() {
    for (const last of [false, true]) {
      try {
        const { cook } = await ask("/api/status");
        return cook ? `The ${cook.name || "food"} is ${awaitsProbes(cook) ? "waiting to start" : "still cooking"}.` : null;
      } catch {
        if (last) break;
        const plug = await getPlug();
        if (plug && plug.on === false) return null; // it's off already
      }
    }
    return "The cooking app isn't answering, so I can't tell if something is cooking.";
  }

  // set_plug, but it won't cut the app's power in the middle of a cook, or when
  // there might be one, unless the person was asked first and said yes.
  function carefulPlug() {
    let said = null;
    let asked = null; // { name, at }: he has to ask about this plug now
    let mayConfirm = null; // ...he asked about it just before this
    const groups = (config.wyze && config.wyze.groups) || {};
    const powersApp = name => same(name, options.plug) || Object.entries(groups).some(([g, members]) => same(g, name) && Array.isArray(members) && members.some(m => same(m, options.plug)));
    return {
      ...setPlug,
      description: `${setPlug.description} The ${options.plug} is one of the plugs, so use this to turn it off, even during a cook. If the result has askTheUser, nothing was switched: ask them exactly that, and call this again with confirmed true only after they say yes.`,
      parameters: {
        ...setPlug.parameters,
        properties: { ...setPlug.parameters.properties, confirmed: { type: "boolean", description: "True only if you asked them about this and they have just said yes." } }
      },
      onQuestion: text => {
        said = text;
        mayConfirm = asked;
        asked = null;
      },
      run: async ({ name, on, confirmed } = {}, { scheduled } = {}) => {
        if (on) return setPlug.run({ name, on });
        const found = await setPlug.resolve(name, false);
        if (found.error) return found;
        if (!powersApp(found.name)) return setPlug.run({ name, on });
        const yes = confirmed === true && Boolean(mayConfirm) && mayConfirm.name === found.name && Date.now() - mayConfirm.at < CONFIRM_MS && !saysNo(said);
        const problem = yes ? null : await whyNotOff();
        if (problem) {
          if (scheduled) return { error: problem };
          asked = { name: found.name, at: Date.now() };
          const question = `${problem} Turn the ${found.name} off anyway?`;
          return { askTheUser: question, error: question };
        }
        const r = await setPlug.run({ name, on });
        if (r.ok) waker.cancel();
        return r;
      }
    };
  }
};

module.exports = { makeTools, findFood, fits, tidy };
