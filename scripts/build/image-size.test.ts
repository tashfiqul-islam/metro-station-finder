import { imageSize } from "./image-size.ts";

const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values);
const zeros = (count: number): number[] => Array.from({ length: count }, () => 0);
const iconEntry = (size: number): number[] => [size, size, 0, 0, 1, 0, 32, ...zeros(9)];
const ascii = (value: string): number[] => Array.from(value, (char) => char.codePointAt(0) ?? 0);
const u32be = (value: number): number[] => [
  value >>> 24,
  (value >>> 16) & 255,
  (value >>> 8) & 255,
  value & 255,
];

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const png = (width: number, height: number): Uint8Array =>
  bytes(...SIGNATURE, ...u32be(13), ...ascii("IHDR"), ...u32be(width), ...u32be(height), 8, 6, 0);

describe("imageSize", () => {
  test("reads a PNG header", () => {
    expect(imageSize(png(192, 100))).toEqual({
      format: "png",
      sizes: [{ width: 192, height: 100 }],
    });
  });

  test("rejects a PNG signature without an IHDR chunk and a short file", () => {
    const broken = png(1, 1);
    broken.set(ascii("XXXX"), 12);
    expect(imageSize(broken)).toBeNull();
    expect(imageSize(png(1, 1).subarray(0, 20))).toBeNull();
    expect(imageSize(bytes())).toBeNull();
  });

  test("reads every ICO entry and maps 0 to 256", () => {
    const header = [0, 0, 1, 0, 2, 0];
    expect(imageSize(bytes(...header, ...iconEntry(16), ...iconEntry(0)))).toEqual({
      format: "ico",
      sizes: [
        { width: 16, height: 16 },
        { width: 256, height: 256 },
      ],
    });
  });

  test("rejects an ICO that is short, has no images or is not type 1", () => {
    expect(imageSize(bytes(0, 0, 1))).toBeNull();
    expect(imageSize(bytes(0, 0, 1, 0, 0, 0))).toBeNull();
    expect(imageSize(bytes(0, 0, 2, 0, 1, 0, ...zeros(16)))).toBeNull();
    expect(imageSize(bytes(0, 0, 1, 0, 3, 0, 16, 16))).toBeNull();
  });
});
