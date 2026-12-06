/** 開發檢查入口；正式建置以 file replacement 移除測試程式依賴。 */
export const developmentTools = {
  enabled: true,
  async createSynthetic():Promise<Uint8Array<ArrayBuffer>>{
    const width=640,height=480;
    const rows=async function*(){for(let y=0;y<height;y++){
      const row=new Uint8Array(width*4);
      for(let x=0;x<width;x++){const glow=Math.exp(-((x-330)**2+(y-220)**2)/180)*255;row[x*4]=Math.min(255,15+x/12+glow);row[x*4+1]=Math.min(255,18+y/15+glow);row[x*4+2]=Math.min(255,30+glow);row[x*4+3]=255;}yield row;
    }};
    const {encodePng}=await import('../engine/encoding/png-encoder');
    const chunks:Uint8Array<ArrayBuffer>[]=[];for await(const part of encodePng(width,height,rows(),8_000_000))chunks.push(part);
    return new Uint8Array(await new Blob(chunks).arrayBuffer());
  },
  async validate(large = false): Promise<object> {
    const { runGpuTests } = await import("../../tests/gpu/runner");
    return runGpuTests(large);
  },
};
