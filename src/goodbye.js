// "Thanks, Harry", "that's all", "go back to sleep": the person is done, so
// Harry says goodbye himself, at once, without asking the brain. Only when
// that's all they said: "Thanks, what about tomorrow?" is still a question.
const FILLER = "ok|okay|all right|alright|great|cool|perfect|awesome|nice|good|no|nope|nah|well|oh|and|so|please|now|harry|hairy|gary|barry|hey|then|buddy|man";
const THANKS =
  "(?:thanks|thank you|thank u|cheers)(?: very much| so much| a lot| a bunch| again| anyway)?(?: for (?:that|this|the help|your help|the info|telling me|letting me know|nothing))?";
const SLEEP =
  "(?:you can )?(?:go (?:back )?to (?:sleep|bed)|good ?bye|bye(?: bye)?|good ?night|never ?mind|that s (?:all|it)(?: for now)?|that is (?:all|it)|that ll be all|(?:i m|we re) (?:all )?done|all done|stop(?: listening| talking)?|go away|be quiet|shut up)";
const ALL = new RegExp(`^(?:(?:${FILLER}|${THANKS}|${SLEEP}) )+$`);
const HAS_THANKS = new RegExp(`(?:^| )${THANKS} `);
const HAS_SLEEP = new RegExp(`(?:^| )${SLEEP} `);

// A lone "OK" or "great" after an answer: that will do.
const OK = /^(?:(?:oh|well|harry|hey) )*(?:(?:ok|okay|all right|alright|great|cool|perfect|awesome|nice|good|got it) )+(?:(?:harry|then) )*$/;

// "thanks", "sleep", "ok" or null (they said something else). "ok" only when
// answered: he has just answered them and didn't ask anything back.
const goodbye = (text, { answered = false } = {}) => {
  const t = `${String(text || "").toLowerCase().replace(/[^a-z]+/g, " ").trim()} `;
  if (answered && OK.test(t)) return "ok";
  if (!ALL.test(t)) return null;
  return HAS_SLEEP.test(t) ? "sleep" : HAS_THANKS.test(t) ? "thanks" : null;
};

module.exports = { goodbye };
