import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
const source=readFileSync(new URL('../plugins/myshows/myshows.js',import.meta.url),'utf8');
function harness(responses={},token='demo-token'){
 const saved=new Map([['settings',{login:'demo',threshold:80,enabled:true}],['watched',{}],['knownIds',{}],['token',token]]);
 const handlers={},calls=[];
 const TS={register(meta){assert.equal(meta.settings,true)},on(name,fn){handlers[name]=fn},toast(){},panel:{open(){}},storage:{get(k,d){return saved.has(k)?saved.get(k):d},set(k,v){saved.set(k,v)},remove(k){saved.delete(k)}},fetch(_url,opts){let p=JSON.parse(opts.body);calls.push({method:p.method||'session',params:p.params||p});return Promise.resolve({ok:true,json:()=>Promise.resolve(responses[p.method]||{result:true})})}};
 const ctx={TS,document:{getElementById(){return null}},console,Promise,Date,isFinite,String,Number,Math,Array,Object,parseInt};
 createContext(ctx);runInContext(source,ctx);return {saved,handlers,calls};
}
const settle=()=>new Promise(r=>setImmediate(r));
test('movie is marked once at 80 percent',async()=>{
 const h=harness({'movies.GetCatalog':{result:{items:[{movieId:99,title:'Fight Club',year:1999}]}}});
 const movie={tmdbId:'550',type:'movie',title:'Fight Club',year:1999,duration:7200};
 h.handlers['watch-progress']({...movie,position:5600});await settle();assert.equal(h.calls.length,0);
 h.handlers['watch-progress']({...movie,position:5760});for(let i=0;i<5;i++)await settle();
 assert.deepEqual(h.calls.map(x=>x.method),['movies.GetCatalog','manage.SetMovieStatus']);
 assert.equal(h.saved.get('watched')['movie:550']>0,true);
 h.handlers['watch-progress']({...movie,position:6800});await settle();assert.equal(h.calls.length,2);
});
test('exact episode is marked',async()=>{
 const h=harness({'shows.GetCatalog':{result:{items:[{showId:500,title:'Breaking Bad',year:2008}]}},'shows.GetById':{result:{seasons:[{season:2,episodes:[{id:33,seasonNumber:2,episodeNumber:1},{id:34,seasonNumber:2,episodeNumber:2}]}]}}});
 h.handlers['watch-progress']({tmdbId:'1396',type:'tv',title:'Breaking Bad',year:2008,season:2,episode:2,duration:2700,position:2300});
 for(let i=0;i<5;i++)await settle();
 assert.deepEqual(h.calls.map(x=>x.method),['shows.GetCatalog','shows.GetById','manage.CheckEpisode']);
 assert.equal(h.calls.at(-1).params.id,34);
});
test('ambiguous matches are skipped',async()=>{
 const h=harness({'movies.GetCatalog':{result:{items:[{movieId:4,title:'Crash'},{movieId:9,title:'Crash'}]}}});
 h.handlers['watch-progress']({type:'movie',title:'Crash',duration:100,position:90});
 for(let i=0;i<4;i++)await settle();
 assert.equal(h.calls.some(x=>x.method==='manage.SetMovieStatus'),false);
});
test('no account or unknown series sends nothing',async()=>{
 const h=harness({},'');h.handlers['watch-progress']({type:'movie',tmdbId:'550',duration:100,position:90});await settle();assert.equal(h.calls.length,0);
 const h2=harness();h2.handlers['watch-progress']({type:'tv',tmdbId:'42',duration:100,position:90});await settle();assert.equal(h2.calls.length,0);
});
