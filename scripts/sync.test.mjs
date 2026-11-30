import test from 'node:test';
import assert from 'node:assert/strict';
import { createLoader, loadModule, plain } from './lib/load-ts.mjs';

const { mergeStates, TOMBSTONE_TTL_MS } = loadModule('src/lib/sync-merge.ts');
const { saveMerged, MAX_SAVE_ATTEMPTS } = loadModule('src/lib/sync-server.ts');

const CODE = 'ABC234';
const tick = () => new Promise(resolve => setImmediate(resolve));
const clone = value => JSON.parse(JSON.stringify(value));

// In-memory stand-in for Redis with the same read / compare-and-set contract.
function memoryStore({ beforeSet } = {}) {
  const data = new Map();
  return {
    data,
    async read(code) {
      const entry = data.get(code);
      return { state: entry ? clone(entry.state) : null, rev: entry?.rev ?? 0 };
    },
    async compareAndSet(code, expectedRev, state) {
      if (beforeSet) await beforeSet();
      if ((data.get(code)?.rev ?? 0) !== expectedRev) return false;
      data.set(code, { state: clone(state), rev: state.rev });
      return true;
    },
  };
}

// The /api/sync route, backed by a memory store, as a fetch() implementation.
function fakeServer(store = memoryStore()) {
  const calls = [];
  const respond = (status, body) => ({ ok: status < 400, status, statusText: String(status), json: async () => clone(body) });
  const fetch = async (url, options = {}) => {
    const parsed = new URL(url, 'http://local');
    calls.push(`${options.method ?? 'GET'} ${parsed.search.includes('timestamp') ? 'rev' : 'state'}`);
    if (options.method === 'POST') {
      const { code, state } = JSON.parse(options.body);
      const merged = await saveMerged(store, code, state);
      return respond(200, { success: true, state: merged });
    }
    const { state, rev } = await store.read(parsed.searchParams.get('code'));
    if (!state) return respond(404, { exists: false });
    return parsed.searchParams.get('timestamp') ? respond(200, { rev, lastUpdated: state.lastUpdated }) : respond(200, { state: { ...state, rev } });
  };
  return { store, fetch, calls };
}

// One phone: its own localStorage, module state, and event log.
function phone(server) {
  const values = new Map();
  const events = [];
  const localStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
  };
  const window = { dispatchEvent: event => events.push(event.type) };
  const storage = createLoader({
    window, localStorage, events,
    fetch: (...args) => server.fetch(...args),
    // Debounced uploads are triggered explicitly in tests.
    setTimeout: () => 0, clearTimeout: () => {},
    Event: class { constructor(type) { this.type = type; } },
  })('src/lib/storage.ts');
  storage.setHouseholdCode(CODE);
  return { storage, events };
}

const item = (name, extra = {}) => ({ name, category: 'other', location: 'fridge', quantity: 'some', freshness: 'good', confidence: 'sure', ...extra });
const names = list => plain(list.map(entry => entry.name)).sort();

test('edits made on two phones before either syncs are both kept', async () => {
  const server = fakeServer();
  const calvin = phone(server);
  const zoe = phone(server);

  calvin.storage.addInventoryItem(item('Milk'));
  zoe.storage.addInventoryItem(item('Eggs'));
  zoe.storage.addGroceryItem({ name: 'Bread', category: 'grain', reason: 'Manual add', priority: 'manual' });

  await calvin.storage.syncToCloud();
  await zoe.storage.syncToCloud(); // previously this overwrote Calvin's milk
  await calvin.storage.syncToCloud();

  for (const person of [calvin, zoe]) {
    assert.deepEqual(names(person.storage.getInventoryItems()), ['Eggs', 'Milk']);
    assert.deepEqual(names(person.storage.getGroceryItems()), ['Bread']);
  }
});

test('a deletion reaches the other phone and a stale phone cannot bring it back', async () => {
  const server = fakeServer();
  const calvin = phone(server);
  const zoe = phone(server);

  const milk = calvin.storage.addInventoryItem(item('Milk'));
  await calvin.storage.syncToCloud();
  await zoe.storage.syncToCloud();
  assert.deepEqual(names(zoe.storage.getInventoryItems()), ['Milk']);

  zoe.storage.removeInventoryItem(milk.id);
  await zoe.storage.syncToCloud();
  // Calvin still holds the live copy and syncs without having pulled first.
  await calvin.storage.syncToCloud();

  assert.deepEqual(names(calvin.storage.getInventoryItems()), []);
  assert.deepEqual(names(zoe.storage.getInventoryItems()), []);
});

