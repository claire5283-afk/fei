'use strict';

window.practiceBuddies = (() => {
  const config=window.practiceBuddyFirebaseConfig;
  const root=document.createElement('div');
  root.className='buddy-area';
  const sessionId=crypto.randomUUID();
  let api,user,profile,setup,authEpoch=0,timerRunning=false,ownPresence=false;
  let authEntry='login', focusAuthEntry=false;
  let stops=[], friendStops=new Map(), invites=new Map(), friends=new Map();
  let socialProfile, socialEditor, activeThread;
  let groups=new Map(), groupStops=new Map(), groupState='loading', groupEditor;
  let chatNotifications;
  const chatToasts=new Map();
  let socialLoadState='loading', stopSocialLoad, socialLoadTimer, socialLoadVersion=0;
  let weeklyStart='', weeklyReady=false, weeklyFailed=false, weeklyTotals=new Map(), weeklyStops=new Map();
  let localGuest, pendingRecords={}, savedRecords={}, historyStatus='', syncProblem=false;
  const accountButton=()=>document.querySelector('#studio-account');
  const guestLogs=()=>localGuest??=d.logs;
  const historyKey=uid=>'practice-history-pending:'+uid;
  const historyRef=uid=>api.collection(api.db,'practiceHistory',uid,'entries');
  const writeInProgress=new Set();
  const recordIds=new WeakMap();
  let lastHistorySignature='';
  const accountRecords=()=>({...savedRecords,...pendingRecords});
  const visibleRecords=records=>records.filter(record=>!record.deleted);
  const weeklyRef=uid=>api.collection(api.db,'buddyWeekly',uid,'entries');

  function weekStart(day=date()){
    const first=new Date(day+'T12:00:00');
    first.setDate(first.getDate()-(first.getDay()+6)%7);
    return first.toLocaleDateString('sv-SE');
  }

  function writePractice(uid,collection,id,entry){
    const target=api.doc(collection,id);
    if(!entry.weeklySeconds)return api.setDoc(target,entry);
    const batch=api.writeBatch(api.db);
    const weekly=api.doc(weeklyRef(uid),id);
    batch.set(target,entry);
    if(entry.deleted)batch.delete(weekly);
    else batch.set(weekly,{seconds:entry.weeklySeconds,week:entry.weeklyWeek});
    return batch.commit();
  }

  function showHistory(){
    const entries=Object.entries(accountRecords());
    entries.forEach(([id,entry])=>recordIds.set(entry,id));
    const logs=visibleRecords(entries.map(([,entry])=>entry))
      .sort((a,b)=>b.date.localeCompare(a.date)||b.createdAt-a.createdAt);
    const signature=JSON.stringify(entries.sort(([a],[b])=>a.localeCompare(b)));
    if(signature===lastHistorySignature)return;
    lastHistorySignature=signature;
    d.logs=logs;
    if(page===0||page===6)render();
  }

  function setHistoryStatus(text){
    historyStatus=text;
    const node=select('account-history-status');
    if(node)node.textContent=text;
  }

  function savePending(uid){
    try{localStorage.setItem(historyKey(uid),JSON.stringify(pendingRecords));}
    catch{setHistoryStatus('這台裝置無法暫存尚未同步的紀錄。');}
  }

  function syncHistory(uid,epoch){
    if(epoch!==authEpoch)return;
    const entries=Object.entries(pendingRecords);
    if(!entries.length)return;
    const collection=historyRef(uid);
    syncProblem=false;
    setHistoryStatus('正在同步練習紀錄…');
    for(const [id,entry] of entries){
      const key=uid+'/'+id;
      if(writeInProgress.has(key))continue;
      writeInProgress.add(key);
      writePractice(uid,collection,id,entry).then(()=>{
        if(epoch!==authEpoch)return;
        savedRecords[id]=entry;
        if(pendingRecords[id]===entry)delete pendingRecords[id];
        savePending(uid);
        if(!Object.keys(pendingRecords).length)setHistoryStatus('練習紀錄已同步。');
      }).catch(()=>{
        if(epoch===authEpoch){
          syncProblem=true;
          setHistoryStatus('同步尚未完成。紀錄已暫存在這台裝置，可以重試。');
        }
      }).finally(()=>{
        writeInProgress.delete(key);
        if(epoch===authEpoch&&pendingRecords[id]&&pendingRecords[id]!==entry)syncHistory(uid,epoch);
      });
    }
  }

  function recordPractice(entry){
    if(!user?.emailVerified){
      guestLogs().unshift(entry);
      d.logs=visibleRecords(guestLogs());
      return;
    }
    pendingRecords[crypto.randomUUID()]={...entry,createdAt:Date.now()};
    savePending(user.uid);
    showHistory();
    syncHistory(user.uid,authEpoch);
  }

  function changePractice(entry,changes){
    if(!user?.emailVerified){
      const index=guestLogs().indexOf(entry);
      if(index<0)return false;
      guestLogs()[index]={...entry,...changes};
      d.logs=visibleRecords(guestLogs());
      save();
      render();
      return true;
    }
    const id=recordIds.get(entry);
    const current=accountRecords()[id];
    if(!current||current.deleted&&!Object.hasOwn(changes,'deleted'))return false;
    const next={...current,...changes};
    if(next.weeklySeconds&&next.date!==current.date)next.weeklyWeek=weekStart(next.date);
    pendingRecords[id]=next;
    savePending(user.uid);
    showHistory();
    syncHistory(user.uid,authEpoch);
    return true;
  }

  function deletedPractice(){
    const entries=user?.emailVerified?Object.entries(accountRecords()):guestLogs().map(entry=>[null,entry]);
    return entries.filter(([,entry])=>entry.deleted).map(([id,entry])=>{
      if(id)recordIds.set(entry,id);
      return entry;
    });
  }

  function startHistory(uid,epoch){
    try{pendingRecords=JSON.parse(localStorage.getItem(historyKey(uid))||'{}');}
    catch{pendingRecords={};}
    setHistoryStatus('正在載入練習紀錄…');
    showHistory();
    stops.push(api.onSnapshot(historyRef(uid),snapshot=>{
      if(epoch!==authEpoch)return;
      savedRecords=Object.fromEntries(snapshot.docs.map(doc=>[doc.id,doc.data()]));
      showHistory();
      if(!syncProblem&&!Object.keys(pendingRecords).length)setHistoryStatus('練習紀錄已同步。');
    },()=>{if(epoch===authEpoch)setHistoryStatus('目前無法載入雲端練習紀錄。');}));
    syncHistory(uid,epoch);
  }
  const select=id=>root.querySelector('#'+id);
  const notify=text=>{const node=select('buddy-notice');if(node)node.textContent=text;};
  const safe=value=>esc(value??'');
  const clean=value=>String(value||'').trim();
  const field=(label,id,type='text',attributes='')=>'<label for="'+id+'">'+label+'</label><input id="'+id+'" type="'+type+'" '+attributes+'>';
  const value=id=>select(id)?.value||'';
  const action=(text,id)=>'<button type="button" id="'+id+'">'+text+'</button>';
  const submit=text=>'<button class="primary" type="submit">'+text+'</button>';
  const handle=(form,fn)=>{
    const node=select(form);
    node.onsubmit=async event=>{
      event.preventDefault();
      const button=node.querySelector('[type=submit]');
      button.disabled=true;
      notify('');
      try{await fn();}
      catch(error){notify(errorMessage(error));}
      finally{button.disabled=false;}
    };
  };
  function errorMessage(error){
    const messages={
      'auth/invalid-credential':'電子郵件或密碼不正確。',
      'auth/email-already-in-use':'這個信箱已有帳號，請直接登入。',
      'auth/invalid-email':'電子郵件格式不正確，請檢查後再試。',
      'auth/too-many-requests':'嘗試次數過多，請稍後再試。',
      'auth/quota-exceeded':'目前已達驗證信寄送上限，請稍後再試。',
      'permission-denied':'無法完成這個操作，請確認帳號已驗證或邀請仍有效。'
    };
    return messages[error?.code]||error?.messageZh||'操作未完成，請稍後再試。';
  }
  const fail=messageZh=>Object.assign(new Error(messageZh),{messageZh});

  async function connect(){
    if(!config||setup)return setup;
    setup=(async()=>{
      const cdn='https://www.gstatic.com/firebasejs/13.4.0/';
      const [app,auth,db]=await Promise.all([
        import(cdn+'firebase-app.js'),import(cdn+'firebase-auth.js'),import(cdn+'firebase-firestore.js')
      ]);
      const firebase=app.initializeApp(config,'practice-buddies');
      api={...auth,...db,auth:auth.getAuth(firebase),db:db.getFirestore(firebase)};
      api.onAuthStateChanged(api.auth,account=>accountChanged(account).catch(error=>notify(errorMessage(error))));
    })().catch(()=>{setup=null;root.innerHTML='<section><p>目前無法連到帳號服務。</p>'+action('再試一次','buddy-retry')+'</section>';select('buddy-retry').onclick=connect;});
    return setup;
  }

  const ref=(type,id)=>api.doc(api.db,type,id);
  const profileRef=uid=>ref('buddyProfiles',uid);
  const updateRef=uid=>ref('buddyUpdates',uid);

  function clearListeners(){
    socialEditor?.close();
    activeThread?.close();
    groupEditor?.close();
    for(const key of chatToasts.keys())removeChatToast(key);
    groupStops.forEach(stop=>stop());
    groupStops.clear();groups.clear();groupState='loading';
    cancelSocialLoad();
    socialProfile=null;
    socialLoadState='loading';
    weeklyStops.forEach(stop=>stop());
    weeklyStops.clear();weeklyTotals.clear();
    weeklyStart='';weeklyReady=false;weeklyFailed=false;
    stops.forEach(stop=>stop());
    stops=[];
    friendStops.forEach(stop=>stop());
    friendStops=new Map();
    invites=new Map();
    friends=new Map();
  }

  async function accountChanged(account){
    guestLogs();
    const epoch=++authEpoch;
    clearListeners();
    user=account;
    profile=null;
    ownPresence=false;
    savedRecords={};
    pendingRecords={};
    lastHistorySignature='';
    syncProblem=false;
    if(accountButton())accountButton().textContent=user?'我的帳號':'登入';
    updateWeeklyOptIn();
    window.practiceClassroom?.accountChanged(api,user);
    if(page===9){lessonDraft=null;render();}
    if(!user||!user.emailVerified){
      d.logs=visibleRecords(guestLogs());
      if(page===0||page===6)render();
      draw();
      return;
    }
    startSocialLoad(user.uid,epoch);
    startHistory(user.uid,epoch);
    draw();
    const snap=await api.getDoc(profileRef(user.uid));
    if(epoch!==authEpoch)return;
    profile=snap.data();
    refreshWeekly();
    window.practiceClassroom?.setProfile(profile);
    draw();
    if(profile)subscribe(epoch);
  }

  function cancelSocialLoad(){
    socialLoadVersion++;
    clearTimeout(socialLoadTimer);
    stopSocialLoad?.();
    stopSocialLoad=null;
  }

  function startSocialLoad(uid,epoch){
    cancelSocialLoad();
    const version=socialLoadVersion;
    const current=()=>epoch===authEpoch&&version===socialLoadVersion;
    socialLoadState='loading';
    drawSocialCard();
    socialLoadTimer=setTimeout(()=>{
      if(!current()||socialLoadState==='ready')return;
      socialLoadState='slow';
      drawSocialCard();
    },4500);
    stopSocialLoad=api.onSnapshot(ref('buddySocialProfiles',uid),{includeMetadataChanges:true},snapshot=>{
      if(!current())return;
      if(snapshot.metadata.fromCache){
        if(snapshot.exists()&&socialLoadState!=='ready'){socialProfile=snapshot.data();drawSocialCard();}
        return;
      }
      clearTimeout(socialLoadTimer);
      socialProfile=snapshot.data()||{};
      socialLoadState='ready';
      window.practiceClassroom?.setDisplayName(socialProfile.name);
      drawSocialCard();
    },()=>{
      if(!current())return;
      clearTimeout(socialLoadTimer);
      socialLoadState='error';
      drawSocialCard();
    });
  }

  function draw(){
    let html='<div id="buddy-notice" role="status"></div>';
    if(!config){
      root.innerHTML=html+'<section><h2>帳號與好友</h2><p>預覽版尚未連接帳號服務。</p></section>';
      return;
    }
    if(!api){root.innerHTML=html+'<p>正在連接帳號服務…</p>';return;}
    if(!user){
      root.innerHTML=html+'<section><h2>登入</h2><form id="buddy-login">'+field('電子郵件','login-email','email','required autocomplete="username"')+
        field('密碼','login-pass','password','required autocomplete="current-password"')+submit('登入')+'</form></section>'+
        '<details class="listen-options" '+(authEntry==='signup'?'open':'')+'><summary>建立帳號</summary><form id="buddy-signup">'+
        field('電子郵件','signup-email','email','required autocomplete="email"')+
        field('密碼（至少 8 個字元）','signup-pass','password','minlength="8" required autocomplete="new-password"')+
        submit('建立帳號')+'</form></details>';
      handle('buddy-login',()=>api.signInWithEmailAndPassword(api.auth,clean(value('login-email')),value('login-pass')));
      handle('buddy-signup',async()=>{
        const result=await api.createUserWithEmailAndPassword(api.auth,clean(value('signup-email')),value('signup-pass'));
        await api.sendEmailVerification(result.user);
        notify('已送出驗證信。也請查看垃圾郵件或「其他」收件匣。');
      });
      if(focusAuthEntry){focusAuthEntry=false;select(authEntry==='signup'?'signup-email':'login-email').focus();}
      return;
    }
    html+='<div class="buddy-header"><small>'+safe(user.email)+'</small>'+action('登出','buddy-signout')+'</div>';
    if(!user.emailVerified){
      root.innerHTML=html+'<section><h2>驗證電子郵件</h2><p>打開驗證信的連結，完成後回來確認。</p><div class="buddy-buttons">'+action('我已驗證','buddy-verified')+
        action('重寄驗證信','buddy-resend')+'</div><p>收不到信？請檢查 Outlook 的垃圾郵件與「其他」收件匣。學校或公司信箱也可以請郵件管理員查看隔離區。</p>'+
        '<div class="buddy-buttons">'+action('← 返回登入','buddy-back-login')+action('換一個信箱註冊','buddy-change-email')+'</div></section>';
      select('buddy-back-login').onclick=()=>leaveVerification('login');
      select('buddy-change-email').onclick=()=>leaveVerification('signup');
      select('buddy-verified').onclick=()=>tryAction(async()=>{
        await api.reload(user);
        if(!user.emailVerified)throw fail('還沒完成驗證。請先點電子郵件中的連結。');
        await api.getIdToken(user,true);
        await accountChanged(user);
      });
      const resend=select('buddy-resend');
      resend.onclick=()=>tryAction(async()=>{
        if(resend.disabled)return;
        const account=user,epoch=authEpoch;
        resend.disabled=true;
        try{
          await api.sendEmailVerification(account);
          if(epoch===authEpoch)notify('已重寄驗證信。如果收不到，可以換一個信箱註冊。');
        }catch(error){
          if(epoch===authEpoch)throw error;
        }finally{resend.disabled=false;}
      });
    }else if(root.parentElement?.hasAttribute('data-account')){
      root.innerHTML=html+'<section id="account-social"></section><section><h2>練習紀錄</h2><p id="account-history-status" role="status">'+safe(historyStatus)+'</p>'
        +action('重試同步','account-sync')
        +(guestLogs().length?'<p>這台裝置有 '+guestLogs().length+' 筆訪客練習紀錄。匯入後，它們也能在其他裝置查看。</p>'+action('匯入這台裝置的紀錄','account-import'):'')
        +'</section>';
      drawSocialCard();
      select('account-sync').onclick=()=>syncHistory(user.uid,authEpoch);
      const importButton=select('account-import');
      if(importButton)importButton.onclick=()=>{
        const uid=user.uid;
        const importedKey='practice-history-imported:'+uid;
        let imported=[];
        try{imported=JSON.parse(localStorage.getItem(importedKey)||'[]');}catch{}
        guestLogs().forEach((entry,index,logs)=>{
          if(entry.deleted)return;
          entry.localId??=crypto.randomUUID();
          if(imported.includes(entry.localId))return;
          const {localId,...record}=entry;
          pendingRecords[localId]={...record,createdAt:Date.now()+logs.length-index};
          imported.push(localId);
        });
        save();
        savePending(uid);
        try{localStorage.setItem(importedKey,JSON.stringify(imported));}catch{}
        showHistory();
        syncHistory(uid,authEpoch);
        notify('已加入同步佇列。');
      };
    }else if(!profile){
      root.innerHTML=html+'<section><h2>設定暱稱</h2><p>好友 ID 會自動產生。</p><form id="buddy-profile">'+field('暱稱','buddy-name','text','required maxlength="48"')+submit('儲存暱稱')+'</form></section>';
      handle('buddy-profile',createProfile);
    }else{
      root.innerHTML=html+'<section><h2>我的好友 ID</h2><div class="row"><strong class="buddy-id">'+safe(profile.code)+'</strong>'+
        action('複製 ID','buddy-copy')+'</div><form id="buddy-invite">'+field('朋友的 ID','buddy-code','text','required maxlength="14" autocomplete="off"')+submit('送出邀請')+
        '</form></section><section id="buddy-weekly"></section><section><h2>好友聊天室</h2><div id="buddy-friends"></div></section>'+
        '<section id="buddy-groups"></section>'+
        '<section><h2>分享練習</h2><label class="buddy-toggle"><input id="buddy-presence" type="checkbox" '+(profile.showPresence?'checked':'')+
        '> 計時時顯示「練習中」給好友</label><form id="buddy-progress">'+field('練習曲目或目標','buddy-title','text','required maxlength="120"')+
        field('練習分鐘數','buddy-minutes','number','min="0" max="1440" step="1" required')+
        '<div class="buddy-buttons">'+action('帶入最近一次練習','buddy-latest')+submit('分享給好友')+
        action('收回分享','buddy-unshare')+'</div></form></section>';
      select('buddy-copy').onclick=()=>tryAction(async()=>{await navigator.clipboard.writeText(profile.code);notify('好友 ID 已複製。');});
      handle('buddy-invite',sendInvite);
      handle('buddy-progress',shareProgress);
      select('buddy-latest').onclick=()=>{
        const log=d.logs[0];
        if(!log){notify('目前沒有練習紀錄。');return;}
        select('buddy-title').value=log.name;
        select('buddy-minutes').value=Math.round(log.minutes);
      };
      select('buddy-unshare').onclick=()=>tryAction(async()=>{
        await api.setDoc(updateRef(user.uid),{progress:api.deleteField()},{merge:true});
        notify('已收回練習分享。');
      });
      select('buddy-presence').onchange=event=>tryAction(async()=>{
        const next=event.target.checked;
        try{
          if(!next){
            await publishPresence(false);
            const batch=api.writeBatch(api.db);
            batch.update(profileRef(user.uid),{showPresence:false});
            batch.set(updateRef(user.uid),{presence:api.deleteField()},{merge:true});
            await batch.commit();
          }else await api.updateDoc(profileRef(user.uid),{showPresence:true});
          profile.showPresence=next;
          if(next&&timerRunning)await publishPresence(true);
        }catch(error){event.target.checked=profile.showPresence;throw error;}
      });
      drawFriends();
      drawGroups();
      drawWeekly();
    }
    select('buddy-signout').onclick=()=>tryAction(async()=>{try{await publishPresence(false);}finally{await api.signOut(api.auth);}});
  }

  async function leaveVerification(destination){
    authEntry=destination;
    focusAuthEntry=true;
    try{await api.signOut(api.auth);}
    catch(error){focusAuthEntry=false;authEntry='login';notify(errorMessage(error));}
  }

  async function tryAction(fn){
    notify('');
    try{await fn();}
    catch(error){notify(errorMessage(error));}
  }

  async function createProfile(){
    const name=clean(value('buddy-name'));
    if(!name)throw fail('請輸入暱稱。');
    const code=Array.from(crypto.getRandomValues(new Uint8Array(6)),n=>n.toString(16).padStart(2,'0')).join('').toUpperCase();
    const batch=api.writeBatch(api.db);
    batch.set(profileRef(user.uid),{name,code,showPresence:false});
    batch.set(ref('buddyCodes',code),{uid:user.uid,name});
    const epoch=authEpoch;
    await batch.commit();
    if(epoch!==authEpoch)return;
    profile={name,code,showPresence:false};
    refreshWeekly();
    window.practiceClassroom?.setProfile(profile);
    draw();
    subscribe(epoch);
  }

  async function sendInvite(){
    const code=clean(value('buddy-code')).replace(/[-\s]/g,'').toUpperCase();
    if(!/^[A-F0-9]{12}$/.test(code))throw fail('請輸入 12 碼好友 ID。');
    if(code===profile.code)throw fail('這是你自己的好友 ID。');
    const target=(await api.getDoc(ref('buddyCodes',code))).data();
    if(!target)throw fail('找不到這個好友 ID。');
    if([...invites.values()].some(edge=>edge.from===target.uid||edge.to===target.uid))throw fail('這位朋友已有邀請或好友關係。');
    await api.setDoc(ref('buddyInvites',user.uid+'_'+target.uid),{
      from:user.uid,to:target.uid,fromCode:profile.code,toCode:code,state:'pending'
    });
    select('buddy-code').value='';
    notify('已送出好友邀請。');
  }

  function subscribe(epoch){
    subscribeGroups(epoch);
    const incoming=new Map(), outgoing=new Map(), collection=api.collection(api.db,'buddyInvites');
    for(const [side,target] of [['from',outgoing],['to',incoming]]){
      const query=api.query(collection,api.where(side,'==',user.uid));
      stops.push(api.onSnapshot(query,snapshot=>{
        if(epoch!==authEpoch)return;
        target.clear();
        snapshot.docs.forEach(doc=>target.set(doc.id,{...doc.data(),id:doc.id}));
        invites=new Map([...outgoing,...incoming]);
        refreshFriends(epoch);
      },error=>notify(errorMessage(error))));
    }
  }

  function refreshFriends(epoch){
    const known=new Set();
    invites.forEach(edge=>{
      const other=edge.from===user.uid?edge.to:edge.from;
      const code=edge.from===user.uid?edge.toCode:edge.fromCode;
      known.add(other);
      let entry=friends.get(other);
      if(!entry){
        entry={code,name:code,updates:null};
        friends.set(other,entry);
        api.getDoc(ref('buddyCodes',code)).then(snap=>{
          if(epoch===authEpoch&&friends.get(other)===entry){entry.name=snap.data()?.name||code;drawFriends();}
        }).catch(()=>{});
      }
      if(edge.state==='accepted'&&!friendStops.has(other)){
        const stopUpdates=api.onSnapshot(updateRef(other),snap=>{
          if(epoch===authEpoch&&friends.get(other)===entry){entry.updates=snap.data();drawFriends();}
        },()=>{if(epoch===authEpoch){entry.updates=null;drawFriends();}});
        const stopProfile=api.onSnapshot(ref('buddySocialProfiles',other),snap=>{
          if(epoch===authEpoch&&friends.get(other)===entry){entry.social=snap.data();drawFriends();}
        },()=>{});
        const latest=api.query(friendMessages(edge.id),api.orderBy('sentAt','desc'),api.limit(1));
        const stopMessages=api.onSnapshot(latest,snap=>{
          if(epoch!==authEpoch||friends.get(other)!==entry)return;
          trackChatMessage(entry,edge.id,snap.docs[0],entry.social?.name||entry.name,()=>openFriendThread(invites.get(edge.id)));
          drawFriends();updateMessageBadge();
        },()=>{});
        friendStops.set(other,()=>{stopUpdates();stopProfile();stopMessages();});
      }
      if(edge.state!=='accepted'&&friendStops.has(other)){
        friendStops.get(other)();
        friendStops.delete(other);
        entry.updates=null;
        entry.social=null;
        entry.unread=false;
      }
    });
    friends.forEach((_,id)=>{
      if(known.has(id))return;
      friendStops.get(id)?.();
      friendStops.delete(id);
      friends.delete(id);
    });
    if(activeThread&&!activeThread.dataset.edge.startsWith('group:')&&!invites.has(activeThread.dataset.edge))activeThread.close();
    drawFriends();
    updateMessageBadge();
    refreshWeekly();
  }

  function updateWeeklyOptIn(){
    const option=document.querySelector('#practice-weekly');
    if(!option)return;
    const status=document.querySelector('#practice-weekly-status');
    option.disabled=!weeklyReady;
    if(!weeklyReady)option.checked=false;
    status.textContent=weeklyReady?'好友只會看到排行時數。':
      !user?.emailVerified?'登入並驗證帳號後可使用排行。':
      !profile?'先建立好友 ID 即可參加排行。':
      weeklyFailed?'好友排行目前尚未連線。':'正在確認排行服務…';
  }

  function refreshWeekly(){
    if(!user?.emailVerified||!profile){
      updateWeeklyOptIn();
      return;
    }
    const current=weekStart();
    if(weeklyStart!==current){
      weeklyStops.forEach(stop=>stop());
      weeklyStops.clear();weeklyTotals.clear();
      weeklyReady=false;weeklyFailed=false;
      weeklyStart=current;
    }
    const roster=new Set([user.uid,...friendStops.keys()]);
    for(const [uid,stop] of weeklyStops){
      if(roster.has(uid))continue;
      stop();weeklyStops.delete(uid);weeklyTotals.delete(uid);
    }
    const epoch=authEpoch;
    for(const uid of roster){
      if(weeklyStops.has(uid))continue;
      const query=api.query(weeklyRef(uid),api.where('week','==',current));
      weeklyStops.set(uid,api.onSnapshot(query,{includeMetadataChanges:true},snapshot=>{
        if(epoch!==authEpoch||current!==weeklyStart)return;
        weeklyTotals.set(uid,snapshot.docs.reduce((sum,entry)=>sum+entry.data().seconds,0));
        if(uid===user.uid&&!snapshot.metadata.fromCache){weeklyReady=true;weeklyFailed=false;updateWeeklyOptIn();}
        drawWeekly();
      },()=>{
        if(epoch!==authEpoch||current!==weeklyStart)return;
        if(uid===user.uid){weeklyFailed=true;weeklyReady=false;updateWeeklyOptIn();}
        drawWeekly();
      }));
    }
    drawWeekly();
  }

  function drawWeekly(){
    const host=select('buddy-weekly');
    if(!host)return;
    const rows=[...weeklyTotals].map(([uid,seconds])=>{
      const mine=uid===user.uid, entry=friends.get(uid);
      const name=mine?(socialProfile?.name||profile.name):(entry?.social?.name||entry?.name||'好友');
      const presence=entry?.updates?.presence;
      const time=presence?.updatedAt?.toMillis?.();
      let state='';
      if(mine)state='你';
      else if(time&&presence.active&&Date.now()-time<120000)state='練習中';
      else if(time)state='上次顯示練習：'+new Date(time).toLocaleString('zh-TW',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
      return {name,seconds,state};
    }).sort((a,b)=>b.seconds-a.seconds||a.name.localeCompare(b.name,'zh-TW'));
    let rank=0, previous=-1;
    host.innerHTML='<h2>本週好友排行</h2><small>'+safe(weeklyStart)+' 起 · 週一重計</small>'+
      (!weeklyReady?'<p>'+(weeklyFailed?'排行目前無法載入。':'正在載入…')+'</p>':
        '<ol class="weekly-ranking">'+rows.map(({name,seconds,state},index)=>{
          if(seconds!==previous){rank=index+1;previous=seconds;}
          const minutes=Math.floor(seconds/60),hours=Math.floor(minutes/60);
          const duration=hours?hours+' 小時 '+minutes%60+' 分鐘':seconds&&minutes===0?seconds+' 秒':minutes+' 分鐘';
          return '<li><span aria-label="第 '+rank+' 名">'+rank+'</span><div><strong>'+safe(name)+'</strong>'+
            (state?'<small>'+safe(state)+'</small>':'')+'</div><span>'+duration+'</span></li>';
        }).join('')+'</ol><p>只計入儲存時勾選排行的計時時間。</p>');
  }

  function drawFriends(){
    const target=select('buddy-friends');
    if(!target)return;
    target.innerHTML=[...invites.values()].map(edge=>{
      const incoming=edge.to===user.uid, friend=friends.get(incoming?edge.from:edge.to);
      const data=friend?.updates, accepted=edge.state==='accepted';
      const updated=data?.presence?.updatedAt?.toMillis?.()||0;
      const active=accepted&&data?.presence?.active&&Date.now()-updated<120000;
      const state=accepted?(active?'練習中':'未顯示練習狀態'):(incoming?'收到邀請':'等待對方接受');
      const progress=accepted&&data?.progress?'<p>'+safe(data.progress.title)+' · '+safe(data.progress.minutes)+' 分鐘</p>':'';
      const controls=accepted?'<button type="button" data-buddy-op="message">'+(friend?.unread?'新訊息':'聊天')+'</button><button type="button" data-buddy-op="delete">移除好友</button>':
        incoming?'<button class="primary" type="button" data-buddy-op="accept">接受</button><button type="button" data-buddy-op="delete">略過</button>':
        '<button type="button" data-buddy-op="delete">取消邀請</button>';
      const name=friend?.social?.name||friend?.name||'好友';
      const identity=accepted?avatarHtml(friend?.social?.avatar,name):'';
      const bio=accepted&&friend?.social?.bio?'<p>'+safe(friend.social.bio)+'</p>':'';
      return '<article class="buddy-person" data-edge="'+safe(edge.id)+'"><div class="row"><div class="social-identity">'+identity+'<strong>'+safe(name)+
        '</strong></div><small>'+state+'</small></div>'+bio+progress+'<div class="buddy-buttons">'+controls+'</div></article>';
    }).join('')||'<p>輸入朋友的 ID，即可送出邀請。</p>';
    target.onclick=event=>{
      const button=event.target.closest('[data-buddy-op]');
      if(!button)return;
      const edge=button.closest('[data-edge]').dataset.edge;
      if(button.dataset.buddyOp==='message'){openFriendThread(invites.get(edge));return;}
      const doc=ref('buddyInvites',edge);
      tryAction(()=>button.dataset.buddyOp==='accept'?api.updateDoc(doc,{state:'accepted'}):api.deleteDoc(doc));
    };
  }

  const isAvatar=value=>typeof value==='string'&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(value);

  function avatarHtml(avatar,name){
    return isAvatar(avatar)?'<img class="social-avatar" src="'+safe(avatar)+'" alt="" width="48" height="48">':
      '<span class="social-avatar social-initial" aria-hidden="true">'+safe(Array.from(name||'♫')[0])+'</span>';
  }

  function drawSocialCard(){
    const card=select('account-social');
    if(!card)return;
    const name=socialProfile?.name||profile?.name||'我的帳號';
    const message={
      loading:'正在載入個人資料…',
      slow:'連線時間比平常長，可以重試。',
      error:'目前無法載入個人資料，可以重試。'
    }[socialLoadState];
    card.innerHTML='<h2>個人資料</h2><div class="social-identity">'+avatarHtml(socialProfile?.avatar,name)+'<strong>'+safe(name)+'</strong></div>'+
      (socialProfile?.bio?'<p>'+safe(socialProfile.bio)+'</p>':'')+
      (message?'<p role="status">'+safe(message)+'</p>':'')+
      '<div class="buddy-buttons">'+(socialLoadState==='ready'?action('編輯個人資料','social-edit'):
        socialLoadState==='loading'?'':action('重試載入','social-retry'))+
      '<button type="button" id="account-messages" data-a="go:7">好友與留言</button></div>';
    const edit=select('social-edit'),retry=select('social-retry');
    if(edit)edit.onclick=openSocialEditor;
    if(retry)retry.onclick=()=>startSocialLoad(user.uid,authEpoch);
    updateMessageBadge();
  }

  const friendMessages=edgeId=>api.collection(api.db,'buddyInvites',edgeId,'messages');
  const threadReadKey=edgeId=>'practice-message-read:'+user.uid+':'+edgeId;
  function hasReadThread(edgeId,messageId){
    try{return localStorage.getItem(threadReadKey(edgeId))===messageId;}catch{return false;}
  }
  function markThreadRead(edgeId,messageId){
    try{localStorage.setItem(threadReadKey(edgeId),messageId);}catch{}
  }
  function updateMessageBadge(){
    const button=select('account-messages');
    if(button)button.textContent=[...friends.values(),...groups.values()].some(entry=>entry.unread)?'聊天室 · 有新訊息':'聊天室';
  }

  function trackChatMessage(entry,key,message,title,open){
    const incoming=message&&message.data().from!==user.uid;
    const viewing=activeThread?.dataset.edge===key&&activeThread.open;
    if(incoming&&viewing)markThreadRead(key,message.id);
    entry.unread=Boolean(incoming&&!hasReadThread(key,message.id)&&!viewing);
    if(entry.lastMessage!==undefined&&entry.lastMessage!==message?.id&&entry.unread)showChatToast(key,title,open);
    entry.lastMessage=message?.id||'';
  }

  function removeChatToast(key){
    const item=chatToasts.get(key);
    if(!item)return;
    clearTimeout(item.timeout);
    item.node.remove();
    chatToasts.delete(key);
    if(!chatToasts.size){chatNotifications?.remove();chatNotifications=null;}
  }

  function showChatToast(key,title,open){
    removeChatToast(key);
    if(chatToasts.size>=3)removeChatToast(chatToasts.keys().next().value);
    if(!chatNotifications){
      chatNotifications=document.createElement('div');
      chatNotifications.className='chat-notifications';
      document.body.append(chatNotifications);
    }
    const toast=document.createElement('aside');
    toast.className='chat-toast';
    toast.innerHTML='<div role="status"><small>新訊息</small><strong>'+safe(title)+'</strong></div>'+
      '<button type="button" data-open>開啟</button><button type="button" data-close aria-label="關閉通知">×</button>';
    toast.querySelector('[data-open]').onclick=()=>{removeChatToast(key);open();};
    toast.querySelector('[data-close]').onclick=()=>removeChatToast(key);
    chatNotifications.append(toast);
    chatToasts.set(key,{node:toast,timeout:setTimeout(()=>removeChatToast(key),10000)});
  }

  const groupMessages=id=>api.collection(api.db,'buddyGroups',id,'messages');
  function subscribeGroups(epoch){
    const query=api.query(api.collection(api.db,'buddyGroups'),api.where('members','array-contains',user.uid));
    stops.push(api.onSnapshot(query,{includeMetadataChanges:true},snap=>{
      if(epoch!==authEpoch)return;
      if(!snap.metadata.fromCache)groupState='ready';
      const roster=new Set(snap.docs.map(item=>item.id));
      for(const [id,stop] of groupStops){
        if(roster.has(id))continue;
        stop();groupStops.delete(id);groups.delete(id);
        removeChatToast('group:'+id);
        if(activeThread?.dataset.edge==='group:'+id)activeThread.close();
      }
      for(const item of snap.docs){
        const id=item.id;
        const group=groups.get(id)||{};
        Object.assign(group,item.data(),{id});
        groups.set(id,group);
        if(activeThread?.dataset.edge==='group:'+id)activeThread.querySelector('#friend-thread-title').textContent=group.name;
        if(groupStops.has(id))continue;
        const latest=api.query(groupMessages(id),api.orderBy('sentAt','desc'),api.limit(1));
        groupStops.set(id,api.onSnapshot(latest,snapshot=>{
          if(epoch!==authEpoch||groups.get(id)!==group)return;
          trackChatMessage(group,'group:'+id,snapshot.docs[0],group.name,()=>openGroup(group));
          drawGroups();updateMessageBadge();
        },()=>{}));
      }
      drawGroups();updateMessageBadge();
    },()=>{if(epoch===authEpoch){groupState='offline';drawGroups();}}));
  }

  function drawGroups(){
    const host=select('buddy-groups');
    if(!host)return;
    host.innerHTML='<div class="row"><h2>群組聊天</h2>'+
      (groupState==='ready'?'<button type="button" data-create>＋ 建立群組</button>':'')+'</div>'+
      (groupState==='ready'?([...groups.values()].map(group=>'<div class="row chat-group"><div><strong>'+safe(group.name)+
        '</strong><small> · '+group.members.length+' 人</small></div><div class="buddy-buttons"><button type="button" data-open="'+safe(group.id)+'">'+
        (group.unread?'新訊息':'打開聊天室')+'</button>'+
        (group.owner===user.uid?'<button type="button" data-rename="'+safe(group.id)+'">改名</button>':'')+
        '<button type="button" data-leave="'+safe(group.id)+'">退出</button></div></div>').join('')||
        '<p>還沒有群組。可選擇已接受的好友一起聊天。</p>'):
        '<p>'+(groupState==='loading'?'正在載入群組…':'群組聊天目前無法連線。')+'</p>');
    host.onclick=event=>{
      const button=event.target.closest('button');
      if(!button)return;
      if(button.hasAttribute('data-create')){openGroupEditor();return;}
      if(button.dataset.open){const group=groups.get(button.dataset.open);if(group)openGroup(group);return;}
      if(button.dataset.rename){const group=groups.get(button.dataset.rename);if(group)openGroupEditor(group);return;}
      const group=groups.get(button.dataset.leave);
      if(group&&window.confirm('確定退出「'+group.name+'」？'))tryAction(()=>api.updateDoc(ref('buddyGroups',group.id),{
        members:api.arrayRemove(user.uid)
      }));
    };
  }

  function openGroupEditor(existing){
    if(existing&&(existing.owner!==user.uid||!existing.members.includes(user.uid)))return;
    const accepted=[...friendStops.keys()];
    const dialog=document.createElement('dialog');
    groupEditor=dialog;
    dialog.className='cal-editor chat-dialog';
    dialog.setAttribute('aria-labelledby','new-group-title');
    dialog.innerHTML='<form><div class="row"><h2 id="new-group-title">'+(existing?'編輯群組名稱':'建立群組')+'</h2><button type="button" data-close>取消</button></div>'+
      (existing||accepted.length>=2?'<label for="group-name">群組名稱</label><input id="group-name" maxlength="60" required value="'+safe(existing?.name)+'">'+
        (existing?'':'<fieldset><legend>選 2 到 4 位好友</legend>'+accepted.map(uid=>{
          const friend=friends.get(uid);
          return '<label class="chat-member"><input type="checkbox" name="member" value="'+safe(uid)+'">'+safe(friend.social?.name||friend.name)+'</label>';
        }).join('')+'</fieldset>')+'<p role="status"></p>'+submit(existing?'儲存名稱':'建立聊天室'):'<p>至少需要兩位已接受的好友才可以建立群組。</p>')+'</form>';
    const form=dialog.querySelector('form'), epoch=authEpoch;
    form.querySelector('[data-close]').onclick=()=>dialog.close();
    form.onsubmit=async event=>{
      event.preventDefault();
      const name=form.querySelector('#group-name')?.value.trim();
      const members=[...new FormData(form).getAll('member')];
      const status=form.querySelector('[role=status]'),button=form.querySelector('[type=submit]');
      if(!status||epoch!==authEpoch)return;
      if(!name){status.textContent='請輸入群組名稱。';return;}
      if(!existing&&(members.length<2||members.length>4||members.some(uid=>!friendStops.has(uid)))){
        status.textContent='請選擇 2 到 4 位目前的好友。';return;
      }
      button.disabled=true;
      try{
        if(existing){
          if(existing.name!==name)await api.updateDoc(ref('buddyGroups',existing.id),{name});
          if(epoch===authEpoch)dialog.close();
        }else{
          const group={id:crypto.randomUUID(),name,members:[user.uid,...members],owner:user.uid};
          await api.setDoc(ref('buddyGroups',group.id),{name,members:group.members,owner:group.owner,createdAt:api.serverTimestamp()});
          if(epoch===authEpoch){dialog.close();openGroup(group);}
        }
      }catch{status.textContent=existing?'群組名稱未能儲存，請稍後再試。':'群組未能建立，請稍後再試。';}
      finally{button.disabled=false;}
    };
    dialog.addEventListener('close',()=>{if(groupEditor===dialog)groupEditor=null;dialog.remove();},{once:true});
    document.body.append(dialog);dialog.showModal();
  }

  async function resizeAvatar(file){
    if(!file.type.startsWith('image/')||file.size>8*1024*1024)throw fail('請選擇 8 MB 以下的圖片。');
    const bitmap=await createImageBitmap(file);
    try{
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=128;
      const context=canvas.getContext('2d');
      const size=Math.min(bitmap.width,bitmap.height);
      context.fillStyle='#fff';
      context.fillRect(0,0,128,128);
      context.drawImage(bitmap,(bitmap.width-size)/2,(bitmap.height-size)/2,size,size,0,0,128,128);
      return canvas.toDataURL('image/jpeg',.76);
    }finally{bitmap.close();}
  }

  function openSocialEditor(){
    if(!socialProfile)return;
    const epoch=authEpoch,uid=user.uid;
    const dialog=document.createElement('dialog');
    socialEditor=dialog;
    let avatar=socialProfile.avatar||'', reading=false;
    const name=socialProfile.name||profile?.name||'';
    dialog.className='cal-editor';
    dialog.setAttribute('aria-labelledby','social-editor-title');
    dialog.innerHTML='<form><h2 id="social-editor-title">編輯個人資料</h2>'+
      '<p>已接受的好友可以看到大頭貼、名稱和簡介。</p><div data-avatar>'+avatarHtml(avatar,name)+'</div>'+
      '<label for="social-file">更換大頭貼</label><input id="social-file" type="file" accept="image/*">'+
      '<button type="button" data-remove>移除照片</button>'+
      '<label for="social-name">顯示名稱</label><input id="social-name" maxlength="48" value="'+safe(name)+'" required>'+
      '<label for="social-bio">簡介</label><textarea id="social-bio" maxlength="180" rows="2">'+safe(socialProfile.bio)+'</textarea>'+
      '<p role="status"></p><div class="row"><button type="button" data-close>取消</button>'+submit('儲存個人資料')+'</div></form>';
    const find=selector=>dialog.querySelector(selector);
    const status=find('[role=status]'), button=find('[type=submit]');
    const preview=()=>{find('[data-avatar]').innerHTML=avatarHtml(avatar,find('#social-name').value);};
    find('[data-remove]').onclick=()=>{if(!reading){avatar='';find('#social-file').value='';preview();}};
    find('#social-file').onchange=async event=>{
      if(!event.target.files.length)return;
      reading=true;button.disabled=true;event.target.disabled=true;
      try{avatar=await resizeAvatar(event.target.files[0]);preview();status.textContent='';}
      catch(error){status.textContent=error.messageZh||'無法讀取圖片，請換一張試試。';}
      finally{reading=false;event.target.disabled=false;button.disabled=false;}
    };
    find('form').onsubmit=async event=>{
      event.preventDefault();
      const next={name:find('#social-name').value.trim(),bio:find('#social-bio').value.trim(),avatar};
      if(!next.name){status.textContent='請輸入顯示名稱。';return;}
      if(epoch!==authEpoch||reading)return;
      button.disabled=true;
      try{
        await api.setDoc(ref('buddySocialProfiles',uid),next);
        if(epoch!==authEpoch)return;
        socialProfile=next;window.practiceClassroom?.setDisplayName(next.name);
        drawSocialCard();dialog.close();notify('個人資料已儲存。');
      }catch{status.textContent='目前無法儲存個人資料，請稍後再試。';}
      finally{button.disabled=false;}
    };
    find('[data-close]').onclick=()=>dialog.close();
    dialog.addEventListener('close',()=>{if(socialEditor===dialog)socialEditor=null;dialog.remove();},{once:true});
    document.body.append(dialog);dialog.showModal();
  }

  function openFriendThread(edge){
    if(edge?.state!=='accepted')return;
    const friend=friends.get(edge.from===user.uid?edge.to:edge.from);
    const name=friend?.social?.name||friend?.name||'好友';
    openChat({key:edge.id,title:name,collection:friendMessages(edge.id),entry:friend,nameFor:()=>name});
  }

  function openGroup(group){
    openChat({key:'group:'+group.id,title:group.name,collection:groupMessages(group.id),entry:group,
      nameFor:message=>message.name||'群組成員',group:true,
      onRename:group.owner===user.uid?()=>openGroupEditor(group):null});
  }

  function openChat({key,title,collection,entry,nameFor,group=false,onRename}){
    if(activeThread?.open)activeThread.close();
    removeChatToast(key);
    const uid=user.uid,epoch=authEpoch;
    const dialog=document.createElement('dialog');
    activeThread=dialog;dialog.dataset.edge=key;dialog.className='cal-editor chat-dialog chat-dock';
    dialog.setAttribute('aria-labelledby','friend-thread-title');
    dialog.innerHTML='<header class="chat-dock-header"><h2 id="friend-thread-title">'+safe(title)+
      '</h2><div class="buddy-buttons">'+(onRename?'<button type="button" data-rename>改名</button>':'')+
      '<button type="button" data-close aria-label="關閉聊天室">×</button></div></header><div class="social-messages" role="log" aria-label="聊天訊息"></div>'+
      '<form><label for="friend-message">輸入訊息</label><textarea id="friend-message" rows="2" maxlength="500" required></textarea>'+
      '<p role="status"></p>'+submit('送出訊息')+'</form>';
    const find=selector=>dialog.querySelector(selector);
    const query=api.query(collection,api.orderBy('sentAt','desc'),api.limit(50));
    const stop=api.onSnapshot(query,snapshot=>{
      if(epoch!==authEpoch)return;
      const latest=snapshot.docs[0];
      if(latest&&latest.data().from!==uid){
        markThreadRead(key,latest.id);
        if(entry)entry.unread=false;
        drawFriends();drawGroups();updateMessageBadge();
      }
      const messages=find('.social-messages');
      const nearBottom=messages.scrollHeight-messages.scrollTop-messages.clientHeight<45;
      messages.innerHTML=snapshot.docs.slice().reverse().map(doc=>{
        const data=doc.data();
        const time=data.sentAt?.toDate()?.toLocaleString('zh-TW')||'';
        const mine=data.from===uid;
        return '<article class="chat-message '+(mine?'mine':'')+'"><small>'+safe(mine?'你':nameFor(data))+' '+safe(time)+
          '</small><p>'+safe(data.text)+'</p></article>';
      }).join('')||'<p>還沒有訊息。</p>';
      if(nearBottom||latest?.data().from===uid)messages.scrollTop=messages.scrollHeight;
    },()=>{find('[role=status]').textContent='目前無法載入訊息。';});
    find('form').onsubmit=async event=>{
      event.preventDefault();
      const input=find('#friend-message'), status=find('[role=status]'), button=find('[type=submit]');
      const text=input.value.trim();
      if(!text||epoch!==authEpoch)return;
      status.textContent='';button.disabled=true;input.readOnly=true;
      try{
        const message={from:uid,text,sentAt:api.serverTimestamp()};
        if(group)message.name=socialProfile?.name||profile.name;
        await api.addDoc(collection,message);
        input.value='';input.focus();
      }catch{status.textContent='訊息未送出，請確認你仍有這個聊天室的使用權限。';}
      finally{button.disabled=false;input.readOnly=false;}
    };
    find('#friend-message').onkeydown=event=>{
      if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing&&!find('[type=submit]').disabled){
        event.preventDefault();
        find('form').requestSubmit();
      }
    };
    find('[data-close]').onclick=()=>dialog.close();
    if(onRename)find('[data-rename]').onclick=onRename;
    dialog.addEventListener('keydown',event=>{if(event.key==='Escape')dialog.close();});
    dialog.addEventListener('close',()=>{stop();if(activeThread===dialog)activeThread=null;dialog.remove();},{once:true});
    document.body.append(dialog);dialog.show();
  }

  async function shareProgress(){
    const title=clean(value('buddy-title')), minutes=Number(value('buddy-minutes'));
    if(!title||!Number.isInteger(minutes)||minutes<0||minutes>1440)throw fail('請填寫曲目和有效的練習分鐘數。');
    await api.setDoc(updateRef(user.uid),{progress:{title,minutes,sharedAt:api.serverTimestamp()}},{merge:true});
    notify('這則練習進度已分享給好友。');
  }

  let presenceQueue=Promise.resolve();
  function publishPresence(active){
    const uid=user?.uid;
    if(!uid||!profile||!api||(!profile.showPresence&&active))return Promise.resolve();
    const update=async()=>{
      if(user?.uid!==uid)return;
      const dbRef=updateRef(uid);
      if(active){
        await api.setDoc(dbRef,{presence:{session:sessionId,active:true,updatedAt:api.serverTimestamp()}},{merge:true});
        ownPresence=true;
      }else if(ownPresence){
        await api.runTransaction(api.db,async tx=>{
          const current=(await tx.get(dbRef)).data()?.presence;
          if(current?.session===sessionId)tx.update(dbRef,{presence:{session:sessionId,active:false,updatedAt:api.serverTimestamp()}});
        });
        ownPresence=false;
      }
    };
    presenceQueue=presenceQueue.catch(()=>{}).then(update);
    return presenceQueue;
  }
  setInterval(()=>{drawFriends();refreshWeekly();},15000);
  setInterval(()=>{if(timerRunning)publishPresence(true).catch(()=>{});},55000);
  window.addEventListener('pagehide',()=>{publishPresence(false).catch(()=>{});});
  draw();
  guestLogs();
  d.logs=visibleRecords(guestLogs());
  connect();
  return {
    mount(){
      guestLogs();
      const host=document.querySelector('#practice-buddies');
      if(host){host.append(root);draw();}
      window.practiceClassroom?.mount(document.querySelector('#classroom'));
      updateWeeklyOptIn();
      connect();
    },
    guestLogs,
    recordPractice,
    changePractice,
    deletedPractice,
    weeklyContribution(seconds,day){
      if(!weeklyReady||seconds<1)return {};
      return {weeklyWeek:weekStart(day),weeklySeconds:Math.min(seconds,86400)};
    },
    timerChanged(running){
      timerRunning=running;
      publishPresence(running).catch(()=>notify('目前無法更新練習狀態。'));
    }
  };
})();

