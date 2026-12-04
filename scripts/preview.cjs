// Run node scripts/preview.cjs, then open http://127.0.0.1:8787 . No dependencies.
const fs=require('node:fs'),vm=require('node:vm'),http=require('node:http');
const fixture=structuredClone(require('./fixture.cjs'));const root=require('node:path').join(__dirname,'..');
const context={};vm.createContext(context);vm.runInContext(fs.readFileSync(root+'/backend/Analytics.gs','utf8'),context);vm.runInContext(fs.readFileSync(root+'/backend/Code.gs','utf8'),context);
// A live chase preview with one over to play, not an externally hosted match.
fixture.matches[0].status='live';fixture.matches[0].oversLimit=3;
const season=context.season_(fixture),m=fixture.matches[0];
const analysis={impacts:context.impacts_(m,season.ratings),changes:[]};const names=Object.fromEntries(fixture.players.map(p=>[p.id,p.name]));
analysis.impacts.forEach(i=>i.explanation=context.explanation_(i,m,names,season.ratings));
const payload={updatedAt:Date.now()/1000,players:fixture.players.map(({id,name,specialty})=>({id,name,specialty})),teams:fixture.teams.map(({id,name,shortName,color})=>({id,name,shortName,color})),match:context.publicMatch_(m),analysis};
const html=fs.readFileSync(root+'/backend/Public.html','utf8').replace('<!-- LOCAL_PREVIEW_DATA -->','<script>window.__BCC_DEMO='+JSON.stringify(payload).replace(/</g,'\\u003c')+';</script>');
if(process.argv.includes('--export')){fs.mkdirSync(root+'/preview',{recursive:true});fs.writeFileSync(root+'/preview/index.html',html);console.log('Wrote preview/index.html');}
else {const server=http.createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(html)});server.listen(8787,'127.0.0.1',()=>console.log('BCC sample live scoreboard: http://127.0.0.1:8787'));}
