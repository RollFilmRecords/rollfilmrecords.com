/* Falbonia Street View prototype — Harry Tuttle. Zero dependencies, plain WebGL1. Works over http:// and file://. */
(function(){
"use strict";
const D = window.FALBONIA;
const errEl = document.getElementById('err');
function fail(msg){ errEl.style.display='flex'; errEl.textContent=msg; }
if(!D){ fail('falbonia-data.js missing — run python3 build_data.py'); return; }
/* Hosted package ships lofted/unfolded room art, not the original VR HTML dens or room-live notes. */
(D.entities||[]).forEach(e=>{ if(e.party) e.party.live=null; e.vr=null; });
function globeBusy(){ return document.body.classList.contains('globe-mode') && !document.body.classList.contains('town-mode'); }
const canvas = document.getElementById('gl');
const gl = canvas.getContext('webgl',{antialias:true,alpha:false}) || canvas.getContext('experimental-webgl');
if(!gl){ fail('WebGL unavailable in this browser.'); return; }
gl.getExtension('OES_standard_derivatives');
window.__fsvErrors = [];
window.addEventListener('error', e => window.__fsvErrors.push(String(e.message)));

/* ======================= math ======================= */
const M4 = {
  mul(a,b){const o=new Float32Array(16);for(let c=0;c<4;c++)for(let r=0;r<4;r++){let s=0;for(let k=0;k<4;k++)s+=a[k*4+r]*b[c*4+k];o[c*4+r]=s;}return o;},
  persp(fovy,asp,n,f){const t=1/Math.tan(fovy/2),o=new Float32Array(16);o[0]=t/asp;o[5]=t;o[10]=(f+n)/(n-f);o[11]=-1;o[14]=2*f*n/(n-f);return o;},
  lookAt(e,c,up){let zx=e[0]-c[0],zy=e[1]-c[1],zz=e[2]-c[2];let l=Math.hypot(zx,zy,zz)||1;zx/=l;zy/=l;zz/=l;
    let xx=up[1]*zz-up[2]*zy,xy=up[2]*zx-up[0]*zz,xz=up[0]*zy-up[1]*zx;l=Math.hypot(xx,xy,xz);
    if(l<1e-6){xx=1;xy=0;xz=0;l=1;}
    xx/=l;xy/=l;xz/=l;
    const yx=zy*xz-zz*xy,yy=zz*xx-zx*xz,yz=zx*xy-zy*xx;
    return new Float32Array([xx,yx,zx,0, xy,yy,zy,0, xz,yz,zz,0, -(xx*e[0]+xy*e[1]+xz*e[2]), -(yx*e[0]+yy*e[1]+yz*e[2]), -(zx*e[0]+zy*e[1]+zz*e[2]), 1]);},
  apply(m,p){const x=p[0],y=p[1],z=p[2];return [m[0]*x+m[4]*y+m[8]*z+m[12], m[1]*x+m[5]*y+m[9]*z+m[13], m[2]*x+m[6]*y+m[10]*z+m[14], m[3]*x+m[7]*y+m[11]*z+m[15]];}
};
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const lerp=(a,b,t)=>a+(b-a)*t;
const easeIO=t=>t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2;
const DEG=Math.PI/180;
function angLerp(a,b,t){let d=b-a;while(d>Math.PI)d-=2*Math.PI;while(d<-Math.PI)d+=2*Math.PI;return a+d*t;}
function vnorm(v){const l=Math.hypot(v[0],v[1],v[2])||1;return [v[0]/l,v[1]/l,v[2]/l];}
function slerpDir(a,b,t){ a=vnorm(a); b=vnorm(b); let d=clamp(a[0]*b[0]+a[1]*b[1]+a[2]*b[2],-1,1); const th=Math.acos(d);
  if(th<1e-4) return a; if(Math.PI-th<1e-3){ const m=[lerp(a[0],b[0],t),lerp(a[1],b[1],t)+0.001,lerp(a[2],b[2],t)]; return vnorm(m);} 
  const s=Math.sin(th), w1=Math.sin((1-t)*th)/s, w2=Math.sin(t*th)/s; return [a[0]*w1+b[0]*w2, a[1]*w1+b[1]*w2, a[2]*w1+b[2]*w2]; }

/* ======================= world coords =======================
   World X = col - 0.5 (col 1 East at left of South-Up sheet, col 30 West at right)
   World Z = row - 0.5 (row 1 South, row 40 North)
   World Y = height, 1 unit = 1 block = 1 Z level. */
const COLS=30, ROWS=40;
const E = {}; D.entities.forEach(e=>E[e.id]=e);
const sea = D.sea_mask;
const isSea=(c,r)=> c<1||c>COLS||r<1||r>ROWS ? true : sea[r-1][c-1]==='1';

/* ======================= shaders ======================= */
const VS = [
'#extension GL_OES_standard_derivatives : enable',
'attribute vec3 aPos; attribute vec3 aNormal; attribute vec3 aColor; attribute vec2 aUV; attribute float aKind;',
'uniform mat4 uVP; uniform highp float uTime;',
'varying vec3 vN; varying vec3 vC; varying vec2 vUV; varying float vK; varying vec3 vW; varying float vFog;',
'void main(){ vec3 p=aPos; if(aKind>3.5 && aKind<4.5){ p.y += 0.004*sin(uTime*1.6 + p.x*0.9 + p.z*0.7);} vW=p; vN=aNormal; vC=aColor; vUV=aUV; vK=aKind; vec4 cp=uVP*vec4(p,1.0); vFog=cp.w; gl_Position=cp; }'].join('\n');
const FS = [
'#extension GL_OES_standard_derivatives : enable',
'precision mediump float;',
'varying vec3 vN; varying vec3 vC; varying vec2 vUV; varying float vK; varying vec3 vW; varying float vFog;',
'uniform sampler2D uTex; uniform highp float uTime; uniform float uXray; uniform float uStreet; uniform float uAlpha; uniform vec3 uGlow;',
'uniform sampler2D uField; uniform sampler2D uFieldMask; uniform float uFieldOn;',
'void main(){',
'  vec3 L = normalize(vec3(-0.45,0.85,-0.35));',
'  float diff = max(dot(normalize(vN),L),0.0);',
'  vec3 col; float alpha = uAlpha;',
'  if(vK < 0.5){',
'    vec3 t = texture2D(uTex, vUV).rgb;',
'    vec2 g = vUV*vec2(30.0,40.0); vec2 f = abs(fract(g-0.5)-0.5)/max(fwidth(g),vec2(0.0001)); float line = 1.0-min(min(f.x,f.y),1.0);',
'    t = mix(t, t*0.55, line*0.30);',
'    float sea = smoothstep(0.10,0.02,length(t-vec3(0.839,0.863,0.816)));',
'    float creek = smoothstep(0.22,0.08,length(t-vec3(0.50,0.71,0.80)));',
'    float sh = 0.5+0.5*sin(vW.x*2.3+vW.z*1.7+uTime*1.4)*sin(vW.x*0.7-vW.z*1.1-uTime*0.9);',
'    t += (sea+creek) * vec3(0.10,0.16,0.20) * sh;',
'    t += sea * vec3(0.25,0.30,0.32) * smoothstep(0.93,1.0,sh);',
'    t = mix(t, t*vec3(1.08,1.0,0.86), uStreet*0.6);',
'    if(uFieldOn > 0.5){   // Pass 1: Salvador Klee field patchwork on open ground; water shimmer above is computed from the map first',
'      float fm = texture2D(uFieldMask, vUV).r * (1.0 - clamp(sea + creek, 0.0, 1.0));',
'      vec3 ft = texture2D(uField, vW.xz / 4.0).rgb * vec3(1.06, 1.05, 1.0);',
'      ft = mix(ft, ft*0.55, line*0.30);',
'      ft = mix(ft, ft*vec3(1.08,1.0,0.86), uStreet*0.6);',
'      t = mix(t, ft, fm);',
'    }',
'    col = t * (0.80 + 0.20*diff);',
'    alpha *= mix(1.0, 0.22, uXray);',
'  } else if(vK < 1.5){',
'    col = vC * (0.45 + 0.55*diff);',
'    if(abs(vN.y) < 0.5){',
'      float horiz = abs(vN.x) > 0.5 ? vW.z : vW.x;',
'      float wx = fract(horiz); float wy = fract(vW.y);',
'      float win = step(0.30,wx)*step(wx,0.70)*step(0.35,wy)*step(wy,0.78);',
'      float lit = step(0.45, fract(sin(floor(horiz)*12.9898 + floor(vW.y)*78.233)*43758.5453));',
'      vec3 wc = mix(vec3(0.10,0.13,0.20), vec3(1.0,0.80,0.42), lit*(0.55+0.45*uStreet));',
'      col = mix(col, wc, win*0.85);',
'    }',
'    alpha *= mix(1.0, 0.32, uXray);',
'  } else if(vK < 2.5){ col = vC;',
'  } else if(vK < 3.5){ col = vC * (0.7+0.3*diff);',
'  } else if(vK < 4.5){ float sh = 0.5+0.5*sin(vW.x*0.6+vW.z*0.5+uTime*1.2); col = vC + vec3(0.04,0.06,0.07)*sh;',
'  } else if(vK < 5.5){ col = vC;',
'  } else { col = vC; alpha *= uAlpha; }',
'  col += uGlow * uStreet * step(0.5,vK) * step(vK,1.5) * 0.0;',
'  float fog = smoothstep(55.0, 150.0, vFog);',
'  col = mix(col, vec3(0.74,0.85,0.93), fog);',
'  gl_FragColor = vec4(col, alpha);',
'}'].join('\n');
function sh(type,src){const s=gl.createShader(type);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)){window.__fsvErrors.push(gl.getShaderInfoLog(s));console.error(gl.getShaderInfoLog(s));}return s;}
const prog=gl.createProgram();gl.attachShader(prog,sh(gl.VERTEX_SHADER,VS));gl.attachShader(prog,sh(gl.FRAGMENT_SHADER,FS));gl.linkProgram(prog);
if(!gl.getProgramParameter(prog,gl.LINK_STATUS)){window.__fsvErrors.push(gl.getProgramInfoLog(prog));}
gl.useProgram(prog);
const A={pos:gl.getAttribLocation(prog,'aPos'),nor:gl.getAttribLocation(prog,'aNormal'),col:gl.getAttribLocation(prog,'aColor'),uv:gl.getAttribLocation(prog,'aUV'),kind:gl.getAttribLocation(prog,'aKind')};
const U={};['uVP','uTime','uTex','uXray','uStreet','uAlpha','uGlow'].forEach(n=>U[n]=gl.getUniformLocation(prog,n));
[A.pos,A.nor,A.col,A.uv,A.kind].forEach(a=>{ if(a>=0) gl.enableVertexAttribArray(a); });

/* mesh builder: stride 12 floats. kinds: 0 ground, 1 building, 2 flat, 3 underground, 4 outer sea, 5 emissive */
function Mesh(){this.v=[];this.i=[];}
Mesh.prototype.quad=function(p0,p1,p2,p3,n,c,kind,uv){
  const b=this.v.length/12; uv=uv||[[0,0],[0,0],[0,0],[0,0]];
  [p0,p1,p2,p3].forEach((p,k)=>this.v.push(p[0],p[1],p[2],n[0],n[1],n[2],c[0],c[1],c[2],uv[k][0],uv[k][1],kind));
  this.i.push(b,b+1,b+2, b,b+2,b+3);
};
function norm(a,b,c){const ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2],vx=c[0]-a[0],vy=c[1]-a[1],vz=c[2]-a[2];let nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;const l=Math.hypot(nx,ny,nz)||1;return [nx/l,ny/l,nz/l];}
Mesh.prototype.tri=function(p0,p1,p2,c,kind){
  const n=norm(p0,p1,p2); const b=this.v.length/12;
  [p0,p1,p2].forEach(p=>this.v.push(p[0],p[1],p[2],n[0],n[1],n[2],c[0],c[1],c[2],0,0,kind));
  this.i.push(b,b+1,b+2);
};
Mesh.prototype.box=function(x0,x1,y0,y1,z0,z1,c,kind){
  kind=kind==null?1:kind;
  this.quad([x0,y1,z0],[x0,y1,z1],[x1,y1,z1],[x1,y1,z0],[0,1,0],c,kind);
  this.quad([x0,y0,z1],[x0,y0,z0],[x1,y0,z0],[x1,y0,z1],[0,-1,0],c,kind);
  this.quad([x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1],[0,0,1],c,kind);
  this.quad([x1,y0,z0],[x0,y0,z0],[x0,y1,z0],[x1,y1,z0],[0,0,-1],c,kind);
  this.quad([x1,y0,z1],[x1,y0,z0],[x1,y1,z0],[x1,y1,z1],[1,0,0],c,kind);
  this.quad([x0,y0,z0],[x0,y0,z1],[x0,y1,z1],[x0,y1,z0],[-1,0,0],c,kind);
};
Mesh.prototype.disc=function(cx,cy,cz,r,c,kind,segs,inner){
  segs=segs||28; inner=inner||0; const b0=this.v.length/12;
  for(let k=0;k<=segs;k++){const a=k/segs*Math.PI*2, dx=Math.cos(a), dz=Math.sin(a);
    this.v.push(cx+dx*inner,cy,cz+dz*inner, 0,1,0, c[0],c[1],c[2],0,0,kind);
    this.v.push(cx+dx*r,cy,cz+dz*r, 0,1,0, c[0],c[1],c[2],0,0,kind);}
  for(let k=0;k<segs;k++){const a=b0+k*2; this.i.push(a,a+1,a+3, a,a+3,a+2);}
};
const hasUInt = !!gl.getExtension('OES_element_index_uint');
Mesh.prototype.upload=function(){
  const vb=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,vb);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(this.v),gl.STATIC_DRAW);
  const ib=gl.createBuffer();gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,ib);
  const big=this.v.length/12>65535 && hasUInt; gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, big?new Uint32Array(this.i):new Uint16Array(this.i), gl.STATIC_DRAW);
  return {vb,ib,n:this.i.length,big};
};
function drawMesh(m,alpha){
  if(!m) return;
  gl.bindBuffer(gl.ARRAY_BUFFER,m.vb);
  const S=48;
  gl.vertexAttribPointer(A.pos,3,gl.FLOAT,false,S,0);gl.vertexAttribPointer(A.nor,3,gl.FLOAT,false,S,12);
  gl.vertexAttribPointer(A.col,3,gl.FLOAT,false,S,24);gl.vertexAttribPointer(A.uv,2,gl.FLOAT,false,S,36);gl.vertexAttribPointer(A.kind,1,gl.FLOAT,false,S,44);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,m.ib);
  gl.uniform1f(U.uAlpha,alpha==null?1:alpha);
  gl.drawElements(gl.TRIANGLES,m.n,m.big?gl.UNSIGNED_INT:gl.UNSIGNED_SHORT,0);
}

/* ======================= palette ======================= */
const PODCOL={Pod_Uma:[0.55,0.62,0.72],Pod_DethPony:[0.70,0.36,0.34],Pod_Lance:[0.36,0.58,0.58],Pod_Axlerod:[0.62,0.52,0.70],Pod_Hardcore:[0.62,0.58,0.40],Canon_Shared:[0.72,0.64,0.48],Cross_Pod_Hub:[0.75,0.68,0.45],Cross_Pod_Ref:[0.6,0.66,0.7]};
const ANCHORCOL={
 ANCHOR_HOTEL_INTAGLIO:[0.80,0.70,0.52], ANCHOR_LEVENDREDI_GALLERY:[0.62,0.72,0.58], ANCHOR_NEBULOUS_WAFER:[0.72,0.36,0.32],
 ANCHOR_SHATNERZ:[0.78,0.66,0.40], ANCHOR_TRAVELLERS_MOTEL:[0.66,0.52,0.44], ANCHOR_ROOM_0:[0.84,0.62,0.42], ANCHOR_THE_STACKS:[0.64,0.56,0.46],
 ANCHOR_PETE_ROSE_HALL:[0.66,0.50,0.48], ANCHOR_KITCHENER_HQ:[0.66,0.66,0.62], ANCHOR_AQUARIUM_SPA:[0.40,0.68,0.68], ANCHOR_BACK_FORTY:[0.56,0.64,0.40],
 ANCHOR_GROKSONIAN_FACTORY:[0.54,0.54,0.60], ANCHOR_FACTORY_COURT:[0.52,0.52,0.56], ANCHOR_GROKSONIAN:[0.58,0.56,0.64], ANCHOR_LEDGER_ROW:[0.62,0.58,0.66], ANCHOR_CLOSETS:[0.60,0.52,0.40],
 ANCHOR_SOLAR_STATION:[0.30,0.36,0.52], ANCHOR_CLAUDARIA:[0.66,0.58,0.78], ANCHOR_MOUNT_FALBO:[0.50,0.46,0.40], ANCHOR_SOLARIUM:[0.84,0.74,0.42]};

