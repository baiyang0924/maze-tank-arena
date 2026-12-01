// Parametric solid parts in the same world units as the arena. Each face has a material slot.
export const material = {
  paint:0, panel:1, trim:2, barrel:3, darkPaint:4, armorEdge:5, steel:6, brightSteel:7,
  iron:8, rubber:9, vent:10, lens:11, headlamp:12, tail:13, stowage:14, stencil:15,
  rail:16, phase:17,
};
const M=material, TAU=Math.PI*2;
const meshes=new Map();

function octagon(x0,y0,x1,y1,b=1) {
  return [[x0+b,y0],[x1-b,y0],[x1,y0+b],[x1,y1-b],[x1-b,y1],[x0+b,y1],[x0,y1-b],[x0,y0+b]];
}
function rect(x0,y0,x1,y1) {return [[x0,y0],[x1,y0],[x1,y1],[x0,y1]];}

class Parts {
  constructor(){
    this.vertices=[];this.index=new Map();this.triangles=[];this.triFace=[];this.faces=[];this.altitudes=[];
  }
  vertex(v){
    const key=v.map(n=>Math.round(n*10000)).join(',');
    if(!this.index.has(key)){this.index.set(key,this.vertices.length/3);this.vertices.push(...v);}
    return this.index.get(key);
  }
  face(points,mat,out){
    const [a,b,c]=points,ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2],
      vx=c[0]-a[0],vy=c[1]-a[1],vz=c[2]-a[2];
    let nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;
    const len=Math.hypot(nx,ny,nz);
    if(len<1e-7)return;
    if(nx*out[0]+ny*out[1]+nz*out[2]<0){nx=-nx;ny=-ny;nz=-nz;}
    const faceId=this.faces.length, ids=points.map(v=>this.vertex(v));
    const center=points.reduce((s,p)=>[s[0]+p[0],s[1]+p[1],s[2]+p[2]],[0,0,0]).map(n=>n/points.length);
    this.faces.push({nx:nx/len,ny:ny/len,nz:nz/len,x:center[0],y:center[1],z:center[2],mat});
    for(let i=2;i<ids.length;i++){
      this.triangles.push(ids[0],ids[i-1],ids[i]);this.triFace.push(faceId);
      const a=points[0],b=points[i-1],c=points[i];
      const ab=Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]),ac=Math.hypot(a[0]-c[0],a[1]-c[1],a[2]-c[2]);
      const bc=Math.hypot(b[0]-c[0],b[1]-c[1],b[2]-c[2]),s=(ab+ac+bc)/2;
      const area=2*Math.sqrt(Math.max(0,s*(s-ab)*(s-ac)*(s-bc)));
      // Internal fan diagonals have no painted seam. Each remaining barycentric weight
      // times its triangle altitude gives actual distance from the edge of an armor plate.
      this.altitudes.push(area/bc,i===ids.length-1?area/ac:10000,i===2?area/ab:10000);
    }
  }
  // Successive rings allow independent upper/lower silhouettes and real sloping armor.
  loft(rings,mat,top=mat){
    for(let j=1;j<rings.length;j++){
      const low=rings[j-1],high=rings[j];
      for(let i=0;i<low.shape.length;i++){
        const q=(i+1)%low.shape.length,a=low.shape[i],b=low.shape[q],c=high.shape[q],d=high.shape[i];
        this.face([[...a,low.z],[...b,low.z],[...c,high.z],[...d,high.z]],high.mat??mat,[b[1]-a[1],a[0]-b[0],0]);
      }
    }
    const lid=rings.at(-1);
    this.face(lid.shape.map(p=>[...p,lid.z]),top,[0,0,1]);
  }
  slab(shape,z,height,mat,top=mat){this.loft([{shape,z},{shape,z:z+height}],mat,top);}
  panel(x0,y0,x1,y1,z,mat){this.face(rect(x0,y0,x1,y1).map(p=>[...p,z]),mat,[0,0,1]);}
  cylinder(axis,from,to,center,ra,rb,mat,cap=mat,n=12){
    const ring=(along,r)=>Array.from({length:n},(_,i)=>{
      const u=center[0]+r*Math.cos(i*TAU/n),v=center[1]+r*Math.sin(i*TAU/n);
      return axis==='x'?[along,u,v]:axis==='y'?[u,along,v]:[u,v,along];
    });
    const a=ring(from,ra),b=ring(to,rb);
    for(let i=0;i<n;i++){
      const j=(i+1)%n,theta=(i+.5)*TAU/n,u=Math.cos(theta),v=Math.sin(theta);
      this.face([a[i],a[j],b[j],b[i]],mat,axis==='x'?[0,u,v]:axis==='y'?[u,0,v]:[u,v,0]);
    }
    const dir=axis==='x'?[1,0,0]:axis==='y'?[0,1,0]:[0,0,1];
    this.face(a,cap,dir.map(v=>-v*Math.sign(to-from)));
    this.face(b,cap,dir.map(v=>v*Math.sign(to-from)));
  }
  finish(){
    return {positions:Float32Array.from(this.vertices),indices:Uint16Array.from(this.triangles),
      triFaces:Uint16Array.from(this.triFace),faces:this.faces,altitudes:Float32Array.from(this.altitudes)};
  }
}

