import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
test('三名算法完成双循环，地图互换、训练/测试隔离，录像复核整表', {timeout:60000},async()=>{
  const temp=path.join(root,'.data','tournament-tests');
  fs.mkdirSync(temp,{recursive:true});
  const dir=fs.mkdtempSync(path.join(temp,'run-'));
  const config=path.join(dir,'rules.json');
  const competitors=[{name:'模板',script:'bots/my_bot.py'},{name:'随机',script:'bots/random_bot.py'},{name:'首领',difficulty:'boss'}];
  fs.writeFileSync(config,JSON.stringify({games:6,split:'test',mapsPerSplit:4,stormMode:'early',roundSeconds:5,cols:4,rows:4,competitors}));
  const run=split=>{
    const data=path.join(dir,split);
    const result=spawnSync(process.execPath,['scripts/tournament.mjs','--config',config,'--data',data,'--split',split],
      {cwd:root,encoding:'utf8',windowsHide:true,timeout:45000});
    assert.equal(result.status,0,result.stdout+result.stderr);
    const last=fs.readFileSync(path.join(data,'tournaments','latest.txt'),'utf8');
    return JSON.parse(fs.readFileSync(path.join(last,'report.json')));
  };
  const a=run('train'),b=run('test');
  assert.equal(b.total,6);assert.ok(a.games.every(x=>!b.games.some(y=>x.seed===y.seed)));
  const {RecordStore}=await import('../server/records.mjs');
  const db=new RecordStore(path.join(dir,'test','records'));
  assert.equal(db.index.length,6);
  for(let i=0;i<b.total;i+=2){
    const [x,y]=b.games.slice(i,i+2);
    assert.equal(x.seed,y.seed);assert.equal(x.spawnOffset,0);assert.equal(y.spawnOffset,1);
    assert.deepEqual(x.competitors,y.competitors);
  }
  for(const game of b.games){
    const rec=db.get(game.record).rec;
    assert.equal(rec.config.stormMode,'early');
    const end=db.frames(rec.id,rec.actions.length,1).state;
    assert.equal(end.phase,'finished');assert.deepEqual(end.winners,rec.result.winners);
  }
  for(const s of Object.values(b.totals)){
    assert.equal(s.games,4);assert.equal(s.unresolved,0);
    assert.ok(s.wins95[0]<=s.winsRate && s.wins95[1]>=s.winsRate);
  }
});
