import { EngineError } from "../errors";
import { checkedPixelCount } from "../tiles/tile-planner";
import { crc32 } from "../formats/png";
import { validateRgbProfile } from "./icc-profile";

/** 編碼影像的已驗證中繼資料；未標記色彩的來源明確按 sRGB 解讀，不保留 ICC／EXIF。 */
export interface ImageMetadata {
  readonly format: "jpeg" | "png";
  readonly width: number;
  readonly height: number;
  readonly orientation: number;
  readonly hasAlpha: boolean;
  readonly color: "srgb-tagged" | "srgb-assumed" | "icc";
  /** PNG iCCP 的 zlib 資料視圖；解碼前依工作預算解壓並驗證。 */
  readonly compressedProfile?: Uint8Array;
}

const PNG = [137, 80, 78, 71, 13, 10, 26, 10];

/** 檢查實際簽章、結構、色彩標記與安全尺寸；不依賴副檔名或設定匯入 MB／MP 配額。 */
export function inspectImage(bytes: Uint8Array): ImageMetadata {
  if (bytes.length >= 8 && PNG.every((v, i) => bytes[i] === v))
    return inspectPng(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return inspectJpeg(bytes);
  throw new EngineError("INVALID_IMAGE");
}

function inspectPng(bytes: Uint8Array): ImageMetadata {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8,
    width = 0,
    height = 0,
    type = -1,
    depth = 0,
    orientation = 1;
  let idat = false,
    endedData = false,
    palette = false,
    paletteEntries = 0,
    hasAlpha = false,
    tagged = false;
  const singletons = new Set<string>();
  let compressedProfile: Uint8Array | undefined;
  let nonSrgb = false;
  while (offset < bytes.length) {
    if (offset + 12 > bytes.length) invalid();
    const length = view.getUint32(offset);
    const end = offset + length + 12;
    if (end > bytes.length) invalid();
    const chunk = String.fromCharCode(
      ...bytes.subarray(offset + 4, offset + 8),
    );
    if (!/^[A-Za-z]{4}$/.test(chunk)) invalid();
    if (crc32(bytes.subarray(offset + 4, end - 4)) !== view.getUint32(end - 4))
      invalid();
    if (offset === 8 && chunk !== "IHDR") invalid();
    if (
      ["IHDR", "PLTE", "tRNS", "sRGB", "iCCP", "gAMA", "cHRM", "eXIf", "IEND"].includes(
        chunk,
      )
    ) {
      if (singletons.has(chunk)) invalid();
      singletons.add(chunk);
    }
    const start = offset + 8;
    if (chunk === "IHDR") {
      if (length !== 13 || offset !== 8) invalid();
      width = view.getUint32(start);
      height = view.getUint32(start + 4);
      checkedPixelCount(width, height);
      if (width > 0x7fffffff || height > 0x7fffffff) invalid();
      depth = bytes[start + 8]!;
      type = bytes[start + 9]!;
      const packed = type === 0 || type === 3;
      if (
        !(packed ? [1, 2, 4, 8].includes(depth) : depth === 8) ||
        ![0, 2, 3, 4, 6].includes(type)
      )
        throw new EngineError("UNSUPPORTED_COLOR");
      if (
        bytes[start + 10] !== 0 ||
        bytes[start + 11] !== 0 ||
        ![0, 1].includes(bytes[start + 12]!)
      )
        invalid();
      hasAlpha = type === 4 || type === 6;
    } else if (chunk === "IDAT") {
      if (endedData || (type === 3 && !palette)) invalid();
      idat = true;
    } else {
      if (idat) endedData = true;
      if (chunk === "IEND") {
        if (length !== 0 || !idat || end !== bytes.length) invalid();
        if (nonSrgb && !compressedProfile) throw new EngineError("UNSUPPORTED_COLOR");
        return {
          format: "png",
          width,
          height,
          orientation,
          hasAlpha,
          color: compressedProfile ? "icc" : tagged ? "srgb-tagged" : "srgb-assumed",
          ...(compressedProfile ? { compressedProfile } : {}),
        };
      }
      if (chunk === "cICP")
        throw new EngineError("UNSUPPORTED_COLOR");
      if (chunk === "iCCP") {
        const payload = bytes.subarray(start, start + length);
        const separator = payload.indexOf(0);
        if (idat || palette || separator < 1 || separator > 79 || separator + 2 >= length || payload[separator + 1] !== 0 || singletons.has("sRGB"))
          throw new EngineError("INVALID_COLOR_PROFILE");
        compressedProfile = payload.subarray(separator + 2);
      } else if (chunk === "PLTE") {
        if (
          idat ||
          length === 0 ||
          length % 3 !== 0 ||
          length > 768 ||
          (type === 3 && length / 3 > 2 ** depth) ||
          type === 0 ||
          type === 4
        )
          invalid();
        palette = true;
        paletteEntries = length / 3;
      } else if (chunk === "tRNS") {
        if (
          idat ||
          hasAlpha ||
          (type === 0 && length !== 2) ||
          (type === 2 && length !== 6) ||
          (type === 3 && (!palette || length === 0 || length > paletteEntries))
        )
          invalid();
        hasAlpha = true;
      } else if (chunk === "sRGB") {
        if (idat || length !== 1 || bytes[start]! > 3 || compressedProfile) invalid();
        tagged = true;
      } else if (chunk === "gAMA") {
        if (idat || length !== 4) invalid();
        nonSrgb ||= view.getUint32(start) !== 45455;
      } else if (chunk === "cHRM") {
        if (idat || length !== 32) invalid();
        const srgb = [31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000];
        nonSrgb ||= srgb.some((v, i) => view.getUint32(start + i * 4) !== v);
      } else if (chunk === "eXIf") {
        const exif = inspectTiff(bytes.subarray(start, start + length));
        orientation = exif.orientation;
        tagged ||= exif.srgb;
        nonSrgb ||= exif.uncalibrated;
      } else if (chunk !== "IHDR" && chunk.charCodeAt(0) < 97) invalid();
    }
    offset = end;
  }
  return invalid();
}

function inspectJpeg(bytes: Uint8Array): ImageMetadata {
  if (
    bytes.length < 4 ||
    bytes[bytes.length - 2] !== 0xff ||
    bytes[bytes.length - 1] !== 0xd9
  )
    invalid();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2,
    width = 0,
    height = 0,
    orientation = 1,
    tagged = false;
  let uncalibrated = false;
  let profileCount = 0;
  const profileParts = new Map<number, Uint8Array>();
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) invalid();
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++]!;
    if (
      marker === 0 ||
      marker === 0xd8 ||
      marker === 0xd9 ||
      (marker >= 0xd0 && marker <= 0xd7)
    )
      invalid();
    if (offset + 2 > bytes.length) invalid();
    const length = view.getUint16(offset);
    if (length < 2 || offset + length > bytes.length) invalid();
    const start = offset + 2,
      end = offset + length;
    if (marker === 0xda) {
      if (!width || !height || length < 6) invalid();
      if (profileCount) {
        if (profileParts.size !== profileCount) throw new EngineError("INVALID_COLOR_PROFILE");
        const size = [...profileParts.values()].reduce((sum, part) => sum + part.length, 0);
        const profile = new Uint8Array(size);
        let position = 0;
        for (let i = 1; i <= profileCount; i++) {
          const part = profileParts.get(i);
          if (!part) throw new EngineError("INVALID_COLOR_PROFILE");
          profile.set(part, position); position += part.length;
        }
        validateRgbProfile(profile);
      } else if (uncalibrated) throw new EngineError("UNSUPPORTED_COLOR");
      return {
        format: "jpeg",
        width,
        height,
        orientation,
        hasAlpha: false,
        color: profileCount ? "icc" : tagged ? "srgb-tagged" : "srgb-assumed",
      };
    }
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      if (width || length < 8) invalid();
      const components = bytes[start + 5]!;
      if (bytes[start] !== 8 || ![1, 3].includes(components))
        throw new EngineError("UNSUPPORTED_COLOR");
      if (length !== 8 + 3 * components) invalid();
      height = view.getUint16(start + 1);
      width = view.getUint16(start + 3);
      checkedPixelCount(width, height);
    } else if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      ![0xc4, 0xc8, 0xcc].includes(marker)
    ) {
      throw new EngineError("UNSUPPORTED_COLOR");
    } else if (
      marker === 0xe2 &&
      startsWith(bytes, start, end, "ICC_PROFILE\0")
    ) {
      if (end - start < 15) throw new EngineError("INVALID_COLOR_PROFILE");
      const sequence = bytes[start + 12]!, count = bytes[start + 13]!;
      if (!count || !sequence || sequence > count || (profileCount && profileCount !== count) || profileParts.has(sequence))
        throw new EngineError("INVALID_COLOR_PROFILE");
      profileCount = count;
      profileParts.set(sequence, bytes.subarray(start + 14, end));
    } else if (marker === 0xe1 && startsWith(bytes, start, end, "Exif\0\0")) {
      const exif = inspectTiff(bytes.subarray(start + 6, end));
      orientation = exif.orientation;
      tagged ||= exif.srgb;
      uncalibrated ||= exif.uncalibrated;
    } else if (
      marker === 0xee &&
      startsWith(bytes, start, end, "Adobe") &&
      end - start >= 12
    ) {
      if (bytes[start + 11] === 2) throw new EngineError("UNSUPPORTED_COLOR");
    }
    offset = end;
  }
  return invalid();
}