function trackAssembly(p,side,half,detail) {
  const y=(half-1.55)*side, outer=y+1.57*side;
  // The belt follows the front and rear wheels. Its recessed side leaves the running gear visible.
  const loop=[[-10,1.9],[-8.55,.35],[7.55,.35],[9.98,2.08],[9.27,3.65],[7.9,4.05],[-8.1,4.05],[-10,3.0]];
  for(let i=0;i<loop.length;i++){
    const a=loop[i],b=loop[(i+1)%loop.length];
    p.face([[a[0],y-1.55,a[1]],[b[0],y-1.55,b[1]],[b[0],y+1.55,b[1]],[a[0],y+1.55,a[1]]],
      i===4||i===5?M.steel:M.iron,[b[1]-a[1],0,a[0]-b[0]]);
    p.face([[a[0],outer+.04*side,a[1]],[b[0],outer+.04*side,b[1]],
      [b[0]*.94,outer+.04*side,2.15+(b[1]-2.15)*.73],[a[0]*.94,outer+.04*side,2.15+(a[1]-2.15)*.73]],
      i===1||i===2?M.brightSteel:M.iron,[0,side,0]);
  }
  for(const wx of [-7.6,-3.8,0,3.8,7.6]){
    p.cylinder('y',y-.75*side,outer-.25*side,[wx,2],1.68,1.68,M.rubber,M.rubber,detail?12:8);
    p.cylinder('y',outer-.22*side,outer,[wx,2],1.3,1.09,M.steel,M.darkPaint,detail?10:8);
    if(detail)p.cylinder('y',outer+.01*side,outer+.06*side,[wx,2],.49,.45,M.steel,M.steel,8);
  }
  const n=detail?15:9;
  for(let i=0;i<n;i++){
    const x=-8.5+(i+.2)*17/n;
    p.slab(rect(x,y-1.52,x+.38,y+1.52),4.04,.14,i%3===0?M.brightSteel:M.steel);
  }
}

