# Persistent Priority Queue

Double-ended priority queue in Node.js. State is saved to a JSON file after every mutation so a new process can reload the same queue.

Requires **Node.js 18+**. No packages to install.

```bash
node test.js
node demo.js
```

## Why dual heaps

A classic binary heap gives `extract_min` in O(log n) but `extract_max` in O(n). This assignment needs both ends, plus `update` and `delete` by id.

`module.js` keeps:

- a `Map` of `id → { id, priority, value }` for O(1) lookup
- an **indexed min-heap** and an **indexed max-heap** of ids
- a position map on each heap so any id can be removed or re-heapified in O(log n)

Equal priorities are ordered by `id` so the heap order is total and stable. Heap arrays are not written to disk; they are rebuilt from the item list on load.

File writes use a temp file then rename (copy+replace on Windows if rename cannot overwrite) so a crash is less likely to leave a half-written JSON file.

A balanced BST would also support min/max in O(log n). Heaps are the structure interviewers usually expect for a priority queue, and they are straightforward to implement correctly in JavaScript.

File storage was chosen over PostgreSQL so the zip/GitHub submission runs with zero services.

## API

```js
const { PersistentPriorityQueue, createQueue } = require("./module");

const queue = createQueue("./queue-data.json");
// same as: new PersistentPriorityQueue({ filePath: "./queue-data.json" })
```

Lower numeric `priority` is extracted first by `extract_min` / `peek`. Values must be JSON-serializable.

| Method | Description |
|---|---|
| `insert(priority, value)` | Enqueue. Returns `{ id, priority, value }`. |
| `extract_min()` | Remove and return the lowest-priority item. Throws if empty. |
| `extract_max()` | Remove and return the highest-priority item. Throws if empty. |
| `peek()` | Return the min item without removing it (standard PQ peek). Throws if empty. |
| `peek_max()` | Extra helper: max item without removing it. |
| `update(id, { priority?, value? })` | Change priority and/or value. Throws if `id` is missing. |
| `delete(id)` | Remove by id. Throws if missing. |
| `is_empty()` | `true` when there are no items. |
| `size()` | Extra helper: item count. |

## Complexity

| Operation | Time |
|---|---|
| `insert`, `extract_min`, `extract_max`, `update`, `delete` | O(log n) |
| `peek`, `peek_max`, `is_empty`, `size` | O(1) |
| load from file | O(n) |

## Persistence format

Default file: `queue-data.json` in the current working directory (overridable via `filePath`).

```json
{
  "version": 1,
  "nextId": 4,
  "items": [
    { "id": "1", "priority": 10, "value": "job-a" }
  ]
}
```

`demo.js` writes `demo-queue.json` next to the script.

## Real-world use cases

- **OS / thread scheduling** — run the highest-priority ready task next.
- **Dijkstra / A\*** — decrease-key on a node when a shorter path is found (`update`).
- **Hospital triage / incident response** — extract the most urgent case; still inspect both ends of the queue.
- **Printer and job queues** — jobs wait by priority; cancel with `delete`.
- **Discrete-event simulation** — next event is the min timestamp.
- **Traffic / packet scheduling** — send high-priority packets first while bounding latency of the rest.
