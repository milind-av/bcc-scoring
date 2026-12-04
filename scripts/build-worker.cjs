// Keep validation, ratings and public rendering in one source of truth for both backends.
const fs=require('node:fs'),path=require('node:path'),root=path.join(__dirname,'..');
const code=fs.readFileSync(root+'/backend/Code.gs','utf8'),analytics=fs.readFileSync(root+'/backend/Analytics.gs','utf8');
const functions=['validateState_','publicMatch_','publicDelivery_','forRole_','constantEqual_','validID_','validToken_','fail_'];
let shared=code.slice(code.indexOf('const BCC'),code.indexOf('\n\nfunction'))+'\n';
for(const name of functions){const start=code.indexOf('function '+name+'(');let end=code.indexOf('\nfunction ',start+1);if(end===-1)end=code.length;shared+=code.slice(start,end)+'\n';}
shared+=analytics+'\nexport { '+functions.concat(['season_','impacts_','explanation_','winCurve_','preMatchChance_','ratingsBefore_']).join(', ')+' };\n';
fs.writeFileSync(root+'/backend/worker/shared.mjs',shared);
// Charts (win %, worm, Manhattan, phases) are one file shared by the app and the public page.
const chartsJS=fs.readFileSync(root+'/backend/web/charts.js','utf8'),chartsCSS=fs.readFileSync(root+'/backend/web/charts.css','utf8');
let html=fs.readFileSync(root+'/backend/Public.html','utf8').replace('/*__CHARTS_CSS__*/',()=>chartsCSS).replace('/*__CHARTS_JS__*/',()=>chartsJS);
html=html.replace("const MATCH_ID = '<?= matchID ?>', TOKEN = '<?= token ?>';","const MATCH_ID = new URLSearchParams(location.search).get('match'), TOKEN = new URLSearchParams(location.search).get('token');");
const start=html.indexOf('function refresh(){'),end=html.indexOf('\ndocument.querySelectorAll',start);
html=html.slice(0,start)+`async function refresh(){if(!MATCH_ID||!TOKEN){$('loading').textContent='Open the match link shared by your club to view live scores.';return;}if(pending)return;pending=true;try{const r=await fetch('/public?match='+encodeURIComponent(MATCH_ID)+'&token='+encodeURIComponent(TOKEN),{cache:'no-store'});const data=await r.json();if(!r.ok||data.error)throw new Error(data.error||'Unable to refresh');success(data);}catch(e){failure(e);}}`+html.slice(end);
fs.writeFileSync(root+'/backend/worker/page.mjs','export default '+JSON.stringify(html)+';\n');
// The scoring engine as an ES module, so the Worker computes match awards with exactly the app's rules.
fs.writeFileSync(root+'/backend/worker/engine.mjs','// Generated from backend/web/engine.js. Do not edit.\nconst module = { exports: {} };\n'+fs.readFileSync(root+'/backend/web/engine.js','utf8')+'\nexport default module.exports;\n');
console.log('Built shared validation, analytics and scorecard for Cloudflare.');

// Browser scoring app served by the same Worker at /app/. Analytics.gs is bundled so web ratings match the server and iPhone.
const crypto=require('node:crypto'),web=root+'/backend/web/';
const js=analytics+'\n'+fs.readFileSync(web+'engine.js','utf8')+'\n'+chartsJS+'\n'+fs.readFileSync(web+'app.js','utf8');
const appHTML=fs.readFileSync(web+'app.html','utf8').replace('/*__CHARTS_CSS__*/',()=>chartsCSS),icon=fs.readFileSync(root+'/BCC-AppIcon.png');
const version=crypto.createHash('sha256').update(js+appHTML).digest('hex').slice(0,12);
const sw=fs.readFileSync(web+'sw.js','utf8').replace('__VERSION__',version);
const manifest=JSON.stringify({name:'BCC Scoring APP',short_name:'BCC Scoring',description:'Score club cricket live and sync with the BCC iPhone app.',start_url:'/app/',scope:'/app/',display:'standalone',orientation:'portrait',background_color:'#111314',theme_color:'#1f2624',icons:[{src:'/app/icon.png',sizes:'1024x1024',type:'image/png',purpose:'any'},{src:'/app/icon.png',sizes:'1024x1024',type:'image/png',purpose:'maskable'}]});
fs.writeFileSync(root+'/backend/worker/webapp.mjs','export const version='+JSON.stringify(version)+';\nexport const html='+JSON.stringify(appHTML)+';\nexport const js='+JSON.stringify(js)+';\nexport const sw='+JSON.stringify(sw)+';\nexport const manifest='+JSON.stringify(manifest)+';\nexport const icon='+JSON.stringify(icon.toString('base64'))+';\n');
console.log('Built web app '+version+' for /app/.');