function hull(p,skin,half,detail) {
  const rear=-10,nose=9.75,w=half-2.15,scout=skin==='scout';
  p.loft([{shape:octagon(-9,-w+1.15,8.95,w-1.15,2.1),z:1.2},
    {shape:octagon(rear,-w,nose,w,2.2),z:3.65},
    {shape:octagon(-9.3,-w+.55,6.9,w-.55,1.9),z:5.1}],M.darkPaint,M.paint);
  for(const side of [-1,1]) {
    trackAssembly(p,side,half,detail);
    const y=side*(half-2.30), y0=y-1.14,y1=y+1.14;
    p.loft([{shape:octagon(-9.5,y0,8.9,y1,.65),z:3.48},
      {shape:octagon(-9.15,y0+.08,8.2,y1-.08,.66),z:4.46}],M.darkPaint,M.panel);
    // The skirt consists of separate bolted segments; scout running gear stays exposed.
    const outer=side*(half-.14);
    const plates=scout?2:3;
    for(let j=0;j<plates;j++){
      const x=-7.1+j*5.1, length=scout?3.45:4.82;
      const skirt=[[x,outer,4.38],[x+length,outer,4.38],[x+length-.32,outer+.03*side,2.12],[x+.37,outer+.03*side,2.12]];
      p.face(skirt,j===1?M.panel:M.darkPaint,[0,side,0]);
      const part=octagon(x,y-1.02,x+length-.18,y+1.02,.27);
      p.loft([{shape:part,z:4.45},{shape:octagon(x+.12,y-.93,x+length-.30,y+.93,.27),z:4.72}],M.iron,j%2===0?M.paint:M.panel);
      if(detail)for(const xBolt of [x+.65,x+length-.75])
        p.cylinder('z',4.72,4.85,[xBolt,y+.56*side],.21,.19,M.iron,M.brightSteel,6);
    }
    const lampX=7.0;
    p.slab(octagon(lampX,y-.74,lampX+1.3,y+.74,.19),4.36,.36,M.iron);
    p.panel(lampX+.74,y-.46,lampX+1.16,y+.46,4.73,M.headlamp);
    p.panel(lampX+.25,y-.5,lampX+.70,y+.50,4.73,M.steel);
    p.panel(-8.94,y-.50,-8.4,y+.50,4.47,M.tail);
  }
  // Separate engine grilles with longitudinal and transverse louvers at the rear.
  for(const y of [-2.4,2.4]){
    p.slab(octagon(-8.9,y-1.76,-4.6,y+1.76,.5),5.1,.15,M.iron,M.vent);
    for(let j=0;j<6;j++)p.panel(-8.62+j*.64,y-1.49,-8.40+j*.64,y+1.49,5.29,M.steel);
    if(detail)p.panel(-8.49,y-.10,-4.93,y+.10,5.32,M.iron);
  }
  // Recessed transmission cover and horizontal vanes break up the otherwise blank rear plate.
  const rearPanel=(y0,z0,y1,z1,x,mat)=>p.face([[x,y0,z0],[x,y1,z0],[x,y1,z1],[x,y0,z1]],mat,[-1,0,0]);
  rearPanel(-3.1,1.98,3.1,3.80,-9.99,M.darkPaint);
  rearPanel(-2.64,2.17,2.64,3.56,-10.02,M.vent);
  for(let i=0;i<3;i++)rearPanel(-2.62,2.29+i*.43,2.62,2.49+i*.43,-10.07,M.steel);
  for(const side of [-1,1]){
    const y=side*(w-1.29);
    p.cylinder('x',-9.91,-10.41,[y,3.02],.65,.53,M.darkPaint,M.steel,detail?12:8);
    p.cylinder('x',-10.42,-10.44,[y,3.02],.26,.26,M.iron,M.vent,8);
  }
  p.slab(octagon(5.25,-2.8,7.2,.4,.42),5.11,.28,M.darkPaint,M.panel);
  p.panel(5.58,-2.42,5.77,.02,5.42,M.armorEdge);
  p.panel(6.46,-1.96,6.9,-.32,5.42,M.lens);
  for(const sy of [-1,1]){
    const stripe=offset=>[[7.29,sy*(3.00+offset),4.91],[7.52,sy*(3.07+offset),4.79],
      [8.46,sy*(4.03+offset),4.30],[8.24,sy*(3.99+offset),4.41]];
    p.face(stripe(0),M.stencil,[.5,0,1]);
    p.face(stripe(.47),M.stencil,[.5,0,1]);
  }
  if(detail){
    for(const sy of [-1,1]){
      p.slab(octagon(-9.12,sy*3-.63,-8.15,sy*3+.63,.2),3.06,.3,M.steel,M.iron);
      p.panel(7.4,sy*4.3-.62,7.66,sy*4.3+.62,4.86,M.stencil);
    }
  }
}

