// tabla.js: tabla stroke synthesis (modal). Pure functions, no Web Audio, so they can be tested alone.
// Partial ratios for the dayan follow the reference PDF: 1:2:3:4:5 (fundamental, octave, twelfth, double octave, major seventeenth).
export const RECIPES = {
  // dayan strokes: f0 = tonic. p = [ratio, amp, tau seconds]; noise = [amp, tau, hp(0/1)]
  na:  { drum:'dayan', seconds:1.2, fade:0.08, p:[[1,0.06,0.25],[2,1.0,0.40],[3,0.85,0.32],[4,0.30,0.20],[5,0.15,0.14]], noise:[0.30,0.006,1] },
  tin: { drum:'dayan', seconds:1.8, fade:0.10, p:[[1,0.85,0.60],[2,0.95,0.50],[3,0.30,0.30],[4,0.10,0.20]], noise:[0.12,0.008,1] },
  tun: { drum:'dayan', seconds:2.5, fade:0.12, p:[[1,1.0,0.95],[2,0.28,0.55],[3,0.10,0.35]], noise:[0.08,0.010,0] },
  ti:  { drum:'dayan', seconds:0.25,fade:0.05, p:[[1,0.55,0.035],[2,0.50,0.030],[3,0.35,0.025],[4,0.15,0.020]], noise:[0.50,0.004,1] },
  re:  { drum:'dayan', seconds:0.22,fade:0.05, p:[[1,0.30,0.030],[2,0.45,0.028],[3,0.55,0.025],[4,0.35,0.020],[5,0.20,0.018]], noise:[0.60,0.003,1] },
  // bayan strokes: f0 = tonic / 4. ge has a pitch drop at the start. sweep = [fraction, tau]
  ge:  { drum:'bayan', seconds:1.8, fade:0.10, p:[[1,1.0,0.60],[1.9,0.22,0.22],[2.7,0.10,0.14]], sweep:[0.14,0.05], noise:[0.25,0.012,'lp'] },
  ke:  { drum:'bayan', seconds:0.18,fade:0.04, p:[[1.25,0.50,0.030]], noise:[0.80,0.010,1] }
};
export const LEVEL = { na:1, tin:0.85, tun:0.65, ti:1, re:1, ge:0.75, ke:1 }; // equal loudness over the first 100 ms (measured)
const TWO_PI = Math.PI * 2;
export function renderStroke(name, tonic, sr, rnd){
  rnd = rnd || Math.random;
  const R = RECIPES[name]; const f0 = R.drum === 'bayan' ? tonic / 4 : tonic;
  const M = Math.floor(sr * R.seconds); const out = new Float32Array(M);
  for(const [ratio, amp, tau] of R.p){
    const f = f0 * ratio; let phase = 0;
    for(let n = 0; n < M; n++){
      const t = n / sr; let fi = f;
      if(R.sweep && ratio === 1) fi = f * (1 + R.sweep[0] * Math.exp(-t / R.sweep[1]));
      phase += TWO_PI * fi / sr;
      out[n] += amp * Math.exp(-t / tau) * Math.sin(phase);
    }
  }
  if(R.noise){
    const [amp, tau, mode] = R.noise; let prev = 0, y = 0;
    const L = Math.min(M, Math.floor(sr * tau * 8));
    for(let n = 0; n < L; n++){
      let w = rnd() * 2 - 1;
      if(mode === 1){ const d = w - prev; prev = w; w = d * 0.5; }      // differentiated noise: bright click
      else if(mode === 'lp'){ y += 0.15 * (w - y); w = y * 2; }          // low-passed noise: soft thump
      out[n] += amp * Math.exp(-(n / sr) / tau) * w;
    }
  }
  const A = Math.max(1, Math.floor(sr * 0.001)); for(let n = 0; n < A && n < M; n++) out[n] *= n / A; // 1 ms attack ramp
  const F = Math.floor(sr * R.fade); for(let k = 0; k < F; k++) out[M - 1 - k] *= k / F;               // fade to exact zero
  let pk = 0; for(let n = 0; n < M; n++) pk = Math.max(pk, Math.abs(out[n]));
  const g = 0.9 * LEVEL[name] / (pk || 1); for(let n = 0; n < M; n++) out[n] *= g;
  return out;
}
// Which stroke a hit makes, from the distance r (0 = centre, 1 = edge) from the pad centre.
export function dayanStroke(r, flip){ if(r < 0.22) return flip ? 're' : 'ti'; if(r < 0.45) return 'tun'; if(r < 0.72) return 'tin'; return 'na'; }
export function bayanStroke(r){ return r < 0.6 ? 'ge' : 'ke'; }
// Bols -> list of strokes played together.
export const BOLS = { dha:['na','ge'], dhin:['tin','ge'], na:['na'], ta:['na'], tin:['tin'], tun:['tun'], tu:['tun'], ti:['ti'], te:['ti'], re:['re'], ge:['ge'], ke:['ke'], kat:['ke'] };
export const THEKAS = {
  teental: { name:'Teental', beats:16, bols:['dha','dhin','dhin','dha','dha','dhin','dhin','dha','dha','tin','tin','ta','ta','dhin','dhin','dha'] },
  keherwa: { name:'Keherwa', beats:8,  bols:['dha','ge','na','ti','na','ke','dhin','na'] },
  dadra:   { name:'Dadra',   beats:6,  bols:['dha','dhin','na','dha','tun','na'] }
};