test('both phones adding the same grocery item end up with one entry', async () => {
  const server = fakeServer();
  const calvin = phone(server);
  const zoe = phone(server);

  calvin.storage.addGroceryItem({ name: 'Milk', category: 'dairy', reason: 'Manual add', priority: 'manual' });
  zoe.storage.addGroceryItem({ name: 'milk', category: 'dairy', reason: 'Manual add', priority: 'manual' });
  await calvin.storage.syncToCloud();
  await zoe.storage.syncToCloud();
  await calvin.storage.syncToCloud();

  const calvinList = plain(calvin.storage.getGroceryItems());
  const zoeList = plain(zoe.storage.getGroceryItems());
  assert.equal(calvinList.length, 1);
  assert.deepEqual(calvinList.map(i => i.id), zoeList.map(i => i.id));
});

test('a deleted or cleared grocery item can be added again', async () => {
  const server = fakeServer();
  const calvin = phone(server);
  const first = calvin.storage.addGroceryItem({ name: 'Milk', category: 'dairy', reason: 'r', priority: 'manual' });
  calvin.storage.toggleGroceryItem(first.id);
  calvin.storage.clearCheckedGroceryItems();
  assert.equal(calvin.storage.getGroceryItems().length, 0);
  assert.ok(calvin.storage.addGroceryItem({ name: 'Milk', category: 'dairy', reason: 'r', priority: 'manual' }));
  await calvin.storage.syncToCloud();
  assert.deepEqual(names(calvin.storage.getGroceryItems()), ['Milk']);
});

test('an edit made while an upload is in flight is uploaded afterwards', async () => {
  const server = fakeServer();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const slow = { fetch: async (...args) => { await gate; return server.fetch(...args); } };
  const calvin = phone(slow);

  calvin.storage.addInventoryItem(item('Milk'));
  const first = calvin.storage.syncToCloud();
  calvin.storage.addInventoryItem(item('Eggs'));
  const second = calvin.storage.syncToCloud(); // joins the running sync and queues a re-run
  release();
  await Promise.all([first, second]);
  for (let i = 0; i < 10 && server.calls.filter(c => c === 'POST state').length < 2; i++) await tick();

  const { state } = await server.store.read(CODE);
  assert.deepEqual(names(state.inventory), ['Eggs', 'Milk']);
  assert.deepEqual(names(calvin.storage.getInventoryItems()), ['Eggs', 'Milk']);
});

test('polling syncs only when another phone saved, and refreshes the screen', async () => {
  const server = fakeServer();
  const calvin = phone(server);
  const zoe = phone(server);
  await zoe.storage.syncToCloud();

  server.calls.length = 0;
  assert.deepEqual(plain(await zoe.storage.pollForChanges()), { updated: false });
  assert.deepEqual(server.calls, ['GET rev'], 'no upload when nothing changed');

  calvin.storage.addInventoryItem(item('Salmon'));
  await calvin.storage.syncToCloud();
  zoe.events.length = 0;
  const result = await zoe.storage.pollForChanges();
  assert.equal(result.updated, true);
  assert.deepEqual(names(zoe.storage.getInventoryItems()), ['Salmon']);
  assert.deepEqual(plain(zoe.events.filter(e => e === 'fridgebud:data-changed')), ['fridgebud:data-changed']);
});

test('joining adopts the household data and records its revision', async () => {
  const server = fakeServer();
  const calvin = phone(server);
  calvin.storage.addInventoryItem(item('Kale'));
  await calvin.storage.syncToCloud();

  const zoe = phone(server);
  zoe.storage.clearHouseholdCode();
  const joined = await zoe.storage.joinHousehold(CODE);
  assert.equal(joined.success, true);
  assert.deepEqual(names(zoe.storage.getInventoryItems()), ['Kale']);
  server.calls.length = 0;
  await zoe.storage.pollForChanges();
  assert.deepEqual(server.calls, ['GET rev']);
});

