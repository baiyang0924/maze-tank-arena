import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {WebSocketServer} from 'ws';
import {Rooms} from './rooms.mjs';
import {RecordStore} from './records.mjs';
import {DEFAULT_CONFIG} from '../engine/index.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.ico':'image/x-icon','.woff2':'font/woff2'};
function addresses(port) {
  return Object.entries(os.networkInterfaces()).sort(([a],[b])=>Number(/wlan|wi-fi/i.test(b))-Number(/wlan|wi-fi/i.test(a)))
    .flatMap(([,arr])=>arr.filter(i=>i.family==='IPv4'&&!i.internal&&!i.address.startsWith('169.254.')).map(i=>'http://'+i.address+':'+port));
}
export function startServer({port=Number(process.env.PORT??8787),host=process.env.HOST??'0.0.0.0',dataDir=process.env.ARENA_DATA??path.join(root,'data')}={}) {
  const store=new RecordStore(path.join(dataDir,'records')), rooms=new Rooms(store,[]);
  function reply(res,code,body,headers={}) {
    res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers});
    res.end(typeof body==='string' ? body : JSON.stringify(body));
  }
  const web=path.resolve(root,'web');
  const server=http.createServer((req,res)=>{
    try {
      if(req.method!=='GET' && req.method!=='HEAD') return reply(res,405,{message:'请求方式无效'});
      const url=new URL(req.url,'http://localhost'),route=decodeURIComponent(url.pathname);
      if(route==='/api/info') return reply(res,200,{app:'tank-trouble-arena',version:1,defaultConfig:DEFAULT_CONFIG,maxSeats:16,lan:rooms.lan});
      if(route.startsWith('/api/')) store.refresh();
      if(route==='/api/records') return reply(res,200,{records:store.index});
      if(route==='/api/leaderboard') return reply(res,200,{players:store.leaderboard()});
      if(route.startsWith('/api/replays/')) {
        const tick=Number(url.searchParams.get('tick')??0),count=Number(url.searchParams.get('count')??1);
        if(!Number.isSafeInteger(tick)||tick<0||!Number.isInteger(count)||count<1||count>120) return reply(res,400,{message:'回放帧范围无效'});
        const payload=store.frames(route.slice(13),tick,count);
        return reply(res,payload?200:404,payload??{message:'未找到录像'});
      }
      if(route.startsWith('/api/records/')) {
        const id=route.slice(13),entry=store.get(id);
        return reply(res,entry?200:404,entry?.rec??{message:'未找到对局'},{'Content-Disposition':'attachment; filename="arena-match.json"'});
      }
      const file=path.resolve(web,'.'+(route==='/'?'/index.html':route));
      if(!file.startsWith(web+path.sep)||!mime[path.extname(file)]||!fs.existsSync(file)||!fs.statSync(file).isFile()) return reply(res,404,{message:'未找到页面'});
      res.writeHead(200,{'Content-Type':mime[path.extname(file)],'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
      if(req.method==='HEAD') return res.end();
      fs.createReadStream(file).on('error',()=>res.destroy()).pipe(res);
    } catch(err) {console.error('请求异常',err.message);if(!res.headersSent) reply(res,400,{message:'请求无法处理'});else res.end();}
  });
  const wss=new WebSocketServer({noServer:true,maxPayload:16*1024,perMessageDeflate:false});
  server.on('upgrade',(req,socket,head)=>{
    let ok=req.url==='/ws' && wss.clients.size<400;
    if(req.headers.origin) {
      try {ok=ok && new URL(req.headers.origin).host===req.headers.host;} catch {ok=false;}
    }
    if(!ok) return socket.destroy();
    wss.handleUpgrade(req,socket,head,ws=>wss.emit('connection',ws));
  });
  wss.on('connection',ws=>{
    let quota=180,last=Date.now();
    ws.alive=true;ws.on('pong',()=>{ws.alive=true;});
    ws.on('error',()=>{});
    ws.on('message',(data,binary)=>{
      const now=Date.now();quota=Math.min(180,quota+(now-last)*0.12)-1;last=now;
      if(quota<0 || binary) return ws.close(1008,'message limit');
      try {rooms.receive(ws,JSON.parse(data.toString()));}
      catch(err) {if(ws.readyState===1) ws.send(JSON.stringify({type:'error',message:err.message}));}
    });
    ws.on('close',()=>rooms.disconnect(ws));
  });
  const clock=setInterval(()=>rooms.update(),8);
  const heartbeat=setInterval(()=>{for (const s of wss.clients) {if(!s.alive) s.terminate();else{s.alive=false;s.ping();}}},15000);
  server.on('close',()=>{clearInterval(clock);clearInterval(heartbeat);});
  server.on('error',err=>{clearInterval(clock);clearInterval(heartbeat);console.error('启动失败：',err.message);});
  server.listen(port,host,()=>{
    rooms.lan=process.env.ARENA_PUBLIC==='1'?[]:addresses(server.address().port);
    console.log(new Date().toISOString(),'迷宫坦克竞技场已启动',server.address(),rooms.lan);
  });
  return {server,rooms,store,close(){for(const s of wss.clients) s.terminate();wss.close();return new Promise(resolve=>server.close(resolve));}};
}
if(process.argv[1] && import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href) startServer();
