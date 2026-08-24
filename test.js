"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { PersistentPriorityQueue, createQueue } = require("./module");

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (!condition) {
    failed += 1;
    console.error(`FAIL: ${message}`);
    return;
  }
  passed += 1;
  console.log(`ok  ${message}`);
}

function assertEqual(actual, expected, message) {
  const same = JSON.stringify(actual) === JSON.stringify(expected);
  assert(same, `${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

function assertThrows(fn, snippet, message) {
  try {
    fn();
    assert(false, `${message} (no error thrown)`);
  } catch (error) {
    assert(String(error.message).includes(snippet), `${message} (got "${error.message}")`);
  }
}

function tempFile(name) {
  return path.join(os.tmpdir(), `pq-${process.pid}-${Date.now()}-${name}.json`);
}

function cleanup(filePath) {
  for (const candidate of [filePath, `${filePath}.${process.pid}.tmp`]) {
    try {
      fs.unlinkSync(candidate);
    } catch {
      // ignore
    }
  }
}

const store = tempFile("main");

try {
  const q = createQueue(store);

  assert(q.is_empty(), "new queue is empty");
  assertEqual(q.size(), 0, "new queue size is 0");
  assertThrows(() => q.peek(), "empty", "peek on empty throws");
  assertThrows(() => q.extract_min(), "empty", "extract_min on empty throws");
  assertThrows(() => q.extract_max(), "empty", "extract_max on empty throws");
  assertThrows(() => q.delete("1"), "not found", "delete missing id throws");
  assertThrows(() => q.update("1", { priority: 1 }), "not found", "update missing id throws");
  assertThrows(() => q.insert(NaN, "x"), "finite", "NaN priority rejected");
  assertThrows(() => q.insert("1", "x"), "finite", "string priority rejected");

  const a = q.insert(10, "ten");
  const b = q.insert(1, { job: "urgent" });
  const c = q.insert(50, "fifty");
  const d = q.insert(1, "also-urgent");
  const e = q.insert(25, "mid");

  assert(!q.is_empty(), "queue is not empty after inserts");
  assertEqual(q.size(), 5, "size after five inserts");
  assertEqual(q.peek().id, b.id, "peek returns current min (priority 1, lower id)");
  assertEqual(q.peek().value, { job: "urgent" }, "peek value is cloned from insert");
  assertEqual(q.peek_max().id, c.id, "peek_max returns priority 50");
  assertEqual(q.size(), 5, "peek does not remove items");

  const min1 = q.extract_min();
  const min2 = q.extract_min();
  assertEqual(min1.id, b.id, "extract_min first is earliest id among priority 1");
  assertEqual(min2.id, d.id, "extract_min second is the other priority 1");
  assertEqual(q.peek().priority, 10, "next min priority is 10");

  const max1 = q.extract_max();
  assertEqual(max1.id, c.id, "extract_max returns 50");
  assertEqual(q.peek_max().priority, 25, "next max priority is 25");

  q.update(a.id, { priority: 100, value: "promoted" });
  assertEqual(q.peek_max().id, a.id, "update moves item to the max end");
  assertEqual(q.peek().id, e.id, "min after update is the remaining mid item");

  q.delete(e.id);
  assertEqual(q.size(), 1, "size after delete");
  assertEqual(q.peek().id, a.id, "only promoted item remains");

  const reloaded = new PersistentPriorityQueue({ filePath: store });
  assertEqual(reloaded.size(), 1, "reloaded queue has persisted size");
  assertEqual(reloaded.peek().value, "promoted", "reloaded value matches disk");
  assertEqual(reloaded.peek_max().id, a.id, "reloaded max matches");

  reloaded.extract_min();
  assert(reloaded.is_empty(), "queue empty after last extract");

  const again = createQueue(store);
  assert(again.is_empty(), "empty state is persisted");
  assertEqual(again.insert(3, "fresh").id, "6", "ids continue after reload");

  const orderFile = tempFile("order");
  const ordered = createQueue(orderFile);
  ordered.insert(4, "d");
  ordered.insert(2, "b");
  ordered.insert(9, "i");
  ordered.insert(2, "b2");
  const mins = [ordered.extract_min(), ordered.extract_min(), ordered.extract_min(), ordered.extract_min()].map(
    (item) => `${item.priority}:${item.value}`,
  );
  assertEqual(mins, ["2:b", "2:b2", "4:d", "9:i"], "extract_min order with duplicate priorities");

  const maxFile = tempFile("max");
  const maxed = createQueue(maxFile);
  maxed.insert(4, "d");
  maxed.insert(2, "b");
  maxed.insert(9, "i");
  const maxes = [maxed.extract_max(), maxed.extract_max(), maxed.extract_max()].map((item) => item.value);
  assertEqual(maxes, ["i", "d", "b"], "extract_max descending order");

  cleanup(orderFile);
  cleanup(maxFile);
} finally {
  cleanup(store);
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
