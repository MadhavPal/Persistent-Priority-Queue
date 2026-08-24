"use strict";

const fs = require("fs");
const path = require("path");

const SCHEMA_VERSION = 1;
const DEFAULT_FILE_PATH = path.resolve(process.cwd(), "queue-data.json");

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function cloneValue(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function snapshot(item) {
  return {
    id: item.id,
    priority: item.priority,
    value: cloneValue(item.value),
  };
}

function assertJsonSerializable(value, label) {
  try {
    JSON.stringify(value);
  } catch (error) {
    throw new TypeError(`${label} must be JSON-serializable`);
  }
}

/**
 * Binary heap of item ids with a reverse index so any id can be
 * removed or re-heapified in O(log n).
 */
class IndexedHeap {
  constructor(items, isMax) {
    this.items = items;
    this.isMax = isMax;
    this.heap = [];
    this.pos = new Map();
  }

  get size() {
    return this.heap.length;
  }

  peekId() {
    return this.heap[0];
  }

  /**
   * True when idA should sit closer to the root than idB.
   * Equal priorities are ordered by id so the heap has a total order.
   */
  precedes(idA, idB) {
    const a = this.items.get(idA);
    const b = this.items.get(idB);
    if (a.priority !== b.priority) {
      return this.isMax ? a.priority > b.priority : a.priority < b.priority;
    }
    return idA < idB;
  }

  swap(i, j) {
    const heap = this.heap;
    const a = heap[i];
    const b = heap[j];
    heap[i] = b;
    heap[j] = a;
    this.pos.set(b, i);
    this.pos.set(a, j);
  }

  bubbleUp(index) {
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (!this.precedes(this.heap[index], this.heap[parent])) break;
      this.swap(index, parent);
      index = parent;
    }
    return index;
  }

  bubbleDown(index) {
    const n = this.heap.length;
    while (true) {
      const left = index * 2 + 1;
      const right = left + 1;
      let best = index;
      if (left < n && this.precedes(this.heap[left], this.heap[best])) best = left;
      if (right < n && this.precedes(this.heap[right], this.heap[best])) best = right;
      if (best === index) break;
      this.swap(index, best);
      index = best;
    }
    return index;
  }

  push(id) {
    const index = this.heap.length;
    this.heap.push(id);
    this.pos.set(id, index);
    this.bubbleUp(index);
  }

  pop() {
    if (this.heap.length === 0) return undefined;
    const root = this.heap[0];
    this.removeAt(0);
    return root;
  }

  remove(id) {
    const index = this.pos.get(id);
    if (index === undefined) return false;
    this.removeAt(index);
    return true;
  }

  removeAt(index) {
    const last = this.heap.length - 1;
    const id = this.heap[index];
    this.swap(index, last);
    this.heap.pop();
    this.pos.delete(id);
    if (index < this.heap.length) {
      this.bubbleUp(index);
      this.bubbleDown(index);
    }
  }

  reheap(id) {
    const index = this.pos.get(id);
    if (index === undefined) return;
    this.bubbleUp(index);
    this.bubbleDown(index);
  }

  clear() {
    this.heap = [];
    this.pos.clear();
  }
}

function atomicWriteFile(filePath, contents) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `${path.basename(filePath)}.${process.pid}.tmp`);
  fs.writeFileSync(tmp, contents, "utf8");
  try {
    fs.renameSync(tmp, filePath);
  } catch {
    fs.copyFileSync(tmp, filePath);
    fs.unlinkSync(tmp);
  }
}

class PersistentPriorityQueue {
  /**
   * @param {{ filePath?: string }} [options]
   */
  constructor(options = {}) {
    const filePath = options.filePath == null ? DEFAULT_FILE_PATH : options.filePath;
    if (typeof filePath !== "string" || filePath.trim() === "") {
      throw new TypeError("filePath must be a non-empty string");
    }

    this.filePath = path.resolve(filePath);
    this.items = new Map();
    this.nextId = 1;
    this.minHeap = new IndexedHeap(this.items, false);
    this.maxHeap = new IndexedHeap(this.items, true);
    this._load();
  }

  is_empty() {
    return this.items.size === 0;
  }

  size() {
    return this.items.size;
  }