/* ======================= classify entities ======================= */
const placed = D.entities.filter(e=>e.cols);
const anchors = placed.filter(e=>/^anchor_(core|landmark|peak)$/.test(e.category));
const denizens = placed.filter(e=>e.category==='denizen_parcel');
function inside(d,a){return d.cols[0]>=a.cols[0]&&d.cols[1]<=a.cols[1]&&d.rows[0]>=a.rows[0]&&d.rows[1]<=a.rows[1];}
denizens.forEach(d=>{ d.host = anchors.find(a=>inside(d,a)) || null; });

const occ = Array.from({length:ROWS+2},()=>new Array(COLS+2).fill(null));
anchors.forEach(a=>{for(let r=a.rows[0];r<=a.rows[1];r++)for(let c=a.cols[0];c<=a.cols[1];c++) occ[r][c]=a.id;});
denizens.forEach(d=>{ if(!d.host) occ[d.rows[0]][d.cols[0]] = d.id; });
const walk=(c,r)=> !isSea(c,r) && !occ[r][c];

/* ======================= geometry ======================= */
const ground=new Mesh();
// image top (v=0) = row 1 = south = z 0 ; image bottom (v=1) = row 40 = z 40
ground.quad([0,0,0],[COLS,0,0],[COLS,0,ROWS],[0,0,ROWS],[0,1,0],[1,1,1],0,[[0,0],[1,0],[1,1],[0,1]]);
const slab=new Mesh();
slab.box(0,COLS,-0.6,-0.01,0,ROWS,[0.36,0.32,0.26],2);
const outer=new Mesh();
outer.quad([-80,-0.08,-80],[COLS+80,-0.08,-80],[COLS+80,-0.08,ROWS+80],[-80,-0.08,ROWS+80],[0,1,0],[0.80,0.83,0.79],4);
const under=new Mesh();
under.box(3,28,-2.15,-2.0,2,34,[0.16,0.20,0.28],3);

const bld=new Mesh(); const roofs=new Mesh();
const pickables=[];
function footprint(e){return [e.cols[0]-1, e.cols[1], e.rows[0]-1, e.rows[1]];}
const roofDark=c=>c.map(v=>v*0.62);
function gableRoof(m,x0,x1,z0,z1,y,h,c,alongX){
  if(alongX){const zm=(z0+z1)/2;
    m.quad([x0,y,z0],[x1,y,z0],[x1,y+h,zm],[x0,y+h,zm],[0,0.7,-0.7],c,1);
    m.quad([x1,y,z1],[x0,y,z1],[x0,y+h,zm],[x1,y+h,zm],[0,0.7,0.7],c,1);
    m.tri([x0,y,z0],[x0,y+h,zm],[x0,y,z1],c,1); m.tri([x1,y,z1],[x1,y+h,zm],[x1,y,z0],c,1);
  } else {const xm=(x0+x1)/2;
    m.quad([x0,y,z1],[x0,y,z0],[xm,y+h,z0],[xm,y+h,z1],[-0.7,0.7,0],c,1);
    m.quad([x1,y,z0],[x1,y,z1],[xm,y+h,z1],[xm,y+h,z0],[0.7,0.7,0],c,1);
    m.tri([x0,y,z0],[x1,y,z0],[xm,y+h,z0],c,1); m.tri([x1,y,z1],[x0,y,z1],[xm,y+h,z1],c,1);
  }
}
function pyramid(m,x0,x1,z0,z1,y,h,c,tiers){
  tiers=tiers||1; let cx=(x0+x1)/2, cz=(z0+z1)/2;
  for(let t=0;t<tiers;t++){
    const f0=1-t/tiers*0.8, f1=1-(t+1)/tiers*0.8;
    const ax0=cx-(cx-x0)*f0, ax1=cx+(x1-cx)*f0, az0=cz-(cz-z0)*f0, az1=cz+(z1-cz)*f0;
    const bx0=cx-(cx-x0)*f1, bx1=cx+(x1-cx)*f1, bz0=cz-(cz-z0)*f1, bz1=cz+(z1-cz)*f1;
    const ya=y+h*t/tiers, yb=y+h*(t+1)/tiers;
    const cc=c.map(v=>v*(1-0.05*t));
    m.quad([ax0,ya,az1],[ax1,ya,az1],[bx1,yb,bz1],[bx0,yb,bz0],[0,0.6,0.8],cc,1);
    m.quad([ax1,ya,az0],[ax0,ya,az0],[bx0,yb,bz0],[bx1,yb,bz1],[0,0.6,-0.8],cc,1);
    m.quad([ax1,ya,az1],[ax1,ya,az0],[bx1,yb,bz0],[bx1,yb,bz1],[0.8,0.6,0],cc,1);
    m.quad([ax0,ya,az0],[ax0,ya,az1],[bx0,yb,bz1],[bx0,yb,bz0],[-0.8,0.6,0],cc,1);
  }
}
function dome(m,cx,cz,r,y,h,c){
  const segs=20, rings=6;
  for(let i=0;i<rings;i++){const a0=i/rings*Math.PI/2, a1=(i+1)/rings*Math.PI/2;
    for(let k=0;k<segs;k++){const t0=k/segs*Math.PI*2, t1=(k+1)/segs*Math.PI*2;
      const P=(a,t)=>[cx+r*Math.cos(a)*Math.cos(t), y+h*Math.sin(a), cz+r*Math.cos(a)*Math.sin(t)];
      const p00=P(a0,t0),p01=P(a0,t1),p11=P(a1,t1),p10=P(a1,t0);
      m.tri(p00,p01,p11,c,1); m.tri(p00,p11,p10,c,1);
    }}
}
function sawtooth(m,x0,x1,z0,z1,y,h,c,n){
  const w=(z1-z0)/n;
  for(let i=0;i<n;i++){const za=z0+i*w, zb=za+w;
    m.quad([x0,y,za],[x1,y,za],[x1,y+h,zb],[x0,y+h,zb],[0,0.7,-0.7],c,1);
    m.quad([x0,y,zb],[x0,y+h,zb],[x1,y+h,zb],[x1,y,zb],[0,0,1],[0.55,0.72,0.80],1);
    m.tri([x0,y,za],[x0,y+h,zb],[x0,y,zb],c,1); m.tri([x1,y,zb],[x1,y+h,zb],[x1,y,za],c,1);
  }
}
anchors.forEach(a=>{
  const [x0,x1,z0,z1]=footprint(a); const c=ANCHORCOL[a.id]||PODCOL[a.pod]||[0.6,0.6,0.6];
  const top=a.z_max; const cx=(x0+x1)/2, cz=(z0+z1)/2;
  switch(a.id){
    case 'ANCHOR_MOUNT_FALBO': {
      bld.box(x0+0.3,x1-0.3,0,1.0,z0+0.3,z1-0.3,c,1);
      pyramid(bld,x0+0.3,x1-0.3,z0+0.3,z1-0.3,1.0,top-1.6,c,4);
      bld.box(cx-0.35,cx+0.35,top-0.6,top+0.2,cz-0.35,cz+0.35,[0.95,0.80,0.30],1);
      a._top=top+0.2; break;}
    case 'ANCHOR_SOLARIUM': {
      bld.box(x0+0.2,x1-0.2,0,top-2.2,z0+0.2,z1-0.2,[0.72,0.78,0.80],1);
      dome(bld,cx,cz,Math.min(x1-x0,z1-z0)/2-0.2,top-2.2,2.0,[0.85,0.62,0.32]);
      bld.box(cx-0.08,cx+0.08,top-0.2,top+0.6,cz-0.08,cz+0.08,[0.9,0.8,0.4],1);
      a._top=top+0.6; break;}
    case 'ANCHOR_HOTEL_INTAGLIO': {
      // Pass 3: four perimeter wings (1.5 blocks thick) around an open-sky ground-level courtyard
      const t=1.5, hw=top-0.35, p=roofDark(c), inner=c.map(v=>v*0.86);
      bld.box(x0,x1,0,hw,z0,z0+t,c,1);          // south wing
      bld.box(x0,x1,0,hw,z1-t,z1,c,1);          // north wing
      bld.box(x0,x0+t,0,hw,z0+t,z1-t,c,1);      // east wing (col 13 side)
      bld.box(x1-t,x1,0,hw,z0+t,z1-t,c,1);      // west wing (col 18 side)
      // courtyard-facing inner walls slightly darker so the court reads as a room open to the sky
      bld.quad([x0+t,0,z0+t],[x1-t,0,z0+t],[x1-t,hw,z0+t],[x0+t,hw,z0+t],[0,0,1],inner,1);
      bld.quad([x1-t,0,z1-t],[x0+t,0,z1-t],[x0+t,hw,z1-t],[x1-t,hw,z1-t],[0,0,-1],inner,1);
      bld.quad([x1-t,0,z0+t],[x1-t,0,z1-t],[x1-t,hw,z1-t],[x1-t,hw,z0+t],[-1,0,0],inner,1);
      bld.quad([x0+t,0,z1-t],[x0+t,0,z0+t],[x0+t,hw,z0+t],[x0+t,hw,z1-t],[1,0,0],inner,1);
      // roof caps on each wing
      [[x0,x1,z0,z0+t],[x0,x1,z1-t,z1],[x0,x0+t,z0+t,z1-t],[x1-t,x1,z0+t,z1-t]].forEach(w=>{
        bld.box(w[0]-0.04,w[1]+0.04,hw,top,w[2]-0.04,w[3]+0.04,p,1); });
      // courtyard floor paving + Recursive Pool at ground level (Z = 0)
      roofs.quad([x0+t,0.012,z0+t],[x1-t,0.012,z0+t],[x1-t,0.012,z1-t],[x0+t,0.012,z1-t],[0,1,0],[0.74,0.68,0.56],2);
      roofs.disc(cx,0.03,cz,1.45,[0.80,0.76,0.66],2,36);            // pale pool rim
      roofs.disc(cx,0.04,cz,1.25,[0.55,0.74,0.86],4,36);            // shallow end
      roofs.disc(cx,0.05,cz,0.62,[0.16,0.24,0.46],2,32);            // deep end opening into the shaft
      a._court={x0:x0+t,x1:x1-t,z0:z0+t,z1:z1-t};
      a._top=top; break;}
    case 'ANCHOR_LEVENDREDI_GALLERY': {
      bld.box(x0,x1,0,top-0.9,z0,z1,c,1);
      sawtooth(bld,x0,x1,z0,z1,top-0.9,0.9,roofDark(c),4);
      a._top=top; break;}
    case 'ANCHOR_GROKSONIAN_FACTORY':   // MERGE Dec 22: sawtooth factory roof + copper spire, Z 0..+4
    case 'ANCHOR_FACTORY_COURT': {
      bld.box(x0,x1,0,top-1.0,z0,z1,c,1);
      sawtooth(bld,x0,x1,z0,z1,top-1.0,0.8,roofDark(c),3);
      bld.box(x1-0.8,x1-0.3,top-0.4,top+0.4,z0+0.3,z0+0.8,[0.72,0.45,0.28],1);
      a._top=top+0.4; break;}
    case 'ANCHOR_NEBULOUS_WAFER': {
      bld.box(x0,x1,0,top-0.3,z0,z1,c,1);
      bld.box(x0-0.05,x1+0.05,top-0.3,top,z0-0.05,z1+0.05,roofDark(c),1);
      roofs.quad([x0+1.5,top-1.7,z0-0.08],[x1-1.5,top-1.7,z0-0.08],[x1-1.5,top-0.7,z0-0.08],[x0+1.5,top-0.7,z0-0.08],[0,0,-1],[1.0,0.35,0.55],5);
      a._top=top; break;}
    case 'ANCHOR_SOLAR_STATION': {
      bld.box(x0,x1,0,0.3,z0,z1,[0.45,0.42,0.38],1);
      for(let i=0;i<3;i++){const px0=x0+0.25+i*1.25, px1=px0+0.95;
        bld.quad([px0,0.4,z1-0.35],[px1,0.4,z1-0.35],[px1,1.0,z0+0.45],[px0,1.0,z0+0.45],[0,0.8,-0.5],[0.12,0.18,0.42],1);
        bld.quad([px0,0.4,z1-0.35],[px0,1.0,z0+0.45],[px1,1.0,z0+0.45],[px1,0.4,z1-0.35],[0,-0.8,0.5],[0.2,0.22,0.28],1);
        bld.box((px0+px1)/2-0.08,(px0+px1)/2+0.08,0.3,0.45,(z0+z1)/2-0.08,(z0+z1)/2+0.08,[0.5,0.5,0.5],1);}
      bld.box(x1-0.45,x1-0.1,0,top+1.0,z1-0.45,z1-0.1,[0.55,0.45,0.30],1);
      a._top=top+1.0; break;}
    case 'ANCHOR_TRAVELLERS_MOTEL': {
      bld.box(x0,x1,0,top-0.2,z0+0.6,z1,c,1);
      bld.box(x0,x1,top-0.2,top,z0+0.5,z1+0.05,roofDark(c),1);
      bld.box(x0,x1,top-0.55,top-0.45,z0,z0+0.6,[0.5,0.4,0.35],1);
      for(let x=x0+0.4;x<x1;x+=1.5) bld.box(x,x+0.12,0,top-0.55,z0+0.05,z0+0.17,[0.45,0.36,0.3],1);
      a._top=top; break;}
    case 'ANCHOR_CLOSETS': {
      if(a.z_max<0){ a._top=0; a._underground=true; break; }   // Closets folded under the Groksonian (Z -2..-1): drawn in the X-ray seam only
      const n=a.cols[1]-a.cols[0]+1;
      for(let i=0;i<n;i++){bld.box(x0+i+0.08,x0+i+0.92,0,top,z0+0.1,z1-0.1, c.map(v=>v*(i%2?0.92:1.04)),1);}
      a._top=top; break;}
    case 'ANCHOR_CLAUDARIA': {
      bld.box(x0+0.3,x1-0.3,-0.05,0.25,z0+0.3,z1-0.3,[0.70,0.66,0.52],1);
      pyramid(bld,x0+0.5,x1-0.5,z0+0.5,z1-0.5,0.25,top-0.25,c,1);
      a._top=top; break;}
    case 'ANCHOR_BACK_FORTY': {
      bld.box(x0,x1,0,0.06,z0,z1,[0.50,0.60,0.36],1);
      bld.box(x0+1.6,x0+3.2,0,top,z0+3.6,z0+5.0,[0.55,0.42,0.32],1);
      gableRoof(bld,x0+1.5,x0+3.3,z0+3.5,z0+5.1,top,0.45,roofDark(c),true);
      a._top=top+0.45; break;}
    case 'ANCHOR_SHATNERZ': {
      bld.box(x0,x1,0,top-0.6,z0+0.5,z1,c,1);
      gableRoof(bld,x0-0.1,x1+0.1,z0+0.4,z1+0.1,top-0.6,0.6,roofDark(c),true);
      bld.box(x0,x1,top-0.9,top-0.8,z0,z0+0.5,[0.45,0.32,0.22],1);
      a._top=top; break;}
    default: {
      bld.box(x0,x1,0,Math.max(top-0.4,0.3),z0,z1,c,1);
      gableRoof(bld,x0-0.08,x1+0.08,z0-0.08,z1+0.08,Math.max(top-0.4,0.3),0.4,roofDark(c),(x1-x0)>=(z1-z0));
      a._top=top;}
  }
  a._boxes=[[x0,x1,0,a._top,z0,z1]]; pickables.push(a);
});
(function(){ // Pass 3: plank footbridge driven by the Stage Three datum (build_data.py canon): Axl -> water gap -> Claudaria SW landing
  const fb=D.canon && D.canon.claudaria && D.canon.claudaria.footbridge; if(!fb) return;
  const A=[fb.from[0]-0.5, fb.from[1]-0.5], B=[fb.to[0]-0.5, fb.to[1]-0.5];
  const dx=B[0]-A[0], dz=B[1]-A[1], L=Math.hypot(dx,dz), ux=dx/L, uz=dz/L, nx=-uz*0.32, nz=ux*0.32;
  const y=0.12, P=(p,sx,sz)=>[p[0]+sx*nx, y, p[1]+sz*nz];
  const A2=[A[0]-ux*0.45, A[1]-uz*0.45], B2=[B[0]+ux*0.45, B[1]+uz*0.45];
  bld.quad(P(A2,1,1),P(B2,1,1),P(B2,-1,-1),P(A2,-1,-1),[0,1,0],[0.62,0.50,0.34],2);
  // plank lines across the deck
  const n=Math.round(L/0.28);
  for(let i=1;i<n;i++){ const t=i/n, q=[A2[0]+(B2[0]-A2[0])*t, A2[1]+(B2[1]-A2[1])*t];
    const e=0.025; bld.quad([q[0]+nx-ux*e,y+0.004,q[1]+nz-uz*e],[q[0]-nx-ux*e,y+0.004,q[1]-nz-uz*e],[q[0]-nx+ux*e,y+0.004,q[1]-nz+uz*e],[q[0]+nx+ux*e,y+0.004,q[1]+nz+uz*e],[0,1,0],[0.42,0.32,0.20],2); }
  // low side rails
  [[1,1],[-1,-1]].forEach(sd=>{ const r0=[A2[0]+sd[0]*nx, A2[1]+sd[1]*nz], r1=[B2[0]+sd[0]*nx, B2[1]+sd[1]*nz];
    bld.quad([r0[0],y,r0[1]],[r1[0],y,r1[1]],[r1[0],y+0.28,r1[1]],[r0[0],y+0.28,r0[1]],[sd[0]*nz,0,-sd[1]*nx],[0.50,0.38,0.24],2);
    bld.quad([r1[0],y,r1[1]],[r0[0],y,r0[1]],[r0[0],y+0.28,r0[1]],[r1[0],y+0.28,r1[1]],[-sd[0]*nz,0,sd[1]*nx],[0.50,0.38,0.24],2); });
})();