test('concurrent saves on the server retry instead of overwriting each other', async () => {
  // Yield before every compare-and-set so the two saves interleave.
  const store = memoryStore({ beforeSet: tick });
  const base = { groceryList: [], mealLog: [], lastUpdated: 1 };
  const a = { ...base, inventory: [{ id: 'a', name: 'Milk', addedAt: 1, updatedAt: 1 }] };
  const b = { ...base, inventory: [{ id: 'b', name: 'Eggs', addedAt: 2, updatedAt: 2 }] };
  await Promise.all([saveMerged(store, CODE, a, 10), saveMerged(store, CODE, b, 11)]);
  const { state, rev } = await store.read(CODE);
  assert.deepEqual(names(state.inventory), ['Eggs', 'Milk']);
  assert.equal(rev, 2);

  const busy = { read: async () => ({ state: null, rev: 0 }), compareAndSet: async () => false };
  await assert.rejects(saveMerged(busy, CODE, a), /busy/);
  assert.ok(MAX_SAVE_ATTEMPTS >= 3);
});

test('merge picks the newest copy, is order-independent, and drops expired tombstones', () => {
  const base = { groceryList: [], mealLog: [], lastUpdated: 0 };
  const older = { ...base, inventory: [{ id: 'x', name: 'Milk', quantity: 'plenty', addedAt: 1, updatedAt: 5 }] };
  const newer = { ...base, inventory: [{ id: 'x', name: 'Milk', quantity: 'low', addedAt: 1, updatedAt: 9 }] };
  assert.equal(mergeStates(older, newer, 100).inventory[0].quantity, 'low');
  assert.deepEqual(plain(mergeStates(older, newer, 100)), plain(mergeStates(newer, older, 100)));
  const merged = mergeStates(older, newer, 100);
  assert.deepEqual(plain(mergeStates(merged, merged, 100)), plain(merged));

  const tie = { ...base, inventory: [{ id: 'x', name: 'Milk', addedAt: 1, updatedAt: 9, deletedAt: 9 }] };
  assert.equal(mergeStates(newer, tie, 100).inventory[0].deletedAt, 9, 'a deletion wins a tie');

  const old = { ...base, inventory: [{ id: 'x', name: 'Milk', addedAt: 1, updatedAt: 9, deletedAt: 9 }] };
  assert.equal(mergeStates(old, null, 9 + TOMBSTONE_TTL_MS + 1).inventory.length, 0);
});

test('household name follows the most recent rename; legacy states merge', () => {
  const legacy = { inventory: [{ id: 'a', name: 'Kale', addedAt: 1, updatedAt: 1 }], groceryList: [{ id: 'g', name: 'Milk', checked: false, addedAt: 3 }], mealLog: [], lastUpdated: 4, householdName: 'Old name' };
  const renamed = { inventory: [], groceryList: [], mealLog: [], lastUpdated: 5, householdName: "Cal & Zoe's", householdNameUpdatedAt: 5 };
  const merged = mergeStates(legacy, renamed, 10);
  assert.equal(merged.householdName, "Cal & Zoe's");
  assert.deepEqual(names(merged.inventory), ['Kale']);
  assert.deepEqual(names(merged.groceryList), ['Milk']);
  assert.deepEqual(plain(mergeStates(renamed, legacy, 10)), plain(merged));
});

test('sync status is shared: connecting, syncing, synced, failed, disconnected', async () => {
  const server = fakeServer();
  let failNext = false;
  const flaky = { fetch: async (...args) => (failNext ? { ok: false, status: 500, statusText: '500', json: async () => ({}) } : server.fetch(...args)) };
  const calvin = phone(flaky);
  const { storage, events } = calvin;

  storage.clearHouseholdCode();
  assert.equal(storage.getSyncSnapshot().syncStatus, 'disconnected');

  const created = await storage.createHousehold('Cal and Zoe');
  assert.equal(created.success, true);
  let snap = plain(storage.getSyncSnapshot());
  assert.equal(snap.syncStatus, 'synced');
  assert.equal(snap.householdName, 'Cal and Zoe');
  assert.equal(snap.householdCode, created.code);
  assert.ok(snap.lastSynced);
  assert.ok(events.includes('fridgebud:sync-state'));

  // The same snapshot object is returned until something changes.
  assert.equal(storage.getSyncSnapshot(), storage.getSyncSnapshot());

  const running = storage.syncToCloud();
  assert.equal(storage.getSyncSnapshot().syncStatus, 'syncing');
  await running;
  assert.equal(storage.getSyncSnapshot().syncStatus, 'synced');

  failNext = true;
  await storage.syncToCloud();
  assert.equal(storage.getSyncSnapshot().syncStatus, 'error');

  storage.clearHouseholdCode();
  assert.equal(storage.getSyncSnapshot().syncStatus, 'disconnected');
});
