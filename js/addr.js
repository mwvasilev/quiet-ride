// Street address matching, copied from mwvasilev/isitsoup (addr.js) and turned into a module, then widened to other regions.
// Matches against data/REGION.addresses.json (Statistics Canada National Address Register), read by unpack() below.
// Each record: [street, municipality, [[civic number, (lat-48.3)*1e5, (lon+123.7)*1e5, 1 if a municipal record confirms its lot], ...]]
const TYPE={street:'st',road:'rd',avenue:'ave',av:'ave',place:'pl',drive:'dr',crescent:'cres',cr:'cres',court:'crt',ct:'crt',terrace:'terr',ter:'terr',highway:'hwy',parkway:'pky',pkwy:'pky',heights:'hts',circle:'cir',boulevard:'blvd',gardens:'gdns',landing:'landng',crossing:'crssng',square:'sq',point:'pt',east:'e',west:'w',north:'n',south:'s',saint:'st',mount:'mt'};
// Numbered streets are kept as the bare number, since "72nd Ave" and "72 Ave" are both in use.
const ORD={first:'1',second:'2',third:'3',fourth:'4',fifth:'5',sixth:'6',seventh:'7',eighth:'8',ninth:'9',tenth:'10',eleventh:'11',twelfth:'12',thirteenth:'13',fourteenth:'14',fifteenth:'15',sixteenth:'16',seventeenth:'17',eighteenth:'18',nineteenth:'19',twentieth:'20'};
const bare=w=>w.replace(/^(\d+)(st?|nd?|rd?|th?)$/,'$1');
const SUFFIX=new Set('st rd ave pl dr lane cres crt terr way hwy close pky hts cir blvd gdns rise ridge gate trail mews landng dell woods green run link alley loop plat bend sq hill view vale vista crssng row glen wood estate pt meadow cove end grove walk e w n s'.split(' '));
function words(s){return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/['’.]/g,'').replace(/[^a-z0-9]+/g,' ').trim().split(' ').filter(Boolean).map(w=>ORD[w]||TYPE[w]||bare(w))}
// name = words without the trailing type/direction, so "Rd" or no type both match
function split(w){let i=w.length;while(i>1&&SUFFIX.has(w[i-1]))i--;return {name:w.slice(0,i).join(' '),tail:w.slice(i)}}
// "W 41st Ave" is also written "41st Ave W", and often just "41st Ave".
const DIR=new Set(['e','w','n','s']);
const turned=w=>w.length>2&&DIR.has(w[0])?[...w.slice(1),w[0]]:w.length>2&&DIR.has(w[w.length-1])?[w[w.length-1],...w.slice(0,-1)]:null;
// The homes on one street. Each is put together only when it is looked at: a big city has over a million, too many for a phone to hold as records.
class Homes{
 constructor(nums,y,x){Object.assign(this,{nums,y,x,length:nums.length})}
 at(i){return [String(this.nums[i]),this.y[i],this.x[i]]}
 *[Symbol.iterator](){for(let i=0;i<this.length;i++)yield this.at(i)}
 find(f){for(const h of this)if(f(h))return h}
 map(f){return Array.from(this,f)}
}
// The list for one region as records, from the packed form that tools/build_addresses.py writes.
function unpack(data){
 if(Array.isArray(data))return data;
 const sum=(list,from)=>list.map(d=>from+=d),[lat,lon]=data.origin;
 return data.streets.map(([st,muni,nums,lats,lons])=>[st,muni,new Homes(nums,Int32Array.from(sum(lats,Math.round((lat-48.3)*1e5))),Int32Array.from(sum(lons,Math.round((lon+123.7)*1e5))))]);
}
function parse(q,cities){
 let s=q.trim().replace(/\b[a-z]\d[a-z]\s*\d[a-z]\d\b/i,'').replace(/,?\s*\bcanada\s*$/i,'').replace(/,?\s*\b(bc|b\.c\.|british columbia)(?![a-z])/i,'').replace(/,?\s+(on|ont|ontario)\.?\s*$/i,'');
 s=s.replace(/^\s*(unit|suite|apt)\.?\s*\w+[\s,-]+/i,'').replace(/^\s*#\s*\w+[\s,-]+/,'').replace(/^\s*\d+[a-z]?\s*-\s*(?=\d)/i,'');
 // a letter on its own is part of the number, unless it is the W of "1234 W 41st"
 const m=s.match(/^\s*(\d+)((?:\s*[a-df-mo-rt-vx-z]|[ensw])(?![a-z]))?[\s,]+(.*)$/i); if(!m)return null;
 let parts=m[3].split(',').map(x=>x.trim()).filter(Boolean),street=parts[0]||'',city=(parts[1]||'').toLowerCase();
 if(!city){const c=cities.find(c=>new RegExp('\\s'+c+'\\s*$','i').test(street));if(c){city=c;street=street.replace(new RegExp('\\s'+c+'\\s*$','i'),'')}}
 const w=words(street); if(!w.length)return null;
 return {num:m[1]+(m[2]||'').trim().toUpperCase(),n:+m[1],city,...split(w)};
}
function index(data){
 const idx=data.map(([st,muni,pts])=>{const w=words(st),t=turned(w);return {st,muni,pts,words:w,turned:t,...split(w),other:t&&split(t)}});
 idx.cities=[...new Set(idx.map(r=>r.muni.toLowerCase()))].sort((a,b)=>b.length-a.length);
 // The mailing city for several municipalities, so it does not say which one is meant.
 idx.mail=idx.cities.includes('saanich')?'victoria':idx.cities.includes('etobicoke')?'toronto':null;
 return idx;
}
const point=(r,p)=>({num:p[0],street:r.st,muni:r.muni,label:`${p[0]} ${title(r.st)}, ${r.muni}`,lat:48.3+p[1]/1e5,lon:-123.7+p[2]/1e5,unsure:p[3]!==1});
const title=s=>s.split(' ').map(w=>w.length===1?w:w[0]+w.slice(1).toLowerCase()).join(' ').replace(/^./,c=>c.toUpperCase());
// returns {exact:[...], near:[...]} ; near = closest numbers on a matching street, or null if not an address
function find(idx,q){
 const p=parse(q,idx.cities); if(!p)return null;
 // Streets named exactly this come first, then the same street with its direction at the other end or left out.
 const back=turned([...p.name.split(' '),...p.tail]),o=back?split(back).name:p.name;
 const same=r=>r.name===p.name?0:r.other?.name===p.name||r.name===o?1:2;
 let rows=idx.filter(r=>same(r)<2).sort((a,b)=>same(a)-same(b));
 if(!rows.length) rows=idx.filter(r=>r.name.replace(/ /g,'')===p.name.replace(/ /g,''));
 const byTail=rows.filter(r=>p.tail.every(t=>r.words.includes(t))); if(p.tail.length&&byTail.length)rows=byTail;
 const exact=[];for(const r of rows){const hit=r.pts.find(x=>x[0]===p.num);if(hit)exact.push(point(r,hit))}
 const narrow=l=>{if(!p.city||(idx.mail&&p.city.includes(idx.mail)))return l;const f=l.filter(x=>x.muni.toLowerCase()===p.city);return f.length?f:l};
 if(exact.length)return {exact:narrow(exact),near:[]};
 const near=[];for(const r of rows){const best=r.pts.map(x=>[Math.abs(parseInt(x[0])-p.n),x]).sort((a,b)=>a[0]-b[0]).slice(0,2);for(const [d,x] of best)near.push({d:d+(same(r)?1e6:0),rank:[d<300?0:1,same(r)?1:0],...point(r,x)})}
 near.sort((a,b)=>a.d-b.d);
 const close=near.filter(x=>x.d%1e6<300);if(close.length)near.splice(0,near.length,...close);
 return {exact:[],near:narrow(near).slice(0,4)};
}
// Suggestions while someone is still typing: every street word typed must match, and the last one may be unfinished.
const LONG={};for(const [long,short] of [...Object.entries(TYPE),...Object.entries(ORD)])(LONG[short]||(LONG[short]=[])).push(long);
const raw=s=>s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/['’.]/g,'').replace(/[^a-z0-9]+/g,' ').trim().split(' ').filter(Boolean);
function suggest(idx,q,limit=6){
 const m=q.replace(/^\s*(?:(?:unit|suite|apt)\.?\s*|#\s*)\w+[\s,-]+/i,'').replace(/^\s*\d+[a-z]?\s*-\s*(?=\d)/i,'').match(/^\s*(\d+[a-z]?)[\s,]+(.*)$/i);if(!m)return [];
 const num=m[1].toUpperCase(),typed=raw(m[2]),open=!/[\s,]$/.test(m[2]);if(!typed.length)return [];
 const fits=(t,w,last)=>t===w||bare(t)===w||TYPE[t]===w||ORD[t]===w||(last&&open&&[w,...(LONG[w]||[])].some(x=>x.startsWith(t)));
 const out=[];
 for(const r of idx){
  // "100 Queen West" is 100 Queen St W, so the kind of street may be left out before a direction.
  const reach=w=>{let i=0,j=0;while(i<typed.length&&j<w.length){if(fits(typed[i],w[j],i===typed.length-1)){i++;j++}else if(i&&j===w.length-2&&SUFFIX.has(w[j])&&DIR.has(w[j+1])&&TYPE[typed[i]]===w[j+1])j++;else break}return i};
  const w=r.words,a=reach(w),b=r.turned?reach(r.turned):0,i=Math.max(a,b);
  if(!i)continue;
  // words after the street name are the city
  const city=typed.slice(i).join(' ').replace(/ (bc|british columbia|on|ont|ontario)( .*)?$/,'');
  if(city&&!(r.muni.toLowerCase().startsWith(city)||idx.mail?.startsWith(city)))continue;
  const full=(i===w.length?0:1)+(b>a?0.5:0),own=city&&r.muni.toLowerCase().startsWith(city)?0:1;
  for(const p of r.pts)if(p[0]===num)out.push([0,own,full,0,r,p]);else if(p[0].startsWith(num))out.push([1,own,full,parseInt(p[0]),r,p]);
 }
 out.sort((a,b)=>a[0]-b[0]||a[1]-b[1]||a[2]-b[2]||a[3]-b[3]||(a[4].st<b[4].st?-1:a[4].st>b[4].st?1:0));
 return out.slice(0,limit).map(x=>({...point(x[4],x[5]),rank:x.slice(0,3)}));
}
// coordinates or a Google Maps link, as [lat,lon]; null if it is neither
function coords(s){s=s.trim();let m=s.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/)||s.match(/@(-?\d+\.\d+),\s*(-?\d+\.\d+)/)||s.match(/[?&](?:q|ll|query)=(-?\d+\.\d+)(?:,|%2C)\s*(-?\d+\.\d+)/)||s.match(/^\(?\s*(-?\d+\.\d+)\s*[, ]\s*(-?\d+\.\d+)\s*\)?$/);if(!m)return null;let a=+m[1],b=+m[2];if(a<0&&b>0)[a,b]=[b,a];return [a,b]}
export {index,find,suggest,unpack};
