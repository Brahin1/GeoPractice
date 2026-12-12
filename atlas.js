const $ = id => document.getElementById(id);
const canvas = $('map');
const ctx = canvas.getContext('2d');
const hitContext = document.createElement('canvas').getContext('2d');
const projection = d3.geoEquirectangular().scale(960 / (2 * Math.PI)).translate([480, 240]);
const path = d3.geoPath(projection);
const palette = ['#dfb780','#acc292','#e7c997','#cda49a','#bbbd92','#e2b79c','#a9c6ad','#d7cba5'];
const regions = [
  ['Africa', 19, 1, 70], ['Asia', 89, 39, 104], ['Europe', 15, 53, 49],
  ['North America', -98, 43, 87], ['South America', -59, -17, 76], ['Oceania', 145, -22, 66]
];
const oceans = [['NORTH PACIFIC',-142,22],['SOUTH PACIFIC',-117,-30],['NORTH ATLANTIC',-36,32],['SOUTH ATLANTIC',-29,-27],['INDIAN OCEAN',77,-25],['ARCTIC OCEAN',78,81]];
let width, height, base, countries, states, cities, selected, target;
let transform = d3.zoomIdentity;
let pending = false;
const zoom = d3.zoom().scaleExtent([0.3,180]).on('zoom', e => {
  transform = e.transform;
  if (!pending) { pending = true; requestAnimationFrame(draw); }
});
const surface = d3.select(canvas).call(zoom);
function camera(lon,lat,k,animated=true) {
  const [x,y] = projection([lon,lat]);
  const t = d3.zoomIdentity.translate(width/2,height/2).scale(k).translate(-x,-y);
  const node = surface.interrupt();
  (animated ? node.transition().duration(620) : node).call(zoom.transform,t);
}
function reset() {
  selected = null;
  $('view').textContent = 'World view';
  if (!target) $('message').textContent = '';
  camera(0,13,base);
}
function resize() {
  const center = width ? projection.invert(transform.invert([width/2,height/2])) : [0,13];
  const level = base ? transform.k/base : 1;
  width = canvas.clientWidth; height = canvas.clientHeight;
  const ratio = Math.min(devicePixelRatio || 1,2);
  canvas.width = Math.round(width*ratio); canvas.height = Math.round(height*ratio);
  base = Math.min(width/960,height/380);
  zoom.scaleExtent([base,Math.max(150,base*80)]);
  camera(...center,base*level,false);
}
function draw() {
  pending = false;
  if (!countries || !width) return;
  const k = transform.k, detail = k / base;
  const ratio = canvas.width / width;
  ctx.setTransform(ratio,0,0,ratio,0,0);
  ctx.clearRect(0,0,width,height);
  ctx.save();ctx.translate(transform.x,transform.y);ctx.scale(k,k);
  ctx.strokeStyle = '#a2c9ce';ctx.lineWidth = 0.65/k;ctx.stroke(grid);
  const visible = item => item.bounds[1][0]*k+transform.x>=0 && item.bounds[0][0]*k+transform.x<=width && item.bounds[1][1]*k+transform.y>=0 && item.bounds[0][1]*k+transform.y<=height;
  const shown = countries.filter(visible);
  for (const item of shown) {
    ctx.fillStyle = item===selected ? '#eaa854' : item.color;
    ctx.fill(item.shape);
    ctx.strokeStyle='#74816d';ctx.lineWidth=0.75/k;ctx.stroke(item.shape);
  }
  const stateAlpha = Math.max(0,Math.min(1,(k-2)/1.2));
  if (stateAlpha) {
    ctx.globalAlpha=stateAlpha;ctx.strokeStyle='#828a72';ctx.lineWidth=0.8/k;ctx.setLineDash([3/k,2/k]);
    for(const item of states.filter(visible)) ctx.stroke(item.shape);
    ctx.setLineDash([]);ctx.globalAlpha=1;
  }
  ctx.restore();
  const occupied=[];
  function label(name,point,font,color,halo,alpha=1) {
    if(alpha<=0) return;
    const [x,y]=transform.apply(point);
    if(x<0 || y<6 || x>width || y>height-5) return;
    ctx.font=font;ctx.textAlign='center';ctx.textBaseline='middle';
    const half=ctx.measureText(name).width/2+3;
    if(occupied.some(b=>Math.abs(b.y-y)<14 && Math.abs(b.x-x)<half+b.half)) return;
    occupied.push({x,y,half});ctx.globalAlpha=Math.min(1,alpha);
    ctx.strokeStyle=halo;ctx.lineWidth=2.7;ctx.lineJoin='round';ctx.strokeText(name,x,y);
    ctx.fillStyle=color;ctx.fillText(name,x,y);ctx.globalAlpha=1;
  }
  for(const [name,lon,lat] of oceans) label(name,projection([lon,lat]),'italic 12px Georgia','#527e87','#c1dfe1');
  for(const item of shown) {
    if (target && item===target) continue;
    label(item.name,item.point,'600 12px Georgia','#314332','#ece3c6',Math.min(1,0.8+k-item.threshold));
  }
  for(const item of states) label(item.name,item.point,'12px Georgia','#3f4b38','#e6ddc6',stateAlpha);
  for(const city of cities) {
    const alpha=(k-city.threshold)/1.4;
    if(alpha>0) label((city.capital?'★ ':'• ')+city.name,city.point,'11px "Segoe UI", sans-serif',city.capital?'#773f30':'#37483b','#f3e7cf',alpha);
  }
  $('level').textContent=detail.toFixed(1)+'×';
}
const grid = new Path2D(path(d3.geoGraticule().step([15,15])()));
function makeItem(f) {
  return {name:f.properties.name,shape:new Path2D(path(f)),bounds:path.bounds(f),point:path.centroid(f),id:f.id};
}
function focus(item) {
  selected=item;
  const [[x0,y0],[x1,y1]]=item.bounds;
  const scale=Math.min(width*.76/Math.max(x1-x0,1),height*.76/Math.max(y1-y0,1));
  camera(...projection.invert(item.point),Math.min(150,Math.max(base*2.4,scale)));
  $('view').textContent=item.name;
  $('message').textContent=item.name;
}
function practice() {
  const pool=countries.filter(c=>c.threshold<1.1 && c!==target && c.name!=='Antarctica');
  target=pool[Math.floor(Math.random()*pool.length)];
  reset();$('practice').setAttribute('aria-pressed','true');$('explore').setAttribute('aria-pressed','false');
  $('message').textContent='Find '+target.name+' on the map';
}
function explore() {
  target=null;$('practice').setAttribute('aria-pressed','false');$('explore').setAttribute('aria-pressed','true');reset();
}
async function start() {
  const [world,us,data]=await Promise.all(['countries','states','labels'].map(n=>d3.json('assets/'+n+'.json')));
  const geometries=world.objects.countries.geometries;
  const adjacent=topojson.neighbors(geometries);
  const byId=new Map(Object.values(data.labels).filter(row=>row[4]!=='-99').map(row=>[row[4],row]));
  countries=topojson.feature(world,world.objects.countries).features.map(makeItem);
  countries.forEach((c,i)=>{
    const used=new Set(adjacent[i].map(j=>countries[j].color));
    c.color=palette.map((_,j)=>palette[(i+j)%palette.length]).find(color=>!used.has(color)) || palette[0];
    const row=byId.get(c.id)||data.labels[c.name];
    if(row){c.point=projection(row.slice(0,2));c.name=row[2];}
    if(!hitContext.isPointInPath(c.shape,...c.point)){
      const geometry=topojson.feature(world,geometries[i]).geometry;
      const rings=geometry.type==='MultiPolygon'?geometry.coordinates:[geometry.coordinates];
      const polygon=rings.map(coordinates=>({type:'Polygon',coordinates})).sort((a,b)=>path.area(b)-path.area(a))[0];
      const [[left,top],[right,bottom]]=path.bounds(polygon);
      const center=path.centroid(polygon);
      let distance=Infinity;
      for(let x=0;x<16;x++) for(let y=0;y<16;y++){
        const point=[left+(x+.5)*(right-left)/16,top+(y+.5)*(bottom-top)/16];
        const d=Math.hypot(point[0]-center[0],point[1]-center[1]);
        if(d<distance && hitContext.isPointInPath(c.shape,...point)){distance=d;c.point=point;}
      }
    }
    c.threshold=Math.min(6,Math.max(.2,(row?.[3]||4)*.53-.55));
  });
  countries.sort((a,b)=>a.threshold-b.threshold);
  states=topojson.feature(us,us.objects.states).features.map(makeItem);
  cities=data.cities.map(([name,coord,capital,pop])=>({name,point:projection(coord),capital,threshold:capital?2.6:pop>1000000?4:8})).sort((a,b)=>a.threshold-b.threshold);
  $('countries').replaceChildren(...countries.map(c=>new Option(c.name)));
  canvas.addEventListener('click',e=>{
    if(e.defaultPrevented) return;
    const [x,y]=transform.invert(d3.pointer(e,canvas));
    const item=countries.find(c=>hitContext.isPointInPath(c.shape,x,y));
    if(!item) return;
    if(target){
      if(item===target){const solved=target.name;practice();$('message').textContent='Correct! '+solved+' · Find '+target.name;}
      else $('message').textContent='That’s '+item.name+'. Find '+target.name;
    } else focus(item);
  });
  $('search').onsubmit=e=>{
    e.preventDefault();const q=$('query').value.trim().toLowerCase();
    const item=q && (countries.find(c=>c.name.toLowerCase()===q)||countries.find(c=>c.name.toLowerCase().startsWith(q)));
    if(item){if(target) explore();focus(item);}else $('message').textContent='Choose a country from the search list.';
  };
  $('practice').onclick=practice;$('explore').onclick=explore;$('home').onclick=reset;
  for(const [name,lon,lat,span] of regions){
    const b=document.createElement('button');b.textContent=name;b.onclick=()=>{
      selected=null;$('view').textContent=name;if(!target)$('message').textContent='';
      camera(lon,lat,Math.min(width/(span*2.7),height/(span*1.85)));
    };$('regions').append(b);
  }
  const step=f=>surface.transition().duration(300).call(zoom.scaleBy,f);
  $('plus').onclick=()=>step(1.65);$('minus').onclick=()=>step(1/1.65);
  canvas.onkeydown=e=>{
    const offsets={ArrowLeft:[80,0],ArrowRight:[-80,0],ArrowUp:[0,80],ArrowDown:[0,-80]};
    if(offsets[e.key]){e.preventDefault();surface.call(zoom.translateBy,...offsets[e.key].map(v=>v/transform.k));}
    if(['+','=','-'].includes(e.key))step(e.key==='-'?1/1.65:1.65);
  };
  $('message').textContent='';resize();new ResizeObserver(resize).observe(canvas);
}
start().catch(err=>{console.error(err);$('message').textContent='Map data could not load. Refresh to try again.';});