denizens.forEach(d=>{
  const c=(PODCOL[d.pod]||[0.6,0.6,0.6]);
  const cx=d.cols[0]-0.5, cz=d.rows[0]-0.5;
  if(d.id==='DENIZEN_16_TUTTLE' && !d.host){
    // Pass 3 locked canon: 1x1 galvanized service hatch + gooseneck vent on the datum parcel (2,7), one square outside Room 0
    const hx0=d.cols[0]-1, hz0=d.rows[0]-1;
    bld.box(hx0+0.12,hx0+0.88,0,0.07,hz0+0.12,hz0+0.88,[0.50,0.55,0.60],2);      // hatch frame
    bld.box(hx0+0.18,hx0+0.82,0.07,0.11,hz0+0.18,hz0+0.82,[0.62,0.68,0.73],2);   // hatch lid
    bld.box(hx0+0.46,hx0+0.54,0.11,0.13,hz0+0.30,hz0+0.70,[0.35,0.38,0.42],2);   // lid seam
    const gx=hx0+0.66, gz=hz0+0.32, G=[0.59,0.65,0.71];
    bld.box(gx-0.11,gx+0.11,0.0,1.55,gz-0.11,gz+0.11,G,1);                       // riser
    bld.box(gx-0.13,gx+0.13,1.55,1.72,gz-0.13,gz+0.13,G,1);                      // bend collar
    bld.box(gx-0.11,gx+0.36,1.50,1.72,gz-0.11,gz+0.11,G,1);                      // elbow arm
    bld.box(gx+0.20,gx+0.38,1.22,1.56,gz-0.13,gz+0.13,G,1);                      // downturned mouth
    d._boxes=[[hx0+0.1,hx0+0.9,0,1.75,hz0+0.1,hz0+0.9]]; d._top=1.75; d._hatch=true;
    pickables.push(d); return;
  }
  if(d.host){
    const y=d.host.id==='ANCHOR_BACK_FORTY'?0.08:d.host._top+0.02;
    if(d.host.id==='ANCHOR_MOUNT_FALBO'||d.host.id==='ANCHOR_SOLARIUM'){ d._boxes=[]; d._top=d.host._top; pickables.push(d); d._skip=true; return; }
    roofs.disc(cx,y,cz,0.36,c.map(v=>v*0.8),2,18);
    roofs.disc(cx,y+0.01,cz,0.22,[1.0,0.82,0.45],5,18);
    d._boxes=[[cx-0.4,cx+0.4,y,y+0.4,cz-0.4,cz+0.4]]; d._top=y+0.4;
  } else {
    const x0=d.cols[0]-1+0.08, x1=d.cols[1]-0.08, z0=d.rows[0]-1+0.08, z1=d.rows[1]-0.08;
    const top=Math.max(d.z_max,1);
    bld.box(x0,x1,0,top-0.3,z0,z1,c,1);
    gableRoof(bld,x0-0.05,x1+0.05,z0-0.05,z1+0.05,top-0.3,0.35,roofDark(c),false);
    d._boxes=[[x0,x1,0,top,z0,z1]]; d._top=top;
  }
  pickables.push(d);
});

/* streets */
const roads=new Mesh();
const ROAD=[0.52,0.43,0.32];
function roadCell(c,r,col){ if(!walk(c,r)) return; roads.quad([c-1,0.015,r-1],[c,0.015,r-1],[c,0.015,r],[c-1,0.015,r],[0,1,0],col||ROAD,2); }
const PL=(D.canon&&D.canon.polylines)||{};
function plPoints(id){ return (PL[id]&&PL[id].points)||null; }
(function(){ // Pass 3: Pool Walk + Sortie Avenue centrelines from MASTER-POLYLINE-LINKS.csv
  const pw=plPoints('PL_POOL_WALK'), sa=plPoints('PL_SORTIE_AVE');
  if(pw){ pw.forEach(p=>{ roadCell(p[0],p[1]); if(p[0]===15) roadCell(16,p[1]); }); }   // spine occupies cols 15-16
  else { for(let r=7;r<=36;r++){roadCell(15,r);roadCell(16,r);} }
  if(sa){ sa.forEach(p=>roadCell(p[0],p[1],[0.55,0.46,0.33])); }
  else { for(let c=2;c<=29;c++) roadCell(c,7,[0.55,0.46,0.33]); for(let r=8;r<=23;r++) roadCell(24,r,[0.55,0.46,0.33]); }
})();
for(let c=17;c<=23;c++) roadCell(c,16,[0.55,0.46,0.33]);           // Gallery walk
for(let c=10;c<=14;c++) roadCell(c,26,[0.55,0.46,0.33]);           // Wafer promenade
for(let c=17;c<=20;c++) roadCell(c,30,[0.55,0.46,0.33]);           // Solar Station approach

/* lanterns */
const lamps=new Mesh();
function lamp(c,r){ if(!walk(c,r)) return; const x=c-1+0.12, z=r-1+0.12; lamps.box(x-0.04,x+0.04,0,1.5,z-0.04,z+0.04,[0.15,0.13,0.12],2); lamps.box(x-0.12,x+0.12,1.5,1.75,z-0.12,z+0.12,[1.0,0.78,0.38],5); }
for(let r=8;r<=36;r+=4){lamp(14,r);lamp(17,r);}
for(let c=3;c<=29;c+=4) lamp(c,8);
lamp(23,18); lamp(11,27); lamp(18,29);

/* underground (Sub-Deck X-Ray) */
const sub=new Mesh();
function subBox(e,y0,y1,c,inset){const [x0,x1,z0,z1]=footprint(e); inset=inset||0; sub.box(x0+inset,x1-inset,y0,y1,z0+inset,z1-inset,c,3);}
const UG=(D.canon&&D.canon.underground)||{};
const DUCT=UG.LINK_TUTTLE_DUCTS||{cols:[3,28],rows:[2,34]};
(function(){const c=[0.62,0.64,0.68], y0=-1.35,y1=-0.95, t=0.45;
  const dx0=DUCT.cols[0]-1, dx1=DUCT.cols[1], dz0=DUCT.rows[0]-1, dz1=DUCT.rows[1];
  const td=(D.canon&&D.canon.polylines&&D.canon.polylines.PL_TUTTLE_BOILER_DUCTS&&D.canon.polylines.PL_TUTTLE_BOILER_DUCTS.points)||(D.canon&&D.canon.tuttle&&D.canon.tuttle.duct_run)||null;   // seam lock: drive ducts from PL_TUTTLE_BOILER_DUCTS (col 2..28, Z 0..-2)
  if(td){ // Pass 3: Tuttle Z=-1/-2 duct run straight from MASTER-POLYLINE-LINKS.csv (hatch drop, run to boiler bay, perimeter loop)
    for(let i=1;i<td.length;i++){ const a=td[i-1], b=td[i];
      const ya=(a[2]<=-2?-1.9:-1.35), yb=(b[2]<=-2?-1.9:-1.35);
      const x0=Math.min(a[0],b[0])-0.72, x1=Math.max(a[0],b[0])-0.28, z0=Math.min(a[1],b[1])-0.72, z1=Math.max(a[1],b[1])-0.28;
      sub.box(x0,x1,Math.min(ya,yb),Math.max(ya,yb)+0.4,z0,z1,[0.66,0.70,0.76],3); }
  } else {
    sub.box(dx0,dx1,y0,y1,dz0,dz0+t,c,3); sub.box(dx0,dx1,y0,y1,dz1-t,dz1,c,3); sub.box(dx0,dx0+t,y0,y1,dz0,dz1,c,3); sub.box(dx1-t,dx1,y0,y1,dz0,dz1,c,3);
  }
  [[3,3],[23,32],[28,12],[28,10]].forEach(([cc,rr])=>sub.box(cc-0.8,cc-0.2,-1.3,0.0,rr-0.8,rr-0.2,[0.85,0.68,0.35],3));
})();
sub.box(9,13,-1.2,-0.9,1,2,[0.25,0.80,0.78],3);              // Room 6 Spa Drain along row 2, Z=-1
sub.box(9.2,12.8,-2.0,-0.05,1.2,5.8,[0.25,0.62,0.66],3);     // Aquarium tanks to Z=-2
(function(){const ap=(D.canon&&D.canon.polylines&&D.canon.polylines.PL_AXL_SECRET_PASSAGE||{}).points;
  if(ap&&ap.length>1){ for(let i=1;i<ap.length;i++){ const a=ap[i-1], b=ap[i];
      sub.box(Math.min(a[0],b[0])-0.8,Math.max(a[0],b[0])-0.2,-1.3,-0.8,Math.min(a[1],b[1])-0.8,Math.max(a[1],b[1])-0.2,[0.70,0.46,0.24],3); } }
  else if(E.LINK_AXL_SECRET_PASSAGE) subBox(E.LINK_AXL_SECRET_PASSAGE,-1.3,-0.8,[0.70,0.46,0.24],0.6);})();
(function(){const w=E.ANCHOR_NEBULOUS_WAFER; const [x0,x1,z0,z1]=footprint(w); sub.box(x0+0.5,x1-0.5,-1.6,-0.6,z0+0.5,z1-0.5,[0.70,0.30,0.30],3);})();
(function(){const B=UG.LINK_BASEMENT_STRATUM||{cols:[3,28],rows:[2,34]}; sub.box(B.cols[0],B.cols[1],-2.0,-1.92,B.rows[0]-1,B.rows[1],[0.24,0.28,0.36],3);})();
// Pass 3 locked canon: Tuttle's 4x4 under-deck boiler bay under the old (3,3), Z -1/-2, plus riser duct up to the hatch at the datum parcel
(function(){const T=D.canon&&D.canon.tuttle; if(!T) return; const b=T.boiler_bay;
  const bx0=b.cols[0]-1, bx1=b.cols[1], bz0=b.rows[0]-1, bz1=b.rows[1];
  sub.box(bx0+0.1,bx1-0.1,-1.95,-1.0,bz0+0.1,bz1-0.1,[0.46,0.36,0.26],3);          // boiler bay walls/floor block
  sub.box(bx0+0.3,bx1-0.3,-1.0,-0.92,bz0+0.3,bz1-0.3,[0.62,0.50,0.36],3);          // bay ceiling slab
  sub.box(bx0+1.5,bx0+2.5,-1.9,-1.1,bz0+1.5,bz0+2.5,[0.78,0.22,0.20],3);          // boiler + central red valve
})();
(function(){const h=E.ANCHOR_HOTEL_INTAGLIO; const cx=(h.cols[0]-1+h.cols[1])/2, cz=(h.rows[0]-1+h.rows[1])/2;
  // Seam lock 3.3: Recursive Pool drop shaft confined to Intaglio's courtyard core cols 15-16, rows 19-22 (Z 0 -> -2)
  sub.box(14.0,16.0,-2.0,-0.02,18.0,22.0,[0.20,0.42,0.62],3);
  sub.disc(cx,-0.005,cz,1.4,[0.30,0.58,0.78],3,28);   // pool basin at Z 0 (courtyard)
  void cz;
  // Seam lock: query ALL placed entities with z_min < 0 (anchors + links), skipping pod zones and the duct box (ducts come from the polyline)
  const drawnUG=new Set(['ANCHOR_CLOSETS','ANCHOR_AQUARIUM_SPA','ANCHOR_NEBULOUS_WAFER','ANCHOR_HOTEL_INTAGLIO','LINK_TUTTLE_DUCTS','LINK_AXL_SECRET_PASSAGE','LINK_BASEMENT_STRATUM']);
  window.__fsvUnderground = [];
  D.entities.filter(e=>e.cols && e.z_min<0 && !/^zone_/.test(e.category)).forEach(e=>{
    window.__fsvUnderground.push(e.id);
    if(drawnUG.has(e.id)) return;
    const [ux0,ux1,uz0,uz1]=footprint(e);
    sub.box(ux0+0.1,ux1-0.1,Math.max(e.z_min,-2),Math.min(e.z_max,-0.05),uz0+0.1,uz1-0.1,[0.45,0.50,0.62],3);
  });
  sub.box(27.2,28.8,-2.0,-1.0,9.2,10.8,[0.50,0.42,0.60],3);   // MAXX vault seam Z=-2
})();

/* ======================= street graph ======================= */
const nodes=[]; const nidx={};
for(let r=1;r<=ROWS;r++)for(let c=1;c<=COLS;c++){ if(walk(c,r)){ nidx[c+','+r]=nodes.length; nodes.push({c,r,x:c-0.5,z:r-0.5}); } }
function nbrs(n){const out=[];[[1,0],[-1,0],[0,1],[0,-1]].forEach(([dc,dr])=>{const k=(n.c+dc)+','+(n.r+dr); if(k in nidx) out.push(nodes[nidx[k]]);});return out;}
function nearestNode(x,z){let best=null,bd=1e9;nodes.forEach(n=>{const d=(n.x-x)**2+(n.z-z)**2;if(d<bd){bd=d;best=n;}});return best;}
function bfs(a,b){
  const prev=new Map(); const q=[a]; prev.set(a,null);
  while(q.length){const n=q.shift(); if(n===b) break; for(const m of nbrs(n)){ if(!prev.has(m)){prev.set(m,n); q.push(m);} } }
  if(!prev.has(b)) return [a];
  const path=[]; let n=b; while(n){path.push(n); n=prev.get(n);} return path.reverse();
}
function landingFor(e){
  const cx=(e.cols[0]+e.cols[1])/2-0.5, cz=(e.rows[0]+e.rows[1])/2-0.5;
  let best=null,bd=1e9;
  nodes.forEach(n=>{
    const dx=Math.max(e.cols[0]-1-n.x, 0, n.x-e.cols[1]), dz=Math.max(e.rows[0]-1-n.z, 0, n.z-e.rows[1]);
    const edge=Math.hypot(dx,dz); if(edge<0.2) return;
    const want=(e.id==='ANCHOR_HOTEL_INTAGLIO')?4.0:2.0;   // Pass 3: arrive ~4 squares out so the full facade frames
    const d=Math.abs(edge-want)*2.5 + Math.hypot(n.x-cx,n.z-cz)*0.25;
    if(d<bd){bd=d;best=n;}
  });
  if(e.id==='ANCHOR_HOTEL_INTAGLIO' && best){
    // Pass 3: prefer a spot square-on to a facade (in front of the footprint on one axis) with a clear sightline to the facade
    const fx0=e.cols[0]-1, fx1=e.cols[1], fz0=e.rows[0]-1, fz1=e.rows[1];
    const clear=(n)=>{ // sample along the line from node to the nearest facade point
      const tx=clamp(n.x,fx0,fx1), tz=clamp(n.z,fz0,fz1);
      for(let t=0.08;t<0.97;t+=0.06){ const x=lerp(n.x,tx,t), z=lerp(n.z,tz,t); const cc=Math.floor(x)+1, rr=Math.floor(z)+1;
        if(occ[rr] && occ[rr][cc] && occ[rr][cc]!==e.id) return false; }
      return true; };
    let b2=null,bd2=1e9;
    nodes.forEach(n=>{
      const dx=Math.max(fx0-n.x, 0, n.x-fx1), dz=Math.max(fz0-n.z, 0, n.z-fz1);
      const edge=Math.hypot(dx,dz); if(edge<0.2) return;
      const frontal=(dx<0.01)||(dz<0.01);
      // the short facades (north row 24 / south row 17, 6 wide) fit fully in frame from ~4 squares; the long east/west sides (8) do not
      const shortSide = frontal && dx<0.01;
      const d=Math.abs(edge-(shortSide?5.0:4.0))*2.5 + Math.hypot(n.x-cx,n.z-cz)*0.25 + (frontal?0:6) + (clear(n)?0:8) + (shortSide?0:5);
      if(d<bd2){bd2=d;b2=n;}
    });
    if(b2) best=b2;
  }
  return {node:best, look:[cx, Math.min(e._top||2,3)*0.55, cz]};
}

