// Reminders, timers and scheduled actions. Saved to data/reminders.json
// (written atomically, so pulling Harry's plug can't corrupt it). Emits "due"
// when a spoken reminder goes off, and "action" when a scheduled action
// (e.g. switching a plug later) is due.
// Reminders that came due while Harry was unplugged are returned by
// takeMissed() at startup.
const EventEmitter = require("node:events");
const path = require("node:path");
const { writeFileAtomic, readJson } = require("./util");
const { log } = require("./log");

const MAX_DELAY = 2 ** 31 - 1; // setTimeout limit (~24.8 days)

class Reminders extends EventEmitter {
  constructor(dataDir) {
    super();
    this.file = path.join(dataDir, "reminders.json");
    this.items = readJson(this.file, []); // [{ id, text, at (ms), action?, say? }]
    this.timers = new Map();
  }

  save() {
    writeFileAtomic(this.file, JSON.stringify(this.items, null, 2));
  }

  // Removes and returns reminders whose time passed while Harry was off.
  takeMissed(now = Date.now()) {
    const missed = this.items.filter(r => r.at <= now);
    if (missed.length) {
      this.items = this.items.filter(r => r.at > now);
      this.save();
    }
    return missed;
  }

  start() {
    for (const r of this.items) this._schedule(r);
  }

  _schedule(r) {
    const delay = r.at - Date.now();
    const timer = setTimeout(() => {
      if (delay > MAX_DELAY) return this._schedule(r); // far future: re-arm
      this.timers.delete(r.id);
      this.items = this.items.filter(x => x.id !== r.id);
      this.save();
      log("reminders", `due: ${r.text}`);
      this.emit(r.action ? "action" : "due", r);
    }, Math.min(Math.max(delay, 0), MAX_DELAY));
    this.timers.set(r.id, timer);
  }

  // action (optional): { tool, args } to run instead of speaking.
  // say (optional): exact words to speak when due, instead of "Reminder. <text>."
  add(text, at, action = null, { say } = {}) {
    const r = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      text,
      at,
      ...(action ? { action } : {}),
      ...(say ? { say } : {})
    };
    this.items.push(r);
    this.items.sort((a, b) => a.at - b.at);
    this.save();
    this._schedule(r);
    return r;
  }

  list() {
    return [...this.items];
  }

  // Cancels reminders whose text contains `match` (all of them if match is
  // empty or "all"). Returns what was cancelled.
  cancel(match) {
    const m = (match || "").toLowerCase().trim();
    const hit = r => !m || m === "all" || r.text.toLowerCase().includes(m);
    const gone = this.items.filter(hit);
    for (const r of gone) {
      clearTimeout(this.timers.get(r.id));
      this.timers.delete(r.id);
    }
    this.items = this.items.filter(r => !hit(r));
    this.save();
    return gone;
  }

  stop() {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }
}

module.exports = Reminders;
