const $=id=>document.getElementById(id),enc=new TextEncoder(),dec=new TextDecoder();
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js');
const pipe=async(d,s)=>new Uint8Array(await new Response(new Blob([d]).stream().pipeThrough(s)).arrayBuffer());
const T=new Uint32Array(256).map((_,n)=>{for(let k=0;k<8;k++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n});
const crc=d=>{let c=-1;for(const b of d)c=T[(c^b)&255]^(c>>>8);return(c^-1)>>>0};
async function unzip(buf){
  const v=new DataView(buf),files=new Map();let e=buf.byteLength-22;
  while(e>=0&&v.getUint32(e,true)!==0x06054b50)e--;
  if(e<0)throw Error('This is not a valid EPUB.');
  let p=v.getUint32(e+16,true);
  for(let i=v.getUint16(e+10,true);i>0;i--){
    const m=v.getUint16(p+10,true),cs=v.getUint32(p+20,true),n=v.getUint16(p+28,true),o=v.getUint32(p+42,true);
    const name=dec.decode(new Uint8Array(buf,p+46,n));
    const start=o+30+v.getUint16(o+26,true)+v.getUint16(o+28,true);
    let d=new Uint8Array(buf,start,cs);
    if(m===8)d=await pipe(d,new DecompressionStream('deflate-raw'));
    if(!name.endsWith('/'))files.set(name,d);
    p+=46+n+v.getUint16(p+30,true)+v.getUint16(p+32,true);
  }
  return files;
}
async function zip(files){
  const out=[],cen=[];let off=0,csize=0;
  const names=['mimetype',...[...files.keys()].filter(k=>k!=='mimetype')];
  for(const name of names){
    const raw=files.get(name)||enc.encode('application/epub+zip'),n=enc.encode(name);
    const m=name==='mimetype'?0:8,d=m?await pipe(raw,new CompressionStream('deflate-raw')):raw,c=crc(raw);
    const head=(len,sig,at)=>{const a=new Uint8Array(len),v=new DataView(a.buffer);v.setUint32(0,sig,true);
      v.setUint16(at,20,true);v.setUint16(at+2,0x800,true);v.setUint16(at+4,m,true);v.setUint16(at+8,33,true);
      v.setUint32(at+10,c,true);v.setUint32(at+14,d.length,true);v.setUint32(at+18,raw.length,true);v.setUint16(at+22,n.length,true);return[a,v]};
    const[l]=head(30,0x04034b50,4),[h,hv]=head(46,0x02014b50,6);
    hv.setUint16(4,20,true);hv.setUint32(42,off,true);
    out.push(l,n,d);cen.push(h,n);off+=30+n.length+d.length;csize+=46+n.length;
  }
  const end=new Uint8Array(22),v=new DataView(end.buffer);
  v.setUint32(0,0x06054b50,true);v.setUint16(8,names.length,true);v.setUint16(10,names.length,true);v.setUint32(12,csize,true);v.setUint32(16,off,true);
  return new Blob([...out,...cen,end],{type:'application/epub+zip'});
}
const rel=(from,to)=>{const a=from.split('/').slice(0,-1),b=to.split('/');while(a.length&&a[0]===b[0]){a.shift();b.shift()}return'../'.repeat(a.length)+b.join('/')};
const xml=s=>new DOMParser().parseFromString(s,'application/xml');
async function image(file,type){
  const b=await createImageBitmap(file),c=document.createElement('canvas'),k=Math.min(1,2400/b.height);
  c.width=b.width*k;c.height=b.height*k;const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(b,0,0,c.width,c.height);
  return new Uint8Array(await(await new Promise(r=>c.toBlob(r,type,.9))).arrayBuffer());
}
async function build(){
  const file=$('book').files[0],files=await unzip(await file.arrayBuffer());
  if(files.has('META-INF/rights.xml'))throw Error('This book is copy-protected (DRM), so it can’t be edited.');
  const path=xml(dec.decode(files.get('META-INF/container.xml'))).getElementsByTagName('rootfile')[0].getAttribute('full-path');
  const dir=path.slice(0,path.lastIndexOf('/')+1),opf=xml(dec.decode(files.get(path)));
  const man=opf.getElementsByTagNameNS('*','manifest')[0],items=[...man.getElementsByTagNameNS('*','item')];
  const full=i=>dir+decodeURIComponent(i.getAttribute('href'));
  const add=(id,href,type,data)=>{const i=opf.createElementNS(man.namespaceURI,'item');i.setAttribute('id',id);i.setAttribute('href',href);i.setAttribute('media-type',type);man.appendChild(i);files.set(dir+href,data);return i};
  const cover=$('cover').files[0];
  if(cover){
    const meta=opf.querySelector('meta[name="cover"]');
    let it=items.find(i=>(i.getAttribute('properties')||'').split(' ').includes('cover-image'))||items.find(i=>meta&&i.id===meta.getAttribute('content'));
    if(it&&/jpe?g|png/.test(it.getAttribute('media-type')))files.set(full(it),await image(cover,it.getAttribute('media-type')));
    else{
      if(it)it.removeAttribute('properties');
      it=add('rb-cover','rb-cover.jpg','image/jpeg',await image(cover,'image/jpeg'));
      if(opf.documentElement.getAttribute('version')?.startsWith('3'))it.setAttribute('properties','cover-image');
      const md=opf.getElementsByTagNameNS('*','metadata')[0],m=meta||md.appendChild(opf.createElementNS(opf.documentElement.namespaceURI,'meta'));
      m.setAttribute('name','cover');m.setAttribute('content','rb-cover');
    }
  }
  let css='';
  const faces=[['ff','normal','normal'],['fb','bold','normal'],['fi','normal','italic']];
  if(!$('ff').files[0]&&($('fb').files[0]||$('fi').files[0]))throw Error('Add a regular font too.');
  for(const[id,w,st]of faces){
    const f=$(id).files[0];if(!f)continue;
    const ext=f.name.toLowerCase().endsWith('.otf')?'otf':'ttf';
    add('rb-'+id,`rb-${id}.${ext}`,'font/'+ext,new Uint8Array(await f.arrayBuffer()));
    css+=`@font-face{font-family:RB;font-weight:${w};font-style:${st};src:url(rb-${id}.${ext})}`;
  }
  if($('ff').files[0]){
    css+='body,body *{font-family:RB!important}';
    const opt='META-INF/com.apple.ibooks.display-options.xml';
    files.set(opt,enc.encode('<?xml version="1.0" encoding="UTF-8"?><display_options><platform name="*"><option name="specified-fonts">true</option></platform></display_options>'));
  }
  if($('own').checked){const bg=$('bg').value,fg=$('fg').value;css+=`html,body{background-color:${bg}!important}body *{background-color:transparent!important}body,body *{color:${fg}!important}`}
  if($('size').value!=='100')css+=`body{font-size:${$('size').value}%!important}`;
  const rule=(id,sel,prop)=>{const v=$(id).value;if(v)css+=`${sel}{${prop}:${v}!important}`};
  rule('lh','body,p,li','line-height');
  rule('ps','p','margin-bottom');if($('ps').value)css+='p{margin-top:0!important}';
  rule('mg','body','padding-left');rule('mg','body','padding-right');
  rule('al','p','text-align');rule('in','p','text-indent');
  add('rb-style','rb-style.css','text/css',enc.encode(css));
  for(const i of items.filter(i=>i.getAttribute('media-type')==='application/xhtml+xml')){
    const p=full(i);if(!files.has(p))continue;
    const link=`<link rel="stylesheet" type="text/css" href="${rel(p,dir+'rb-style.css')}"/>`;
    files.set(p,enc.encode(dec.decode(files.get(p)).replace('</head>',link+'</head>')));
  }
  files.set(path,enc.encode(new XMLSerializer().serializeToString(opf)));
  return new File([await zip(files)],file.name.replace(/\.epub$/i,'')+' (custom).epub',{type:'application/epub+zip'});
}
let ready=null,fontN=0;
function preview(){
  const s=$('pv').style,own=$('own').checked;
  s.background=own?$('bg').value:'var(--card)';s.color=own?$('fg').value:'inherit';
  s.fontFamily=$('ff').files[0]?'RB'+fontN:'Georgia';
  s.fontSize=$('size').value+'%';s.lineHeight=$('lh').value||1.5;
  s.textAlign=$('al').value||'left';s.textIndent=$('in').value||0;
  s.paddingLeft=s.paddingRight=$('mg').value||'20px';
}
document.oninput=async e=>{
  ready=null;$('go').textContent='Save new copy';$('go').disabled=!$('book').files[0];
  const f=e.target.files?.[0];
  if(e.target.id==='cover')$('cv').src=f?URL.createObjectURL(f):'';
  if(e.target.id==='ff'&&f){const face=new FontFace('RB'+ ++fontN,await f.arrayBuffer());await face.load();document.fonts.add(face)}
  preview();
};
$('go').onclick=async()=>{
  try{
    if(!ready){$('go').disabled=true;$('msg').textContent='Building…';ready=await build();$('go').disabled=false;$('go').textContent='Share or save';$('msg').textContent='Your new copy is ready.';return}
    if(navigator.canShare?.({files:[ready]}))await navigator.share({files:[ready]});
    else{const a=document.createElement('a');a.href=URL.createObjectURL(ready);a.download=ready.name;a.click()}
  }catch(e){if(e.name!=='AbortError'){$('msg').textContent=e.message;$('go').disabled=false}}
};
preview();