/* ======================= texture ======================= */
const tex=gl.createTexture();
gl.bindTexture(gl.TEXTURE_2D,tex);
gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,1,1,0,gl.RGB,gl.UNSIGNED_BYTE,new Uint8Array([230,220,190]));
gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
const img=new Image();
img.onload=()=>{gl.bindTexture(gl.TEXTURE_2D,tex);gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,img);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  window.__fsvTexLoaded=true;};
img.onerror=()=>{ if(img.src.indexOf('data:')!==0) img.src=D.ground_image_embedded; else window.__fsvErrors.push('ground texture failed'); };
img.src = (location.protocol==='file:') ? D.ground_image_embedded : D.ground_image;
/* Pass 1: field patchwork tile (repeat, 4 blocks) + open-ground mask. Missing files just leave the plain map. */
const FU_FIELD={uField:gl.getUniformLocation(prog,'uField'), uFieldMask:gl.getUniformLocation(prog,'uFieldMask'), uFieldOn:gl.getUniformLocation(prog,'uFieldOn')};
const fieldTex=gl.createTexture(), fieldMaskTex=gl.createTexture();
let fieldReady={tile:false, mask:false};
window.__fsvField={loaded:false, tile:false, mask:false};
[fieldTex, fieldMaskTex].forEach(t=>{ gl.bindTexture(gl.TEXTURE_2D,t); gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,1,1,0,gl.RGB,gl.UNSIGNED_BYTE,new Uint8Array([0,0,0])); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR); });
function loadFieldImg(texture, url, embedded, repeat, key){
  const put=(im)=>{ try{ gl.bindTexture(gl.TEXTURE_2D,texture); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,im);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      const w=repeat?gl.REPEAT:gl.CLAMP_TO_EDGE; gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,w); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,w);
      fieldReady[key]=true; }catch(_){ fieldReady[key]=false; }
    window.__fsvField.tile=fieldReady.tile; window.__fsvField.mask=fieldReady.mask; window.__fsvField.loaded=fieldReady.tile&&fieldReady.mask; };
  const emb=()=>{ if(!embedded) return; const i2=new Image(); i2.onload=()=>put(i2); i2.src=embedded; };
  if(location.protocol==='file:' && embedded){ emb(); return; }
  const im=new Image(); im.onload=()=>put(im); im.onerror=emb; im.src=url;
}
if(D.field){ loadFieldImg(fieldTex, D.field.tile, D.field.tile_embedded, true, 'tile'); loadFieldImg(fieldMaskTex, D.field.mask, D.field.mask_embedded, false, 'mask'); }

const GM={ground:ground.upload(),slab:slab.upload(),outer:outer.upload(),under:under.upload(),bld:bld.upload(),roofs:roofs.upload(),roads:roads.upload(),lamps:lamps.upload(),sub:sub.upload()};

/* ======================= camera state ======================= */
const HOME = {target:[15,0,20], dist:56, yaw:0.0, pitch:-58*DEG};
const cam = { mode:'aerial', target:HOME.target.slice(), dist:HOME.dist, yaw:HOME.yaw, pitch:HOME.pitch,
  pos:[15,1.65,20], syaw:0, spitch:0, fov:42*DEG };
let savedAerial=null;
// Aerial: yaw 0 puts the eye SOUTH of the target (small Z) looking north, so the South-Up sheet reads south-at-bottom, north-at-top.
function aerialEye(){
  return [cam.target[0] + cam.dist*Math.cos(cam.pitch)*Math.sin(cam.yaw),
          cam.target[1] - cam.dist*Math.sin(cam.pitch),
          cam.target[2] - cam.dist*Math.cos(cam.pitch)*Math.cos(cam.yaw)];
}
function captureAerial(){ return {eye:aerialEye(), target:cam.target.slice(), fov:42*DEG, up:[0,1,0]}; }
function streetTarget(){return [cam.pos[0]+Math.sin(cam.syaw)*Math.cos(cam.spitch), cam.pos[1]+Math.sin(cam.spitch), cam.pos[2]+Math.cos(cam.syaw)*Math.cos(cam.spitch)];}
function captureStreet(){ return {eye:cam.pos.slice(), target:streetTarget(), fov:cam.fov||62*DEG, up:[0,1,0]}; }

let view = captureAerial();
let anim=null;
let streetBlend=0;
let xray=0, xrayTarget=0;
let bob=0, walkPhase=0;
let glide=null;
let tour=null;
let pendingTour=null, pendingLand=null;

function startTransition(toStreet, land){
  const from = {eye:view.eye.slice(), target:view.target.slice(), fov:view.fov, up:view.up.slice()};
  let to;
  if(toStreet){
    if(land){ cam.pos=[land.node.x,1.65,land.node.z];
      const L=land.look; cam.syaw=Math.atan2(L[0]-cam.pos[0], L[2]-cam.pos[2]);
      cam.spitch=clamp(Math.atan2(L[1]-1.65, Math.max(0.5,Math.hypot(L[0]-cam.pos[0],L[2]-cam.pos[2])))*0.5,-20*DEG,20*DEG); }
    cam.fov=62*DEG; to=captureStreet();
  } else { to=captureAerial(); }
  anim={t:0, dur:2.6, from, to, toStreet, focus:(toStreet&&land&&land.look)?land.look.slice():null};
  cam.mode='transition'; glide=null;
}
function diveTo(e){
  if(e) audioZone(e.id);
  if(cam.mode==='transition') return;
  if(cam.mode==='aerial') savedAerial={target:cam.target.slice(),dist:cam.dist,yaw:cam.yaw,pitch:cam.pitch};
  let land;
  if(e){ land=landingFor(e.host||e); }
  else { const n=nearestNode(cam.target[0],cam.target[2]); land={node:n, look:[n.x,1.65,n.z+5]}; }
  startTransition(true, land);
  toast(e? 'Diving to '+e.name : 'Diving to street level');
}
function pullBack(){
  if(cam.mode==='transition'||cam.mode==='aerial') return;
  stopTour();
  if(savedAerial){ Object.assign(cam,savedAerial); } else { Object.assign(cam,{target:HOME.target.slice(),dist:HOME.dist,yaw:HOME.yaw,pitch:HOME.pitch}); }
  cam.target=[cam.pos[0],0,cam.pos[2]]; // pull back above where you stand
  startTransition(false);
  toast('Pulling back to aerial');
}

/* ======================= UI ======================= */
const $=id=>document.getElementById(id);
const JUMP=[['Hotel Intaglio','ANCHOR_HOTEL_INTAGLIO'],['Nebulous Wafer','ANCHOR_NEBULOUS_WAFER'],['Levendredi! Art Gallery','ANCHOR_LEVENDREDI_GALLERY'],['Solar Station','ANCHOR_SOLAR_STATION'],['Room 0 / Le Sortie','ANCHOR_ROOM_0'],['General Store Shatnerz','ANCHOR_SHATNERZ'],['Travellers Motel','ANCHOR_TRAVELLERS_MOTEL'],['Mount Falbo','ANCHOR_MOUNT_FALBO']];
JUMP.forEach(([label,id])=>{ if(!E[id]) return; const b=document.createElement('button');b.className='chip';b.textContent=label;
  b.onclick=()=>{ if(cam.mode==='street'||cam.mode==='tour'){ stopTour(); goToStreet(E[id]); } else if(cam.mode==='aerial') diveTo(E[id]); }; $('jump').appendChild(b);});
$('diveBtn').onclick=()=>{ if(cam.mode==='street'||cam.mode==='tour') pullBack(); else if(cam.mode==='aerial') diveTo(null); };
$('xrayBtn').onclick=()=>{ xrayTarget = xrayTarget>0.5?0:1; $('xrayBtn').classList.toggle('on',xrayTarget>0.5); toast(xrayTarget>0.5?'Sub-deck X-ray: Z −1 / −2 revealed':'Sub-deck X-ray off'); };
$('tourBtn').onclick=()=>{ if(tour) stopTour(); else startTour(); };
$('close').onclick=()=>$('drawer').classList.remove('open');
let toastT=null; function toast(s){const t=$('toast');t.textContent=s;t.style.opacity=1;clearTimeout(toastT);toastT=setTimeout(()=>t.style.opacity=0,2400);}

/* ======================= input ======================= */
let dragging=false, lastX=0, lastY=0, moved=0, lastClick=0;
const townPointers=new Map();
let pinch0=0, pinchDist0=56, pinchFov0=62*DEG;
function townPinchSpan(){ const pts=[...townPointers.values()]; if(pts.length<2) return 0; return Math.hypot(pts[0].x-pts[1].x, pts[0].y-pts[1].y); }
canvas.addEventListener('pointerdown',e=>{ if(globeBusy()) return; townPointers.set(e.pointerId,{x:e.clientX,y:e.clientY}); dragging=true;moved=0;lastX=e.clientX;lastY=e.clientY;canvas.classList.add('drag');try{canvas.setPointerCapture(e.pointerId);}catch(_){}
  if(townPointers.size===2){ pinch0=townPinchSpan(); pinchDist0=cam.dist; pinchFov0=cam.fov; }});
canvas.addEventListener('pointermove',e=>{ if(globeBusy()) return; if(townPointers.has(e.pointerId)) townPointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
  if(townPointers.size>=2){ const span=townPinchSpan(); if(pinch0>0){ const ratio=pinch0/Math.max(span,1);
      if(cam.mode==='aerial') cam.dist=clamp(pinchDist0*ratio,12,120);
      else if(cam.mode==='street') cam.fov=clamp(pinchFov0*ratio,40*DEG,78*DEG); } return; }
  if(!dragging){hover(e);return;} const dx=e.clientX-lastX, dy=e.clientY-lastY; moved+=Math.abs(dx)+Math.abs(dy); lastX=e.clientX; lastY=e.clientY;
  if(cam.mode==='aerial'){
    if(e.shiftKey || e.buttons===2){ // pan
      const k=cam.dist*0.0016; cam.target[0]-=dx*k*Math.cos(cam.yaw)+dy*k*Math.sin(cam.yaw); cam.target[2]-=dx*k*Math.sin(cam.yaw)-dy*k*Math.cos(cam.yaw);
      cam.target[0]=clamp(cam.target[0],-5,35); cam.target[2]=clamp(cam.target[2],-5,45);
    } else { cam.yaw-=dx*0.006; cam.pitch=clamp(cam.pitch+dy*0.005,-88*DEG,-15*DEG); }
  }
  else if(cam.mode==='street'){ cam.syaw-=dx*0.005; cam.spitch=clamp(cam.spitch-dy*0.004,-70*DEG,70*DEG); }
});
function endTownPointer(e){ townPointers.delete(e.pointerId); if(townPointers.size<2) pinch0=0; if(townPointers.size===0){ dragging=false; canvas.classList.remove('drag'); if(moved<6){ handleClick(e); } } }
canvas.addEventListener('pointerup',endTownPointer);
canvas.addEventListener('pointercancel',endTownPointer);
canvas.addEventListener('contextmenu',e=>e.preventDefault());
canvas.addEventListener('wheel',e=>{e.preventDefault(); if(globeBusy()) return; if(cam.mode==='aerial'){ cam.dist=clamp(cam.dist*Math.exp(e.deltaY*0.0012),12,120);} },{passive:false});
const keys={};
window.addEventListener('keydown',e=>{ if(globeBusy()) return; keys[e.key.toLowerCase()]=true; if(['arrowup','arrowdown','arrowleft','arrowright',' '].includes(e.key.toLowerCase())) e.preventDefault();
  if(e.key==='Escape'){ $('drawer').classList.remove('open'); }
  if(e.key.toLowerCase()==='x') $('xrayBtn').click();
});
window.addEventListener('keyup',e=>{ keys[e.key.toLowerCase()]=false; });

/* picking */
let VP=new Float32Array(16);
function invert(m){const inv=new Float32Array(16);
  inv[0]=m[5]*m[10]*m[15]-m[5]*m[11]*m[14]-m[9]*m[6]*m[15]+m[9]*m[7]*m[14]+m[13]*m[6]*m[11]-m[13]*m[7]*m[10];
  inv[4]=-m[4]*m[10]*m[15]+m[4]*m[11]*m[14]+m[8]*m[6]*m[15]-m[8]*m[7]*m[14]-m[12]*m[6]*m[11]+m[12]*m[7]*m[10];
  inv[8]=m[4]*m[9]*m[15]-m[4]*m[11]*m[13]-m[8]*m[5]*m[15]+m[8]*m[7]*m[13]+m[12]*m[5]*m[11]-m[12]*m[7]*m[9];
  inv[12]=-m[4]*m[9]*m[14]+m[4]*m[10]*m[13]+m[8]*m[5]*m[14]-m[8]*m[6]*m[13]-m[12]*m[5]*m[10]+m[12]*m[6]*m[9];
  inv[1]=-m[1]*m[10]*m[15]+m[1]*m[11]*m[14]+m[9]*m[2]*m[15]-m[9]*m[3]*m[14]-m[13]*m[2]*m[11]+m[13]*m[3]*m[10];
  inv[5]=m[0]*m[10]*m[15]-m[0]*m[11]*m[14]-m[8]*m[2]*m[15]+m[8]*m[3]*m[14]+m[12]*m[2]*m[11]-m[12]*m[3]*m[10];
  inv[9]=-m[0]*m[9]*m[15]+m[0]*m[11]*m[13]+m[8]*m[1]*m[15]-m[8]*m[3]*m[13]-m[12]*m[1]*m[11]+m[12]*m[3]*m[9];
  inv[13]=m[0]*m[9]*m[14]-m[0]*m[10]*m[13]-m[8]*m[1]*m[14]+m[8]*m[2]*m[13]+m[12]*m[1]*m[10]-m[12]*m[2]*m[9];
  inv[2]=m[1]*m[6]*m[15]-m[1]*m[7]*m[14]-m[5]*m[2]*m[15]+m[5]*m[3]*m[14]+m[13]*m[2]*m[7]-m[13]*m[3]*m[6];
  inv[6]=-m[0]*m[6]*m[15]+m[0]*m[7]*m[14]+m[4]*m[2]*m[15]-m[4]*m[3]*m[14]-m[12]*m[2]*m[7]+m[12]*m[3]*m[6];
  inv[10]=m[0]*m[5]*m[15]-m[0]*m[7]*m[13]-m[4]*m[1]*m[15]+m[4]*m[3]*m[13]+m[12]*m[1]*m[7]-m[12]*m[3]*m[5];
  inv[14]=-m[0]*m[5]*m[14]+m[0]*m[6]*m[13]+m[4]*m[1]*m[14]-m[4]*m[2]*m[13]-m[12]*m[1]*m[6]+m[12]*m[2]*m[5];
  inv[3]=-m[1]*m[6]*m[11]+m[1]*m[7]*m[10]+m[5]*m[2]*m[11]-m[5]*m[3]*m[10]-m[9]*m[2]*m[7]+m[9]*m[3]*m[6];
  inv[7]=m[0]*m[6]*m[11]-m[0]*m[7]*m[10]-m[4]*m[2]*m[11]+m[4]*m[3]*m[10]+m[8]*m[2]*m[7]-m[8]*m[3]*m[6];
  inv[11]=-m[0]*m[5]*m[11]+m[0]*m[7]*m[9]+m[4]*m[1]*m[11]-m[4]*m[3]*m[9]-m[8]*m[1]*m[7]+m[8]*m[3]*m[5];
  inv[15]=m[0]*m[5]*m[10]-m[0]*m[6]*m[9]-m[4]*m[1]*m[10]+m[4]*m[2]*m[9]+m[8]*m[1]*m[6]-m[8]*m[2]*m[5];
  let det=m[0]*inv[0]+m[1]*inv[4]+m[2]*inv[8]+m[3]*inv[12]; if(!det) return null; det=1/det; for(let i=0;i<16;i++) inv[i]*=det; return inv;}
