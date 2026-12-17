// A group has an exclusive pair of URLs per resource. Lineups and images
// advance independently, so a schedule edit doesn't reload the pictures.
export const MAX_GROUPS = 8;
export const MAX_PRINTS = 12;
export const MAX_LINEUP_BYTES = 256 * 1024;
const exact = (v, message) => { if (!v) throw new Error(message); };
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
export function codeOf(input) {
  return typeof input === 'string' ? input.trim().toUpperCase() : '';
}
export function selectPublicGroup(doc, code) {
  const key = codeOf(code);
  return doc.groups.find(g => g.code === key) || null;
}
export function displayFile(kind, bank) {
  exact(['featured','gallery','lineup'].includes(kind) && Number.isInteger(bank) && bank > 0 && bank <= 2*MAX_GROUPS, 'Invalid file slot');
  return kind + '-' + String(bank).padStart(2,'0') + (kind === 'lineup' ? '.json' : '.png');
}
// Keep only the public roster format. Don't pass unknown fields from a larger
// event response through to a second origin, even if the revision matches.
function fields(record, names) {
  exact(record && typeof record === 'object' && !Array.isArray(record) &&
    Object.keys(record).every(key=>names.includes(key)), 'Unexpected lineup fields');
}
function label(s, max=256) {
  return typeof s==='string' && s.trim().length>0 && s.length<=max && !/\p{Cc}/u.test(s);
}
function interval(record, required=false) {
  const {startAt,endAt}=record;
  // The native viewer supports 2000 through 2099 for both schedule types.
  const time=v=>Number.isSafeInteger(v) && v>=946684800000 && v<4102444800000;
  exact((!required && startAt===undefined) || time(startAt), 'Invalid start time');
  exact(endAt===undefined || (time(endAt) && (startAt===undefined || endAt>startAt)), 'Invalid end time');
}
function day(s) {
  if (typeof s!=='string' || !/^20\d{2}-\d{2}-\d{2}$/.test(s))return false;
  const d=new Date(s+'T00:00:00Z');
  return Number.isFinite(+d) && d.toISOString().slice(0,10)===s;
}
function validateSets(lineup) {
  exact(Array.isArray(lineup) && lineup.length<=64, 'Invalid set list');
  for (const set of lineup) {
    fields(set,['displayLabel','position','startAt','endAt']);
    exact(label(set.displayLabel) && Number.isSafeInteger(set.position) && set.position>=0, 'Invalid set');
    interval(set);
  }
}
function validateSchedule(event) {
  const dated=event.scheduleKind==='date_only';
  exact((dated || event.scheduleKind==='timed') &&
    ((!dated && event.eventDate===undefined) || day(event.eventDate)), 'Invalid schedule');
  interval(event,!dated);
}
function validateEvents(events, communitySlug) {
  exact(Array.isArray(events) && events.length>0 && events.length<=32, 'Invalid event count');
  const ids=new Set(), slugs=new Set();
  for (const event of events) {
    fields(event,['id','slug','communitySlug','communityName','title','status','scheduleKind','startAt','endAt','eventDate','lineup']);
    exact(identifier(event.id) && identifier(event.slug) && !ids.has(event.id) &&
      !slugs.has(event.slug) && event.communitySlug===communitySlug, 'Invalid or duplicate event');
    ids.add(event.id); slugs.add(event.slug);
    exact(event.status==='scheduled' && label(event.communityName,160) && label(event.title), 'Invalid event details');
    validateSchedule(event);
    validateSets(event.lineup);
  }
}
export function validateLineup(file, display, group) {
  fields(file,['version','display','code','slot','communitySlug','displayRevision','events']);
  const ref=group.lineup;
  exact(ref && file.version===1 && file.display===display && file.code===group.code &&
    file.slot===group.slot && file.communitySlug===ref.communitySlug &&
    file.displayRevision===ref.revision, 'Lineup and directory disagree');
  validateEvents(file.events,file.communitySlug);
  return file;
}
export function fit(w, h, maxW, maxH) {
  exact([w, h, maxW, maxH].every(n => Number.isFinite(n) && n > 0), 'Invalid image or frame size');
  const f = Math.min(maxW / w, maxH / h);
  return [w*f, h*f];
}
export function pagePlan(art, grid) {
  exact(art.length === grid.slots.length && art.length >= 1 && art.length <= MAX_PRINTS + 1, 'Wrong slot count');
  return grid.walls.map(wall => ({...wall, mounts: wall.slots.map((i,pos) => {
    const a = art[i];
    const solo = i === 0 && !!grid.companion && !art[grid.companion];
    const [w,h] = grid.slots[i], limit = solo ? grid.soloWidth : w;
    const [width,height] = a ? fit(a.width, a.height, limit, h) : [limit,h];
    const x = wall.centres[pos] + (solo ? grid.soloOffset : 0);
    return { i, x, width, height, art:a };
  })}));
}
export function archivePlan(art) {
  exact(art.length <= MAX_PRINTS, 'At most 12 prints per display');
  const n = art.filter(Boolean).length;
  const prints = new Array(art.length*4).fill(0);
  if (!n) return {width:0,height:0,prints,tiles:[]};
  const cols = n===1 ? 1 : n<=4 ? 2 : n<=9 ? 3 : 4;
  const rows = Math.ceil(n/cols), pad = 8;
  const cw = Math.min(1024,Math.floor(2048/cols)), ch = Math.min(1024,Math.floor(2048/rows));
  const width = cols*cw, height = rows*ch;
  const tiles = [];
  for(let i=0; i<art.length; i++) {
    const a = art[i];
    if(!a) continue;
    const s = Math.min(1,(cw-2*pad)/a.width,(ch-2*pad)/a.height);
    const w=Math.max(1,Math.round(a.width*s)), h=Math.max(1,Math.round(a.height*s));
    const x=(tiles.length%cols)*cw+Math.floor((cw-w)/2);
    const y=Math.floor(tiles.length/cols)*ch+Math.floor((ch-h)/2);
    prints.splice(4*i,4,x,height-y-h,w,h);
    tiles.push({i,x,y,w,h,pad});
  }
  return {width,height,tiles,prints};
}
function validateGroupIdentity(g,codes,slots) {
  exact(typeof g.code === 'string' && /^[A-Z0-9]{4,10}$/.test(g.code) && !codes.has(g.code), 'Invalid or duplicate group code');
  codes.add(g.code);
  exact(typeof g.name === 'string' && g.name.trim().length && g.name.length<=48 && !/[<>\u0000-\u001f]/.test(g.name), 'Invalid group name');
  exact(Number.isInteger(g.slot) && g.slot>=1 && g.slot<=MAX_GROUPS && !slots.has(g.slot),'Group slot must be unique');
  slots.add(g.slot);
  exact(typeof g.revision === 'string' && /^[0-9A-F]{24}$/.test(g.revision),'Invalid revision');
}
function validateLineupReference(g) {
  const {bank,communitySlug,revision} = g.lineup;
  exact(Number.isInteger(bank) && Math.ceil(bank/2)===g.slot, 'Lineup outside its group');
  exact(identifier(communitySlug) && typeof revision === 'string' && /^[0-9A-F]{24}$/.test(revision), 'Invalid lineup reference');
}
const dimension=i=>Number.isInteger(i) && i>=0 && i<=2048;
function validateImages(g) {
  for(const ref of [g.featured,g.gallery]) {
    exact(Array.isArray(ref) && ref.length===3 && ref.every(dimension),'Invalid image header');
    const [bank,w,h] = ref;
    exact(bank===0 ? !w && !h : Math.ceil(bank/2)===g.slot && w>0 && h>0, 'Image outside its group');
  }
  exact(g.featured[1]<=1536 && g.featured[2]<=1536,'Feature exceeds the display limit');
  exact(!g.featured[0] || !g.gallery[0] || g.featured[0]===g.gallery[0],'Inconsistent art banks');
}
function validatePrints(rec,gallery,layout) {
  exact(Array.isArray(rec) && rec.length===4*(layout.slots.length-1) && rec.every(dimension), 'Invalid print list');
  const usedRects = [];
  for(let i=0;i<rec.length;i+=4) {
    const [x,y,w,h]=rec.slice(i,i+4);
    if (!(x+y+w+h)) continue;
    exact(w>0 && h>0 && x+w<=gallery[1] && y+h<=gallery[2], 'Print outside gallery');
    exact(!usedRects.some(r=>x<r.x+r.w && x+w>r.x && y<r.y+r.h && y+h>r.y), 'Prints overlap');
    usedRects.push({x,y,w,h});
  }
  exact(!!gallery[0]===!!usedRects.length,'Empty gallery mismatch');
}
// A group can publish only within a connection already granted by the venue.
// This builds a validated public snapshot. Authentication and asset lookups
// happen on the server, never from client-provided role or visibility flags.
export function validate(doc, layout) {
  exact(doc.version === 1 && doc.display === layout.key, 'Wrong display');
  exact(Array.isArray(doc.groups) && doc.groups.length<=MAX_GROUPS, 'Invalid group list');
  const slots = new Set(), codes = new Set();
  for(const g of doc.groups) {
    validateGroupIdentity(g,codes,slots);
    if (g.lineup !== undefined) validateLineupReference(g);
    validateImages(g);
    validatePrints(g.prints,g.gallery,layout);
    exact(g.featured[0] || g.gallery[0] || g.lineup, 'Empty group');
  }
  return doc;
}
