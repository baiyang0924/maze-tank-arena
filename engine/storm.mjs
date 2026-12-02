import {TICK_RATE} from './config.mjs';
import {BODY_RADIUS, randomStream} from './maze.mjs';

// 圈心落在中央四分之一区域的可行驶格内。相同地图与回合总是得到相同的圈。
export function stormPlan(g, key) {
  if (g.config.stormMode==='off') return null;
  const {cols,rows,cell,width,height}=g.maze, random=randomStream(key+'/storm');
  const coordinate=size=>{
    const first=Math.floor(size*3/8), last=Math.ceil(size*5/8)-1;
    const grid=first+Math.floor(random()*(last-first+1));
    return (grid+.5+(random()-.5)*.16)*cell;
  };
  const x=coordinate(cols), y=coordinate(rows), duration=g.config.roundSeconds*TICK_RATE;
  const initialRadius=Math.hypot(Math.max(x,width-x),Math.max(y,height-y));
  const start=Math.round(duration*(g.config.stormMode==='early'?.35:.60));
  return {x,y,initialRadius,start,duration};
}

export function stormState(plan, roundTick) {
  if (!plan) return null;
  const {x,y,initialRadius,start,duration}=plan;
  const ticksUntilShrink=Math.max(0,start-roundTick);
  const phase=ticksUntilShrink===0?'shrinking':ticksUntilShrink<=5*TICK_RATE?'warning':'waiting';
  const progress=Math.max(0,Math.min(1,(roundTick-start)/(duration-start)));
  return {phase,x,y,radius:initialRadius+(BODY_RADIUS-initialRadius)*progress,ticksUntilShrink,graceTicks:2*TICK_RATE};
}

export function closestSides(tanks, storm, side) {
  const distances=tanks.map(t=>Math.hypot(t.x-storm.x,t.y-storm.y));
  const nearest=Math.min(...distances);
  return new Set(tanks.filter((t,i)=>distances[i]<=nearest+1e-7).map(side));
}