function screenRay(px,py){
  const r=canvas.getBoundingClientRect(); const x=((px-r.left)/r.width)*2-1, y=1-((py-r.top)/r.height)*2;
  const inv=invert(VP); if(!inv) return null;
  const a=M4.apply(inv,[x,y,-1,1]), b=M4.apply(inv,[x,y,1,1]);
  const p0=[a[0]/a[3],a[1]/a[3],a[2]/a[3]], p1=[b[0]/b[3],b[1]/b[3],b[2]/b[3]];
  return {o:p0,d:vnorm([p1[0]-p0[0],p1[1]-p0[1],p1[2]-p0[2]])};
}
function rayBox(o,d,b){let t0=-1e9,t1=1e9;
  for(let k=0;k<3;k++){const lo=b[k*2],hi=b[k*2+1]; if(Math.abs(d[k])<1e-9){ if(o[k]<lo||o[k]>hi) return null; } else { let a=(lo-o[k])/d[k], c=(hi-o[k])/d[k]; if(a>c){const t=a;a=c;c=t;} t0=Math.max(t0,a); t1=Math.min(t1,c); if(t0>t1) return null; }}
  return t0>0?t0:(t1>0?t1:null);}
function pickEntity(px,py){const ray=screenRay(px,py); if(!ray) return null; let best=null,bt=1e9;
  // denizens first (small markers), then anchors
  pickables.forEach(e=>{(e._boxes||[]).forEach(b=>{const t=rayBox(ray.o,ray.d,b); if(t!=null&&t<bt){bt=t;best=e;}});});
  let g=null; if(Math.abs(ray.d[1])>1e-6){const t=-ray.o[1]/ray.d[1]; if(t>0 && t<bt){ g=[ray.o[0]+ray.d[0]*t, ray.o[2]+ray.d[2]*t]; }}
  return {entity:best, ground:g};}

let hovered=null;
function hover(e){ if(cam.mode==='transition') return; const p=pickEntity(e.clientX,e.clientY); hovered=p?p.entity:null;
  let wp = (cam.mode==='street') ? pickWaypoint(e.clientX,e.clientY) : null;
  canvas.style.cursor=(hovered||wp)?'pointer':'grab'; }

function handleClick(e){
  if(globeBusy() || cam.mode==='transition') return;
  { const pp=pickPortal(e.clientX,e.clientY); if(pp){ openPortal(pp); return; } }
  const now=performance.now(); const dbl = now-lastClick<320; lastClick=now;
  if(cam.mode==='aerial'){
    const p=pickEntity(e.clientX,e.clientY);
    if(p&&p.entity){ openDrawer(p.entity); if(dbl) diveTo(p.entity); return; }
    if(dbl && p && p.ground){ const c=Math.floor(p.ground[0])+1, r=Math.floor(p.ground[1])+1; if(walk(c,r)){ pendingLand=nodes[nidx[c+','+r]]; diveTo(null);} }
    return;
  }
  if(cam.mode==='street'||cam.mode==='tour'){
    const hit=pickWaypoint(e.clientX,e.clientY);
    if(hit){ if(cam.mode==='tour') stopTour(); glideTo(hit); return; }
    const p=pickEntity(e.clientX,e.clientY);
    if(p&&p.entity){ openDrawer(p.entity); return; }
    if(p&&p.ground){ const c=Math.floor(p.ground[0])+1, r=Math.floor(p.ground[1])+1; if(walk(c,r)){ if(cam.mode==='tour') stopTour(); glideTo(nodes[nidx[c+','+r]]); } }
  }
}

/* waypoints */
let waypoints=[];
function computeWaypoints(){
  waypoints=[]; if(cam.mode!=='street') return;
  const cand=nodes.filter(n=>{const d=Math.hypot(n.x-cam.pos[0],n.z-cam.pos[2]); return d>1.2 && d<6.5;});
  cand.sort((a,b)=>Math.hypot(a.x-cam.pos[0],a.z-cam.pos[2])-Math.hypot(b.x-cam.pos[0],b.z-cam.pos[2]));
  const chosen=[];
  for(const n of cand){ if(chosen.every(m=>Math.hypot(m.x-n.x,m.z-n.z)>1.9)) chosen.push(n); if(chosen.length>=9) break; }
  waypoints=chosen;
}
function project(p){const c=M4.apply(VP,[p[0],p[1],p[2],1]); if(c[3]<=0) return null; return [(c[0]/c[3]*0.5+0.5)*canvas.clientWidth, (1-(c[1]/c[3]*0.5+0.5))*canvas.clientHeight, c[3]];}
function pickWaypoint(px,py){const r=canvas.getBoundingClientRect(); let best=null,bd=34;
  waypoints.forEach(n=>{const s=project([n.x,0.05,n.z]); if(!s) return; const d=Math.hypot(s[0]-(px-r.left), s[1]-(py-r.top)); if(d<bd){bd=d;best=n;}});
  return best;}
let wpGPU=null;
function rebuildWaypoints(){
  const m=new Mesh();
  waypoints.forEach(n=>{ m.disc(n.x,0.05,n.z,0.46,[1.0,0.70,0.25],5,24,0.32); m.disc(n.x,0.045,n.z,0.15,[1.0,0.90,0.62],5,18,0.0);
    // floating chevron above the ring, pointing along travel direction (away from camera)
  });
  waypoints.forEach(n=>{ const dx=n.x-cam.pos[0], dz=n.z-cam.pos[2]; const L=Math.hypot(dx,dz)||1; const fx=dx/L, fz=dz/L; const rx=-fz, rz=fx;
    const tip=[n.x+fx*0.42,0.55,n.z+fz*0.42], a=[n.x-fx*0.25+rx*0.34,0.95,n.z-fz*0.25+rz*0.34], b=[n.x-fx*0.25-rx*0.34,0.95,n.z-fz*0.25-rz*0.34];
    const a2=[n.x-fx*0.05+rx*0.34,0.95,n.z-fz*0.05+rz*0.34], b2=[n.x-fx*0.05-rx*0.34,0.95,n.z-fz*0.05-rz*0.34];
    m.tri(a,tip,a2,[1.0,0.78,0.36],5); m.tri(a2,tip,a,[1.0,0.78,0.36],5);
    m.tri(tip,b,b2,[1.0,0.78,0.36],5); m.tri(b2,b,tip,[1.0,0.78,0.36],5);
    const t2=[tip[0]-fx*0.0,0.55,tip[2]];
  });
  wpGPU=m.upload();
}

function pathLen(pts){let len=0; for(let i=1;i<pts.length;i++) len+=Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1]); return len;}
function glideTo(n){
  const start=nearestNode(cam.pos[0],cam.pos[2]);
  const path=bfs(start,n);
  const pts=[[cam.pos[0],cam.pos[2]]].concat(path.map(p=>[p.x,p.z]));
  const len=pathLen(pts);
  if(len<0.05) return;
  glide={pts,len,dur:clamp(len*0.32,0.7,3.2),t:0};
}
function pathPoint(pts,s){ let acc=0; for(let i=1;i<pts.length;i++){const seg=Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1]); if(acc+seg>=s||i===pts.length-1){const t=seg>0?clamp((s-acc)/seg,0,1):0; return [lerp(pts[i-1][0],pts[i][0],t), lerp(pts[i-1][1],pts[i][1],t), Math.atan2(pts[i][0]-pts[i-1][0], pts[i][1]-pts[i-1][1])];} acc+=seg;} return [pts[0][0],pts[0][1],cam.syaw]; }
function goToStreet(e){ if(e) audioZone(e.id); const land=landingFor(e.host||e); const start=nearestNode(cam.pos[0],cam.pos[2]); const path=bfs(start,land.node);
  const pts=[[cam.pos[0],cam.pos[2]]].concat(path.map(p=>[p.x,p.z])); const len=pathLen(pts);
  if(len<0.05){ const L=land.look; cam.syaw=Math.atan2(L[0]-cam.pos[0],L[2]-cam.pos[2]); return; }
  glide={pts,len,dur:clamp(len*0.22,0.8,7),t:0, faceEnd:land.look}; toast('Gliding to '+e.name); }

/* guided tour */
const TOUR=['ANCHOR_ROOM_0','ANCHOR_KITCHENER_HQ','ANCHOR_HOTEL_INTAGLIO','ANCHOR_LEVENDREDI_GALLERY','ANCHOR_SOLAR_STATION','ANCHOR_NEBULOUS_WAFER'];
function startTour(){
  const begin=()=>{
    const stops=TOUR.map(id=>landingFor(E[id]));
    let pts=[[cam.pos[0],cam.pos[2]]]; let marks=[];
    let cur=nearestNode(cam.pos[0],cam.pos[2]);
    stops.forEach(st=>{ const path=bfs(cur,st.node); path.slice(1).forEach(p=>pts.push([p.x,p.z])); cur=st.node; marks.push({idx:pts.length-1, look:st.look}); });
    const cum=[0]; for(let i=1;i<pts.length;i++) cum.push(cum[i-1]+Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1]));
    tour={pts,cum,s:0,speed:2.8,marks,pause:1.5,nextMark:1};
    cam.mode='tour'; glide=null; $('tourBtn').classList.add('on'); $('tourBtn').textContent='■ Stop Tour';
    toast('Guided tour: Room 0 → Kitchener HQ → Hotel Intaglio → Levendredi! → Solar Station → Nebulous Wafer');
  };
  if(cam.mode==='aerial'){ diveTo(E.ANCHOR_ROOM_0); pendingTour=begin; }
  else if(cam.mode==='street') begin();
}
function stopTour(){ if(!tour) return; tour=null; if(cam.mode==='tour') cam.mode='street'; $('tourBtn').classList.remove('on'); $('tourBtn').textContent='▶ Guided Tour'; computeWaypoints(); }

/* free walk */
function walkableAt(x,z){const m=0.18; for(const [dx,dz] of [[0,0],[m,0],[-m,0],[0,m],[0,-m]]){const cc=Math.floor(x+dx)+1, rr=Math.floor(z+dz)+1; if(!walk(cc,rr)) return false;} return true;}
function freeWalk(dt){
  if(cam.mode!=='street') return;
  let f=0, s=0;
  if(keys['w']||keys['arrowup']) f+=1; if(keys['s']||keys['arrowdown']) f-=1;
  if(keys['a']) s-=1; if(keys['d']) s+=1;
  if(keys['arrowleft']) cam.syaw+=1.6*dt; if(keys['arrowright']) cam.syaw-=1.6*dt;
  if(!f && !s) { bob*=0.85; return; }
  glide=null;
  const sp=3.2*dt; const fx=Math.sin(cam.syaw), fz=Math.cos(cam.syaw);
  const dx=(fx*f - Math.cos(cam.syaw)*s)*sp, dz=(fz*f + Math.sin(cam.syaw)*s)*sp;   // A is left, D is right
  const nx=cam.pos[0]+dx, nz=cam.pos[2]+dz;
  if(walkableAt(nx,cam.pos[2])) cam.pos[0]=nx;
  if(walkableAt(cam.pos[0],nz)) cam.pos[2]=nz;
  walkPhase+=dt*9; bob=Math.sin(walkPhase)*0.045;
}

/* ======================= drawer ======================= */
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));}
function openDrawer(e){
  const b=$('drawerBody'); let h='';
  h+='<h2>'+esc(e.name)+'</h2><div class="sub">'+esc(e.id)+' · '+esc(e.category)+' · '+esc(e.pod)+' · '+esc(e.status)+'</div>';
  h+=plaqueHTML(e.id);
  if(e.id==='ANCHOR_ROOM_0') h+=plaqueHTML('ROOM_0_LE_SORTIE');
  h+='<table><tr><td>cols</td><td>'+esc(e.grid_x_range)+'</td></tr><tr><td>rows</td><td>'+esc(e.grid_y_range)+'</td></tr><tr><td>Z</td><td>'+e.z_min+' .. '+(e.z_max>=0?'+':'')+e.z_max+'</td></tr><tr><td>note</td><td>'+esc(e.note)+'</td></tr><tr><td>source</td><td>'+esc(e.source_file)+'</td></tr></table>';
  if(e.host) h+='<div class="sub">Parcel sits inside '+esc(e.host.name)+'</div>';
  if(e.cols) h+='<button class="btn primary" id="goHere">'+(cam.mode==='aerial'?'▼ Dive to this spot':'⇢ Glide here')+'</button>';
  PORTALS.filter(p=>p.anchor===e.id).forEach(p=>{ h+='<div class="portalCard'+(p.style==='lobby'?' lobby':'')+'"><div class="sub">'+esc(p.where)+'</div>'+plaqueHTML(p.plaque)+'<a class="portalBtn" href="'+esc(portalHref(p.url))+'">'+esc(String(p.button||'').replace(/\s*↗\s*/g,' '))+'</a><div class="sub portalLbl">'+esc(p.label)+' · '+esc(p.piece)+'</div></div>'; });
  if(FACADES[e.id]){ const f=DL.facades[e.id]||{}; h+='<h3>UV FACADE SLOT</h3><div class="sub">'+(f.textured? 'UV-mapped walls live: '+esc((f.walls||[]).join(', ')) : 'assets/facades/'+esc(e.id)+'/ — empty slot, showing daylight shaded block until art drops in')+'</div>'; }
  if(e.interior){ h+='<h3>STRUCTURE INTERIOR · CONCEPT VIEWS</h3>'; e.interior.images.forEach(im=>{h+='<a href="'+esc(im.local)+'" target="_blank"><img src="'+esc(im.local)+'" alt="'+esc(im.name)+'"></a><div class="sub">'+esc(im.name)+'</div>';}); }
  if(e.party){ h+='<h3>PARTY ROOM · '+esc(e.party.slug)+'</h3>';
    if(e.party.lofted) h+='<a href="'+esc(e.party.lofted)+'" target="_blank"><img src="'+esc(e.party.lofted)+'" alt="lofted 3D"></a><div class="sub">lofted 3D</div>';
    if(e.party.unfolded) h+='<a href="'+esc(e.party.unfolded)+'" target="_blank"><img src="'+esc(e.party.unfolded)+'" alt="unfolded walls"></a><div class="sub">unfolded walls</div>';
    if(e.party.live) h+='<div><a href="'+esc(e.party.live)+'" target="_blank">room-live notes ↗</a></div>'; }
  if(e.vr){ h+='<h3>HTML VR DEN FILE</h3><div><a href="'+esc(e.vr.href)+'" target="_blank">▶ Enter '+esc(e.vr.slug)+' VR den ↗</a></div>'; }
  if(!e.interior && !e.party && !e.vr){
    const hosted=denizens.filter(d=>d.host===e && (d.party||d.vr));
    if(hosted.length){ h+='<h3>DENIZEN PARCELS INSIDE</h3>'; hosted.forEach(d=>{ h+='<div style="margin:4px 0">'+esc(d.name)+' ('+d.cols[0]+','+d.rows[0]+') — '+(d.party?'<a href="'+esc(d.party.lofted)+'" target="_blank">party room</a> · ':'')+(d.vr?'<a href="'+esc(d.vr.href)+'" target="_blank">VR den</a>':'')+'</div>'; }); }
    else h+='<div class="sub">No matched render on disk for this datum row.</div>';
  }
  b.innerHTML=h; $('drawer').classList.add('open');
  audioZone(e.id);
  b.querySelectorAll('a.portalBtn').forEach(a=>a.addEventListener('click',()=>audioDuck()));
  // Pass 3: hide missing/broken drawer images cleanly (no broken-image icon), plus their caption
  b.querySelectorAll('img').forEach(im=>{ const hide=()=>{ const a=im.closest('a')||im; a.style.display='none'; const cap=a.nextElementSibling; if(cap&&cap.classList.contains('sub')) cap.style.display='none'; };
    im.addEventListener('error',hide); if(im.complete && im.naturalWidth===0 && im.getAttribute('src')) hide(); });
  const g=$('goHere'); if(g) g.onclick=()=>{ if(cam.mode==='aerial') diveTo(e); else if(cam.mode==='street'||cam.mode==='tour'){ stopTour(); goToStreet(e);} };
}

