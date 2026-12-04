// Google OIDC ID-token verification using WebCrypto RS256 and Google's rotating JWKS.
// No token, Google access token, name, picture, or password is stored by this module.
const ISSUERS=['https://accounts.google.com','accounts.google.com'];
const JWKS_URL='https://www.googleapis.com/oauth2/v3/certs';
let cachedKeys=[],cacheExpires=0,lastFetch=0;
const unauthorized=()=>{const e=new Error('Google identity could not be verified. Please sign in again.');e.hccCode='UNAUTHORIZED';return e;};
function decodeBytes(value){if(typeof value!=='string'||!/^[A-Za-z0-9_-]+$/.test(value))throw unauthorized();return Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));}
export async function verifyGoogleIDToken(token,env,options={}){
  try{
    if(typeof token!=='string'||token.length>12000||!env.GOOGLE_WEB_CLIENT_ID)throw unauthorized();
    const [head,body,signature,...extra]=token.split('.');if(extra.length||!signature)throw unauthorized();
    const header=JSON.parse(new TextDecoder().decode(decodeBytes(head))),claims=JSON.parse(new TextDecoder().decode(decodeBytes(body)));
    if(header.alg!=='RS256'||typeof header.kid!=='string'||header.kid.length>200)throw unauthorized();
    const now=options.now??Math.floor(Date.now()/1000),fetcher=options.fetcher||fetch;
    let keys=options.keys;
    if(!keys){
      if(now>=cacheExpires||(!cachedKeys.some(k=>k.kid===header.kid)&&now-lastFetch>=60)){
        const response=await fetcher(JWKS_URL,{headers:{Accept:'application/json'}});if(!response.ok)throw unauthorized();
        const data=await response.json();if(!Array.isArray(data.keys))throw unauthorized();
        cachedKeys=data.keys;lastFetch=now;const age=Number(/max-age=(\d+)/.exec(response.headers.get('cache-control')||'')?.[1]||300);
        cacheExpires=now+Math.min(86400,Math.max(60,age));
      }
      keys=cachedKeys;
    }
    const jwk=keys.find(k=>k.kid===header.kid&&k.kty==='RSA'&&(!k.alg||k.alg==='RS256')&&(!k.use||k.use==='sig'));if(!jwk)throw unauthorized();
    const key=await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
    if(!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,decodeBytes(signature),new TextEncoder().encode(head+'.'+body)))throw unauthorized();
    if(!ISSUERS.includes(claims.iss)||claims.aud!==env.GOOGLE_WEB_CLIENT_ID||!Number.isFinite(claims.exp)||claims.exp<=now||!Number.isFinite(claims.iat)||claims.iat>now+30||claims.iat<now-7200)throw unauthorized();
    if(claims.nbf!==undefined&&(!Number.isFinite(claims.nbf)||claims.nbf>now+30))throw unauthorized();
    const allowedParties=[env.GOOGLE_WEB_CLIENT_ID,env.GOOGLE_IOS_CLIENT_ID].filter(Boolean);
    if(claims.azp&&!allowedParties.includes(claims.azp))throw unauthorized();
    if(typeof claims.sub!=='string'||!/^\d{1,255}$/.test(claims.sub)||typeof claims.email!=='string'||claims.email.length>254||claims.email_verified!==true)throw unauthorized();
    const email=claims.email.trim().toLowerCase();
    // Google is authoritative for Gmail and verified Workspace accounts. Third-party
    // Google-account emails need a separate ownership challenge, which this app does not claim to provide.
    if(!email.endsWith('@gmail.com')&&!(typeof claims.hd==='string'&&claims.hd.length)){
      const e=new Error('Use a Gmail or Google Workspace account. Other email domains need separate email verification.');e.hccCode='FORBIDDEN';throw e;
    }
    return {sub:claims.sub,email};
  }catch(e){if(e.hccCode)throw e;throw unauthorized();}
}
