/* WebGPU engine for the MedSparse models: the same forward pass as MixtralModel in engine-src.js and
 * /oncotrace/playground/engine.js, with the matrix work done on the graphics card.
 *
 * It is built from a loaded MixtralModel, so both engines share one set of weights and one interface:
 * reset(), step(tokenId, wantLogits), pos, maxLen, V, E and trace. Here step() returns a promise.
 * Weights sit in one read-only buffer; activations, KV cache and logits sit in one read-write buffer.
 */
(function (root) {
  'use strict';

  const WGSL = `
struct Params { w: u32, src: u32, dst: u32, inp: u32, out: u32, a: u32, b: u32, c: u32,
                d: u32, e: u32, f: u32, g: u32, x: f32, y: f32, pad0: u32, pad1: u32 }
struct Step { pos: u32, p0: u32, p1: u32, p2: u32 }
@group(0) @binding(0) var<storage, read> W: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read_write> S: array<f32>;
@group(0) @binding(2) var<uniform> P: Params;
@group(0) @binding(3) var<uniform> T: Step;

fn wf(i: u32) -> f32 { return W[i / 4u][i % 4u]; }
fn row(w: u32, src: u32, n: u32) -> f32 {
  var s = vec4<f32>(0.0);
  for (var i = 0u; i < n; i += 4u) {
    s += W[(w + i) / 4u] * vec4<f32>(S[src + i], S[src + i + 1u], S[src + i + 2u], S[src + i + 3u]);
  }
  return s.x + s.y + s.z + s.w;
}

// S[dst..] = W S[src..]
@compute @workgroup_size(64) fn linear(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= P.out) { return; }
  S[P.dst + id.x] = row(P.w + id.x * P.inp, P.src, P.inp);
}

// x += S[src..] when a = 1, then S[dst..] = rmsnorm(x). b = offset of x, x = eps.
@compute @workgroup_size(1) fn addnorm() {
  var ss = 0.0;
  for (var i = 0u; i < P.inp; i++) {
    if (P.a == 1u) { S[P.b + i] += S[P.src + i]; }
    let v = S[P.b + i];
    ss += v * v;
  }
  let r = 1.0 / sqrt(ss / f32(P.inp) + P.x);
  for (var i = 0u; i < P.inp; i++) { S[P.dst + i] = S[P.b + i] * r * wf(P.w + i); }
}

// src = q|k|v. a = q heads, b = kv heads, c = head size, d = cos/sin table, e = K cache, f = V cache, g = 1 for QK-norm (w = qNorm|kNorm).
@compute @workgroup_size(1) fn rope() {
  let hd = P.c;
  let kv = P.b * hd;
  for (var h = 0u; h < P.a + P.b; h++) {
    let o = P.src + h * hd;
    if (P.g == 1u) {
      var ss = 0.0;
      for (var i = 0u; i < hd; i++) { ss += S[o + i] * S[o + i]; }
      let r = 1.0 / sqrt(ss / f32(hd) + P.x);
      let nw = P.w + select(0u, P.inp, h >= P.a);
      for (var i = 0u; i < hd; i++) { S[o + i] = S[o + i] * r * wf(nw + i); }
    }
    for (var i = 0u; i < hd / 2u; i++) {
      let c = S[P.d + i];
      let s = S[P.d + hd / 2u + i];
      let u = S[o + 2u * i];
      let v = S[o + 2u * i + 1u];
      S[o + 2u * i] = u * c - v * s;
      S[o + 2u * i + 1u] = u * s + v * c;
    }
  }
  let k = P.src + P.a * hd;
  for (var i = 0u; i < kv; i++) {
    S[P.e + T.pos * kv + i] = S[k + i];
    S[P.f + T.pos * kv + i] = S[k + kv + i];
  }
}

fn first() -> u32 { if (P.g == 0u || T.pos + 1u <= P.g) { return 0u; } return T.pos + 1u - P.g; }

// a = q heads, b = kv heads, c = head size, d = row length of the score table, e = K cache, f = V cache, g = window, x = scale.
@compute @workgroup_size(64) fn scores(@builtin(global_invocation_id) id: vec3<u32>) {
  let t0 = first();
  let t = t0 + id.x;
  if (t > T.pos) { return; }
  let q = P.src + id.y * P.c;
  let k = P.e + t * P.b * P.c + (id.y * P.b / P.a) * P.c;
  var s = 0.0;
  for (var i = 0u; i < P.c; i++) { s += S[q + i] * S[k + i]; }
  S[P.out + id.y * P.d + id.x] = s * P.x;
}

var<workgroup> part: array<f32, 64>;
var<workgroup> best: f32;
var<workgroup> total: f32;
// One workgroup per head. inp = 1 when the model has attention sinks (w = sinks).
@compute @workgroup_size(64) fn attend(@builtin(workgroup_id) wg: vec3<u32>, @builtin(local_invocation_id) lid: vec3<u32>) {
  let h = wg.x;
  let t0 = first();
  let n = T.pos - t0 + 1u;
  let sc = P.src + h * P.d;
  var m = -1e30;
  for (var t = lid.x; t < n; t += 64u) { m = max(m, S[sc + t]); }
  part[lid.x] = m;
  workgroupBarrier();
  if (lid.x == 0u) {
    var a = -1e30;
    if (P.inp == 1u) { a = wf(P.w + h); }
    for (var i = 0u; i < 64u; i++) { a = max(a, part[i]); }
    best = a;
  }
  workgroupBarrier();
  let mx = best;
  var s = 0.0;
  for (var t = lid.x; t < n; t += 64u) { s += exp(S[sc + t] - mx); }
  part[lid.x] = s;
  workgroupBarrier();
  if (lid.x == 0u) {
    var a = 0.0;
    if (P.inp == 1u) { a = exp(wf(P.w + h) - mx); }
    for (var i = 0u; i < 64u; i++) { a += part[i]; }
    total = a;
  }
  workgroupBarrier();
  let sum = total;
  if (lid.x < P.c) {
    let v = P.f + t0 * P.b * P.c + (h * P.b / P.a) * P.c + lid.x;
    var o = 0.0;
    for (var t = 0u; t < n; t++) { o += exp(S[sc + t] - mx) * S[v + t * P.b * P.c]; }
    S[P.dst + h * P.c + lid.x] = o / sum;
  }
}

// src = router scores; dst = chosen expert numbers, then their mixing weights. inp = experts, out = top-k, a = 1 for sigmoid, b = 1 when w holds a selection bias.
@compute @workgroup_size(1) fn route() {
  var g: array<f32, 64>;
  var z: array<f32, 64>;
  var m = -1e30;
  for (var e = 0u; e < P.inp; e++) { m = max(m, S[P.src + e]); }
  var s = 0.0;
  for (var e = 0u; e < P.inp; e++) {
    if (P.a == 1u) { g[e] = 1.0 / (1.0 + exp(-S[P.src + e])); } else { g[e] = exp(S[P.src + e] - m); }
    s += g[e];
  }
  for (var e = 0u; e < P.inp; e++) {
    if (P.a == 0u) { g[e] = g[e] / s; }
    z[e] = g[e];
    if (P.b == 1u) { z[e] += wf(P.w + e); }
  }
  var sum = 0.0;
  for (var k = 0u; k < P.out; k++) {
    var top = 0u;
    var v = -1e30;
    for (var e = 0u; e < P.inp; e++) { if (z[e] > v) { v = z[e]; top = e; } }
    z[top] = -2e30;
    S[P.dst + k] = f32(top);
    S[P.dst + P.out + k] = g[top];
    sum += g[top];
  }
  for (var k = 0u; k < P.out; k++) { S[P.dst + P.out + k] = S[P.dst + P.out + k] / sum; }
}

// Experts are stored as w1|w3|w2, c values apart. a = 1 for the routed experts (numbers and weights at b), 0 for the shared one.
fn expert(slot: u32) -> u32 { if (P.a == 1u) { return P.w + u32(S[P.b + slot] + 0.5) * P.c; } return P.w; }
@compute @workgroup_size(64) fn expertIn(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= 2u * P.out) { return; }
  S[P.dst + id.y * 2u * P.out + id.x] = row(expert(id.y) + id.x * P.inp, P.src, P.inp);
}
// d = slots
@compute @workgroup_size(64) fn gateUnits(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= P.out) { return; }
  let o = P.src + id.y * 2u * P.out;
  let z = S[o + id.x];
  S[P.dst + id.y * P.out + id.x] = z / (1.0 + exp(-z)) * S[o + P.out + id.x];
}
// inp = expert width, out = hidden size, e = 1 to add to dst, x = routed scaling.
@compute @workgroup_size(64) fn expertOut(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= P.out) { return; }
  var s = 0.0;
  for (var k = 0u; k < P.d; k++) {
    var mix = 1.0;
    if (P.a == 1u) { mix = S[P.b + P.d + k] * P.x; }
    s += mix * row(expert(k) + 2u * P.inp * P.out + id.x * P.inp, P.src + k * P.inp, P.inp);
  }
  if (P.e == 1u) { s += S[P.dst + id.x]; }
  S[P.dst + id.x] = s;
}
`;
  const ENTRY = ['linear', 'addnorm', 'rope', 'scores', 'attend', 'route', 'expertIn', 'gateUnits', 'expertOut'];
  const up4 = (n) => (n + 3) & ~3;
  const groups = (n) => Math.ceil(n / 64);

  class GPUMixtral {
    static async create(cpu) {
      if (!root.navigator || !root.navigator.gpu) throw new Error('WebGPU is not available');
      const adapter = await root.navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (!adapter) throw new Error('No graphics adapter');
      const m = new GPUMixtral();
      try { await m.init(cpu, adapter); } catch (error) { m.dispose(); throw error; }
      return m;
    }

    async init(cpu, adapter) {
      const { H, nh, nkv, hd, V, I, E, topK, maxLen } = cpu;
      const qDim = cpu.qDim || H, kvDim = cpu.kvDim, S = cpu.S || 0, nl = cpu.layers.length;
      if (H % 4 || qDim % 4 || I % 4 || S % 4 || hd > 64 || hd % 2 || E > 64) throw new Error('Unsupported model shape');
      Object.assign(this, { cpu, H, nh, nkv, hd, V, E, topK, maxLen, kvDim, pos: 0, trace: null, lost: false, onlost: null });

      // ---- weights: one buffer, every tensor aligned to 16 bytes. Embeddings stay on the CPU.
      const parts = [];
      let wn = 0;
      const put = (...arrays) => { const at = wn; for (const a of arrays) { parts.push([wn, a]); wn += a.length; } wn = up4(wn); return at; };
      const layout = cpu.layers.map((L) => {
        const o = {
          attnNorm: put(L.attnNorm), qkv: put(L.q, L.k, L.v), o: put(L.o), ffnNorm: put(L.ffnNorm), gate: put(L.gate),
          sinks: L.sinks ? put(L.sinks) : -1, bias: L.bias ? put(L.bias) : -1, qk: L.qNorm ? put(L.qNorm, L.kNorm) : -1,
        };
        L.experts.forEach((x, e) => { const at = put(x.w1, x.w3, x.w2); if (!e) o.experts = at; });
        if (L.shared) o.shared = put(L.shared.w1, L.shared.w3, L.shared.w2);
        return o;
      });
      const norm = put(cpu.normW), head = put(cpu.lmHead);

      // ---- activations, cos/sin tables, routes, KV cache and logits
      let sn = 0;
      const take = (n) => { const at = sn; sn = up4(sn + n); return at; };
      const a = {
        x: take(H), h: take(H), rope: take(2 * hd), qkv: take(qDim + 2 * kvDim), sc: take(nh * maxLen), att: take(qDim), tmp: take(H),
        gate: take(E), in: take(Math.max(topK * 2 * I, 2 * S)), act: take(Math.max(topK * I, S)), moe: take(H),
      };
      const perRoute = 2 * topK;
      const out = take(nl * perRoute + V);           // read back together
      const cache = cpu.layers.map(() => [take(maxLen * kvDim), take(maxLen * kvDim)]);
      this.at = a;

      const need = Math.max(wn, sn) * 4, lim = adapter.limits;
      if (need > lim.maxStorageBufferBindingSize || need > lim.maxBufferSize) throw new Error('The model does not fit on this graphics card');
      const dflt = 128 * 1024 * 1024;
      const device = this.device = await adapter.requestDevice({ requiredLimits: {
        maxStorageBufferBindingSize: Math.max(dflt, need), maxBufferSize: Math.max(2 * dflt, need),
      } });
      device.lost.then(() => { this.lost = true; if (!this.disposed && this.onlost) this.onlost(); });
      device.pushErrorScope('out-of-memory');
      device.pushErrorScope('validation');
      const use = root.GPUBufferUsage;
      const wBuf = device.createBuffer({ size: wn * 4, usage: use.STORAGE | use.COPY_DST });
      for (const [off, arr] of parts) device.queue.writeBuffer(wBuf, off * 4, arr.buffer, arr.byteOffset, arr.byteLength);
      this.sBuf = device.createBuffer({ size: sn * 4, usage: use.STORAGE | use.COPY_DST | use.COPY_SRC });
      this.stepBuf = device.createBuffer({ size: 16, usage: use.UNIFORM | use.COPY_DST });

      // ---- the fixed list of passes for one token
      const ops = [];
      const add = (fn, p, count) => ops.push({ fn, p, count });
      const eps = cpu.cfg.norm_eps, stride = up4(3 * I * H), scale = 1 / Math.sqrt(hd);
      const lin = (w, src, dst, inp, n) => add('linear', { w, src, dst, inp, out: n }, () => [groups(n), 1]);
      const inner = (w, routed, width, slots, l) => {
        const sel = { a: routed ? 1 : 0, b: out + l * perRoute, c: stride };
        add('expertIn', { w, src: a.h, dst: a.in, inp: H, out: width, ...sel }, () => [groups(2 * width), slots]);
        add('gateUnits', { src: a.in, dst: a.act, out: width }, () => [groups(width), slots]);
        add('expertOut', { w, src: a.act, dst: a.moe, inp: width, out: H, ...sel, d: slots, e: routed ? 0 : 1, x: routed ? cpu.scaling || 1 : 1 }, () => [groups(H), 1]);
      };
      const invs = [];
      cpu.layers.forEach((L, l) => {
        const w = layout[l], [K, Vc] = cache[l], win = L.window || 0, inv = L.inv || cpu.inv;
        let ri = invs.indexOf(inv);
        if (ri < 0) ri = invs.push(inv) - 1;
        const heads = { a: nh, b: nkv, c: hd, e: K, f: Vc };
        add('addnorm', { w: w.attnNorm, src: a.moe, dst: a.h, inp: H, a: l ? 1 : 0, b: a.x, x: eps }, () => [1, 1]);
        lin(w.qkv, a.h, a.qkv, H, qDim + 2 * kvDim);
        add('rope', { w: Math.max(0, w.qk), src: a.qkv, inp: hd, ...heads, d: a.rope + ri * hd, g: w.qk >= 0 ? 1 : 0, x: eps }, () => [1, 1]);
        add('scores', { src: a.qkv, out: a.sc, ...heads, d: maxLen, g: win, x: scale }, (pos) => [groups(win ? Math.min(win, pos + 1) : pos + 1), nh]);
        add('attend', { w: Math.max(0, w.sinks), src: a.sc, dst: a.att, inp: w.sinks >= 0 ? 1 : 0, ...heads, d: maxLen, g: win }, () => [nh, 1]);
        lin(w.o, a.att, a.tmp, qDim, H);
        add('addnorm', { w: w.ffnNorm, src: a.tmp, dst: a.h, inp: H, a: 1, b: a.x, x: eps }, () => [1, 1]);
        lin(w.gate, a.h, a.gate, H, E);
        add('route', { w: Math.max(0, w.bias), src: a.gate, dst: out + l * perRoute, inp: E, out: topK, a: cpu.router === 'sigmoid' ? 1 : 0, b: w.bias >= 0 ? 1 : 0 }, () => [1, 1]);
        inner(w.experts, true, I, topK, l);
        if (L.shared) inner(w.shared, false, S, 1, l);
      });
      if (invs.length > 2) throw new Error('Unsupported RoPE setup');
      this.invs = invs;
      this.bodyOps = ops.length;
      add('addnorm', { w: norm, src: a.moe, dst: a.h, inp: H, a: 1, b: a.x, x: eps }, () => [1, 1]);
      lin(head, a.h, out + nl * perRoute, H, V);

      const names = ['w', 'src', 'dst', 'inp', 'out', 'a', 'b', 'c', 'd', 'e', 'f', 'g'];
      const pData = new ArrayBuffer(ops.length * 256), dv = new DataView(pData);
      ops.forEach((op, i) => {
        names.forEach((n, j) => dv.setUint32(i * 256 + j * 4, op.p[n] || 0, true));
        dv.setFloat32(i * 256 + 48, op.p.x || 0, true);
      });
      const pBuf = device.createBuffer({ size: pData.byteLength, usage: use.UNIFORM | use.COPY_DST });
      device.queue.writeBuffer(pBuf, 0, pData);

      const vis = root.GPUShaderStage.COMPUTE;
      const bgl = device.createBindGroupLayout({ entries: [
        { binding: 0, visibility: vis, buffer: { type: 'read-only-storage' } },
        { binding: 1, visibility: vis, buffer: { type: 'storage' } },
        { binding: 2, visibility: vis, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 64 } },
        { binding: 3, visibility: vis, buffer: { type: 'uniform' } },
      ] });
      this.bind = device.createBindGroup({ layout: bgl, entries: [
        { binding: 0, resource: { buffer: wBuf } }, { binding: 1, resource: { buffer: this.sBuf } },
        { binding: 2, resource: { buffer: pBuf, size: 64 } }, { binding: 3, resource: { buffer: this.stepBuf } },
      ] });
      const module = device.createShaderModule({ code: WGSL });
      const layoutP = device.createPipelineLayout({ bindGroupLayouts: [bgl] });
      const pipes = {};
      await Promise.all(ENTRY.map(async (entryPoint) => {
        pipes[entryPoint] = await device.createComputePipelineAsync({ layout: layoutP, compute: { module, entryPoint } });
      }));
      ops.forEach((op) => { op.pipe = pipes[op.fn]; });
      this.ops = ops;
      this.read = { off: out * 4, size: (nl * perRoute + V) * 4, routes: nl * perRoute, layers: nl };
      this.stage = device.createBuffer({ size: this.read.size, usage: use.MAP_READ | use.COPY_DST });
      const bad = await device.popErrorScope(), oom = await device.popErrorScope();
      if (bad || oom) throw new Error((bad || oom).message);
    }

    reset() { this.pos = 0; }

    /** Feed one token. Resolves to the logits when wantLogits, else to null. */
    async step(tokenId, wantLogits = true) {
      if (this.lost) throw new Error('The graphics card stopped responding');
      const { H, hd, pos, device, at } = this;
      if (pos >= this.maxLen) throw new Error('Context length exceeded');
      const f = Math.fround, half = hd / 2, table = new Float32Array(this.invs.length * hd);
      this.invs.forEach((inv, r) => {
        for (let i = 0; i < half; i++) { const ph = f(f(pos) * inv[i]); table[r * hd + i] = Math.cos(ph); table[r * hd + half + i] = Math.sin(ph); }
      });
      const q = device.queue, embed = this.cpu.embed;
      q.writeBuffer(this.stepBuf, 0, new Uint32Array([pos, 0, 0, 0]));
      q.writeBuffer(this.sBuf, at.x * 4, embed.buffer, embed.byteOffset + tokenId * H * 4, H * 4);
      q.writeBuffer(this.sBuf, at.rope * 4, table);
      const enc = device.createCommandEncoder(), pass = enc.beginComputePass();
      const n = wantLogits ? this.ops.length : this.bodyOps;
      let last = null;
      for (let i = 0; i < n; i++) {
        const op = this.ops[i], c = op.count(pos);
        if (op.pipe !== last) pass.setPipeline(last = op.pipe);
        pass.setBindGroup(0, this.bind, [i * 256]);
        pass.dispatchWorkgroups(c[0], c[1]);
      }
      pass.end();
      if (wantLogits) enc.copyBufferToBuffer(this.sBuf, this.read.off, this.stage, 0, this.read.size);
      q.submit([enc.finish()]);
      this.pos = pos + 1;
      if (!wantLogits) {
        if (pos % 32 === 31) await q.onSubmittedWorkDone();   // keep the queue short on long prompts
        return null;
      }
      await this.stage.mapAsync(root.GPUMapMode.READ);
      const all = new Float32Array(this.stage.getMappedRange().slice(0));
      this.stage.unmap();
      if (this.trace) {
        const k = this.topK;
        for (let l = 0; l < this.read.layers; l++) {
          this.trace[l] = Array.from({ length: k }, (_, j) => [Math.round(all[l * 2 * k + j]), all[l * 2 * k + k + j]]);
        }
      }
      return all.subarray(this.read.routes);
    }

    dispose() { this.disposed = true; this.lost = true; if (this.device) this.device.destroy(); }
  }

  /** Run the same tokens on both engines. The GPU is only trusted when its logits match the CPU's. */
  async function compare(cpu, gpu, ids) {
    let worst = 0, cpuMs = 0;
    const warm = 3;
    cpu.reset(); gpu.reset();
    for (let i = 0; i < ids.length; i++) {
      const t0 = performance.now();
      const a = cpu.step(ids[i], true);
      const t1 = performance.now();
      const b = await gpu.step(ids[i], true);
      if (i >= warm) cpuMs += t1 - t0;
      for (let j = 0; j < a.length; j++) { const d = Math.abs(a[j] - b[j]); if (!(d <= worst)) worst = d; }
    }
    cpuMs /= ids.length - warm;
    // Time the graphics card on its own: it slows its clock while waiting for the processor's turns above.
    gpu.reset();
    const run = Math.min(48, gpu.maxLen), half = run >> 1;
    let t0 = 0;
    for (let i = 0; i < run; i++) { if (i === half) t0 = performance.now(); await gpu.step(ids[i % ids.length], true); }
    const gpuMs = (performance.now() - t0) / (run - half);
    cpu.reset(); gpu.reset();
    return { match: worst < 0.05, worst, cpuMs, gpuMs };
  }

  root.PlaygroundGPU = { GPUMixtral, compare };
})(self);
