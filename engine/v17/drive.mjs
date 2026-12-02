import {TICK_RATE,driveSpeed} from './config.mjs';
import {slide,wrap,canStand} from '../v16/physics.mjs';
import {beamPath} from './shot-path.mjs';

export {TICK_RATE,canStand,beamPath};

// 裁判与异地驾驶画面共用同一步转向、推进与滑墙。fraction 仅在显示帧内补足不足一拍的位移。
export function driveStep(tank,config,maze,tanks,turn,speed,fraction=1) {
  tank.angle=wrap(tank.angle+turn*config.turnSpeed/TICK_RATE*fraction);
  if(speed) {
    const distance=speed*driveSpeed(tank,config)/TICK_RATE*fraction;
    slide(maze,tank,Math.cos(tank.angle)*distance,Math.sin(tank.angle)*distance,tanks);
  }
}
