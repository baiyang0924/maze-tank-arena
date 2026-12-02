import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {WebSocketServer} from 'ws';
import {once} from 'node:events';
import {DirectLinks} from './direct-links.mjs';
import {Rooms} from './rooms.mjs';
import {InternetInvites} from './invites.mjs';
import {RecordStore} from './records.mjs';
import {DEFAULT_CONFIG} from '../engine/index.mjs';
import manifest from '../package.json' with {type:'json'};

const root=fileURLToPath(new URL('../',import.meta.url));
const browserPhysics = new Set(['/engine/shot-path.mjs','/engine/physics.mjs','/engine/maze.mjs','/engine/drive.mjs','/engine/config.mjs']);
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.ico':'image/x-icon','.woff2':'font/woff2'};
function addresses(port) {
  return Object.entries(os.networkInterfaces()).sort(([a],[b])=>Number(/wlan|wi-fi/i.test(b))-Number(/wlan|wi-fi/i.test(a)))
    .flatMap(([,arr])=>arr.filter(i=>i.family==='IPv4'&&!i.internal&&!i.address.startsWith('169.254.')).map(i=>'http://'+i.address+':'+port));
}
export function startServer({port=Number(process.env.PORT??8787),host=process.env.HOST??'0.0.0.0',dataDir=process.env.ARENA_DATA??path.join(root,'data'),tunnelProvider}={}) {
  const store=new RecordStore(path.join(dataDir,'records'));
  const invites=new InternetInvites(makeGateway,tunnelProvider);
  const rooms=new Rooms(store,[],invites);
  const links=new DirectLinks(rooms);
  function reply(res,code,body,headers={}) {
    res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers});
    res.end(typeof body==='string' ? body : JSON.stringify(body));
  }
  const web=path.resolve(root,'web');
  function serve(req,res,sharedRoom=null) {
    try {
      if(req.method!=='GET' && req.method!=='HEAD') return reply(res,405,{message:'请求方式无效'});
      const url=new URL(req.url,'http://localhost'),route=decodeURIComponent(url.pathname);
      if(route==='/api/info') return reply(res,200,{app:'tank-trouble-arena',version:1,release:manifest.version,features:{directPlay:true,shellGuides:true},defaultConfig:DEFAULT_CONFIG,maxSeats:16,lan:sharedRoom?[]:rooms.lan,sharedRoom:sharedRoom?.code});
      if(route.startsWith('/api/')) store.refresh();
      if(route==='/api/records' || route==='/api/leaderboard') {
        const records=sharedRoom?store.index.filter(r=>sharedRoom.records.has(r.id)):store.index;
        return reply(res,200,route==='/api/records'?{records}:{players:store.leaderboard(records)});
      }
      if(route.startsWith('/api/replays/')) {
        if(sharedRoom && !sharedRoom.records.has(route.slice(13))) return reply(res,404,{message:'未找到本房间的录像'});
        const tick=Number(url.searchParams.get('tick')??0),count=Number(url.searchParams.get('count')??1);
        if(!Number.isSafeInteger(tick)||tick<0||!Number.isInteger(count)||count<1||count>120) return reply(res,400,{message:'回放帧范围无效'});
        const payload=store.frames(route.slice(13),tick,count);
        return reply(res,payload?200:404,payload??{message:'未找到录像'});
      }
      if(route.startsWith('/api/records/')) {
        if(sharedRoom && !sharedRoom.records.has(route.slice(13))) return reply(res,404,{message:'未找到本房间的记录'});
        const id=route.slice(13),entry=store.get(id);
        return reply(res,entry?200:404,entry?.rec??{message:'未找到对局'},{'Content-Disposition':'attachment; filename="arena-match.json"'});
      }
      const base=browserPhysics.has(route)?path.resolve(root):web;
      const file=path.resolve(base,'.'+(route==='/'?'/index.html':route));
      if(!file.startsWith(base+path.sep)||!mime[path.extname(file)]||!fs.existsSync(file)||!fs.statSync(file).isFile()) return reply(res,404,{message:'未找到页面'});
      res.writeHead(200,{'Content-Type':mime[path.extname(file)],'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
      if(req.method==='HEAD') return res.end();
      fs.createReadStream(file).on('error',()=>res.destroy()).pipe(res);
    } catch(err) {console.error('请求异常',err.message);if(!res.headersSent) reply(res,400,{message:'请求无法处理'});else res.end();}
  }
  const server=http.createServer((req,res)=>serve(req,res));
  const wss=new WebSocketServer({noServer:true,maxPayload:16*1024,perMessageDeflate:false});
  function upgrade(req,socket,head,sharedRoom=null,shareOrigin=null) {
    let ok=req.url==='/ws' && wss.clients.size<400;
    if(req.headers.origin) {
      try {ok=ok && (new URL(req.headers.origin).host===req.headers.host || (sharedRoom && req.headers.origin===shareOrigin));} catch {ok=false;}
    }
    if(!ok) return socket.destroy();
    wss.handleUpgrade(req,socket,head,ws=>{
      ws.sharedRoom=sharedRoom;
      ws.wan=Boolean(sharedRoom) || process.env.ARENA_PUBLIC==='1';
      const addr=socket.remoteAddress?.replace(/^::ffff:/,'');
      const local=addr==='127.0.0.1' || addr==='::1';
      // 网页必须来自开服电脑的环回地址。公网房间的专用入口永远不能管理隧道。
      ws.localOwner=!sharedRoom && local && /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(req.headers.host??'')
        && !req.headers.forwarded && !req.headers['x-forwarded-for'] && process.env.ARENA_PUBLIC!=='1';
      wss.emit('connection',ws);
    });
  }
  server.on('upgrade',(req,socket,head)=>upgrade(req,socket,head));
  async function makeGateway(room,getOrigin) {
    const gate=http.createServer((req,res)=>serve(req,res,room));
    gate.on('upgrade',(req,socket,head)=>upgrade(req,socket,head,room,getOrigin()));
    gate.listen(0,'127.0.0.1');
    await once(gate,'listening');
    return {port:gate.address().port,close(){
      for(const ws of wss.clients) if(ws.sharedRoom===room) ws.terminate();
      return new Promise(resolve=>{gate.close(resolve);gate.closeAllConnections();});
    }};
  }
  wss.on('connection',ws=>{
    let quota=180,last=Date.now();
    ws.alive=true;ws.on('pong',()=>{ws.alive=true;});
    ws.on('error',()=>{});
    ws.on('message',(data,binary)=>{
      if(binary)return ws.close(1008,'message limit');
      const now=Date.now();
      quota=Math.min(180,quota+(now-last)*0.12)-1;last=now;
      if(quota<0)return ws.close(1008,'message limit');
      try {
        const m=JSON.parse(data.toString());
        if(m?.type==='direct:up' && ws.localOwner && links.forwarded(ws,m)){quota++;return;}
        if(typeof m?.type==='string' && m.type.startsWith('direct:'))links.receive(ws,m);
        else {
          if(m?.type==='leave')links.disconnect(ws);
          rooms.receive(ws,m);
        }
      }
      catch(err) {if(ws.readyState===1) ws.send(JSON.stringify({type:'error',message:err.message}));}
    });
    ws.on('close',()=>{links.disconnect(ws);rooms.disconnect(ws);});
  });
  const clock=setInterval(()=>rooms.update(),8);
  const heartbeat=setInterval(()=>{for (const s of wss.clients) {if(!s.alive) s.terminate();else{s.alive=false;s.ping();}}},15000);
  server.on('close',()=>{clearInterval(clock);clearInterval(heartbeat);});
  server.on('error',err=>{clearInterval(clock);clearInterval(heartbeat);console.error('启动失败：',err.message);});
  server.listen(port,host,()=>{
    rooms.lan=process.env.ARENA_PUBLIC==='1'?[]:addresses(server.address().port);
    console.log(new Date().toISOString(),'迷宫坦克竞技场已启动',server.address(),rooms.lan);
  });
  return {server,rooms,store,async close(){await invites.closeAll();for(const s of wss.clients) s.terminate();wss.close();return new Promise(resolve=>server.close(resolve));}};
}
if(process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) startServer();
