// The workflow never accepts a caller-supplied URL, filename or media payload.
import {createHash} from 'node:crypto';
import {mkdir,writeFile,appendFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {crc32,inflateSync} from 'node:zlib';
import {setTimeout as wait} from 'node:timers/promises';
import {displayFile,validate,validateLineup,MAX_LINEUP_BYTES} from '../web/contract.mjs';

const wall='orbit-spawn';
const source='https://vrdex.net/api/v0/world-displays/'+wall+'/pages/';
const site='https://bitrate-labs.github.io/vrdex-displays/'+wall+'/';
const sha=data=>createHash('sha256').update(data).digest('hex');
const emptyArt=sha('[]').slice(0,24).toUpperCase();
const must=ok=>{if(!ok)throw new Error('Could not confirm an approved display release');};
const empty=()=>new Map([['display.json',Buffer.from(JSON.stringify({version:1,display:wall,groups:[]}))]]);

export const MAX_PNG_BYTES=4_300_000;
// The exporter flattens WebP originals onto white. Detailed sheets may be
// quantized to fit the HTTP response limit. Accept only these two encodings.
export function checkPNG(bytes,width,height) {
  must(Number.isInteger(width) && Number.isInteger(height) && width>0 && height>0 && width<=2048 && height<=2048);
  must(bytes.length>=45 && bytes.length<=MAX_PNG_BYTES && bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')));
  const header=pngChunk(bytes,8);
  const indexed=checkHeader(header,width,height);
  const compressed=imageData(bytes,header.end,indexed);
  const stride=1+width*(indexed?1:3);
  const decoded=inflateSync(compressed,{maxOutputLength:stride*height,info:true});
  must(decoded.engine.bytesWritten===compressed.length && decoded.buffer.length===stride*height);
  for(let row=0;row<height;row++)must(decoded.buffer[row*stride]<=4);
}

function pngChunk(bytes,offset) {
  const length=bytes.readUInt32BE(offset),end=offset+12+length;
  must(end<=bytes.length && crc32(bytes.subarray(offset+4,end-4))===bytes.readUInt32BE(end-4));
  return {
    type:bytes.toString('latin1',offset+4,offset+8),
    data:bytes.subarray(offset+8,end-4),
    end
  };
}

function checkHeader({type,data},width,height) {
  must(type==='IHDR' && data.length===13 && data.readUInt32BE(0)===width && data.readUInt32BE(4)===height);
  const indexed=data[9]===3;
  must(data[8]===8 && (indexed || data[9]===2) && !data[10] && !data[11] && !data[12]);
  return indexed;
}

function imageData(bytes,offset,indexed) {
  let palette=false,physical=false;
  const parts=[];
  while(offset+12<=bytes.length) {
    const {type,data,end}=pngChunk(bytes,offset);
    switch(type) {
      case 'PLTE':
        must(indexed && !palette && !parts.length);
        must(data.length>0 && data.length<=768 && data.length%3===0);
        palette=true;
        break;
      case 'pHYs':
        must(!physical && !parts.length && data.length===9);
        physical=true;
        break;
      case 'IDAT':
        must(!indexed || palette);
        parts.push(data);
        break;
      case 'IEND':
        must(parts.length && !data.length && end===bytes.length);
        return Buffer.concat(parts);
      default:
        must(false);
    }
    offset=end;
  }
  must(false);
}

async function boundedBytes(r,ceiling) {
  must(Number(r.headers.get('content-length'))<=ceiling);
  const parts=[];
  let size=0;
  for await(const part of r.body) {
    size+=part.length;
    must(size<=ceiling);
    parts.push(part);
  }
  return Buffer.concat(parts);
}

const request=()=>({cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000),
  headers:{'accept-encoding':'identity'}});
async function read(fetchFile,name,release) {
  const opts=request();
  // Image and directory requests may reach separate workers. An image worker
  // can reuse its snapshot label only if it matches the directory we read.
  if(name.endsWith('.png'))opts.headers['x-vrdex-release']=release;
  const r=await fetchFile(source+name,opts);
  const h=r.headers, json=name.endsWith('.json');
  const cache=h.get('cache-control')||'';
  must(r.status===200 && !r.redirected && h.get('x-vrdex-public-mirror')==='approved');
  must(/\bpublic\b/i.test(cache) && !/\b(private|no-store)\b/i.test(cache));
  must(/\bno-cache\b/i.test(cache) || (/\bmax-age\s*=\s*0\b/i.test(cache) && /\bmust-revalidate\b/i.test(cache)));
  must(h.get('content-type')?.split(';')[0]===(json?'application/json':'image/png'));
  const bytes=await boundedBytes(r,name==='display.json'?16384:json?MAX_LINEUP_BYTES:MAX_PNG_BYTES);
  const hash=sha(bytes);
  must(h.get('etag')==='"'+hash+'"' && h.get('x-vrdex-release')===(release||hash));
  return bytes;
}

// VRDex derives the art revision from the ordered source hashes and sizes.
// Only the release digest and strong file ETags refer to the actual exports.
async function artwork(group,fetchFile,release) {
  const images=new Map();
  for(const kind of ['featured','gallery']) {
    const [bank,w,h]=group[kind];
    if(!bank)continue;
    const file=displayFile(kind,bank);
    const data=await read(fetchFile,file,release);
    checkPNG(data,w,h);
    images.set(file,data);
  }
  return images;
}

export async function collect(fetchFile=fetch,omitted=null) {
  const index=await read(fetchFile,'display.json');
  const release=sha(index);
  const doc=validate(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(index)),{key:wall,slots:Array(13)});
  // Reconstruct the public schema to avoid forwarding internal properties.
  const out={version:1,display:wall,groups:[]}, files=new Map();
  for(const {name,code,slot,revision,prints,featured,gallery,lineup} of doc.groups) {
    must((revision===emptyArt)===(!featured[0] && !gallery[0]));
    const group={code,name,slot,revision,featured,gallery,prints};
    if(lineup) {
      const {bank,communitySlug,revision:rev}=lineup;
      group.lineup={bank,communitySlug,revision:rev};
      const file=displayFile('lineup',bank);
      const raw=await read(fetchFile,file,release);
      const data=validateLineup(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)),wall,group);
      const canonical={version:1,display:wall,code,slot,communitySlug,events:data.events};
      must(sha(JSON.stringify(canonical)).slice(0,24).toUpperCase()===rev);
      // Re-serialize after validating every field so duplicate properties from
      // a malformed response cannot be interpreted differently by Udon.
      files.set(file,Buffer.from(JSON.stringify(data)));
    }
    try {
      const images=await artwork(group,fetchFile,release);
      for(const [file,bytes] of images)files.set(file,bytes);
    } catch(error) {
      // Only the final, fully revalidated attempt may degrade to text.
      // Never publish a partial pair or borrow art from a previous release.
      if(!omitted)throw error;
      omitted.push(slot);
      if(!lineup)continue;
      group.revision=emptyArt;
      group.featured=[0,0,0];group.gallery=[0,0,0];group.prints=Array(48).fill(0);
    }
    out.groups.push(group);
  }
  // A withdrawal or replacement during the export invalidates the whole job.
  must((await read(fetchFile,'display.json',release)).equals(index));
  files.set('display.json',Buffer.from(JSON.stringify(out)));
  return files;
}

