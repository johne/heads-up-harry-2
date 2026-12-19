const describeTime = (date = new Date()) => ({
  time: date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }),
  date: date.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" }),
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone
});

module.exports = {
  name: "get_time",
  description: "Get the current local time and date.",
  parameters: { type: "object", properties: {} },
  run: () => describeTime(),
  describeTime
};
