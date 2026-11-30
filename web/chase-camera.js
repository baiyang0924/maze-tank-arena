// 世界坐标的 +x 朝右、+y 朝下、+z 向上。相机始终停在所跟随车辆的斜后方。
const distance = 255;
const tilt = 57 * Math.PI / 180;
const cosTilt = Math.cos(tilt), sinTilt = Math.sin(tilt);
export const nearPlane = 24;
export const wallHeight = 4.7;
export const shotHeight = 8.85;
const smoothStates = new WeakMap();

export function forgetChase(canvas) {
  smoothStates.delete(canvas);
}

export function chasePose(canvas, state, focus, now, instant = false) {
  const key = [state.seed, state.round, focus.id].join('/');
  let pose = smoothStates.get(canvas);
  if (!pose || instant || pose.key !== key || state.tick < pose.tick || state.tick - pose.tick > 6 ||
      Math.hypot(focus.x - pose.x, focus.y - pose.y) > 55 || (now-pose.time>300 && state.tick!==pose.tick)) {
    pose = {key, x:focus.x, y:focus.y, angle:focus.angle};
    smoothStates.set(canvas, pose);
  } else if (state.tick!==pose.tick || focus.x !== pose.targetX || focus.y !== pose.targetY || focus.angle !== pose.targetAngle) {
    // 对已插值的车辆加轻微转向跟随，并跨越 ±π 走最短弧；冻结帧重画时相机不漂移。
    const dt = Math.min(120, Math.max(1, now - pose.time));
    const move = 1-Math.exp(-dt/48), turn = 1-Math.exp(-dt/65);
    pose.x += (focus.x-pose.x)*move;
    pose.y += (focus.y-pose.y)*move;
    pose.angle += Math.atan2(Math.sin(focus.angle-pose.angle), Math.cos(focus.angle-pose.angle))*turn;
  }
  Object.assign(pose,{tick:state.tick,time:now,targetX:focus.x,targetY:focus.y,targetAngle:focus.angle});
  return pose;
}

export function chaseLens(pose, width, height, maze) {
  const cos = Math.cos(pose.angle), sin = Math.sin(pose.angle);
  const edge = Math.min(cos>0 ? (maze.width-pose.x)/cos : cos<0 ? -pose.x/cos : Infinity,
    sin>0 ? (maze.height-pose.y)/sin : sin<0 ? -pose.y/sin : Infinity);
  // 车放在画面中线稍下，让车后也容得下超过一格的来弹；贴近外墙时再多留一点后视空间。
  return {x:pose.x,y:pose.y,cos,sin,cosTilt,sinTilt,distance,width,height,cx:width*.5,
    cy:height*(.59-.07*Math.max(0,1-edge/94)),f:Math.min(height*.89,width*1.18),
    eyeX:pose.x-cos*distance*cosTilt,eyeY:pose.y-sin*distance*cosTilt};
}

export function eyePoint(k, x, y, z=0) {
  const dx=x-k.x, dy=y-k.y, forward=dx*k.cos+dy*k.sin;
  return {right:-dx*k.sin+dy*k.cos, up:forward*sinTilt+z*cosTilt, depth:distance+forward*cosTilt-z*sinTilt};
}
export function screenPoint(k,p) {
  const scale=k.f/p.depth;
  return {x:k.cx+p.right*scale, y:k.cy-p.up*scale, scale, depth:p.depth};
}
export function project(k,x,y,z=0) {
  const p=eyePoint(k,x,y,z);
  return p.depth>=nearPlane ? screenPoint(k,p) : null;
}
function intersection(a,b) {
  const t=(nearPlane-a.depth)/(b.depth-a.depth);
  return {right:a.right+(b.right-a.right)*t,up:a.up+(b.up-a.up)*t,depth:nearPlane};
}
// 炮线折返时可能多次穿过相机背面，每段分别裁剪，避免把两个断点错误地连起来。
export function clipLine(k,a,b) {
  if (a.depth<nearPlane && b.depth<nearPlane) return null;
  return [screenPoint(k,a.depth<nearPlane?intersection(a,b):a),
    screenPoint(k,b.depth<nearPlane?intersection(a,b):b)];
}
export function clipFace(k,corners) {
  let last=corners.at(-1), points=[];
  for(const p of corners) {
    if((last.depth>=nearPlane)!==(p.depth>=nearPlane))points.push(screenPoint(k,intersection(last,p)));
    if(p.depth>=nearPlane)points.push(screenPoint(k,p));
    last=p;
  }
  return points;
}