window.practiceClassroom = (() => {
  let host, api, user, profile, displayName='', listeners=[], selected='', mode='teacher', opened=false, message='';
  let outgoing=[], incoming=[], sent=[], received=[], draft={}, sending=false, accountVersion=0;
  const safe=value=>esc(value??'');
  const doc=(collection,id)=>api.doc(api.db,collection,id);
  const validCode=value=>String(value||'').trim().replace(/[\s-]/g,'').toUpperCase();
  const choices=()=>outgoing.filter(link=>link.state==='accepted');
  const activeStudent=()=>choices().find(link=>link.studentUid===selected);
  const ordered=items=>items.slice().sort((a,b)=>b.note.date.localeCompare(a.note.date)||(b.sentAt?.toMillis()||0)-(a.sentAt?.toMillis()||0));
  const teacherName=()=>displayName||profile?.name||'';
  const refreshForms=()=>document.querySelectorAll('#lesson-quick-form,.lesson-editor form').forEach(form=>form.refreshLessonChoices?.());
  const notesFor=uid=>uid?sent.filter(item=>item.studentUid===uid):sent;

  function pieces(uid){
    const saved=choices().find(link=>link.studentUid===uid)?.repertoire;
    return [...new Set([...(Array.isArray(saved)?saved.filter(name=>typeof name==='string'):[]),
      ...notesFor(uid).map(item=>item.note.piece).filter(Boolean)])];
  }

  async function savePiece(uid,name){
    const link=choices().find(item=>item.studentUid===uid);
    if(!link||!name||name.length>240)throw Error('Cannot save repertoire');
    if(pieces(uid).includes(name))return;
    await api.updateDoc(doc('lessonConnections',link.id),{repertoire:api.arrayUnion(name)});
  }

  async function deliver(note,studentUid,id=crypto.randomUUID()){
    if(!user?.emailVerified||!profile||!choices().some(link=>link.studentUid===studentUid))throw Error('No active student');
    const name=teacherName();
    const content=Object.fromEntries(lessonKeys.map(key=>[key,String(note[key]||'').trim()]));
    content.teacher=name;
    await api.setDoc(doc('classroomNotes',id),{
      teacherUid:user.uid,teacherName:name,studentUid,note:content,sentAt:api.serverTimestamp()
    });
  }

  function notice(text){
    message=text;
    const status=host?.querySelector('#classroom-status');
    if(status)status.textContent=text;
  }

  function listen(collection,field,apply){
    const query=api.query(api.collection(api.db,collection),api.where(field,'==',user.uid));
    const version=accountVersion;
    listeners.push(api.onSnapshot(query,snapshot=>{
      if(version!==accountVersion)return;
      apply(snapshot.docs.map(item=>({id:item.id,...item.data()})));
      if(!activeStudent())selected=choices()[0]?.studentUid||'';
      draw();
      refreshForms();
    },()=>{if(version===accountVersion)notice('目前無法載入師生資料，請稍後重新整理。');}));
  }

  function accountChanged(service,account){
    accountVersion++;
    listeners.forEach(stop=>stop());
    listeners=[];
    outgoing=[];incoming=[];sent=[];received=[];
    selected='';draft={};sending=false;message='';
    api=service;user=account;profile=null;displayName='';
    draw();
    if(!user?.emailVerified)return;
    listen('lessonConnections','teacherUid',items=>{outgoing=items;});
    listen('lessonConnections','studentUid',items=>{incoming=items;});
    listen('classroomNotes','teacherUid',items=>{sent=items;});
    listen('classroomNotes','studentUid',items=>{received=items;});
  }

  function card(item,showTeacher){
    const note=item.note;
    const id=receivedId(item);
    const saved=showTeacher&&d.lessonNotes?.some(entry=>entry.id===id);
    const assigned=showTeacher&&d.tasks.some(task=>task.lessonNoteId===id&&!task.deleted);
    return `<article class="lesson-note class-note">
      <small>${safe(note.date)}${showTeacher?' · '+safe(item.teacherName):''}${note.instrument?' · '+safe(note.instrument):''}</small>
      <h3>${safe(note.piece||note.course||'上課筆記')}</h3>
      ${note.course&&note.piece?`<p>${safe(note.course)}</p>`:''}
      ${lessonContent(note).filter(([,value])=>value).map(([label,value])=>
        `<div><strong>${safe(label)}</strong><p>${safe(value)}</p></div>`).join('')}
      ${showTeacher?`<div class="lesson-note-actions">
        <button type="button" data-note-save="${safe(item.id)}" ${saved?'disabled':''}>${saved?'已儲存筆記':'儲存到我的筆記'}</button>
        ${assigned?B('查看練習計畫','go:1'):
          `<button type="button" data-note-goal="${safe(item.id)}">加入練習目標</button>`}</div>`:''}
    </article>`;
  }

  const receivedId=item=>'classroom:'+user.uid+':'+item.id;

  function keepReceived(item,toGoal){
    const id=receivedId(item), note={...item.note,id,ownerUid:user.uid,received:true};
    if(toGoal)return storeLessonGoal(note);
    const notes=d.lessonNotes||[];
    if(notes.some(entry=>entry.id===id))return true;
    return storePracticeChanges({lessonNotes:[...notes,note]});
  }

  function teacherView(){
    const pending=outgoing.filter(link=>link.state==='pending');
    const student=activeStudent();
    const roster=choices();
    return `<form id="classroom-invite"><label for="classroom-code">學生的 12 碼 ID</label>
      <div class="classroom-row"><input id="classroom-code" required autocomplete="off" maxlength="18"><button type="submit">邀請學生</button></div></form>
      ${pending.length?`<p>等待接受：${pending.map(link=>safe(link.studentName)).join('、')}</p>`:''}
      ${roster.length?`<label for="classroom-student">目前學生</label><select id="classroom-student">
        ${roster.map(link=>`<option value="${safe(link.studentUid)}" ${link.studentUid===selected?'selected':''}>${safe(link.studentName)} · ${safe(link.studentCode)}</option>`).join('')}</select>`:'<p>學生接受邀請後，就能選擇學生並分享筆記。</p>'}
      ${student?`<form id="classroom-compose"><h3>寫給 ${safe(student.studentName)}</h3>
        ${lessonFormFields('classroom-note',{...draft,date:draft.date||date()},false,false)}
        <button type="submit" class="primary" ${sending?'disabled':''}>分享給 ${safe(student.studentName)}</button></form>
        <h3>${safe(student.studentName)}的課堂紀錄</h3>
        ${ordered(sent.filter(item=>item.studentUid===selected)).map(item=>card(item,false)).join('')||'<p>這位學生還沒有收到課堂筆記。</p>'}`:''}`;
  }

  function studentView(){
    const pending=incoming.filter(link=>link.state==='pending');
    return `<h3>我的學生 ID</h3><p><strong class="buddy-id">${safe(profile.code)}</strong> <button type="button" id="classroom-copy">複製 ID</button></p>
      ${pending.length?`<h3>老師的邀請</h3>${pending.map(link=>`<div class="row">
        <span>${safe(link.teacherName)} · ${safe(link.teacherCode)}</span>
        <button type="button" data-classroom-accept="${safe(link.id)}">接受邀請</button></div>`).join('')}`:''}
      <h3>老師發給我的筆記</h3>${ordered(received).map(item=>card(item,true)).join('')||'<p>收到的筆記會出現在這裡。</p>'}`;
  }

  function draw(){
    if(!host)return;
    const inviteCode=host.querySelector('#classroom-code')?.value||'';
    const formOpen=host.querySelector('details')?.open??opened;
    host.innerHTML=`<details ${formOpen?'open':''}><summary><strong>師生聯絡簿</strong></summary>
      ${!user?.emailVerified?`<p>登入並驗證電子郵件後，就能使用師生聯絡簿。</p>${B('前往我的帳號','go:10')}`:
        !profile?`<p>先建立自己的 ID，之後就能收發師生邀請。</p>${B('建立我的 ID','go:7')}`:
        `<div class="classroom-modes" role="group" aria-label="師生檢視">
          <button type="button" data-classroom-mode="teacher" aria-pressed="${mode==='teacher'}">我是老師</button>
          <button type="button" data-classroom-mode="student" aria-pressed="${mode==='student'}">我是學生${incoming.some(link=>link.state==='pending')?' · 有邀請':''}</button></div>
          ${mode==='teacher'?teacherView():studentView()}`}
      <p id="classroom-status" role="status">${safe(message)}</p></details>`;
    host.querySelector('details').ontoggle=event=>{opened=event.currentTarget.open;};
    host.querySelectorAll('[data-classroom-mode]').forEach(button=>{button.onclick=()=>{
      mode=button.dataset.classroomMode;notice('');draw();
    };});
    const invite=host.querySelector('#classroom-invite');
    if(invite){
      invite.querySelector('input').value=inviteCode;
      invite.onsubmit=event=>{event.preventDefault();perform(async()=>{
        const code=validCode(invite.querySelector('input').value);
        if(!/^[A-F0-9]{12}$/.test(code)||code===profile.code){notice('請輸入學生的 12 碼 ID。');return;}
        const version=accountVersion;
        const target=(await api.getDoc(doc('buddyCodes',code))).data();
        if(version!==accountVersion)return;
        if(!target){notice('找不到這個 ID。');return;}
        if(outgoing.some(link=>link.studentUid===target.uid)){notice('這位學生已有邀請或師生關係。');return;}
        await api.setDoc(doc('lessonConnections',user.uid+'_'+target.uid),{
          teacherUid:user.uid,teacherCode:profile.code,teacherName:profile.name,
          studentUid:target.uid,studentCode:code,studentName:target.name,state:'pending'
        });
        const input=host?.querySelector('#classroom-code');
        if(input)input.value='';
        notice('已送出邀請。');
      });};
    }
    const students=host.querySelector('#classroom-student');
    if(students)students.onchange=()=>{
      if(Object.keys(draft).some(key=>key!=='date'&&key!=='teacher'&&draft[key])
        && !window.confirm('切換學生會清空這份未分享的筆記。確定切換？')){students.value=selected;return;}
      selected=students.value;draft={};notice('');draw();
    };
    const compose=host.querySelector('#classroom-compose');
    if(compose){
      const fields=lessonFields(compose,'classroom-note');
      compose.oninput=()=>{draft=fields.read();};
      compose.onsubmit=event=>{
        event.preventDefault();
        if(sending||!fields.check())return;
        const student=activeStudent();
        const note=fields.read();
        if(!student||!['piece','course','lesson','feedback','homework','next'].some(key=>note[key])){
          notice('請先填寫這堂課的筆記。');return;
        }
        if(!window.confirm('把這份課堂筆記分享給 '+student.studentName+'？'))return;
        sending=true;draw();
        const version=accountVersion;
        perform(async()=>{
          try{
            await deliver(note,student.studentUid);
            if(version===accountVersion){draft={};notice('筆記已分享給 '+student.studentName+'。');}
          }finally{if(version===accountVersion){sending=false;draw();}}
        });
      };
    }
    const copy=host.querySelector('#classroom-copy');
    if(copy)copy.onclick=()=>perform(async()=>{
      await navigator.clipboard.writeText(profile.code);
      notice('學生 ID 已複製。');
    });
    host.querySelectorAll('[data-classroom-accept]').forEach(button=>{button.onclick=()=>perform(async()=>{
      await api.updateDoc(doc('lessonConnections',button.dataset.classroomAccept),{state:'accepted'});
      notice('已接受老師的邀請。');
    });});
    host.querySelectorAll('[data-note-save],[data-note-goal]').forEach(button=>{button.onclick=()=>{
      const item=received.find(note=>note.id===(button.dataset.noteSave||button.dataset.noteGoal));
      if(!item)return;
      const toGoal=Boolean(button.dataset.noteGoal);
      if(!keepReceived(item,toGoal)){notice('未能儲存，請確認瀏覽器允許儲存資料。');return;}
      notice(toGoal?'已加入練習目標。':'已儲存到我的筆記。');
      render();
    };});
  }

  async function perform(action){
    const version=accountVersion;
    try{await action();}
    catch{if(version===accountVersion)notice('操作未完成，請確認網路後再試一次。');}
  }

  return {
    mount(element){host=element;draw();},
    accountChanged,
    setProfile(value){profile=value;draw();refreshForms();},
    setDisplayName(value){displayName=value||'';refreshForms();},
    ownerId:()=>user?.uid,
    teacherName,
    students:choices,
    currentStudent:()=>selected,
    lessonDates:uid=>notesFor(uid).map(item=>item.note.date),
    pieces,
    savePiece,
    shareSaved(note,uid){
      if(note.ownerUid&&note.ownerUid!==user?.uid)throw Error('Not note owner');
      return deliver(note,uid,user.uid+'_'+note.id+'_'+uid);
    }
  };
})();