function startsWith(
  bytes: Uint8Array,
  start: number,
  end: number,
  text: string,
): boolean {
  return (
    end - start >= text.length &&
    [...text].every((v, i) => bytes[start + i] === v.charCodeAt(0))
  );
}

function inspectTiff(bytes: Uint8Array): {
  orientation: number;
  srgb: boolean;
  uncalibrated: boolean;
} {
  if (bytes.length < 8) return invalid();
  const little = bytes[0] === 0x49 && bytes[1] === 0x49;
  if (!little && !(bytes[0] === 0x4d && bytes[1] === 0x4d)) return invalid();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(2, little) !== 42) return invalid();
  let orientation = 1,
    srgb = false,
    uncalibrated = false;
  const readDirectory = (
    offset: number,
    primary: boolean,
  ): number | undefined => {
    if (offset < 8 || offset + 2 > bytes.length) return invalid();
    const count = view.getUint16(offset, little);
    if (offset + 2 + count * 12 + 4 > bytes.length) return invalid();
    let subdirectory: number | undefined;
    for (let i = 0; i < count; i++) {
      const position = offset + 2 + i * 12;
      const tag = view.getUint16(position, little);
      if ((tag === 0x112 && primary) || tag === 0xa001) {
        if (
          view.getUint16(position + 2, little) !== 3 ||
          view.getUint32(position + 4, little) !== 1
        )
          return invalid();
        const value = view.getUint16(position + 8, little);
        if (tag === 0x112) {
          if (value < 1 || value > 8) return invalid();
          orientation = value;
        } else if (value === 1) srgb = true;
        else uncalibrated = true;
      } else if (tag === 0x8769 && primary) {
        if (
          view.getUint16(position + 2, little) !== 4 ||
          view.getUint32(position + 4, little) !== 1
        )
          return invalid();
        subdirectory = view.getUint32(position + 8, little);
      }
    }
    return subdirectory;
  };
  const secondary = readDirectory(view.getUint32(4, little), true);
  if (secondary !== undefined) readDirectory(secondary, false);
  return { orientation, srgb, uncalibrated };
}

function invalid(): never {
  throw new EngineError("INVALID_IMAGE");
}
