'use strict';

window.spotifyPlaylist = (() => {
  const flowKey = 'practice-spotify-authorization';
  const clientKey = 'practice-spotify-client-id';
  const tokenKey = 'practice-spotify-session';
  const callback = () => location.origin + '/';
  const publicClient = location.origin==='https://practice-studio-beta.pages.dev'
    ? 'bdeabd98f09f4c809824d004f0a7916d' : '';
  const validClient = value => /^[a-f0-9]{32}$/i.test(value);
  const validPlaylist = value => /^[a-zA-Z0-9]{22}$/.test(value);
  let session;
  try { session=JSON.parse(sessionStorage.getItem(tokenKey)||'null'); } catch {}
  const encode = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
  const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));

  function clientId(){
    try { return localStorage.getItem(clientKey)||publicClient; }
    catch { return publicClient; }
  }
  function saveClient(value){
    if(!validClient(value))return false;
    try{
      localStorage.setItem(clientKey,value);
      session=null;
      sessionStorage.removeItem(tokenKey);
      return true;
    }catch{return false;}
  }
  function connected(){
    return Boolean(session&&session.expires>Date.now()+5000);
  }
  async function authorize(playlistId,copyOldNotes=false){
    const client=clientId();
    if(!validClient(client)||!validPlaylist(playlistId))throw new Error('Spotify setup required');
    const state=random(), verifier=random();
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier));
    sessionStorage.setItem(flowKey,JSON.stringify({state,verifier,client,playlistId,copyOldNotes,created:Date.now()}));
    const params=new URLSearchParams({
      client_id:client,response_type:'code',redirect_uri:callback(),scope:'playlist-read-private',
      state,code_challenge_method:'S256',code_challenge:encode(new Uint8Array(hash))
    });
    location.assign('https://accounts.spotify.com/authorize?'+params);
  }
  async function finishAuthorization(){
    const current=new URL(location.href);
    if(!current.searchParams.has('state')||!(current.searchParams.has('code')||current.searchParams.has('error')))return null;
    const raw=sessionStorage.getItem(flowKey);
    if(!raw)return null;
    sessionStorage.removeItem(flowKey);
    const flow=JSON.parse(raw);
    const state=current.searchParams.get('state'), code=current.searchParams.get('code');
    for(const field of ['state','code','error','error_description'])current.searchParams.delete(field);
    history.replaceState(null,'',current);
    if(flow.state!==state||!validPlaylist(flow.playlistId)||flow.client!==clientId()||Date.now()-flow.created>15*60*1000){
      return {error:'Spotify 授權已失效，請重新載入播放清單。'};
    }
    if(!code)return {error:'Spotify 授權尚未完成，請重新載入播放清單。'};
    try{
      const response=await fetch('https://accounts.spotify.com/api/token',{
        method:'POST',credentials:'omit',signal:AbortSignal.timeout(15000),
        headers:{'Content-Type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams({client_id:flow.client,grant_type:'authorization_code',code,
          redirect_uri:callback(),code_verifier:flow.verifier})
      });
      if(!response.ok)throw new Error('Token exchange failed');
      const token=await response.json();
      if(typeof token.access_token!=='string'||!(token.expires_in>0))throw new Error('Invalid Spotify token');
      session={access:token.access_token,expires:Date.now()+token.expires_in*1000};
      try { sessionStorage.setItem(tokenKey,JSON.stringify(session)); } catch {}
      return {playlistId:flow.playlistId,copyOldNotes:flow.copyOldNotes===true};
    }catch{
      return {error:'Spotify 連線未完成。請確認 Client ID 與回呼網址設定，再重試。'};
    }
  }
  function listeningTrack(item,id=item.id){
    return {
      spotifyId:id,name:item.name.trim(),
      artists:(item.artists||[]).map(artist=>artist?.name).filter(Boolean),album:item.album?.name||'',
      movement:'',cue:'',notes:'',status:'還不熟',url:'https://open.spotify.com/track/'+id
    };
  }
  async function readTrack(id){
    if(!validPlaylist(id)||!connected())return null;
    try{
      const response=await fetch('https://api.spotify.com/v1/tracks/'+id,{
        credentials:'omit',headers:{Authorization:'Bearer '+session.access},signal:AbortSignal.timeout(6500)
      });
      if(!response.ok)return null;
      const track=await response.json();
      return track?.type==='track'&&track.name?.trim()?listeningTrack(track,id):null;
    }catch{return null;}
  }
  async function readTracks(id){
    if(!validPlaylist(id))throw new Error('Invalid playlist');
    if(!connected())throw Object.assign(new Error('Spotify login required'),{status:401});
    const endpoint='https://api.spotify.com/v1/playlists/'+id+'/items';
    const token=session.access;
    const limit=50, seen=new Set(), tracks=[];
    let offset=0, skipped=0;
    for(;;){
      const response=await fetch(endpoint+'?'+new URLSearchParams({limit,offset}),{
        credentials:'omit',headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(18000)
      });
      if(!response.ok){
        if(response.status===401&&session?.access===token){
          session=null;
          try { sessionStorage.removeItem(tokenKey); } catch {}
        }
        throw Object.assign(new Error('Spotify playlist request failed'),{status:response.status});
      }
      const data=await response.json();
      if(!Array.isArray(data.items))throw new Error('Invalid Spotify response');
      for(const row of data.items){
        const item=row?.item||row?.track;
        if(item?.type!=='track'||!validPlaylist(item.id)||!item.name?.trim()){
          skipped++;continue;
        }
        if(seen.has(item.id))continue;
        seen.add(item.id);
        tracks.push(listeningTrack(item));
      }
      if(!data.next)break;
      if(!data.items.length)throw new Error('Incomplete Spotify playlist');
      offset+=data.items.length;
    }
    return {tracks,skipped};
  }
  return {callback,clientId,saveClient,connected,authorize,finishAuthorization,readTracks,readTrack};
})();
