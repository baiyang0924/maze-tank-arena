import {drawArmorTop} from './armor-render.js';
import {foundryFloor} from './foundry-floor.js';
import {paintPlanWalls} from './foundry-wall.js';
// 所有尺寸以迷宫世界单位绘制。背景和车体材质单独烘焙，以便动态层只画姿态和特效。
let texture;
function loadArt(name) {
  return new Promise(resolve=>{
    if(typeof Image==='undefined'){resolve(null);return;}
    const img=new Image();
    img.onload=()=>resolve(img);img.onerror=()=>resolve(null);
    img.src=new URL('./art/'+name,import.meta.url).href;
  });
}
// 图片随页面预载，可离线运行。首次绘制早于解码时，保留程序装甲和地坪。
export const artworkReady=Promise.all([
  loadArt('foundry-concrete.webp').then(img=>{texture=img;}),
]);
export function textureReady(){return Boolean(texture);}
export function paintDeck(c,maze) {
  foundryFloor(c,maze,texture);
}
export function paintArena(c,maze) {
  paintDeck(c,maze);paintPlanWalls(c,maze);
}
const sprites=new Map();
export function tankSprite(t) {
  const color=/^#[a-f\d]{6}$/i.test(t.color)?t.color:'#e4ae56';
  const barrel=/^#[a-f\d]{6}$/i.test(t.barrel)?t.barrel:color;
  const key=[color,barrel,t.skin,t.weapon==='rail'||t.weapon==='phase'?t.weapon:'shell'].join('.');
  if(sprites.has(key))return sprites.get(key);
  const size=40,res=5,canvas=document.createElement('canvas');
  canvas.width=size*res;canvas.height=size*res;
  const c=canvas.getContext('2d');c.setTransform(res,0,0,res,size*res/2,size*res/2);
  drawArmorTop(c,{...t,color,barrel},res);
  if(sprites.size>=96)sprites.delete(sprites.keys().next().value);
  sprites.set(key,canvas);return canvas;
}
