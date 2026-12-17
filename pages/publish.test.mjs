// No network or production data. Use the same test file in the standalone repo.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {crc32,deflateSync} from 'node:zlib';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {checkPNG,collect,isCurrent,prepare,releaseFiles} from './publish.mjs';
import {validate,validateLineup,displayFile} from '../web/contract.mjs';

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const revision=obj=>digest(JSON.stringify(obj)).slice(0,24).toUpperCase();
const encode=obj=>Buffer.from(JSON.stringify(obj));
const display='orbit-spawn',communitySlug='example',slot=8,code='CLUB8';
const layout={key:display,slots:Array(13)};
const startAt=1800000000000;
const example=()=>[
  {id:'a',slug:'first',communitySlug,communityName:'Example',title:'Late set',status:'scheduled',
    scheduleKind:'timed',startAt,endAt:startAt+7200000,lineup:[
      {displayLabel:'North B2B South',position:0,startAt,endAt:startAt+3600000},
      {displayLabel:'West',position:1,startAt:startAt+3600000}
    ]},
  {id:'b',slug:'second',communitySlug,communityName:'Example',title:'Next time',status:'scheduled',
    scheduleKind:'date_only',eventDate:'2027-02-01',lineup:[{displayLabel:'East',position:0}]}
];

function make(events=example()) {
  const header={version:1,display,code,slot,communitySlug};
  const rev=revision({...header,events});
  const lineup={bank:16,communitySlug,revision:rev};
  const group={code,name:'Example',slot,revision:revision([]),featured:[0,0,0],gallery:[0,0,0],
    prints:Array(48).fill(0),lineup};
  const directory={version:1,display,groups:[group]};
  const body={...header,displayRevision:rev,events};
  const fetchFile=async(url,init)=>{
    assert.equal(init.redirect,'error');
    assert.ok(url.startsWith('https://vrdex.net/api/v0/world-displays/orbit-spawn/pages/'));
    const name=url.split('/').pop();
    assert.ok(['display.json','lineup-16.json'].includes(name));
    const asset=encode(name==='display.json'?directory:body);
    return new Response(asset,{headers:{
      'Content-Type':'application/json; charset=utf-8','Cache-Control':'public, max-age=0, must-revalidate',
      'ETag':'"'+digest(asset)+'"','X-VRDex-Public-Mirror':'approved','X-VRDex-Release':digest(encode(directory))
    }});
  };
  return {directory,body,group,fetchFile};
}

test('a club can publish selectable sets and a date-only event without any images',async()=>{
  const {body,directory,fetchFile}=make();
  const files=await collect(fetchFile);
  assert.deepEqual([...files.keys()],['lineup-16.json','display.json']);
  assert.deepEqual(JSON.parse(files.get('lineup-16.json')),body);
  assert.deepEqual(JSON.parse(files.get('display.json')),directory);
  assert.equal(body.events[0].lineup[0].displayLabel,'North B2B South');
  assert.equal(body.events[1].lineup[0].startAt,undefined);
});

test('a schedule edit at the same URL is published, then withdrawal removes the whole file',async()=>{
  const a=await collect(make().fetchFile);
  const edited=example();
  edited[0].lineup.reverse();
  edited[0].lineup.pop();
  const {directory,fetchFile}=make(edited);
  const b=await collect(fetchFile);
  assert.equal(JSON.parse(b.get('lineup-16.json')).events[0].lineup.length,1);
  const live=async url=>{
    const u=new URL(url);
    assert.equal(u.origin,'https://bitrate-labs.github.io');
    assert.equal(u.search,'?check=1');
    return new Response(a.get(u.pathname.split('/').pop()));
  };
  assert.equal(await isCurrent(a,live,1),true);
  assert.equal(await isCurrent(b,live,1),false);
  a.set('display.json',b.get('display.json'));
  assert.equal(await isCurrent(b,live,1),false);
  directory.groups=[];
  assert.deepEqual([...(await collect(fetchFile)).keys()],['display.json']);
});

