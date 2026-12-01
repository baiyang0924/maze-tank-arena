import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {WebSocketServer} from 'ws';
import {createGame, observe, step} from '../engine/index.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const bundled = join(root,'runtime','python','python.exe');
const python = process.env.ARENA_PYTHON || (process.platform==='win32' ? (existsSync(bundled) ? bundled : 'python') : 'python3');

const testKey=id=>id==='p1'?'-'+'k'.repeat(31):'test-seat-'+id;
test('两个独立 Python 进程通过 WebSocket 交换观测和动作，完成真实引擎对局', {timeout: 30000}, async t => {
  const server = new WebSocketServer({port:0, host:'127.0.0.1'});
  const sockets = new Map(), children = [];
  t.after(() => {
    for (const peer of server.clients) peer.terminate();
    server.close();
    for (const child of children) if (child.exitCode === null) child.kill();
  });
  await once(server,'listening');
  const ready = new Promise((resolve,reject) => {
    server.on('connection', peer => {
      peer.once('message', bytes => {
        try {
          const msg = JSON.parse(bytes);
          assert.equal(msg.type,'algorithm');
          assert.equal(msg.code,'SDKTEST');
          assert.equal(msg.key,testKey(msg.seatId));
          sockets.set(msg.seatId,peer);
          peer.send(JSON.stringify({type:'welcome',role:'algorithm',seatIds:[msg.seatId]}));
          if (sockets.size === 2) resolve();
        } catch (err) { reject(err); }
      });
    });
  });
  const scripts = ['random_bot.py','dodge_bot.py'];
  for (const [i,script] of scripts.entries()) {
    const id = 'p'+(i+1);
    const child = spawn(python, [join(root,'bots',script),'--url','ws://127.0.0.1:'+server.address().port+'/ws',
      '--code','SDKTEST','--seat',id,'--key',testKey(id)], {
      cwd:root, windowsHide:true, env:{...process.env,PYTHONUTF8:'1'}, stdio:['ignore','ignore','pipe']
    });
    children.push(child);
  }
  // 如果解释器或 SDK 无法启动，立即返回其诊断，而非一直等候握手。
  const earlyExit = children.map(child => new Promise((_,reject) => {
    let diagnostic = '';
    child.stderr.on('data', bytes => { diagnostic+=bytes.toString('utf8'); });
    child.once('error',reject);
    child.once('exit',code => reject(new Error('算法过早退出 '+code+' '+diagnostic)));
  }));
  await Promise.race([ready,...earlyExit]);
  const game = createGame({cols:5,rows:4,targetScore:1,maxRounds:1,roundSeconds:20,seed:2401},
    [{id:'p1',type:'algorithm'},{id:'p2',type:'algorithm'}]);
  const decisions = new Map([['p1',0],['p2',0]]);
  while (game.phase !== 'finished' && game.tick < 610) {
    const entries = await Promise.race([Promise.all([...sockets.entries()].map(async ([id,peer]) => {
      const received = once(peer,'message');
      peer.send(JSON.stringify({type:'observe',frame:game.tick,observation:observe(game,id)}));
      const [bytes] = await received;
      const msg = JSON.parse(bytes);
      assert.equal(msg.type,'decision');
      assert.equal(msg.frame,game.tick);
      assert.equal(msg.error,undefined);
      assert.deepEqual(Object.keys(msg.action).sort(),['back','fire','forward','left','right']);
      assert.ok(Object.values(msg.action).every(value=>typeof value === 'boolean'));
      decisions.set(id, decisions.get(id)+1);
      return [id,msg.action];
    })),...earlyExit]);
    const actions = Object.fromEntries(entries);
    for (let frame=0; frame<3 && game.phase !== 'finished'; frame++) step(game,actions);
  }
  assert.equal(game.phase,'finished');
  assert.ok([...decisions.values()].every(n=>n>1));
  assert.ok(game.tanks.some(tank=>tank.stats.shots>0));
  const exits = children.map(child=>once(child,'exit'));
  for (const peer of sockets.values()) peer.send(JSON.stringify({type:'over',winners:game.winners}));
  assert.deepEqual((await Promise.all(exits)).map(([code])=>code),[0,0]);
  t.diagnostic(JSON.stringify({tick:game.tick,winners:game.winners,participants:game.tanks.map(tank=>({
    id:tank.id,decisions:decisions.get(tank.id),shots:tank.stats.shots,deaths:tank.stats.deaths
  }))}));
});
