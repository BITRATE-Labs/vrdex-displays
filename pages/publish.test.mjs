// No network or production data. Use the same test file in the standalone repo.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {collect,isCurrent,releaseFiles} from './publish.mjs';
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
