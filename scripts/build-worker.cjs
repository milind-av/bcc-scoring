// Keep validation, ratings and public rendering in one source of truth for both backends.
const fs=require('node:fs'),path=require('node:path'),root=path.join(__dirname,'..');
const code=fs.readFileSync(root+'/backend/Code.gs','utf8'),analytics=fs.readFileSync(root+'/backend/Analytics.gs','utf8');
const functions=['validateState_','validCheck_','validText_','validInteger_','validUnique_','validatePlayer_','validateTeam_','validateMatch_','publicMatch_','publicDelivery_','forRole_','constantEqual_','validID_','validToken_','fail_'];
let shared=code.slice(code.indexOf('const BCC'),code.indexOf('\n\nfunction'))+'\n';
for(const name of functions){const start=code.indexOf('function '+name+'(');if(start<0)throw new Error('Missing '+name+' in Code.gs');let end=code.indexOf('\nfunction ',start+1);if(end===-1)end=code.length;shared+=code.slice(start,end)+'\n';}
// Stats saved on the server carry this version: a change to the ratings or the engine works them out again.
const analyticsVersion=require('node:crypto').createHash('sha256').update(analytics+fs.readFileSync(root+'/backend/web/engine.js','utf8')).digest('hex').slice(0,8);
shared+=analytics+'\nconst ANALYTICS_VERSION = '+JSON.stringify(analyticsVersion)+';\nexport { BCC, ANALYTICS_VERSION, '+functions.concat(['season_','seasonStart_','seasonMatch_','seasonOrder_','impacts_','explanation_','winCurve_','preMatchChance_','ratingsBefore_']).join(', ')+' };\n';
fs.writeFileSync(root+'/backend/worker/shared.mjs',shared);
// Sending only what changed (ball deltas), the same code in the Worker, the app and the public page.
const web=root+'/backend/web/',syncJS=fs.readFileSync(web+'sync.js','utf8');
fs.writeFileSync(root+'/backend/worker/delta.mjs','// Generated from backend/web/sync.js. Do not edit.\nconst module = { exports: {} };\n'+syncJS+'\nexport default module.exports;\n');
// Charts (win %, worm, Manhattan, phases) are one file shared by the app and the public page.
const chartsJS=fs.readFileSync(web+'charts.js','utf8'),chartsCSS=fs.readFileSync(web+'charts.css','utf8');
let html=fs.readFileSync(root+'/backend/Public.html','utf8').replace('/*__CHARTS_CSS__*/',()=>chartsCSS).replace('/*__CHARTS_JS__*/',()=>chartsJS);
html=html.replace("const MATCH_ID = '<?= matchID ?>', TOKEN = '<?= token ?>';","const MATCH_ID = new URLSearchParams(location.search).get('match'), TOKEN = new URLSearchParams(location.search).get('token'), CLUB = new URLSearchParams(location.search).get('club') || '';");
// The page works out live impact and the win chart itself (Analytics.gs, kept in its own scope), and refreshes with deltas.
const start=html.indexOf('function refresh(){'),end=html.indexOf('\ndocument.querySelectorAll',start);
if(start<0||end<0)throw new Error('Public.html: refresh() not found');
const pageAnalytics='const BCCAnalytics = (() => {\n'+analytics+'\nreturn { impacts_, explanation_, winCurve_ };\n})();\n';
html=html.slice(0,start)+pageAnalytics+syncJS+'\n'+fs.readFileSync(web+'score-page.js','utf8')+html.slice(end);
fs.writeFileSync(root+'/backend/worker/page.mjs','export default '+JSON.stringify(html)+';\n');
// The scoring engine as an ES module, so the Worker computes match awards with exactly the app's rules.
fs.writeFileSync(root+'/backend/worker/engine.mjs','// Generated from backend/web/engine.js. Do not edit.\nconst module = { exports: {} };\n'+fs.readFileSync(web+'engine.js','utf8')+'\nexport default module.exports;\n');
console.log('Built shared validation, analytics, sync and scorecard for Cloudflare.');

// Browser scoring app served by the same Worker at /app/. Analytics.gs is bundled so web ratings match the server and iPhone.
const crypto=require('node:crypto');
const js=analytics+'\n'+fs.readFileSync(web+'engine.js','utf8')+'\n'+chartsJS+'\n'+syncJS+'\n'+fs.readFileSync(web+'app.js','utf8');
const rawAppHTML=fs.readFileSync(web+'app.html','utf8').replace('/*__CHARTS_CSS__*/',()=>chartsCSS),icon=fs.readFileSync(root+'/BCC-AppIcon.png');
const version=crypto.createHash('sha256').update(js+rawAppHTML).digest('hex').slice(0,12);
const appHTML=rawAppHTML.replaceAll('__VERSION__',version);
const sw=fs.readFileSync(web+'sw.js','utf8').replaceAll('__VERSION__',version);
const manifest=JSON.stringify({name:'Crease',short_name:'Crease',description:'Live scoring, ratings and stats for club cricket.',start_url:'/app/',scope:'/app/',display:'standalone',orientation:'portrait',background_color:'#0b100e',theme_color:'#0f261f',icons:[{src:'/app/icon.png',sizes:'1024x1024',type:'image/png',purpose:'any'},{src:'/app/icon.png',sizes:'1024x1024',type:'image/png',purpose:'maskable'}]});
fs.writeFileSync(root+'/backend/worker/webapp.mjs','export const version='+JSON.stringify(version)+';\nexport const html='+JSON.stringify(appHTML)+';\nexport const js='+JSON.stringify(js)+';\nexport const sw='+JSON.stringify(sw)+';\nexport const manifest='+JSON.stringify(manifest)+';\nexport const icon='+JSON.stringify(icon.toString('base64'))+';\n');
console.log('Built web app '+version+' for /app/.');
