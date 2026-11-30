import test from 'node:test';
import assert from 'node:assert/strict';
import { createLoader, loadModule, plain } from './lib/load-ts.mjs';

const { interpretSpeech } = loadModule('src/lib/voice/interpret.ts');
const items = result => plain(result.items.map(i => [i.name, i.location]));

test('add phrases become inventory items with locations', () => {
  assert.deepEqual(items(interpretSpeech('add milk and eggs to the fridge', [])).sort(), [['Eggs', 'fridge'], ['Milk', 'fridge']]);
  const frozen = interpretSpeech('put frozen peas in the freezer', []);
  assert.equal(frozen.intent, 'add_items');
  assert.deepEqual(items(frozen), [['Peas', 'freezer']]);
});

test('used-up phrases become removals', () => {
  assert.equal(interpretSpeech("we're out of chicken", []).intent, 'remove_items');
  assert.equal(interpretSpeech('I used the last of the spinach', []).intent, 'remove_items');
});

test('existing inventory is flagged as a possible duplicate', () => {
  const inventory = [{ id: 'm1', name: 'Milk' }];
  const [milk] = interpretSpeech('add milk', inventory).items;
  assert.equal(milk.possibleDuplicate, true);
  assert.equal(milk.duplicateItemId, 'm1');
});

test('a new meal keeps its name separate from ingredients said without commas', () => {
  const result = interpretSpeech('create a new meal called taco night with ground beef tortillas and salsa', []);
  assert.equal(result.intent, 'create_pattern');
  assert.equal(result.pattern.name, 'Taco Night');
  assert.deepEqual(plain(result.pattern.ingredients), ['Ground beef', 'Tortillas', 'Salsa']);
});

test('editing a meal finds the existing meal on this phone', () => {
  const patterns = [{ id: 'p1', name: 'Stir Fry', mealTypes: ['dinner'], effort: 'moderate', tags: [], requiredSlots: [], flexibleSlots: [], optionalUpgrades: [] }];
  for (const phrase of ['add broccoli to the stir fry recipe', 'update stir fry with broccoli and mushrooms']) {
    const result = interpretSpeech(phrase, [], patterns);
    assert.equal(result.intent, 'edit_pattern', phrase);
    assert.equal(result.pattern.matchedExistingId, 'p1');
    assert.ok(result.pattern.ingredients.includes('Broccoli'));
  }
  // Without a recipe/edit word it is still an inventory change.
  assert.equal(interpretSpeech('add broccoli', [], patterns).intent, 'add_items');
});

// A stand-in for the browser's SpeechRecognition.
function fakeRecognition() {
  const instances = [];
  class FakeRecognition {
    constructor() { instances.push(this); }
    start() { this.onstart?.(); }
    stop() { this.onend?.(); }
    abort() { this.onerror?.({ error: 'aborted' }); this.onend?.(); }
    say(text, isFinal = true) {
      this.onresult?.({ resultIndex: 0, results: [{ isFinal, 0: { transcript: text } }] });
    }
  }
  return { FakeRecognition, instances };
}

function listenerWith(globals) {
  return createLoader({
    setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
    navigator: { language: 'en-US' }, ...globals,
  })('src/lib/voice/speech.ts');
}

test('speech listener returns what was said when the person taps Done', () => {
  const { FakeRecognition, instances } = fakeRecognition();
  const { SpeechListener } = listenerWith({ window: { webkitSpeechRecognition: FakeRecognition } });
  const heard = [];
  const live = [];
  const listener = new SpeechListener();
  listener.start({ onEnd: text => heard.push(text), onError: () => assert.fail('no error'), onTranscript: t => live.push(t) });
  instances[0].say('add milk');
  instances[0].say('and eggs');
  listener.stop();
  assert.deepEqual(heard, ['add milk and eggs']);
  assert.equal(live.at(-1), 'add milk and eggs');
});

test('cancelling discards the speech; errors offer typing', () => {
  const { FakeRecognition, instances } = fakeRecognition();
  const { SpeechListener, isSpeechRecognitionSupported } = listenerWith({ window: { SpeechRecognition: FakeRecognition } });
  assert.equal(isSpeechRecognitionSupported(), true);

  const ended = [];
  const cancelled = new SpeechListener();
  cancelled.start({ onEnd: text => ended.push(text), onError: () => assert.fail('aborted is not an error') });
  instances[0].say('add milk');
  cancelled.cancel();
  assert.deepEqual(ended, []);

  const errors = [];
  const denied = new SpeechListener();
  denied.start({ onEnd: () => assert.fail('should not end normally'), onError: (message, canType) => errors.push([message, canType]) });
  instances[1].onerror({ error: 'not-allowed' });
  instances[1].onend();
  assert.equal(errors.length, 1);
  assert.equal(errors[0][1], true);
});

test('without speech recognition the listener reports it and offers typing', () => {
  const { SpeechListener, isSpeechRecognitionSupported } = listenerWith({ window: {} });
  assert.equal(isSpeechRecognitionSupported(), false);
  const errors = [];
  new SpeechListener().start({ onEnd: () => assert.fail(), onError: (message, canType) => errors.push(canType) });
  assert.deepEqual(errors, [true]);
});
