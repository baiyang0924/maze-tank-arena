// 通过同一个公开入口完成两个真实 WebSocket 客户端的席位、开火和终局测试。
import {WebSocket} from 'ws';
import {once} from 'node:events';
import assert from 'node:assert/strict';
const origin=process.argv[2]??'http://127.0.0.1:8787';
const url=origin.replace(/^http/,'ws')+'/ws';
const sockets=[];
const timer=setTimeout(()=>{console.error('网络验证超时');process.exit(1);},45000);
async function client(){
  const ws=new WebSocket(url,{handshakeTimeout:10000,headers:{'bypass-tunnel-reminder':'1',Origin:origin}});
  const messages=[];
  ws.on('message',s=>messages.push(JSON.parse(s)));sockets.push(ws);
  await once(ws,'open');
  return {send(m){ws.send(JSON.stringify(m));},async take(test){
    for(let n=0;n<500;n++){const index=messages.findIndex(test);if(index>=0)return messages.splice(index,1)[0];
      const error=messages.find(m=>m.type==='error');if(error)throw Error(error.message);
      await new Promise(r=>setTimeout(r,35));}
    throw Error('未收到预期消息：'+messages.map(m=>m.type).slice(-10));
  }};
}
try{
  const [host,guest]=await Promise.all([client(),client()]);
  host.send({type:'create',seats:[{id:'p1',name:'甲',type:'local'},{id:'p2',name:'乙',type:'remote'}],
    config:{seed:0,cols:4,rows:4,roundSeconds:15,maxRounds:1,targetScore:1,bulletSpeed:580,selfDamage:false}});
  const {code}=await host.take(m=>m.type==='welcome');
  guest.send({type:'join',code,role:'player'});await guest.take(m=>m.type==='welcome');
  guest.send({type:'ready',value:true});await host.take(m=>m.type==='room' && m.room.seats[1].ready);
  host.send({type:'start'});await host.take(m=>m.type==='state');
  host.send({type:'action',seq:1,seatId:'p1',action:{fire:true}});
  const [x,y]=await Promise.all([host,guest].map(c=>c.take(m=>m.type==='state'&&m.state.phase==='finished')));
  assert.deepEqual(x.state.winners,['p1']);assert.deepEqual(y.state,x.state);
  assert.equal(x.state.tanks[0].stats.kills,1);assert.equal(x.state.tanks[0].score,1);
  const saved=await guest.take(m=>m.type==='saved');
  console.log(JSON.stringify({verifiedAt:new Date().toISOString(),origin,clients:2,phase:x.state.phase,
    kills:1,score:1,bothClientsAgree:true,tick:x.state.tick,record:saved.id},null,2));
}finally{clearTimeout(timer);sockets.forEach(ws=>ws.terminate());}
