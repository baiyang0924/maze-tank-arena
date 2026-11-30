import test from 'node:test';
import assert from 'node:assert/strict';
import {Rooms} from '../server/rooms.mjs';
import {cleanAction,cleanSeats,mask} from '../server/protocol.mjs';
import {DEFAULT_CONFIG} from '../engine/index.mjs';
const socket=()=>({readyState:1,bufferedAmount:0,log:[],send(data){this.log.push(JSON.parse(data));}});
function setup() {
  const rooms=new Rooms({},[]),host=socket();
  rooms.receive(host,{type:'create',config:{seed:8},seats:[{type:'local'},{type:'remote'}]});
  const r=rooms.clients.get(host).room,remote=socket(),viewer=socket();
  rooms.receive(remote,{type:'join',code:r.code,role:'player'});
  rooms.receive(viewer,{type:'join',code:r.code,role:'spectator'});
  return {rooms,r,host,remote,viewer};
}
test('席位边界、观众权限、重复动作与未准备席位',()=>{
  assert.throws(()=>cleanSeats([{type:'local'}],DEFAULT_CONFIG));
  assert.throws(()=>cleanAction({score:5}));
  assert.throws(()=>cleanAction({fire:1}));
  const {rooms,r,host,remote,viewer}=setup();
  assert.throws(()=>rooms.receive(host,{type:'start'}),/准备/);
  rooms.receive(remote,{type:'ready',value:true});rooms.receive(host,{type:'start'});
  const game=r.game;
  rooms.receive(host,{type:'start'});assert.equal(r.game,game);
  for(const ws of [remote,viewer]) {
    assert.throws(()=>rooms.receive(ws,{type:'action',seatId:'p1',seq:1,action:{fire:true}}),/自己的/);
    assert.throws(()=>rooms.receive(ws,{type:'pause'}),/房主/);
  }
  rooms.receive(host,{type:'action',seatId:'p1',seq:2,action:{forward:true}});
  rooms.receive(host,{type:'action',seatId:'p1',seq:1,action:{fire:true}});
  assert.equal(mask(r.inputs.p1),1);
  rooms.receive(host,{type:'pause'});assert.deepEqual(r.inputs,{});
  rooms.receive(host,{type:'resumeGame'});assert.equal(r.game,game);
  rooms.receive(host,{type:'regenerate'});assert.notEqual(r.game.seed,game.seed);
  const nextSeed=r.game.seed;
  rooms.receive(host,{type:'lobby'});rooms.receive(host,{type:'lobby'});
  assert.equal(r.game,null);
  rooms.receive(remote,{type:'ready',value:true});rooms.receive(host,{type:'start'});
  assert.equal(r.game.seed,nextSeed);assert.equal(r.game.tick,0);
});
test('观众可恢复身份；房主断线暂停，60秒到期后释放房间',()=>{
  const {rooms,r,host,remote,viewer}=setup();
  const key=rooms.clients.get(viewer).token;rooms.disconnect(viewer);
  const v2=socket();rooms.receive(v2,{type:'resume',code:r.code,token:key});
  assert.deepEqual(rooms.clients.get(v2).ids,[]);
  rooms.receive(remote,{type:'ready',value:true});rooms.receive(host,{type:'start'});
  const hostKey=r.host.token;rooms.disconnect(host);assert.equal(r.phase,'paused');
  const h2=socket();rooms.receive(h2,{type:'resume',code:r.code,token:hostKey});assert.equal(r.phase,'playing');
  rooms.disconnect(h2);r.host.since-=61000;rooms.update();assert.equal(rooms.rooms.size,0);
});
