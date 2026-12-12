/* Cartographic illustrations use the same boundaries as the interactive map. */
function atlasIllustrations(features, buttons) {
  const globe = document.getElementById('globe');
  globe.width = globe.height = 800;
  const brush = globe.getContext('2d');
  brush.scale(2,2);
  const center = 200, radius = 156;
  const globeProjection = d3.geoOrthographic().rotate([-17,-15]).translate([center,center]).scale(radius);
  const pen = d3.geoPath(globeProjection,brush);
  function paint(geometry,fill,stroke,line=1) {
    brush.beginPath();pen(geometry);
    if(fill){brush.fillStyle=fill;brush.fill();}
    if(stroke){brush.strokeStyle=stroke;brush.lineWidth=line;brush.stroke();}
  }
  function ring(r,color,width) {
    brush.beginPath();brush.arc(center,center,r,0,Math.PI*2);brush.strokeStyle=color;brush.lineWidth=width;brush.stroke();
  }
  ring(183,'#bbb9a4',0.8);ring(175,'#839384',0.8);
  for(let i=0;i<120;i++){
    const angle=i*Math.PI/60, length=i%10===0?8:i%5===0?5:2;
    brush.beginPath();brush.moveTo(center+Math.sin(angle)*169,center+Math.cos(angle)*169);
    brush.lineTo(center+Math.sin(angle)*(169+length),center+Math.cos(angle)*(169+length));
    brush.strokeStyle='#788677';brush.lineWidth=.8;brush.stroke();
  }
  paint({type:'Sphere'},'#9fbfc0','#38564c',1.5);
  for(const feature of features) paint(feature,feature.color,'#576a58',.55);
  paint(d3.geoGraticule().step([20,15])(),null,'#637e736b',.65);
  const shade=brush.createRadialGradient(140,130,35,220,220,170);
  shade.addColorStop(0,'#fff6c927');shade.addColorStop(.7,'#fff5bb00');shade.addColorStop(1,'#133d354a');
  paint({type:'Sphere'},shade);
  brush.font='bold 11px Georgia';brush.textAlign='center';brush.fillStyle='#42584b';
  for(const [s,x,y] of [['N',200,12],['S',200,396],['W',8,204],['E',392,204]])brush.fillText(s,x,y);
  for(const [name,button] of buttons){
    const group=features.filter(f=>f.continent===name);
    const chart=document.createElement('canvas');chart.width=260;chart.height=96;chart.setAttribute('aria-hidden','true');button.prepend(chart);
    const b=chart.getContext('2d');
    const region=regions.find(r=>r[0]===name);
    const proj=d3.geoOrthographic().rotate([-region[1],-region[2]]).translate([130,48]);
    const collection={type:'FeatureCollection',features:group};
    if(!group.length)continue;
    proj.fitExtent([[15,4],[245,90]],collection);
    const p=d3.geoPath(proj,b);
    group.forEach(f=>{b.beginPath();p(f);b.fillStyle=f.color;b.fill();b.strokeStyle='#526653';b.lineWidth=.7;b.stroke();});
  }
}

function makePaperPattern(context) {
  const tile=document.createElement('canvas');tile.width=tile.height=180;
  const b=tile.getContext('2d'),pixels=b.createImageData(180,180);
  let seed=7919;
  const random=()=>((seed=(1664525*seed+1013904223)>>>0)/4294967296);
  for(let i=0;i<pixels.data.length;i+=4){
    const value=random()>.48?255:20;
    pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=value;pixels.data[i+3]=random()*24;
  }
  b.putImageData(pixels,0,0);
  for(let i=0;i<130;i++){
    const x=random()*180,y=random()*180;
    b.strokeStyle=random()>.5?'#fff5d32e':'#4d473617';b.lineWidth=.5;
    b.beginPath();b.moveTo(x,y);b.lineTo(x+2+random()*7,y+random()*3-1.5);b.stroke();
  }
  return context.createPattern(tile,'repeat');
}

async function loadRelief() {
  const image=new Image();image.src='assets/relief.jpg';await image.decode();
  const tile=document.createElement('canvas');tile.width=2048;tile.height=1024;
  const b=tile.getContext('2d');b.drawImage(image,0,0,tile.width,tile.height);
  const pixels=b.getImageData(0,0,tile.width,tile.height),src=pixels.data.slice();
  for(let y=0;y<tile.height;y++)for(let x=0;x<tile.width;x++){
    const i=4*(y*tile.width+x);
    const left=x?src[i-4]:src[i],above=y?src[i-tile.width*4]:src[i];
    const slope=(src[i]-left)*1.3+(src[i]-above)*1.7;
    pixels.data[i]=pixels.data[i+1]=pixels.data[i+2]=slope>0?255:24;
    pixels.data[i+3]=Math.min(102,Math.abs(slope)*3.8);
  }
  b.putImageData(pixels,0,0);return tile;
}
