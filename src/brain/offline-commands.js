// When Gemini is unreachable, the small offline model is too weak to use
// tools reliably (in testing it "set" reminders without calling the tool).
// So common commands are recognised with simple patterns and run directly;
// only everything else goes to the offline model for a chat answer.
const { runTool } = require("../tools");
const { numberToWords } = require("../speech/text");

const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
// Every number word from zero to one hundred, plus "a", "an" and "half".
const WORD_NUMBERS = { a: 1, an: 1, half: 0.5, hundred: 100, "a hundred": 100, "one hundred": 100 };
ONES.forEach((w, n) => (WORD_NUMBERS[w] = n));
TENS.forEach((t, i) => {
  WORD_NUMBERS[t] = (i + 2) * 10;
  ONES.slice(1, 10).forEach((o, n) => (WORD_NUMBERS[`${t} ${o}`] = (i + 2) * 10 + n + 1));
});
const num = s => {
  if (s == null) return null;
  const t = String(s).toLowerCase().replace(/-/g, " ").trim();
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t);
  return WORD_NUMBERS[t] ?? null;
};
// Longest first, so "seventy five" isn't read as "seventy".
const numberPattern = words => `(\\d+(?:\\.\\d+)?|${words.sort((a, b) => b.length - a.length).map(w => w.replace(" ", "[ -]")).join("|")})`;
const NUM = numberPattern(Object.keys(WORD_NUMBERS));
// Not "a": "turn the volume a little lower" isn't volume 1.
const LEVEL = numberPattern(Object.keys(WORD_NUMBERS).filter(w => !["a", "an", "half"].includes(w)));

const minutesFrom = (n, unit) => (/hour/.test(unit) ? n * 60 : /sec/.test(unit) ? n / 60 : n);

// "3 pm", "3:30 pm", "15:30", "noon" -> "HH:MM"
const clock = s => {
  const t = s.toLowerCase().replace(/\./g, "").trim();
  if (t === "noon") return "12:00";
  if (t === "midnight") return "0:00";
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a m|p m)?$/.exec(t);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] || "00";
  const ap = (m[3] || "").replace(" ", "");
  if (ap === "pm" && h < 12) h += 12;
  if (ap === "am" && h === 12) h = 0;
  return `${h}:${min}`;
};

const say = async (tools, name, args, speak) => speak(await runTool(tools, name, args));

// "say", "announce", "tell everyone", "tell us"... (then the words to speak)
const SAY = "say|announce|tell (?:everyone|everybody|us|them|the kids|the family)(?: that)?";
const TIME = "(\\d{1,2}(?::\\d{2})?\\s*(?:a\\.?\\s?m\\.?|p\\.?\\s?m\\.?)?|noon|midnight)";
// Words to speak later: drop a leading "that", start with a capital, end with a full stop.
const spoken = words => {
  const w = words.replace(/^that /, "").trim();
  return w.charAt(0).toUpperCase() + w.slice(1) + ".";
};
const capital = s => String(s).charAt(0).toUpperCase() + String(s).slice(1);

