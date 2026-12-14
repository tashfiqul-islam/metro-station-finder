/**
 * Reads the pixel size an image file declares in its own header (METRO-107). Only the formats the brand
 * assets use: PNG and ICO. No decoding and no dependency; a header that is truncated or not one of these
 * formats gives null, so a caller fails closed.
 */
export interface ImageSize {
  readonly format: "png" | "ico";
  /** One size per image in the file (an ICO holds several; the others hold one). */
  readonly sizes: readonly { readonly width: number; readonly height: number }[];
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const ascii = (bytes: Uint8Array, start: number, length: number): string =>
  String.fromCodePoint(...bytes.subarray(start, start + length));

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function png(bytes: Uint8Array): ImageSize | null {
  if (bytes.length < 24 || !PNG_SIGNATURE.every((byte, index) => bytes[index] === byte))
    return null;
  if (ascii(bytes, 12, 4) !== "IHDR") return null;
  const data = view(bytes);
  return { format: "png", sizes: [{ width: data.getUint32(16), height: data.getUint32(20) }] };
}

function ico(bytes: Uint8Array): ImageSize | null {
  if (bytes.length < 6) return null;
  const data = view(bytes);
  const count = data.getUint16(4, true);
  if (data.getUint16(0, true) !== 0 || data.getUint16(2, true) !== 1 || count === 0) return null;
  if (bytes.length < 6 + 16 * count) return null;
  const sizes: { width: number; height: number }[] = [];
  for (let index = 0; index < count; index += 1) {
    const entry = 6 + 16 * index;
    // A stored 0 means 256.
    sizes.push({ width: data.getUint8(entry) || 256, height: data.getUint8(entry + 1) || 256 });
  }
  return { format: "ico", sizes };
}

/** The declared size of a PNG or ICO file, or null when the header is not one of those. */
export function imageSize(bytes: Uint8Array): ImageSize | null {
  return png(bytes) ?? ico(bytes);
}
