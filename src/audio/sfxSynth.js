// 椅上拉力賽音效合成：與使用者聽過的 Web Audio 預覽（synth.html，seed=1）完全相同的合成程式。
// 本檔由預覽用 synth.html 轉成 ES module，只改了匯出與 OfflineAudioContext 建構子參數，合成內容不變。

const SR = 44100;
let SEED = 1;
function rnd(){ SEED = (SEED*1664525 + 1013904223) >>> 0; return SEED/4294967296; }
function reseed(s){ SEED = s>>>0; }

function ctxOf(dur, Ctor){ return new (Ctor || OfflineAudioContext)(1, Math.ceil(dur*SR), SR); }

function noiseBuf(ctx, dur, kind){
  const n = Math.ceil(dur*SR)+16, b = ctx.createBuffer(1, n, SR), d = b.getChannelData(0);
  let last=0, b0=0,b1=0,b2=0,b3=0,b4=0,b5=0,b6=0;
  for(let i=0;i<n;i++){
    const w = rnd()*2-1;
    if(kind==='brown'){ last = (last + 0.02*w)/1.02; d[i]=last*3.5; }
    else if(kind==='pink'){
      b0=0.99886*b0+w*0.0555179; b1=0.99332*b1+w*0.0750759; b2=0.96900*b2+w*0.1538520;
      b3=0.86650*b3+w*0.3104856; b4=0.55000*b4+w*0.5329522; b5=-0.7616*b5-w*0.0168980;
      d[i]=(b0+b1+b2+b3+b4+b5+b6+w*0.5362)*0.11; b6=w*0.115926;
    } else d[i]=w;
  }
  return b;
}
function src(ctx, buf, loop){ const s=ctx.createBufferSource(); s.buffer=buf; s.loop=!!loop; return s; }

// envelope: linear attack to peak, exponential-ish decay to end
function env(ctx, t0, attack, dur, peak, hold){
  const g = ctx.createGain(); const p=g.gain;
  hold = hold||0;
  p.setValueAtTime(0.0001, t0);
  p.linearRampToValueAtTime(peak, t0+attack);
  if(hold) p.setValueAtTime(peak, t0+attack+hold);
  p.exponentialRampToValueAtTime(peak*0.001, t0+dur);
  p.linearRampToValueAtTime(0, t0+dur+0.005);
  return g;
}
function filt(ctx, type, freq, q){ const f=ctx.createBiquadFilter(); f.type=type; f.frequency.value=freq; if(q!=null) f.Q.value=q; return f; }
function osc(ctx, type, freq){ const o=ctx.createOscillator(); o.type=type; o.frequency.value=freq; return o; }

// modal partials: decaying sinusoids (deterministic, no noise -> no hiss)
function modes(ctx, dest, t0, excDur, list, gain){
  for(const [f,q,a] of list){
    const tau = q/(Math.PI*f);
    const o=osc(ctx,'sine',f*(1+(rnd()-0.5)*0.004));
    const g=ctx.createGain(); const p=g.gain;
    p.setValueAtTime(0,t0); p.linearRampToValueAtTime(a*gain, t0+0.0015);
    p.setTargetAtTime(0, t0+0.0015, tau);
    p.linearRampToValueAtTime(0, t0+0.0015+tau*9+0.01);
    o.connect(g); g.connect(dest); o.start(t0); o.stop(t0+tau*9+0.03);
  }
}

function makeDist(ctx, amount){
  const ws=ctx.createWaveShaper(); const n=1024, c=new Float32Array(n);
  for(let i=0;i<n;i++){ const x=i*2/(n-1)-1; c[i]=Math.tanh(amount*x)/Math.tanh(amount); }
  ws.curve=c; return ws;
}

const SOUNDS = {};

