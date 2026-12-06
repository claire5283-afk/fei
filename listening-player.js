'use strict';

window.listeningPlayer = (() => {
  let apiPromise, active;
  const sdkUrl='https://open.spotify.com/embed/iframe-api/v1';
  function loadApi(){
    if(apiPromise)return apiPromise;
    apiPromise=new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      const timeout=setTimeout(()=>fail(),5000);
      function fail(){
        clearTimeout(timeout);
        delete window.onSpotifyIframeApiReady;
        script.remove();
        reject(new Error('Spotify player unavailable'));
      }
      window.onSpotifyIframeApiReady=api=>{
        clearTimeout(timeout);
        delete window.onSpotifyIframeApiReady;
        resolve(api);
      };
      script.src=sdkUrl;
      script.async=true;
      script.onerror=fail;
      document.head.append(script);
    });
    apiPromise.catch(()=>{apiPromise=null;});
    return apiPromise;
  }

  function stop(note){
    if(!active||(note&&active.note!==note))return;
    const previous=active;
    active=null;
    clearTimeout(previous.timer);
    previous.controller?.destroy();
    previous.host.replaceChildren();
  }

  function fallback(player){
    if(active!==player||!player.host.isConnected)return;
    clearTimeout(player.timer);
    player.controller?.destroy();
    player.controller=null;
    player.fallback=true;
    const frame=document.createElement('iframe');
    frame.src='https://open.spotify.com/embed/track/'+player.id;
    frame.title='Spotify 播放器';
    frame.height='152';
    frame.allow='autoplay; encrypted-media; fullscreen; picture-in-picture';
    player.host.replaceChildren(frame);
  }

  async function open(note,autoplay){
    if(active?.note===note)return;
    stop();
    const host=note.querySelector('[data-spotify-track]');
    if(!host)return;
    const player={note,host,id:host.dataset.spotifyTrack};
    active=player;
    try{
      const api=await loadApi();
      if(active!==player||!host.isConnected||!note.open)return;
      const mount=document.createElement('div');
      host.append(mount);
      player.timer=setTimeout(()=>fallback(player),6500);
      api.createController(mount,{uri:'spotify:track:'+player.id,height:152,width:'100%'},controller=>{
        if(active!==player||player.fallback){controller.destroy();return;}
        player.controller=controller;
        controller.addListener('ready',()=>{
          if(active!==player||player.fallback)return;
          clearTimeout(player.timer);
          if(autoplay)controller.play();
        });
      });
    }catch{
      fallback(player);
    }
  }

  let wanted;
  document.addEventListener('click',event=>{
    const summary=event.target.closest('.listening-movement > summary');
    if(!summary||summary.parentElement.open)return;
    wanted=summary.parentElement;
    if(wanted.querySelector('[data-spotify-track]'))loadApi().catch(()=>{});
  });
  document.addEventListener('toggle',event=>{
    const note=event.target;
    if(!note.matches?.('.listening-movement'))return;
    if(note.open){
      const autoplay=wanted===note;
      if(autoplay){
        wanted=null;
        open(note,true);
      }else if(!active)open(note,false);
    }else stop(note);
  },true);
  window.addEventListener('pagehide',()=>stop());
  return {stop};
})();