function turret(p,skin,detail) {
  const heavy=skin==='heavy',scout=skin==='scout',w=heavy?5.65:scout?4.33:5.05;
  const rear=heavy?-6.65:scout?-4.45:-5.35;
  p.cylinder('z',5.03,5.65,[-.25,0],3.86,3.75,M.iron,M.steel,16);
  const skirt=octagon(rear,-w,5.55,w,scout?2.05:1.27);
  const belt=octagon(rear-.12,-w+.06,5.67,w-.06,scout?1.85:1.12);
  const roof=octagon(rear+.98,-w+1.26,3.54,w-1.26,scout?1.87:1.21);
  p.loft([{shape:skirt,z:5.56},{shape:belt,z:6.45},{shape:roof,z:8.52,mat:M.paint}],M.darkPaint,M.paint);
  for(const side of [-1,1]){
    const mirror=pts=>side>0?pts:pts.map(([x,y])=>[x,-y]).reverse();
    const base=mirror([[.05,w-.73],[3.64,w-1.09],[5.76,2.12],[5.88,3.1],[3.69,w+.11],[.05,w+.27]]);
    const upper=mirror([[.18,w-1.14],[3.24,w-1.46],[4.72,1.77],[4.85,2.49],[3.30,w-.54],[.16,w-.42]]);
    p.loft([{shape:base,z:6.42},{shape:upper,z:8.16}],M.panel,M.trim);
  }
  if(heavy){
    p.slab(octagon(-7.1,-4.65,-5.6,4.65,.43),6.03,1.44,M.iron,M.stowage);
    for(const y of [-3.3,0,3.3])p.panel(-7.08,y-.21,-5.63,y+.21,7.49,M.steel);
    // Staggered side armor packs follow the turret cheeks, leaving a dark gap between sections.
    for(const side of [-1,1])for(let i=0;i<2;i++){
      const x=-5.25+i*2.55,y=side*(w-.28);
      p.loft([{shape:octagon(x,y-.69,x+2.36,y+.69,.29),z:6.48},
        {shape:octagon(x+.19,y-.59,x+2.12,y+.59,.23),z:7.77}],M.darkPaint,M.panel);
    }
  }else if(scout){
    for(const side of [-1,1]){
      const y=side*(w+.15);
      p.cylinder('x',-3.58,-1.88,[y,6.42],.48,.54,M.rubber,M.vent,8);
      p.cylinder('x',-3.05,-2.79,[y,6.42],.55,.55,M.steel,M.steel,8);
    }
  }else{
    // Field stowage rack stands clear of the side armor instead of being painted onto it.
    for(const side of [-1,1]){
      const y=side*(w+.10);
      p.slab(octagon(-4.9,y-.40,-1.17,y+.40,.16),6.19,.70,M.iron,M.stowage);
      for(const x of [-4.37,-2.04])p.slab(rect(x,y-.41,x+.22,y+.41),6.87,.10,M.steel);
    }
  }
  // Recessed commander's cupola, hinged hatch and separate optical head.
  p.cylinder('z',8.48,8.92,[-1.52,-1.12],2.05,2.04,M.iron,M.steel,detail?20:12);
  p.cylinder('z',8.91,9.24,[-1.52,-1.12],1.72,1.46,M.panel,M.trim,detail?18:12);
  p.slab(rect(-2.85,-1.4,-2.29,-.85),9.20,.29,M.iron,M.brightSteel);
  p.panel(-1.63,-2.17,-1.42,-.30,9.26,M.darkPaint);
  p.slab(rect(-1.39,-1.36,-.82,-1.05),9.25,.18,M.steel,M.brightSteel);
  p.slab(octagon(-1.44,1.28,.94,3.28,.30),8.5,.89,M.darkPaint,M.steel);
  p.slab(rect(-.91,1.63,.47,2.96),9.37,.12,M.iron,M.darkPaint);
  p.panel(-.16,1.77,.36,2.82,9.51,M.lens);
  if(detail){
    p.panel(.14,1.83,.25,2.68,9.52,M.brightSteel);
    p.slab(rect(.45,-3.38,2.32,-2.73),8.50,.26,M.panel,M.steel);
    p.panel(.76,-3.25,2.03,-2.97,8.79,M.lens);
    for(const x of [rear+1.65,2.1])for(const y of [-w+1.74,w-1.74])
      p.cylinder('z',8.50,8.65,[x,y],.24,.22,M.iron,M.brightSteel,6);
    // A low rear stowage bin and tie-downs retain the silhouette under a high camera.
    if(!scout){
      p.slab(octagon(rear+.8,-2.98,rear+1.77,3.02,.26),8.45,.5,M.stowage);
      for(const y of [-1.76,1.76])p.panel(rear+.79,y-.16,rear+1.80,y+.16,8.97,M.rubber);
    }
    for(const a of [.68,2.10,3.39,4.73,5.80]){
      const x=-1.52+1.78*Math.cos(a),y=-1.12+1.78*Math.sin(a);
      p.slab(octagon(x-.30,y-.18,x+.30,y+.18,.09),8.94,.21,M.iron,M.lens);
    }
    // Ventilation leaves, small bolted access panels and one whip socket on the bustle roof.
    const rearPad=skin==='heavy'?rear+2.18:rear+1.26;
    if(!scout){
      p.slab(octagon(rearPad,-2.06,rearPad+.91,.91,.16),8.52,.12,M.iron,M.vent);
      for(let i=0;i<5;i++)p.panel(rearPad+.12,-1.85+i*.50,rearPad+.81,-1.65+i*.50,8.66,M.steel);
    }
    p.cylinder('z',8.52,9.02,[rear+1.89,w-1.96],.48,.37,M.darkPaint,M.rubber,8);
    p.cylinder('z',9.0,10.22,[rear+1.89,w-1.96],.17,.075,M.iron,M.steel,6);
  }
}

