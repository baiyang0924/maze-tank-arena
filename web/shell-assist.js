// 每段使用固定的屏幕线宽和虚线间距，细线与实际炮弹、蓄能光束可同时辨认。
export function drawShellGuide(c, points, scale = 1, fan = false) {
  if (points.length < 2) return;
  c.save();
  c.lineWidth = (fan ? .9 : 1)/scale;
  c.lineCap = 'round';
  c.setLineDash([3.5/scale, 5.3/scale]);
  c.strokeStyle = '#9dbbab';
  for (let i=1; i<points.length; i++) {
    const a=points[i-1], b=points[i];
    c.globalAlpha=Math.max(.31,.55-(i-1)*.06)*(fan ? .75 : 1);
    c.beginPath();
    c.moveTo(a.x,a.y); c.lineTo(b.x,b.y); c.stroke();
  }
  c.setLineDash([]);
  c.globalAlpha=fan ? .38 : .53;
  c.lineWidth=.9/scale;
  const r=1.85/scale;
  for (const p of points.slice(1,fan ? Math.min(2,points.length-1) : -1)) {
    c.beginPath(); c.moveTo(p.x,p.y-r); c.lineTo(p.x+r,p.y);
    c.lineTo(p.x,p.y+r); c.lineTo(p.x-r,p.y); c.closePath();
    c.stroke();
  }
  // 发射口几乎抵到墙、又不允许反弹时，这个短标记仍能指明终点。
  const end=points.at(-1);
  c.globalAlpha=fan ? .34 : .49;
  c.beginPath(); c.arc(end.x,end.y,1.3/scale,0,2*Math.PI); c.stroke();
  c.restore();
}
