// Looks things up on Wikipedia: free, no key or account. Finds the best
// article and returns its introduction plus the paragraphs that fit the
// question, so the brain answers from facts instead of its memory.
const UA = "voice-assistant/1.0";
const MAX_CHARS = 3500;
const COMMON = new Set("the and was were who what when where why how did does tell about story for from with that this his her its are you can have has into plot happens".split(" "));

const words = s => (String(s || "").toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter(w => w.length > 2 && !COMMON.has(w));

// Sections about sources and links, not worth reading.
const SKIP = /^(references|external links|see also|notes|further reading|bibliography|citations|sources|personnel|track listing|charts)$/i;

// Article text -> the introduction, then the best-matching paragraphs, in order.
const pickText = (extract, question, max = MAX_CHARS) => {
  const paragraphs = [];
  let heading = "";
  let skip = false;
  for (const line of String(extract).split("\n")) {
    const h = /^(=+)\s*(.*?)\s*=+$/.exec(line.trim());
    if (h) {
      heading = h[2];
      if (h[1].length === 2 || !skip) skip = SKIP.test(heading);
    } else if (line.trim() && !skip) paragraphs.push({ heading, text: line.trim(), n: paragraphs.length });
  }
  const wanted = new Set(words(question));
  const plot = /\b(plot|story|happens?|about|ending|ends?)\b/i.test(question || "");
  for (const p of paragraphs) {
    const has = new Set(words(`${p.heading} ${p.text}`));
    p.score = [...wanted].filter(w => has.has(w)).length;
    if (plot && /\b(plot|story|synopsis|premise|summary)\b/i.test(p.heading)) p.score += 5;
    if (!p.heading) p.score += p.n === 0 ? 100 : 2; // the introduction
  }
  const chosen = [];
  let used = 0;
  for (const p of [...paragraphs].sort((a, b) => b.score - a.score || a.n - b.n)) {
    if (used >= max) break;
    const text = p.text.slice(0, Math.min(1500, max - used));
    chosen.push({ ...p, text });
    used += text.length;
  }
  return chosen
    .sort((a, b) => a.n - b.n)
    .map(p => (p.heading ? `[${p.heading}] ${p.text}` : p.text))
    .join("\n");
};

const makeTool = (config, { fetchImpl = fetch } = {}) => {
  const api = `https://${(config.wikipedia && config.wikipedia.language) || "en"}.wikipedia.org/w/api.php`;
  const query = async params => {
    const url = `${api}?${new URLSearchParams({ action: "query", format: "json", formatversion: "2", ...params })}`;
    const res = await fetchImpl(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error(`Wikipedia returned ${res.status}`);
    return (await res.json()).query || {};
  };

  return {
    name: "look_up_wikipedia",
    description:
      "Look something up on Wikipedia: people, places, history, science, songs, books, films, plots, dates and other facts. " +
      "Returns text from the best article and the titles of other close ones; if it's the wrong article, search again with one of those titles.",
    parameters: {
      type: "object",
      properties: {
        search: { type: "string", description: "What to find, as an article title or a few key words, e.g. 'The Gift Velvet Underground song'." },
        question: { type: "string", description: "What the user wants to know about it, e.g. 'What happens in the story?'" }
      },
      required: ["search"]
    },
    run: async ({ search, question } = {}) => {
      if (!String(search || "").trim()) return { error: "Say what to look up." };
      const { search: hits = [] } = await query({ list: "search", srsearch: search, srlimit: "4", srprop: "" });
      if (!hits.length) return { error: `Wikipedia has nothing on "${search}".` };
      const { pages = [] } = await query({ prop: "extracts", explaintext: "1", redirects: "1", pageids: String(hits[0].pageid) });
      const page = pages[0] || {};
      if (!page.extract) return { error: `Wikipedia has no text on "${search}".` };
      return { article: page.title, text: pickText(page.extract, question || search), otherArticles: hits.slice(1).map(h => h.title) };
    }
  };
};

module.exports = { makeTool, pickText };