// 1. light foot push: soft shoe tap
SOUNDS.light_push = {dur:0.32, build(ctx){
  const out = ctx.createGain(); out.connect(ctx.destination);
  // slap transient: band-passed noise, quick
  let n=src(ctx, noiseBuf(ctx,0.1)); let bp=filt(ctx,'bandpass',1800,0.9);
  let g=env(ctx,0,0.002,0.05,0.55); n.connect(bp); bp.connect(g); g.connect(out); n.start(0);
  // scuff: short higher noise
  n=src(ctx, noiseBuf(ctx,0.15)); let hp=filt(ctx,'highpass',3500,0.7); bp=filt(ctx,'lowpass',7000,0.7);
  g=env(ctx,0.004,0.004,0.09,0.18); n.connect(hp); hp.connect(bp); bp.connect(g); g.connect(out); n.start(0);
  // floor body thump
  const o=osc(ctx,'sine',150); o.frequency.setValueAtTime(170,0); o.frequency.exponentialRampToValueAtTime(95,0.08);
  g=env(ctx,0,0.003,0.11,0.8); o.connect(g); g.connect(out); o.start(0);
}};

// 2. strong foot push: heavier stomp with low thump
SOUNDS.strong_push = {dur:0.5, build(ctx){
  const out = ctx.createGain(); out.connect(ctx.destination);
  let n=src(ctx, noiseBuf(ctx,0.12)); let bp=filt(ctx,'bandpass',1100,0.8);
  let g=env(ctx,0,0.002,0.07,0.6); n.connect(bp); bp.connect(g); g.connect(out); n.start(0);
  n=src(ctx, noiseBuf(ctx,0.2,'pink')); bp=filt(ctx,'bandpass',2600,0.6);
  g=env(ctx,0.003,0.006,0.14,0.25); n.connect(bp); bp.connect(g); g.connect(out); n.start(0);
  const o=osc(ctx,'sine',95); o.frequency.setValueAtTime(120,0); o.frequency.exponentialRampToValueAtTime(52,0.18);
  g=env(ctx,0,0.004,0.3,1.0); o.connect(g); g.connect(out); o.start(0);
  // low floor resonance
  modes(ctx,out,0,0.006,[[210,14,0.25],[330,18,0.12]],0.6);
}};

