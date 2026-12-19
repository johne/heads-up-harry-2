// Reminder and timer tools for the brain.
const { describeTime } = require("./time");

const whenText = at => {
  const d = new Date(at);
  const sameDay = d.toDateString() === new Date().toDateString();
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return sameDay ? `today at ${time}` : `${d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })} at ${time}`;
};

// "15:30" (+ optional "2026-12-14") -> ms timestamp. Without a date, a time
// that already passed today means tomorrow.
const parseAt = (atTime, date) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(atTime || "").trim());
  if (!m) return null;
  const d = date ? new Date(`${date}T00:00:00`) : new Date();
  if (Number.isNaN(d.getTime())) return null;
  d.setHours(Number(m[1]), Number(m[2]), 0, 0);
  if (!date && d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
  return d.getTime();
};

// minutes_from_now / at_time / date -> ms timestamp, or null.
const whenFrom = ({ minutes_from_now, at_time, date }) => {
  if (typeof minutes_from_now === "number" && minutes_from_now > 0) return Date.now() + minutes_from_now * 60000;
  if (at_time) return parseAt(at_time, date);
  return null;
};

const makeTools = reminders => [
  {
    name: "set_reminder",
    description:
      "Set a reminder or timer. Harry will say the reminder out loud when it's due. " +
      "If the user wants Harry to SAY or ANNOUNCE specific words later ('in 10 minutes say dinner is ready', " +
      "'at 6 pm tell everyone the movie is starting', 'remind me in 5 minutes, say: the pizza is done'), put just those words in say_exactly " +
      "(written the way Harry should speak them, without the quotes) and Harry will say exactly that, with no 'Reminder' in front. " +
      "(To switch a plug later, use schedule_plug instead.) " +
      "Give either minutes_from_now (for timers and 'in X minutes/hours') or at_time in 24-hour HH:MM local time (optionally with date YYYY-MM-DD).",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string", description: "What to remind about, e.g. 'flip the burgers'. For a plain timer use 'your timer is done'. Not needed with say_exactly." },
        say_exactly: { type: "string", description: "Exact words for Harry to say when it's due, e.g. 'Dinner is ready'. Only when the user asked him to say or announce something." },
        minutes_from_now: { type: "number", description: "Minutes from now. Use for timers and relative times." },
        at_time: { type: "string", description: "Local time in 24-hour HH:MM, e.g. '15:30'." },
        date: { type: "string", description: "Date YYYY-MM-DD, only if not today/the next occurrence." }
      },
      required: []
    },
    run: ({ text, say_exactly, minutes_from_now, at_time, date }) => {
      const at = whenFrom({ minutes_from_now, at_time, date });
      if (!at) return { error: "I need either minutes_from_now or at_time (HH:MM)." };
      // Spoken as written: capital first letter and an ending, so the voice
      // reads it as a sentence.
      let words = String(say_exactly || "").replace(/^["'“”]+|["'“”]+$/g, "").trim();
      if (words) words = words.charAt(0).toUpperCase() + words.slice(1) + (/[.!?]$/.test(words) ? "" : ".");
      if (!words && !text) return { error: "I need text (what to remind about) or say_exactly (what to say)." };
      if (words) {
        const r = reminders.add(words, at, null, { say: words });
        return { ok: true, will_say: r.say, when: whenText(r.at), now: describeTime() };
      }
      const r = reminders.add(text, at);
      return { ok: true, reminder: r.text, when: whenText(r.at), now: describeTime() };
    }
  },
  {
    name: "list_reminders",
    description: "List the reminders, timers and scheduled plug actions that are set.",
    parameters: { type: "object", properties: {} },
    run: () => {
      const items = reminders.list();
      return {
        count: items.length,
        reminders: items.map(r => ({
          text: r.text,
          when: whenText(r.at),
          ...(r.action ? { scheduled_action: true } : {}),
          ...(r.say ? { will_say_exactly: true } : {})
        }))
      };
    }
  },
  {
    name: "cancel_reminder",
    description: "Cancel reminders, timers or scheduled plug actions. Pass words from them (e.g. 'holiday lights') to cancel matching ones, or 'all' to cancel everything.",
    parameters: {
      type: "object",
      properties: { match: { type: "string", description: "Words from the reminder, or 'all'." } },
      required: ["match"]
    },
    run: ({ match }) => {
      const gone = reminders.cancel(match);
      return { cancelled: gone.map(r => r.text), remaining: reminders.list().length };
    }
  }
];

// schedule_plug: switch a plug (or group) later. Only offered when Harry has
// Wyze plugs. The switch itself happens when the reminder's "action" fires.
const makeScheduleTool = (reminders, setPlug) => ({
  name: "schedule_plug",
  description:
    "Turn a Wyze smart plug (or group) on or off LATER, e.g. 'turn off the holiday lights in an hour' or 'turn on the fan at 6 pm'. " +
    "Give minutes_from_now or at_time in 24-hour HH:MM local time (optionally with date YYYY-MM-DD).",
  parameters: {
    type: "object",
    properties: {
      name: { type: "string", description: "The plug's name as the user said it." },
      on: { type: "boolean", description: "true to turn on, false to turn off." },
      minutes_from_now: { type: "number", description: "Minutes from now." },
      at_time: { type: "string", description: "Local time in 24-hour HH:MM, e.g. '18:00'." },
      date: { type: "string", description: "Date YYYY-MM-DD, only if not today/the next occurrence." }
    },
    required: ["name", "on"]
  },
  run: async ({ name, on, minutes_from_now, at_time, date }) => {
    const at = whenFrom({ minutes_from_now, at_time, date });
    if (!at) return { error: "I need either minutes_from_now or at_time (HH:MM)." };
    const found = await setPlug.resolve(name, Boolean(on));
    if (found.error) return found;
    const text = `turn ${on ? "on" : "off"} ${found.name}`;
    const r = reminders.add(text, at, { tool: "set_plug", args: { name: found.name, on: Boolean(on) } });
    return { ok: true, scheduled: text, when: whenText(r.at) };
  }
});

module.exports = { makeTools, makeScheduleTool, parseAt, whenText, whenFrom };
