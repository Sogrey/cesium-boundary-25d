const fs = require('fs');
const path = require('path');
const https = require('https');

const BASE = 'https://geo.datav.aliyun.com/areas_v3/bound/';
const OUT = path.join(__dirname, '..', 'apps', 'workbench', 'public', 'data');

function download(url, dest) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);
    https.get(url, (res) => {
      if (res.statusCode !== 200) {
        file.close();
        try { fs.unlinkSync(dest); } catch {}
        reject(new Error(`HTTP ${res.statusCode}`));
        return;
      }
      res.pipe(file);
      file.on('finish', () => { file.close(); resolve(); });
    }).on('error', reject);
  });
}

async function main() {
  // 从所有 _full.json 提取市级 adcode
  const fullFiles = fs.readdirSync(OUT).filter(f => f.endsWith('_full.json'));
  const cityAdcodes = new Set();

  for (const f of fullFiles) {
    const data = JSON.parse(fs.readFileSync(path.join(OUT, f), 'utf-8'));
    for (const feature of data.features) {
      const adcode = String(feature.properties.adcode);
      // 市级：6位数字，末两位为 00，但不是 0000（排除省级）
      if (/^\d{6}$/.test(adcode) && adcode.endsWith('00') && !adcode.endsWith('0000')) {
        cityAdcodes.add(adcode);
      }
    }
  }

  console.log(`found ${cityAdcodes.size} city adcodes`);

  let count = 0;
  for (const adcode of cityAdcodes) {
    const dest = path.join(OUT, `${adcode}.json`);
    if (fs.existsSync(dest)) { count++; continue; }
    try {
      await download(`${BASE}${adcode}.json`, dest);
      count++;
      if (count % 20 === 0) console.log(`  ${count}/${cityAdcodes.size}...`);
    } catch (e) { /* skip */ }
  }

  const allFiles = fs.readdirSync(OUT);
  const totalSize = allFiles.reduce((sum, f) => sum + fs.statSync(path.join(OUT, f)).size, 0);
  console.log(`\n=== done: ${count} cities, total ${allFiles.length} files, ${(totalSize / 1024 / 1024).toFixed(1)} MB ===`);
}

main().catch(console.error);