// 3. rolling loop: seamless by construction (integer-cycle modulators, circular noise)
SOUNDS.rolling_loop = {dur:3.0, loop:true, build(ctx){
  const L = ctx.length, out = ctx.createGain(); out.connect(ctx.destination);
  const D = L/SR;
  // circular filtered brown noise via FFT
  const raw = new Float32Array(L);
  let last=0; for(let i=0;i<L;i++){ const w=rnd()*2-1; last=(last+0.02*w)/1.02; raw[i]=last*3.5; }
  const low = fftFilter(raw, f => { const lp = 1/(1+Math.pow(f/420,4)); const hp = Math.pow(f,2)/(Math.pow(f,2)+45*45); return lp*hp; });
  const mid = fftFilter(raw, f => { const lp = 1/(1+Math.pow(f/2600,4)); const hp = Math.pow(f,2)/(Math.pow(f,2)+700*700); return lp*hp; });
  const hi  = fftFilter(raw, f => { const lp = 1/(1+Math.pow(f/6500,4)); const hp = Math.pow(f,2)/(Math.pow(f,2)+2500*2500); return lp*hp; });
  const mk=(arr)=>{ const b=ctx.createBuffer(1,L,SR); b.getChannelData(0).set(arr); return b; };
  // normalize rms helper
  const rms=a=>{let s=0; for(const v of a) s+=v*v; return Math.sqrt(s/a.length)||1;};
  for(const a of [low,mid,hi]){ const r=rms(a); for(let i=0;i<a.length;i++) a[i]/=r; }

  // rumble bed
  let s=src(ctx,mk(low)); let g=ctx.createGain(); g.gain.value=0.55; s.connect(g); g.connect(out); s.start(0);
  // mid texture with slow irregular amplitude (integer cycles)
  s=src(ctx,mk(mid)); g=ctx.createGain();
  const am=ctx.createGain(); am.gain.value=0.0; // placeholder
  // build amplitude modulation signal via a summing of oscillators on a constant
  const amGain = ctx.createGain(); amGain.gain.value=0.25;
  for(const [cyc,depth,ph] of [[2,0.05,0.0],[5,0.04,1.3],[11,0.03,2.1],[23,0.02,0.7]]){
    const o=osc(ctx,'sine',cyc/D); o.connect(amGain); // not used
  }
  g.gain.value=0.22; s.connect(g); g.connect(out); s.start(0);
  // high caster whir, modulated by wheel rotation
  s=src(ctx,mk(hi)); const wg=ctx.createGain(); wg.gain.value=0.06;
  const lfo=osc(ctx,'sine',27/D); const lg=ctx.createGain(); lg.gain.value=0.025; lfo.connect(lg); lg.connect(wg.gain); lfo.start(0);
  s.connect(wg); wg.connect(out); s.start(0);
  // periodic caster ticks: short filtered clicks at integer-per-loop rate (one tick pattern per rotation)
  const ticks = Math.round(D*9); // 27 ticks over 3 s
  for(let k=0;k<ticks;k++){
    const t = k*D/ticks + (rnd()-0.5)*0.012;
    const tt = (t+D)%D;
    const amp = 0.05 + rnd()*0.05;
    const dur = 0.012;
    const nb = noiseBuf(ctx,0.03);
    const ns = src(ctx,nb); const bp=filt(ctx,'bandpass',1400+rnd()*1800,1.2);
    const eg=ctx.createGain(); eg.gain.setValueAtTime(0,tt); eg.gain.linearRampToValueAtTime(amp,tt+0.0015); eg.gain.exponentialRampToValueAtTime(0.0005,tt+dur); eg.gain.linearRampToValueAtTime(0,tt+dur+0.002);
    ns.connect(bp); bp.connect(eg); eg.connect(out); ns.start(tt);
    // wrap a copy near the end if tick straddles... ticks are short vs loop so only ticks near end wrap: duplicate at tt-D
    if(tt > D-0.03){
      const ns2=src(ctx,nb); const bp2=filt(ctx,'bandpass',bp.frequency.value,1.2);
      const eg2=ctx.createGain(); const t2=tt-D; eg2.gain.setValueAtTime(0.00001,0); 
      // simpler: start at 0 with envelope offset approximated by starting source earlier is impossible; render tick fully at negative time via offset
      ns2.connect(bp2); bp2.connect(eg2); eg2.connect(out);
      const off = D-tt; // how far into the tick the loop start is
      eg2.gain.setValueAtTime(amp*Math.exp(-off/ (dur/6.9)), 0);
      eg2.gain.exponentialRampToValueAtTime(0.0005, Math.max(0.001,dur-off)); eg2.gain.linearRampToValueAtTime(0, dur-off+0.002);
      ns2.start(0, off);
    }
  }
  // low wheel hum
  for(const [cyc,a] of [[Math.round(D*62),0.05],[Math.round(D*124),0.025]]){
    const o=osc(ctx,'sine',cyc/D); const og=ctx.createGain(); og.gain.value=a; o.connect(og); og.connect(out); o.start(0);
  }
}};

// FFT helpers (radix-2)
function fft(re, im, inv){
  const n=re.length;
  for(let i=1,j=0;i<n;i++){ let bit=n>>1; for(; j&bit; bit>>=1) j^=bit; j^=bit; if(i<j){ [re[i],re[j]]=[re[j],re[i]]; [im[i],im[j]]=[im[j],im[i]]; } }
  for(let len=2; len<=n; len<<=1){
    const ang=(inv?2:-2)*Math.PI/len, wr=Math.cos(ang), wi=Math.sin(ang);
    for(let i=0;i<n;i+=len){ let cr=1, ci=0;
      for(let k=0;k<len/2;k++){
        const ar=re[i+k+len/2]*cr-im[i+k+len/2]*ci, ai=re[i+k+len/2]*ci+im[i+k+len/2]*cr;
        re[i+k+len/2]=re[i+k]-ar; im[i+k+len/2]=im[i+k]-ai; re[i+k]+=ar; im[i+k]+=ai;
        const t=cr*wr-ci*wi; ci=cr*wi+ci*wr; cr=t;
      } }
  }
  if(inv) for(let i=0;i<n;i++){ re[i]/=n; im[i]/=n; }
}
function fftFilter(x, H){
  let n=1; while(n<x.length) n<<=1;
  const re=new Float64Array(n), im=new Float64Array(n); re.set(x);
  fft(re,im,false);
  for(let k=0;k<=n/2;k++){ const f=k*SR/n; const h=H(f); re[k]*=h; im[k]*=h; if(k>0&&k<n/2){ re[n-k]*=h; im[n-k]*=h; } }
  fft(re,im,true);
  return Float32Array.from(re.subarray(0,x.length));
}