/* ======================= labels ======================= */
const labelsEl=$('labels'); const labelEls=new Map();
const labelEnts = anchors.concat(denizens);
labelEnts.forEach(e=>{const d=document.createElement('div'); d.className='lbl'; d.textContent = e.category==='denizen_parcel'? e.name.replace(' (Liminal)','') : e.name; labelsEl.appendChild(d); labelEls.set(e.id,d);});
const underLabels=[['Tuttle Perimeter Ductwork · Z −1',15.5,-1.1,1.3],['Axl\'s Secret Passage · Z −1',20.5,-1.0,22],['Rose Bowl downstairs · Z −1',6,-1.0,27],['The Deep End tank · Z −2 (cols 4–27, rows 17–23)',15.5,-1.9,20.5],['Room 6 Spa Drain · Z −1',11,-1.0,1.5],['Basement Stratum hard floor · Z −2',22,-2.0,8],['MAXX vault seam · Z −2',28,-1.5,10]];
underLabels.forEach(u=>{const d=document.createElement('div'); d.className='lbl under'; d.textContent=u[0]; d.style.display='none'; labelsEl.appendChild(d); u.push(d);});
function occluded(p, self){
  const o=view.eye; const d=vnorm([p[0]-o[0],p[1]-o[1],p[2]-o[2]]); const dist=Math.hypot(p[0]-o[0],p[1]-o[1],p[2]-o[2]);
  for(const a of anchors){ if(a===self || a===self.host) continue; if(a.id==='ANCHOR_BACK_FORTY') continue;
    for(const b of (a._boxes||[])){ const t=rayBox(o,d,b); if(t!=null && t<dist-0.6) return true; } }
  return false;
}
function rectsOverlap(a,b){return !(a[2]<b[0]||b[2]<a[0]||a[3]<b[1]||b[3]<a[1]);}
function updateLabels(){
  const W=canvas.clientWidth,H=canvas.clientHeight;
  const cands=[];
  labelEnts.forEach(e=>{
    const el=labelEls.get(e.id); const isDen=e.category==='denizen_parcel';
    el.style.display='none';
    if(e._skip || e._underground) return;
    let x=(e.cols[0]+e.cols[1])/2-0.5, z=(e.rows[0]+e.rows[1])/2-0.5, y;
    if(isDen && e.host){ x=e.cols[0]-0.5; z=e.rows[0]-0.5; y=(e._top||1)+0.3; } else y=(e._top||2)+0.5;
    const s=project([x,y,z]);
    if(!s || s[0]<-50 || s[0]>W+50 || s[1]<50 || s[1]>H+20) return;
    if(isDen && streetBlend<0.5 && cam.dist>42) return;
    if(isDen && s[2] > (streetBlend>0.5?16:60)) return;
    if(!isDen && streetBlend>0.5 && s[2]>60) return;
    if(streetBlend>0.5 && occluded([x,y,z], e)) return;
    const pr = isDen ? 2 : (e.category==='anchor_peak'?1:0);
    cands.push({e,el,s,isDen,pr,d:s[2]});
  });
  cands.sort((a,b)=>a.pr-b.pr || a.d-b.d);
  const placedRects=[[0,0,W,58],[0,H-120,460,H],[W-90,H-90,W,H],[W*0.5-110,H-50,W*0.5+110,H]];
  cands.forEach(c=>{
    const w=c.el.textContent.length*7.1+16, h=21;
    // try the anchor point, then nudge upward a few slots to resolve collisions
    for(let k=0;k<4;k++){
      const top=c.s[1]-h-k*(h+4), rct=[c.s[0]-w/2, top, c.s[0]+w/2, top+h];
      if(rct[1]<50) break;
      if(placedRects.some(p=>rectsOverlap(p,rct))) continue;
      placedRects.push(rct);
      c.el.style.display='block'; c.el.style.left=c.s[0]+'px'; c.el.style.top=(top+h)+'px';
      c.el.style.opacity=String(clamp(1.4-c.s[2]/90,0.35,1));
      c.el.className='lbl'+(streetBlend>0.5?' street':'')+(c.e.category==='anchor_peak'?' peak':'')+(c.isDen?' den':'');
      return;
    }
  });
  underLabels.forEach(u=>{const el=u[4]; if(xray<0.4){el.style.display='none';return;} const s=project([u[1],u[2],u[3]]); if(!s){el.style.display='none';return;} el.style.display='block'; el.style.left=s[0]+'px'; el.style.top=s[1]+'px'; el.style.opacity=String(xray);});
}

/* ======================= compass ======================= */
const compass=document.getElementById('compass').getContext('2d');
function drawCompass(){
  const c=compass, S=128; c.clearRect(0,0,S,S);
  let fx, fz;
  if(streetBlend>0.5){ fx=Math.sin(cam.syaw); fz=Math.cos(cam.syaw);} else { fx=view.target[0]-view.eye[0]; fz=view.target[2]-view.eye[2]; }
  const head=Math.atan2(-fx,fz); // screen: +Z north up; X increases to the WEST (col 30), so east is -X
  c.save(); c.translate(S/2,S/2); c.rotate(-head);
  c.strokeStyle='#2a3c5c'; c.lineWidth=2; c.beginPath(); c.arc(0,0,56,0,Math.PI*2); c.stroke();
  c.font='bold 20px monospace'; c.textAlign='center'; c.textBaseline='middle';
  c.fillStyle='#f2b04a'; c.fillText('N',0,-38); c.fillStyle='#9aa7bd'; c.fillText('S',0,38); c.fillText('W',-38,0); c.fillText('E',38,0); // Pass 3: W left, E right on the north-up view
  c.restore();
  c.fillStyle='#ffd58a'; c.beginPath(); c.moveTo(S/2,S/2-12); c.lineTo(S/2-6,S/2+6); c.lineTo(S/2+6,S/2+6); c.fill();
}


/* ======================= DAYLIGHT WORKING FALBONIA RIG (Dec 22, 2026) =======================
   1 UV-mapped anchor facades · 2 under-street X-ray seam · 3 night-side doorway portals
   4 DethPony Web Audio hook · 5 Bartleby short-signage plaques.  Zero dependencies, offline-safe. */
const DL = { facades:{}, facadeLoaded:0, facadeFailed:0, portals:[], plaque:null, audio:{mode:'off', source:null} };

/* ---------- 1. UV facade shader pass ---------- */
const FVS = ['attribute vec3 aPos; attribute vec3 aNormal; attribute vec2 aUV;','uniform mat4 uVP;',
 'varying vec3 vN; varying vec2 vUV; varying float vFog;',
 'void main(){ vN=aNormal; vUV=aUV; vec4 cp=uVP*vec4(aPos,1.0); vFog=cp.w; gl_Position=cp; }'].join('\n');
const FFS = ['precision mediump float;','varying vec3 vN; varying vec2 vUV; varying float vFog;',
 'uniform sampler2D uTex; uniform float uXray; uniform float uStreet;',
 'void main(){',
 '  vec3 t = texture2D(uTex, clamp(vUV,0.0,1.0)).rgb;',
 '  vec3 L = normalize(vec3(-0.45,0.85,-0.35));',            // same sun as the block shader
 '  float diff = max(dot(normalize(vN),L),0.0);',
 '  vec3 sun = mix(vec3(0.74,0.71,0.68), vec3(1.07,1.02,0.93), diff);',   // warm daylight, keeps ink lines crisp
 '  vec3 col = t*sun;',
 '  col += vec3(0.05,0.035,0.015)*diff;',
 '  col = mix(col, col*vec3(1.05,1.0,0.9), uStreet*0.35);',
 '  col *= mix(1.0, 0.62, uXray);',
 '  float fog = smoothstep(55.0,150.0,vFog);',
 '  col = mix(col, vec3(0.74,0.85,0.93), fog);',
 '  gl_FragColor = vec4(col,1.0);',
 '}'].join('\n');
const fprog=gl.createProgram(); gl.attachShader(fprog,sh(gl.VERTEX_SHADER,FVS)); gl.attachShader(fprog,sh(gl.FRAGMENT_SHADER,FFS)); gl.linkProgram(fprog);
if(!gl.getProgramParameter(fprog,gl.LINK_STATUS)) window.__fsvErrors.push('facade program: '+gl.getProgramInfoLog(fprog));
const FA={pos:gl.getAttribLocation(fprog,'aPos'),nor:gl.getAttribLocation(fprog,'aNormal'),uv:gl.getAttribLocation(fprog,'aUV')};
const FU={}; ['uVP','uTex','uXray','uStreet'].forEach(n=>FU[n]=gl.getUniformLocation(fprog,n));
function FMesh(){ this.v=[]; }
FMesh.prototype.quad=function(p0,p1,p2,p3,n,uv){ const q=[p0,p1,p2,p3,p0,p2], u=[uv[0],uv[1],uv[2],uv[3],uv[0],uv[2]];
  q.forEach((p,k)=>this.v.push(p[0],p[1],p[2],n[0],n[1],n[2],u[k][0],u[k][1])); };
FMesh.prototype.upload=function(){ const vb=gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,vb); gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(this.v),gl.STATIC_DRAW); return {vb,n:this.v.length/8}; };

const FACADES=(D.facades&&D.facades.slots)||{};
const facadeDraws=[];   // {tex, gpu, id, wall}
const facadeTex={};     // key -> WebGLTexture (only successfully loaded)
function uploadFacadeTex(img){
  const t=gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D,t);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,img);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  return t;
}
function facadeSource(slot, wall, courtyard){
  // returns {url, embedded} or null; never points at a file the manifest does not list (no 404s)
  const W=slot.walls||{}, EM=slot.embedded||{};
  let key=null;
  if(courtyard && W['courtyard-'+wall]) key='courtyard-'+wall;
  else if(W[wall]) key=wall; else if(W.facade) key='facade';
  else if(courtyard){ const any=Object.keys(W)[0]; key=any||null; }
  if(!key) return null;
  return {key, url:W[key], embedded:EM[key]||null};
}
const facadePending={};
function loadFacade(id, src, done){
  const k=id+'/'+src.key;
  if(facadeTex[k]){ done(facadeTex[k]); return; }
  if(facadePending[k]){ facadePending[k].push(done); return; }
  facadePending[k]=[done];
  const finish=(t)=>{ if(t){facadeTex[k]=t; DL.facadeLoaded++;} else DL.facadeFailed++; const l=facadePending[k]; delete facadePending[k]; l.forEach(f=>f(t)); };
  const isFile=location.protocol==='file:';
  const tryEmbedded=()=>{ if(!src.embedded){ finish(null); return; } const im2=new Image();
    im2.onload=()=>{ try{ finish(uploadFacadeTex(im2)); }catch(_){ finish(null); } }; im2.onerror=()=>finish(null); im2.src=src.embedded; };
  if(isFile && src.embedded){ tryEmbedded(); return; }   // file:// taints texImage2D in most browsers: use the embedded copy
  const im=new Image();
  im.onload=()=>{ try{ finish(uploadFacadeTex(im)); }catch(_){ tryEmbedded(); } };
  im.onerror=()=>tryEmbedded();
  im.src=src.url;
}
// wall quads: u runs left->right as seen from OUTSIDE that wall; v=0 at the top of the image
const UV_WALL=[[0,1],[1,1],[1,0],[0,0]];
const UV_WALL_M=[[1,1],[0,1],[0,0],[1,0]];   // north/south quads run right-to-left as seen from outside, so mirror u
function wallQuad(m, side, x0,x1,y0,y1,z0,z1, off){
  off=off==null?0.025:off;
  if(side==='south') m.quad([x0,y0,z0-off],[x1,y0,z0-off],[x1,y1,z0-off],[x0,y1,z0-off],[0,0,-1],UV_WALL_M);
  if(side==='north') m.quad([x1,y0,z1+off],[x0,y0,z1+off],[x0,y1,z1+off],[x1,y1,z1+off],[0,0,1],UV_WALL_M);
  if(side==='east')  m.quad([x0-off,y0,z1],[x0-off,y0,z0],[x0-off,y1,z0],[x0-off,y1,z1],[-1,0,0],UV_WALL_M);
  if(side==='west')  m.quad([x1+off,y0,z0],[x1+off,y0,z1],[x1+off,y1,z1],[x1+off,y1,z0],[1,0,0],UV_WALL_M);
}
function courtQuad(m, side, cx0,cx1,y0,y1,cz0,cz1){ // courtyard-facing inner wall; "north" = the north wing's inner (south-looking) face
  const off=0.02;
  if(side==='north') m.quad([cx0,y0,cz1-off],[cx1,y0,cz1-off],[cx1,y1,cz1-off],[cx0,y1,cz1-off],[0,0,-1],UV_WALL_M);
  if(side==='south') m.quad([cx1,y0,cz0+off],[cx0,y0,cz0+off],[cx0,y1,cz0+off],[cx1,y1,cz0+off],[0,0,1],UV_WALL_M);
  if(side==='west')  m.quad([cx1-off,y0,cz1],[cx1-off,y0,cz0],[cx1-off,y1,cz0],[cx1-off,y1,cz1],[-1,0,0],UV_WALL_M);
  if(side==='east')  m.quad([cx0+off,y0,cz0],[cx0+off,y0,cz1],[cx0+off,y1,cz1],[cx0+off,y1,cz0],[1,0,0],UV_WALL_M);
}
function facadeSpan(a){ // vertical span the wall art covers (daylight part of the anchor)
  const [x0,x1,z0,z1]=footprint(a);
  switch(a.id){
    case 'ANCHOR_GROKSONIAN_FACTORY': return {x0,x1,z0,z1,y0:0,y1:4.0};
    case 'ANCHOR_SOLAR_STATION': return {x0,x1,z0,z1,y0:0,y1:1.25};
    case 'ANCHOR_HOTEL_INTAGLIO': return {x0,x1,z0,z1,y0:0,y1:a.z_max};   // Sal: faces drawn 0..+4 (roof cap overlaps top 0.35)
    case 'ANCHOR_LEVENDREDI_GALLERY': return {x0,x1,z0,z1,y0:0,y1:a.z_max-0.9};   // Sal: wall to +2.1 under the sawtooth (+3)
    case 'ANCHOR_SOLARIUM': return {x0:x0+0.2,x1:x1-0.2,z0:z0+0.2,z1:z1-0.2,y0:0,y1:a.z_max-2.2};
    case 'ANCHOR_TRAVELLERS_MOTEL': return {x0,x1,z0:z0+0.6,z1,y0:0,y1:a.z_max-0.2};
    case 'ANCHOR_SHATNERZ': return {x0,x1,z0:z0+0.5,z1,y0:0,y1:a.z_max-0.6};
    case 'ANCHOR_MOUNT_FALBO': return {x0:x0+0.3,x1:x1-0.3,z0:z0+0.3,z1:z1-0.3,y0:0,y1:1.0};
    case 'ANCHOR_NEBULOUS_WAFER': return {x0,x1,z0,z1,y0:0,y1:a.z_max};   // Sal: 7x4 includes cornice to +4
    default: return {x0,x1,z0,z1,y0:0,y1:Math.max(a.z_max-0.4,0.3)};
  }
}
Object.keys(FACADES).forEach(id=>{
  const slot=FACADES[id], a=E[id];
  DL.facades[id]={textured:false, walls:[]};
  if(!a || !a.cols || !slot.textured) return;        // graceful fallback: stays a daylight shaded block
  const sp=facadeSpan(a);
  ['north','south','east','west'].forEach(wall=>{
    const src=facadeSource(slot, wall, false); if(!src) return;
    const m=new FMesh(); wallQuad(m, wall, sp.x0,sp.x1,sp.y0,sp.y1,sp.z0,sp.z1, a.id==='ANCHOR_SOLAR_STATION'?0.03:0.025);
    const gpu=m.upload();
    loadFacade(id, src, t=>{ if(t){ facadeDraws.push({tex:t,gpu,id,wall}); DL.facades[id].textured=true; DL.facades[id].walls.push(wall); } });
  });
  if(id==='ANCHOR_HOTEL_INTAGLIO'){
    const t=1.5, hw=a.z_max-0.35;
    ['north','south','east','west'].forEach(wall=>{
      const src=facadeSource(slot, wall, true); if(!src) return;
      const m=new FMesh(); courtQuad(m, wall, sp.x0+t,sp.x1-t,0,sp.y1,sp.z0+t,sp.z1-t);
      const gpu=m.upload();
      loadFacade(id, src, tx=>{ if(tx){ facadeDraws.push({tex:tx,gpu,id,wall:'courtyard-'+wall}); DL.facades[id].walls.push('courtyard-'+wall); } });
    });
  }
});
function drawFacades(){
  if(!facadeDraws.length) return;
  gl.useProgram(fprog);
  gl.uniformMatrix4fv(FU.uVP,false,VP); gl.uniform1i(FU.uTex,1); gl.uniform1f(FU.uXray,xray); gl.uniform1f(FU.uStreet,streetBlend);
  gl.activeTexture(gl.TEXTURE1);
  [FA.pos,FA.nor,FA.uv].forEach(a=>{ if(a>=0) gl.enableVertexAttribArray(a); });
  facadeDraws.forEach(d=>{
    gl.bindTexture(gl.TEXTURE_2D,d.tex);
    gl.bindBuffer(gl.ARRAY_BUFFER,d.gpu.vb);
    gl.vertexAttribPointer(FA.pos,3,gl.FLOAT,false,32,0); gl.vertexAttribPointer(FA.nor,3,gl.FLOAT,false,32,12); gl.vertexAttribPointer(FA.uv,2,gl.FLOAT,false,32,24);
    gl.drawArrays(gl.TRIANGLES,0,d.gpu.n);
  });
  gl.activeTexture(gl.TEXTURE0);
  gl.useProgram(prog);
  [A.col,A.kind].forEach(a=>{ if(a>=0) gl.enableVertexAttribArray(a); });
}