const RULES = [
  {
    re: /\b(go to sleep|goodbye|good night|never ?mind|that'?s all|stop listening|go away)\b/,
    run: async (m, tools) => say(tools, "go_to_sleep", {}, () => "Back to my crypt, then.")
  },
  {
    re: /\bwhat(?:'s| is) the (?:date|day)\b|\bwhat day is it\b|\bwhat(?:'s| is) today\b/,
    run: async (m, tools) => say(tools, "get_time", {}, r => `It's ${r.date}.`)
  },
  {
    re: /\bwhat time is it\b|\bwhat(?:'s| is) the time\b|\btell me the time\b/,
    run: async (m, tools) => say(tools, "get_time", {}, r => `It's ${r.time}.`)
  },
  {
    re: new RegExp(`\\b(?:set )?(?:a )?timer (?:for )?${NUM} (seconds?|minutes?|mins?|hours?)\\b`),
    run: async (m, tools) =>
      say(tools, "set_reminder", { text: "your timer is done", minutes_from_now: minutesFrom(num(m[1]), m[2]) }, r =>
        r.error ? "I couldn't set that timer." : `Timer set. I'll tell you ${r.when}.`)
  },
  // "in 10 minutes say dinner is ready", "say dinner is ready in 10 minutes",
  // "at 6 pm tell everyone the movie is starting": speak exactly those words.
  {
    re: new RegExp(`\\b(?:remind me )?in ${NUM} (seconds?|minutes?|mins?|hours?) (?:${SAY}) (.+)|\\b(?:${SAY}) (.+?) in ${NUM} (seconds?|minutes?|mins?|hours?)$`),
    run: async (m, tools) => {
      const [words, n, unit] = m[3] ? [m[3], m[1], m[2]] : [m[4], m[5], m[6]];
      return say(tools, "set_reminder", { say_exactly: spoken(words), minutes_from_now: minutesFrom(num(n), unit) }, r =>
        r.error ? "I couldn't set that." : `${capital(r.when)}, I'll say: ${r.will_say}`);
    }
  },
  {
    re: new RegExp(`\\b(?:remind me )?at ${TIME} (?:${SAY}) (.+)|\\b(?:${SAY}) (.+?) at ${TIME}$`),
    run: async (m, tools) => {
      const [words, at] = m[2] ? [m[2], m[1]] : [m[3], m[4]];
      return say(tools, "set_reminder", { say_exactly: spoken(words), at_time: clock(at) }, r =>
        r.error ? "I couldn't set that." : `${capital(r.when)}, I'll say: ${r.will_say}`);
    }
  },
  {
    re: new RegExp(`\\bremind me (?:to )?(.+?) in ${NUM} (seconds?|minutes?|mins?|hours?)\\b|\\bin ${NUM} (seconds?|minutes?|mins?|hours?),? remind me (?:to )?(.+)`),
    run: async (m, tools) => {
      const [text, n, unit] = m[1] ? [m[1], m[2], m[3]] : [m[6], m[4], m[5]];
      return say(tools, "set_reminder", { text, minutes_from_now: minutesFrom(num(n), unit) }, r =>
        r.error ? "I couldn't set that reminder." : `I'll remind you to ${r.reminder} ${r.when}.`);
    }
  },
  {
    re: /\bremind me (?:to )?(.+?) at (\d{1,2}(?::\d{2})?\s*(?:a\.?\s?m\.?|p\.?\s?m\.?)?|noon|midnight)\b/,
    run: async (m, tools) =>
      say(tools, "set_reminder", { text: m[1], at_time: clock(m[2]) }, r =>
        r.error ? "I couldn't set that reminder." : `I'll remind you to ${r.reminder} ${r.when}.`)
  },
  {
    re: /\b(cancel|delete|clear|remove) (?:all )?(?:my |the )?(?:reminders?|timers?)\b(?: (?:about|for|to) (.+))?/,
    run: async (m, tools) =>
      say(tools, "cancel_reminder", { match: m[2] || "all" }, r =>
        r.cancelled.length ? `Cancelled ${numberToWords(r.cancelled.length)}.` : "There was nothing to cancel.")
  },
  {
    re: /\b(what|which|any) (?:are )?(?:my )?(reminders|timers)\b|\bdo i have any (reminders|timers)\b/,
    run: async (m, tools) =>
      say(tools, "list_reminders", {}, r =>
        r.count ? r.reminders.map(x => `${x.text}, ${x.when}`).join(". ") + "." : "You have no reminders. How peaceful.")
  },
  {
    re: new RegExp(`\\b(?:set )?(?:the )?volume (?:(?:up |down )?to )?${LEVEL}\\b`),
    run: async (m, tools) => say(tools, "set_volume", { level: num(m[1]) }, r => (r.error ? "I can't change my volume." : `Volume ${r.volume}.`))
  },
  {
    re: /\b(turn (?:it |the volume |yourself )?(up|down)|volume (up|down)|(louder)|(quieter|softer))\b/,
    run: async (m, tools) => {
      const up = m[2] === "up" || m[3] === "up" || m[4];
      return say(tools, "set_volume", { change: up ? 10 : -10 }, r => (r.error ? "I can't change my volume." : up ? "Louder." : "Quieter."));
    }
  },
  {
    // "turn off the holiday lights in 10 minutes" / "... at 11 pm"
    re: new RegExp(
      `\\b(?:turn|switch|power) (on|off) (?:the )?(.+?) (?:in ${NUM} (seconds?|minutes?|mins?|hours?)|at (\\d{1,2}(?::\\d{2})?\\s*(?:a\\.?\\s?m\\.?|p\\.?\\s?m\\.?)?|noon|midnight))\\b`
    ),
    needs: "schedule_plug",
    run: async (m, tools) => {
      const on = m[1] === "on";
      const args = { name: m[2].trim(), on };
      if (m[3]) args.minutes_from_now = minutesFrom(num(m[3]), m[4]);
      else args.at_time = clock(m[5]);
      return say(tools, "schedule_plug", args, r =>
        r.ok ? `I'll ${r.scheduled} ${r.when}.` : r.plugs ? `${r.error} I know ${r.plugs.join(", ")}.` : r.error);
    }
  },
  {
    // "turn off the porch light", "switch the fan on", "turn on fan"
    re: /\b(?:turn|switch|power) (on|off) (?:the )?(.+)|\b(?:turn|switch|power) (?:the )?(.+?) (on|off)\b/,
    needs: "set_plug",
    run: async (m, tools) => {
      const on = (m[1] || m[4]) === "on";
      const name = (m[2] || m[3]).trim();
      return say(tools, "set_plug", { name, on }, r =>
        r.ok ? `${r.plug} is ${on ? "on" : "off"}.` : r.plugs ? `${r.error} I know ${r.plugs.join(", ")}.` : r.error);
    }
  },
  {
    re: /\b(weather|forecast|rain|snow|temperature|how (?:hot|cold) is it|jacket|umbrella)\b/,
    run: async (m, tools, text) =>
      say(tools, "get_weather", {}, r => {
        if (r.error) return "I can't see the sky right now.";
        const day = /tomorrow/.test(text) ? r.days[1] : r.days[0];
        if (/tomorrow/.test(text)) {
          return `Tomorrow, ${day.conditions}, high of ${day.high}, low of ${day.low}, ${day.chance_of_precipitation_percent} percent chance of precipitation.`;
        }
        return `It's ${r.now.temperature} degrees and ${r.now.conditions}. Today's high is ${day.high} with a ${day.chance_of_precipitation_percent} percent chance of precipitation.`;
      })
  }
];

// Returns a spoken reply if `text` is a command we know, otherwise null.
const tryCommand = async (text, tools) => {
  // Punctuation becomes spaces; a colon only when it isn't inside a time
  // ("say: dinner is ready" vs "8:30").
  const t = text.toLowerCase().replace(/[?!.,;"“”]/g, " ").replace(/:(?!\d)/g, " ").replace(/\s+/g, " ").trim();
  const script = tools.find(x => x.name === "run_script");
  if (script) {
    for (const name of script.parameters.properties.name.enum) {
      if (new RegExp(`\\b(run|start|do|execute)\\b.*\\b${name.toLowerCase().replace(/[-_]/g, "[ -_]?")}\\b`).test(t)) {
        return say(tools, "run_script", { name }, r => (r.ok ? `Done. ${name} has run.` : `${name} failed.`));
      }
    }
  }
  for (const rule of RULES) {
    if (rule.needs && !tools.some(x => x.name === rule.needs)) continue;
    const m = rule.re.exec(t);
    if (m) return rule.run(m, tools, t);
  }
  return null;
};

module.exports = { tryCommand, clock };
