import { describe, expect, it } from "vitest";
import {
  stripWakeWord,
  startsWithWakeWord,
  findWakeWordAnywhere,
  findWakeWordAfterBoundary,
  pickWakeAlternative,
} from "./wakeWord";
describe("voice controls", () => {
  it("captures explicit wake-word questions with punctuation", () => {
    expect(stripWakeWord('  "Hey, what is next?')).toBe("what is next?");
    expect(stripWakeWord("Hi! explain the principle")).toBe(
      "explain the principle",
    );
  });
  it("ignores background speech and partial word matches", () => {
    expect(stripWakeWord("The tool is on the table")).toBeNull();
    expect(startsWithWakeWord("higher pressure")).toBe(false);
    expect(stripWakeWord("hey?")).toBe("");
  });
  it("supports interruption using the final wake word during playback", () => {
    expect(
      findWakeWordAnywhere("The answer is long. Hey wait. Hi explain that"),
    ).toBe("explain that");
  });
});

// ── Wake-word acceptance table (release 20261007k) ────────────────────────────

const POSITIVE: [string, string][] = [
  ["Hey what is next?", "what is next?"],
  ["Heu what is next", "what is next"], // the user's literal report
  ["Heu", ""],
  ["Hi explain the step", "explain the step"],
  ["hay what color is the part", "what color is the part"],
  ["hei, show me the step", "show me the step"],
  ["hej what's next", "what's next"],
  ["heh what is this", "what is this"],
  ["hai what tool is this", "what tool is this"],
  ["hy what is next", "what is next"],
  ["hiya how many parts", "how many parts"],
  ["Hello, what step am I on", "what step am I on"],
  ["hallo was ist das", "was ist das"],
  ["hullo what is next", "what is next"],
  ["He, what is next?", "what is next?"],
  ["he what is next", "what is next"],
  ["He. Where is the scalpel", "Where is the scalpel"],
  ["uh hey what is next", "what is next"],
  ["okay hi what now", "what now"],
  ["oh hey how long is left", "how long is left"],
  ["so hey what is next", "what is next"],
  ["um, okay, hey what is next", "what is next"],
  ["well hi explain this", "explain this"],
  ["and hey what is next", "what is next"],
  ["hmm hello what is next", "what is next"],
  ["Hey Cueveris, what is next?", "what is next?"],
  ["hi assistant explain the step", "explain the step"],
  ["he cueveris what is next", "what is next"],
  ["hey there what's next", "what's next"],
  ["HEY WHAT IS NEXT", "WHAT IS NEXT"],
  ["  \"Hey, what is next?", "what is next?"],
  ["hey", ""],
  ["Hey?", ""],
];
const NEGATIVE = [
  "high pressure in the line",
  "higher pressure",
  "hiker on the trail",
  "heyday is over",
  "he is moving the tool",
  "he said that is fine",
  "he can do it",
  "he's done",
  "so he went home",
  "they said hey to me",
  "and then he said hello",
  "I think hey that is wrong",
  "the tool is on the table",
  "uh um oh hey what is next", // more than two fillers
  "ordinary conversation hey what is next",
  "",
];
describe("wake-word acceptance table", () => {
  it.each(POSITIVE)("accepts %j → %j", (heard, question) => {
    expect(stripWakeWord(heard)).toBe(question);
  });
  it.each(NEGATIVE)("rejects %j", (heard) => {
    expect(stripWakeWord(heard)).toBeNull();
  });
  it("treats a greeting at the very start as a wake word even before ordinary words", () => {
    // Precision note: a leading greeting is always accepted ("hello world" → "world").
    expect(stripWakeWord("hello world")).toBe("world");
  });
  it("accepts a greeting glued to earlier speech only after a sentence end or by name", () => {
    expect(findWakeWordAfterBoundary("That's fine. Hey what is next")).toBe("what is next");
    expect(findWakeWordAfterBoundary("ok we are done. uh hi how long")).toBe("how long");
    expect(findWakeWordAfterBoundary("blah blah hey cueveris what is next")).toBe("what is next");
    expect(findWakeWordAfterBoundary("ordinary conversation hey what is next")).toBeNull();
    expect(findWakeWordAfterBoundary("we said hey to them")).toBeNull();
    expect(findWakeWordAfterBoundary("I told him. He is late")).toBeNull();
    expect(findWakeWordAfterBoundary("I told him. He, what")).toBeNull(); // "he" never mid-utterance
    expect(findWakeWordAfterBoundary("Hey what is next")).toBeNull(); // start is stripWakeWord's job
  });
  it("adds German and Russian greetings only for de / ru UI or browser languages", () => {
    expect(stripWakeWord("привет что дальше")).toBeNull();
    expect(stripWakeWord("привет что дальше", { languages: ["ru-RU"] })).toBe("что дальше");
    expect(stripWakeWord("эй, что дальше", { languages: ["en", "ru"] })).toBe("что дальше");
    expect(stripWakeWord("Hallo, was kommt jetzt", { languages: ["de-CH"] })).toBe("was kommt jetzt");
    // English keeps working whatever the locale.
    expect(stripWakeWord("hey what is next", { languages: ["ru-RU"] })).toBe("what is next");
    expect(stripWakeWord("high pressure", { languages: ["de-DE"] })).toBeNull();
  });
  it("picks the recogniser alternative that carries the wake word", () => {
    const passes = (t: string) => stripWakeWord(t) !== null;
    expect(pickWakeAlternative(["high what is next", "hi what is next"], passes)).toBe("hi what is next");
    expect(pickWakeAlternative(["the tool is here", "a tool is here"], passes)).toBe("the tool is here");
    expect(pickWakeAlternative([], passes)).toBe("");
  });
  it("barge-in search skips ambiguous mid-utterance tokens", () => {
    expect(findWakeWordAnywhere("and he said the step is done")).toBeNull();
    expect(findWakeWordAnywhere("the answer continues hay bales")).toBeNull();
    expect(findWakeWordAnywhere("the answer continues heu stop")).toBe("stop");
  });
});
