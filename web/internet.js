let invite=null;
function element(tag,text,cls) {
  const el=document.createElement(tag);
  if(text) el.textContent=text;
  if(cls) el.className=cls;
  return el;
}
function button(text,act,fn) {
  const b=element('button',text,'btn subtle');
  b.type='button';b.dataset.internetAction=act;b.onclick=fn;return b;
}
async function copy(text,input,status) {
  try {
    await navigator.clipboard.writeText(text);
    status.textContent='邀请已复制，可以发给朋友。';
  } catch {
    const inviteText=input.parentElement.querySelector('textarea')??element('textarea');
    inviteText.value=text;inviteText.readOnly=true;inviteText.setAttribute('aria-label','完整异地邀请');
    input.after(inviteText);inviteText.focus();inviteText.select();
    status.textContent='完整邀请已选中，按 Ctrl+C 复制。';
  }
}
function render() {
  if(!invite?.element?.isConnected) return;
  const {element:host,send,code}=invite, state=invite.internet??{};
  host.replaceChildren();
  if(!state.canManage) return;
  const title=element('strong','邀请异地好友');
  const note=element('p','','hint rule-line');note.setAttribute('role','status');
  host.append(title,note);
  if(state.status==='open') {
    note.textContent='把邀请发给朋友。加入后会测量直连和中继速度，自动使用较快线路。房主离开会关闭链接。';
    const input=element('input');
    input.value=state.url;input.readOnly=true;input.setAttribute('aria-label','异地邀请链接');
    const field=element('div',null,'copy-input');field.append(input);host.append(field);
    if(state.visitorPassword) {
      host.append(element('p','备用线路使用房主网络的公网 IP 作为访客密码。朋友若看到验证页，填写 '+state.visitorPassword+'。','hint'));
    }
    const buttons=element('div',null,'internet-actions');
    buttons.append(button('复制异地邀请','copy',()=>{
      const message='一起来玩迷宫坦克！\n'+state.url+'\n房间码：'+code+(state.visitorPassword?'\n通道访客密码：'+state.visitorPassword:'');
      void copy(message,input,note);
    }),button('关闭异地邀请','close',()=>send({type:'internetClose'})));
    host.append(buttons);
  } else if(state.status==='starting') {
    note.textContent=state.message||'正在连接公网服务…';
    host.append(button('取消连接','cancel',()=>send({type:'internetClose'})));
  } else {
    note.textContent=state.status==='error'?state.message:'朋友不在同一个 Wi-Fi 时，可为这个房间生成临时公网链接。';
    host.append(button(state.status==='error'?'重新连接':'生成异地邀请链接','open',()=>{
      invite.internet={...state,status:'starting'};render();send({type:'internetOpen'});
    }));
  }
}
window.addEventListener('arena:invite',event=>{invite=event.detail;render();});
window.addEventListener('arena:internet',event=>{
  if(!invite) return;
  invite.internet=event.detail;render();
});
