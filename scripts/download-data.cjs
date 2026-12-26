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
        fs.unlinkSync(dest);
        reject(new Error(`HTTP ${res.statusCode} for ${url}`));
        return;
      }
      res.pipe(file);
      file.on('finish', () => { file.close(); resolve(); });
    }).on('error', (err) => { reject(err); });
  });
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });

  // 1. 下载国家根 _full（省列表）
  await download(`${BASE}100000_full.json`, path.join(OUT, '100000_full.json'));
  console.log('100000_full.json done');

  // 2. 解析省列表
  const provinces = JSON.parse(fs.readFileSync(path.join(OUT, '100000_full.json'), 'utf-8')).features;
  console.log(`provinces count: ${provinces.length}`);

  // 3. 下载每个省的 .json + _full.json
  for (const p of provinces) {
    const adcode = p.properties.adcode;
    if (!/^\d{6}$/.test(adcode)) continue;
    try {
      await download(`${BASE}${adcode}.json`, path.join(OUT, `${adcode}.json`));
      await download(`${BASE}${adcode}_full.json`, path.join(OUT, `${adcode}_full.json`));
      console.log(`  ${adcode} done`);
    } catch (e) {
      console.log(`  ${adcode} FAILED: ${e.message}`);
    }
  }

  // 4. 下载每个市的 .json
  const cityFiles = fs.readdirSync(OUT).filter(f => /_\d{6}_full\.json$/.test(f));
  let cityCount = 0;
  for (const f of cityFiles) {
    const parentAdcode = f.match(/^(\d{6})_full\.json$/)[1];
    const full = JSON.parse(fs.readFileSync(path.join(OUT, f), 'utf-8'));
    for (const city of full.features) {
      const cityAdcode = city.properties.adcode;
      if (!/^\d{6}$/.test(cityAdcode)) continue;
      try {
        await download(`${BASE}${cityAdcode}.json`, path.join(OUT, `${cityAdcode}.json`));
        cityCount++;
      } catch (e) { /* skip */ }
    }
    console.log(`  ${parentAdcode} cities done (total: ${cityCount})`);
  }

  const allFiles = fs.readdirSync(OUT);
  const totalSize = allFiles.reduce((sum, f) => sum + fs.statSync(path.join(OUT, f)).size, 0);
  console.log(`\n=== done: ${allFiles.length} files, ${(totalSize / 1024 / 1024).toFixed(1)} MB ===`);
}

main().catch(console.error);