test('a malformed or cross-club file cannot replace a lineup even with valid transport headers',async()=>{
  for (const change of [
    b=>b.events[0].communitySlug='other', b=>b.slot=7, b=>b.display='another', b=>b.code='FAKE',
    b=>b.events[0].title='Unversioned change', b=>b.displayRevision='B'.repeat(24),
    b=>b.events[0].lineup[1].performer={email:'hidden'}, b=>b.debug='private'
  ]) {
    const {body,fetchFile}=make();change(body);await assert.rejects(collect(fetchFile));
  }
  for (const change of [
    g=>g.lineup.bank=14,g=>g.lineup.bank=15.5,g=>g.lineup.revision='wrong',
    g=>g.lineup.communitySlug='../other',g=>delete g.lineup
  ]) {
    const {directory,group}=make();change(group);assert.throws(()=>validate(directory,layout));
  }
  assert.throws(()=>displayFile('lineup',17));
  assert.throws(()=>displayFile('lineup',0));
});

test('event IDs, status, valid dates and time ranges are enforced before mirroring',async()=>{
  for (const change of [
    e=>e.push(e[0]),e=>e.length=0,e=>e[0].status='draft',e=>e[0].id='',
    e=>e[0].lineup[1].startAt=1.5,e=>delete e[0].startAt,e=>e[0].endAt=startAt,
    e=>e[0].startAt=946684799999,e=>e[0].lineup[1].endAt=4102444800000,
    e=>e[1].eventDate='1999-12-31',e=>e[1].eventDate='2100-01-01',
    e=>e[1].eventDate='2027-02-29',e=>e[0].lineup[0].displayLabel=' ',
    e=>e[0].lineup[0].url='x',e=>e[0].lineup[0].position=-1
  ]) {
    const events=example(); change(events);
    await assert.rejects(collect(make(events).fetchFile));
  }
  const {body,group}=make();
  body.events[0].lineup=Array.from({length:64},(_,position)=>({position,displayLabel:'DJ '+position}));
  validateLineup(body,display,group);
  body.events[0].lineup.push({position:64,displayLabel:'Over limit'});
  assert.throws(()=>validateLineup(body,display,group));
  const large=Array.from({length:32},(_,i)=>({...example()[0],slug:'s'+i,id:'e'+i,
    lineup:Array.from({length:64},(_,position)=>({position,displayLabel:'N'.repeat(200)}))}));
  await assert.rejects(collect(make(large).fetchFile));
});

test('bad approval, stale releases and removals in progress all prevent mixed publication',async()=>{
  for (const [header,bad] of [['X-VRDex-Public-Mirror',''],['X-VRDex-Release','stale'],
    ['ETag','stale'],['Cache-Control','private'],['Content-Type','text/plain']]) {
    const {fetchFile}=make();
    await assert.rejects(collect(async(url,init)=>{
      const response=await fetchFile(url,init);
      if(url.endsWith('lineup-16.json'))response.headers.set(header,bad);
      return response;
    }));
  }
  const {directory,fetchFile}=make();
  await assert.rejects(collect(async(url,init)=>{
    const response=await fetchFile(url,init);
    if(url.endsWith('lineup-16.json'))directory.groups=[];
    return response;
  }));
});

test('an edit during publication retries from the new directory, never reusing the old data',async()=>{
  const original=make();
  const replacement=make([example()[1]]);
  let reads=0;
  const result=await releaseFiles((url,init)=>{
    const current=++reads<=2?original:replacement;
    return current.fetchFile(url,init);
  },[0]);
  assert.equal(reads,6);
  assert.equal(result.get('lineup-16.json').equals(encode(replacement.body)),true);
  assert.deepEqual(JSON.parse(result.get('display.json')),replacement.directory);
  let failed=0;
  await assert.rejects(releaseFiles(async()=>{failed++;return new Response(null,{status:503});},[0,0]));
  assert.equal(failed,3);
});

