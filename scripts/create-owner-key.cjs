// Generates an owner key locally. The key is never embedded in application source.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const directory=path.join(__dirname,'..','.local');fs.mkdirSync(directory,{recursive:true,mode:0o700});
const file=path.join(directory,'hcc-owner-credentials.json');
if(fs.existsSync(file))throw new Error('Owner credentials already exist in .local. Move them to a secure backup before generating a replacement.');
const key=crypto.randomBytes(32).toString('hex'),hash=crypto.createHash('sha256').update(key).digest('hex');
fs.writeFileSync(file,JSON.stringify({ownerKey:key,ownerKeyHash:hash},null,2)+'\n',{mode:0o600,flag:'wx'});
console.log('Saved .local/hcc-owner-credentials.json with owner-only file permissions.');
console.log('Use ownerKey in the app. Set ownerKeyHash as the Cloudflare OWNER_KEY_HASH secret. Do not share or commit this file.');
