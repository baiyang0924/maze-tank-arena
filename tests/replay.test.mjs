import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import * as current from '../engine/index.mjs';
import {createGame,snapshot,normalizeConfig} from '../engine/index.mjs';
import {RecordStore,recording,advance} from '../server/records.mjs';
import {metrics} from '../server/protocol.mjs';
import * as v17 from '../engine/v17/index.mjs';
import * as v16 from '../engine/v16/index.mjs';
import * as v15 from '../engine/v15/index.mjs';
import * as v14 from '../engine/v14/index.mjs';
import * as v13 from '../engine/v13/index.mjs';
import * as v11 from '../engine/v11/index.mjs';
import * as v1 from '../engine/v1/index.mjs';
for(const engine of [v1,v11,v13,v14,v15,v16,v17]) test('按原来的规则和快照格式回放 '+(engine.ENGINE_VERSION??'1.0.0')+' 实战',()=>{
  const base=fileURLToPath(new URL('../.data/replay-tests/',import.meta.url));
  fs.mkdirSync(base,{recursive:true});
  const db=new RecordStore(fs.mkdtempSync(path.join(base,'legacy-')));
  const config=engine.normalizeConfig({cols:4,rows:4,seed:0,targetScore:1,maxRounds:1,roundSeconds:5,selfDamage:false});
  const seats=[{type:'local',id:'p1'},{type:'remote',id:'p2'}];
  const g=engine.createGame(config,seats,0),rec=recording(config,seats,0);
  rec.engineVersion=engine.ENGINE_VERSION??'1.0.0';
  while(g.phase!=='finished') {engine.step(g,{p1:{fire:true}});rec.actions.push([16,0]);}
  db.save(rec,g,{p1:metrics(),p2:metrics()},'LEGACY');
  assert.deepEqual(db.frames(rec.id,g.tick,1).state,engine.snapshot(g));
});
test('跨越30秒的录像存档从恢复点往前/往后跳转，结果逐帧一致',()=>{
  const base=fileURLToPath(new URL('../.data/replay-tests/',import.meta.url));
  fs.mkdirSync(base,{recursive:true});
  const dir=fs.mkdtempSync(path.join(base,'run-'));
  const config=normalizeConfig({seed:3,maxRounds:1,roundSeconds:32,stormMode:'off',powerups:true,selfDamage:false});
  const seats=[{id:'p1',type:'local'},{id:'p2',type:'local'}];
  const game=createGame(config,seats,3),rec=recording(config,seats,3),expected=new Map();
  const ticks=[0,1,895,898,900,901,958,960];
  while(game.phase!=='finished'){
    if(ticks.includes(game.tick))expected.set(game.tick,snapshot(game));
    advance(game,rec,{p1:{right:game.tick%8===0,forward:game.tick%9===0}});
  }
  expected.set(game.tick,snapshot(game));
  assert.equal(rec.checkpoints.length,1);
  const store=new RecordStore(dir);store.save(rec,game,{p1:metrics(),p2:metrics()},'TEST');
  const cold=new RecordStore(dir);
  for(const tick of [958,898,901,0,960,1,900,895]) assert.deepEqual(cold.frames(rec.id,tick,1).state,expected.get(tick));
});

test('自然拾取后的地雷库存和光束瞄线、放电特效支持录像逐帧和倒带，1.3 仍使用单雷直线',()=>{
  const base=fileURLToPath(new URL('../.data/replay-tests/',import.meta.url));
  fs.mkdirSync(base,{recursive:true});
  for(const [engine,kind] of [[current,'rail'],[current,'phase'],[current,'mine'],[v13,'rail'],[v13,'mine']]){
    const db=new RecordStore(fs.mkdtempSync(path.join(base,'supplies-')));
    const config=engine.normalizeConfig({cols:4,rows:4,seed:10,powerups:true,powerupPool:[kind],
      powerupSeconds:1,maxRounds:1,roundSeconds:10,selfDamage:false});
    const seats=[{id:'p1',type:'local'},{id:'p2',type:'local'}],g=engine.createGame(config,seats,10);
    const rec=recording(config,seats,10);rec.engineVersion=engine.ENGINE_VERSION;
    const samples=new Map();let firedAt,loadedAt;
    while(g.phase!=='finished') {
      const p=g.tanks[0], action=p.weapon && !firedAt && loadedAt!==undefined?{fire:true}:{forward:!loadedAt};
      if(action.fire)firedAt=g.tick+1;
      engine.step(g,{p1:action});
      rec.actions.push([action.fire?16:action.forward?1:0,0]);
      if(g.tanks[0].weapon && loadedAt===undefined)loadedAt=g.tick;
      if(loadedAt && g.tick<=loadedAt+25)samples.set(g.tick,engine.snapshot(g));
    }
    assert.ok(firedAt && loadedAt);
    const equipped=samples.get(loadedAt).tanks[0], fired=samples.get(firedAt);
    if(kind==='mine'){
      assert.equal(fired.tanks[0].weapon,engine===v13?null:'mine');
      if(engine===current)assert.equal(fired.tanks[0].weaponAmmo,4);
    }else if(engine===current){
      assert.ok(equipped.aimPath?.length>=2);
      assert.deepEqual(fired.bullets.find(b=>b.kind===kind).path,equipped.aimPath);
      assert.ok([...samples.values()].some(s=>s.flashes.some(f=>f.kind===kind)));
    }else{
      assert.equal(equipped.aimPath,undefined);assert.equal(fired.bullets[0].path,undefined);
    }
    db.save(rec,g,{p1:metrics(),p2:metrics()},'POWER');
    for(const [tick,expected] of [...samples].reverse())assert.deepEqual(db.frames(rec.id,tick,1).state,expected);
  }
});
