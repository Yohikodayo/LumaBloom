import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, readdir, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Buffer } from 'node:buffer';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { build } from 'esbuild';
import { _electron } from 'playwright-core';

const require = createRequire(import.meta.url);

// 僅替換原生對話框的使用者選擇；實際 IPC、GPU、utility 編碼與磁碟寫入不替換。
test('離線桌面匯入、歷史、PNG/JPEG、取消與失敗清理', { timeout: 180_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'lumabloom-acceptance-'));
  let app;
  try {
    const bundle = await build({ stdin: { contents: `
      export { pngFixture } from './tests/helpers/encoded-fixtures';
      export { defaultEffects } from './shared/defaults/effects';
    `, resolveDir: process.cwd() }, bundle: true, platform: 'node', format: 'esm', write: false });
    const helpers = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
    const source = helpers.pngFixture([], 97, 73);
    const sourcePath = join(root, 'source.png');
    await writeFile(sourcePath, source);
    const executable = process.env.LUMABLOOM_TEST_APP;
    app = await _electron.launch({
      executablePath: executable || require('electron'),
      args: [...(executable ? [] : [resolve('.')]), `--user-data-dir=${join(root, 'profile')}`],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '' },
      timeout: 30_000,
    });
    await app.evaluate(({ dialog, session }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
      dialog.showMessageBox = async () => ({ response: 2, checkboxChecked: false });
      session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_details, callback) => callback({ cancel: true }));
    }, sourcePath);
    const page = await app.firstWindow();
    await page.locator('main[data-ready="true"]').waitFor();
    assert.equal(await page.locator('main').getAttribute('data-gpu-state'), 'supported');
    assert.equal(await page.evaluate(() => typeof globalThis.process), 'undefined');
    await page.getByRole('button', { name: '匯入影像', exact: true }).click();
    await page.getByRole('button', { name: '匯出成品', exact: true }).waitFor({ state: 'visible' });
    const intensity = page.getByLabel('光效強度數值', { exact: true });
    await intensity.fill('200');
    await intensity.blur();
    await page.getByRole('button', { name: '復原', exact: true }).click();
    assert.equal(await intensity.inputValue(), '100');
    await page.getByRole('button', { name: '重做', exact: true }).click();
    assert.equal(await intensity.inputValue(), '200');

    const parameters = { ...helpers.defaultEffects(), intensity: 2 };
    // UI 已持有一份來源；另開受控文件只供底層匯出契約驗收，仍由原生開檔授權。
    await page.evaluate(() => globalThis.desktop.setDirty(false));
    const opened = await page.evaluate(() => globalThis.desktop.openImage());
    assert.ok(opened.ok && opened.value);
    const request = { documentId: opened.value.id, parameters, mask: { schemaVersion: 1, width: 97, height: 73, strokes: [] }, format: 'png', quality: 100, preserveAlpha: true, background: [0, 0, 0] };
    await page.evaluate(() => {
      globalThis.acceptanceStatuses = [];
      globalThis.desktop.onExportStatus(status => globalThis.acceptanceStatuses.push(status));
    });
    const run = async (path, options, cancel = false) => {
      await app.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath });
      }, path);
      const started = await page.evaluate(value => globalThis.desktop.startExport(value), options);
      assert.ok(started.ok && started.value, JSON.stringify(started));
      if (cancel) {
        const result = await page.evaluate(id => globalThis.desktop.cancelExport(id), started.value);
        assert.ok(result.ok);
      }
      await page.waitForFunction(id => globalThis.acceptanceStatuses.some(s => s.id === id && s.state !== 'running'), started.value, { timeout: 90_000 });
      return page.evaluate(id => globalThis.acceptanceStatuses.find(s => s.id === id && s.state !== 'running'), started.value);
    };
    const decode = async path => page.evaluate(async bytes => {
      const bitmap = await globalThis.createImageBitmap(new globalThis.Blob([new Uint8Array(bytes)]));
      const canvas = new globalThis.OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d', { colorSpace: 'srgb' });
      context.drawImage(bitmap, 0, 0);
      const result = { width: bitmap.width, height: bitmap.height, rgba: Array.from(context.getImageData(0, 0, bitmap.width, bitmap.height).data) };
      bitmap.close();
      return result;
    }, Array.from(await readFile(path)));
    for (const [format, quality] of [['png', 100], ['jpeg', 100], ['jpeg', 75], ['jpeg', 50]]) {
      const path = join(root, `output-${quality}.${format}`);
      const started = performance.now();
      assert.equal((await run(path, { ...request, format, quality, preserveAlpha: format === 'png' })).state, 'completed');
      const image = await decode(path);
      assert.equal(image.width, 97);
      assert.equal(image.height, 73);
      assert.ok(image.rgba.every(value => value === 255), '純白來源與光效合成須維持純白及不透明');
      console.log(`EXPORT_ACCEPTANCE ${format} ${quality} ${Math.round(performance.now() - started)}ms`);
    }
    for (const layerCount of [3, 32]) {
      const layers = Array.from({ length: layerCount }, (_, index) => ({ id: randomUUID(), name: `Light ${index + 1}`, enabled: true, parameters: { ...parameters, radiusPx: index % 2 ? 690 : 24, advanced: { mode: index % 2 ? 'streak' : 'diffuse', hazeAmount: 0.15, dispersionAmount: 0.3, rotationDeg: 35, streakDetail: 0.7 } }, mask: request.mask }));
      for (const format of ['png', 'jpeg']) {
        const path = join(root, `layers-${layerCount}.${format}`);
        const status = await run(path, { ...request, layers, format, quality: 75, preserveAlpha: format === 'png' });
        assert.equal(status.state, 'completed', status.message);
        const image = await decode(path);
        assert.equal(image.width, 97); assert.equal(image.height, 73);
        assert.ok(image.rgba.every(value => value === 255));
      }
    }
    const cancelled = join(root, 'cancelled.png');
    await writeFile(cancelled, 'EXISTING');
    assert.equal((await run(cancelled, request, true)).state, 'cancelled');
    assert.equal(await readFile(cancelled, 'utf8'), 'EXISTING');
    const failed = join(root, 'failed.png');
    await mkdir(failed);
    assert.equal((await run(failed, request)).state, 'failed');
    assert.ok(!(await readdir(root)).some(name => name.endsWith('.tmp')));
    assert.deepEqual(await readFile(sourcePath), Buffer.from(source));
    await page.evaluate(id => globalThis.desktop.closeDocument(id), opened.value.id);
  } finally {
    if (app) {
      await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
      await app.close().catch(() => {});
    }
    await rm(root, { recursive: true, force: true });
  }
});