// 4. drift skid ~1s sustained squeak
SOUNDS.drift_skid = {dur:1.15, build(ctx){
  const out = ctx.createGain(); out.connect(ctx.destination);
  const T=1.0, t0=0.01;
  // overall envelope: fast rise, sustain with wobble, release
  const master = ctx.createGain(); master.connect(out);
  master.gain.setValueAtTime(0.0001,0);
  master.gain.exponentialRampToValueAtTime(1,0.06);
  master.gain.setValueAtTime(1,0.85);
  master.gain.exponentialRampToValueAtTime(0.001,1.08);
  master.gain.linearRampToValueAtTime(0,1.12);
  // squeal oscillator with vibrato and slight pitch drift
  const o=osc(ctx,'sawtooth',1250);
  o.frequency.setValueAtTime(1050,t0);
  o.frequency.linearRampToValueAtTime(1380,0.25);
  o.frequency.linearRampToValueAtTime(1300,0.7);
  o.frequency.linearRampToValueAtTime(1150,1.05);
  const vib=osc(ctx,'sine',21); const vg=ctx.createGain(); vg.gain.value=35; vib.connect(vg); vg.connect(o.frequency); vib.start(0);
  const vib2=osc(ctx,'sine',6.5); const vg2=ctx.createGain(); vg2.gain.value=60; vib2.connect(vg2); vg2.connect(o.frequency); vib2.start(0);
  const bp=filt(ctx,'bandpass',1500,3.5);
  bp.frequency.setValueAtTime(1300,0); bp.frequency.linearRampToValueAtTime(1600,0.3); bp.frequency.linearRampToValueAtTime(1350,1.0);
  const d=makeDist(ctx,2.5);
  const og=ctx.createGain(); og.gain.value=0.35;
  o.connect(bp); bp.connect(d); d.connect(og); og.connect(master); o.start(t0);
  // second partial squeak
  const o2=osc(ctx,'triangle',2500); o2.frequency.setValueAtTime(2100,0); o2.frequency.linearRampToValueAtTime(2750,0.25); o2.frequency.linearRampToValueAtTime(2300,1.05);
  vg.connect(o2.frequency);
  const bp2=filt(ctx,'bandpass',2600,5); const o2g=ctx.createGain(); o2g.gain.value=0.12;
  o2.connect(bp2); bp2.connect(o2g); o2g.connect(master); o2.start(t0);
  // friction noise bed
  const n=src(ctx, noiseBuf(ctx,1.2,'pink')); const nb=filt(ctx,'bandpass',2200,1.1); const ng=ctx.createGain(); ng.gain.value=0.3;
  n.connect(nb); nb.connect(ng); ng.connect(master); n.start(0);
  // low rubber rumble
  const n2=src(ctx, noiseBuf(ctx,1.2,'brown')); const lp=filt(ctx,'lowpass',300,0.8); const lg=ctx.createGain(); lg.gain.value=0.25;
  n2.connect(lp); lp.connect(lg); lg.connect(master); n2.start(0);
}};

// 5. chair-to-chair collision: bright plastic/metal clack with ring
SOUNDS.chair_collision = {dur:0.9, build(ctx){
  const out = ctx.createGain(); out.connect(ctx.destination);
  let n=src(ctx, noiseBuf(ctx,0.05)); let hp=filt(ctx,'highpass',1200,0.7);
  let g=env(ctx,0,0.001,0.018,0.9); n.connect(hp); hp.connect(g); g.connect(out); n.start(0);
  modes(ctx,out,0,0.003,[
    [740,160,0.55],[1180,190,0.5],[1870,200,0.42],[2630,190,0.3],[3450,170,0.2],[4720,140,0.12]
  ],0.9);
  // short rattle of caster (one secondary tiny tick? avoid) -> small low knock
  const o=osc(ctx,'sine',190); o.frequency.setValueAtTime(230,0); o.frequency.exponentialRampToValueAtTime(150,0.06);
  g=env(ctx,0,0.002,0.07,0.35); o.connect(g); g.connect(out); o.start(0);
}};