  insert(priority, value) {
    if (!isFiniteNumber(priority)) {
      throw new TypeError("priority must be a finite number");
    }
    assertJsonSerializable(value, "value");

    const id = String(this.nextId);
    this.nextId += 1;
    const item = { id, priority, value: cloneValue(value) };
    this.items.set(id, item);
    this.minHeap.push(id);
    this.maxHeap.push(id);
    this._persist();
    return snapshot(item);
  }

  peek() {
    return this._peekFrom(this.minHeap);
  }

  peek_max() {
    return this._peekFrom(this.maxHeap);
  }

  extract_min() {
    return this._extractFrom(this.minHeap);
  }

  extract_max() {
    return this._extractFrom(this.maxHeap);
  }

  update(id, patch = {}) {
    const item = this._require(id);
    if (patch == null || typeof patch !== "object" || Array.isArray(patch)) {
      throw new TypeError("update patch must be an object");
    }

    const hasPriority = Object.prototype.hasOwnProperty.call(patch, "priority");
    const hasValue = Object.prototype.hasOwnProperty.call(patch, "value");
    if (!hasPriority && !hasValue) {
      throw new TypeError("update requires priority and/or value");
    }

    if (hasPriority) {
      if (!isFiniteNumber(patch.priority)) {
        throw new TypeError("priority must be a finite number");
      }
      item.priority = patch.priority;
    }
    if (hasValue) {
      assertJsonSerializable(patch.value, "value");
      item.value = cloneValue(patch.value);
    }

    if (hasPriority) {
      this.minHeap.reheap(id);
      this.maxHeap.reheap(id);
    }
    this._persist();
    return snapshot(item);
  }

  delete(id) {
    this._require(id);
    this.minHeap.remove(id);
    this.maxHeap.remove(id);
    this.items.delete(String(id));
    this._persist();
    return true;
  }

  _peekFrom(heap) {
    this._assertNotEmpty();
    return snapshot(this.items.get(heap.peekId()));
  }

  _extractFrom(heap) {
    this._assertNotEmpty();
    const id = heap.pop();
    const item = this.items.get(id);
    const other = heap === this.minHeap ? this.maxHeap : this.minHeap;
    other.remove(id);
    this.items.delete(id);
    this._persist();
    return snapshot(item);
  }

  _require(id) {
    const key = String(id);
    const item = this.items.get(key);
    if (!item) {
      throw new Error(`Item not found: ${key}`);
    }
    return item;
  }

  _assertNotEmpty() {
    if (this.items.size === 0) {
      throw new Error("Priority queue is empty");
    }
  }

  _rebuildHeaps() {
    this.minHeap.clear();
    this.maxHeap.clear();
    for (const id of this.items.keys()) {
      this.minHeap.push(id);
      this.maxHeap.push(id);
    }
  }

  _load() {
    if (!fs.existsSync(this.filePath)) return;

    const raw = fs.readFileSync(this.filePath, "utf8");
    if (raw.trim() === "") return;

    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new Error(`Corrupt queue file: ${this.filePath}`);
    }

    if (data.version !== SCHEMA_VERSION || !Array.isArray(data.items)) {
      throw new Error(`Unsupported or invalid queue file: ${this.filePath}`);
    }

    this.nextId = Number.isInteger(data.nextId) && data.nextId > 0 ? data.nextId : 1;
    this.items.clear();

    for (const row of data.items) {
      if (!row || typeof row.id !== "string" || !isFiniteNumber(row.priority)) {
        throw new Error(`Invalid item in queue file: ${this.filePath}`);
      }
      this.items.set(row.id, {
        id: row.id,
        priority: row.priority,
        value: cloneValue(row.value),
      });
      const numericId = Number(row.id);
      if (Number.isInteger(numericId) && numericId >= this.nextId) {
        this.nextId = numericId + 1;
      }
    }

    this._rebuildHeaps();
  }

  _persist() {
    const payload = {
      version: SCHEMA_VERSION,
      nextId: this.nextId,
      items: Array.from(this.items.values()).map((item) => ({
        id: item.id,
        priority: item.priority,
        value: item.value,
      })),
    };
    atomicWriteFile(this.filePath, `${JSON.stringify(payload, null, 2)}\n`);
  }
}

function createQueue(filePath) {
  return new PersistentPriorityQueue({ filePath });
}

module.exports = {
  PersistentPriorityQueue,
  createQueue,
};
