import { describe, expect, it } from "vitest";
import RoaringBitmap32 from "../../RoaringBitmap32";

const ERROR_INVALID = "RoaringBitmap32 - the buffer does not contain a valid portable bitmap";
const ERROR_ARGUMENT = "Buffer, Uint8Array, ArrayBuffer or SharedArrayBuffer expected";

const operations = [
  ["portableOrInPlace", "orInPlace"],
  ["portableAndInPlace", "andInPlace"],
  ["portableAndNotInPlace", "andNotInPlace"],
  ["portableXorInPlace", "xorInPlace"],
] as const;

function sequence(start: number, count: number, step: number): Uint32Array {
  return new Uint32Array(count).map((_, i) => start + i * step);
}

function bitmapOf(...parts: Uint32Array[]): RoaringBitmap32 {
  const result = new RoaringBitmap32();
  for (const part of parts) {
    result.addMany(part);
  }
  result.runOptimize();
  return result;
}

const array = sequence(10, 1000, 7);
const bitset = sequence(20, 20000, 3);
const run = sequence(1000, 30000, 1);
const offset = (values: Uint32Array, key: number) => values.map((v) => v + key * 65536);

const bitmaps: Record<string, RoaringBitmap32> = {
  empty: new RoaringBitmap32(),
  array: bitmapOf(array),
  "other array": bitmapOf(sequence(11, 900, 5)),
  bitset: bitmapOf(bitset),
  "other bitset": bitmapOf(sequence(0, 32768, 2)),
  run: bitmapOf(run),
  "other run": bitmapOf(sequence(20000, 20000, 1), sequence(50000, 10, 1)),
  full: RoaringBitmap32.fromRange(0, 65536),
  "disjoint keys": bitmapOf(offset(array, 5), offset(bitset, 7), offset(run, 9)),
  mixed: bitmapOf(array, offset(bitset, 5), offset(run, 7), offset(array, 9), offset(array, 65535)),
};

/** A copy of the buffer that starts at an odd address and is followed by other bytes. */
function unaligned(buffer: Uint8Array): Uint8Array {
  const storage = new Uint8Array(buffer.length + 30).fill(0xff);
  storage.set(buffer, 1);
  return storage.subarray(1);
}

