import {randomBytes,createHash,createPublicKey,verify} from 'node:crypto';
export async function authenticate(browser,kc,app,username,password){
  if (kc !== 'http://localhost:8082' || app !== 'http://localhost:5173' || username !== 'opspilot-e2e-owner') throw Error('Unexpected authentication target');
  const context=await browser.newContext({serviceWorkers:'block'}),page=await context.newPage();page.setDefaultTimeout(15000);
  const state=randomBytes(24).toString('base64url'),verifier=randomBytes(32).toString('base64url'),redirectUri=`${app}/incidents`;let code;
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(url.origin!==kc||url.pathname.startsWith('/admin/')||(request.method()==='POST'&&url.pathname.includes('/login-actions/required-action')))return route.abort('blockedbyclient');
    if(!request.isNavigationRequest())return route.continue();
    try{let r=await route.fetch({maxRedirects:0});for(let i=0;i<10;i++){
      const location=r.headers().location;if(![301,302,303,307,308].includes(r.status())||!location)return route.fulfill({response:r});
      const next=new URL(location,r.url());if(next.origin===app){if(next.pathname==='/incidents'&&next.searchParams.get('state')===state)code=next.searchParams.get('code');return route.abort('blockedbyclient');}
      if(next.origin!==kc)return route.abort('blockedbyclient');r=await context.request.get(next.href,{maxRedirects:0});
    }return route.abort('blockedbyclient');}catch{return route.abort('blockedbyclient');}
  });
  try{
    const url=new URL(`${kc}/realms/opspilot/protocol/openid-connect/auth`);
    url.search=new URLSearchParams({client_id:'opspilot-frontend',redirect_uri:redirectUri,response_type:'code',response_mode:'query',scope:'openid email profile',state,prompt:'login',code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'}).toString();
    await page.goto(url.href);await page.locator('#username').fill(username);await page.locator('#password').fill(password);await page.locator('#kc-login').click({noWaitAfter:true});
    const end=Date.now()+15000;while(!code&&Date.now()<end)await new Promise(r=>setTimeout(r,100));if(!code)throw Error();
    const response=await fetch(`${kc}/realms/opspilot/protocol/openid-connect/token`,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),body:new URLSearchParams({grant_type:'authorization_code',client_id:'opspilot-frontend',redirect_uri:redirectUri,code,code_verifier:verifier})});
    if(!response.ok)throw Error();const token=(await response.json()).access_token,parts=token.split('.');
    const header=JSON.parse(Buffer.from(parts[0],'base64url')),claims=JSON.parse(Buffer.from(parts[1],'base64url'));
    const certsResponse=await fetch(`${kc}/realms/opspilot/protocol/openid-connect/certs`,{redirect:'error',signal:AbortSignal.timeout(10000)});if(!certsResponse.ok||header.alg!=='RS256')throw Error();
    const key=(await certsResponse.json()).keys.find(k=>k.kid===header.kid&&k.use==='sig');
    if(!key||!verify('RSA-SHA256',Buffer.from(`${parts[0]}.${parts[1]}`),createPublicKey({key,format:'jwk'}),Buffer.from(parts[2],'base64url')))throw Error();
    const userResponse=await fetch(`${kc}/realms/opspilot/protocol/openid-connect/userinfo`,{headers:{Authorization:`Bearer ${token}`},redirect:'error',signal:AbortSignal.timeout(10000)});if(!userResponse.ok)throw Error();const info=await userResponse.json();
    if(claims.iss!==`${kc}/realms/opspilot`||![claims.aud].flat().includes('opspilot-backend')||claims.exp<=Date.now()/1000+60||claims.preferred_username!==username||info.preferred_username!==username||claims.sub!==info.sub||claims.email_verified!==true||info.email_verified!==true||typeof claims.email!=='string'||claims.email.trim().toLowerCase()!==info.email?.trim().toLowerCase())throw Error();
    return { token, expiresAt: claims.exp * 1000 };
  }finally{await context.close();}
}
