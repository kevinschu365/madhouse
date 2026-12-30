// Rechnet das KI-Modell abseits der Oberfläche, damit die App dabei flüssig bleibt.
import * as ort from './ki/ort.js';
import { findTip, IN } from './tipWarp.js';

ort.env.wasm.numThreads = 1; // GitHub Pages erlaubt keine geteilten Threads
ort.env.wasm.wasmPaths = { mjs: new URL('./ki/ort-wasm.js', import.meta.url).href, wasm: new URL('./ki/ort-wasm.wasm', import.meta.url).href };
const ready = ort.InferenceSession.create(new URL('./ki/spitze-v2.onnx', import.meta.url).href, { executionProviders: ['wasm'] });
ready.then(() => postMessage({ ready: true }), (e) => postMessage({ failed: String((e && e.message) || e) }));

onmessage = async ({ data: { id, before, after, H, lens } }) => {
  try {
    const s = await ready, t = performance.now();
    const r = await findTip(before, after, H, async (x) => (await s.run({ bild: new ort.Tensor('float32', x, [1, 6, IN, IN]) })).waerme.data, lens);
    postMessage({ id, res: { ...r, ms: performance.now() - t } });
  } catch (e) { postMessage({ id, error: String((e && e.message) || e) }); }
};