/* ---------- 2. under-street X-ray seam polish ---------- */
const seam=new Mesh();
(function(){
  const cl=E.ANCHOR_CLOSETS;
  if(cl && cl.cols){ const [x0,x1,z0,z1]=footprint(cl);
    seam.box(x0+0.12,x1-0.12,-1.96,-1.04,z0+0.12,z1-0.12,[0.80,0.58,0.30],3);       // Closets basement tape vault Z -2..-1
    seam.box(x0+0.12,x1-0.12,-1.50,-1.44,z0+0.12,z1-0.12,[0.95,0.76,0.42],3);       // vault floor between crypt (-2) and upper (-1)
    const n=4; for(let i=0;i<n;i++){ const xa=x0+0.3+i*((x1-x0-0.6)/n);
      seam.box(xa,xa+0.55,-1.92,-1.54,z0+0.25,z1-0.25,[0.62,0.42,0.22],3);          // cedar tape cabinets
      seam.box(xa,xa+0.55,-1.40,-1.08,z0+0.25,z1-0.25,[0.66,0.46,0.24],3); }
    seam.box(x1-0.05,x1+0.05,-1.3,-1.0,(z0+z1)/2-0.3,(z0+z1)/2+0.3,[0.85,0.70,0.35],3); // brass inspection hatch to Tuttle's Z -1 manifold (row 34 side = north)
  }
  // Seam lock 3.3 (Uma, SEAM-RECONCILIATION-AND-STRIKE-TEAM-LOCK.md):
  //  Z 0   Recursive Pool basin in the courtyard;  Z -1  drop shaft confined to cols 15-16, rows 19-22;
  //  Z -2  The Deep End tank cols 4-27, rows 17-23 (clear of Wafer's row 24 footing);  Z <= -3 unexcavated "room to dig".
  seam.disc(15.0,-0.005,20.5,1.5,[0.95,0.78,0.45],3,36,1.26);                           // Recursive Pool lip ring at Z 0
  seam.box(14.04,15.96,-1.98,-0.04,18.04,21.96,[0.16,0.36,0.62],3);                     // shaft core, cols 15-16 x rows 19-22
  seam.box(3.0,27.0,-2.0,-1.62,16.0,23.0,[0.10,0.30,0.56],3);                           // The Deep End tank Z -2, cols 4-27, rows 17-23
  for(let i=1;i<8;i++){ const zz=16.0+i*(7.0/8);                                         // 8 lanes hinted across the tank
    seam.box(3.3,26.7,-1.615,-1.60,zz-0.02,zz+0.02,[0.55,0.75,0.90],3); }
  seam.box(3.0,27.0,-3.35,-3.15,16.0,23.0,[0.30,0.26,0.24],3);                           // Z <= -3 unexcavated bedrock
  seam.box(2.0,28.0,-3.6,-3.35,15.0,24.0,[0.24,0.21,0.20],3);
  // axl's ladder: drops from PL_AXL_SECRET_PASSAGE (Z -1) to The Deep End tank (Z -2)
  const ap=(D.canon&&D.canon.polylines&&D.canon.polylines.PL_AXL_SECRET_PASSAGE||{}).points;
  if(ap && ap.length){ const lp=ap[Math.floor(ap.length/2)]; const lx=lp[0]-0.5, lz=lp[1]-0.5;
    [-0.16,0.16].forEach(dx=>seam.box(lx+dx-0.025,lx+dx+0.025,-1.98,-0.82,lz-0.025,lz+0.025,[0.86,0.66,0.36],3));
    for(let y=-1.85;y<-0.85;y+=0.2) seam.box(lx-0.16,lx+0.16,y,y+0.035,lz-0.03,lz+0.03,[0.92,0.74,0.42],3);
    window.__fsvAxlLadder=[lp[0],lp[1]];
  }
})();
const seamGPU=seam.upload();
underLabels.push(['Closets tape vault · Z −2 / −1 (under Groksonian · Factory)',22.5,-1.5,31.5],['Z ≤ −3 unexcavated · "room to dig" (below The Deep End)',15.5,-3.3,20.5]);
underLabels.push(["axl's ladder · Z −1 → −2",20.5,-1.4,21.5]);
(function(){const u=underLabels[underLabels.length-1]; const d=document.createElement('div'); d.className='lbl under'; d.textContent=u[0]; d.style.display='none'; labelsEl.appendChild(d); u.push(d);})();
underLabels.slice(-3,-1).forEach(u=>{const d=document.createElement('div'); d.className='lbl under'; d.textContent=u[0]; d.style.display='none'; labelsEl.appendChild(d); u.push(d);});

/* ---------- 3. night-side doorway portals ---------- */
const PORTALS=(D.portals||[]).map(p=>Object.assign({},p));
const portalMesh=new Mesh();
PORTALS.forEach(p=>{
  let x=p.cell[0]-0.5, z=p.cell[1]-0.5;
  if(p.offset){ x+=p.offset[0]; z+=p.offset[1]; } p._pos=[x,z];
  if(p.id==='PORTAL_DEEP_END'){ portalMesh.disc(x,0.075,z,1.62,[0.55,0.35,0.95],5,40,1.46); portalMesh.disc(x,0.07,z,1.46,[0.80,0.62,1.0],5,40,1.40); }
  else if(p.style==='lobby'){   // Portal 3: warm amber doorway ring + ice-blue centre, distinct from the violet night-side rings
    portalMesh.disc(x,0.03,z,0.86,[0.95,0.66,0.20],5,36,0.70); portalMesh.disc(x,0.035,z,0.70,[0.66,0.84,0.95],5,36,0.30);
    portalMesh.disc(x,0.04,z,0.30,[0.98,0.86,0.50],5,24); }
  else { portalMesh.disc(x,0.16,z,0.78,[0.55,0.35,0.95],5,36,0.62); portalMesh.disc(x,0.155,z,0.62,[0.80,0.62,1.0],5,36,0.56); }
  const el=document.createElement('button'); el.className='portalMark'; el.id='portal_'+p.id;
  el.innerHTML='<span class="pring"></span><span class="ptxt">'+esc(p.label)+'</span>';
  if(p.style==='lobby') el.classList.add('lobby');
  el.title=p.piece+' — enter';
  el.onclick=(ev)=>{ ev.stopPropagation(); openPortal(p); };
  labelsEl.appendChild(el); p._el=el;
});
function portalHref(url){
  const s=String(url||'');
  const m=s.match(/(?:^|\/)falbonia\/(hotel-intaglio|deep-end|groksonian|crew-rooms|nebulous-wafer)\/?$/i) || s.match(/^(hotel-intaglio|deep-end|groksonian|crew-rooms|nebulous-wafer)\/?$/i);
  return m ? (m[1]+'/') : s;
}
function openPortal(p){ audioDuck(); const href=portalHref(p.url); toast('Entering '+p.piece+' ('+(p.side||'Night-Side')+')'); window.location.href=href; }
function updatePortals(){
  const W=canvas.clientWidth,H=canvas.clientHeight;
  PORTALS.forEach(p=>{
    const s=project([p._pos[0], p.id==='PORTAL_DEEP_END'?1.2:(p.style==='lobby'?1.35:1.6) ,p._pos[1]]);
    const el=p._el;
    if(!s || s[0]<0 || s[0]>W || s[1]<60 || s[1]>H || s[2]>(streetBlend<0.5?95:45)){ el.style.display='none'; return; }
    el.style.display='flex'; el.style.left=s[0]+'px'; el.style.top=s[1]+'px';
  });
}
function pickPortal(px,py){
  const r=canvas.getBoundingClientRect(); let best=null,bd=40;
  PORTALS.forEach(p=>{ const s=project([p._pos[0],0.1,p._pos[1]]); if(!s||s[2]>45) return; const d=Math.hypot(s[0]-(px-r.left), s[1]-(py-r.top)); if(d<bd){bd=d;best=p;}
    const s2=project([p._pos[0],p.id==='PORTAL_DEEP_END'?1.2:(p.style==='lobby'?1.35:1.6),p._pos[1]]); if(s2){ const d2=Math.hypot(s2[0]-(px-r.left), s2[1]-(py-r.top)); if(d2<bd){bd=d2;best=p;} } });
  return best;
}
const portalGPU=portalMesh.upload();

/* ---------- 5. Bartleby plaques ---------- */
const PLAQUES=(D.plaques&&D.plaques.plaques)||{};
function plaqueFor(id){ return PLAQUES[id]||null; }
function plaqueHTML(id){ const q=plaqueFor(id); if(!q) return '';
  const fin=/^final/i.test(q.status||'');
  return '<div class="plaque'+(fin?' final':'')+'"><span class="pmark">▮</span> '+esc(q.text)+' <small>'+esc(fin?(q.author||'Bartleby Brautigan'):(q.status||'draft — awaiting Bartleby'))+'</small></div>'; }
const plaqueBanner=document.createElement('div'); plaqueBanner.id='plaqueBanner'; plaqueBanner.setAttribute('role','button'); plaqueBanner.setAttribute('tabindex','0'); plaqueBanner.title='Hide plaque'; document.body.appendChild(plaqueBanner);
let plaqueDismissed=null;
function hidePlaqueBanner(){
  plaqueDismissed=DL.plaque||plaqueDismissed;
  plaqueBanner.classList.remove('show');
  plaqueBanner.setAttribute('aria-hidden','true');
  document.body.classList.remove('plaque-open');
}
plaqueBanner.addEventListener('click', hidePlaqueBanner);
plaqueBanner.addEventListener('keydown', e=>{ if(e.key==='Enter' || e.key===' '){ e.preventDefault(); hidePlaqueBanner(); } });
const plaqueAnchors=anchors.filter(a=>PLAQUES[a.id]);
function nearPlaque(){
  if(streetBlend<0.5 || cam.mode==='aerial') return null;   // aerial / reset view never shows a street plaque
  if(cam.mode==='transition' && anim && !anim.toStreet) return null;   // pulling back to aerial: clear right away
  const px=cam.pos[0], pz=cam.pos[2];
  // portals / bridge first
  for(const p of PORTALS){ const q=plaqueFor(p.plaque); if(!q) continue;
    let d=Math.hypot(px-p._pos[0], pz-p._pos[1]);
    if(p.via) d=Math.min(d, Math.hypot(px-(p.via[0]-0.5), pz-(p.via[1]-0.5)));
    if(d<3.2) return {id:p.plaque, q, title:p.id==='PORTAL_DEEP_END'?'Recursive Pool':(p.id==='PORTAL_HOTEL_LOBBY'?'Hotel Intaglio Lobby':(p.id==='PORTAL_CREW_ROOMS'?'The Crew Rooms':(p.id==='PORTAL_NEBULOUS_WAFER'?'The Nebulous Wafer':'Claudaria Footbridge')))}; }
  let best=null,bd=1e9;
  plaqueAnchors.forEach(a=>{
    const dx=Math.max(a.cols[0]-1-px, 0, px-a.cols[1]), dz=Math.max(a.rows[0]-1-pz, 0, pz-a.rows[1]);
    const d=Math.hypot(dx,dz); if(d<3.0 && d<bd){ bd=d; best=a; } });
  if(best) return {id:best.id, q:PLAQUES[best.id], title:best.name};
  const streets=[['PL_SORTIE_AVE','SORTIE_AVE','Sortie Avenue'],['PL_POOL_WALK','POOL_WALK','Pool Walk']];
  for(const [pid,key,title] of streets){ const pts=plPoints(pid); if(!pts||!PLAQUES[key]) continue;
    if(pts.some(pt=>Math.hypot(px-(pt[0]-0.5), pz-(pt[1]-0.5))<0.9)) return {id:key,q:PLAQUES[key],title}; }
  return null;
}
function updatePlaqueBanner(){
  const n=nearPlaque(); DL.plaque=n?n.id:null;
  if(!n){ // Pass 1: leaving a stop / open space / aerial / reset: hide AND clear, so no stale stop text lingers
    plaqueDismissed=null;
    plaqueBanner.classList.remove('show');
    if(plaqueBanner.innerHTML!=='') plaqueBanner.innerHTML='';
    plaqueBanner.setAttribute('aria-hidden','true');
    document.body.classList.remove('plaque-open');
    return; }
  if(plaqueDismissed===n.id){
    plaqueBanner.classList.remove('show');
    plaqueBanner.setAttribute('aria-hidden','true');
    document.body.classList.remove('plaque-open');
    return; }
  plaqueBanner.removeAttribute('aria-hidden');
  const fin=/^final/i.test(n.q.status||'');
  let html='<b>'+esc(n.title)+'</b><span>'+esc(n.q.text)+'</span><small>'+esc(fin?(n.q.author||'Bartleby Brautigan'):(n.q.status||'draft — awaiting Bartleby'))+'</small>';
  if(n.q.text.toLowerCase().startsWith(n.title.toLowerCase().split(' · ')[0])) html='<span>'+esc(n.q.text)+'</span><small>'+esc(fin?(n.q.author||'Bartleby Brautigan'):(n.q.status||'draft — awaiting Bartleby'))+'</small>';
  html+='<button type="button" class="plaqueClose" aria-label="Hide plaque">×</button>';
  if(plaqueBanner.innerHTML!==html) plaqueBanner.innerHTML=html;
  plaqueBanner.classList.add('show');
  document.body.classList.add('plaque-open');
}

/* ---------- 4. DethPony Web Audio hook ---------- */
const AU=D.audio||{};
const audioBtn=document.createElement('button'); audioBtn.className='btn'; audioBtn.id='audioBtn'; audioBtn.textContent='♪ Audio: Off';
$('xrayBtn').insertAdjacentElement('afterend', audioBtn);
const audioVol=document.createElement('input'); audioVol.type='range'; audioVol.id='audioVol'; audioVol.min='0'; audioVol.max='1'; audioVol.step='0.05'; audioVol.value='0.8'; audioVol.title='Daytime volume';
audioBtn.insertAdjacentElement('afterend', audioVol);
let actx=null, master=null, bedSrc=null, bedBuf=null, synthNodes=null, audioOn=false;
function ensureCtx(){ if(actx) return actx; const AC=window.AudioContext||window.webkitAudioContext; if(!AC) return null;
  actx=new AC(); master=actx.createGain(); master.gain.value=0; master.connect(actx.destination); return actx; }
