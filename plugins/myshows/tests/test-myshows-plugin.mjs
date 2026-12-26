import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';

const source = readFileSync(new URL('../plugins/myshows/myshows.js', import.meta.url), 'utf8');
function harness(options={}) {
  const saved = new Map([
    ['settings', {threshold: options.threshold ?? 80, enabled: true}],
    ['scrobbleToken', options.token===undefined ? 'demo-token' : options.token],
    ['scrobbleWatchedV2', {}]
  ]);
  const handlers={}, calls=[], notices=[];
  let now=Date.now();
  const responses=options.responses || {};
  const TS={
    register(meta){assert.equal(meta.settings,true);},
    on(name,cb){handlers[name]=cb;},
    toast(text){notices.push(text);},
    panel:{open(){}},
    storage:{
      get(k,d){return saved.has(k)?saved.get(k):d;},
      set(k,v){saved.set(k,v);},
      remove(k){saved.delete(k);}
    },
    fetch(url,opts){
      const body=opts.body ? JSON.parse(opts.body) : undefined;
      calls.push({url,method:opts.method,body,headers:opts.headers});
      const endpoint=url.slice('https://myshows.me/scrobble'.length);
      const response=responses[endpoint]||{ok:true,status:200,body:{action:endpoint==='/stop'?'scrobble':endpoint.substring(1), match:'exact'}};
      return Promise.resolve({ok:response.ok,status:response.status,json:()=>Promise.resolve(response.body)});
    }
  };
  const ctx={TS,document:{getElementById(){return null}},console,Promise,Date,isFinite,String,Number,Math,Array,Object,parseInt};
  createContext(ctx);
  runInContext(source,ctx);
  return {saved,handlers,calls,notices};
}
const settle=async()=>{for(let i=0;i<6;i++)await new Promise(r=>setImmediate(r));};
test('under threshold only starts and over threshold finishes movie',async()=>{
 const h=harness(),movie={tmdbId:'550',type:'movie',title:'Fight Club',year:1999,duration:7200};
 h.handlers['watch-progress']({...movie,position:5600});await settle();
 assert.deepEqual(h.calls.map(x=>x.url.split('/').at(-1)),['start']);
 h.handlers['watch-progress']({...movie,position:5760});await settle();
 assert.deepEqual(h.calls.map(x=>x.url.split('/').at(-1)),['start','stop']);
 assert.equal(h.calls[1].body.movie.ids.tmdb,'550');
 assert.equal(h.calls[1].body.progress,80);
 assert.equal(h.saved.get('scrobbleWatchedV2')['movie:550']>0,true);
 h.handlers['watch-progress']({...movie,position:6800});await settle();assert.equal(h.calls.length,2);
});
test('correct show and season/episode provided',async()=>{
 const h=harness();
 h.handlers['watch-progress']({tmdbId:'1396',type:'tv',title:'Breaking Bad',year:2008,season:2,episode:2,duration:2700,position:2300});
 await settle();
 assert.deepEqual(h.calls.map(x=>x.url.split('/').at(-1)),['start','stop']);
 assert.equal(h.calls[1].body.show.ids.tmdb,'1396');
 assert.equal(h.calls[1].body.episode.season,2);
 assert.equal(h.calls[1].body.episode.number,2);
});
test('token absent or episode unknown triggers no sync',async()=>{
 const h=harness({token:''});h.handlers['watch-progress']({type:'movie',tmdbId:'550',duration:100,position:90});await settle();assert.equal(h.calls.length,0);
 const h2=harness();h2.handlers['watch-progress']({type:'tv',tmdbId:'42',duration:100,position:90});await settle();assert.equal(h2.calls.length,0);
});
test('remote stop not acknowledged is not marked locally',async()=>{
 const h=harness({responses:{'/stop':{ok:true,status:200,body:{action:'pause',match:'exact'}}}});
 h.handlers['watch-progress']({type:'movie',tmdbId:'10',title:'Test',duration:100,position:90});await settle();
 assert.equal(h.calls.length,2);
 assert.equal(Object.keys(h.saved.get('scrobbleWatchedV2')).length,0);
});
test('threshold cannot fall below MyShows API 80 percent',async()=>{
 const h=harness({threshold:50});
 h.handlers['watch-progress']({type:'movie',tmdbId:'10',title:'Test',duration:100,position:70});await settle();
 assert.equal(h.calls.length,1);
});