function gun(p,weapon,detail) {
  const center=[0,8.85],n=detail?16:10;
  p.cylinder('y',-1.95,1.95,[4.20,8.05],1.42,1.42,M.darkPaint,M.steel,n);
  p.loft([{shape:octagon(2.45,-1.85,6.34,1.85,.44),z:7.06},
    {shape:octagon(3.03,-1.62,5.8,1.62,.40),z:9.65}],M.panel,M.barrel);
  if(weapon==='rail'||weapon==='phase'){
    for(const side of [-1,1]){
      const y=side*1.24;
      p.loft([{shape:octagon(5.62,y-.67,14.94,y+.67,.30),z:8.15},
        {shape:octagon(5.78,y-.60,14.81,y+.60,.24),z:9.43}],M.iron,M.steel);
      p.panel(7.12,y-.26,13.06,y+.26,9.46,weapon==='rail'?M.rail:M.phase);
    }
    return;
  }
  p.cylinder('x',5.45,8.55,center,1.14,1.03,M.barrel,M.iron,n);
  p.cylinder('x',6.12,6.73,center,1.25,1.25,M.steel,M.darkPaint,n);
  p.cylinder('x',8.45,9.18,center,1.18,1.13,M.darkPaint,M.steel,n);
  p.cylinder('x',9.11,12.32,center,.83,.74,M.barrel,M.brightSteel,n);
  p.cylinder('x',12.18,12.85,center,.96,1.19,M.steel,M.iron,n);
  p.cylinder('x',12.82,15.16,center,1.20,1.09,M.barrel,M.brightSteel,n);
  p.cylinder('x',15.17,15.19,center,.73,.73,M.vent,M.vent,n);
  if(detail)for(const side of [-1,1]){
    const y=side*1.132;
    p.face([[13.2,y,8.63],[14.16,y,8.63],[14.16,y,9.04],[13.2,y,9.04]],M.vent,[0,side,0]);
  }
}

export function armorMesh(skin, weapon, detail=true){
  skin=skin==='heavy'||skin==='scout'?skin:'classic';
  weapon=weapon==='rail'||weapon==='phase'?weapon:'shell';
  const key=skin+'-'+weapon+'-'+detail;
  if(!meshes.has(key)){
    const p=new Parts(),half=skin==='scout'?8.44:skin==='heavy'?10.30:9.37;
    hull(p,skin,half,detail);turret(p,skin,detail);gun(p,weapon,detail);
    const mesh=p.finish();mesh.key=key;
    meshes.set(key,mesh);
  }
  return meshes.get(key);
}
