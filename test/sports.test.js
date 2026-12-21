const test = require("node:test");
const assert = require("node:assert");
const { makeTool, matchScore } = require("../src/tools/sports");

const team = (id, location, name, abbreviation) => ({ id, location, name, nickname: name, abbreviation, displayName: `${location} ${name}`, shortDisplayName: name });
const game = (id, date, state, home, away) => ({
  id,
  date,
  competitions: [{
    status: { type: { state, completed: state === "post", shortDetail: state === "in" ? "3rd Qtr 5:12" : "Final" } },
    broadcasts: [{ media: { shortName: "Fox" } }],
    competitors: [
      { id: home[0], homeAway: "home", team: { id: home[0], displayName: home[1] }, score: { displayValue: home[2] }, winner: home[2] > away[2] },
      { id: away[0], homeAway: "away", team: { id: away[0], displayName: away[1] }, score: { displayValue: away[2] }, winner: away[2] > home[2] }
    ]
  }]
});

const NOW = Date.parse("2026-12-20T22:00:00Z");
const data = {
  "football/college-football/teams": { sports: [{ leagues: [{ abbreviation: "NCAAF", teams: [{ team: team("22", "Louisville", "Cardinals", "LOU") }, { team: team("20", "New York", "Jets", "NYJ") }] }] }] },
  "baseball/mlb/teams": { sports: [{ leagues: [{ abbreviation: "MLB", teams: [{ team: team("24", "St. Louis", "Cardinals", "STL") }] }] }] },
  "football/college-football/teams/22/schedule": {
    events: [
      game("1", "2026-12-13T21:00Z", "post", ["22", "Louisville Cardinals", "20"], ["9", "Rams", "17"]),
      game("2", "2026-12-20T21:00Z", "post", ["22", "Louisville Cardinals", "14"], ["20", "New York Jets", "35"]),
      game("3", "2026-12-27T18:00Z", "pre", ["18", "New Orleans Saints", "0"], ["22", "Louisville Cardinals", "0"])
    ]
  },
  "baseball/mlb/teams/24/schedule": { events: [] }
};
const fakeFetch = async url => {
  const key = url.replace(/^.*\/sports\//, "").replace(/\?.*$/, "");
  if (!data[key]) return { ok: false, status: 404 };
  return { ok: true, json: async () => data[key] };
};
const config = { sports: { favorites: ["Louisville Cardinals"], leagues: { ncaaf: "football/college-football", mlb: "baseball/mlb" } } };

test("sports: team names match by full name, nickname, abbreviation or city", () => {
  const lou = team("22", "Louisville", "Cardinals", "LOU");
  assert.equal(matchScore(lou, "Louisville Cardinals"), 4);
  assert.equal(matchScore(lou, "cardinals"), 3);
  assert.equal(matchScore(lou, "LOU"), 3);
  assert.equal(matchScore(lou, "the louisville cardinals"), 2);
  assert.equal(matchScore(lou, "Louisville"), 1);
  assert.equal(matchScore(lou, "Jets"), 0);
});

test("sports: a team's last result and next game, the owner's team first", async () => {
  const tool = makeTool(config, { fetchImpl: fakeFetch, now: () => NOW });
  const { teams } = await tool.run({ team: "Cardinals" });
  assert.deepEqual(teams.map(t => t.team), ["Louisville Cardinals", "St. Louis Cardinals"]);
  const lou = teams[0];
  assert.equal(lou.ownersTeam, true);
  assert.equal(lou.lastGame.result, "lost");
  assert.deepEqual(lou.lastGame.teams.map(t => t.score), ["14", "35"]);
  assert.equal(lou.nextGame.state, "not started");
  assert.equal(lou.nextGame.teams[1].score, undefined);
  assert.equal(lou.nextGame.tv, "Fox");
  assert.equal(teams[1].note, "No games found for this season.");
});

test("sports: unknown teams and leagues give a plain error", async () => {
  const tool = makeTool(config, { fetchImpl: fakeFetch, now: () => NOW });
  assert.match((await tool.run({ team: "Zorps" })).error, /No team called Zorps/);
  assert.match((await tool.run({ league: "cricket" })).error, /unknown league/);
});
