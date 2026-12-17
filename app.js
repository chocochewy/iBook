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
  files.set(path,enc.encode(new XMLSerializer().serializeToString(opf)));
  return new File([await zip(files)],file.name.replace(/\.epub$/i,'')+' (custom).epub',{type:'application/epub+zip'});
}
let ready=null;
document.oninput=e=>{
  ready=null;$('go').textContent='Save new copy';$('go').disabled=!($('book').files[0]&&$('cover').files[0]);
  if(e.target.id==='cover'){const f=e.target.files[0];$('cv').src=f?URL.createObjectURL(f):''}
};
$('go').onclick=async()=>{
  try{
    if(!ready){$('go').disabled=true;$('msg').textContent='Building…';ready=await build();$('go').disabled=false;$('go').textContent='Share or save';$('msg').textContent='Your new copy is ready.';return}
    if(navigator.canShare?.({files:[ready]}))await navigator.share({files:[ready]});
    else{const a=document.createElement('a');a.href=URL.createObjectURL(ready);a.download=ready.name;a.click()}
  }catch(e){if(e.name!=='AbortError'){$('msg').textContent=e.message;$('go').disabled=false}}
};