describe("RoaringBitmap32 portable in place operations", () => {
  it("has the expected containers in the test data", () => {
    expect(bitmaps.array.statistics().arrayContainers).eq(1);
    expect(bitmaps.bitset.statistics().bitsetContainers).eq(1);
    expect(bitmaps.run.statistics().runContainers).eq(1);
    expect(bitmaps.mixed.statistics()).toMatchObject({ arrayContainers: 3, bitsetContainers: 1, runContainers: 1 });
  });

  for (const [portableOp, op] of operations) {
    describe(portableOp, () => {
      for (const [leftName, left] of Object.entries(bitmaps)) {
        it(`is the same as deserialize and ${op}, ${leftName}`, () => {
          for (const [rightName, right] of Object.entries(bitmaps)) {
            const serialized = right.serialize("portable");
            const expected = left.clone()[op](RoaringBitmap32.deserialize(serialized, "portable"));
            for (const input of [serialized, unaligned(serialized)]) {
              const before = Buffer.from(input);
              const actual = left.clone();
              expect(actual.size).eq(left.size); // the size must not remain in cache
              expect(actual[portableOp](input)).eq(actual);
              expect(actual.isEqual(expected), rightName).eq(true);
              expect(actual.size, rightName).eq(expected.size);
              expect(before.equals(input)).eq(true);
              input.fill(0xff); // the bitmap must not refer to the buffer
              expect(actual.isEqual(expected), rightName).eq(true);
              input.set(before);
            }
          }
        });
      }

      it("is the same with random bitmaps", () => {
        let seed = 123456789;
        const random = (n: number) => {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          return Math.floor((seed / 4294967296) * n);
        };
        const randomBitmap = () => {
          const result = new RoaringBitmap32();
          for (let i = random(6); i > 0; --i) {
            const start = random(8) * 65536 + random(65536);
            if (random(2)) {
              result.addRange(start, start + random(100000));
            } else {
              result.addMany(sequence(start, random(8000), 1 + random(40)));
            }
          }
          if (random(2)) {
            result.runOptimize();
          }
          return result;
        };
        for (let i = 0; i < 200; ++i) {
          const left = randomBitmap();
          const serialized = randomBitmap().serialize("portable");
          const expected = left.clone()[op](RoaringBitmap32.deserialize(serialized, "portable"));
          left[portableOp](random(2) ? serialized : unaligned(serialized));
          expect(left.isEqual(expected), `iteration ${i}`).eq(true);
          expect(left.size).eq(expected.size);
        }
      });

      it("accepts the same bitmap serialized", () => {
        const bitmap = bitmaps.mixed.clone();
        bitmap[portableOp](bitmap.serialize("portable"));
        expect(bitmap.isEqual(bitmaps.mixed.clone()[op](bitmaps.mixed.clone()))).eq(true);
      });

      it("accepts the same types of buffers as deserialize", () => {
        const serialized = bitmaps.mixed.serialize("portable");
        const expected = bitmaps.array.clone()[op](bitmaps.mixed);
        const arrayBuffer = new Uint8Array(serialized).buffer;
        const shared = new SharedArrayBuffer(serialized.length);
        new Uint8Array(shared).set(serialized);
        const inputs = [
          arrayBuffer,
          new Uint8Array(arrayBuffer),
          new Int8Array(arrayBuffer),
          new Uint8ClampedArray(arrayBuffer),
          shared,
          new Uint8Array(shared),
        ];
        for (const input of inputs) {
          expect(bitmaps.array.clone()[portableOp](input).isEqual(expected)).eq(true);
        }
      });

      it("throws and does not change the bitmap if the content is invalid", () => {
        const serialized = bitmaps.mixed.serialize("portable");
        const unsorted = new Uint8Array(new RoaringBitmap32([1, 2, 3]).serialize("portable"));
        unsorted[unsorted.length - 2] = 0; // 1, 2, 0
        const duplicates = new Uint8Array(new RoaringBitmap32([1, 2, 3]).serialize("portable"));
        duplicates[duplicates.length - 2] = 2; // 1, 2, 2
        const inputs = [
          new Uint8Array(0),
          new ArrayBuffer(0),
          new SharedArrayBuffer(0),
          new Uint8Array(1),
          new Uint8Array(64),
          new Uint8Array(64).fill(0xff),
          unsorted,
          duplicates,
          bitmaps.mixed.serialize("croaring"),
          serialized.subarray(1),
          ...[1, 4, 7, 8, 9, 30, 100, 5000, serialized.length - 1].map((n) => serialized.subarray(0, n)),
        ];
        const bitmap = bitmaps.mixed.clone();
        const iterator = bitmap[Symbol.iterator]();
        iterator.next();
        for (const input of inputs) {
          expect(() => bitmap[portableOp](input)).to.throw(Error, ERROR_INVALID);
          expect(bitmap.isEqual(bitmaps.mixed)).eq(true);
          expect(bitmap.size).eq(bitmaps.mixed.size);
        }
        // The version did not change, the iterator remains valid.
        expect([...iterator].length).eq(bitmap.size - 1);
      });

      it("throws if the buffer is detached", () => {
        const { buffer } = new Uint8Array(bitmaps.array.serialize("portable"));
        const view = new Uint8Array(buffer);
        structuredClone(buffer, { transfer: [buffer] });
        const bitmap = bitmaps.array.clone();
        expect(() => bitmap[portableOp](buffer)).to.throw(Error, ERROR_INVALID);
        expect(() => bitmap[portableOp](view)).to.throw(Error, ERROR_INVALID);
        expect(bitmap.isEqual(bitmaps.array)).eq(true);
      });

      it("supports resizable buffers", () => {
        const serialized = bitmaps.array.serialize("portable");
        const buffer = new (ArrayBuffer as any)(serialized.length + 100, { maxByteLength: 100000 });
        const tracking = new Uint8Array(buffer);
        const fixed = new Uint8Array(buffer, 0, serialized.length);
        fixed.set(serialized);
        const expected = bitmaps.bitset.clone()[op](bitmaps.array);
        for (const input of [buffer, tracking, fixed]) {
          expect(bitmaps.bitset.clone()[portableOp](input).isEqual(expected)).eq(true);
        }
        buffer.resize(serialized.length - 2);
        for (const input of [buffer, tracking, fixed]) {
          const bitmap = bitmaps.bitset.clone();
          expect(() => bitmap[portableOp](input)).to.throw(Error, ERROR_INVALID);
          expect(bitmap.isEqual(bitmaps.bitset)).eq(true);
        }
      });

      it("throws if the argument is not a buffer", () => {
        const bitmap = new RoaringBitmap32([1, 2, 3]);
        for (const input of [undefined, null, 1, "abc", {}, [1, 2, 3], new RoaringBitmap32([1])]) {
          expect(() => bitmap[portableOp](input as any)).to.throw(TypeError, ERROR_ARGUMENT);
        }
        expect(() => (bitmap as any)[portableOp]()).to.throw(TypeError, ERROR_ARGUMENT);
        expect(bitmap.toArray()).deep.eq([1, 2, 3]);
      });

      it("invalidates the iterators", () => {
        const bitmap = bitmapOf(sequence(0, 10000, 3));
        const iterator = bitmap[Symbol.iterator]();
        iterator.next();
        bitmap[portableOp](new RoaringBitmap32([1]).serialize("portable"));
        expect(() => [...iterator]).to.throw("RoaringBitmap32 iterator - bitmap changed while iterating");
      });

      it("throws while the bitmap is temporarily frozen", async () => {
        const bitmap = new RoaringBitmap32([1, 2, 3]);
        const input = new RoaringBitmap32([2, 3, 4]).serialize("portable");
        const promise = bitmap.serializeAsync("portable");
        expect(() => bitmap[portableOp](input)).to.throw("This bitmap is frozen and cannot be modified");
        await promise;
        bitmap[portableOp](input);
        expect(bitmap.isEqual(new RoaringBitmap32([1, 2, 3])[op]([2, 3, 4]))).eq(true);
      });
    });
  }
});
