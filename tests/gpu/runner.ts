import { TileRowWriter } from "../../src/engine/encoding/tile-row-writer";
import { RenderEngine } from "../../src/engine/render-engine";
import { EngineError } from "../../src/engine/errors";
import { renderTiles } from "../../src/engine/tiles/tile-renderer";
import { defaultEffects, defaultAdvanced } from "../../shared/defaults/effects";
import {
  crop,
  fixture,
  halfImage,
  type FixtureKind,
} from "../helpers/fixtures";
import { comparePixels, referenceRender } from "../helpers/reference-renderer";
import { encodeJpeg } from "../../src/engine/encoding/jpeg-encoder";
import { encodePng } from "../../src/engine/encoding/png-encoder";
import { decodeImage } from "../../src/engine/decode/decode-image";
import { iccProfileFixture } from "../helpers/icc-fixture";
import { crc32 } from "../../src/engine/formats/png";
import { rasterizeMask } from "../../src/engine/mask/mask-rasterizer";

interface CheckResult {
  name: string;
  ok: boolean;
  max?: number;
  rmse?: number;
  code?: string;
}

/** 真正的 WebGL 數值驗證，可在受控桌面測試或獨立本機瀏覽器頁面執行。 */
export async function runGpuTests(includeLarge = false): Promise<object> {
  const results: CheckResult[] = [];
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", {
    antialias: false,
    depth: false,
    stencil: false,
  });
  if (!gl) return { ok: false, code: "WEBGL2_UNAVAILABLE", results };
  const started = performance.now();
  let engine: RenderEngine | undefined;
  try {
    engine = new RenderEngine(gl);
    for (const kind of [
      "point",
      "gradient",
      "transparent",
      "boundary",
    ] as FixtureKind[]) {
      const image = fixture(kind);
      const options = {
        parameters: { ...defaultEffects(), threshold: 0.2, radiusPx: 12 },
        workingBudgetBytes: 8_000_000,
      };
      const full = engine.render(image, options);
      const reference = comparePixels(full, referenceRender(image, options));
      results.push({
        name: `${kind}:gpu-reference`,
        ok: reference.max <= 3 && reference.rmse <= 0.75,
        ...reference,
      });
      const tiled = new Uint8ClampedArray(full.length);
      await renderTiles(
        engine,
        {
          width: image.width,
          height: image.height,
          read: async (rect) => ({ image: crop(image, rect) }),
        },
        options,
        async (tile, pixels) => {
          for (let y = 0; y < tile.output.height; y++)
            tiled.set(
              pixels.subarray(
                y * tile.output.width * 4,
                (y + 1) * tile.output.width * 4,
              ),
              ((tile.output.y + y) * image.width + tile.output.x) * 4,
            );
        },
        23,
      );
      const difference = comparePixels(tiled, full);
      results.push({
        name: `${kind}:tiled-full`,
        ok: difference.max <= 1 && difference.rmse <= 0.1,
        ...difference,
      });
    }
    const variants = [
      { name: "wide", kind: "gradient", w: 385, h: 257, radius: 160, advanced: { ...defaultAdvanced(), dispersionAmount: 0.5 } },
      { name: "haze", kind: "boundary", w: 129, h: 97, radius: 12, advanced: { ...defaultAdvanced(), hazeAmount: 0.7, dispersionAmount: 0.3 } },
      { name: "streak35", kind: "point", w: 129, h: 97, radius: 24, advanced: { ...defaultAdvanced(), mode: "streak" as const, hazeAmount: 0.3, dispersionAmount: 0.65, rotationDeg: 35, streakDetail: 0.8 } },
      { name: "streak90", kind: "point", w: 129, h: 97, radius: 24, advanced: { ...defaultAdvanced(), mode: "streak" as const, rotationDeg: 90, streakDetail: 1 } },
      { name: "portrait-radius690", kind: "gradient", w: 385, h: 257, radius: 690, advanced: defaultAdvanced() },
      { name: "transparent-haze", kind: "transparent", w: 129, h: 97, radius: 16, advanced: { ...defaultAdvanced(), hazeAmount: 0.5, dispersionAmount: 1 } },
    ];
    for (const v of variants) {
      const image = fixture(v.kind as FixtureKind, v.w, v.h);
      const options = { parameters: { ...defaultEffects(), threshold: 0.25, intensity: 0.8, radiusPx: v.radius, advanced: v.advanced }, workingBudgetBytes: 128_000_000 };
      const full = engine.render(image, options);
      const reference = comparePixels(full, referenceRender(image, options));
      results.push({ name: `${v.name}:gpu-reference`, ok: reference.max <= 3 && reference.rmse <= 0.75, ...reference });
      const tiled = new Uint8ClampedArray(full.length);
      await renderTiles(engine, { width: image.width, height: image.height, read: async rect => ({ image: crop(image, rect) }) }, options, async (tile, pixels) => {
        for (let y = 0; y < tile.output.height; y++) tiled.set(pixels.subarray(y * tile.output.width * 4, (y + 1) * tile.output.width * 4), ((tile.output.y + y) * image.width + tile.output.x) * 4);
      }, v.radius > 128 ? 160 : 33);
      const difference = comparePixels(tiled, full);
      results.push({ name: `${v.name}:tiled-full`, ok: difference.max <= 1 && difference.rmse <= 0.1, ...difference });
    }
    for (const kind of ["gradient", "transparent", "boundary"] as FixtureKind[]) {
      const image = fixture(kind, 129, 97);
      const mask = Float32Array.from({ length: image.width * image.height }, (_, i) => i % image.width / (image.width - 1));
      const layers = [
        { parameters: { ...defaultEffects(), intensity: 0.4, threshold: 0.2, radiusPx: 24 }, mask },
        { parameters: { ...defaultEffects(), intensity: 0.6, threshold: 0.3, radiusPx: 16, advanced: { ...defaultAdvanced(), mode: "streak" as const, rotationDeg: 35, hazeAmount: 0.4, dispersionAmount: 0.7 } } },
      ];
      const options = { parameters: defaultEffects(), layers, workingBudgetBytes: 128_000_000 };
      const full = engine.render(image, options);
      const reference = comparePixels(full, referenceRender(image, options));
      results.push({ name: `layers-${kind}:gpu-reference`, ok: reference.max <= 3 && reference.rmse <= 0.75, ...reference });
      const reversed = comparePixels(full, engine.render(image, { ...options, layers: [...layers].reverse() }));
      results.push({ name: `layers-${kind}:order`, ok: reversed.max <= 1, ...reversed });
      const tiled = new Uint8ClampedArray(full.length);
      await renderTiles(engine, { width: image.width, height: image.height, read: async rect => ({ image: crop(image, rect), layerMasks: [Float32Array.from({ length: rect.width * rect.height }, (_, i) => mask[(rect.y + Math.floor(i / rect.width)) * image.width + rect.x + i % rect.width]!), new Float32Array(rect.width * rect.height).fill(1)] }) }, { ...options, layers: layers.map(layer => ({ parameters: layer.parameters })) }, async (tile, pixels) => {
        for (let y = 0; y < tile.output.height; y++) tiled.set(pixels.subarray(y * tile.output.width * 4, (y + 1) * tile.output.width * 4), ((tile.output.y + y) * image.width + tile.output.x) * 4);
      }, 33);
      const difference = comparePixels(tiled, full);
      results.push({ name: `layers-${kind}:tiled-full`, ok: difference.max <= 1 && difference.rmse <= 0.1, ...difference });
      const disabled = comparePixels(engine.render(image, { ...options, layers: [] }), referenceRender(image, { ...options, layers: [] }));
      results.push({ name: `layers-${kind}:all-disabled`, ok: disabled.max === 0, ...disabled });
      const single = comparePixels(engine.render(image, { ...options, layers: [layers[0]!] }), engine.render(image, { parameters: layers[0]!.parameters, mask, workingBudgetBytes: options.workingBudgetBytes }));
      results.push({ name: `layers-${kind}:single-legacy`, ok: single.max <= 1, ...single });
    }
    {
      const image = fixture("boundary", 385, 257);
      const parameters = { ...defaultEffects(), radiusPx: 160, threshold: 0.2, advanced: { ...defaultAdvanced(), hazeAmount: 0.4, dispersionAmount: 0.3 } };
      const options = { parameters, layers: [{ parameters }], workingBudgetBytes: 5_000_000 };
      const full = engine.render(image, { ...options, workingBudgetBytes: 32_000_000 });
      const tiled = new Uint8ClampedArray(full.length);
      await renderTiles(engine, { width: image.width, height: image.height, read: async rect => ({ image: crop(image, rect) }) }, options, async (tile, pixels) => {
        for (let y = 0; y < tile.output.height; y++) tiled.set(pixels.subarray(y * tile.output.width * 4, (y + 1) * tile.output.width * 4), ((tile.output.y + y) * image.width + tile.output.x) * 4);
      }, 1024, 32);
      const difference = comparePixels(tiled, full);
      results.push({ name: "budgeted-wide-haze:tiled-full", ok: difference.max <= 1 && difference.rmse <= 0.1, ...difference });
    }
    {
      const image = fixture("gradient", 129, 97);
      const pixels = engine.render(image, { parameters: defaultEffects(), layers: [], workingBudgetBytes: image.width * image.height * 132 });
      const difference = comparePixels(pixels, image.rgba);
      results.push({ name: "budgeted-all-disabled:original", ok: difference.max === 0, ...difference });
    }
    for (const kind of ["boundary", "transparent"] as FixtureKind[]) {
      const image = fixture(kind, 129, 97);
      const mask = Float32Array.from({ length: image.width * image.height }, (_, i) => i % image.width / image.width);
      const parameters = { ...defaultEffects(), radiusPx: 690, threshold: 0.2, intensity: 0.7, colorize: { rgb: [0.4, 0.8, 1] as const, amount: 0.5 }, advanced: { ...defaultAdvanced(), mode: "streak" as const, rotationDeg: 35, hazeAmount: 0.4, dispersionAmount: 0.6 } };
      const layers = [{ parameters, mask }, { parameters: { ...defaultEffects(), radiusPx: 4, intensity: 0.4 } }, { parameters: { ...parameters, radiusPx: 1484, threshold: 0.4, intensity: 0.2 } }];
      const options = { parameters, layers, workingBudgetBytes: 180_000, preserveAlpha: kind === "transparent", background: [0.2, 0.1, 0.3] as const };
      const full = engine.render(image, { ...options, workingBudgetBytes: 16_000_000 });
      const tiled = new Uint8ClampedArray(full.length);
      await renderTiles(engine, { width: image.width, height: image.height, read: async rect => ({ image: crop(image, rect), layerMasks: [Float32Array.from({ length: rect.width * rect.height }, (_, i) => mask[(rect.y + Math.floor(i / rect.width)) * image.width + rect.x + i % rect.width]!), new Float32Array(rect.width * rect.height).fill(1), new Float32Array(rect.width * rect.height).fill(1)] }) }, { ...options, layers: layers.map(layer => ({ parameters: layer.parameters })) }, async (tile, pixels) => {
        for (let y = 0; y < tile.output.height; y++) tiled.set(pixels.subarray(y * tile.output.width * 4, (y + 1) * tile.output.width * 4), ((tile.output.y + y) * image.width + tile.output.x) * 4);
      }, 1024, 32);
      const difference = comparePixels(tiled, full);
      results.push({ name: `streamed-${kind}:tiled-full`, ok: difference.max <= 1 && difference.rmse <= 0.1, ...difference });
    }
    if (includeLarge) {
      const width = 5120, height = 7680;
      const parameters = { ...defaultEffects(), radiusPx: 1484, intensity: 0.65, threshold: 0.25, softKnee: 0.7, advanced: { ...defaultAdvanced(), hazeAmount: 0.15 } };
      const options = { parameters, layers: [{ parameters }, { parameters: { ...parameters, radiusPx: 690, intensity: 0.28 } }, { parameters: { ...defaultEffects(), radiusPx: 24 } }], workingBudgetBytes: 160_000_000 };
      const channels = [new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>(), new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>()];
      const writers = channels.map(channel => channel.writable.getWriter());
      const encoded = channels.map(async (channel, index) => {
        const reader = channel.readable.getReader();
        const rows = async function* () { try { while (true) { const item = await reader.read(); if (item.done) break; yield item.value; } } finally { reader.releaseLock(); } };
        const parts: Uint8Array<ArrayBuffer>[] = [];
        const stream = index === 0 ? encodePng(width, height, rows(), 8_000_000) : encodeJpeg(width, height, rows(), 75, 8_000_000);
        for await (const part of stream) parts.push(part);
        const bitmap = await createImageBitmap(new Blob(parts, { type: index === 0 ? "image/png" : "image/jpeg" }));
        const valid = bitmap.width === width && bitmap.height === height;
        bitmap.close();
        return valid;
      });
      for (const task of encoded) void task.catch(error => { for (const writer of writers) void writer.abort(error).catch(() => {}); });
      const rowWriter = new TileRowWriter(width, height, async row => { await Promise.all(writers.map(writer => writer.write(row))); });
      let pixels = 0, valid = true;
      await renderTiles(engine, { width, height, read: async rect => {
        const rgba = new Uint8ClampedArray(rect.width * rect.height * 4);
        for (let y = 0; y < rect.height; y++) for (let x = 0; x < rect.width; x++) {
          const p = (y * rect.width + x) * 4, gx = rect.x + x, gy = rect.y + y;
          const value = (gx - 2560) ** 2 + (gy - 3840) ** 2 < 120 ** 2 ? 255 : Math.floor(gx / width * 75 + gy / height * 30);
          rgba[p] = value; rgba[p + 1] = value; rgba[p + 2] = value; rgba[p + 3] = 255;
        }
        return { image: { width: rect.width, height: rect.height, rgba } };
      } }, options, async (tile, rgba) => {
        pixels += tile.output.width * tile.output.height;
        valid &&= rgba.length === tile.output.width * tile.output.height * 4 && rgba.every((value, i) => i % 4 !== 3 || value === 255);
        await rowWriter.write(tile, rgba);
      }, 1024, 128);
      rowWriter.finish();
      await Promise.all(writers.map(writer => writer.close()));
      const formats = await Promise.all(encoded);
      for (let i = 0; i < formats.length; i++) results.push({ name: `streamed-39MP-three-layers:${i === 0 ? "PNG" : "JPEG75"}-decode`, ok: formats[i]! });
      results.push({ name: "streamed-39MP-three-layers:160MB", ok: valid && pixels === width * height });
    }
    const beamPoint = fixture("point", 129, 129);
    const pointOptions = { parameters: { ...defaultEffects(), threshold: 0.1, radiusPx: 48, intensity: 4 }, workingBudgetBytes: 16_000_000 };
    const normal = engine.render(beamPoint, pointOptions);
    const unchangedAdvanced = comparePixels(normal, engine.render(beamPoint, { ...pointOptions, parameters: { ...pointOptions.parameters, advanced: defaultAdvanced() } }));
    results.push({ name: "advanced-zero:legacy", ok: unchangedAdvanced.max === 0, ...unchangedAdvanced });
    const dispersed = engine.render(beamPoint, { ...pointOptions, parameters: { ...pointOptions.parameters, advanced: { ...defaultAdvanced(), dispersionAmount: 1 } } });
    results.push({ name: "dispersion:only-glow-channels", ok: dispersed.some((value, i) => i % 4 === 0 && value !== dispersed[i + 2]) });
    const fog = engine.render(beamPoint, { ...pointOptions, parameters: { ...pointOptions.parameters, advanced: { ...defaultAdvanced(), hazeAmount: 1 } } });
    results.push({ name: "haze:adds-low-frequency", ok: fog.some((value, i) => i % 4 !== 3 && value > normal[i]!) });
    const spreads = [];
    for (const rotationDeg of [0, 90]) {
      const pixels = engine.render(beamPoint, { ...pointOptions, parameters: { ...pointOptions.parameters, advanced: { ...defaultAdvanced(), mode: "streak", rotationDeg, streakDetail: 1 } } });
      let xx = 0, yy = 0;
      for (let y = 0; y < 129; y++) for (let x = 0; x < 129; x++) {
        if (x === 64 && y === 64) continue;
        const weight = pixels[(y * 129 + x) * 4]!;
        xx += weight * (x - 64) ** 2; yy += weight * (y - 64) ** 2;
      }
      spreads.push({ xx, yy });
    }
    results.push({ name: "streak:rotation-axis", ok: spreads[0]!.xx > spreads[0]!.yy * 5 && spreads[1]!.yy > spreads[1]!.xx * 5 });
    for (const radiusPx of [160, 690]) for (const mode of ["diffuse", "streak"] as const) {
      const image = fixture("gradient", 384, 256);
      const parameters = { ...defaultEffects(), threshold: 0.25, radiusPx, advanced: { ...defaultAdvanced(), mode, hazeAmount: 0.5, dispersionAmount: 0.6, rotationDeg: 35 } };
      const full = engine.render(image, { parameters, workingBudgetBytes: 128_000_000 });
      const preview = engine.render(halfImage(image), { parameters, pixelScale: 0.5, workingBudgetBytes: 128_000_000 });
      const difference = comparePixels(preview, halfImage({ ...image, rgba: full }).rgba);
      results.push({ name: `${mode}-${radiusPx}:preview-full`, ok: difference.max <= 12 && difference.rmse <= 3, ...difference });
    }
    {
      const image = fixture("transparent", 129, 97);
      const mask = { schemaVersion: 1 as const, width: image.width, height: image.height, strokes: [{ tool: "erase" as const, radiusPx: 35, hardness: 0.4, points: [{ x: 75, y: 45 }, { x: 100, y: 65 }] }] };
      const options = { parameters: { ...defaultEffects(), threshold: 0.25, radiusPx: 24, advanced: { ...defaultAdvanced(), mode: "streak" as const, rotationDeg: -25, hazeAmount: 0.7, dispersionAmount: 0.8 }, colorize: { rgb: [0.3, 0.6, 1] as const, amount: 0.65 } }, preserveAlpha: false, background: [0.1, 0.15, 0.2] as const, workingBudgetBytes: 128_000_000 };
      const weights = rasterizeMask(mask, { x: 0, y: 0, width: image.width, height: image.height });
      const full = engine.render(image, { ...options, mask: weights });
      const reference = comparePixels(full, referenceRender(image, { ...options, mask: weights }));
      results.push({ name: "advanced-mask-color:gpu-reference", ok: reference.max <= 3 && reference.rmse <= 0.75, ...reference });
      const tiled = new Uint8ClampedArray(full.length);
      await renderTiles(engine, { width: image.width, height: image.height, read: async rect => ({ image: crop(image, rect), mask: rasterizeMask(mask, rect) }) }, options, async (tile, pixels) => {
        for (let y = 0; y < tile.output.height; y++) tiled.set(pixels.subarray(y * tile.output.width * 4, (y + 1) * tile.output.width * 4), ((tile.output.y + y) * image.width + tile.output.x) * 4);
      }, 33);
      const difference = comparePixels(tiled, full);
      results.push({ name: "advanced-mask-color:tiled-full", ok: difference.max <= 1 && difference.rmse <= 0.1, ...difference });
    }
    const source = fixture("gradient", 192, 128);
    const parameters = { ...defaultEffects(), threshold: 0.2, radiusPx: 24 };
    const full = engine.render(source, {
      parameters,
      workingBudgetBytes: 8_000_000,
    });
    const preview = engine.render(halfImage(source), {
      parameters,
      pixelScale: 0.5,
      workingBudgetBytes: 8_000_000,
    });
    const smaller = halfImage({
      width: source.width,
      height: source.height,
      rgba: full,
    });
    const difference = comparePixels(preview, smaller.rgba);
    results.push({
      name: "gradient:preview-full",
      ok: difference.max <= 12 && difference.rmse <= 3,
      ...difference,
    });
    const maskSource = fixture("boundary");
    const mask = new Float32Array(maskSource.width * maskSource.height).fill(
      0.25,
    );
    const color = {
      ...parameters,
      colorize: { amount: 0.7, rgb: [0.5, 0.8, 1] as const },
    };
    const maskedOptions = {
      parameters: color,
      mask,
      preserveAlpha: false,
      background: [0.1, 0.2, 0.3] as const,
      workingBudgetBytes: 8_000_000,
    };
    const masked = comparePixels(
      engine.render(maskSource, maskedOptions),
      referenceRender(maskSource, maskedOptions),
    );
    results.push({
      name: "mask-color-background",
      ok: masked.max <= 3 && masked.rmse <= 0.75,
      ...masked,
    });
    const zeroSource = fixture("gradient");
    const zero = comparePixels(
      engine.render(zeroSource, {
        parameters: { ...parameters, intensity: 0 },
        workingBudgetBytes: 8_000_000,
      }),
      zeroSource.rgba,
    );
    results.push({ name: "zero-intensity", ok: zero.max === 0, ...zero });
    const point = fixture("point");
    const noSpread = comparePixels(
      engine.render(point, {
        parameters: { ...parameters, radiusPx: 0 },
        workingBudgetBytes: 8_000_000,
      }),
      point.rgba,
    );
    results.push({ name: "zero-radius", ok: noSpread.max === 0, ...noSpread });
    const codecSource = fixture("gradient", 13, 9);
    const rows = async function* () {
      for (let y = 0; y < codecSource.height; y++)
        yield new Uint8Array(
          codecSource.rgba.slice(
            y * codecSource.width * 4,
            (y + 1) * codecSource.width * 4,
          ),
        );
    };
    let jpegBytes = new Uint8Array();
    let decodedJpeg: Uint8Array | Uint8ClampedArray = new Uint8Array();
    for (const quality of [100, 75, 50] as const) {
      const parts: Uint8Array<ArrayBuffer>[] = [];
      for await (const part of encodeJpeg(13, 9, rows(), quality, 8_000_000))
        parts.push(part);
      const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
      const decoded = await decodeImage(bytes, 8_000_000);
      try {
        const pixels = (
          await decoded.read({ x: 0, y: 0, width: 13, height: 9 })
        ).image.rgba;
        const difference = comparePixels(pixels, codecSource.rgba);
        results.push({
          name: `jpeg-${quality}:browser-roundtrip`,
          ok: difference.max <= 12 && difference.rmse <= 4,
          ...difference,
        });
        if (quality === 100) {
          jpegBytes = bytes;
          decodedJpeg = pixels;
        }
      } finally {
        decoded.dispose();
      }
    }
    const pngParts: Uint8Array<ArrayBuffer>[] = [];
    for await (const part of encodePng(13, 9, rows(), 8_000_000))
      pngParts.push(part);
    const png = await decodeImage(
      new Uint8Array(await new Blob(pngParts).arrayBuffer()),
      8_000_000,
    );
    try {
      const difference = comparePixels(
        (await png.read({ x: 0, y: 0, width: 13, height: 9 })).image.rgba,
        codecSource.rgba,
      );
      results.push({
        name: "png:browser-roundtrip",
        ok: difference.max === 0,
        ...difference,
      });
    } finally {
      png.dispose();
    }
    // 線性 RGB 描述檔的灰階不是 sRGB 位元組；預期轉換可辨識描述檔遭忽略的退化。
    const profile = iccProfileFixture(1);
    const profileData = new Uint8Array(await new Response(new Blob([profile]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
    const iccpPayload = new Uint8Array(profileData.length + 5);
    iccpPayload.set([82, 71, 66, 0, 0]); iccpPayload.set(profileData, 5);
    const iccp = new Uint8Array(iccpPayload.length + 12), iccpView = new DataView(iccp.buffer);
    iccpView.setUint32(0, iccpPayload.length); iccp.set([105, 67, 67, 80], 4); iccp.set(iccpPayload, 8);
    iccpView.setUint32(iccp.length - 4, crc32(iccp.subarray(4, -4)));
    const iccRows = async function* () { for (let y = 0; y < 2; y++) yield new Uint8Array([128, 64, 32, 255, 128, 64, 32, 255]); };
    for (const format of ["png", "jpeg"] as const) {
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      const encoded = format === "png" ? encodePng(2, 2, iccRows(), 8_000_000) : encodeJpeg(2, 2, iccRows(), 100, 8_000_000);
      for await (const part of encoded) chunks.push(part);
      const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
      let tagged: Uint8Array<ArrayBuffer>;
      if (format === "jpeg") {
        const segment = new Uint8Array(profile.length + 18);
        segment.set([255, 226, (profile.length + 16) >> 8, (profile.length + 16) & 255]);
        segment.set(new TextEncoder().encode("ICC_PROFILE\0"), 4); segment.set([1, 1], 16); segment.set(profile, 18);
        tagged = new Uint8Array(await new Blob([bytes.slice(0, 2), segment, bytes.slice(2)]).arrayBuffer());
      } else {
        const parts = [bytes.slice(0, 33), iccp];
        const view = new DataView(bytes.buffer);
        for (let offset = 33; offset < bytes.length;) {
          const end = offset + view.getUint32(offset) + 12;
          if (String.fromCharCode(...bytes.subarray(offset + 4, offset + 8)) !== "sRGB") parts.push(bytes.slice(offset, end));
          offset = end;
        }
        tagged = new Uint8Array(await new Blob(parts).arrayBuffer());
      }
      const decoded = await decodeImage(tagged, 8_000_000);
      try {
        const actual = (await decoded.read({ x: 0, y: 0, width: 2, height: 2 })).image.rgba;
        const expected = new Uint8ClampedArray([188, 137, 99, 255, 188, 137, 99, 255, 188, 137, 99, 255, 188, 137, 99, 255]);
        const difference = comparePixels(actual, expected);
        results.push({ name: `icc:${format}-linear-rgb-to-srgb`, ok: decoded.metadata.color === "icc" && difference.max <= 3 && difference.rmse <= 2, ...difference });
      } finally { decoded.dispose(); }
    }
    for (let orientation = 1; orientation <= 8; orientation++) {
      const payload = new Uint8Array(32),
        view = new DataView(payload.buffer);
      payload.set([69, 120, 105, 102, 0, 0, 73, 73]);
      view.setUint16(8, 42, true);
      view.setUint32(10, 8, true);
      view.setUint16(14, 1, true);
      view.setUint16(16, 0x112, true);
      view.setUint16(18, 3, true);
      view.setUint32(20, 1, true);
      view.setUint16(24, orientation, true);
      const tagged = new Uint8Array(jpegBytes.length + 36);
      tagged.set([255, 216, 255, 225, 0, 34]);
      tagged.set(payload, 6);
      tagged.set(jpegBytes.subarray(2), 38);
      const decoded = await decodeImage(tagged, 8_000_000);
      try {
        const expected = new Uint8ClampedArray(decodedJpeg.length);
        for (let y = 0; y < 9; y++)
          for (let x = 0; x < 13; x++) {
            const positions = [
              [x, y],
              [12 - x, y],
              [12 - x, 8 - y],
              [x, 8 - y],
              [y, x],
              [8 - y, x],
              [8 - y, 12 - x],
              [y, 12 - x],
            ];
            const [xx, yy] = positions[orientation - 1]!;
            expected.set(
              decodedJpeg.subarray((y * 13 + x) * 4, (y * 13 + x + 1) * 4),
              (yy! * decoded.width + xx!) * 4,
            );
          }
        const difference = comparePixels(
          (
            await decoded.read({
              x: 0,
              y: 0,
              width: decoded.width,
              height: decoded.height,
            })
          ).image.rgba,
          expected,
        );
        results.push({
          name: `exif-${orientation}`,
          ok: difference.max === 0,
          ...difference,
        });
      } finally {
        decoded.dispose();
      }
    }
    const controller = new AbortController();
    controller.abort();
    try {
      engine.render(zeroSource, {
        parameters,
        signal: controller.signal,
        workingBudgetBytes: 8_000_000,
      });
      results.push({ name: "cancel", ok: false });
    } catch (error) {
      results.push({
        name: "cancel",
        ok: error instanceof EngineError && error.code === "CANCELLED",
      });
    }
    const beforeLoss = engine.render(zeroSource, { parameters, workingBudgetBytes: 8_000_000 });
    const loss = gl.getExtension("WEBGL_lose_context");
    if (loss) {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("CONTEXT_LOSS_TIMEOUT")), 3000);
        canvas.addEventListener("webglcontextlost", () => { clearTimeout(timeout); resolve(); }, { once: true });
        loss.loseContext();
      });
      try {
        engine.render(zeroSource, { parameters, workingBudgetBytes: 8_000_000 });
        results.push({ name: "context-lost:reject-render", ok: false });
      } catch (error) {
        results.push({ name: "context-lost:reject-render", ok: error instanceof EngineError && error.code === "GPU_CONTEXT_LOST" });
      }
      engine.dispose();
      const rebuiltGl = document.createElement("canvas").getContext("webgl2", { antialias: false, depth: false, stencil: false });
      if (!rebuiltGl) throw new EngineError("GPU_UNAVAILABLE");
      const rebuilt = new RenderEngine(rebuiltGl);
      try {
        const difference = comparePixels(beforeLoss, rebuilt.render(zeroSource, { parameters, workingBudgetBytes: 8_000_000 }));
        results.push({ name: "context-lost:rebuild-identical", ok: difference.max === 0, ...difference });
      } finally { rebuilt.dispose(); rebuiltGl.getExtension("WEBGL_lose_context")?.loseContext(); }
    } else results.push({ name: "context-lost:extension-unavailable", ok: false });
    engine.dispose();
    try {
      engine.render(zeroSource, { parameters, workingBudgetBytes: 8_000_000 });
      results.push({ name: "dispose", ok: false });
    } catch (error) {
      results.push({
        name: "dispose",
        ok: error instanceof EngineError && error.code === "ENGINE_DISPOSED",
      });
    }
    return {
      ok: results.every((result) => result.ok),
      elapsedMs: performance.now() - started,
      capabilities: engine.capabilities,
      results,
    };
  } catch (error) {
    return {
      ok: false,
      code: error instanceof EngineError ? error.code : "GPU_TEST_FAILED",
      results,
    };
  } finally {
    engine?.dispose();
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

if (document.querySelector("#gpu-results")) {
  void runGpuTests().then((result) => {
    const element = document.querySelector("#gpu-results")!;
    element.textContent = JSON.stringify(result, null, 2);
    element.setAttribute("data-complete", "true");
  });
}
