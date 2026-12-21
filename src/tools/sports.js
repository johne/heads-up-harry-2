// Sports scores and schedules from ESPN's public scoreboard data: free, no key.
// It isn't an official, documented service, so it could change without notice;
// if it does, Harry says he couldn't get the scores.
const { log } = require("../log");

const BASE = "https://site.api.espn.com/apis/site/v2/sports";
const DAY = 24 * 3600 * 1000;

const getJson = async (url, fetchImpl = fetch) => {
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`the sports service returned ${res.status}`);
  return res.json();
};

const norm = s => String(s || "").toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();

// How well a team matches what was asked: 0 = not at all.
const matchScore = (team, query) => {
  const q = norm(query);
  if (!q) return 0;
  const full = norm(team.displayName);
  if (full === q) return 4;
  if ([team.name, team.nickname, team.shortDisplayName, team.abbreviation].some(x => norm(x) === q)) return 3;
  if (norm(team.location) === q) return 1; // "Denver": every Denver team
  if (full.includes(q) || q.includes(full)) return 2;
  return 0;
};

const when = iso =>
  new Date(iso).toLocaleString("en-US", { weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });

// One game, from the team's point of view when `teamId` is given.
const describeGame = (event, teamId) => {
  const c = event.competitions[0];
  const status = c.status.type;
  const sides = c.competitors.map(t => ({
    team: t.team.displayName,
    id: t.team.id || t.id,
    homeAway: t.homeAway,
    score: t.score && typeof t.score === "object" ? t.score.displayValue : t.score,
    winner: t.winner
  }));
  const game = {
    when: when(event.date),
    state: status.state === "pre" ? "not started" : status.state === "in" ? "in progress" : "final",
    // For a game on now this is the clock, like "3rd Qtr 5:12". Before a game it's
    // the start time in ESPN's time zone, which "when" already gives locally.
    ...(status.state === "pre" ? {} : { detail: status.shortDetail || status.detail }),
    teams: sides.map(({ team, homeAway, score }) => ({ team, homeAway, ...(status.state === "pre" ? {} : { score }) }))
  };
  const tv = (c.broadcasts || []).map(b => (b.media && b.media.shortName) || (b.names || [])[0]).filter(Boolean);
  if (status.state !== "post" && tv.length) game.tv = [...new Set(tv)].join(", ");
  const us = sides.find(s => String(s.id) === String(teamId));
  if (us && status.state === "post") game.result = us.winner ? "won" : sides.every(s => s.score === us.score) ? "tied" : "lost";
  return game;
};

const makeTool = (config, { fetchImpl = fetch, now = () => Date.now() } = {}) => {
  const leagues = (config.sports && config.sports.leagues) || {};
  const favorites = ((config.sports && config.sports.favorites) || []).map(norm);
  const teamCache = new Map(); // league key -> { at, teams, name }

  const teamsOf = async key => {
    const hit = teamCache.get(key);
    if (hit && now() - hit.at < DAY) return hit;
    const data = await getJson(`${BASE}/${leagues[key]}/teams?limit=1000`, fetchImpl);
    const league = data.sports[0].leagues[0];
    const entry = { at: now(), name: league.abbreviation || league.name || key, teams: league.teams.map(t => t.team) };
    teamCache.set(key, entry);
    return entry;
  };

  const findTeams = async (query, league) => {
    const keys = league ? [league] : Object.keys(leagues);
    const lists = await Promise.allSettled(keys.map(teamsOf));
    const found = [];
    lists.forEach((r, i) => {
      if (r.status !== "fulfilled") return log("sports", `couldn't load ${keys[i]} teams: ${r.reason.message}`);
      for (const team of r.value.teams) {
        const score = matchScore(team, query);
        if (score) found.push({ team, league: keys[i], leagueName: r.value.name, score, favorite: favorites.includes(norm(team.displayName)) });
      }
    });
    const best = Math.max(0, ...found.map(f => f.score));
    return found
      .filter(f => f.score === best || f.favorite)
      .sort((a, b) => b.favorite - a.favorite || b.score - a.score)
      .slice(0, 3);
  };

  const teamReport = async ({ team, league, leagueName, favorite }) => {
    const data = await getJson(`${BASE}/${leagues[league]}/teams/${team.id}/schedule`, fetchImpl);
    const events = (data.events || []).slice().sort((a, b) => new Date(a.date) - new Date(b.date));
    const done = events.filter(e => e.competitions[0].status.type.completed);
    const upcoming = events.filter(e => !e.competitions[0].status.type.completed);
    const report = { team: team.displayName, league: leagueName };
    if (favorite) report.ownersTeam = true;
    const recordItem = done.length && (done[done.length - 1].competitions[0].competitors.find(c => String(c.id || c.team.id) === String(team.id)) || {}).record;
    if (Array.isArray(recordItem) && recordItem[0]) report.record = recordItem[0].displayValue;
    if (done.length) report.lastGame = describeGame(done[done.length - 1], team.id);

    // A game that's on now: the schedule can lag, so take the live score from today's scoreboard.
    const live = upcoming.find(e => Math.abs(new Date(e.date) - now()) < 8 * 3600 * 1000);
    if (live) {
      try {
        const board = await getJson(`${BASE}/${leagues[league]}/scoreboard`, fetchImpl);
        const fresh = (board.events || []).find(e => e.id === live.id);
        const game = describeGame(fresh || live, team.id);
        if (game.state === "final") report.lastGame = game;
        else if (game.state === "in progress") report.liveGame = game;
        else report.nextGame = game;
      } catch (err) {
        report.nextGame = describeGame(live, team.id);
      }
    }
    if (!report.nextGame) {
      const next = upcoming.find(e => e !== live && new Date(e.date) > now() - 3600 * 1000);
      if (next) report.nextGame = describeGame(next, team.id);
    }
    if (!report.lastGame && !report.nextGame && !report.liveGame) report.note = "No games found for this season.";
    return report;
  };

  const leagueReport = async league => {
    const board = await getJson(`${BASE}/${leagues[league]}/scoreboard`, fetchImpl);
    const games = (board.events || []).map(e => describeGame(e));
    return { league: (board.leagues && board.leagues[0] && board.leagues[0].abbreviation) || league, games: games.slice(0, 16), more: Math.max(0, games.length - 16) };
  };

  return {
    name: "get_sports_scores",
    description:
      "Live and recent sports scores and upcoming games, from ESPN. Give a team to get its latest result, a game in progress, and its next game. " +
      "Give only a league to get its current scoreboard (today's games, or the latest game day). " +
      "If a team name fits more than one team (like Cardinals), several are returned: answer about the one the owner most likely means, preferring ownersTeam, then whichever is in season.",
    parameters: {
      type: "object",
      properties: {
        team: { type: "string", description: "Team name, nickname or city, e.g. 'Cardinals', 'Denver Broncos', 'Lakers'." },
        league: { type: "string", enum: Object.keys(leagues), description: "Only if the user names a sport or league." }
      }
    },
    run: async ({ team, league } = {}) => {
      if (league && !leagues[league]) return { error: `unknown league ${league}` };
      if (!team) {
        if (!league) return { error: "Say which team or league." };
        return leagueReport(league);
      }
      const matches = await findTeams(team, league);
      if (!matches.length) return { error: `No team called ${team} in: ${Object.keys(leagues).join(", ")}.` };
      const reports = await Promise.allSettled(matches.map(teamReport));
      const ok = reports.filter(r => r.status === "fulfilled").map(r => r.value);
      if (!ok.length) throw reports[0].reason;
      return { teams: ok };
    }
  };
};

module.exports = { makeTool, matchScore, describeGame };
