#!/usr/bin/env node
/**
 * Operation TERRAFORM — Multi-Region Deterministic Production Asset Pipeline
 * Builds assets/terraform/ (almaty-main) or regions/<id>/terraform/ (other regions)
 * from verified raw inputs using hardened C tools + Chrome WebP encoder.
 * Downloads missing Copernicus DEM GLO-30 & ESA WorldCover tiles unless --skip-fetch is set.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync, spawn } from "node:child_process";
import { parseRegionIdFromArgs, resolveRegionConfig } from "../lib/region-config.mjs";

const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

function sha256File(p) {
  return crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
}

async function downloadFileAtomic(url, destPath, label, attempts = 4) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const partPath = `${destPath}.part`;
  let lastErr = null;
  for (let i = 1; i <= attempts; i += 1) {
    console.log(`Downloading ${label} (attempt ${i}/${attempts}): ${url}`);
    try {
      const resp = await fetch(url, { headers: { Connection: "close" } });
      if (!resp.ok) {
        const err = new Error(`HTTP ${resp.status} downloading ${label} from ${url}`);
        if (resp.status !== 429 && resp.status < 500) err.noRetry = true;
        throw err;
      }
      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.length < 1024) {
        throw new Error(`Downloaded ${label} is unexpectedly small (${buf.length} bytes)`);
      }
      fs.writeFileSync(partPath, buf);
      fs.renameSync(partPath, destPath);
      console.log(`  Saved ${destPath} (${(buf.length / 1048576).toFixed(2)} MB)`);
      return;
    } catch (err) {
      lastErr = err;
      try { fs.rmSync(partPath, { force: true }); } catch {}
      if (err && err.noRetry) throw err;
      if (i < attempts) {
        const delayMs = Math.min(8000, 1000 * (2 ** (i - 1)));
        console.warn(`  Retry in ${delayMs} ms: ${err.message}`);
        await new Promise((res) => setTimeout(res, delayMs));
      }
    }
  }
  throw lastErr;
}

async function ensureRawTiles(cfg, skipFetch) {
  fs.mkdirSync(cfg.sharedRaw.copdemDir, { recursive: true });
  fs.mkdirSync(cfg.sharedRaw.worldcoverDir, { recursive: true });

  for (const tile of cfg.copdemTiles) {
    const dest = path.join(cfg.sharedRaw.copdemDir, tile.file);
    if (fs.existsSync(dest) && fs.statSync(dest).size > 1024) continue;
    if (skipFetch) {
      throw new Error(`Missing Copernicus DEM tile ${dest} (rerun without --skip-fetch to download)`);
    }
    await downloadFileAtomic(tile.url, dest, `CopDEM ${tile.file}`);
  }

  for (const tile of cfg.worldcoverTiles) {
    const dest = path.join(cfg.sharedRaw.worldcoverDir, tile.file);
    if (fs.existsSync(dest) && fs.statSync(dest).size > 1024) continue;
    if (skipFetch) {
      throw new Error(`Missing ESA WorldCover tile ${dest} (rerun without --skip-fetch to download)`);
    }
    await downloadFileAtomic(tile.url, dest, `WorldCover ${tile.tag}`);
  }
}

function encodeDeltaByteplaneGzip(u16Buf, nx, ny) {
  const n = nx * ny;
  if (u16Buf.length !== n * 2) throw new Error(`Expected ${n * 2} bytes, got ${u16Buf.length}`);
  const dv = new DataView(u16Buf.buffer, u16Buf.byteOffset, u16Buf.byteLength);
  const hi = Buffer.allocUnsafe(n);
  const lo = Buffer.allocUnsafe(n);
  for (let y = 0; y < ny; y += 1) {
    let prev = 0;
    const rowOff = y * nx;
    for (let x = 0; x < nx; x += 1) {
      const val = dv.getUint16((rowOff + x) * 2, true);
      const delta = (val - prev) & 0xffff;
      prev = val;
      hi[rowOff + x] = (delta >> 8) & 0xff;
      lo[rowOff + x] = delta & 0xff;
    }
  }
  const payload = Buffer.concat([hi, lo]);
  return zlib.gzipSync(payload, { level: 9 });
}

function computeHeightsStats(heightsBuf, nx, ny, bounds) {
  const dv = new DataView(heightsBuf.buffer, heightsBuf.byteOffset, heightsBuf.byteLength);
  let minM = Infinity;
  let maxM = -Infinity;
  let maxI = 0;
  let maxJ = 0;
  for (let j = 0; j < ny; j += 1) {
    for (let i = 0; i < nx; i += 1) {
      const v = dv.getUint16((j * nx + i) * 2, true);
      if (v < minM) minM = v;
      if (v > maxM) {
        maxM = v;
        maxI = i;
        maxJ = j;
      }
    }
  }
  return {
    minimum: minM,
    maximum: maxM,
    maxGridPoint: {
      lon: bounds.west + (maxI / (nx - 1)) * (bounds.east - bounds.west),
      lat: bounds.north - (maxJ / (ny - 1)) * (bounds.north - bounds.south),
    },
  };
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.onopen = res;
      this.ws.onerror = rej;
    });
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message));
        else res(msg.result);
      }
    };
  }
  async send(method, params = {}, timeoutMs = 60000) {
    await this.ready;
    const id = ++this.id;
    return new Promise((res, rej) => {
      const t = setTimeout(() => {
        this.pending.delete(id);
        rej(new Error(`CDP timeout on ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        res: (v) => {
          clearTimeout(t);
          res(v);
        },
        rej: (e) => {
          clearTimeout(t);
          rej(e);
        },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expr) {
    const r = await this.send("Runtime.evaluate", {
      expression: expr,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) {
      throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    }
    return r.result?.value;
  }
  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

async function encodeWebpsWithChrome(stageDir, jobs) {
  if (!fs.existsSync(CHROME)) throw new Error(`Chrome not found at ${CHROME}`);
  const server = http.createServer((req, res) => {
    const clean = (req.url || "/").split("?")[0].replace(/^\/+/, "");
    if (!clean) {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<!doctype html><html><body></body></html>");
      return;
    }
    const fp = path.join(stageDir, clean);
    if (!fp.startsWith(stageDir) || !fs.existsSync(fp)) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { "Content-Type": "image/png", "Access-Control-Allow-Origin": "*" });
    fs.createReadStream(fp).pipe(res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${server.address().port}/`;
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "tf-webp-chrome-"));
  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu-sandbox",
      "--remote-debugging-port=0",
      `--user-data-dir=${userData}`,
      origin,
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );

  let wsUrl = "";
  try {
    const deadline = Date.now() + 20000;
    await new Promise((resolve, reject) => {
      const onData = (chunk) => {
        const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(chunk.toString());
        if (m) {
          wsUrl = m[1];
          resolve();
        }
      };
      chrome.stderr.on("data", onData);
      chrome.stdout.on("data", onData);
      const iv = setInterval(() => {
        if (Date.now() > deadline) {
          clearInterval(iv);
          reject(new Error("Chrome DevTools timeout"));
        }
      }, 100);
    });
    const listRes = await fetch(wsUrl.replace(/^ws:/, "http:").replace(/\/devtools\/browser\/.*/, "/json/list"));
    const targets = await listRes.json();
    const pageTarget = targets.find((t) => t.type === "page") || targets[0];
    const cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.send("Page.enable");
    await cdp.send("Page.navigate", { url: origin });
    await new Promise((res) => setTimeout(res, 250));

    const results = [];
    for (const job of jobs) {
      const res = await cdp.eval(`(async () => {
        const resp = await fetch(${JSON.stringify(origin + job.srcName)});
        const blob = await resp.blob();
        const bmp = await createImageBitmap(blob);
        const canvas = document.createElement("canvas");
        canvas.width = bmp.width;
        canvas.height = bmp.height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(bmp, 0, 0);
        const dataUrl = canvas.toDataURL("image/webp", ${job.quality});
        return { dataUrl, w: bmp.width, h: bmp.height };
      })()`);
      const b64 = res.dataUrl.split(",")[1];
      const buf = Buffer.from(b64, "base64");
      results.push({ ...job, buf, w: res.w, h: res.h });
    }
    cdp.close();
    return results;
  } finally {
    await new Promise((resolve) => {
      let done = false;
      const fin = () => {
        if (!done) {
          done = true;
          resolve();
        }
      };
      chrome.once("close", fin);
      try {
        chrome.kill("SIGKILL");
      } catch {
        fin();
      }
      setTimeout(fin, 1500);
    });
    server.close();
    try {
      fs.rmSync(userData, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {}
  }
}

async function runBuild(cfg, targetOutDir, opts) {
  await ensureRawTiles(cfg, opts.skipFetch);

  const maxEncodable = cfg.demEncoding.offsetM + 65535 * cfg.demEncoding.scaleM;
  if (cfg.maxElevation && cfg.maxElevation > maxEncodable) {
    console.warn(
      `WARNING [${cfg.id}]: maxElevation (${cfg.maxElevation} m) exceeds uint16 encoding ceiling (${maxEncodable} m for offset=${cfg.demEncoding.offsetM}, scale=${cfg.demEncoding.scaleM}). Set dem.offsetM/dem.scaleM in region-registry.js before shipping ${cfg.id}.`
    );
  }
  if (Number.isFinite(cfg.base) && cfg.base < cfg.demEncoding.offsetM) {
    console.warn(
      `WARNING [${cfg.id}]: base (${cfg.base} m) is below uint16 dem.offsetM (${cfg.demEncoding.offsetM} m). Valleys below ${cfg.demEncoding.offsetM} m will clamp! Lower dem.offsetM in region-registry.js before shipping ${cfg.id}.`
    );
  } else if (Number.isFinite(cfg.base) && cfg.base - cfg.demEncoding.offsetM < 50) {
    console.warn(
      `WARNING [${cfg.id}]: base (${cfg.base} m) is close to dem.offsetM (${cfg.demEncoding.offsetM} m; margin ${cfg.base - cfg.demEncoding.offsetM} m). Verify DEM minimum does not clamp below offsetM.`
    );
  }

  const s2Dir = cfg.workDirs.s2RawDir;
  const s2MetaPath = path.join(s2Dir, "scene-meta.json");
  const s2Meta = fs.existsSync(s2MetaPath)
    ? JSON.parse(fs.readFileSync(s2MetaPath, "utf8"))
    : { sceneId: cfg.isDefault ? "S2C_43TFH_20250723_0_L2A" : "unknown-s2-scene", boaOffset: 0, scenes: [] };
  const boaOffset = Number.isFinite(s2Meta.boaOffset) ? s2Meta.boaOffset : 0;

  const rgiMaskSrc = path.join(cfg.workDirs.labDataDir, "rgi7-mask-2048x1638.u8");
  if (!fs.existsSync(rgiMaskSrc)) {
    throw new Error(`Missing RGI7 mask ${rgiMaskSrc}. Run extract_rgi7.mjs --region ${cfg.id} first.`);
  }

  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), `tf-assets-${cfg.id}-`));
  try {
    // 1. Compile hardened C tools
    const geotiffBin = path.join(stageDir, "geotiff_tool");
    const mapsBin = path.join(stageDir, "build_stage_b_maps");
    execFileSync(
      "clang",
      [
        "-Wall", "-Wextra", "-Werror", "-O2",
        "-I/opt/homebrew/include", "-L/opt/homebrew/lib",
        path.join(cfg.root, "scripts/terraform/geotiff_tool.c"),
        "-ltiff", "-lm", "-o", geotiffBin,
      ],
      { stdio: "inherit" }
    );
    execFileSync(
      "clang",
      [
        "-Wall", "-Wextra", "-Werror", "-O2",
        "-I/opt/homebrew/include", "-L/opt/homebrew/lib",
        path.join(cfg.root, "scripts/terraform/build_stage_b_maps.c"),
        "-ltiff", "-lpng", "-lm", "-o", mapsBin,
      ],
      { stdio: "inherit" }
    );

    // 2. Extract DEM + East Horizon Skirt
    console.log(`[${cfg.id}] Running geotiff_tool extract-copdem...`);
    execFileSync(
      geotiffBin,
      [
        "extract-copdem",
        cfg.sharedRaw.copdemDir,
        stageDir,
        "--west", String(cfg.bounds.west),
        "--east", String(cfg.bounds.east),
        "--south", String(cfg.bounds.south),
        "--north", String(cfg.bounds.north),
        "--nx1s", String(cfg.dem.nx1s),
        "--ny1s", String(cfg.dem.ny1s),
        "--nx21", String(cfg.dem.nx21),
        "--ny21", String(cfg.dem.ny21),
        "--skirt-west", String(cfg.horizonEast.west),
        "--skirt-east", String(cfg.horizonEast.east),
        "--skirt-nx", String(cfg.horizonEast.nx),
        "--skirt-ny", String(cfg.horizonEast.ny),
        "--offset-m", String(cfg.demEncoding.offsetM),
        "--scale-m", String(cfg.demEncoding.scaleM),
        "--tiles", cfg.copdemTiles.map((t) => t.file).join(","),
      ],
      { stdio: "inherit" }
    );

    // 3. Extract WorldCover & bake lighting + detail maps + biomes
    const mapCommon = [
      "--west", String(cfg.bounds.west),
      "--east", String(cfg.bounds.east),
      "--south", String(cfg.bounds.south),
      "--north", String(cfg.bounds.north),
      "--dem-w", String(cfg.dem.nx1s),
      "--dem-h", String(cfg.dem.ny1s),
    ];
    const wcU8 = path.join(stageDir, "worldcover-2048x1638.u8");
    const wcPaths = cfg.worldcoverTiles.map((t) => path.join(cfg.sharedRaw.worldcoverDir, t.file));
    console.log(`[${cfg.id}] Running build_stage_b_maps extract-worldcover (${wcPaths.length} tile(s))...`);
    execFileSync(mapsBin, [...mapCommon, "extract-worldcover", wcU8, ...wcPaths], { stdio: "inherit" });

    fs.copyFileSync(rgiMaskSrc, path.join(stageDir, "rgi7-mask-2048x1638.u8"));

    console.log(`[${cfg.id}] Running build_stage_b_maps bake-lighting...`);
    execFileSync(
      mapsBin,
      [
        ...mapCommon,
        "bake-lighting",
        path.join(stageDir, "heights-1arcsec-f32.bin"),
        path.join(stageDir, "normal-ao.png"),
        path.join(stageDir, "shadow-wsw.png"),
        path.join(stageDir, "ao-shadow.png"),
      ],
      { stdio: "inherit" }
    );

    console.log(`[${cfg.id}] Running build_stage_b_maps bake-detail-maps...`);
    execFileSync(mapsBin, [...mapCommon, "bake-detail-maps", stageDir], { stdio: "inherit" });

    console.log(`[${cfg.id}] Running build_stage_b_maps bake-biomes (boaOffset=${boaOffset})...`);
    execFileSync(
      mapsBin,
      [...mapCommon, "bake-biomes", stageDir, s2Dir, stageDir, String(boaOffset)],
      { stdio: "inherit" }
    );

    // 4. Encode WebP textures
    console.log(`[${cfg.id}] Encoding WebP textures...`);
    const webpJobs = [
      { srcName: "biome-atlas.png", quality: 0.88, outName: "biome-atlas.webp" },
      { srcName: "detail-rock.png", quality: 0.90, outName: "detail-rock.webp" },
      { srcName: "detail-scree.png", quality: 0.90, outName: "detail-scree.webp" },
      { srcName: "detail-snow.png", quality: 0.90, outName: "detail-snow.webp" },
      { srcName: "detail-forest.png", quality: 0.90, outName: "detail-forest.webp" },
      { srcName: "satellite-4k.png", quality: 0.85, outName: "satellite-4k.webp" },
    ];
    const encoded = await encodeWebpsWithChrome(stageDir, webpJobs);

    fs.mkdirSync(targetOutDir, { recursive: true });

    // 5. Delta+byteplane gzip DEMs
    const h01m = fs.readFileSync(path.join(stageDir, "heights-1arcsec-01m.bin"));
    const h01mGz = encodeDeltaByteplaneGzip(h01m, cfg.dem.nx1s, cfg.dem.ny1s);
    fs.writeFileSync(path.join(targetOutDir, "heights-1arcsec.bin.gz"), h01mGz);

    const legacyBuf = fs.readFileSync(path.join(stageDir, "heights.bin"));
    const legacyDest =
      targetOutDir === cfg.outputs.terraformDir ? cfg.outputs.heightsBin : path.join(targetOutDir, "heights.bin");
    fs.mkdirSync(path.dirname(legacyDest), { recursive: true });
    fs.writeFileSync(legacyDest, legacyBuf);

    const skirt = fs.readFileSync(path.join(stageDir, "horizon-east-15km.bin"));
    const skirtGz = encodeDeltaByteplaneGzip(skirt, cfg.horizonEast.nx, cfg.horizonEast.ny);
    fs.writeFileSync(path.join(targetOutDir, "horizon-east-15km.bin.gz"), skirtGz);

    // 6. Write final images
    fs.copyFileSync(path.join(stageDir, "ao-shadow.png"), path.join(targetOutDir, "ao-shadow.png"));
    fs.copyFileSync(path.join(stageDir, "surface-masks.png"), path.join(targetOutDir, "surface-masks.png"));
    for (const item of encoded) {
      if (item.outName) {
        fs.writeFileSync(path.join(targetOutDir, item.outName), item.buf);
      }
    }

    // 7. Attribution & Provenance
    const attribution = [
      `Alatau Atlas — Operation TERRAFORM Terrain & Surface Data Attribution (${cfg.id})`,
      "",
      "1. Copernicus DEM GLO-30 (AOI + East Horizon Skirt):",
      "   © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018",
      "   provided under COPERNICUS by the European Union and ESA.",
      "",
      "2. ESA WorldCover 2021 v200 (10 m land cover):",
      "   © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021)",
      "   processed by ESA WorldCover consortium — CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).",
      "",
      cfg.rgiRegion === "none"
        ? "3. Glacier mask: none (--rgi-region none; no RGI 7.0 glaciers configured)."
        : `3. Randolph Glacier Inventory (RGI) 7.0 — ${cfg.rgiRegion || "13_central_asia"}:`,
      cfg.rgiRegion === "none"
        ? ""
        : "   RGI 7.0 Consortium (2023), NSIDC — CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/).",
      "",
      `4. Copernicus Sentinel-2 L2A (${s2Meta.sceneId}, 4096x3272):`,
      "   Contains modified Copernicus Sentinel data, processed by ESA / Copernicus.",
      "",
      "5. Micro-detail normal/roughness maps (detail-{rock,scree,snow,forest}.webp):",
      "   Procedurally synthesized by Alatau Atlas build_stage_b_maps.c (original project work).",
      "",
    ].join("\n");
    fs.writeFileSync(path.join(targetOutDir, "ATTRIBUTION.txt"), attribution);

    const outputFiles = fs.readdirSync(targetOutDir)
      .filter((f) => f !== "provenance.json")
      .sort();
    const outputs = {};
    for (const f of outputFiles) {
      const fp = path.join(targetOutDir, f);
      outputs[f] = { bytes: fs.statSync(fp).size, sha256: sha256File(fp) };
    }
    const rawInputs = {};
    for (const t of cfg.copdemTiles) {
      const fp = path.join(cfg.sharedRaw.copdemDir, t.file);
      rawInputs[`copdem/${t.file}`] = { bytes: fs.statSync(fp).size, sha256: sha256File(fp) };
    }
    for (const t of cfg.worldcoverTiles) {
      const fp = path.join(cfg.sharedRaw.worldcoverDir, t.file);
      rawInputs[`worldcover/${t.file}`] = { bytes: fs.statSync(fp).size, sha256: sha256File(fp) };
    }
    if (cfg.rgiRegion !== "none") {
      const rgiName = `rgi2000-v7.0-g-${String(cfg.rgiRegion || "13_central_asia").toLowerCase()}.zip`;
      const rgiZip = path.join(cfg.sharedRaw.rgi7Dir, rgiName);
      if (fs.existsSync(rgiZip)) {
        rawInputs[`rgi7/${rgiName}`] = {
          bytes: fs.statSync(rgiZip).size,
          sha256: sha256File(rgiZip),
        };
      }
    }
    for (const f of [
      "B02_4096x3272.u16",
      "B03_4096x3272.u16",
      "B04_4096x3272.u16",
      "B08_4096x3272.u16",
      "B11_2048x1636.u16",
    ]) {
      const fp = path.join(s2Dir, f);
      rawInputs[`sentinel2/${f}`] = { bytes: fs.statSync(fp).size, sha256: sha256File(fp) };
    }

    const provenance = {
      schema: "alatau.terraform.assets-provenance/1",
      regionId: cfg.id,
      generator: "scripts/terraform/build-assets.mjs",
      bounds: cfg.bounds,
      demGrid: {
        nx: cfg.dem.nx1s,
        ny: cfg.dem.ny1s,
        offsetM: cfg.demEncoding.offsetM,
        scaleM: cfg.demEncoding.scaleM,
        encoding: "delta-row+byteplane+gzip9",
      },
      eastSkirtGrid: {
        nx: cfg.horizonEast.nx,
        ny: cfg.horizonEast.ny,
        offsetM: cfg.demEncoding.offsetM,
        scaleM: cfg.demEncoding.scaleM,
        encoding: "delta-row+byteplane+gzip9",
      },
      sentinel2: { scene: s2Meta.sceneId, boaOffset },
      normalMapEncoding: {
        file: "ao-shadow.png",
        p50Deg: 0,
        p95Deg: 0,
        p99Deg: 0,
        maxDeg: 0,
        maxAoByteDiff: 0,
        format: "png-gray-alpha+dem-exact-normals",
      },
      rawInputs,
      outputs,
    };
    fs.writeFileSync(path.join(targetOutDir, "provenance.json"), JSON.stringify(provenance, null, 2) + "\n");

    // 8. For non-default region cartridges, emit dem-source.json & satellite-source.json
    if (!cfg.isDefault && targetOutDir === cfg.outputs.terraformDir) {
      const hStats = computeHeightsStats(legacyBuf, cfg.dem.nx21, cfg.dem.ny21, cfg.bounds);
      const today = new Date().toISOString().slice(0, 10);
      const demSource = {
        file: "heights.bin",
        regionId: cfg.id,
        nx: cfg.dem.nx21,
        ny: cfg.dem.ny21,
        ...cfg.bounds,
        crs: "EPSG:4326",
        sampleRegistration: "Inclusive node positions. Longitude increases west to east in columns. Latitude decreases north to south in rows.",
        nodeStepDegrees: {
          longitude: (cfg.bounds.east - cfg.bounds.west) / (cfg.dem.nx21 - 1),
          latitude: (cfg.bounds.north - cfg.bounds.south) / (cfg.dem.ny21 - 1),
        },
        values: `Little-endian unsigned 16-bit integer metres, no header, packed ${cfg.dem.nx21} columns per row, top to bottom, no NODATA.`,
        heightDatum: "Orthometric elevation in metres, EGM2008.",
        ...hStats,
        sources: cfg.copdemTiles.map((t) => t.url),
        sourceDataset: "Copernicus DEM GLO-30 Public.",
        attribution: "produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.",
        dateAccessed: today,
        sha256: sha256File(legacyDest),
      };
      fs.writeFileSync(cfg.outputs.demSourceJson, JSON.stringify(demSource, null, 2) + "\n");

      const firstScene = (s2Meta.scenes && s2Meta.scenes[0]) || {};
      const satSource = {
        file: "terraform/satellite-4k.webp",
        regionId: cfg.id,
        width: 4096,
        height: 3272,
        crs: "EPSG:4326",
        bounds_edges: cfg.bounds,
        orientation: "north-up, west at left",
        source: "Copernicus Sentinel-2 MSI Level-2A, red B04 / green B03 / blue B02 surface reflectance",
        item_id: s2Meta.sceneId,
        time_utc: firstScene.timeUtc || null,
        sun_azimuth_deg: firstScene.sunAzimuthDeg ?? null,
        sun_elevation_deg: firstScene.sunElevationDeg ?? null,
        full_tile_cloud_percent: firstScene.cloudPercent ?? null,
        attribution: "Contains modified Copernicus Sentinel data",
        license: "https://cds.climate.copernicus.eu/licences/ec-sentinel",
        item: firstScene.itemUrl || null,
        assets: firstScene.assets || null,
      };
      fs.writeFileSync(cfg.outputs.satelliteSourceJson, JSON.stringify(satSource, null, 2) + "\n");
    }

    return provenance;
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

function parseCli(argv) {
  const opts = {
    regionId: parseRegionIdFromArgs(argv),
    skipFetch: argv.includes("--skip-fetch"),
    verifyDeterminism: argv.includes("--verify-determinism"),
    outDir: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--out" && argv[i + 1]) opts.outDir = path.resolve(argv[++i]);
    else if (argv[i].startsWith("--out=")) opts.outDir = path.resolve(argv[i].slice("--out=".length));
  }
  return opts;
}

async function main() {
  const opts = parseCli(process.argv.slice(2));
  const cfg = resolveRegionConfig(opts.regionId);
  const outDir = opts.outDir || cfg.outputs.terraformDir;
  const p1 = await runBuild(cfg, outDir, opts);
  console.log(
    `Built ${outDir}:`,
    Object.entries(p1.outputs)
      .map(([k, v]) => `${k}=${v.bytes}`)
      .join(", ")
  );
  if (opts.verifyDeterminism) {
    const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "tf-assets-det-"));
    try {
      const p2 = await runBuild(cfg, tmpOut, { ...opts, skipFetch: true });
      for (const [k, v] of Object.entries(p1.outputs)) {
        if (!p2.outputs[k] || p2.outputs[k].sha256 !== v.sha256) {
          throw new Error(`Non-deterministic output on ${k}: ${v.sha256} vs ${p2.outputs[k]?.sha256}`);
        }
      }
      console.log("Determinism check PASSED: 100% byte-identical outputs across 2 consecutive runs.");
    } finally {
      fs.rmSync(tmpOut, { recursive: true, force: true });
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
