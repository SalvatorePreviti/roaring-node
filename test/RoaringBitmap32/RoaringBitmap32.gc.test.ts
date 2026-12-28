import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import RoaringBitmap32 from "../../RoaringBitmap32";

setFlagsFromString("--expose-gc");
const gc: () => void = runInNewContext("gc");

const COUNT = 50;
const VALUES = [1, 2, 3, 70000];

const newBitmap = () => new RoaringBitmap32(VALUES);
const readValues = async (serialized: Promise<Uint8Array>) =>
  RoaringBitmap32.deserialize(await serialized, "portable").toUint32Array();

/** Runs `create` COUNT times in its own frame, so no bitmap stays reachable from the stack. */
function createMany<T>(create: () => T): T[] {
  const result: T[] = [];
  for (let i = 0; i < COUNT; ++i) {
    result.push(create());
  }
  return result;
}

function instancesAfterGc(): number {
  gc();
  gc();
  return RoaringBitmap32.getInstancesCount();
}

describe("RoaringBitmap32 garbage collection", () => {
  const asyncOperations: [string, () => Promise<Uint32Array>][] = [
    ["toUint32ArrayAsync", () => newBitmap().toUint32ArrayAsync()],
    ["toUint32ArrayAsync into a buffer", () => newBitmap().toUint32ArrayAsync(new Uint32Array(4))],
    ["serializeAsync", () => readValues(newBitmap().serializeAsync("portable"))],
    ["toUint32ArrayAsync of a readonly view", () => newBitmap().asReadonlyView().toUint32ArrayAsync()],
    ["serializeAsync of a readonly view", () => readValues(newBitmap().asReadonlyView().serializeAsync("portable"))],
  ];

  for (const [name, start] of asyncOperations) {
    it(`keeps the bitmap alive while ${name} is pending`, async () => {
      const before = instancesAfterGc();
      const pending = createMany(start);
      const during = instancesAfterGc();
      const results = await Promise.all(pending);
      expect(during - before).toBe(COUNT);
      expect(results.map((result) => Array.from(result))).toEqual(Array(COUNT).fill(VALUES));
    });
  }

  it("keeps the source of a reachable readonly view alive", () => {
    const before = instancesAfterGc();
    const views = createMany(() => newBitmap().asReadonlyView());
    expect(instancesAfterGc() - before).toBe(COUNT);
    expect(views.map((view) => view.toArray())).toEqual(Array(COUNT).fill(VALUES));
  });

  it("frees readonly views, their sources and frozen bitmaps once unreachable", async () => {
    const before = instancesAfterGc();
    const refs = [
      ...createMany(() => new WeakRef(newBitmap().asReadonlyView())),
      ...createMany(() => {
        const bitmap = newBitmap();
        bitmap.freeze();
        return new WeakRef(bitmap.asReadonlyView());
      }),
    ];
    // A WeakRef keeps its target alive until the current job ends.
    await new Promise((resolve) => setImmediate(resolve));
    expect(instancesAfterGc() - before).toBe(0);
    expect(refs.map((ref) => ref.deref())).toEqual(Array(refs.length).fill(undefined));
  });

  it("returns the same readonly view while it is reachable", () => {
    const bitmap = newBitmap();
    const view = bitmap.asReadonlyView();
    gc();
    expect(bitmap.asReadonlyView()).toBe(view);
  });
});
