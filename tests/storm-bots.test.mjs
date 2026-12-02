import test from 'node:test';
import assert from 'node:assert/strict';
import {botAction,createGame,observe,step} from '../engine/index.mjs';

test('各档人机在圈边绕过实墙返回安全区，车头朝敌时也能倒车撤离',()=>{
  for(const difficulty of ['easy','normal','hard','laika','boss']){
    const game=createGame({cols:8,rows:5,maxBounces:0},[{},{}],28);
    game.maze={cols:8,rows:5,cell:64,width:512,height:320,walls:[{x1:128,y1:64,x2:128,y2:192}]};
    const [self,enemy]=game.tanks;
    Object.assign(self,{x:96,y:96,angle:Math.PI});
    Object.assign(enemy,{x:32,y:96,angle:Math.PI});
    // 固定圈线与炮口冷却，单测绕墙驾驶；物理移动仍通过真实 step 裁定。
    const storm={phase:'shrinking',x:288,y:96,radius:120,graceTicks:60,ticksUntilShrink:0};
    let command,roundedWall=false,entered=false;
    for(let i=0;i<165;i++){
      if(i%3===0){
        const observation=observe(game,self.id);
        observation.storm=storm;
        observation.enemies[0].cooldown=120;
        command={...botAction(observation,difficulty),fire:false};
      }
      step(game,{[self.id]:command});
      if(self.y<64||self.y>192)roundedWall=true;
      if(Math.hypot(self.x-storm.x,self.y-storm.y)<storm.radius){entered=true;break;}
    }
    assert.ok(roundedWall&&entered,difficulty+' 应经由通道进圈');
    Object.assign(self,{x:180,y:96,angle:Math.PI});
    const observation=observe(game,self.id);
    observation.storm=storm;
    observation.enemies[0].cooldown=120;
    assert.equal(botAction(observation,difficulty).back,true,difficulty+' 可以倒车进圈');
  }
});