function decode(ab){ return new Promise((res,rej)=>{ const p=actx.decodeAudioData(ab,res,rej); if(p&&p.then) p.then(res,rej); }); }
function dataURItoAB(u){ const b=atob(u.split(',')[1]); const a=new Uint8Array(b.length); for(let i=0;i<b.length;i++) a[i]=b.charCodeAt(i); return a.buffer; }
async function loadBed(){
  if(bedBuf || !AU.src) return bedBuf;
  try{
    if(location.protocol==='file:' && AU.embedded){ bedBuf=await decode(dataURItoAB(AU.embedded)); }
    else { const r=await fetch(AU.src); if(!r.ok) throw new Error('audio '+r.status); bedBuf=await decode(await r.arrayBuffer()); }
  }catch(_){ if(AU.embedded && !bedBuf){ try{ bedBuf=await decode(dataURItoAB(AU.embedded)); }catch(__){ bedBuf=null; } } }
  return bedBuf;
}
function startBed(){
  bedSrc=actx.createBufferSource(); bedSrc.buffer=bedBuf; bedSrc.loop=AU.loop!==false;
  // short loop crossfade is unnecessary for DethPony's seamless 16 s masters; loop points default to the whole buffer
  bedSrc.connect(master); bedSrc.start(0); DL.audio.source=AU.src;
}
function startSynth(){ // super-subtle placeholder: filtered daylight air + faint tape-room hum
  const len=actx.sampleRate*4, buf=actx.createBuffer(1,len,actx.sampleRate), d=buf.getChannelData(0);
  let last=0; for(let i=0;i<len;i++){ const w=Math.random()*2-1; last=(last+0.02*w)/1.02; d[i]=last*3.5; }
  const n=actx.createBufferSource(); n.buffer=buf; n.loop=true;
  const lp=actx.createBiquadFilter(); lp.type='lowpass'; lp.frequency.value=520;
  const lfo=actx.createOscillator(); lfo.frequency.value=0.07; const lg=actx.createGain(); lg.gain.value=180; lfo.connect(lg); lg.connect(lp.frequency);
  const ng=actx.createGain(); ng.gain.value=0.05;
  const hum=actx.createOscillator(); hum.type='sine'; hum.frequency.value=60; const hg=actx.createGain(); hg.gain.value=0.006;
  n.connect(lp); lp.connect(ng); ng.connect(master); hum.connect(hg); hg.connect(master);
  n.start(); lfo.start(); hum.start(); synthNodes=[n,lfo,hum]; DL.audio.source='synthesized daylight air (placeholder)';
}
function fadeTo(v,sec){ const t=actx.currentTime; master.gain.cancelScheduledValues(t); master.gain.setValueAtTime(master.gain.value,t); master.gain.linearRampToValueAtTime(v,t+sec); }
async function toggleAudio(){
  const fade=AU.fade_seconds||1.6;
  if(!audioOn){
    if(!ensureCtx()){ toast('Web Audio unavailable in this browser'); return; }
    if(actx.state==='suspended'){ try{ await actx.resume(); }catch(_){} }
    audioOn=true; audioBtn.classList.add('on');
    const b=await loadBed();
    if(!audioOn) return;
    if(b){ if(!bedSrc) startBed(); audioBtn.textContent='♪ Audio: Daytime Bed'; DL.audio.mode='daytime-bed'; }
    else { if(!synthNodes) startSynth(); audioBtn.textContent='♪ Audio: Daytime Air'; DL.audio.mode='placeholder';
      if(!AU.src) toast("Drop assets/audio/daytime-bed.mp3 for DethPony's analog bed"); }
    fadeTo(AU.gain||0.55, fade);
  } else {
    audioOn=false; audioBtn.classList.remove('on'); audioBtn.textContent='♪ Audio: Off'; DL.audio.mode='off';
    fadeTo(0, fade);
    setTimeout(()=>{ if(audioOn) return; if(bedSrc){ try{bedSrc.stop();}catch(_){} bedSrc=null; } if(synthNodes){ synthNodes.forEach(s=>{try{s.stop();}catch(_){}}); synthNodes=null; } }, fade*1000+80);
  }
}
audioBtn.onclick=toggleAudio;
/* DethPony live daytime soundscape (audio/daytime-soundscape.js -> window.FalboniaDaytimeAudio).
   HTTP(S): the HUD toggle drives DethPony's 4-stem engine. file://: fetch() of local stems is blocked, so the
   single-bed / embedded player above is used instead. Exactly one engine ever plays (never doubled). */
const DP = () => window.FalboniaDaytimeAudio;
const useDP = () => location.protocol !== 'file:' && !!DP();
DL.audio.engine = null;
async function toggleAudioDP(){
  const dp=DP();
  try{
    if(!audioOn){
      audioOn=true; audioBtn.classList.add('on');
      await dp.init('./audio');
      if(dp.getState().ducked) await dp.restoreDaylight(1.2);
      if(dp.getState().muted) dp.toggleMute(0);   // unmute, or the second On is silent
      await dp.start(AU.fade_seconds||1.6);
      audioBtn.textContent='♪ Audio: Daytime Bed'; DL.audio.mode='daytime-bed'; DL.audio.engine='dethpony-stems'; DL.audio.source='audio/daytime-soundscape.js (4 stems)';
    } else {
      audioOn=false; audioBtn.classList.remove('on'); audioBtn.textContent='♪ Audio: Off'; DL.audio.mode='off';
      if(dp.toggleMute){ if(!dp.getState().muted) dp.toggleMute(AU.fade_seconds||1.6); }
    }
  }catch(_){ // stems failed to load: fall back to the single-bed player (DP engine never started, so no doubling)
    audioOn=false; audioBtn.classList.remove('on');
    window.FalboniaDaytimeAudio=null; DL.audio.engine='fallback-bed';
    return toggleAudio();
  }
}
audioBtn.onclick=()=>{ if(useDP()){ if(DL.audio.engine==='fallback-bed') return toggleAudio(); return toggleAudioDP(); } DL.audio.engine='single-bed'; return toggleAudio(); };
function audioZone(id){ if(!id || !useDP() || DL.audio.engine==='fallback-bed') return; try{ DP().setZoneForLandmark ? DP().setZoneForLandmark(id, 2.0) : DP().setZone(id, 2.0); DL.audio.zone=id; }catch(_){} }
audioVol.addEventListener('input',()=>{ const v=Number(audioVol.value); DL.audio.volume=v;
  if(useDP() && DP() && DP().setMasterVolume){ try{ DP().setMasterVolume(v, 0.08); }catch(_){} }
  else if(master){ master.gain.value = audioOn ? v*(AU.gain||0.55)/0.55 : 0; }
});
function audioDuck(){ if(!useDP() || !audioOn) return; try{ DP().duckForInterior(0.8); DL.audio.ducked=true; }catch(_){} }
function audioRestore(){ if(!useDP() || !audioOn) return; try{ DP().restoreDaylight(1.2); DL.audio.ducked=false; }catch(_){} }
// coming back to the daylight tab after a night-side piece restores the daytime bed
document.addEventListener('visibilitychange', ()=>{ if(!document.hidden && DL.audio.ducked) audioRestore(); });
window.addEventListener('focus', ()=>{ if(DL.audio.ducked) audioRestore(); });
DL.audio.configured=AU.src||null;

/* ======================= main loop ======================= */
let last=performance.now(), t0=last;
function resize(){const dpr=Math.min(window.devicePixelRatio||1,2); const w=Math.floor(canvas.clientWidth*dpr), h=Math.floor(canvas.clientHeight*dpr); if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;} gl.viewport(0,0,canvas.width,canvas.height);}

function updateTransition(dt){
  anim.t+=dt/anim.dur; const t=clamp(anim.t,0,1), k=easeIO(t);
  const A0=anim.from, B0=anim.to;
  const eye=[lerp(A0.eye[0],B0.eye[0],k), lerp(A0.eye[1],B0.eye[1],k) + Math.sin(Math.PI*k)*5.0, lerp(A0.eye[2],B0.eye[2],k)];
  // orientation
  const fA=vnorm([A0.target[0]-A0.eye[0],A0.target[1]-A0.eye[1],A0.target[2]-A0.eye[2]]);
  const fB=vnorm([B0.target[0]-B0.eye[0],B0.target[1]-B0.eye[1],B0.target[2]-B0.eye[2]]);
  let f, up;
  if(anim.toStreet && anim.focus){
    // Pass 3: interpolate the LOOK TARGET (not just direction) from the aerial target to the destination,
    // so the destination stays centred through the dive; blend to the exact street heading over the last stretch.
    const F=anim.focus;
    const lt=[lerp(A0.target[0],F[0],k), lerp(A0.target[1],F[1],k), lerp(A0.target[2],F[2],k)];
    const fL=vnorm([lt[0]-eye[0], lt[1]-eye[1], lt[2]-eye[2]]);
    const tail=clamp((k-0.8)/0.2,0,1);
    f=slerpDir(fL,fB,easeIO(tail));
    up=slerpDir(A0.up,B0.up,k);
  } else {
    f=slerpDir(fA,fB,k);
    up=slerpDir(A0.up,B0.up,k);
  }
  const fov=lerp(A0.fov,B0.fov,k) + Math.sin(Math.PI*k)*7*DEG;
  view={eye, target:[eye[0]+f[0]*10, eye[1]+f[1]*10, eye[2]+f[2]*10], fov, up};
  streetBlend = anim.toStreet ? k : 1-k;
  if(t>=1){
    cam.mode = anim.toStreet?'street':'aerial'; anim=null;
    view = cam.mode==='street'?captureStreet():captureAerial();
    if(cam.mode==='street'){
      computeWaypoints();
      if(pendingLand){ glideTo(pendingLand); pendingLand=null; }
      if(pendingTour){ const fn=pendingTour; pendingTour=null; fn(); }
    } else { pendingLand=null; pendingTour=null; }
  }
}

function frame(now){
  const dt=Math.min(0.05,(now-last)/1000); last=now; const time=(now-t0)/1000;
  resize();
  xray += (xrayTarget-xray)*Math.min(1,dt*4);

  if(cam.mode==='transition'){ updateTransition(dt); }
  else if(cam.mode==='aerial'){ view=captureAerial(); streetBlend+=(0-streetBlend)*Math.min(1,dt*4); }
  else {
    if(glide){
      glide.t+=dt; const k=easeIO(clamp(glide.t/glide.dur,0,1)); const s=glide.len*k;
      const [x,z]=pathPoint(glide.pts,s);
      cam.pos[0]=x; cam.pos[2]=z;
      const [x2,z2]=pathPoint(glide.pts,Math.min(glide.len,s+1.5));
      if(Math.hypot(x2-x,z2-z)>0.05) cam.syaw=angLerp(cam.syaw,Math.atan2(x2-x,z2-z),Math.min(1,dt*3.5));
      cam.spitch+=(0-cam.spitch)*Math.min(1,dt*3);
      walkPhase+=dt*9; bob=Math.sin(walkPhase)*0.04;
      if(glide.t>=glide.dur){ if(glide.faceEnd){ const L=glide.faceEnd; cam.syaw=Math.atan2(L[0]-cam.pos[0],L[2]-cam.pos[2]); } glide=null; computeWaypoints(); }
    } else if(tour){
      if(tour.pause>0){ tour.pause-=dt; const mk=tour.marks[tour.nextMark-1]; if(mk){ const L=mk.look; cam.syaw=angLerp(cam.syaw,Math.atan2(L[0]-cam.pos[0],L[2]-cam.pos[2]),Math.min(1,dt*2)); } }
      else {
        tour.s+=tour.speed*dt;
        const total=tour.cum[tour.cum.length-1];
        const [x,z]=pathPoint(tour.pts,Math.min(tour.s,total));
        cam.pos[0]=x; cam.pos[2]=z;
        const [x2,z2]=pathPoint(tour.pts,Math.min(total,tour.s+2));
        if(Math.hypot(x2-x,z2-z)>0.05) cam.syaw=angLerp(cam.syaw,Math.atan2(x2-x,z2-z),Math.min(1,dt*3));
        cam.spitch+=(0-cam.spitch)*Math.min(1,dt*3);
        walkPhase+=dt*7; bob=Math.sin(walkPhase)*0.035;
        const mk=tour.marks[tour.nextMark];
        if(mk && tour.s>=tour.cum[mk.idx]-0.01){ tour.nextMark++; tour.pause=2.2; toast('Tour stop: '+E[TOUR[tour.nextMark-1]].name); }
        if(tour.s>=total){ const L=tour.marks[tour.marks.length-1].look; cam.syaw=Math.atan2(L[0]-cam.pos[0],L[2]-cam.pos[2]); stopTour(); toast('Tour complete — welcome to the Nebulous Wafer'); }
      }
    } else freeWalk(dt);
    view=captureStreet(); view.eye[1]+=bob; view.target[1]+=bob;
    streetBlend+=(1-streetBlend)*Math.min(1,dt*4);
  }

  const asp=canvas.width/canvas.height;
  const P=M4.persp(view.fov,asp,0.1,500);
  const V=M4.lookAt(view.eye,view.target,view.up);
  VP=M4.mul(P,V);

  gl.clearColor(0.74,0.85,0.93,1); gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
  gl.uniformMatrix4fv(U.uVP,false,VP); gl.uniform1f(U.uTime,time); gl.uniform1i(U.uTex,0); gl.uniform1f(U.uXray,xray);
  gl.uniform1f(U.uStreet,streetBlend); gl.uniform3f(U.uGlow,1,0.8,0.4);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,tex);
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D,fieldTex);
  gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D,fieldMaskTex);
  gl.uniform1i(FU_FIELD.uField,2); gl.uniform1i(FU_FIELD.uFieldMask,3);
  gl.uniform1f(FU_FIELD.uFieldOn,(fieldReady.tile&&fieldReady.mask)?1:0);
  gl.activeTexture(gl.TEXTURE0);

  gl.disable(gl.BLEND); gl.depthMask(true);
  if(xray<0.02){ drawMesh(GM.outer); drawMesh(GM.slab); }   // lift the lid so Z < 0 (Deep End) can show
  if(xray>0.02){ gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA); drawMesh(GM.under, xray*0.9); gl.disable(gl.BLEND); }
  if(xray>0.02){ gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); }
  drawMesh(GM.ground);
  gl.depthMask(true); gl.disable(gl.BLEND);
  drawMesh(GM.roads);
  if(xray>0.02){ gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); drawMesh(GM.sub, clamp(xray*1.1,0,1)); gl.depthMask(true); gl.disable(gl.BLEND); }
  if(xray>0.02){ gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); }
  drawMesh(GM.bld); drawMesh(GM.roofs);
  if(xray>0.02){ gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); drawMesh(seamGPU, clamp(xray*1.1,0,1)); gl.depthMask(true); gl.disable(gl.BLEND); }
  drawFacades();
  gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); drawMesh(portalGPU, 0.55+0.35*Math.sin(time*2.4)); gl.depthMask(true); gl.disable(gl.BLEND);
  gl.depthMask(true); gl.disable(gl.BLEND);
  drawMesh(GM.lamps);
  if(cam.mode==='street' && !tour){ rebuildWaypoints(); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); drawMesh(wpGPU,0.9); gl.depthMask(true); gl.disable(gl.BLEND); }

  updateLabels(); updatePortals(); updatePlaqueBanner(); drawCompass(); updateHud();
  window.__fsvState={facades:JSON.parse(JSON.stringify(DL.facades)),facadeLoaded:DL.facadeLoaded,facadeFailed:DL.facadeFailed,plaque:DL.plaque,audio:DL.audio,mode:cam.mode,streetBlend:+streetBlend.toFixed(2),xray:+xray.toFixed(2),errors:window.__fsvErrors.slice(),pos:cam.pos.map(v=>+v.toFixed(2)),eye:view.eye.map(v=>+v.toFixed(2)),tour:!!tour};
  requestAnimationFrame(frame);
}
function updateHud(){
  const m={aerial:'AERIAL ORBIT',transition:anim&&anim.toStreet?'DIVING TO STREET':'PULLING BACK TO AERIAL',street:'STREET LEVEL',tour:'GUIDED TOUR'}[cam.mode];
  $('mode').textContent=m + (xray>0.5?' · X-RAY':'');
  $('diveBtn').textContent = (cam.mode==='street'||cam.mode==='tour') ? '▲ Pull Back to Aerial' : '▼ Dive to Street';
  const c=D.counts;
  let help;
  if(cam.mode==='aerial') help='<b>Drag</b> orbit · <b>Pinch / scroll</b> zoom · <b>Click</b> a building for its datum + renders · <b>Double-click</b> ground to dive · <b>Globe</b> pulls back out';
  else help='<b>Tap</b> a glowing ring to glide · <b>Drag</b> look around · <b>Pinch</b> zoom · <b>Click</b> a building to inspect';
  $('hud').innerHTML = help + '<br>'+c.csv_rows+' datum rows · '+c.party_rooms_matched+'/'+c.party_room_dirs_on_disk+' party rooms · '+c.vr_matched+'/'+c.vr_den_files_on_disk+' VR dens · '+c.interiors_matched+'/'+c.structure_interior_dirs_on_disk+' structure interiors · Saguaro Grove: open, Walt\'s call';
}
window.__fsv = { dive:(id)=>diveTo(id?E[id]:null), pull:pullBack, tour:startTour, stopTour, xray:()=>$('xrayBtn').click(), open:(id)=>openDrawer(E[id]),
  glideTo:(c,r)=>glideTo(nodes[nidx[c+','+r]]), state:()=>window.__fsvState, counts:D.counts, nodes:nodes.length,
  look:(tx,tz,dist,yaw,pitch)=>{ if(cam.mode!=='aerial'){ cam.mode='aerial'; anim=null; } Object.assign(cam,{target:[tx,0,tz],dist:dist,yaw:yaw,pitch:pitch}); },
  stand:(x,z,lx,lz)=>{ stopTour(); glide=null; cam.mode='street'; anim=null; streetBlend=1; cam.pos=[x,1.65,z]; cam.syaw=Math.atan2(lx-x,lz-z); cam.spitch=0.05; computeWaypoints(); },
  portals:()=>PORTALS.map(p=>({id:p.id,url:p.url,pos:p._pos})),
  project:(p)=>project(p), wp:()=>waypoints.map(n=>[n.c,n.r]), syaw:()=>[cam.syaw, cam.spitch], screenOf:(id)=>{const e=E[id]; if(!e||!e.cols) return null; const x=(e.cols[0]+e.cols[1])/2-0.5, z=(e.rows[0]+e.rows[1])/2-0.5; return project([x,(e._top||1)/2,z]);} };
requestAnimationFrame(frame);
})();
