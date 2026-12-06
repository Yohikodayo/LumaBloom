import { TileRowWriter } from "../engine/encoding/tile-row-writer";
import { isExportRequest, record } from "../../shared/validation/editor";
import { decodeImage } from "../engine/decode/decode-image";
import { receiveDocument } from "../engine/jobs/document-port";
import { RenderEngine } from "../engine/render-engine";
import { renderTiles } from "../engine/tiles/tile-renderer";
import { rasterizeMask } from "../engine/mask/mask-rasterizer";
import { exportBudgets, EXPORT_BAND_HEIGHT } from "../engine/jobs/export-budget";
import { exportFailureCode } from "../../shared/validation/export-error";

let started = false;
window.addEventListener("message", (event: MessageEvent<unknown>) => {
  if (
    started ||
    event.source !== window ||
    !record(event.data) ||
    event.data["type"] !== "lumabloom:export-job" ||
    event.ports.length !== 3
  )
    return;
  const value = event.data["value"];
  if (
    !record(value) ||
    !isExportRequest(value["request"]) ||
    typeof value["encodedBytes"] !== "number" ||
    typeof value["budget"] !== "number"
  )
    return;
  started = true;
  const request = value["request"],
    budget = value["budget"],
    encodedBytes = value["encodedBytes"];
  const layers = request.layers?.filter(layer => layer.enabled);
  const [sourcePort, rowPort, controlPort] = event.ports as [
    MessagePort,
    MessagePort,
    MessagePort,
  ];
  let failureStage: string = "decode", renderBytes = 0, completedRows = 0;
  const abort = new AbortController();
  controlPort.onmessage = () => abort.abort();
  controlPort.start();
  void (async () => {
    const decoded = await decodeImage(
      await receiveDocument(sourcePort, encodedBytes, abort.signal),
      budget,
      abort.signal,
    );
    const canvas = new OffscreenCanvas(1, 1);
    const gl = canvas.getContext("webgl2", {
      antialias: false,
      depth: false,
      stencil: false,
    });
    let engine: RenderEngine | undefined;
    try {
      if (
        !gl ||
        decoded.width !== request.mask.width ||
        decoded.height !== request.mask.height
      )
        throw new Error("INVALID_IMAGE");
      engine = new RenderEngine(gl);
      const waitRow = (expected: number | "ready"): Promise<void> =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(
            () => done(new Error("ENCODER_TIMEOUT")),
            60_000,
          );
          const cancel = (): void => done(new Error("CANCELLED"));
          const done = (error?: Error): void => {
            clearTimeout(timer);
            rowPort.onmessage = null;
            abort.signal.removeEventListener("abort", cancel);
            if (error) reject(error);
            else resolve();
          };
          rowPort.onmessage = (event: MessageEvent<unknown>) => {
            const m = event.data;
            if (
              record(m) &&
              (expected === "ready"
                ? m["ready"] === true
                : m["ack"] === expected)
            )
              done();
            else done(new Error("ENCODER_FAILED"));
          };
          abort.signal.addEventListener("abort", cancel, { once: true });
          rowPort.start();
        });
      await waitRow("ready");
      const rowSink = new TileRowWriter(decoded.width, decoded.height, async (row, sequence) => {
        const ack = waitRow(sequence);
        // 跨 MessagePortMain 使用逐列複製；移轉可能令接收端見到已移轉的無效緩衝區。
        rowPort.postMessage({ type: "row", sequence, buffer: row.buffer });
        await ack;
        completedRows = sequence + 1;
        controlPort.postMessage({ type: "progress", rows: completedRows });
      });
      failureStage = "budget";
      const { renderBytes: workingBudget } = exportBudgets(decoded.width, decoded.height, encodedBytes, budget, request.format);
      renderBytes = workingBudget;
      await renderTiles(
        engine,
        {
          width: decoded.width,
          height: decoded.height,
          readOriginal: rect => decoded.read(rect),
          readLayer: async (rect, index) => ({ ...(await decoded.read(rect)), mask: rasterizeMask(layers?.[index]?.mask ?? request.mask, rect) }),
          read: async (rect) => {
            const data = await decoded.read(rect);
            return layers ? { ...data, layerMasks: layers.map(layer => rasterizeMask(layer.mask, rect)) }
              : { ...data, mask: rasterizeMask(request.mask, rect) };
          },
        },
        {
          onPhase: phase => { failureStage = phase; controlPort.postMessage({ type: "progress", rows: completedRows, phase }); },
          parameters: request.parameters,
          layers: layers?.map(layer => ({ parameters: layer.parameters })),
          preserveAlpha: request.format === "png" && request.preserveAlpha,
          background: request.background,
          signal: abort.signal,
          workingBudgetBytes: workingBudget,
        },
        (tile, pixels) => rowSink.write(tile, pixels),
        1024,
        EXPORT_BAND_HEIGHT,
      );
      rowSink.finish();
      rowPort.postMessage({ type: "end" });
    } finally {
      decoded.dispose();
      engine?.dispose();
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
    }
  })().catch((error: unknown) => controlPort.postMessage({ type: "error", code: exportFailureCode(error), stage: failureStage, budget, renderBytes }));
});
