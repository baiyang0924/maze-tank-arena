import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync,mkdirSync,mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {WebSocket} from 'ws';
import {startServer} from '../server/main.mjs';

const root = fileURLToPath(new URL('../',import.meta.url));
const bundled = join(root,'runtime','python','python.exe');
const python = process.env.ARENA_PYTHON || (process.platform==='win32' ? (existsSync(bundled) ? bundled : 'python') : 'python3');

async function roomTest(t,seats) {
  const home = join(root,'.data','sdk');
  mkdirSync(home,{recursive:true});
  const dataDir = mkdtempSync(join(home,'room-'));
  const service = startServer({host:'127.0.0.1',port:0,dataDir});
  await once(service.server,'listening');
  const http = 'http://127.0.0.1:'+service.server.address().port;
  const url = http.replace('http','ws')+'/ws';
  const sockets = [], children = [];
  t.after(async()=>{
    for (const socket of sockets) socket.terminate();
    for (const process of children) if (process.exitCode===null) process.kill();
    await service.close();
  });
  async function connect(){
    const ws = new WebSocket(url), history = [];
    sockets.push(ws);
    ws.on('message', bytes=>history.push(JSON.parse(bytes)));
    await once(ws,'open');
    return {
      send:msg=>ws.send(JSON.stringify(msg)),
      async wait(check) {
        const deadline=Date.now()+12000;
        while (Date.now()<deadline) {
          const error=history.find(msg=>msg.type==='error');
          assert.equal(error,undefined,error?.message);
          const first=history.findIndex(check);
          if(first!==-1) return history.splice(first,1)[0];
          await new Promise(resolve=>setTimeout(resolve,10));
        }
        throw Error('未收到预期房间事件；最近事件 '+history.slice(-6).map(msg=>msg.type).join(','));
      }
    };
  }
  const host=await connect();
  host.send({type:'create',config:{cols:8,rows:6,seed:303,targetScore:1,maxRounds:1,
    roundSeconds:5,selfDamage:false},seats:seats.map((type,i)=>({id:'p'+(i+1),type}))});
  const {code,seatIds}=await host.wait(m=>m.type==='welcome');
  const {room}=await host.wait(m=>m.type==='room');
  function bot(id,file){
    const args=[join(root,file),'--url',url,'--code',code,'--seat',id,'--key',room.algorithmKeys[id]];
    const child=spawn(python,args,{cwd:root,windowsHide:true,env:{...process.env,PYTHONUTF8:'1'},stdio:['ignore','pipe','pipe']});
    children.push(child);
    let output='';
    child.stdout.on('data',data=>{output+=data.toString('utf8');});
    child.stderr.on('data',data=>{output+=data.toString('utf8');});
    const exited=once(child,'exit').then(([status])=>({status,output}));
    return exited;
  }
  async function record(){
    const saved=await host.wait(m=>m.type==='saved');
    const response=await fetch(http+'/api/records/'+saved.id);
    assert.equal(response.status,200);
    return await response.json();
  }
  return {host,seatIds,code,connect,bot,record};
}

test('混合房间同步两名本地真人、远程真人、内置人机和两个 Python 策略', {timeout:18000}, async t=>{
  const types=['local','local','remote','bot','algorithm','algorithm'];
  const {host,seatIds,code,connect,bot,record}=await roomTest(t,types);
  assert.deepEqual(seatIds,['p1','p2']);
  const remote=await connect();
  remote.send({type:'join',code,role:'player',seatId:'p3'});
  assert.deepEqual((await remote.wait(m=>m.type==='welcome')).seatIds,['p3']);
  assert.equal((await remote.wait(m=>m.type==='room')).room.algorithmKeys,undefined);
  const bots=[bot('p5','bots/chase_bot.py'),bot('p6','bots/dodge_bot.py')];
  remote.send({type:'ready',value:true});
  await host.wait(m=>m.type==='room' && m.room.seats.slice(2).every(s=>s.ready && s.connected));
  host.send({type:'start'});
  await host.wait(m=>m.type==='state');
  host.send({type:'action',seatId:'p1',seq:1,action:{left:true,forward:true}});
  host.send({type:'action',seatId:'p2',seq:1,action:{right:true}});
  remote.send({type:'action',seatId:'p3',seq:1,action:{fire:true}});
  const rec=await record();
  assert.deepEqual(rec.seats.map(s=>s.type),types);
  const statuses=await Promise.all(bots);
  for (const result of statuses) assert.equal(result.status,0,result.output);
  assert.ok(rec.actions.some(frame=>frame[0]===5 && frame[1]===8 && frame[2]===16));
  for (const participant of rec.result.participants.slice(3)) {
    assert.ok(participant.algorithm.decisions>=1);
    assert.equal(participant.algorithm.exceptions,0);
    assert.equal(participant.algorithm.disconnects,0);
  }
  t.diagnostic('比赛 '+rec.id+' 共 '+rec.actions.length+' 帧，六席位动作已由服务器导出');
});

test('真实房间中算法超时、抛错、断开均自动松键并分别计数', {timeout:15000}, async t=>{
  const {host,bot,record}=await roomTest(t,['local','local','algorithm']);
  const child=bot('p3','tests/sdk_fault_bot.py');
  await host.wait(m=>m.type==='room' && m.room.seats[2].ready);
  host.send({type:'start'});
  const rec=await record();
  const status=await child;
  assert.equal(status.status,0,status.output);
  assert.match(status.output,/测试决策异常/u);
  const stats = rec.result.participants[2].algorithm;
  assert.ok(stats.timeouts>=1);
  assert.equal(stats.exceptions,1);
  assert.equal(stats.disconnects,1);
  assert.ok(stats.offlineDecisions>=1);
  // 位掩码 16 是开火。第二、三次观测故意超时、抛错，均应清空前一次开火。
  const masks=rec.actions.map(frame=>frame[2]);
  assert.deepEqual(masks.slice(0,12),[16,16,16,0,0,0,0,0,0,16,16,16]);
  assert.ok(masks.slice(12).every(mask=>mask===0));
  t.diagnostic(JSON.stringify(stats));
});