// A directory can name the same bank again after two edits. Compare actual
// published files as well, using a fresh read to avoid comparing to a stale CDN.
export async function isCurrent(files,fetchFile=fetch,nonce=Date.now()) {
  for(const [name,expected] of [...files].reverse()) {
    try {
      const r=await fetchFile(site+name+'?check='+nonce,request());
      if(r.status!==200 || r.redirected || !(await boundedBytes(r,expected.length)).equals(expected))return false;
    } catch {return false;}
  }
  return true;
}

// Retry an entire snapshot so a save between the first and final read can
// converge without blanking the display. Never merge files across attempts.
export async function releaseFiles(fetchFile,delays=[],omitted=null) {
  for(let i=0;;i++) {
    try { return await collect(fetchFile,i===delays.length?omitted:null); }
    catch(error) {
      if(i>=delays.length)throw error;
      await wait(delays[i]);
    }
  }
}

export async function prepare(folder,enabled,fetchFile=fetch,skipUnchanged=false,delays=[]) {
  let files=empty(),ok=true;
  const omitted=[];
  if(enabled) {
    try { files=await releaseFiles(fetchFile,delays,omitted);ok=omitted.length===0; }
    catch { ok=false; } // Deploy an empty wall, then alert the publisher.
  }
  if(skipUnchanged && ok && await isCurrent(files,fetchFile))return {ok,unchanged:true,count:files.size-1};
  // A fresh root is mandatory. No stale artifact or repository files can slip in.
  await mkdir(folder);
  await mkdir(join(folder,wall));
  for(const [name,bytes] of files)await writeFile(join(folder,wall,name),bytes,{flag:'wx'});
  return {ok,count:files.size-1,...(omitted.length && files.size>1 ? {omitted}: {})};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const result=await prepare('_site',process.env.PUBLIC_EXPORT_ENABLED==='true',
    fetch,process.env.GITHUB_EVENT_NAME==='schedule',[2500,7500]);
  if(process.env.GITHUB_OUTPUT)await appendFile(process.env.GITHUB_OUTPUT,
    'verified='+result.ok+'\nchanged='+(!result.unchanged)+'\n');
  if(!result.ok) {
    console.error(result.omitted?'Withheld unverified artwork at slots '+result.omitted.join(', ')+'. Other verified files retained.'
      :'No confirmed public release. Prepared the empty directory.');
    if(!process.env.GITHUB_OUTPUT)process.exitCode=1;
  } else console.log(result.unchanged?'The public files are current.':'Verified the directory and '+result.count+' public files.');
}