// 6. wall hit: dull low thud
SOUNDS.wall_hit = {dur:0.55, build(ctx){
  const out = ctx.createGain(); out.connect(ctx.destination);
  const o=osc(ctx,'sine',80); o.frequency.setValueAtTime(105,0); o.frequency.exponentialRampToValueAtTime(48,0.16);
  let g=env(ctx,0,0.004,0.32,1.0); o.connect(g); g.connect(out); o.start(0);
  const o2=osc(ctx,'sine',160); g=env(ctx,0,0.003,0.12,0.25); o2.connect(g); g.connect(out); o2.start(0);
  let n=src(ctx, noiseBuf(ctx,0.1,'pink')); let lp=filt(ctx,'lowpass',700,0.8);
  g=env(ctx,0,0.002,0.06,0.7); n.connect(lp); lp.connect(g); g.connect(out); n.start(0);
  modes(ctx,out,0,0.004,[[140,8,0.3],[260,10,0.15]],0.5);
}};

// tone helper for musical beeps
function tone(ctx, dest, t0, dur, freq, type, peak, attack, opts){
  opts=opts||{};
  const o=osc(ctx,type||'sine',freq);
  if(opts.to){ o.frequency.setValueAtTime(freq,t0); o.frequency.exponentialRampToValueAtTime(opts.to,t0+dur); }
  const g=ctx.createGain(); const p=g.gain;
  attack = attack==null?0.006:attack;
  p.setValueAtTime(0,t0); p.linearRampToValueAtTime(peak,t0+attack);
  if(opts.sus!=null){ p.setTargetAtTime(peak*opts.sus, t0+attack, 0.08); }
  const rel = opts.rel==null?0.03:opts.rel;
  p.setTargetAtTime(0, t0+dur-rel, rel/4);
  p.linearRampToValueAtTime(0, t0+dur+0.01);
  let node=o;
  if(opts.lp){ const f=filt(ctx,'lowpass',opts.lp,0.7); o.connect(f); node=f; }
  node.connect(g); g.connect(dest); o.start(t0); o.stop(t0+dur+0.02);
  return o;
}

// 7. countdown beep
SOUNDS.countdown_beep = {dur:0.24, build(ctx){
  const out=ctx.createGain(); out.connect(ctx.destination);
  tone(ctx,out,0.005,0.16,880,'sine',0.8,0.005,{rel:0.02});
  tone(ctx,out,0.005,0.16,1760,'sine',0.08,0.005,{rel:0.02});
}};

// 8. GO: higher start signal, rising two-tone
SOUNDS.go = {dur:0.6, build(ctx){
  const out=ctx.createGain(); out.connect(ctx.destination);
  tone(ctx,out,0.005,0.11,1320,'square',0.22,0.004,{rel:0.015,lp:4000});
  tone(ctx,out,0.005,0.11,1320,'sine',0.45,0.004,{rel:0.015});
  tone(ctx,out,0.13,0.38,1760,'square',0.22,0.004,{rel:0.06,lp:5000});
  tone(ctx,out,0.13,0.38,1760,'sine',0.45,0.004,{rel:0.06});
  tone(ctx,out,0.13,0.38,2640,'sine',0.08,0.004,{rel:0.06});
}};

// 9. lap chime: two bell notes
SOUNDS.lap_chime = {dur:1.0, build(ctx){
  const out=ctx.createGain(); out.connect(ctx.destination);
  const bell=(t0,f,a,d)=>{
    for(const [r,g,dd] of [[1,1,1],[2.0,0.35,0.6],[2.76,0.22,0.45],[5.4,0.08,0.25]]){
      tone(ctx,out,t0,d*dd,f*r,'sine',a*g,0.003,{rel:d*dd*0.45});
    }
  };
  bell(0.005,1046.5,0.55,0.5);
  bell(0.2,1568.0,0.6,0.75);
}};