// Generate tiny binary fixtures in memory. No organizer originals or rendered
// poster assets belong in the publisher repository.
function chunk(type,data) {
  const packet=Buffer.alloc(data.length+12);
  packet.writeUInt32BE(data.length);
  packet.write(type,4,4,'ascii');
  data.copy(packet,8);
  packet.writeUInt32BE(crc32(packet.subarray(4,-4)),packet.length-4);
  return packet;
}
function png({indexed=false,red=31,extra=[],palette=indexed,pixels,compressed}={}) {
  const header=Buffer.from([0,0,0,2,0,0,0,1,8,indexed?3:2,0,0,0]);
  const colours=Buffer.from([red,32,36,40,6,4]);
  const raw=pixels??(indexed?Buffer.from([0,0,1]):Buffer.concat([Buffer.from([0]),colours]));
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    ...(palette?[chunk('PLTE',colours)]:[]),...extra,
    chunk('IDAT',compressed??deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}

function wall(red=31) {
  const {group,body,directory}=make();
  group.featured=[15,2,1];
  group.gallery=[15,2,1];
  group.prints.splice(44,4,0,0,2,1);
  group.revision=revision([[digest('original'+red),2,1],...Array(11).fill(null),[digest('other'),2,1]]);
  const images=new Map([['featured-15.png',png({red})],['gallery-15.png',png({indexed:true})]]);
  const get=async(url,opts)=>{
    assert.equal(opts.redirect,'error');
    assert.equal(opts.cache,'no-store');
    const root='https://vrdex.net/api/v0/world-displays/orbit-spawn/pages/';
    assert.ok(url.startsWith(root));
    const name=url.slice(root.length);
    const data=name==='display.json'?encode(directory):name==='lineup-16.json'?encode(body):images.get(name);
    if(!data)return new Response(null,{status:404});
    return new Response(data,{headers:{
      'Content-Type':name.endsWith('.json')?'application/json':'image/png',
      'Cache-Control':'public, max-age=0, must-revalidate','ETag':'"'+digest(data)+'"',
      'X-VRDex-Public-Mirror':'approved','X-VRDex-Release':digest(encode(directory))
    }});
  };
  return {get,group,images,directory};
}

test('only approved image requests carry the exact directory digest, including after retry',async()=>{
  const previous=wall(8),current=wall(9);
  let snapshot=previous;
  const seen=[];
  const files=await releaseFiles(async(url,opts)=>{
    const tag=new Headers(opts.headers).get('x-vrdex-release');
    if(!url.endsWith('.png')){
      assert.equal(tag,null);
      return snapshot.get(url,opts);
    }
    seen.push(tag);
    if(snapshot===previous){
      snapshot=current;
      return new Response(null,{status:503});
    }
    return snapshot.get(url,opts);
  },[0]);
  const digestOf=source=>digest(encode(source.directory));
  assert.deepEqual(seen,[digestOf(previous),digestOf(current),digestOf(current)]);
  assert.ok(await isCurrent(files,async(url,opts)=>{
    assert.equal(new Headers(opts.headers).get('x-vrdex-release'),null);
    return new Response(files.get(new URL(url).pathname.split('/').pop()));
  }));
});

test('one source layout stamp covers RGB and indexed PNGs independently of the lineup',async()=>{
  const {get,group,images}=wall();
  const full=await collect(get);
  assert.deepEqual(JSON.parse(full.get('display.json')).groups,[group]);
  assert.ok(full.has('lineup-16.json'));
  for(const [name,data] of images)assert.deepEqual(full.get(name),data);
  delete group.lineup;
  const artOnly=await collect(get);
  assert.deepEqual([...artOnly.keys()],['featured-15.png','gallery-15.png','display.json']);
  group.featured=[0,0,0];group.revision=revision(['only gallery']);
  assert.deepEqual([...(await collect(get)).keys()],['gallery-15.png','display.json']);
  group.featured=[16,2,1];await assert.rejects(collect(get));
  group.featured=[15,1537,1];await assert.rejects(collect(get));
  group.featured=[15,1,1];await assert.rejects(collect(get));
  group.featured=[15,2,1];group.revision=revision([]);await assert.rejects(collect(get));
});

test('poster approval, exact release, cache revalidation and per-file SHA must all agree',async()=>{
  for(const [name,value] of [['X-VRDex-Public-Mirror',''],['X-VRDex-Release','f'.repeat(64)],
    ['Cache-Control','public, max-age=600'],['Cache-Control','private, no-store'],
    ['Content-Type','image/webp'],['ETag','W/"stale"'],['Content-Length','4300001']]){
    const {get}=wall();
    await assert.rejects(collect(async(url,opts)=>{
      const r=await get(url,opts);
      if(url.endsWith('gallery-15.png'))r.headers.set(name,value);
      return r;
    }));
  }
  const {get}=wall();
  await assert.rejects(collect(async(url,opts)=>{
    const r=await get(url,opts);
    return url.endsWith('featured-15.png')?new Response(png({red:1}),{headers:r.headers}):r;
  }));
});

test('PNG integrity includes size, palette, scanlines and metadata',()=>{
  for(const bytes of [png({indexed:true,palette:false}),png({palette:true}),
    png({extra:[chunk('tEXt',Buffer.from('unapproved metadata'))]}),
    png({pixels:Buffer.from([0])}),png({pixels:Buffer.alloc(7,5)}),
    png({pixels:Buffer.alloc(10)}),png({compressed:Buffer.from([0])}),
    Buffer.concat([png(),Buffer.from([0])]),Buffer.alloc(4_300_001)])
    assert.throws(()=>checkPNG(bytes,2,1));
});

test('changed pixels at a reused bank are refreshed even with a current directory',async()=>{
  const current=await collect(wall(10).get);
  const edited=await collect(wall(20).get);
  const host=async url=>new Response(current.get(new URL(url).pathname.split('/').pop()));
  current.set('display.json',edited.get('display.json'));
  assert.equal(await isCurrent(edited,host),false);
  current.set('featured-15.png',edited.get('featured-15.png'));
  assert.equal(await isCurrent(edited,host),true);
});

test('a withdrawn gallery during download discards the pair and retries the new release',async()=>{
  const first=wall(),next=make();
  let changed=false;
  const files=await releaseFiles(async(url,opts)=>{
    const r=await (changed?next.fetchFile:first.get)(url,opts);
    if(url.endsWith('gallery-15.png'))changed=true;
    return r;
  },[0]);
  assert.ok(changed);
  assert.deepEqual([...files.keys()],['lineup-16.json','display.json']);
  assert.deepEqual(JSON.parse(files.get('display.json')),next.directory);
});

test('persistent art failure drops only the affected pair, with no stale files or unverified schedule',async()=>{
  const {get,images,directory,group}=wall();
  const other={...group,slot:1,code:'OTHER',featured:[1,2,1],gallery:[0,0,0],
    prints:Array(48).fill(0),revision:revision(['other'])};
  delete other.lineup;
  directory.groups.push(other);
  images.set('featured-01.png',png());
  images.delete('gallery-15.png');
  await assert.rejects(collect(get));
  const dir=await mkdtemp(join(tmpdir(),'wall-check-'));
  try {
    const root=join(dir,'output');
    const result=await prepare(root,true,get,false,[0]);
    assert.deepEqual(result,{ok:false,count:2,omitted:[8]});
    const folder=join(root,display);
    assert.deepEqual((await readdir(folder)).sort(),['display.json','featured-01.png','lineup-16.json']);
    const doc=validate(JSON.parse(await readFile(join(folder,'display.json'))),layout);
    assert.deepEqual(doc.groups,[make().group,other]);
    const selected=await collect(make().fetchFile);
    assert.deepEqual(await readFile(join(folder,'lineup-16.json')),selected.get('lineup-16.json'));
  } finally { await rm(dir,{recursive:true,force:true}); }
});

test('each group must have its own code and display slot',()=>{
  const {directory,group}=make();
  const second=structuredClone(group);
  directory.groups.push(second);
  assert.throws(()=>validate(directory,layout),/duplicate group code/);
  second.code='NEXT';
  assert.throws(()=>validate(directory,layout),/slot must be unique/);
  second.slot=1;
  second.lineup.bank=2;
  assert.equal(validate(directory,layout),directory);
});

test('prints can share an edge but cannot overlap or extend beyond their gallery',()=>{
  const {directory,group}=wall();
  group.prints.splice(40,8,0,0,1,1,1,0,1,1);
  assert.equal(validate(directory,layout),directory);
  group.prints[44]=0;
  assert.throws(()=>validate(directory,layout),/Prints overlap/);
  group.prints[44]=2;
  assert.throws(()=>validate(directory,layout),/Print outside gallery/);
});

test('PNG data may span chunks but must end after the final row',()=>{
  const meta=chunk('pHYs',Buffer.alloc(9));
  const raw=deflateSync(Buffer.from([0,31,32,36,40,6,4]));
  const header=png().subarray(0,33);
  const chunks=[header,meta,chunk('IDAT',raw.subarray(0,3)),chunk('IDAT',raw.subarray(3))];
  const end=chunk('IEND',Buffer.alloc(0));
  assert.doesNotThrow(()=>checkPNG(Buffer.concat([...chunks,end]),2,1));
  assert.throws(()=>checkPNG(Buffer.concat(chunks),2,1));
  assert.throws(()=>checkPNG(Buffer.concat([...chunks,meta,end]),2,1));
  assert.throws(()=>checkPNG(png({extra:[meta,meta]}),2,1));
});
