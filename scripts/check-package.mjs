import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { extractFile } from '@electron/asar';

const archive='release/mac-arm64/LumaBloom.app/Contents/Resources/app.asar';
if(!existsSync(archive))throw new Error('PACKAGE_MISSING');
execFileSync('/usr/bin/codesign',['--verify','--deep','--strict','release/mac-arm64/LumaBloom.app']);
const cli='node_modules/@electron/asar/bin/asar.js';
const files=execFileSync(process.execPath,[cli,'list',archive],{encoding:'utf8'}).split('\n');
for(const suffix of ['/dist/electron/main.cjs','/dist/electron/preload.cjs','/dist/electron/export-preload.cjs','/dist/electron/encoder.cjs','/dist/renderer/index.html','/dist/renderer/export/main.js']){
  if(!files.some((name)=>name.endsWith(suffix)))throw new Error('PACKAGE_RESOURCE_MISSING');
}
if(!files.some((name)=>/worker-.*\.js$/.test(name)))throw new Error('WORKER_MISSING');
if(files.some((name)=>/\/(?:tests|\.env|\.git|node_modules)(?:\/|$)/.test(name)))throw new Error('UNEXPECTED_PACKAGE_CONTENT');
// 檢查封裝入口本身，不以工作目錄的建置檔案替代。
const index=extractFile(archive,'dist/renderer/index.html').toString('utf8');
if(/<style|onload=|https?:\/\//.test(index.replace(/<meta[^>]*http-equiv="Content-Security-Policy"[^>]*>/,'')))throw new Error('CSP_UNSAFE_ENTRY');
for(const file of files.filter(name=>/^\/dist\/renderer\/.*\.js$/.test(name))){
  const script=extractFile(archive,file.slice(1)).toString('utf8');
  if(script.includes('gpu-reference')||script.includes('streamed-39MP-three-layers'))throw new Error('DEVELOPMENT_HARNESS_PACKAGED');
}
const exported=extractFile(archive,'dist/renderer/export/main.js').toString('utf8');
if(!exported.includes('#version 300 es'))throw new Error('EXPORT_SHADER_MISSING');
console.log('PACKAGE_CHECK_PASSED');
