"use strict";

const path = require("path");
const { createQueue } = require("./module");

const filePath = path.join(__dirname, "demo-queue.json");
const queue = createQueue(filePath);

console.log("file:", filePath);
console.log("empty?", queue.is_empty());

const low = queue.insert(5, { task: "write report" });
queue.insert(1, { task: "page on-call" });
queue.insert(20, { task: "refill coffee" });
console.log("inserted 3 items; peek (min):", queue.peek());
console.log("peek_max:", queue.peek_max());

queue.update(low.id, { priority: 0, value: { task: "write report — now blocking" } });
console.log("after update, peek:", queue.peek());

console.log("extract_min:", queue.extract_min());
console.log("extract_max:", queue.extract_max());
console.log("remaining:", queue.size(), "empty?", queue.is_empty());

queue.delete(queue.peek().id);
console.log("after delete, empty?", queue.is_empty());

const reloaded = createQueue(filePath);
console.log("reloaded from disk, empty?", reloaded.is_empty(), "size", reloaded.size());