// 10. finish fanfare
SOUNDS.finish_fanfare = {dur:1.9, build(ctx){
  const out=ctx.createGain(); out.connect(ctx.destination);
  const brass=(t0,dur,f,a)=>{
    tone(ctx,out,t0,dur,f,'sawtooth',a*0.35,0.012,{rel:0.05,lp:3200});
    tone(ctx,out,t0,dur,f,'square',a*0.15,0.012,{rel:0.05,lp:2500});
    tone(ctx,out,t0,dur,f*1.003,'sawtooth',a*0.2,0.012,{rel:0.05,lp:3200});
  };
  const N={C5:523.25,E5:659.25,G5:783.99,C6:1046.5,E6:1318.5,G6:1568.0};
  brass(0.005,0.16,N.C5,0.8);
  brass(0.17,0.16,N.E5,0.8);
  brass(0.335,0.16,N.G5,0.8);
  brass(0.5,0.16,N.C6,0.85);
  // final chord
  for(const f of [N.C5*2,N.E6,N.G6,N.C5]) brass(0.68,1.05,f,0.55);
  // sparkle
  tone(ctx,out,0.68,0.9,N.C6*2,'sine',0.08,0.01,{rel:0.3});
}};

// 11. UI click
SOUNDS.ui_click = {dur:0.1, build(ctx){
  const out=ctx.createGain(); out.connect(ctx.destination);
  const n=src(ctx, noiseBuf(ctx,0.03)); const bp=filt(ctx,'bandpass',3200,1.5);
  let g=env(ctx,0.002,0.001,0.018,0.6); n.connect(bp); bp.connect(g); g.connect(out); n.start(0);
  const o=osc(ctx,'sine',1500); o.frequency.setValueAtTime(1900,0.002); o.frequency.exponentialRampToValueAtTime(1100,0.03);
  g=env(ctx,0.002,0.001,0.035,0.7); o.connect(g); g.connect(out); o.start(0.002);
}};

function wavBytes(buf){
  const n=buf.length, d=buf.getChannelData(0);
  const ab=new ArrayBuffer(44+n*4), v=new DataView(ab);
  const ws=(o,s)=>{ for(let i=0;i<s.length;i++) v.setUint8(o+i,s.charCodeAt(i)); };
  ws(0,'RIFF'); v.setUint32(4,36+n*4,true); ws(8,'WAVE'); ws(12,'fmt '); v.setUint32(16,16,true); v.setUint16(20,3,true); v.setUint16(22,1,true);
  v.setUint32(24,SR,true); v.setUint32(28,SR*4,true); v.setUint16(32,4,true); v.setUint16(34,32,true); ws(36,'data'); v.setUint32(40,n*4,true);
  for(let i=0;i<n;i++) v.setFloat32(44+i*4, d[i], true);
  const u=new Uint8Array(ab); let s=''; for(let i=0;i<u.length;i+=8192){ s+=String.fromCharCode.apply(null,u.subarray(i,i+8192)); } return btoa(s);
}

async function renderAll(seed){
  const res={};
  for(const [name,s] of Object.entries(SOUNDS)){
    reseed(seed*7919 + name.length*131 + name.charCodeAt(0));
    const ctx=ctxOf(s.dur);
    s.build(ctx);
    const buf=await ctx.startRendering();
    res[name]=wavBytes(buf);
  }
  return res;
}


export const SFX_SAMPLE_RATE = SR;
export const SFX_NAMES = Object.keys(SOUNDS);
// 與預覽相同的種子：render.mjs 預設 seed=1 → reseed(1*7919 + name.length*131 + name.charCodeAt(0))
export function sfxSeed(name, seed = 1) { return (seed * 7919 + name.length * 131 + name.charCodeAt(0)) >>> 0; }
export function sfxDuration(name) { return SOUNDS[name].dur; }
// 以 OfflineAudioContext（或相容的建構子）算好一段音效，回傳 AudioBuffer
export async function renderSfx(name, Ctor) {
  reseed(sfxSeed(name));
  const ctx = ctxOf(SOUNDS[name].dur, Ctor);
  SOUNDS[name].build(ctx);
  return await ctx.startRendering();
}
