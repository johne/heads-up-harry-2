const test = require("node:test");
const assert = require("node:assert");
const { makeTool, pickText } = require("../src/tools/wikipedia");

const ARTICLE = `"The Box" is a song.\n\n\n== Recording ==\n${"It was recorded slowly. ".repeat(100)}\n\n=== Short story ===\nA man mails himself in a box.\n\n== References ==\nA dusty book about the story.`;
const fake = (hits, asked = []) => async url => {
  const q = new URL(url).searchParams;
  asked.push(q);
  return { ok: true, json: async () => ({ query: q.get("list") ? { search: hits } : { pages: [{ title: "The Box", extract: ARTICLE }] } }) };
};

test("wikipedia: gives the introduction and the part that was asked about", () => {
  const text = pickText(ARTICLE, "What happens in the story?", 200);
  assert.match(text, /^"The Box" is a song\./);
  assert.match(text, /\[Short story\] A man mails himself/);
  assert.doesNotMatch(text, /dusty book/);
  assert.ok(text.length < 260);
});

test("wikipedia: reads the best article and names the others", async () => {
  const asked = [];
  const tool = makeTool({}, { fetchImpl: fake([{ pageid: 7, title: "The Box" }, { pageid: 8, title: "Boxes" }], asked) });
  const r = await tool.run({ search: "the box song", question: "What happens?" });
  assert.equal(r.article, "The Box");
  assert.deepEqual(r.otherArticles, ["Boxes"]);
  assert.equal(asked[1].get("pageids"), "7");
});

test("wikipedia: nothing found is a plain error", async () => {
  const r = await makeTool({}, { fetchImpl: fake([]) }).run({ search: "zzzz" });
  assert.match(r.error, /nothing on "zzzz"/);
});
