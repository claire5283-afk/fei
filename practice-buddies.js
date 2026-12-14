'use strict';

window.practiceBuddies = (() => {
  const config=window.practiceBuddyFirebaseConfig;
  const root=document.createElement('div');
  root.className='buddy-area';
  const sessionId=crypto.randomUUID();
  let api,user,profile,profileState='idle',setup,authEpoch=0,timerRunning=false,ownPresence=false;
  const PRESENCE_REFRESH_MS=10*60*1000, PRESENCE_TTL_MS=12*60*1000;
  const activeTools=new Set();
  let presenceTimer=null, presenceStopTimer=null, practiceStartedAt=0, lastPresencePush=0;
  const isPracticing=()=>activeTools.size>0;
  const isPresenceActive=presence=>{
    const t=presence?.updatedAt?.toMillis?.()||0;
    return Boolean(t&&presence.active&&Date.now()-t<PRESENCE_TTL_MS);
  };
  let authEntry='login', focusAuthEntry=false;
  let stops=[], friendStops=new Map(), updateStops=new Map(), codeLoaded=new Set(), invites=new Map(), friends=new Map();
  let friendUpdatesActive=false;
  let socialProfile, socialEditor, activeThread, shareDialog, chatDetails;
  let groups=new Map(), groupStops=new Map(), groupState='loading', groupEditor;
  const sentMemberCards=new Map();
  let friendPreferences={}, chatReadCursors={};
  const CHAT_DRAFTS_KEY='practice-chat-drafts';
  let chatFilter='all', chatSearch='', chatSelectedKey='', chatMobileThread=false;
  let chatThreadStop=null, chatThreadKey='', chatThreadEpoch=0;
  const chatDrafts=new Map();
  try{
    const savedDrafts=JSON.parse(sessionStorage.getItem(CHAT_DRAFTS_KEY)||'{}');
    if(savedDrafts&&typeof savedDrafts==='object'&&!Array.isArray(savedDrafts)){
      for(const [k,v] of Object.entries(savedDrafts)){
        if(typeof v==='string'&&v)chatDrafts.set(k,v);
      }
    }
  }catch{}
  function saveChatDrafts(){
    try{
      if(chatDrafts.size)sessionStorage.setItem(CHAT_DRAFTS_KEY,JSON.stringify(Object.fromEntries(chatDrafts)));
      else sessionStorage.removeItem(CHAT_DRAFTS_KEY);
    }catch{}
  }
  let chatNotifications;
  const chatToasts=new Map();
  let socialLoadState='loading', stopSocialLoad, socialLoadTimer, socialLoadVersion=0;
  let weeklyOptIn=false;
  let weeklyStart='', weeklyReady=false, weeklyFailed=false, weeklyTotals=new Map(), weeklyStops=new Map();
  let weeklySelfActive=false, weeklyFriendsActive=false;
  const weeklyUnavailable=new Set();
  let localGuest, pendingRecords={}, savedRecords={}, historyStatus='', syncProblem=false;
  const accountButton=()=>document.querySelector('#studio-account');
  const accountIconSvg='<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8.5" r="3.75"/><path d="M5.5 19.5a6.5 6.5 0 0 1 13 0"/></svg>';
  function updateAccountButton(){
    const btn=accountButton();
    if(!btn)return;
    const signedIn=Boolean(user);
    const displayName=String(socialProfile?.name||profile?.name||'').trim();
    const hasPhoto=signedIn&&isAvatar(socialProfile?.avatar);
    btn.classList.toggle('is-signed-in',signedIn);
    btn.classList.toggle('has-avatar',hasPhoto);
    const label=signedIn?(displayName?'我的帳號（'+displayName+'）':'我的帳號'):'登入';
    btn.setAttribute('aria-label',label);
    btn.title=label;
    if(hasPhoto){
      btn.innerHTML='<img class="studio-header-avatar" src="'+safe(socialProfile.avatar)+'" alt="" width="40" height="40">';
    }else if(signedIn&&displayName){
      btn.innerHTML='<span class="studio-header-initial" aria-hidden="true">'+safe(Array.from(displayName)[0])+'</span>';
    }else{
      btn.innerHTML=accountIconSvg;
    }
  }
  const guestLogs=()=>localGuest??=d.logs;
  const historyKey=uid=>'practice-history-pending:'+uid;
  const historyCacheKey=uid=>'practice-history-cache:'+uid;
  const HISTORY_RECENT_LIMIT=60;
  const HISTORY_FULL_SYNC_TTL_MS=24*60*60*1000;
  let historyCacheMeta={fullLoaded:false,fullSyncedAt:0};
  let historyRecentHasMore=false, historyOldestRecentDoc=null, historyFullLoading=false, historyFullSyncedThisSession=false;
  const historyRef=uid=>api.collection(api.db,'practiceHistory',uid,'entries');
  const writeInProgress=new Set();
  const recordIds=new WeakMap();
  let lastHistorySignature='';
  const accountRecords=()=>({...savedRecords,...pendingRecords});
  const visibleRecords=records=>records.filter(record=>!record.deleted);
  const weeklyRef=uid=>api.collection(api.db,'buddyWeekly',uid,'entries');

  function weekStart(day=new Date().toISOString().slice(0,10)){
    const first=new Date(day+'T12:00:00Z');
    first.setUTCDate(first.getUTCDate()-(first.getUTCDay()+6)%7);
    return first.toISOString().slice(0,10);
  }

  // Store the versioned detail in a field accepted by the existing history rules.
  const lapRecordMarker='\n\n[Practice Studio laps v1]\n';
  function packPracticeDetails(entry){
    const {laps,durationSeconds,instrument,composer,pieceId,...record}=entry;
    if(laps||durationSeconds!==undefined){
      record.reflection=(record.reflection||'')+lapRecordMarker+
        JSON.stringify({laps,durationSeconds,instrument,composer,pieceId});
    }
    return record;
  }

  function unpackPracticeDetails(record){
    const reflection=record.reflection;
    const at=reflection?.lastIndexOf?.(lapRecordMarker)??-1;
    if(at<0)return record;
    try{
      const {laps,durationSeconds,instrument,composer,pieceId}=JSON.parse(reflection.slice(at+lapRecordMarker.length));
      if(!Array.isArray(laps)||!Number.isFinite(durationSeconds))return record;
      return {...record,laps,durationSeconds,instrument,composer,pieceId,reflection:reflection.slice(0,at)};
    }catch{return record;}
  }

  function writePractice(uid,collection,id,entry){
    const target=api.doc(collection,id);
    const record=packPracticeDetails(entry);
    if(!entry.weeklySeconds)return api.setDoc(target,record);
    const batch=api.writeBatch(api.db);
    const weekly=api.doc(weeklyRef(uid),id);
    batch.set(target,record);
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
    drawWeekly();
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
        saveHistoryCache(uid);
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
    weeklyOptIn=false;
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

  function loadHistoryCache(uid){
    try{
      const raw=localStorage.getItem(historyCacheKey(uid));
      if(!raw)return {records:{},fullLoaded:false,fullSyncedAt:0};
      const parsed=JSON.parse(raw);
      if(!parsed||typeof parsed!=='object'||!parsed.records||typeof parsed.records!=='object'||Array.isArray(parsed.records)){
        return {records:{},fullLoaded:false,fullSyncedAt:0};
      }
      return {
        records:parsed.records,
        fullLoaded:Boolean(parsed.fullLoaded),
        fullSyncedAt:typeof parsed.fullSyncedAt==='number'?parsed.fullSyncedAt:0
      };
    }catch{
      return {records:{},fullLoaded:false,fullSyncedAt:0};
    }
  }

  function saveHistoryCache(uid){
    try{
      localStorage.setItem(historyCacheKey(uid),JSON.stringify({
        v:1,
        fullLoaded:Boolean(historyCacheMeta.fullLoaded),
        fullSyncedAt:Number(historyCacheMeta.fullSyncedAt)||0,
        records:savedRecords
      }));
    }catch{}
  }

  async function ensureFullHistory(uid,epoch,force=false){
    if(!user?.emailVerified||user.uid!==uid||epoch!==authEpoch||!api||historyFullLoading)return;
    if(!force&&!historyRecentHasMore)return;
    if(!force&&historyFullSyncedThisSession)return;
    if(!force&&historyCacheMeta.fullLoaded&&(Date.now()-historyCacheMeta.fullSyncedAt<HISTORY_FULL_SYNC_TTL_MS))return;
    historyFullLoading=true;
    setHistoryStatus('正在載入較早的練習紀錄…');
    try{
      if(!force&&!historyCacheMeta.fullLoaded&&historyOldestRecentDoc){
        const snap=await api.getDocs(api.query(historyRef(uid),api.orderBy('createdAt','desc'),api.startAfter(historyOldestRecentDoc)));
        if(epoch!==authEpoch)return;
        const next={...savedRecords};
        snap.docs.forEach(doc=>{next[doc.id]=unpackPracticeDetails(doc.data());});
        savedRecords=next;
      }else{
        const snap=await api.getDocs(historyRef(uid));
        if(epoch!==authEpoch)return;
        savedRecords=Object.fromEntries(snap.docs.map(doc=>[doc.id,unpackPracticeDetails(doc.data())]));
      }
      historyCacheMeta={fullLoaded:true,fullSyncedAt:Date.now()};
      historyFullSyncedThisSession=true;
      saveHistoryCache(uid);
      showHistory();
      if(!syncProblem&&!Object.keys(pendingRecords).length)setHistoryStatus('練習紀錄已同步。');
    }catch{
      if(epoch===authEpoch)setHistoryStatus('部分較早的練習紀錄暫時無法同步。');
    }finally{
      if(epoch===authEpoch)historyFullLoading=false;
    }
  }

  function startHistory(uid,epoch){
    try{pendingRecords=JSON.parse(localStorage.getItem(historyKey(uid))||'{}');}
    catch{pendingRecords={};}
    const cached=loadHistoryCache(uid);
    savedRecords=cached.records;
    historyCacheMeta={fullLoaded:cached.fullLoaded,fullSyncedAt:cached.fullSyncedAt};
    setHistoryStatus(Object.keys(savedRecords).length?'已載入快取紀錄，正在同步最新變更…':'正在載入練習紀錄…');
    showHistory();
    const recentQuery=api.query(historyRef(uid),api.orderBy('createdAt','desc'),api.limit(HISTORY_RECENT_LIMIT));
    stops.push(api.onSnapshot(recentQuery,snapshot=>{
      if(epoch!==authEpoch)return;
      if(snapshot.docs.length<HISTORY_RECENT_LIMIT){
        savedRecords=Object.fromEntries(snapshot.docs.map(doc=>[doc.id,unpackPracticeDetails(doc.data())]));
        historyRecentHasMore=false;
        historyOldestRecentDoc=null;
        historyCacheMeta={fullLoaded:true,fullSyncedAt:Date.now()};
        historyFullSyncedThisSession=true;
      }else{
        const next={...savedRecords};
        const recentIds=new Set();
        let minRecentCreatedAt=Infinity;
        snapshot.docs.forEach(doc=>{
          recentIds.add(doc.id);
          const rec=unpackPracticeDetails(doc.data());
          next[doc.id]=rec;
          if(typeof rec.createdAt==='number'&&rec.createdAt<minRecentCreatedAt)minRecentCreatedAt=rec.createdAt;
        });
        if(Number.isFinite(minRecentCreatedAt)){
          for(const [id,rec] of Object.entries(next)){
            if(!recentIds.has(id)&&typeof rec?.createdAt==='number'&&rec.createdAt>=minRecentCreatedAt){
              delete next[id];
            }
          }
        }
        savedRecords=next;
        historyRecentHasMore=true;
        historyOldestRecentDoc=snapshot.docs[snapshot.docs.length-1]||null;
      }
      saveHistoryCache(uid);
      showHistory();
      if(!syncProblem&&!Object.keys(pendingRecords).length)setHistoryStatus('練習紀錄已同步。');
      if(page===6)void ensureFullHistory(uid,epoch,false);
    },()=>{if(epoch===authEpoch)setHistoryStatus('目前無法載入雲端練習紀錄。');}));
    syncHistory(uid,epoch);
  }
  const select=id=>root.querySelector('#'+id);
  const notify=text=>{const node=select('buddy-notice');if(node)node.textContent=text;};
  const safe=value=>esc(value??'');
  const clean=value=>String(value||'').trim();
  const field=(label,id,type='text',attributes='')=>'<label for="'+id+'">'+label+'</label><input id="'+id+'" type="'+type+'" '+attributes+'>';
  const passwordField=(label,id,attributes='')=>'<label for="'+id+'">'+label+'</label><div class="password-field"><input id="'+id+'" type="password" '+attributes+'><button type="button" class="password-toggle" data-password-toggle="'+id+'" aria-pressed="false" aria-label="顯示密碼">顯示密碼</button></div>';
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
      'auth/user-not-found':'找不到這個信箱對應的帳號，請確認輸入或先建立帳號。',
      'auth/missing-email':'請先輸入電子郵件地址。',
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
      let firestoreDb;
      try{
        firestoreDb=db.initializeFirestore(firebase,{
          localCache:db.persistentLocalCache({tabManager:db.persistentMultipleTabManager()})
        });
      }catch{
        firestoreDb=db.getFirestore(firebase);
      }
      api={...auth,...db,auth:auth.getAuth(firebase),db:firestoreDb};
      api.onAuthStateChanged(api.auth,account=>accountChanged(account).catch(error=>notify(errorMessage(error))));
    })().catch(()=>{setup=null;root.innerHTML='<section><p>目前無法連到帳號服務。</p>'+action('再試一次','buddy-retry')+'</section>';select('buddy-retry').onclick=connect;});
    return setup;
  }

  const ref=(type,id)=>api.doc(api.db,type,id);
  const profileRef=uid=>ref('buddyProfiles',uid);
  const updateRef=uid=>ref('buddyUpdates',uid);

  const STUDIO_SECTIONS=['plan','calendar','notes','listening','prefs'];
  const STUDIO_CLIENT_ID=(crypto.randomUUID?crypto.randomUUID():String(Math.random()).slice(2)+Date.now()).slice(0,36);
  const studioAccountKey=uid=>'practice-studio-account:'+uid;
  const studioPendingKey=uid=>'practice-studio-pending:'+uid;
  const studioSeededKey='practice-studio-cloud-seeded';
  const studioRef=(uid,section)=>api.doc(api.db,'userStudio',uid,'sections',section);
  const studioCollectionRef=uid=>api.collection(api.db,'userStudio',uid,'sections');
  let guestStudioSnapshot=null, studioActiveUid=null, studioStop=null, studioSyncTimer=null;
  let studioPending={}, studioRemotePayload={}, studioLocalPayload={};
  let studioSyncState='idle', studioSyncMessage='', studioLoadedFromServer=false, studioFlushing=false;

  function pruneReadCursors(obj){
    if(!obj||typeof obj!=='object'||Array.isArray(obj))return {};
    const out={};
    let count=0;
    for(const [k,v] of Object.entries(obj)){
      if(typeof k==='string'&&k&&typeof v==='string'&&v){
        out[k]=v;
        if(++count>=150)break;
      }
    }
    return out;
  }

  function defaultStudioSections(){
    return {
      plan:{tasks:[],repertoire:[],timedPracticePlan:[],timedPracticePresets:[],instruments:[],removedInstruments:[]},
      calendar:{events:[]},
      notes:{lessonNotes:[],questions:[]},
      listening:{tracks:[],playlist:'',listname:''},
      prefs:{theme:0,sticker:'♫',rhythmPresets:[],friendPreferences:{},uiPrefs:{},chatReadCursors:{}}
    };
  }

  function sanitizeQuestionsForSync(list){
    if(!Array.isArray(list))return [];
    return list.filter(item=>item&&typeof item==='object').map(item=>{
      const savedReplies=Array.isArray(item.savedReplies)?item.savedReplies.filter(r=>r&&typeof r==='object'&&r.id).map(r=>({
        id:String(r.id),
        from:typeof r.from==='string'?r.from:'',
        name:typeof r.name==='string'?r.name:'好友',
        text:typeof r.text==='string'?r.text:'',
        sentAt:Number(r.sentAt)||0,
        savedAt:Number(r.savedAt)||0,
        chatKey:typeof r.chatKey==='string'?r.chatKey:'',
        messageId:typeof r.messageId==='string'?r.messageId:''
      })):[];
      const clean={
        id:typeof item.id==='string'?item.id:'',
        name:typeof item.name==='string'?item.name:'',
        scoreName:typeof item.scoreName==='string'?item.scoreName:'',
        bars:typeof item.bars==='string'?item.bars:'',
        measures:typeof item.measures==='string'?item.measures:'',
        text:typeof item.text==='string'?item.text:'',
        answer:typeof item.answer==='string'?item.answer:''
      };
      if(Number.isInteger(item.scorePage)&&item.scorePage>0)clean.scorePage=item.scorePage;
      if(item.attachment&&typeof item.attachment==='object'&&item.attachment.id){
        clean.attachment={id:String(item.attachment.id),name:String(item.attachment.name||'')};
      }
      if(Array.isArray(item.shares)){
        clean.shares=item.shares.filter(s=>s&&s.key&&s.messageId).map(s=>({key:String(s.key),messageId:String(s.messageId)}));
      }
      if(savedReplies.length)clean.savedReplies=savedReplies;
      if(Array.isArray(item.dismissedReplyIds)&&item.dismissedReplyIds.length){
        clean.dismissedReplyIds=item.dismissedReplyIds.map(String);
      }
      return clean;
    });
  }

  function readSectionData(section){
    if(section==='plan'){
      return {
        tasks:Array.isArray(d.tasks)?d.tasks:[],
        repertoire:Array.isArray(d.repertoire)?d.repertoire:[],
        timedPracticePlan:Array.isArray(d.timedPracticePlan)?d.timedPracticePlan:[],
        timedPracticePresets:Array.isArray(d.timedPracticePresets)?d.timedPracticePresets:[],
        instruments:Array.isArray(d.instruments)?d.instruments:[],
        removedInstruments:Array.isArray(d.removedInstruments)?d.removedInstruments:[]
      };
    }
    if(section==='calendar'){
      return {events:Array.isArray(d.events)?d.events:[]};
    }
    if(section==='notes'){
      return {
        lessonNotes:Array.isArray(d.lessonNotes)?d.lessonNotes:[],
        questions:sanitizeQuestionsForSync(d.questions)
      };
    }
    if(section==='listening'){
      return {
        tracks:Array.isArray(d.tracks)?d.tracks:[],
        playlist:typeof d.playlist==='string'?d.playlist:'',
        listname:typeof d.listname==='string'?d.listname:''
      };
    }
    if(section==='prefs'){
      let rhythmPresets=window.practiceAudio?.getPresets?.();
      if(!Array.isArray(rhythmPresets)){
        try{rhythmPresets=JSON.parse(localStorage.getItem('practice-studio-rhythm-presets')||'[]');}catch{rhythmPresets=[];}
      }
      return {
        theme:Number.isInteger(d.theme)?d.theme:0,
        sticker:typeof d.sticker==='string'&&d.sticker?d.sticker:'♫',
        rhythmPresets:Array.isArray(rhythmPresets)?rhythmPresets:[],
        friendPreferences:friendPreferences&&typeof friendPreferences==='object'?friendPreferences:{},
        uiPrefs:window.getStudioUiPrefs?.()||{},
        chatReadCursors:pruneReadCursors(chatReadCursors)
      };
    }
    return {};
  }

  function captureGuestStudioSnapshot(){
    const snap={};
    STUDIO_SECTIONS.forEach(sec=>{
      try{snap[sec]=JSON.parse(JSON.stringify(readSectionData(sec)));}
      catch{snap[sec]=defaultStudioSections()[sec];}
    });
    guestStudioSnapshot=snap;
    return snap;
  }

  function applySectionData(section,data){
    if(!data||typeof data!=='object')return;
    if(section==='plan'){
      d.tasks=Array.isArray(data.tasks)?data.tasks:[];
      d.repertoire=Array.isArray(data.repertoire)?data.repertoire:[];
      d.timedPracticePlan=Array.isArray(data.timedPracticePlan)?data.timedPracticePlan:[];
      d.timedPracticePresets=Array.isArray(data.timedPracticePresets)?data.timedPracticePresets:[];
      d.instruments=Array.isArray(data.instruments)?data.instruments:[];
      d.removedInstruments=Array.isArray(data.removedInstruments)?data.removedInstruments:[];
    }else if(section==='calendar'){
      d.events=Array.isArray(data.events)?data.events:[];
    }else if(section==='notes'){
      d.lessonNotes=Array.isArray(data.lessonNotes)?data.lessonNotes:[];
      if(Array.isArray(data.questions))d.questions=data.questions;
    }else if(section==='listening'){
      d.tracks=Array.isArray(data.tracks)?data.tracks:[];
      d.playlist=typeof data.playlist==='string'?data.playlist:'';
      d.listname=typeof data.listname==='string'?data.listname:'';
    }else if(section==='prefs'){
      if(Number.isInteger(data.theme)&&data.theme>=0&&data.theme<themes.length)d.theme=data.theme;
      if(typeof data.sticker==='string'&&data.sticker)d.sticker=data.sticker;
      if(Array.isArray(data.rhythmPresets)){
        if(window.practiceAudio?.setPresets)window.practiceAudio.setPresets(data.rhythmPresets,true);
        else try{localStorage.setItem('practice-studio-rhythm-presets',JSON.stringify(data.rhythmPresets));}catch{}
      }
      if(data.friendPreferences&&typeof data.friendPreferences==='object'){
        friendPreferences=data.friendPreferences;
        if(user?.uid)try{localStorage.setItem('buddy-preferences:'+user.uid,JSON.stringify(friendPreferences));}catch{}
      }
      if(data.uiPrefs&&typeof data.uiPrefs==='object'){
        window.applyStudioUiPrefs?.(data.uiPrefs);
      }
      if(data.chatReadCursors&&typeof data.chatReadCursors==='object'){
        const cleaned=pruneReadCursors(data.chatReadCursors);
        for(const [k,id] of Object.entries(cleaned)){
          chatReadCursors[k]=id;
          if(user?.uid)try{localStorage.setItem(threadReadKey(k),id);}catch{}
        }
        syncUnreadFromReadCursors();
      }
    }
  }

  function persistLocalOnlyFields(){
    try{
      let base={};
      try{base=JSON.parse(localStorage.getItem('practice-studio-share')||'{}');}catch{}
      if(window.areScoreMarksInIndexedDb?.()){
        base.marks={};
        delete base.scoreMarks;
      }else{
        base.marks=d.marks||{};
        if(d.scoreMarks)base.scoreMarks=d.scoreMarks;
      }
      base.questions=d.questions||[];
      base.posts=d.posts||[];
      base.logs=guestLogs();
      localStorage.setItem('practice-studio-share',JSON.stringify(base));
    }catch{}
  }

  function persistAccountStudioCache(uid){
    const snapshot={};
    STUDIO_SECTIONS.forEach(sec=>{snapshot[sec]=readSectionData(sec);});
    localStorage.setItem(studioAccountKey(uid),JSON.stringify(snapshot));
    persistLocalOnlyFields();
  }

  function saveStudioPending(uid){
    try{
      if(Object.keys(studioPending).length)localStorage.setItem(studioPendingKey(uid),JSON.stringify(studioPending));
      else localStorage.removeItem(studioPendingKey(uid));
    }catch{}
  }

  const STUDIO_SECTION_LIMIT=195000;
  const STUDIO_SECTION_LABELS={plan:'課表與曲庫',calendar:'行事曆',notes:'上課與求助筆記',listening:'聽辨筆記',prefs:'偏好設定'};

  function computeStudioSectionUsage(){
    const sections=STUDIO_SECTIONS.map(sec=>{
      let bytes=0;
      try{bytes=new Blob([JSON.stringify(readSectionData(sec))]).size;}catch{}
      return {sec,label:STUDIO_SECTION_LABELS[sec]||sec,bytes,pct:Math.round((bytes/STUDIO_SECTION_LIMIT)*100)};
    });
    const peak=sections.reduce((best,cur)=>cur.bytes>best.bytes?cur:best,sections[0]);
    const countDeleted=arr=>Array.isArray(arr)?arr.filter(x=>x&&x.deleted).length:0;
    const deletedCount=countDeleted(d.tasks)+countDeleted(d.repertoire)+countDeleted(d.lessonNotes)+countDeleted(d.tracks);
    return {
      sections,
      maxPct:peak?.pct||0,
      maxLabel:peak?.label||'',
      totalBytes:sections.reduce((sum,s)=>sum+s.bytes,0),
      deletedCount
    };
  }

  function pruneDeletedStudioItems(){
    const info=computeStudioSectionUsage();
    if(!info.deletedCount)return;
    if(!window.confirm('永久清理 '+info.deletedCount+' 筆已刪除的目標、曲目、上課筆記與聽辨資料以釋放雲端同步空間？'))return;
    if(Array.isArray(d.tasks))d.tasks=d.tasks.filter(x=>!x?.deleted);
    if(Array.isArray(d.repertoire))d.repertoire=d.repertoire.filter(x=>!x?.deleted);
    if(Array.isArray(d.lessonNotes))d.lessonNotes=d.lessonNotes.filter(x=>!x?.deleted);
    if(Array.isArray(d.tracks))d.tracks=d.tracks.filter(x=>!x?.deleted);
    save();
    studioChanged();
    updateStudioSyncUI();
    notify('已清理 '+info.deletedCount+' 筆已刪除資料。');
  }

  function renderStudioUsageUI(){
    const box=select('account-studio-usage');
    if(!box)return;
    const info=computeStudioSectionUsage();
    const peakKb=(Math.max(...info.sections.map(s=>s.bytes))/1024).toFixed(1);
    const totalKb=(info.totalBytes/1024).toFixed(1);
    const warn=info.maxPct>=75;
    box.className='studio-usage-box'+(warn?' is-warn':'');
    box.innerHTML='<div class="studio-usage-meta"><small>'+(warn
      ?'⚠️ 雲端區塊容量接近上限：「'+safe(info.maxLabel)+'」已用 '+info.maxPct+'%（'+peakKb+' / 190 KB），全部 '+totalKb+' KB'
      :'雲端同步空間：最大區塊「'+safe(info.maxLabel)+'」'+info.maxPct+'%（'+peakKb+' / 190 KB）· 共 '+totalKb+' KB')+
      '</small>'+(info.deletedCount?'<button type="button" class="plan-btn-ghost" data-prune-deleted>清理已刪除項目 ('+info.deletedCount+')</button>':'')+'</div>';
    const pruneBtn=box.querySelector('[data-prune-deleted]');
    if(pruneBtn)pruneBtn.onclick=pruneDeletedStudioItems;
  }

  function updateStudioSyncUI(){
    const el=select('account-studio-status');
    renderStudioUsageUI();
    if(!el)return;
    const pendingCount=Object.keys(studioPending).length;
    if(studioSyncMessage){el.textContent=studioSyncMessage;return;}
    if(studioSyncState==='syncing'||pendingCount){el.textContent='正在同步帳號資料（剩餘 '+Math.max(1,pendingCount)+' 項）…';return;}
    if(studioSyncState==='loading'){el.textContent='正在載入雲端帳號資料…';return;}
    if(studioSyncState==='synced'){el.textContent='已同步（課表、目標、曲庫、行事曆、上課筆記、樂譜求助與回覆、聽辨筆記、偏好與聊天已讀）';return;}
    el.textContent='等待同步。';
  }

  function safeStudioRender(prefsChanged=false){
    if(prefsChanged){
      const t=themes[d.theme]||themes[0];
      document.body.dataset.theme=t[0].toLowerCase();
      ['bg','paper','ink','accent','soft'].forEach((k,i)=>document.body.style.setProperty('--'+k,t[i+1]));
      drawFriends();drawGroups();drawChatHubList();drawWeekly();
    }
    if(page===11&&isChatHubMounted()){
      drawChatHubList();updateMessageBadge();
      return;
    }
    if(page===2&&((typeof toolsTab!=='undefined'&&toolsTab==='audio')||(typeof hasPracticeDraft==='function'&&hasPracticeDraft()))){
      window.syncPracticePickOptions?.();
      return;
    }
    if(!prefsChanged&&page===3&&typeof window.syncScoreQuestionsUI==='function'){
      window.syncScoreQuestionsUI();
      return;
    }
    render();
  }

  function scheduleStudioFlush(uid,epoch,delay=900){
    clearTimeout(studioSyncTimer);
    studioSyncTimer=setTimeout(()=>{
      studioSyncTimer=null;
      flushStudioSync(uid,epoch);
    },delay);
  }

  async function flushStudioSync(uid,epoch){
    if(!api||!user?.emailVerified||user.uid!==uid||epoch!==authEpoch||studioFlushing)return;
    clearTimeout(studioSyncTimer);
    studioSyncTimer=null;
    const keys=Object.keys(studioPending).filter(sec=>STUDIO_SECTIONS.includes(sec));
    if(!keys.length){
      if(studioSyncState==='syncing'){studioSyncState='synced';studioSyncMessage='';updateStudioSyncUI();}
      return;
    }
    studioFlushing=true;
    studioSyncState='syncing';
    studioSyncMessage='';
    updateStudioSyncUI();
    let failedError=null;
    try{
      for(const sec of keys){
        if(epoch!==authEpoch||user?.uid!==uid)return;
        const payload=studioPending[sec];
        if(typeof payload!=='string'){delete studioPending[sec];continue;}
        if(new Blob([payload]).size>195000){
          studioSyncMessage='「'+sec+'」資料超過 200KB 雲端上限，已保留在本機。';
          delete studioPending[sec];
          continue;
        }
        try{
          await api.setDoc(studioRef(uid,sec),{payload,updatedAt:api.serverTimestamp(),clientId:STUDIO_CLIENT_ID});
          if(epoch!==authEpoch||user?.uid!==uid)return;
          studioRemotePayload[sec]=payload;
          if(studioPending[sec]===payload)delete studioPending[sec];
        }catch(error){
          failedError=error;
          break;
        }
      }
      saveStudioPending(uid);
      if(failedError){
        if(failedError?.code==='permission-denied'){
          studioSyncState='permission-denied';
          studioSyncMessage='雲端同步權限不足，請確認已在 Firebase Console 發布最新版 buddy-firestore.rules。資料已安全保存在本機。';
        }else{
          studioSyncState='error';
          studioSyncMessage='部分帳號資料尚未同步（可能處於離線狀態），已暫存於本機，連線後會自動重試。';
        }
      }else if(!Object.keys(studioPending).length){
        studioSyncState='synced';
        if(!studioSyncMessage)studioSyncMessage='已同步（課表、目標、曲庫、行事曆、上課筆記、樂譜求助與回覆、聽辨筆記與偏好設定）';
      }
    }finally{
      studioFlushing=false;
      updateStudioSyncUI();
      if(!failedError&&epoch===authEpoch&&user?.uid===uid&&Object.keys(studioPending).length){
        scheduleStudioFlush(uid,epoch,400);
      }
    }
  }

  function saveStudio(sectionHint){
    if(!user?.emailVerified){
      captureGuestStudioSnapshot();
      return false;
    }
    const uid=user.uid;
    persistAccountStudioCache(uid);
    const list=sectionHint&&STUDIO_SECTIONS.includes(sectionHint)?[sectionHint]:STUDIO_SECTIONS;
    let queued=false;
    for(const sec of list){
      const payload=JSON.stringify(readSectionData(sec));
      if(payload!==studioLocalPayload[sec]){
        studioLocalPayload[sec]=payload;
        if(payload!==studioRemotePayload[sec]){
          studioPending[sec]=payload;
          queued=true;
        }else if(studioPending[sec]){
          delete studioPending[sec];
        }
      }
    }
    if(queued){
      saveStudioPending(uid);
      studioSyncState='syncing';
      studioSyncMessage='';
      updateStudioSyncUI();
      scheduleStudioFlush(uid,authEpoch,900);
    }
    return true;
  }

  function studioChanged(section){
    if(!user?.emailVerified)return;
    try{saveStudio(section);}catch{}
  }

  function stopStudioSync(){
    clearTimeout(studioSyncTimer);
    studioSyncTimer=null;
    studioStop?.();
    studioStop=null;
    studioPending={};
    studioRemotePayload={};
    studioLocalPayload={};
    studioLoadedFromServer=false;
    studioFlushing=false;
    studioSyncState='idle';
    studioSyncMessage='';
  }

  function startStudioSync(uid,epoch){
    stopStudioSync();
    if(!guestStudioSnapshot)captureGuestStudioSnapshot();
    studioActiveUid=uid;
    studioSyncState='loading';
    studioSyncMessage='正在載入雲端帳號資料…';
    try{friendPreferences=JSON.parse(localStorage.getItem('buddy-preferences:'+uid))||{};}catch{friendPreferences={};}
    let cached=null;
    try{cached=JSON.parse(localStorage.getItem(studioAccountKey(uid))||'null');}catch{}
    try{studioPending=JSON.parse(localStorage.getItem(studioPendingKey(uid))||'{}')||{};}catch{studioPending={};}
    const seededBy=localStorage.getItem(studioSeededKey);
    const initialSource=cached||(seededBy?defaultStudioSections():guestStudioSnapshot);
    STUDIO_SECTIONS.forEach(sec=>{
      if(initialSource?.[sec])applySectionData(sec,initialSource[sec]);
      if(typeof studioPending[sec]==='string'){
        try{applySectionData(sec,JSON.parse(studioPending[sec]));}catch{}
      }
      studioLocalPayload[sec]=JSON.stringify(readSectionData(sec));
    });
    safeStudioRender(true);
    updateStudioSyncUI();

    studioStop=api.onSnapshot(studioCollectionRef(uid),{includeMetadataChanges:true},snapshot=>{
      if(epoch!==authEpoch||user?.uid!==uid)return;
      if(snapshot.metadata.fromCache&&snapshot.empty)return;
      let remoteChanged=false, prefsChanged=false;
      if(!studioLoadedFromServer&&!snapshot.metadata.fromCache){
        studioLoadedFromServer=true;
        if(!snapshot.empty){
          try{localStorage.setItem(studioSeededKey,uid);}catch{}
        }else if(!localStorage.getItem(studioSeededKey)){
          STUDIO_SECTIONS.forEach(sec=>{
            if(!studioPending[sec]&&guestStudioSnapshot?.[sec]){
              const seedData=sec==='prefs'
                ?{...guestStudioSnapshot.prefs,friendPreferences:Object.keys(friendPreferences).length?friendPreferences:(guestStudioSnapshot.prefs.friendPreferences||{})}
                :guestStudioSnapshot[sec];
              applySectionData(sec,seedData);
              const payload=JSON.stringify(readSectionData(sec));
              studioLocalPayload[sec]=payload;
              studioPending[sec]=payload;
            }
          });
          try{localStorage.setItem(studioSeededKey,uid);}catch{}
          saveStudioPending(uid);
          try{persistAccountStudioCache(uid);}catch{}
          safeStudioRender(true);
          flushStudioSync(uid,epoch);
          return;
        }
      }
      snapshot.docs.forEach(docSnap=>{
        const sec=docSnap.id;
        if(!STUDIO_SECTIONS.includes(sec))return;
        const payload=docSnap.data()?.payload;
        if(typeof payload!=='string')return;
        studioRemotePayload[sec]=payload;
        if(studioPending[sec]){
          if(studioPending[sec]===payload)delete studioPending[sec];
        }else if(payload!==studioLocalPayload[sec]){
          try{
            const parsed=JSON.parse(payload);
            const hadLocalQuestions=sec==='notes'&&!Array.isArray(parsed?.questions)&&Array.isArray(d.questions)&&d.questions.length>0;
            applySectionData(sec,parsed);
            if(hadLocalQuestions){
              const mergedPayload=JSON.stringify(readSectionData(sec));
              studioLocalPayload[sec]=mergedPayload;
              studioPending[sec]=mergedPayload;
            }else{
              studioLocalPayload[sec]=payload;
            }
            remoteChanged=true;
            if(sec==='prefs')prefsChanged=true;
          }catch{}
        }
      });
      saveStudioPending(uid);
      try{persistAccountStudioCache(uid);}catch{}
      if(remoteChanged)safeStudioRender(prefsChanged);
      if(Object.keys(studioPending).length){
        scheduleStudioFlush(uid,epoch,300);
      }else if(studioLoadedFromServer){
        studioSyncState='synced';
        studioSyncMessage='已同步（課表、目標、曲庫、行事曆、上課筆記、樂譜求助與回覆、聽辨筆記、偏好與聊天已讀）';
      }
      updateStudioSyncUI();
    },error=>{
      if(epoch!==authEpoch||user?.uid!==uid)return;
      if(error?.code==='permission-denied'){
        studioSyncState='permission-denied';
        studioSyncMessage='雲端同步權限不足，請確認已在 Firebase Console 發布最新版 buddy-firestore.rules。本機仍可正常使用。';
      }else{
        studioSyncState='error';
        studioSyncMessage='目前無法連線同步帳號資料，變更已暫存在這台裝置。';
      }
      updateStudioSyncUI();
    });
  }

  function importGuestStudioToAccount(){
    if(!user?.emailVerified||!guestStudioSnapshot)return;
    if(!window.confirm('要用這台裝置原本的訪客資料（課表、目標、曲目、行事曆、上課筆記、樂譜求助與聽辨筆記）覆蓋目前帳號的雲端設定嗎？'))return;
    const uid=user.uid;
    STUDIO_SECTIONS.forEach(sec=>{
      if(!guestStudioSnapshot[sec])return;
      const merged=sec==='prefs'?{...guestStudioSnapshot.prefs,friendPreferences}:guestStudioSnapshot[sec];
      applySectionData(sec,merged);
      const payload=JSON.stringify(readSectionData(sec));
      studioLocalPayload[sec]=payload;
      studioPending[sec]=payload;
    });
    saveStudioPending(uid);
    try{persistAccountStudioCache(uid);}catch{}
    safeStudioRender(true);
    flushStudioSync(uid,authEpoch);
    notify('已將本機訪客資料加入雲端同步。');
  }

  function clearListeners(){
    stopStudioSync();
    clearTimeout(presenceStopTimer);
    presenceStopTimer=null;
    stopPresenceHeartbeat();
    lastPresencePush=0;
    stopChatHubThread();
    chatSelectedKey='';
    chatMobileThread=false;
    chatSearch='';
    chatFilter='all';
    expiryCleanupAttempted.clear();
    sentMemberCards.clear();
    friendPreferences={};
    chatReadCursors={};
    chatDetails?.close();
    weeklyOptIn=false;
    socialEditor?.close();
    activeThread?.close();
    groupEditor?.close();
    shareDialog?.close();
    for(const key of chatToasts.keys())removeChatToast(key);
    groupStops.forEach(stop=>stop());
    groupStops.clear();groups.clear();groupState='loading';
    cancelSocialLoad();
    socialProfile=null;
    socialLoadState='loading';
    weeklyStops.forEach(stop=>stop());
    weeklyStops.clear();weeklyTotals.clear();
    weeklyUnavailable.clear();
    weeklyStart='';weeklyReady=false;weeklyFailed=false;
    weeklySelfActive=false;weeklyFriendsActive=false;friendUpdatesActive=false;
    stops.forEach(stop=>stop());
    stops=[];
    friendStops.forEach(stop=>stop());
    friendStops=new Map();
    updateStops.forEach(stop=>stop());
    updateStops=new Map();
    codeLoaded.clear();
    invites=new Map();
    friends=new Map();
  }

  function syncActiveViewSubscriptions(){
    const host=document.querySelector('#practice-buddies');
    if(document.querySelector('#practice-weekly'))weeklySelfActive=true;
    if(host&&!host.hasAttribute('data-account')){
      friendUpdatesActive=true;
      if(!host.hasAttribute('data-chat-hub')){
        weeklySelfActive=true;
        weeklyFriendsActive=true;
      }
    }
  }

  async function accountChanged(account){
    guestLogs();
    const epoch=++authEpoch;
    clearListeners();
    syncActiveViewSubscriptions();
    user=account;
    profile=null;
    profileState='idle';
    ownPresence=false;
    savedRecords={};
    pendingRecords={};
    historyCacheMeta={fullLoaded:false,fullSyncedAt:0};
    historyRecentHasMore=false;
    historyOldestRecentDoc=null;
    historyFullLoading=false;
    historyFullSyncedThisSession=false;
    lastHistorySignature='';
    syncProblem=false;
    updateAccountButton();
    updateWeeklyOptIn();
    updateMessageBadge();
    window.practiceClassroom?.accountChanged(api,user);
    if(page===9){lessonDraft=null;render();}
    if(!user||!user.emailVerified){
      let restored=false;
      if(studioActiveUid&&guestStudioSnapshot){
        STUDIO_SECTIONS.forEach(sec=>applySectionData(sec,guestStudioSnapshot[sec]));
        studioActiveUid=null;
        restored=true;
      }
      d.logs=visibleRecords(guestLogs());
      if(restored||page===0||page===6)render();
      draw();
      return;
    }
    startStudioSync(user.uid,epoch);
    startSocialLoad(user.uid,epoch);
    startHistory(user.uid,epoch);
    await loadProfile(epoch);
  }

  async function loadProfile(epoch){
    if(!user?.emailVerified)return;
    profileState='loading';
    draw();
    try{
      const snap=await api.getDoc(profileRef(user.uid));
      if(epoch!==authEpoch)return;
      profile=snap.data()||null;
      profileState='ready';
      updateAccountButton();
      if(!Object.keys(friendPreferences).length){
        try{friendPreferences=JSON.parse(localStorage.getItem('buddy-preferences:'+user.uid))||{};}catch{friendPreferences={};}
      }
      refreshWeekly();
      window.practiceClassroom?.setProfile(profile);
      draw();
      if(profile){
        subscribe(epoch);
        if(profile.showPresence&&isPracticing()){
          startPresenceHeartbeat();
          publishPresence(true).catch(()=>{});
        }
      }
    }catch{
      if(epoch!==authEpoch)return;
      profileState='error';
      draw();
    }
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
        if(snapshot.exists()&&socialLoadState!=='ready'){socialProfile=snapshot.data();updateAccountButton();drawSocialCard();}
        return;
      }
      clearTimeout(socialLoadTimer);
      socialProfile=snapshot.data()||{};
      socialLoadState='ready';
      updateAccountButton();
      publishMemberCards();
      if(chatDetails?.dataset.groupId)chatDetails.dispatchEvent(new Event('group-change'));
      window.practiceClassroom?.setDisplayName(socialProfile.name);
      drawSocialCard();
      drawWeekly();
      const nameNode=select('buddy-current-name');
      if(nameNode)nameNode.textContent=socialProfile.name||profile?.name||'';
      const setupInput=select('buddy-name');
      if(setupInput&&!setupInput.value&&socialProfile.name)setupInput.value=socialProfile.name;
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
        passwordField('密碼','login-pass','required autocomplete="current-password"')+submit('登入')+'</form>'+
        '<details class="auth-reset-details" id="buddy-reset-details"><summary>忘記密碼？</summary><form id="buddy-reset">'+
        '<p class="auth-reset-hint">輸入註冊時的電子郵件，系統會寄送密碼重設連結到你的信箱。</p>'+
        field('電子郵件','reset-email','email','required autocomplete="email"')+
        submit('寄送密碼重設信')+'</form></details></section>'+
        '<details class="listen-options" '+(authEntry==='signup'?'open':'')+'><summary>建立帳號</summary><form id="buddy-signup">'+
        field('電子郵件','signup-email','email','required autocomplete="email"')+
        passwordField('密碼（至少 8 個字元）','signup-pass','minlength="8" required autocomplete="new-password"')+
        submit('建立帳號')+'</form></details>';
      root.querySelectorAll('[data-password-toggle]').forEach(button=>{
        button.onclick=()=>{
          const input=select(button.dataset.passwordToggle);
          if(!input)return;
          const show=input.type==='password';
          input.type=show?'text':'password';
          button.setAttribute('aria-pressed',String(show));
          button.setAttribute('aria-label',show?'隱藏密碼':'顯示密碼');
          button.textContent=show?'隱藏密碼':'顯示密碼';
          input.focus();
        };
      });
      const resetDetails=select('buddy-reset-details');
      if(resetDetails){
        resetDetails.ontoggle=()=>{
          if(resetDetails.open&&!clean(value('reset-email'))&&clean(value('login-email'))){
            select('reset-email').value=clean(value('login-email'));
          }
        };
      }
      handle('buddy-login',()=>api.signInWithEmailAndPassword(api.auth,clean(value('login-email')),value('login-pass')));
      handle('buddy-reset',async()=>{
        const email=clean(value('reset-email'));
        if(!email)throw fail('請先輸入電子郵件地址。');
        await api.sendPasswordResetEmail(api.auth,email);
        notify('已寄送密碼重設信至 '+email+'。請點開信中連結設定新密碼（若未收到請查看垃圾郵件或「其他」收件匣）。');
        if(resetDetails)resetDetails.open=false;
      });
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
      stopChatHubThread();
      root.innerHTML=html+'<section id="account-social"></section>'+
        '<section id="account-studio-sync"><h2>帳號雲端同步</h2><p id="account-studio-status" role="status"></p>'+
        '<div id="account-studio-usage" class="studio-usage-box"></div>'+
        '<p><small>同步範圍：今日練習課表與範本、練習目標、已儲存曲目、樂器分類、行事曆、私人上課筆記、樂譜求助與好友回覆、聽辨筆記、主題貼圖、複節奏組合、計時器／鐘擺偏好、好友備註與聊天室已讀狀態。（PDF 樂譜檔與畫記維持本機儲存）</small></p>'+
        '<div class="buddy-buttons">'+action('立即同步','account-studio-retry')+
        (guestStudioSnapshot?action('匯入本機訪客計畫與資料','account-studio-import-guest'):'')+'</div></section>'+
        '<section><h2>練習紀錄</h2><p id="account-history-status" role="status">'+safe(historyStatus)+'</p>'
        +action('重試同步','account-sync')
        +(guestLogs().length?'<p>這台裝置有 '+guestLogs().length+' 筆訪客練習紀錄。匯入後，它們也能在其他裝置查看。</p>'+action('匯入這台裝置的紀錄','account-import'):'')
        +'</section>'+
        '<section id="account-security"><h2>帳號安全</h2>'+
        '<p><small>如需更換密碼，可寄送重設連結至 '+safe(user.email)+'，點開信件即可設定新密碼。</small></p>'+
        '<div class="buddy-buttons">'+action('寄送密碼重設信','account-reset-password')+'</div>'+
        '<p id="account-security-status" role="status"></p></section>';
      drawSocialCard();
      updateStudioSyncUI();
      select('account-studio-retry').onclick=()=>{
        if(studioSyncState==='permission-denied'||studioSyncState==='error'||!studioStop){
          startStudioSync(user.uid,authEpoch);
          return;
        }
        if(Object.keys(studioPending).length){
          flushStudioSync(user.uid,authEpoch);
        }else{
          studioSyncMessage='目前已是最新同步狀態。';
          updateStudioSyncUI();
        }
      };
      const importGuestBtn=select('account-studio-import-guest');
      if(importGuestBtn)importGuestBtn.onclick=importGuestStudioToAccount;
      select('account-sync').onclick=()=>{syncHistory(user.uid,authEpoch);void ensureFullHistory(user.uid,authEpoch,true);};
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
      const resetPwBtn=select('account-reset-password');
      if(resetPwBtn)resetPwBtn.onclick=async()=>{
        const email=user?.email, epoch=authEpoch;
        if(!email||!window.confirm('要寄送密碼重設信到 '+email+' 嗎？'))return;
        const status=select('account-security-status');
        resetPwBtn.disabled=true;
        if(status)status.textContent='';
        try{
          await api.sendPasswordResetEmail(api.auth,email);
          if(epoch===authEpoch&&status?.isConnected)status.textContent='已寄送密碼重設信至 '+email+'，請查看信箱（含垃圾郵件匣）。';
        }catch(error){
          if(epoch===authEpoch&&status?.isConnected)status.textContent=errorMessage(error);
        }finally{
          if(resetPwBtn.isConnected)resetPwBtn.disabled=false;
        }
      };
    }else if(profileState==='loading'){
      stopChatHubThread();
      root.innerHTML=html+'<section><p>正在載入帳號資料…</p></section>';
    }else if(profileState==='error'){
      stopChatHubThread();
      root.innerHTML=html+'<section><p>目前無法載入帳號資料，請重試。</p>'+action('重新載入','buddy-profile-retry')+'</section>';
      select('buddy-profile-retry').onclick=()=>loadProfile(authEpoch);
    }else if(!profile){
      stopChatHubThread();
      root.innerHTML=html+'<section><h2>設定暱稱</h2><p>好友 ID 會自動產生，之後可隨時到「我的帳號 → 個人資料」修改暱稱。</p><form id="buddy-profile">'+
        field('暱稱','buddy-name','text','required maxlength="48" value="'+safe(socialProfile?.name||'')+'"')+submit('儲存暱稱')+'</form></section>';
      handle('buddy-profile',createProfile);
    }else if(root.parentElement?.hasAttribute('data-chat-hub')){
      mountChatHub();
      return;
    }else{
      stopChatHubThread();
      root.innerHTML=html+'<section><h2>我的好友 ID</h2><div class="row"><strong class="buddy-id">'+safe(profile.code)+'</strong>'+
        action('複製 ID','buddy-copy')+'</div><div class="row"><small>目前暱稱：<span id="buddy-current-name">'+safe(socialProfile?.name||profile.name)+'</span></small>'+
        '<button type="button" data-a="go:10">到個人資料修改</button></div><form id="buddy-invite">'+field('朋友的 ID','buddy-code','text','required maxlength="14" autocomplete="off"')+submit('送出邀請')+
        '</form></section><section id="buddy-weekly"></section><section><h2>好友管理</h2><div id="buddy-friends"></div></section>'+
        '<section id="buddy-groups"></section>'+
        '<section><h2>分享練習</h2><label class="buddy-toggle"><input id="buddy-presence" type="checkbox" '+(profile.showPresence?'checked':'')+
        '> 計時或使用練習工具時顯示「練習中」給好友</label>'+
        '<p><small>開啟後會自動帶入你在「練習工具」選取的曲目與練習時間，每 10 分鐘更新一次。</small></p>'+
        '<div class="buddy-buttons">'+action('清除目前顯示的曲目','buddy-unshare')+'</div></section>';
      select('buddy-copy').onclick=()=>tryAction(async()=>{await navigator.clipboard.writeText(profile.code);notify('好友 ID 已複製。');});
      handle('buddy-invite',sendInvite);
      select('buddy-unshare').onclick=()=>tryAction(async()=>{
        await api.setDoc(updateRef(user.uid),{progress:api.deleteField()},{merge:true});
        notify('已清除目前顯示的練習曲目。');
      });
      select('buddy-presence').onchange=event=>tryAction(async()=>{
        const next=event.target.checked;
        try{
          if(!next){
            await publishPresence(false);
            const batch=api.writeBatch(api.db);
            batch.update(profileRef(user.uid),{showPresence:false});
            batch.set(updateRef(user.uid),{presence:api.deleteField(),progress:api.deleteField()},{merge:true});
            await batch.commit();
          }else await api.updateDoc(profileRef(user.uid),{showPresence:true});
          profile.showPresence=next;
          if(next&&isPracticing()){startPresenceHeartbeat();await publishPresence(true);}
          else if(!next)stopPresenceHeartbeat();
        }catch(error){event.target.checked=profile.showPresence;throw error;}
      });
      drawFriends();
      drawGroups();
      drawWeekly();
    }
    select('buddy-signout').onclick=()=>tryAction(async()=>{
      chatDrafts.clear();saveChatDrafts();
      try{if(user?.emailVerified&&Object.keys(studioPending).length)await flushStudioSync(user.uid,authEpoch);}catch{}
      try{await publishPresence(false);}finally{await api.signOut(api.auth);}
    });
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
    const syncSocial=socialLoadState==='ready';
    const nextSocial=syncSocial?{name,bio:socialProfile?.bio||'',avatar:socialProfile?.avatar||''}:null;
    if(nextSocial&&socialProfile?.shareGroupAvatar)nextSocial.shareGroupAvatar=true;
    if(nextSocial)batch.set(ref('buddySocialProfiles',user.uid),nextSocial);
    const epoch=authEpoch;
    await batch.commit();
    if(epoch!==authEpoch)return;
    profile={name,code,showPresence:false};
    if(nextSocial){
      socialProfile=nextSocial;
      window.practiceClassroom?.setDisplayName(name);
    }
    refreshWeekly();
    updateAccountButton();
    window.practiceClassroom?.setProfile(profile);
    draw();
    subscribe(epoch);
  }

  async function sendInvite(){
    const code=clean(value('buddy-code')).replace(/[-\s]/g,'').toUpperCase();
    await requestFriend(code);
    const input=select('buddy-code');
    if(input)input.value='';
    notify('已送出好友邀請。');
  }

  async function requestFriend(code,expectedUid){
    const uid=user?.uid, ownCode=profile?.code;
    if(!uid||!ownCode)throw fail('請先建立自己的好友 ID。');
    if(!/^[A-F0-9]{12}$/.test(code))throw fail('請輸入 12 碼好友 ID。');
    if(code===ownCode)throw fail('這是你自己的好友 ID。');
    const target=(await api.getDoc(ref('buddyCodes',code))).data();
    if(!target||(expectedUid&&target.uid!==expectedUid))throw fail('找不到這個好友 ID。');
    if(user?.uid!==uid)throw fail('登入帳號已變更。');
    if([...invites.values()].some(edge=>edge.from===target.uid||edge.to===target.uid))throw fail('這位朋友已有邀請或好友關係。');
    await api.setDoc(ref('buddyInvites',uid+'_'+target.uid),{
      from:uid,to:target.uid,fromCode:ownCode,toCode:code,state:'pending'
    });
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

  function loadBuddyCodeName(other,code,entry,epoch){
    if(!code||codeLoaded.has(other))return;
    codeLoaded.add(other);
    api.getDoc(ref('buddyCodes',code)).then(snap=>{
      if(epoch!==authEpoch||friends.get(other)!==entry)return;
      const name=snap.data()?.name;
      if(name){entry.name=name;drawFriends();drawChatHubList();drawWeekly();}
    }).catch(()=>{if(epoch===authEpoch)codeLoaded.delete(other);});
  }

  function refreshFriendUpdates(epoch){
    if(!friendUpdatesActive||!user?.emailVerified||!profile)return;
    for(const [other,stop] of updateStops){
      if(!friendStops.has(other)){stop();updateStops.delete(other);}
    }
    for(const other of friendStops.keys()){
      if(updateStops.has(other))continue;
      const entry=friends.get(other);
      if(!entry)continue;
      const stop=api.onSnapshot(updateRef(other),snap=>{
        if(epoch===authEpoch&&friends.get(other)===entry){
          entry.updates=snap.data();
          drawFriends();drawChatHubList();drawWeekly();
        }
      },()=>{
        if(epoch===authEpoch&&friends.get(other)===entry){
          entry.updates=null;
          drawFriends();drawChatHubList();drawWeekly();
        }
      });
      updateStops.set(other,stop);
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
      }
      if(edge.state==='accepted'&&!friendStops.has(other)){
        const stopProfile=api.onSnapshot(ref('buddySocialProfiles',other),snap=>{
          if(epoch===authEpoch&&friends.get(other)===entry){
            entry.social=snap.data();
            if(!entry.social?.name)loadBuddyCodeName(other,code,entry,epoch);
            drawFriends();drawChatHubList();drawWeekly();
            if(chatDetails?.dataset.groupId)chatDetails.dispatchEvent(new Event('group-change'));
            window.practiceClassroom?.refreshNames?.();
          }
        },()=>{if(epoch===authEpoch&&friends.get(other)===entry)loadBuddyCodeName(other,code,entry,epoch);});
        const latest=api.query(friendMessages(edge.id),api.orderBy('sentAt','desc'),api.limit(1));
        const stopMessages=api.onSnapshot(latest,snap=>{
          if(epoch!==authEpoch||friends.get(other)!==entry)return;
          trackChatMessage(entry,edge.id,snap.docs[0],entry.social?.name||entry.name,()=>openFriendThread(invites.get(edge.id)));
          drawFriends();updateMessageBadge();
        },()=>{});
        friendStops.set(other,()=>{stopProfile();stopMessages();});
      }
      if(edge.state!=='accepted'){
        loadBuddyCodeName(other,code,entry,epoch);
        if(friendStops.has(other)){
          friendStops.get(other)();
          friendStops.delete(other);
          updateStops.get(other)?.();
          updateStops.delete(other);
          entry.updates=null;
          entry.social=null;
          entry.unread=false;
        }
      }
    });
    friends.forEach((_,id)=>{
      if(known.has(id))return;
      friendStops.get(id)?.();
      friendStops.delete(id);
      updateStops.get(id)?.();
      updateStops.delete(id);
      codeLoaded.delete(id);
      friends.delete(id);
    });
    if(activeThread&&!activeThread.dataset.edge.startsWith('group:')&&!invites.has(activeThread.dataset.edge))activeThread.close();
    drawFriends();
    drawChatHubList();
    if(page===3)window.triggerScoreRepliesSync?.();
    syncChatHubThread();
    updateMessageBadge();
    refreshFriendUpdates(epoch);
    refreshWeekly();
  }

  function updateWeeklyOptIn(){
    const option=document.querySelector('#practice-weekly');
    if(!option)return;
    const status=document.querySelector('#practice-weekly-status');
    option.disabled=!weeklyReady;
    option.checked=weeklyReady&&weeklyOptIn;
    option.onchange=()=>{weeklyOptIn=option.checked;};
    status.textContent=weeklyReady?'好友只會看到排行時數。':
      !user?.emailVerified?'登入並驗證帳號後可使用排行。':
      !profile?'先建立好友 ID 即可參加排行。':
      weeklyFailed?'好友排行目前尚未連線。':'正在確認排行服務…';
  }

  function refreshWeekly(){
    if(!user?.emailVerified||!profile||(!weeklySelfActive&&!weeklyFriendsActive)){
      updateWeeklyOptIn();
      return;
    }
    const current=weekStart();
    if(weeklyStart!==current){
      weeklyStops.forEach(stop=>stop());
      weeklyStops.clear();weeklyTotals.clear();
      weeklyUnavailable.clear();
      weeklyReady=false;weeklyFailed=false;
      weeklyStart=current;
    }
    const roster=weeklyFriendsActive?new Set([user.uid,...friendStops.keys()]):new Set([user.uid]);
    for(const [uid,stop] of weeklyStops){
      if(roster.has(uid))continue;
      stop();weeklyStops.delete(uid);weeklyTotals.delete(uid);
    }
    for(const uid of weeklyUnavailable){
      if(!roster.has(uid))weeklyUnavailable.delete(uid);
    }
    const epoch=authEpoch;
    for(const uid of roster){
      if(weeklyStops.has(uid)||weeklyUnavailable.has(uid))continue;
      const query=api.query(weeklyRef(uid),api.where('week','==',current));
      weeklyStops.set(uid,api.onSnapshot(query,{includeMetadataChanges:true},snapshot=>{
        if(epoch!==authEpoch||current!==weeklyStart)return;
        weeklyTotals.set(uid,snapshot.docs.reduce((sum,entry)=>sum+entry.data().seconds,0));
        if(uid===user.uid&&!snapshot.metadata.fromCache){weeklyReady=true;weeklyFailed=false;updateWeeklyOptIn();}
        drawWeekly();
      },()=>{
        if(epoch!==authEpoch||current!==weeklyStart)return;
        weeklyStops.delete(uid);
        weeklyUnavailable.add(uid);
        weeklyTotals.delete(uid);
        if(uid===user.uid){weeklyFailed=true;weeklyReady=false;updateWeeklyOptIn();}
        drawWeekly();
      }));
    }
    drawWeekly();
  }

  function drawWeekly(){
    const host=select('buddy-weekly');
    if(!host)return;
    const pending=Object.values(pendingRecords).some(record=>record.weeklyWeek===weeklyStart);
    const rows=[...weeklyTotals].map(([uid,seconds])=>{
      const mine=uid===user.uid, entry=friends.get(uid);
      const name=mine?(socialProfile?.name||profile.name):friendLabel(uid);
      const avatar=mine?(socialProfile?.avatar||''):(entry?.social?.avatar||'');
      const bio=mine?(socialProfile?.bio||''):(entry?.social?.bio||'');
      const presence=entry?.updates?.presence;
      const active=mine?Boolean(profile?.showPresence&&isPracticing()):isPresenceActive(presence);
      return {name,avatar,bio,seconds,active,mine};
    }).sort((a,b)=>b.seconds-a.seconds||a.name.localeCompare(b.name,'zh-TW'));
    let rank=0, previous=-1;
    host.innerHTML='<h2>本週好友排行</h2><small>'+safe(weeklyStart)+' 起 · 每週一 00:00 UTC 重計</small>'+
      (!weeklyReady?'<p>'+(weeklyFailed?'排行目前無法載入。':'正在載入…')+'</p>':
        '<ol class="weekly-ranking">'+rows.map(({name,avatar,bio,seconds,active,mine},index)=>{
          if(seconds!==previous){rank=index+1;previous=seconds;}
          const minutes=Math.floor(seconds/60),hours=Math.floor(minutes/60);
          const duration=hours?hours+' 小時 '+minutes%60+' 分鐘':seconds&&minutes===0?seconds+' 秒':minutes+' 分鐘';
          const avatarBadge='<span class="chat-avatar-wrap">'+avatarHtml(avatar,name)+(active?'<i class="chat-online-dot" title="練習中" aria-label="練習中"></i>':'')+'</span>';
          return '<li'+(mine?' class="weekly-self"':'')+'><span class="weekly-rank" aria-label="第 '+rank+' 名">'+rank+'</span>'+avatarBadge+
            '<div class="weekly-person"><strong>'+safe(name)+'</strong>'+
              (bio?'<small class="buddy-inline-bio">'+safe(bio)+'</small>':'')+'</div>'+
            '<span class="weekly-duration">'+duration+'</span></li>';
        }).join('')+'</ol><p>只計入儲存時勾選排行的練習。</p>'+
        (pending?'<p role="status">'+(syncProblem?'排行時數尚未同步，請到「我的帳號」重試。':'正在同步排行時數…')+'</p>':''))+
      (weeklyUnavailable.size?'<p role="status">部分排行資料無法讀取。<button type="button" data-weekly-retry>重新載入排行</button></p>':'');
    const retry=host.querySelector('[data-weekly-retry]');
    if(retry)retry.onclick=()=>{weeklyUnavailable.clear();weeklyFailed=false;weeklySelfActive=true;weeklyFriendsActive=true;refreshWeekly();};
  }

  function drawFriends(){
    const target=select('buddy-friends');
    if(!target)return;
    const other=edge=>edge.from===user.uid?edge.to:edge.from;
    const starred=edge=>Number(edge.state==='accepted'&&Boolean(friendPreferences[other(edge)]?.starred));
    target.innerHTML=[...invites.values()].sort((a,b)=>starred(b)-starred(a)).map(edge=>{
      const incoming=edge.to===user.uid, friend=friends.get(other(edge));
      const data=friend?.updates, accepted=edge.state==='accepted';
      const active=accepted&&isPresenceActive(data?.presence);
      const progress=active&&data?.progress
        ?data.progress.title+' · '+(data.progress.minutes>0?data.progress.minutes+' 分鐘':'剛開始')
        :'';
      const name=accepted?friendLabel(other(edge)):friend?.name||'好友';
      if(accepted){
        const avatarBadge='<span class="chat-avatar-wrap">'+avatarHtml(friend?.social?.avatar,name)+(active?'<i class="chat-online-dot" title="練習中" aria-label="練習中"></i>':'')+'</span>';
        const bio=friend?.social?.bio||'';
        return '<article class="buddy-person clickable" data-edge="'+safe(edge.id)+'" tabindex="0" role="button" aria-label="開啟與 '+safe(name)+' 的聊天室">'+
          '<div class="buddy-person-main">'+avatarBadge+'<div class="buddy-person-info">'+
            '<div class="buddy-person-head"><strong>'+(starred(edge)?'★ ':'')+safe(name)+'</strong>'+
              (friend?.unread?'<i class="chat-unread-dot" title="有新訊息" aria-label="有新訊息"></i>':'')+
              (bio?'<span class="buddy-inline-bio">'+safe(bio)+'</span>':'')+'</div>'+
            (progress?'<small class="buddy-inline-progress">'+safe(progress)+'</small>':'')+
          '</div></div>'+
          '<div class="buddy-row-actions"><button type="button" data-buddy-op="profile">個人資料</button><button type="button" data-buddy-op="delete">移除好友</button></div></article>';
      }
      const controls=incoming
        ?'<button class="primary" type="button" data-buddy-op="accept">接受</button><button type="button" data-buddy-op="delete">略過</button>'
        :'<button type="button" data-buddy-op="delete">取消邀請</button>';
      return '<article class="buddy-person" data-edge="'+safe(edge.id)+'">'+
        '<div class="buddy-person-main"><div class="buddy-person-info"><div class="buddy-person-head"><strong>'+safe(name)+'</strong><small>'+
        (incoming?'收到邀請':'等待對方接受')+'</small></div></div></div>'+
        '<div class="buddy-row-actions">'+controls+'</div></article>';
    }).join('')||'<p>輸入朋友的 ID，即可送出邀請。</p>';
    target.onclick=event=>{
      const button=event.target.closest('[data-buddy-op]');
      if(button){
        const edge=button.closest('[data-edge]').dataset.edge;
        if(button.dataset.buddyOp==='profile'){openFriendProfile(invites.get(edge));return;}
        const doc=ref('buddyInvites',edge);
        tryAction(()=>button.dataset.buddyOp==='accept'?api.updateDoc(doc,{state:'accepted'}):api.deleteDoc(doc));
        return;
      }
      const row=event.target.closest('.buddy-person.clickable[data-edge]');
      if(row)openFriendThread(invites.get(row.dataset.edge));
    };
    target.onkeydown=event=>{
      if(event.key!=='Enter'&&event.key!==' ')return;
      if(event.target.closest('button'))return;
      const row=event.target.closest('.buddy-person.clickable[data-edge]');
      if(row){event.preventDefault();openFriendThread(invites.get(row.dataset.edge));}
    };
  }

  const isAvatar=value=>typeof value==='string'&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(value);

  function presenceHtml(label='練習中'){
    return '<span class="presence-pill online"><i class="presence-dot" aria-hidden="true"></i>'+safe(label)+'</span>';
  }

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
    const inviteNameMismatch=profile?.name&&socialProfile?.name&&profile.name!==socialProfile.name;
    card.innerHTML='<h2>個人資料</h2><div class="social-identity">'+avatarHtml(socialProfile?.avatar,name)+'<div><strong>'+safe(name)+'</strong>'+
      (profile?.code?'<div><small>ID：'+safe(profile.code)+'</small></div>':'')+
      (inviteNameMismatch?'<div><small>寄出邀請時顯示名稱：'+safe(profile.name)+'（尚未與個人資料同步）</small></div>':'')+'</div></div>'+
      (socialProfile?.bio?'<p>'+safe(socialProfile.bio)+'</p>':'')+
      (message?'<p role="status">'+safe(message)+'</p>':'')+
      '<div class="buddy-buttons">'+(socialLoadState==='ready'?action('編輯個人資料','social-edit'):
        socialLoadState==='loading'?'':action('重試載入','social-retry'))+'</div>';
    const edit=select('social-edit'),retry=select('social-retry');
    if(edit)edit.onclick=openSocialEditor;
    if(retry)retry.onclick=()=>startSocialLoad(user.uid,authEpoch);
    updateMessageBadge();
  }

  const friendMessages=edgeId=>api.collection(api.db,'buddyInvites',edgeId,'messages');
  const threadReadKey=edgeId=>'practice-message-read:'+user.uid+':'+edgeId;
  function hasReadThread(edgeId,messageId){
    if(chatReadCursors[edgeId]===messageId)return true;
    try{return localStorage.getItem(threadReadKey(edgeId))===messageId;}catch{return false;}
  }
  function markThreadRead(edgeId,messageId){
    if(!messageId)return;
    try{localStorage.setItem(threadReadKey(edgeId),messageId);}catch{}
    if(chatReadCursors[edgeId]!==messageId){
      chatReadCursors[edgeId]=messageId;
      studioChanged('prefs');
    }
  }
  function syncUnreadFromReadCursors(){
    if(!user?.uid)return;
    invites.forEach(edge=>{
      const other=edge.from===user.uid?edge.to:edge.from;
      const friend=friends.get(other);
      if(friend?.lastMessage){
        friend.unread=Boolean(friend.lastFrom!==user.uid&&!hasReadThread(edge.id,friend.lastMessage)&&!isViewingThread(edge.id));
      }
    });
    groups.forEach(group=>{
      const key='group:'+group.id;
      if(group?.lastMessage){
        group.unread=Boolean(group.lastFrom!==user.uid&&!hasReadThread(key,group.lastMessage)&&!isViewingThread(key));
      }
    });
    drawFriends();drawGroups();drawChatHubList();updateMessageBadge();
  }
  function updateMessageBadge(){
    const unreadCount=[...friends.values(),...groups.values()].filter(entry=>entry.unread).length;
    const headerBtn=document.querySelector('#studio-chat');
    const badge=document.querySelector('#studio-chat-badge');
    if(badge){
      badge.hidden=!unreadCount;
      badge.textContent=unreadCount>99?'99+':String(unreadCount);
    }
    if(headerBtn){
      const title=unreadCount?'聊天室（'+unreadCount+' 個未讀對話）':'聊天室';
      headerBtn.setAttribute('aria-label',title);
      headerBtn.title=title;
    }
  }

  const isChatHubMounted=()=>Boolean(root.parentElement?.hasAttribute('data-chat-hub')&&root.querySelector('#chat-hub'));
  const isMobileChat=()=>window.innerWidth<740;
  function isViewingThread(key){
    if(activeThread?.dataset.edge===key&&activeThread.open)return true;
    return isChatHubMounted()&&chatThreadKey===key&&(!isMobileChat()||chatMobileThread);
  }

  function isGroupMemberNotice(message){
    const data=message.data();
    return Boolean(data.joinedMember||data.removedMember);
  }

  function trackChatMessage(entry,key,message,title,open){
    const data=message?.data?.();
    const incoming=Boolean(message&&data?.from!==user.uid);
    const viewing=isViewingThread(key);
    if(incoming&&viewing)markThreadRead(key,message.id);
    entry.unread=Boolean(incoming&&!hasReadThread(key,message.id)&&!viewing);
    entry.lastText=data?.recalledAt?'已收回訊息':(data?.audio||data?.attachment?.kind==='audio')?'語音訊息':data?.text||'';
    entry.lastFrom=data?.from||'';
    entry.lastSender=data?.name||'';
    entry.lastTime=data?.sentAt?.toMillis?.()||0;
    if(entry.lastMessage!==undefined&&entry.lastMessage!==message?.id&&entry.unread)showChatToast(key,title,open);
    entry.lastMessage=message?.id||'';
    if(isChatHubMounted())drawChatHubList();
  }

  function removeChatToast(key){
    const item=chatToasts.get(key);
    if(!item)return;
    clearTimeout(item.timeout);
    item.node.remove();
    chatToasts.delete(key);
    if(!chatToasts.size){chatNotifications?.remove();chatNotifications=null;}
  }

  function showChatToast(key,title,open,heading='新訊息',buttonText='開啟'){
    removeChatToast(key);
    if(chatToasts.size>=3)removeChatToast(chatToasts.keys().next().value);
    if(!chatNotifications){
      chatNotifications=document.createElement('div');
      chatNotifications.className='chat-notifications';
      document.body.append(chatNotifications);
    }
    const toast=document.createElement('aside');
    toast.className='chat-toast';
    toast.innerHTML='<div role="status"><small>'+safe(heading)+'</small><strong>'+safe(title)+'</strong></div>'+
      '<button type="button" data-open>'+safe(buttonText)+'</button><button type="button" data-close aria-label="關閉通知">×</button>';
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
        const previewBatch=3, fallbackBatch=10;
        const recent=api.query(groupMessages(id),api.orderBy('sentAt','desc'),api.limit(previewBatch));
        let previewRevision=0;
        groupStops.set(id,api.onSnapshot(recent,async snapshot=>{
          const revision=++previewRevision;
          const current=()=>revision===previewRevision&&epoch===authEpoch&&groups.get(id)===group;
          if(!current())return;
          let page=snapshot;
          let message=page.docs.find(doc=>!isGroupMemberNotice(doc));
          let expectedSize=previewBatch;
          try{
            while(!message&&page.size===expectedSize){
              page=await api.getDocs(api.query(groupMessages(id),api.orderBy('sentAt','desc'),api.startAfter(page.docs.at(-1)),api.limit(fallbackBatch)));
              expectedSize=fallbackBatch;
              if(!current())return;
              message=page.docs.find(doc=>!isGroupMemberNotice(doc));
            }
          }catch{return;}
          if(!current())return;
          trackChatMessage(group,'group:'+id,message,group.name,()=>openGroup(group));
          drawGroups();updateMessageBadge();
        },()=>{}));
      }
      if(chatDetails?.dataset.groupId)chatDetails.dispatchEvent(new Event('group-change'));
      publishMemberCards();
      drawGroups();drawChatHubList();syncChatHubThread();updateMessageBadge();
      if(page===3)window.triggerScoreRepliesSync?.();
    },()=>{if(epoch===authEpoch){groupState='offline';drawGroups();drawChatHubList();}}));
  }

  function drawGroups(){
    const host=select('buddy-groups');
    if(!host)return;
    host.innerHTML='<div class="row"><h2>群組管理</h2>'+
      (groupState==='ready'?'<button type="button" data-create>＋ 建立群組</button>':'')+'</div>'+
      (groupState==='ready'?([...groups.values()].map(group=>'<div class="chat-group clickable" data-open-group="'+safe(group.id)+'" tabindex="0" role="button" aria-label="開啟群組 '+safe(group.name)+' 聊天室">'+
        '<div class="buddy-person-main">'+groupAvatarHtml(group.name,group.avatar)+'<div class="buddy-person-info"><div class="buddy-person-head"><strong>'+safe(group.name)+
        '</strong>'+(group.unread?'<i class="chat-unread-dot" title="有新訊息" aria-label="有新訊息"></i>':'')+
        '<small>'+group.members.length+' 人</small></div></div></div>'+
        '<div class="buddy-row-actions">'+'<button type="button" data-rename="'+safe(group.id)+'">編輯群組</button>'+
        '<button type="button" data-leave="'+safe(group.id)+'">退出</button></div></div>').join('')||
        '<p>還沒有群組。可選擇已接受的好友一起聊天。</p>'):
        '<p>'+(groupState==='loading'?'正在載入群組…':'群組資料目前無法連線。')+'</p>');
    host.onclick=event=>{
      const button=event.target.closest('button');
      if(button){
        if(button.hasAttribute('data-create')){openGroupEditor();return;}
        if(button.dataset.rename){const group=groups.get(button.dataset.rename);if(group)openGroupEditor(group);return;}
        const group=groups.get(button.dataset.leave);
        if(group&&window.confirm('確定退出「'+group.name+'」？'))tryAction(()=>api.updateDoc(ref('buddyGroups',group.id),{
          members:api.arrayRemove(user.uid)
        }));
        return;
      }
      const row=event.target.closest('.chat-group.clickable[data-open-group]');
      if(row){const group=groups.get(row.dataset.openGroup);if(group)openGroup(group);}
    };
    host.onkeydown=event=>{
      if(event.key!=='Enter'&&event.key!==' ')return;
      if(event.target.closest('button'))return;
      const row=event.target.closest('.chat-group.clickable[data-open-group]');
      if(row){event.preventDefault();const group=groups.get(row.dataset.openGroup);if(group)openGroup(group);}
    };
  }

  function groupIconButton(label,path,attributes){
    return '<button class="chat-group-icon" aria-label="'+label+'" title="'+label+'" '+attributes+'>'+
      '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+path+'"/></svg></button>';
  }

  function groupBackButton(attributes,label='返回群組選單'){
    return groupIconButton(label,'m12 5-7 7 7 7M5 12h14','type="button" '+attributes);
  }

  function openGroupEditor(existing,back){
    if(existing&&!existing.members.includes(user.uid))return;
    const initialName=existing?.name;
    const initialAvatar=existing?.avatar||'';
    let avatar=initialAvatar, reading=false;
    const accepted=[...friendStops.keys()];
    const dialog=document.createElement('dialog');
    groupEditor=dialog;
    dialog.className='cal-editor chat-dialog'+(existing?' chat-group-editor':'');
    dialog.setAttribute('aria-labelledby','new-group-title');
    const cancel=existing?(back?groupBackButton('data-close'):groupIconButton('取消編輯','m12 5-7 7 7 7M5 12h14','type="button" data-close')):'<button type="button" data-close>取消</button>';
    const save=existing?groupIconButton('儲存群組','m5 12 4 4 10-10','type="submit"'):submit('建立聊天室');
    const heading='<h2 id="new-group-title">'+(existing?'編輯群組':'建立群組')+'</h2>';
    dialog.innerHTML='<form><div class="row">'+
      (existing?'<div class="chat-details-heading">'+cancel+heading+'</div>'+save:heading+cancel)+'</div>'+
      (existing||accepted.length>=2?'<div class="chat-group-name-field"><label for="group-name">群組名稱</label><input id="group-name" maxlength="60" required value="'+safe(existing?.name)+'"></div>'+
        (existing?'<section class="chat-group-avatar-field" aria-labelledby="group-avatar-label">'+
          '<h3 id="group-avatar-label">群組頭像</h3><div class="chat-group-avatar-row">'+
          '<div data-group-avatar-preview></div><div class="chat-group-avatar-actions">'+
          '<input id="group-avatar-file" type="file" accept="image/*" hidden>'+
          '<button type="button" data-choose-group-avatar>更換頭像</button>'+
          groupIconButton('移除頭像','M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3','type="button" data-remove-group-avatar')+
          '</div></div></section>':'<fieldset><legend>選 2 到 4 位好友</legend>'+accepted.map(uid=>{
          const friend=friends.get(uid);
          return '<label class="chat-member"><input type="checkbox" name="member" value="'+safe(uid)+'">'+safe(friend.social?.name||friend.name)+'</label>';
        }).join('')+'</fieldset>')+'<p role="status"></p>'+(existing?'':save):'<p>至少需要兩位已接受的好友才可以建立群組。</p>')+'</form>';
    const form=dialog.querySelector('form'), epoch=authEpoch;
    form.querySelector('[data-close]').onclick=()=>{dialog.close();back?.();};
    if(existing){
      const nameInput=form.querySelector('#group-name'), fileInput=form.querySelector('#group-avatar-file');
      const preview=form.querySelector('[data-group-avatar-preview]'), status=form.querySelector('[role=status]');
      const remove=form.querySelector('[data-remove-group-avatar]'), saveButton=form.querySelector('[type=submit]');
      const choose=form.querySelector('[data-choose-group-avatar]');
      const drawAvatar=()=>{
        preview.innerHTML=groupAvatarHtml(nameInput.value,avatar);
        remove.disabled=reading||!avatar;
      };
      choose.onclick=()=>fileInput.click();
      drawAvatar();
      nameInput.oninput=drawAvatar;
      remove.onclick=()=>{avatar='';fileInput.value='';drawAvatar();status.textContent='';};
      fileInput.onchange=async()=>{
        const file=fileInput.files[0];
        if(!file)return;
        reading=true;
        choose.disabled=remove.disabled=saveButton.disabled=true;
        try{avatar=await resizeAvatar(file);drawAvatar();status.textContent='';}
        catch(error){status.textContent=error.messageZh||'無法讀取圖片，請換一張試試。';}
        finally{reading=false;choose.disabled=saveButton.disabled=false;fileInput.value='';drawAvatar();}
      };
    }
    form.onsubmit=async event=>{
      event.preventDefault();
      const name=form.querySelector('#group-name')?.value.trim();
      const members=[...new FormData(form).getAll('member')];
      const status=form.querySelector('[role=status]'),button=form.querySelector('[type=submit]');
      if(!status||epoch!==authEpoch||reading||button.disabled)return;
      if(!name){status.textContent='請輸入群組名稱。';return;}
      if(!existing&&(members.length<2||members.length>4||members.some(uid=>!friendStops.has(uid)))){
        status.textContent='請選擇 2 到 4 位目前的好友。';return;
      }
      button.disabled=true;
      try{
        if(existing){
          const changes={};
          if(name!==initialName)changes.name=name;
          if(avatar!==initialAvatar)changes.avatar=avatar;
          if(Object.keys(changes).length)await api.updateDoc(ref('buddyGroups',existing.id),changes);
          if(epoch===authEpoch)dialog.close();
        }else{
          const group={id:crypto.randomUUID(),name,members:[user.uid,...members],owner:user.uid};
          await api.setDoc(ref('buddyGroups',group.id),{name,members:group.members,owner:group.owner,createdAt:api.serverTimestamp()});
          if(epoch===authEpoch){if(!groups.has(group.id))groups.set(group.id,group);dialog.close();openGroup(group);}
        }
      }catch{status.textContent=existing?'群組資料未能儲存，請稍後再試。':'群組未能建立，請稍後再試。';}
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
    const inviteNameMismatch=profile?.name&&profile.name!==name;
    dialog.innerHTML='<form><h2 id="social-editor-title">編輯個人資料</h2>'+
      '<p>同一群組的成員可以看到你的暱稱、好友 ID 和簡介。已接受的好友也能看到大頭貼。</p><div data-avatar>'+avatarHtml(avatar,name)+'</div>'+
      '<label for="social-file">更換大頭貼</label><input id="social-file" type="file" accept="image/*">'+
      '<button type="button" data-remove>移除照片</button>'+
      '<label class="buddy-toggle"><input type="checkbox" id="social-group-avatar" '+(socialProfile.shareGroupAvatar?'checked':'')+'> 向同群組的成員顯示大頭貼</label>'+
      '<label for="social-name">暱稱（寄出邀請與好友看到的名稱）</label><input id="social-name" maxlength="48" value="'+safe(name)+'" required>'+
      (inviteNameMismatch?'<p><small>目前寄出邀請時顯示的名稱為「'+safe(profile.name)+'」，儲存後會一併同步更新。</small></p>':'')+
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
      if(find('#social-group-avatar').checked)next.shareGroupAvatar=true;
      if(!next.name){status.textContent='請輸入暱稱。';return;}
      if(epoch!==authEpoch||reading)return;
      button.disabled=true;
      try{
        await api.setDoc(ref('buddySocialProfiles',uid),next);
        if(epoch!==authEpoch)return;
        socialProfile=next;
        window.practiceClassroom?.setDisplayName(next.name);
        let idNotice='個人資料與暱稱已儲存。';
        if(profile&&profile.name!==next.name){
          try{
            const batch=api.writeBatch(api.db);
            batch.update(profileRef(uid),{name:next.name});
            batch.update(ref('buddyCodes',profile.code),{name:next.name});
            await batch.commit();
            if(epoch!==authEpoch)return;
            profile={...profile,name:next.name};
            window.practiceClassroom?.setProfile(profile);
          }catch(error){
            if(epoch!==authEpoch)return;
            idNotice=error?.code==='permission-denied'
              ?'個人資料已儲存（ID 對應的預設暱稱需待雲端規則更新後才會同步變更）。'
              :'個人資料已儲存，但 ID 對應暱稱同步未完成，請稍後再試一次。';
          }
        }
        publishMemberCards();
        updateAccountButton();
        drawSocialCard();drawWeekly();dialog.close();notify(idNotice);
      }catch{status.textContent='目前無法儲存個人資料，請稍後再試。';}
      finally{button.disabled=false;}
    };
    find('[data-close]').onclick=()=>dialog.close();
    dialog.addEventListener('close',()=>{if(socialEditor===dialog)socialEditor=null;dialog.remove();},{once:true});
    document.body.append(dialog);dialog.showModal();
  }

  function openChatDetails(title,body,back,backLabel){
    chatDetails?.close();
    const dialog=document.createElement('dialog');
    chatDetails=dialog;
    dialog.className='chat-dialog';
    dialog.setAttribute('aria-labelledby','chat-details-title');
    dialog.innerHTML='<div class="row"><div class="chat-details-heading">'+
      (back?groupBackButton('data-chat-details-back',backLabel):'')+
      '<h2 id="chat-details-title">'+safe(title)+'</h2></div>'+
      '<button type="button" class="chat-modal-close-btn" data-close aria-label="關閉" title="關閉">×</button></div>'+body;
    if(back)dialog.querySelector('[data-chat-details-back]').onclick=()=>{dialog.close();back();};
    dialog.querySelector('[data-close]').onclick=()=>dialog.close();
    dialog.addEventListener('close',()=>{
      if(chatDetails===dialog)chatDetails=null;
      dialog.remove();
    },{once:true});
    document.body.append(dialog);
    dialog.showModal();
    return dialog;
  }

  const memberCards=id=>api.collection(api.db,'buddyGroups',id,'memberCards');

  function publishMemberCards(){
    if(!profile||!user?.emailVerified||socialLoadState!=='ready')return;
    const uid=user.uid;
    const card={name:socialProfile?.name||profile.name,code:profile.code,bio:socialProfile?.bio||''};
    if(socialProfile?.shareGroupAvatar&&isAvatar(socialProfile.avatar))card.avatar=socialProfile.avatar;
    const signature=JSON.stringify(card);
    for(const [id,group] of groups){
      if(!group.members.includes(uid)||sentMemberCards.get(id)===signature)continue;
      sentMemberCards.set(id,signature);
      api.setDoc(api.doc(memberCards(id),uid),card).catch(error=>{
        if(error.code!=='permission-denied'&&sentMemberCards.get(id)===signature)sentMemberCards.delete(id);
      });
    }
  }

  function friendLabel(uid){
    const friend=friends.get(uid);
    return friendPreferences[uid]?.nickname||friend?.social?.name||friend?.name||'好友';
  }

  function openFriendProfile(edge){
    if(edge?.state!=='accepted'||!user)return;
    openMemberProfile(edge.from===user.uid?edge.to:edge.from);
  }

  function openMemberProfile(uid,groupId,card,fallback,back){
    const mine=uid===user.uid, accepted=friendStops.has(uid);
    const friend=friends.get(uid);
    const social=mine?socialProfile:friend?.social||card;
    const name=social?.name||(mine?profile?.name:friend?.name)||fallback||'群組成員';
    const code=mine?profile?.code:friend?.code||card?.code;
    const pending=[...invites.values()].some(edge=>edge.state==='pending'&&(edge.from===uid||edge.to===uid));
    const prefs=friendPreferences[uid]||{};
    const group=groupId?groups.get(groupId):null;
    const canRemove=!mine&&group?.owner===user.uid&&group.members.includes(uid);
    const actions=accepted?'<form id="member-preferences" data-preferences><label for="friend-nickname">私人暱稱</label>'+
      '<input id="friend-nickname" name="nickname" maxlength="48" value="'+safe(prefs.nickname)+'">'+
      '<label class="buddy-toggle"><input type="checkbox" name="starred" '+(prefs.starred?'checked':'')+'> 星標好友</label>'+
      '<p><small>設定只儲存在目前瀏覽器。</small></p>'+
      (groupId?'':'<button type="submit">儲存</button>')+'</form>':
      mine?'':pending?'<p>好友邀請處理中。</p>':code?'<button type="button" data-invite>新增好友</button>':
      '<p>這位成員的好友 ID 尚未同步。</p>';
    const footer=groupId&&(canRemove||accepted)?'<div class="chat-member-profile-actions">'+
      (canRemove?'<button type="button" data-remove-member>移除成員</button>':'')+
      (accepted?'<button type="submit" form="member-preferences" class="primary">儲存</button>':'')+'</div>':'';
    const dialog=openChatDetails('個人資料','<div class="social-person">'+avatarHtml(social?.avatar||card?.avatar,name)+
      '<strong>'+safe(name)+'</strong></div><p>好友 ID '+safe(code||'尚未同步')+'</p><p>'+
      safe(social?.bio||'尚無可顯示的簡介')+'</p>'+actions+'<p role="status"></p>'+footer,back,'返回成員');
    const status=dialog.querySelector('[role=status]');
    if(groupId){
      dialog.dataset.groupId=groupId;
      dialog.addEventListener('group-change',()=>{
        const members=groups.get(groupId)?.members;
        if(!members?.includes(uid)||!members.includes(user?.uid))dialog.close();
      });
    }
    const remove=dialog.querySelector('[data-remove-member]');
    if(remove)remove.onclick=async()=>{
      const current=groups.get(groupId), actor=user?.uid, epoch=authEpoch;
      if(remove.disabled||current?.owner!==actor||!current?.members.includes(actor)||
        actor===uid||!current.members.includes(uid))return;
      if(!window.confirm('確定將「'+name+'」移出群組？'))return;
      remove.disabled=true;
      status.textContent='正在移除…';
      try{
        const groupRef=ref('buddyGroups',groupId), changes={members:api.arrayRemove(uid)};
        const batch=api.writeBatch(api.db);
        batch.update(groupRef,changes);
        batch.set(api.doc(groupMessages(groupId)),{
          from:actor,removedMember:uid,sentAt:api.serverTimestamp()
        });
        try{await batch.commit();}
        catch(error){
          if(error.code!=='permission-denied')throw error;
          await api.updateDoc(groupRef,changes);
        }
        if(epoch===authEpoch&&(!chatDetails||chatDetails===dialog)){dialog.close();back?.();}
      }catch{
        status.textContent='無法移除成員。請確認你仍是群主，且 Firebase 已發布新版群組權限。';
        remove.disabled=false;
      }
    };
    const invite=dialog.querySelector('[data-invite]');
    if(invite)invite.onclick=async()=>{
      const members=groups.get(groupId)?.members;
      if(!members?.includes(uid)||!members.includes(user?.uid))return;
      invite.disabled=true;
      try{await requestFriend(code,uid);status.textContent='已送出好友邀請。';}
      catch(error){status.textContent=errorMessage(error);invite.disabled=false;}
    };
    const form=dialog.querySelector('[data-preferences]');
    if(form)form.onsubmit=event=>{
      event.preventDefault();
      const data=new FormData(form);
      const next={...friendPreferences,[uid]:{nickname:String(data.get('nickname')||'').trim(),starred:data.has('starred')}};
      try{
        localStorage.setItem('buddy-preferences:'+user.uid,JSON.stringify(next));
        friendPreferences=next;
        studioChanged('prefs');
        drawFriends();drawChatHubList();drawWeekly();
        status.textContent='已儲存。';
      }catch{status.textContent='這個瀏覽器目前無法儲存設定。';}
    };
  }

  const groupMemberLimit=5;

  function openGroupMembers(id,back){
    const group=groups.get(id), uid=user?.uid;
    if(!group?.members.includes(uid))return;
    const epoch=authEpoch;
    const dialog=openChatDetails(group.name+' · 群組成員','<ul class="chat-member-list"></ul>'+
      '<details><summary>新增成員</summary><form data-group-add-member>'+
      '<label>選擇好友<select name="member" required></select></label>'+
      '<p><small>新成員可以看到群組內原有的訊息和附件。</small></p>'+
      '<p role="status"></p><button type="submit" class="primary">加入群組</button></form></details>',back);
    const list=dialog.querySelector('ul'), addForm=dialog.querySelector('[data-group-add-member]');
    const picker=addForm.elements.member, status=addForm.querySelector('[role=status]');
    const addButton=addForm.querySelector('[type=submit]');
    const names=new Map(), cards=new Map(), cardStops=new Map();
    let adding=false;
    const available=current=>[...friendStops.keys()].filter(member=>member!==uid&&!current.members.includes(member))
      .sort((a,b)=>friendLabel(a).localeCompare(friendLabel(b),'zh-Hant'));
    const knownName=member=>{
      if(member===uid)return socialProfile?.name||profile?.name;
      const friend=friends.get(member);
      return friendPreferences[member]?.nickname||friend?.social?.name||cards.get(member)?.name||
        (friend?.name!==friend?.code?friend?.name:'')||names.get(member);
    };
    const draw=()=>{
      const current=groups.get(id);
      if(!dialog.open)return;
      if(!current?.members.includes(uid)){dialog.close();return;}
      const candidates=available(current), selected=picker.value, full=current.members.length>=groupMemberLimit;
      picker.replaceChildren(new Option(full?'這個群組目前已滿 5 人':candidates.length?'選擇好友':'目前沒有可加入的好友',''),
        ...candidates.map(member=>new Option(friendLabel(member),member)));
      if(candidates.includes(selected))picker.value=selected;
      picker.disabled=addButton.disabled=adding||full||!candidates.length;
      list.innerHTML=current.members.map((member,index)=>{
        const name=knownName(member);
        const label=(name||'成員 '+(index+1))+
          (member===uid?'（你）':'')+(member===current.owner?' · 群主':'');
        return '<li><button type="button" data-member="'+safe(member)+'">'+avatarHtml(member===uid?socialProfile?.avatar:friends.get(member)?.social?.avatar||cards.get(member)?.avatar,name)+
          '<strong>'+safe(label)+'</strong></button></li>';
      }).join('');
    };
    draw();
    list.onclick=event=>{
      const member=event.target.closest('[data-member]')?.dataset.member;
      if(groups.get(id)?.members.includes(member)){
        openMemberProfile(member,id,cards.get(member),knownName(member),()=>openGroupMembers(id,back));
      }
    };
    addForm.onsubmit=async event=>{
      event.preventDefault();
      const current=groups.get(id), member=picker.value;
      if(adding||epoch!==authEpoch||!current?.members.includes(uid)||
        current.members.length>=groupMemberLimit||!available(current).includes(member))return;
      if(!window.confirm('將「'+friendLabel(member)+'」加入「'+current.name+'」？對方可以看到群組既有訊息。'))return;
      adding=true;
      status.textContent='正在加入…';
      draw();
      try{
        const batch=api.writeBatch(api.db);
        batch.update(ref('buddyGroups',id),{members:api.arrayUnion(member)});
        batch.set(api.doc(groupMessages(id)),{
          from:uid,joinedMember:member,sentAt:api.serverTimestamp()
        });
        try{await batch.commit();}
        catch(error){
          if(error.code!=='permission-denied')throw error;
          await api.updateDoc(ref('buddyGroups',id),{members:api.arrayUnion(member)});
        }
        if(dialog.open)status.textContent='已加入「'+friendLabel(member)+'」。';
      }catch(error){
        if(dialog.open)status.textContent=error.code==='permission-denied'
          ?'無法加入。請確認群組有空位，並已使用新版群組權限。':'無法加入成員，請稍後再試。';
      }finally{adding=false;draw();}
    };
    dialog.dataset.groupId=id;
    const syncCards=()=>{
      const current=groups.get(id);
      if(!dialog.open||!current?.members.includes(uid)){draw();return;}
      for(const [member,stop] of cardStops){
        if(current.members.includes(member))continue;
        stop();cardStops.delete(member);cards.delete(member);
      }
      for(const member of current.members){
        if(member===uid||cardStops.has(member))continue;
        if(!knownName(member)){
          const messages=api.query(groupMessages(id),api.where('from','==',member),api.limit(1));
          api.getDocs(messages).then(snapshot=>{
            const name=snapshot.docs[0]?.data().name;
            if(name){names.set(member,name);draw();}
          }).catch(()=>{});
        }
        cardStops.set(member,api.onSnapshot(api.doc(memberCards(id),member),snapshot=>{
          if(snapshot.exists())cards.set(member,snapshot.data());
          else cards.delete(member);
          draw();
        },()=>{cards.delete(member);draw();}));
      }
      draw();
    };
    dialog.addEventListener('group-change',syncCards);
    dialog.addEventListener('close',()=>cardStops.forEach(stop=>stop()),{once:true});
    syncCards();
  }

  function openFriendThread(edge){
    if(edge?.state!=='accepted')return;
    openConversationInHub(edge.id);
  }

  function openGroup(group){
    if(!group?.id)return;
    openConversationInHub('group:'+group.id);
  }

  function openConversationInHub(key){
    if(!key)return;
    chatSelectedKey=key;
    chatMobileThread=true;
    removeChatToast(key);
    if(page!==11){
      if(window.studioNav?.openChatWithThread){
        window.studioNav.openChatWithThread(key,isMobileChat());
      }else{
        page=11;
        render();
        $('#studio-main')?.focus({preventScroll:true});
        window.scrollTo(0,0);
      }
      return;
    }
    if(isMobileChat())window.studioNav?.pushChatThread?.(key);
    drawChatHubList();
    syncChatHubThread();
  }

  function syncChatHubBackButton(){
    const btn=select('chat-hub-back-btn');
    if(!btn)return;
    const inMobileThread=isMobileChat()&&Boolean(chatMobileThread&&chatSelectedKey);
    if(inMobileThread){
      btn.setAttribute('aria-label','返回對話列表');
      btn.title='返回對話列表';
    }else{
      const prevName=window.studioNav?.previousPageName?.(0)||'首頁';
      btn.setAttribute('aria-label','返回上一頁（'+prevName+'）');
      btn.title='返回'+prevName;
    }
  }

  function handleChatHubBack(){
    if(isMobileChat()&&chatMobileThread&&chatSelectedKey){
      if(window.studioNav?.closeChatThread?.())return;
      chatMobileThread=false;
      chatSelectedKey='';
      window.studioNav?.replaceChatList?.();
      syncChatHubThread();
      select('chat-hub-back-btn')?.focus();
      return;
    }
    if(window.studioNav?.goBack){
      window.studioNav.goBack(0);
    }else{
      page=0;
      render();
    }
  }

  function syncChatRoute(state,mountNow=false){
    if(state?.chatView==='thread'&&state.chatKey){
      chatSelectedKey=state.chatKey;
      chatMobileThread=true;
    }else{
      chatMobileThread=false;
      if(mountNow||isMobileChat())chatSelectedKey='';
    }
    if(mountNow&&isChatHubMounted()){
      drawChatHubList();
      syncChatHubThread();
      if(!chatMobileThread)select('chat-hub-back-btn')?.focus();
    }
  }

  function openChatHome(){
    if(!isChatHubMounted()){window.scrollTo(0,0);return;}
    if(chatMobileThread&&chatSelectedKey){
      if(window.studioNav?.closeChatThread?.())return;
      chatMobileThread=false;
      chatSelectedKey='';
      window.studioNav?.replaceChatList?.();
      drawChatHubList();
      syncChatHubThread();
      select('chat-hub-list')?.scrollTo?.({top:0});
      window.scrollTo(0,0);
      return;
    }
    if(chatSelectedKey){
      chatMobileThread=false;
      chatSelectedKey='';
      window.studioNav?.replaceChatList?.();
      drawChatHubList();
      syncChatHubThread();
    }
    select('chat-hub-list')?.scrollTo?.({top:0,behavior:'smooth'});
    window.scrollTo(0,0);
  }

  function resetChatHome(){
    chatMobileThread=false;
    chatSelectedKey='';
  }

  function stopChatHubThread(){
    cleanupChatThreadControls?.();
    cleanupChatThreadControls=null;
    chatThreadEpoch++;
    chatThreadStop?.();
    chatThreadStop=null;
    chatThreadKey='';
  }

  function formatChatTime(ms){
    if(!ms)return '';
    const d=new Date(ms), now=new Date();
    if(d.toDateString()===now.toDateString())return d.toLocaleTimeString('zh-TW',{hour:'2-digit',minute:'2-digit',hour12:false});
    const y=new Date(now);y.setDate(now.getDate()-1);
    if(d.toDateString()===y.toDateString())return '昨天';
    if(d.getFullYear()===now.getFullYear())return (d.getMonth()+1)+'/'+d.getDate();
    return d.getFullYear()+'/'+(d.getMonth()+1)+'/'+d.getDate();
  }

  function formatDayDivider(ms){
    if(!ms)return '';
    const d=new Date(ms), now=new Date();
    if(d.toDateString()===now.toDateString())return '今天';
    const y=new Date(now);y.setDate(now.getDate()-1);
    if(d.toDateString()===y.toDateString())return '昨天';
    return d.toLocaleDateString('zh-TW',{year:'numeric',month:'numeric',day:'numeric'});
  }

  function groupAvatarHtml(title,avatar){
    if(isAvatar(avatar))return avatarHtml(avatar,title);
    return '<span class="social-avatar chat-group-avatar" aria-hidden="true">'+safe(Array.from(title||'群')[0])+'</span>';
  }

  function chatThreads(){
    if(!user)return [];
    const list=[];
    invites.forEach(edge=>{
      if(edge.state!=='accepted')return;
      const other=edge.from===user.uid?edge.to:edge.from;
      const friend=friends.get(other);
      const name=friendLabel(other);
      const presence=friend?.updates?.presence;
      const active=isPresenceActive(presence);
      const practiceTitle=friend?.updates?.progress?.title||'';
      const preview=friend?.lastText?(friend.lastFrom===user.uid?'你：':'')+friend.lastText:'開始和 '+name+' 聊天';
      list.push({
        key:edge.id,type:'direct',title:name,starred:Boolean(friendPreferences[other]?.starred),
        subtitle:active?(practiceTitle?'練習中 · '+practiceTitle:'練習中'):(friend?.social?.bio||'好友'),
        active,avatar:friend?.social?.avatar||'',
        preview,time:friend?.lastTime||0,unread:Boolean(friend?.unread),
        collection:friendMessages(edge.id),entry:friend,edge,
        nameFor:()=>friend?.social?.name||friend?.name||'好友'
      });
    });
    groups.forEach(group=>{
      const members=group.members?.length||0;
      const preview=group.lastText
        ?(group.lastFrom===user.uid?'你：':(group.lastSender?group.lastSender+'：':''))+group.lastText
        :'群組已建立，傳第一則訊息吧';
      list.push({
        key:'group:'+group.id,type:'group',title:group.name||'未命名群組',
        subtitle:'群組 · '+members+' 位成員',
        active:false,avatar:group.avatar,memberCount:members,
        preview,time:group.lastTime||group.createdAt?.toMillis?.()||0,unread:Boolean(group.unread),
        collection:groupMessages(group.id),entry:group,group,
        nameFor:message=>message.name||'群組成員'
      });
    });
    return list.sort((a,b)=>Number(Boolean(b.starred))-Number(Boolean(a.starred))||
      (b.time-a.time)||Number(b.unread)-Number(a.unread)||a.title.localeCompare(b.title,'zh-TW'));
  }

  function mountChatHub(){
    if(!root.querySelector('#chat-hub')){
      root.innerHTML='<div id="buddy-notice" role="status"></div>'+
        '<div id="chat-hub" class="chat-hub" data-mobile-view="'+(chatMobileThread&&chatSelectedKey?'thread':'list')+'">'+
          '<header class="chat-hub-top">'+
            '<div class="chat-hub-title"><button type="button" id="chat-hub-back-btn" class="chat-back-btn" aria-label="返回上一頁" title="返回上一頁">←</button><h1>聊天室</h1></div>'+
            '<div class="chat-hub-top-actions">'+
              '<button type="button" id="chat-hub-new-group">＋ 群組</button>'+
            '</div></header>'+
          '<aside class="chat-hub-sidebar" aria-label="聊天室列表">'+
            '<div class="chat-hub-search-wrap"><input id="chat-hub-search" type="search" placeholder="搜尋好友或群組…" autocomplete="off" aria-label="搜尋對話" value="'+safe(chatSearch)+'"></div>'+
            '<div class="chat-hub-filters" role="tablist" aria-label="訊息篩選">'+
              '<button type="button" role="tab" data-chat-filter="all" aria-selected="'+(chatFilter==='all')+'">全部</button>'+
              '<button type="button" role="tab" data-chat-filter="direct" aria-selected="'+(chatFilter==='direct')+'">個人</button>'+
              '<button type="button" role="tab" data-chat-filter="group" aria-selected="'+(chatFilter==='group')+'">群組</button>'+
            '</div>'+
            '<div id="chat-hub-invites"></div>'+
            '<div id="chat-hub-list" class="chat-hub-list" role="listbox" aria-label="對話列表"></div>'+
          '</aside>'+
          '<section id="chat-hub-thread" class="chat-hub-thread" aria-label="對話內容"></section>'+
        '</div>';
      select('chat-hub-back-btn').onclick=handleChatHubBack;
      select('chat-hub-new-group').onclick=()=>openGroupEditor();
      select('chat-hub-search').oninput=event=>{chatSearch=event.target.value;drawChatHubList();};
      root.querySelectorAll('[data-chat-filter]').forEach(button=>{
        button.onclick=()=>{chatFilter=button.dataset.chatFilter;drawChatHubList();};
      });
      select('chat-hub-list').onclick=event=>{
        const emptyBtn=event.target.closest('#chat-hub-empty-group');
        if(emptyBtn){openGroupEditor();return;}
        const item=event.target.closest('[data-chat-key]');
        if(!item)return;
        chatSelectedKey=item.dataset.chatKey;
        chatMobileThread=true;
        if(isMobileChat())window.studioNav?.pushChatThread?.(chatSelectedKey);
        const picked=chatThreads().find(t=>t.key===chatSelectedKey);
        if(picked?.entry?.unread&&picked.entry.lastMessage){
          markThreadRead(picked.key,picked.entry.lastMessage);
          picked.entry.unread=false;
          drawFriends();drawGroups();updateMessageBadge();
        }
        drawChatHubList();
        syncChatHubThread();
      };
    }
    drawChatHubList();
    syncChatHubThread();
  }

  function drawChatHubList(){
    if(!isChatHubMounted())return;
    const hub=select('chat-hub');
    const all=chatThreads();
    const directUnread=all.filter(t=>t.type==='direct'&&t.unread).length;
    const groupUnread=all.filter(t=>t.type==='group'&&t.unread).length;
    const totalUnread=directUnread+groupUnread;
    const labels={
      all:'全部'+(totalUnread?' ('+totalUnread+')':''),
      direct:'個人'+(directUnread?' ('+directUnread+')':''),
      group:'群組'+(groupUnread?' ('+groupUnread+')':'')
    };
    root.querySelectorAll('[data-chat-filter]').forEach(button=>{
      const key=button.dataset.chatFilter;
      button.setAttribute('aria-selected',String(chatFilter===key));
      button.textContent=labels[key];
    });
    const pendingCount=[...invites.values()].filter(edge=>edge.state==='pending'&&edge.to===user.uid).length;
    const invitesHost=select('chat-hub-invites');
    if(invitesHost){
      invitesHost.innerHTML=pendingCount
        ?'<div class="chat-hub-invite-banner"><span>有 '+pendingCount+' 則待確認好友邀請</span><button type="button" data-a="go:7">前往確認</button></div>'
        :'';
    }
    const q=chatSearch.trim().toLowerCase();
    const filtered=all.filter(t=>{
      if(chatFilter!=='all'&&t.type!==chatFilter)return false;
      if(!q)return true;
      return t.title.toLowerCase().includes(q)||t.preview.toLowerCase().includes(q);
    });
    const listHost=select('chat-hub-list');
    if(listHost){
      if(filtered.length){
        listHost.innerHTML=filtered.map(t=>{
          const selected=t.key===chatSelectedKey;
          const avatar=t.type==='group'?groupAvatarHtml(t.title,t.avatar):
            '<span class="chat-avatar-wrap">'+avatarHtml(t.avatar,t.title)+(t.active?'<i class="chat-online-dot" title="練習中" aria-label="練習中"></i>':'')+'</span>';
          return '<button type="button" role="option" class="chat-hub-item'+(selected?' active':'')+(t.unread?' unread':'')+
            '" data-chat-key="'+safe(t.key)+'" aria-selected="'+selected+'">'+avatar+
            '<span class="chat-hub-item-body"><span class="chat-hub-item-row"><strong class="chat-hub-name">'+(t.starred?'★ ':'')+safe(t.title)+'</strong>'+
            (t.type==='group'?'<span class="chat-type-pill">群組</span>':'')+
            '<small class="chat-hub-time">'+safe(formatChatTime(t.time))+'</small></span>'+
            '<span class="chat-hub-item-row"><span class="chat-hub-preview">'+safe(t.preview)+'</span>'+
            (t.unread?'<i class="chat-unread-dot" aria-label="未讀"></i>':'')+'</span></span></button>';
        }).join('');
      }else if(!all.length){
        listHost.innerHTML='<div class="chat-hub-empty"><p>還沒有任何對話。</p><p><small>先在「練習搭子」加入好友，就能開始一對一私訊或建立群組聊天。</small></p><button type="button" class="primary" data-a="go:7">前往加入好友</button></div>';
      }else if(chatFilter==='group'&&!all.some(t=>t.type==='group')){
        listHost.innerHTML='<div class="chat-hub-empty"><p>還沒有群組聊天室。</p><button type="button" id="chat-hub-empty-group">＋ 建立群組</button></div>';
      }else{
        listHost.innerHTML='<div class="chat-hub-empty"><p>找不到符合條件的對話。</p></div>';
      }
    }
    hub.dataset.mobileView=chatMobileThread&&chatSelectedKey?'thread':'list';
    syncChatHubBackButton();
    const active=all.find(t=>t.key===chatThreadKey);
    if(active){
      const titleEl=select('chat-thread-title'), subEl=select('chat-thread-sub'), avEl=select('chat-thread-avatar');
      if(titleEl)titleEl.textContent=active.title;
      if(subEl)subEl.innerHTML=active.active?presenceHtml(active.subtitle):safe(active.subtitle);
      if(avEl)avEl.innerHTML=active.type==='group'?groupAvatarHtml(active.title,active.avatar):
        '<span class="chat-avatar-wrap">'+avatarHtml(active.avatar,active.title)+(active.active?'<i class="chat-online-dot" title="練習中" aria-label="練習中"></i>':'')+'</span>';
    }
  }

  const chatSvg=(path,size=18)=>'<svg viewBox="0 0 24 24" width="'+size+'" height="'+size+'" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+path+'</svg>';
  const chatIcons={
    reply:chatSvg('<path d="m9 10 5-5 5 5M14 5v6a6 6 0 0 1-6 6H5" transform="rotate(-90 12 12)"/>'),
    copy:chatSvg('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>'),
    goal:chatSvg('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>'),
    recall:chatSvg('<path d="M4 5v6h6M4 11a8 8 0 1 1 2 7"/>'),
    close:chatSvg('<path d="m6 6 12 12M18 6 6 18"/>',16),
    smile:chatSvg('<circle cx="12" cy="12" r="9.5"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/>',18),
    mic:chatSvg('<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/>',18),
    stop:chatSvg('<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',15),
    image:chatSvg('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>',18),
    send:chatSvg('<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>',17),
    more:chatSvg('<circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none"/>',16),
    download:chatSvg('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',15),
    down:chatSvg('<polyline points="6 9 12 15 18 9"/>',15)
  };

  const chatEmojiGroups=[
    ['音符',['🎵','🎶']],
    ['樂器',['🎹','🎻','🪉','🎸','🎷','🎺','🪈','🥁']],
    ['音樂用品',['🎼','🎤','🎧','💿']],
    ['心情',['😊','👏','🩷','✨']]
  ];

  function chatEmojiPicker(){
    return '<details class="chat-emoji"><summary aria-label="表情符號" title="表情符號">'+chatIcons.smile+'</summary>'+
      '<div class="chat-emoji-panel" aria-label="選擇表情符號">'+chatEmojiGroups.map(([label,emojis])=>
        '<div class="chat-emoji-group" role="group" aria-label="'+label+'"><h3>'+label+'</h3>'+
        '<div class="chat-emoji-grid">'+emojis.map(emoji=>'<button type="button" data-emoji="'+emoji+'">'+emoji+'</button>').join('')+'</div></div>'
      ).join('')+'</div></details>';
  }

  function bindChatEmojiPicker(form,input,status){
    const picker=form.querySelector('.chat-emoji');
    picker.onclick=event=>{
      const emoji=event.target.closest('[data-emoji]')?.dataset.emoji;
      if(!emoji||input.readOnly)return;
      const start=input.selectionStart, end=input.selectionEnd;
      if(input.value.length-(end-start)+emoji.length>input.maxLength){
        status.textContent='訊息已達字數上限。';
        return;
      }
      input.setRangeText(emoji,start,end,'end');
      input.dispatchEvent(new Event('input',{bubbles:true}));
      status.textContent='';
      picker.open=false;
      input.focus();
    };
    picker.onkeydown=event=>{
      if(event.key==='Escape'&&picker.open){
        event.preventDefault();
        picker.open=false;
        picker.querySelector('summary').focus();
      }
    };
    const onOutside=event=>{
      if(picker.open&&!picker.contains(event.target))picker.open=false;
    };
    document.addEventListener('pointerdown',onOutside);
    return ()=>document.removeEventListener('pointerdown',onOutside);
  }

  const chatVoiceTypes=['audio/webm','audio/ogg','audio/mp4'];
  const chatVoiceLimit=210000;
  let cleanupChatThreadControls=null;

  function chatVoiceControls(){
    return '<button type="button" class="chat-mic" data-record aria-label="錄製語音訊息" title="錄製語音訊息">'+chatIcons.mic+'</button>';
  }

  function chatVoicePlayer(id,label='語音訊息'){
    return '<div class="chat-voice-player" data-voice-id="'+safe(id)+'">'+
      '<button type="button" data-voice-play aria-label="播放'+label+'"><span aria-hidden="true">▶</span></button>'+
      '<div class="chat-voice-track"><span>'+label+'</span>'+
      '<input type="range" class="chat-voice-scrubber" data-voice-seek min="0" max="1" step="any" value="0" aria-label="播放位置" disabled>'+
      '<small data-voice-time>0:00</small></div>'+
      '<button type="button" class="chat-voice-speed" data-voice-speed title="切換播放速度" aria-label="播放速度 1 倍">1×</button></div>';
  }

  function chatVoiceSource(data){
    if(data.recalledAt||!chatVoiceTypes.includes(data.audioMime)||typeof data.audio!=='string'||
      !/^[A-Za-z0-9+/]+=*$/.test(data.audio))return '';
    return 'data:'+data.audioMime+';base64,'+data.audio;
  }

  function bindChatVoicePlayer(host,status){
    const audio=new Audio();
    audio.preload='metadata';
    const durations=new Map();
    const decoding=new Map();
    let clips=new Map(), preview='', active=null, activePlayer=null, progressFrame=0, decoder=null, disposed=false, playbackRate=1, playSeq=0;
    const objectUrls=new Map(), loadingIds=new Set();
    const source=id=>id==='preview'?preview:clips.get(id);
    const resolvedUrl=id=>id==='preview'?preview:(typeof clips.get(id)==='string'?clips.get(id):(objectUrls.get(id)||''));
    const seconds=time=>{
      const whole=Math.floor(Math.max(time||0,0));
      return Math.floor(whole/60)+':'+String(whole%60).padStart(2,'0');
    };
    function paintProgress(player,elapsed,duration){
      const slider=player.querySelector('[data-voice-seek]');
      slider.disabled=!(duration>0)||player!==activePlayer;
      if(!slider.matches(':active')){
        slider.max=duration||1;
        slider.value=duration?elapsed:0;
        slider.style.setProperty('--voice-position',(duration?Math.min(elapsed/duration*100,100):0)+'%');
      }
      const clock=player.querySelector('[data-voice-time]');
      const time=seconds(elapsed)+(duration?' / '+seconds(Math.round(duration)):'');
      if(clock.textContent!==time){
        clock.textContent=time;
        slider.setAttribute('aria-valuetext',time);
      }
    }
    function rememberDuration(){
      if(!active)return;
      const seekable=audio.seekable;
      const duration=Number.isFinite(audio.duration)?audio.duration:
        audio.ended?audio.currentTime:seekable.length?seekable.end(seekable.length-1):0;
      if(Number.isFinite(duration)&&duration>0&&
        (Number.isFinite(audio.duration)||audio.ended||!durations.has(active)))durations.set(active,duration);
    }
    function loadDuration(id,url){
      const Context=window.AudioContext||window.webkitAudioContext;
      if(!Context||durations.has(id)||decoding.has(id))return;
      decoding.set(id,url);
      void (async()=>{
        try{
          decoder ||= new Context();
          const response=await fetch(url);
          const sample=await decoder.decodeAudioData(await response.arrayBuffer());
          if(!disposed&&resolvedUrl(id)===url&&sample.duration>0){
            if(active!==id||!Number.isFinite(audio.duration))durations.set(id,sample.duration);
            syncPlayback();
          }
        }catch{}finally{if(decoding.get(id)===url)decoding.delete(id);}
      })();
    }
    function paint(){
      rememberDuration();
      activePlayer=null;
      for(const player of host.querySelectorAll('[data-voice-id]')){
        const id=player.dataset.voiceId, selected=id===active;
        if(selected)activePlayer=player;
        const playing=selected&&!audio.paused&&!audio.ended;
        const button=player.querySelector('[data-voice-play]');
        const label=id==='preview'?'錄音預覽':'語音訊息';
        button.setAttribute('aria-label',(playing?'暫停':'播放')+label);
        button.firstElementChild.textContent=playing?'❚❚':'▶';
        const speedBtn=player.querySelector('[data-voice-speed]');
        if(speedBtn){
          speedBtn.textContent=playbackRate===1.5?'1.5×':'1×';
          speedBtn.classList.toggle('is-fast',playbackRate>1);
          speedBtn.setAttribute('aria-label','播放速度 '+playbackRate+' 倍');
        }
        paintProgress(player,selected?audio.currentTime:0,durations.get(id));
      }
    }
    function updateProgress(){
      progressFrame=0;
      if(!activePlayer||audio.paused||audio.ended)return;
      if(!durations.has(active))rememberDuration();
      paintProgress(activePlayer,audio.currentTime,durations.get(active));
      progressFrame=requestAnimationFrame(updateProgress);
    }
    function syncPlayback(){
      cancelAnimationFrame(progressFrame);
      progressFrame=0;
      paint();
      if(activePlayer&&!audio.paused&&!audio.ended)progressFrame=requestAnimationFrame(updateProgress);
    }
    function stop(){
      active=null;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      syncPlayback();
    }
    const click=async event=>{
      const speedBtn=event.target.closest('[data-voice-speed]');
      if(speedBtn){
        playbackRate=playbackRate===1?1.5:1;
        audio.playbackRate=playbackRate;
        paint();
        return;
      }
      const button=event.target.closest('[data-voice-play]');
      if(!button)return;
      const id=button.closest('[data-voice-id]').dataset.voiceId, entry=source(id);
      if(!entry)return;
      if(active===id&&!audio.paused){audio.pause();return;}
      let url=resolvedUrl(id);
      if(!url&&typeof entry?.load==='function'){
        if(loadingIds.has(id))return;
        const seq=++playSeq;
        loadingIds.add(id);
        button.disabled=true;
        status.textContent='正在載入語音…';
        try{
          const blob=await entry.load();
          if(disposed)return;
          url=URL.createObjectURL(blob);
          objectUrls.set(id,url);
        }catch(err){
          if(!disposed)status.textContent=err?.messageZh||'無法載入語音訊息，請稍後再試。';
          return;
        }finally{
          loadingIds.delete(id);
          if(button.isConnected)button.disabled=false;
        }
        if(disposed||seq!==playSeq)return;
        status.textContent='';
      }
      if(!url)return;
      if(active!==id){
        stop();
        audio.src=url;
        active=id;
        loadDuration(id,url);
      }
      if(audio.ended)audio.currentTime=0;
      audio.playbackRate=playbackRate;
      status.textContent='';
      try{await audio.play();}
      catch(error){if(active===id&&error.name!=='AbortError')status.textContent='這段語音無法播放。';}
    };
    const seek=event=>{
      const slider=event.target.closest('[data-voice-seek]');
      if(!slider||slider.disabled||!activePlayer?.contains(slider))return;
      const position=slider.valueAsNumber, duration=durations.get(active);
      if(!Number.isFinite(position)||!duration)return;
      try{
        audio.currentTime=position;
        slider.style.setProperty('--voice-position',position/duration*100+'%');
        slider.setAttribute('aria-valuetext',seconds(position)+' / '+seconds(Math.round(duration)));
        activePlayer.querySelector('[data-voice-time]').textContent=seconds(position)+' / '+seconds(Math.round(duration));
      }catch{syncPlayback();}
    };
    host.addEventListener('click',click);
    host.addEventListener('input',seek);
    for(const event of ['loadedmetadata','playing','pause','ended','durationchange','seeked'])audio.addEventListener(event,syncPlayback);
    return {
      setMessages(next){
        if(active&&active!=='preview'){
          const cur=clips.get(active), nxt=next.get(active);
          if(!next.has(active)||(typeof cur==='string'&&cur!==nxt))stop();
        }
        for(const [id,url] of objectUrls){
          if(!next.has(id)){URL.revokeObjectURL(url);objectUrls.delete(id);}
        }
        for(const id of durations.keys())if(id!=='preview'&&!next.has(id))durations.delete(id);
        clips=next;
        syncPlayback();
      },
      setPreview(url,estimatedDuration=0){
        if(active==='preview')stop();
        durations.delete('preview');
        if(estimatedDuration>0)durations.set('preview',estimatedDuration);
        preview=url;
        syncPlayback();
      },
      cleanup(){
        disposed=true;
        host.removeEventListener('click',click);
        host.removeEventListener('input',seek);
        stop();
        for(const url of objectUrls.values())URL.revokeObjectURL(url);
        objectUrls.clear();
        if(decoder)void decoder.close().catch(()=>{});
      }
    };
  }

  function bindChatVoice(form,status,send,player,sendVoice){
    const button=form.querySelector('[data-record]');
    const preview=form.querySelector('[data-voice-preview]');
    const sendButton=preview.querySelector('[data-voice-send]');
    const recordingClock=form.querySelector('[data-recording-clock]');
    const recordingLimit=20;
    let stream, recorder, timer, clockTimer, recordingSince=0, recordedSeconds=0, url, clip, closed=false;
    const updateRecordingClock=()=>{
      const seconds=Math.min(recordingLimit,Math.floor((performance.now()-recordingSince)/1000));
      const label='錄音 '+seconds+'／'+recordingLimit+' 秒';
      if(recordingClock.textContent!==label)recordingClock.textContent=label;
    };
    const release=()=>{
      clearTimeout(timer);
      clearInterval(clockTimer);
      recordingClock.hidden=true;
      stream?.getTracks().forEach(track=>track.stop());
      stream=null;
    };
    const clear=()=>{
      player.setPreview('');
      if(url)URL.revokeObjectURL(url);
      url=null;clip=null;preview.hidden=true;
    };
    function setRecording(active){
      button.innerHTML=active?chatIcons.stop:chatIcons.mic;
      const label=active?'停止錄音':'錄製語音訊息';
      button.setAttribute('aria-label',label);
      button.title=label;
      button.setAttribute('aria-pressed',String(active));
    }
    const stopRecording=()=>{
      if(recorder?.state!=='recording')return;
      button.disabled=true;
      recordedSeconds=Math.min(recordingLimit,(performance.now()-recordingSince)/1000);
      recorder.stop();
    };
    button.onclick=async()=>{
      if(recorder?.state==='recording'){stopRecording();return;}
      if(clip)return;
      if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){
        status.textContent='這個瀏覽器目前無法錄音。';return;
      }
      button.disabled=true;
      status.textContent='';
      try{
        const captured=await navigator.mediaDevices.getUserMedia({audio:true});
        if(closed){captured.getTracks().forEach(track=>track.stop());return;}
        stream=captured;
        const type=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].find(mime=>MediaRecorder.isTypeSupported(mime));
        recorder=new MediaRecorder(stream,{...(type?{mimeType:type}:{}),audioBitsPerSecond:32000});
        const chunks=[];
        let bytes=0;
        recorder.ondataavailable=event=>{
          bytes+=event.data.size;
          if(event.data.size&&bytes<=chatVoiceLimit)chunks.push(event.data);
          if(bytes>chatVoiceLimit)stopRecording();
        };
        recorder.onerror=()=>{
          release();
          setRecording(false);
          button.disabled=false;
          status.textContent='錄音中斷，請重試。';
        };
        recorder.onstop=()=>{
          release();
          setRecording(false);
          if(closed)return;
          button.disabled=false;
          const mime=recorder.mimeType.split(';')[0];
          if(!bytes||bytes>chatVoiceLimit||!chatVoiceTypes.includes(mime)){
            status.textContent='這段錄音無法傳送，請試著錄短一點。';return;
          }
          clip=new Blob(chunks,{type:mime});
          url=URL.createObjectURL(clip);
          player.setPreview(url,recordedSeconds);
          preview.hidden=false;
          button.disabled=true;
          status.textContent='可以先播放，再傳送這段錄音。';
        };
        recorder.start(500);
        recordingSince=performance.now();
        recordedSeconds=0;
        updateRecordingClock();
        recordingClock.hidden=false;
        clockTimer=setInterval(updateRecordingClock,100);
        setRecording(true);
        status.textContent='正在錄音，最長 '+recordingLimit+' 秒。';
        timer=setTimeout(stopRecording,recordingLimit*1000);
      }catch{
        release();
        status.textContent='無法開始錄音，請確認麥克風權限。';
      }finally{button.disabled=false;}
    };
    preview.querySelector('[data-voice-clear]').onclick=()=>{clear();button.disabled=false;status.textContent='';};
    sendButton.onclick=async()=>{
      if(!clip)return;
      sendButton.disabled=true;
      preview.querySelector('[data-voice-clear]').disabled=true;
      try{
        const recording=clip;
        if(typeof sendVoice==='function'){
          await sendVoice(recording);
        }else{
          const data=await new Promise((resolve,reject)=>{
            const reader=new FileReader();
            reader.onload=()=>resolve(String(reader.result).split(',')[1]);
            reader.onerror=()=>reject(reader.error);
            reader.readAsDataURL(recording);
          });
          if(closed)return;
          await send({text:'語音訊息',audio:data,audioMime:recording.type});
        }
        if(closed)return;
        clear();
        status.textContent='';
      }catch{status.textContent='語音未送出，錄音已保留，可再試一次。';}
      finally{
        sendButton.disabled=false;
        preview.querySelector('[data-voice-clear]').disabled=false;
        button.disabled=Boolean(clip);
      }
    };
    return ()=>{
      closed=true;
      if(recorder?.state==='recording')recorder.stop();
      release();
      if(url)URL.revokeObjectURL(url);
    };
  }

  function bindChatMessageActions(box,dialog,getMeta,handlers){
    const replyBtn=dialog.querySelector('[data-reply-msg]');
    const copyBtn=dialog.querySelector('[data-copy-msg]');
    const goalBtn=dialog.querySelector('[data-goal-msg]');
    const goalLabel=goalBtn?.querySelector('span')||goalBtn;
    const confirm=dialog.querySelector('[data-confirm-recall]');
    const feedback=dialog.querySelector('[role=status]');
    let press, active, closeTimer=0;
    const findMessage=event=>{
      if(event.target.closest('audio,button,a,input'))return null;
      return event.target.closest('[data-message-actions]');
    };
    const cancelPress=()=>{clearTimeout(press?.timer);press=null;};
    const open=target=>{
      cancelPress();
      clearTimeout(closeTimer);
      if(dialog.open||!target?.isConnected)return;
      const id=target.dataset.messageActions;
      const meta=getMeta?.(id);
      if(!meta)return;
      active=target;
      feedback.textContent='';
      if(replyBtn)replyBtn.hidden=!meta.canReply;
      if(copyBtn){
        copyBtn.hidden=!meta.copyText;
        copyBtn.disabled=false;
      }
      if(goalBtn){
        goalBtn.hidden=!meta.goalText;
        const already=Boolean(meta.goalAdopted);
        goalBtn.disabled=already;
        goalLabel.textContent=already?'已加入練習目標':'加入練習目標';
      }
      if(confirm){
        confirm.hidden=!meta.canRecall;
        confirm.disabled=false;
      }
      dialog.showModal();
    };
    box.onpointerdown=event=>{
      const target=findMessage(event);
      if(event.button!==0||!target)return;
      cancelPress();
      const {pointerId,clientX,clientY}=event;
      press={pointerId,clientX,clientY,timer:setTimeout(()=>open(target),500)};
    };
    box.onpointermove=event=>{
      if(press?.pointerId===event.pointerId&&Math.hypot(event.clientX-press.clientX,event.clientY-press.clientY)>10)cancelPress();
    };
    box.onpointerup=box.onpointercancel=box.onpointerleave=box.onscroll=cancelPress;
    box.oncontextmenu=event=>{
      const target=findMessage(event);
      if(!target)return;
      event.preventDefault();
      open(target);
    };
    box.onkeydown=event=>{
      const target=findMessage(event);
      const opensMenu=['Enter',' ','ContextMenu'].includes(event.key)||(event.shiftKey&&event.key==='F10');
      if(!target||!opensMenu)return;
      event.preventDefault();
      open(target);
    };
    dialog.onclose=()=>{clearTimeout(closeTimer);active?.focus({preventScroll:true});active=null;};
    dialog.querySelector('[data-dismiss-recall]').onclick=()=>dialog.close();
    if(replyBtn)replyBtn.onclick=()=>{
      const id=active?.dataset.messageActions;
      if(!id)return;
      dialog.close();
      requestAnimationFrame(()=>handlers.reply?.(id));
    };
    if(copyBtn)copyBtn.onclick=async()=>{
      if(!active)return;
      const ok=await handlers.copy?.(active.dataset.messageActions);
      feedback.textContent=ok?'已複製訊息文字。':'無法複製到剪貼簿，請手動選取。';
      if(ok)closeTimer=setTimeout(()=>{if(dialog.open)dialog.close();},550);
    };
    if(goalBtn)goalBtn.onclick=()=>{
      if(!active)return;
      const ok=handlers.addGoal?.(active.dataset.messageActions);
      if(ok){
        goalBtn.disabled=true;
        goalLabel.textContent='已加入練習目標';
        feedback.textContent='已加入「練習計畫」目標。';
      }else{
        feedback.textContent='無法加入練習目標，請確認瀏覽器允許儲存。';
      }
    };
    confirm.onclick=async()=>{
      if(!active)return;
      confirm.disabled=true;
      const id=active.dataset.messageActions;
      try{await handlers.recall(id);if(dialog.open)dialog.close();}
      catch(error){
        if(!dialog.open||active?.dataset.messageActions!==id)return;
        feedback.textContent=error.code==='permission-denied'
          ?'目前無法收回。請確認你仍在聊天室，且 Firebase 已發布新版規則。'
          :'無法收回訊息，請稍後再試。';
        confirm.disabled=false;
      }
    };
    return {openByTarget:open,cancel:()=>{cancelPress();clearTimeout(closeTimer);}};
  }

  const chatAttachmentPartSize=700*1024;
  const chatAttachmentMax=4*1024*1024;
  const chatAttachmentMimes={photo:'image/jpeg',pdf:'application/pdf',audio:'audio/webm'};
  function chatAudioMimeFromName(name=''){
    const lower=String(name).toLowerCase();
    if(lower.endsWith('.ogg'))return 'audio/ogg';
    if(lower.endsWith('.mp4')||lower.endsWith('.m4a'))return 'audio/mp4';
    return 'audio/webm';
  }
  function chatAudioNameFromMime(mime=''){
    if(mime==='audio/ogg')return 'voice.ogg';
    if(mime==='audio/mp4')return 'voice.m4a';
    return 'voice.webm';
  }
  const CHAT_ATTACHMENT_TTL_DAYS=15;
  const CHAT_ATTACHMENT_TTL_MS=CHAT_ATTACHMENT_TTL_DAYS*24*60*60*1000;
  const CHAT_MEDIA_DB='practice-studio-chat-media-cache';
  const CHAT_MEDIA_MAX_ITEMS=20;
  const CHAT_MEDIA_MEM_MAX=8;
  const chatMediaMemCache=new Map();
  const expiryCleanupAttempted=new Set();

  function openChatMediaDb(){
    return new Promise((resolve,reject)=>{
      if(typeof indexedDB==='undefined'){reject(Error('IndexedDB unavailable'));return;}
      const req=indexedDB.open(CHAT_MEDIA_DB,1);
      req.onupgradeneeded=()=>{
        const db=req.result;
        if(!db.objectStoreNames.contains('items'))db.createObjectStore('items',{keyPath:'key'});
      };
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>resolve(req.result);
    });
  }
  async function chatMediaCacheGet(key){
    const db=await openChatMediaDb();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('items','readwrite');
      const store=tx.objectStore('items');
      const req=store.get(key);
      req.onsuccess=()=>{
        const item=req.result;
        if(item){
          if(item.expiresAtMs&&Date.now()>=item.expiresAtMs){
            store.delete(key);
            resolve(null);
            return;
          }
          item.lastAccessAt=Date.now();
          store.put(item);
        }
        resolve(item||null);
      };
      tx.oncomplete=()=>{db.close();};
      tx.onabort=()=>{db.close();reject(tx.error);};
      tx.onerror=()=>{db.close();reject(tx.error);};
    });
  }
  async function chatMediaCachePut(entry){
    const db=await openChatMediaDb();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction('items','readwrite');
      const store=tx.objectStore('items');
      store.put(entry);
      const listReq=store.getAll();
      listReq.onsuccess=()=>{
        const all=Array.isArray(listReq.result)?listReq.result:[];
        const now=Date.now();
        const active=[];
        for(const item of all){
          if(item.expiresAtMs&&now>=item.expiresAtMs)store.delete(item.key);
          else active.push(item);
        }
        if(active.length>CHAT_MEDIA_MAX_ITEMS){
          active.sort((a,b)=>(a.lastAccessAt||0)-(b.lastAccessAt||0));
          for(const old of active.slice(0,active.length-CHAT_MEDIA_MAX_ITEMS))store.delete(old.key);
        }
      };
      tx.oncomplete=()=>{db.close();resolve();};
      tx.onabort=()=>{db.close();reject(tx.error);};
      tx.onerror=()=>{db.close();reject(tx.error);};
    });
  }
  async function chatMediaCacheDelete(key){
    if(!key)return;
    chatMediaMemCache.delete(key);
    try{
      const db=await openChatMediaDb();
      await new Promise((resolve,reject)=>{
        const tx=db.transaction('items','readwrite');
        tx.objectStore('items').delete(key);
        tx.oncomplete=()=>{db.close();resolve();};
        tx.onabort=()=>{db.close();reject(tx.error);};
        tx.onerror=()=>{db.close();reject(tx.error);};
      });
    }catch{}
  }
  function putChatMediaMem(key,blob,bytes,expiresAtMs){
    if(!key||!blob)return;
    if(chatMediaMemCache.has(key))chatMediaMemCache.delete(key);
    chatMediaMemCache.set(key,{blob,bytes,expiresAtMs});
    while(chatMediaMemCache.size>CHAT_MEDIA_MEM_MAX){
      const first=chatMediaMemCache.keys().next().value;
      chatMediaMemCache.delete(first);
    }
  }
  function chatAttachmentExpiryInfo(data){
    const sentMs=data?.sentAt?.toMillis?.()||0;
    const cleared=Boolean(data?.attachmentClearedAt);
    if(cleared)return {expired:true,remainingDays:0,expiresAtMs:sentMs?sentMs+CHAT_ATTACHMENT_TTL_MS:0};
    if(!sentMs)return {expired:false,remainingDays:CHAT_ATTACHMENT_TTL_DAYS,expiresAtMs:0};
    const expiresAtMs=sentMs+CHAT_ATTACHMENT_TTL_MS;
    const leftMs=expiresAtMs-Date.now();
    if(leftMs<=0)return {expired:true,remainingDays:0,expiresAtMs};
    return {expired:false,remainingDays:Math.max(1,Math.ceil(leftMs/86400000)),expiresAtMs};
  }
  async function cleanupExpiredChatAttachment(collectionRef,messageId,attachment){
    const msgRef=api.doc(collectionRef,messageId);
    const cacheKey=msgRef.path;
    if(!cacheKey||expiryCleanupAttempted.has(cacheKey))return;
    expiryCleanupAttempted.add(cacheKey);
    void chatMediaCacheDelete(cacheKey);
    try{
      const batch=api.writeBatch(api.db);
      batch.update(msgRef,{attachmentClearedAt:api.serverTimestamp()});
      for(let i=0;i<attachment.count;i++)batch.delete(api.doc(msgRef,'parts',String(i)));
      await batch.commit();
    }catch{}
  }
  async function cleanupExpiredInlineVoice(collectionRef,messageId){
    const msgRef=api.doc(collectionRef,messageId);
    const cacheKey=msgRef.path;
    if(!cacheKey||expiryCleanupAttempted.has(cacheKey))return;
    expiryCleanupAttempted.add(cacheKey);
    try{
      await api.updateDoc(msgRef,{audio:api.deleteField(),audioMime:api.deleteField(),attachmentClearedAt:api.serverTimestamp()});
    }catch{}
  }
  async function loadChatAttachmentBlob(message,file,sentMs=0){
    const key=message?.path||'';
    const expiresAtMs=sentMs?sentMs+CHAT_ATTACHMENT_TTL_MS:(Date.now()+CHAT_ATTACHMENT_TTL_MS);
    if(sentMs&&Date.now()>=sentMs+CHAT_ATTACHMENT_TTL_MS){
      await chatMediaCacheDelete(key);
      throw fail('這個附件已超過 15 天保存期限並已清除。');
    }
    const mem=key?chatMediaMemCache.get(key):null;
    if(mem&&mem.bytes===file.bytes&&(!mem.expiresAtMs||Date.now()<mem.expiresAtMs)){
      putChatMediaMem(key,mem.blob,mem.bytes,mem.expiresAtMs);
      return mem.blob;
    }
    if(key){
      try{
        const cached=await chatMediaCacheGet(key);
        if(cached?.blob&&cached.bytes===file.bytes){
          putChatMediaMem(key,cached.blob,file.bytes,cached.expiresAtMs||expiresAtMs);
          return cached.blob;
        }
      }catch{}
    }
    const chunks=await Promise.all(Array.from({length:file.count},(_,i)=>api.getDoc(api.doc(message,'parts',String(i)))));
    const bytes=chunks.map(part=>Uint8Array.from(atob(part.data()?.data||''),ch=>ch.charCodeAt(0)));
    if(bytes.reduce((total,part)=>total+part.length,0)!==file.bytes)throw Error('Incomplete file');
    const mime=file.kind==='audio'?chatAudioMimeFromName(file.name):(chatAttachmentMimes[file.kind]||'application/octet-stream');
    const blob=new Blob(bytes,{type:mime});
    if(key){
      putChatMediaMem(key,blob,file.bytes,expiresAtMs);
      void chatMediaCachePut({key,blob,bytes:file.bytes,kind:file.kind,expiresAtMs,lastAccessAt:Date.now()}).catch(()=>{});
    }
    return blob;
  }

  function chatAttachmentValid(file){
    return file&&Object.hasOwn(chatAttachmentMimes,file.kind)&&typeof file.name==='string'&&
      Number.isInteger(file.bytes)&&file.bytes>0&&file.bytes<=chatAttachmentMax&&
      file.count===Math.ceil(file.bytes/chatAttachmentPartSize);
  }

  function readChatAttachmentPart(blob){
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(String(reader.result).split(',')[1]);
      reader.onerror=()=>reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }

  async function sendChatAttachment(thread,kind,file,filename,text,epoch){
    if(!file?.size||file.size>chatAttachmentMax)throw fail('附件須小於或等於 4 MB。');
    const attachment={kind,name:filename.trim().slice(0,120)||'附件',bytes:file.size,count:Math.ceil(file.size/chatAttachmentPartSize)};
    const data=await Promise.all(Array.from({length:attachment.count},(_,i)=>
      readChatAttachmentPart(file.slice(i*chatAttachmentPartSize,(i+1)*chatAttachmentPartSize))));
    if(epoch!==authEpoch||!user?.emailVerified||!chatThreads().some(t=>t.key===thread.key))throw fail('這個聊天室目前無法使用。');
    const message=api.doc(thread.collection);
    const expiresAtMs=Date.now()+CHAT_ATTACHMENT_TTL_MS;
    const expiresAt=api.Timestamp?.fromMillis?api.Timestamp.fromMillis(expiresAtMs):new Date(expiresAtMs);
    const commitBatch=withExpiry=>{
      const batch=api.writeBatch(api.db);
      const payload={from:user.uid,text:text.slice(0,500),attachment,sentAt:api.serverTimestamp()};
      if(thread.type==='group')payload.name=socialProfile?.name||profile.name;
      batch.set(message,payload);
      data.forEach((part,index)=>batch.set(api.doc(message,'parts',String(index)),withExpiry?{data:part,expiresAt}:{data:part}));
      return batch.commit();
    };
    try{await commitBatch(true);}
    catch(error){
      if(error?.code!=='permission-denied')throw error;
      await commitBatch(false);
    }
    const cacheKey=message.path;
    if(cacheKey){
      putChatMediaMem(cacheKey,file,file.size,expiresAtMs);
      void chatMediaCachePut({key:cacheKey,blob:file,bytes:file.size,kind,expiresAtMs,lastAccessAt:Date.now()}).catch(()=>{});
    }
    return message.id;
  }

  async function makeChatPhoto(file){
    const bitmap=await createImageBitmap(file);
    try{
      const scale=Math.min(1,1440/Math.max(bitmap.width,bitmap.height));
      const canvas=document.createElement('canvas');
      canvas.width=Math.max(1,Math.round(bitmap.width*scale));
      canvas.height=Math.max(1,Math.round(bitmap.height*scale));
      const ctx=canvas.getContext('2d',{alpha:false});
      ctx.fillStyle='#fff';
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      return await new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('Photo unavailable')),'image/jpeg',.84));
    }finally{bitmap.close();}
  }

  function formatScoreQuestionHeader(question){
    const title='求助搭子 · '+String(question.name||'樂譜').trim().slice(0,100);
    const location=question.scorePage?[
      '頁碼：第 '+question.scorePage+' 頁','小節：'+(question.measures||'未填寫')
    ]:['頁碼與小節：'+String(question.bars||'未填寫').trim().slice(0,100)];
    return [title,...location].join('\n');
  }

  function openScoreQuestionShare(file,filename,question,onSent){
    const header=formatScoreQuestionHeader(question);
    const prefix=header+'\n問題：';
    const maxQuestionLength=500-prefix.length;
    shareDialog?.close();
    const epoch=authEpoch, threads=user?.emailVerified&&profile?chatThreads():[];
    const dialog=document.createElement('dialog');
    shareDialog=dialog;
    dialog.className='cal-editor chat-dialog';
    dialog.setAttribute('aria-labelledby','score-chat-share-title');
    dialog.innerHTML='<form><h2 id="score-chat-share-title">分享求助搭子</h2><p>附上 PDF：'+safe(filename)+' <small>（附件將於 '+CHAT_ATTACHMENT_TTL_DAYS+' 天後自動清除）</small></p><p class="chat-score-header">'+safe(header)+'</p>'+
      (threads.length?'<label>聊天室<select name="target" required><option value="">選擇好友或群組</option>'+
        threads.map(thread=>'<option value="'+safe(thread.key)+'">'+safe(thread.title)+(thread.type==='group'?'（群組）':'')+'</option>').join('')+
        '</select></label><label>求助內容<textarea name="text" rows="4" required maxlength="'+maxQuestionLength+'">'+safe(question.text.slice(0,maxQuestionLength))+'</textarea></label>':
        '<p>請先登入已驗證的帳號，並加入好友或群組。</p>')+
      '<p role="status"></p><div class="buddy-buttons"><button type="button" data-close>關閉</button>'+
      (threads.length?'<button type="submit" class="primary">傳送草稿與 PDF</button>':'')+'</div></form>';
    const form=dialog.querySelector('form'), status=dialog.querySelector('[role=status]');
    form.querySelector('[data-close]').onclick=()=>dialog.close();
    form.onsubmit=async event=>{
      event.preventDefault();
      const data=new FormData(form), thread=threads.find(t=>t.key===data.get('target'));
      const text=String(data.get('text')||'').trim(), button=form.querySelector('[type=submit]');
      if(!thread||!text||button.disabled)return;
      button.disabled=true;
      status.textContent='正在傳送…';
      try{
        const messageId=await sendChatAttachment(thread,'pdf',file,filename,prefix+text.slice(0,maxQuestionLength),epoch);
        let linked;
        try{linked=onSent?.({key:thread.key,messageId});}catch{linked=false;}
        dialog.close();
        showChatToast('score-share',thread.title,()=>openConversationInHub(thread.key),linked===false?'已傳送，草稿連結未儲存':'已分享樂譜求助','開啟聊天室');
      }catch(error){status.textContent=error.messageZh||'PDF 未送出，請確認網路或聊天室權限後重試。';button.disabled=false;}
    };
    dialog.addEventListener('close',()=>{if(shareDialog===dialog)shareDialog=null;dialog.remove();},{once:true});
    document.body.append(dialog);
    dialog.showModal();
  }

  function parseScoreHelpContext(rawText,filename){
    const fallbackTitle=String(filename||'').replace(/(?:-含畫記)?\.pdf$/i,'').trim();
    const lines=String(rawText||'').split(/\r?\n/);
    const first=lines[0]?.trim()||'';
    let title='', page=1, measures='', question='';
    if(/^(求助搭子|小節求助)\s*·/.test(first)){
      title=first.replace(/^(求助搭子|小節求助)\s*·\s*/,'').trim();
      const bodyLines=[];
      let inQuestion=false;
      for(let i=1;i<lines.length;i++){
        const line=lines[i];
        if(!inQuestion&&/^頁碼：/.test(line)){
          const m=line.match(/第\s*(\d+)\s*頁/);
          if(m)page=Math.max(1,Number(m[1])||1);
          continue;
        }
        if(!inQuestion&&/^小節：/.test(line)){
          const val=line.replace(/^小節：\s*/,'').trim();
          if(val&&val!=='未填寫')measures=val;
          continue;
        }
        if(!inQuestion&&/^頁碼與小節：/.test(line)){
          const val=line.replace(/^頁碼與小節：\s*/,'').trim();
          const pm=val.match(/第\s*(\d+)\s*頁/);
          if(pm)page=Math.max(1,Number(pm[1])||1);
          const stripped=val.replace(/第\s*\d+\s*頁(?:\s*·\s*)?/,'').trim();
          if(stripped&&stripped!=='未填寫')measures=stripped;
          continue;
        }
        if(!inQuestion&&/^問題：/.test(line)){
          inQuestion=true;
          const firstQ=line.replace(/^問題：\s*/,'');
          if(firstQ)bodyLines.push(firstQ);
          continue;
        }
        if(!inQuestion&&i===1){
          const pm=line.match(/第\s*(\d+)\s*頁/);
          if(pm)page=Math.max(1,Number(pm[1])||1);
          const stripped=line.replace(/第\s*\d+\s*頁(?:\s*·\s*)?/,'').trim();
          if(stripped&&stripped!=='未填寫'&&/^(?:第\s*\d+|mm?\.)/.test(stripped)){
            measures=stripped;
            continue;
          }
          if(pm&&!stripped)continue;
        }
        bodyLines.push(line);
      }
      question=bodyLines.join('\n').trim();
    }else{
      const pm=String(rawText||'').match(/第\s*(\d+)\s*頁/);
      if(pm)page=Math.max(1,Number(pm[1])||1);
      question=String(rawText||'').trim();
    }
    const locationLabel=[page?'第 '+page+' 頁':'',measures&&(/^(?:第|mm?\.)/.test(measures)?measures:'第 '+measures+' 小節')].filter(Boolean).join(' · ');
    return {title:title||fallbackTitle,page,measures,question,locationLabel};
  }

  function formatChatReplyTime(ms){
    if(!ms)return '';
    const d=new Date(ms), now=new Date();
    const hm=d.toLocaleTimeString('zh-TW',{hour:'2-digit',minute:'2-digit',hour12:false});
    if(d.toDateString()===now.toDateString())return hm;
    return (d.getMonth()+1)+'/'+d.getDate()+' '+hm;
  }

  async function viewChatAttachment(message,file,meta={}){
    const isPdf=file.kind==='pdf';
    if(!isPdf){
      const dialog=openChatDetails('照片','<p data-pdf-status role="status">正在載入附件…</p><div data-file-preview></div>');
      let url='';
      dialog.addEventListener('close',()=>{if(url)URL.revokeObjectURL(url);},{once:true});
      const status=dialog.querySelector('[data-pdf-status]'), preview=dialog.querySelector('[data-file-preview]');
      try{
        const blob=await loadChatAttachmentBlob(message,file,meta.sentMs||0);
        if(!dialog.open)return;
        url=URL.createObjectURL(blob);
        const bar=document.createElement('div');
        bar.className='chat-photo-preview-bar';
        const dl=document.createElement('a');
        dl.className='chat-preview-download';
        dl.href=url;
        dl.download=file.name||'photo.jpg';
        dl.innerHTML=chatIcons.download+'<span>下載照片</span>';
        bar.append(dl);
        const photo=document.createElement('img');
        photo.className='chat-attachment-preview';
        photo.alt=file.name;
        photo.src=url;
        preview.append(bar,photo);
        status.textContent='';
      }catch(error){if(dialog.open)status.textContent=error?.messageZh||'無法載入附件。訊息可能已收回或已過期，或目前無法連線。';}
      return;
    }
    const ctx=parseScoreHelpContext(meta.text,file.name);
    const promptHtml=(ctx.locationLabel||ctx.question)
      ?'<div class="chat-score-prompt">'+
        (ctx.locationLabel?'<button type="button" class="chat-score-prompt-page" data-jump-asked-page title="跳回提問頁（第 '+ctx.page+' 頁）">'+safe(ctx.locationLabel)+'</button>':'')+
        (ctx.question?'<p class="chat-score-prompt-text">'+safe(ctx.question)+'</p>':'')+
      '</div>':'';
    const openReplies=window.innerWidth>=760?' open':'';
    const body='<div class="chat-pdf-shell">'+promptHtml+
      '<div class="chat-pdf-workspace">'+
        '<div class="chat-pdf-pane"><p data-pdf-status role="status">正在載入附件…</p><div data-file-preview></div></div>'+
        '<div class="chat-score-replies-pane"><details class="chat-score-replies"'+openReplies+'>'+
          '<summary>好友回覆與練法 <span class="chat-reply-count" data-reply-count></span></summary>'+
          '<div class="chat-score-replies-body"><div data-replies class="chat-score-replies-list"></div>'+
          '<form data-score-reply><textarea name="reply" rows="3" maxlength="500" placeholder="寫下你的練法建議或指法提示…" aria-label="你的練法" required></textarea>'+
          '<p role="status"></p><button type="submit" class="primary">送出回覆</button></form></div>'+
        '</details></div>'+
      '</div></div>';
    const dialog=openChatDetails(ctx.title||'求助搭子 · PDF 樂譜',body);
    let pdfDownloadUrl='';
    dialog.addEventListener('close',()=>{if(pdfDownloadUrl)URL.revokeObjectURL(pdfDownloadUrl);},{once:true});
    bindScoreChatReplies(dialog,message,{...meta,ctx});
    const status=dialog.querySelector('[data-pdf-status]'), preview=dialog.querySelector('[data-file-preview]');
    try{
      const blob=await loadChatAttachmentBlob(message,file,meta.sentMs||0);
      if(!dialog.open)return;
      pdfDownloadUrl=URL.createObjectURL(blob);
      const fileBytes=await blob.arrayBuffer();
      if(dialog.open)await renderChatPdf(dialog,preview,status,fileBytes,ctx.page,{downloadUrl:pdfDownloadUrl,downloadName:file.name});
    }catch(error){if(dialog.open)status.textContent=error?.messageZh||'無法載入附件。訊息可能已收回或已過期，或目前無法連線。';}
  }

  function openExpiredPdfReplies(message,file,meta={}){
    const ctx=parseScoreHelpContext(meta.text,file.name);
    const promptHtml=(ctx.locationLabel||ctx.question)
      ?'<div class="chat-score-prompt">'+
        (ctx.locationLabel?'<span class="chat-score-prompt-page">'+safe(ctx.locationLabel)+'</span>':'')+
        (ctx.question?'<p class="chat-score-prompt-text">'+safe(ctx.question)+'</p>':'')+
      '</div>':'';
    const body='<div class="chat-pdf-shell">'+promptHtml+
      '<p class="chat-attachment-expired-note" role="status">此 PDF 附件已超過 '+CHAT_ATTACHMENT_TTL_DAYS+' 天保存期限並已自動清除，以下仍保留好友回覆。</p>'+
      '<div class="chat-score-replies"><div class="chat-score-replies-header-static">好友回覆與練法 <span class="chat-reply-count" data-reply-count></span></div>'+
      '<div class="chat-score-replies-body"><div data-replies class="chat-score-replies-list"></div>'+
      '<form data-score-reply><textarea name="reply" rows="3" maxlength="500" placeholder="寫下你的練法建議或指法提示…" aria-label="你的練法" required></textarea>'+
      '<p role="status"></p><button type="submit" class="primary">送出回覆</button></form></div></div></div>';
    const dialog=openChatDetails(ctx.title||'求助搭子 · 好友回覆',body);
    bindScoreChatReplies(dialog,message,{...meta,ctx});
  }

  function scoreReplyQuery(message){
    return api.query(api.collection(message,'scoreReplies'),api.orderBy('sentAt','asc'),api.limit(100));
  }

  function threadKeyFromMessageRef(message){
    const parts=String(message?.path||'').split('/');
    if(parts.length>=4){
      if(parts[0]==='buddyGroups')return 'group:'+parts[1];
      if(parts[0]==='buddyInvites')return parts[1];
    }
    return '';
  }

  function bindScoreChatReplies(dialog,message,meta={}){
    const panel=dialog.querySelector('.chat-score-replies');
    const list=panel.querySelector('[data-replies]');
    const countBadge=panel.querySelector('[data-reply-count]');
    const form=panel.querySelector('form'), status=form.querySelector('[role=status]');
    const input=form.elements.reply, button=form.querySelector('[type=submit]');
    const epoch=authEpoch, threadKey=meta.thread?.key||threadKeyFromMessageRef(message);
    list.textContent='正在載入回覆…';
    const stop=api.onSnapshot(scoreReplyQuery(message),snapshot=>{
      const friendReplies=[];
      if(countBadge)countBadge.textContent=snapshot.docs.length?String(snapshot.docs.length):'';
      list.innerHTML=snapshot.docs.map(doc=>{
        const reply=doc.data();
        const ms=reply.sentAt?.toMillis?.()||0;
        const timeText=formatChatReplyTime(ms);
        if(reply.from&&reply.from!==user?.uid&&threadKey){
          friendReplies.push({
            id:threadKey+'/'+message.id+'/'+doc.id,
            from:reply.from||'',
            name:reply.name||'好友',
            text:reply.text||'',
            sentAt:ms,
            chatKey:threadKey,
            messageId:message.id
          });
        }
        return '<article><div class="score-reply-head"><strong>'+safe(reply.name)+'</strong>'+(timeText?'<small>'+safe(timeText)+'</small>':'')+'</div><p>'+safe(reply.text)+'</p></article>';
      }).join('')||'<p class="chat-score-no-replies">還沒有回覆。</p>';
      if(friendReplies.length&&threadKey){
        window.mergeScoreQuestionRepliesByShare?.(threadKey,message.id,friendReplies);
      }
    },()=>{list.textContent='目前無法載入回覆。';});
    form.onsubmit=async event=>{
      event.preventDefault();
      const text=input.value.trim();
      if(!text||epoch!==authEpoch||button.disabled||!profile)return;
      button.disabled=true;
      status.textContent='';
      const senderName=socialProfile?.name||profile.name;
      try{
        await api.addDoc(api.collection(message,'scoreReplies'),{
          from:user.uid,name:senderName,text,sentAt:api.serverTimestamp()
        });
        let notified=false;
        if(meta?.thread?.collection&&epoch===authEpoch){
          try{
            const ctx=meta.ctx||{};
            const head=[ctx.title,ctx.locationLabel].filter(Boolean).join(' · ')||'樂譜';
            const snippet=text.length>160?text.slice(0,159)+'…':text;
            const notifyText=('💬 回覆樂譜求助（'+head+'）：'+snippet).slice(0,500);
            const notifyMsg={from:user.uid,text:notifyText,sentAt:api.serverTimestamp()};
            if(meta.thread.type==='group')notifyMsg.name=senderName;
            await api.addDoc(meta.thread.collection,notifyMsg);
            notified=true;
          }catch{}
        }
        if(dialog.open){
          input.value='';
          status.textContent=notified?'已送出回覆，並已通知聊天室。':'已送出回覆。';
        }
      }catch{status.textContent='回覆未送出。請確認這則求助仍在聊天室內。';}
      finally{button.disabled=false;}
    };
    dialog.addEventListener('close',()=>stop?.(),{once:true});
  }

  async function findSentScoreQuestions(question){
    if(!user?.emailVerified||!api)throw fail('請先登入已驗證的帳號。');
    const uid=user.uid, epoch=authEpoch;
    const prefix=formatScoreQuestionHeader(question)+'\n問題：';
    const historical=[[
      '小節求助 · '+question.name,question.bars,question.text
    ].filter(Boolean).join('\n'),prefix+question.text].map(text=>text.slice(0,500));
    const results=await Promise.allSettled(chatThreads().map(async thread=>{
      const matches=api.query(thread.collection,api.where('from','==',uid),api.limit(100));
      const snapshot=await api.getDocs(matches);
      return snapshot.docs.flatMap(doc=>{
        const data=doc.data();
        return !data.recalledAt&&data.attachment?.kind==='pdf'&&data.attachment.name===question.attachment.name&&
          historical.includes(data.text)?[{key:thread.key,messageId:doc.id}]:[];
      });
    }));
    if(epoch!==authEpoch)throw fail('帳號已切換，請重新搜尋。');
    return results.flatMap(result=>result.status==='fulfilled'?result.value:[]);
  }

  async function loadScoreQuestionReplies(shares){
    if(!user?.emailVerified||!api)throw fail('請先登入已驗證的帳號。');
    const uid=user.uid, epoch=authEpoch;
    const results=await Promise.allSettled(shares.map(async ({key,messageId})=>{
      const collection=key.startsWith('group:')?groupMessages(key.slice(6)):friendMessages(key);
      const snapshot=await api.getDocs(scoreReplyQuery(api.doc(collection,messageId)));
      return snapshot.docs.map(doc=>{
        const data=doc.data();
        return {
          id:key+'/'+messageId+'/'+doc.id,
          from:data.from||'',
          name:data.name||'好友',
          text:data.text||'',
          sentAt:data.sentAt?.toMillis?.()||0,
          chatKey:key,
          messageId
        };
      }).filter(reply=>reply.from!==uid);
    }));
    if(epoch!==authEpoch)throw fail('帳號已切換，請重新載入回覆。');
    if(results.every(result=>result.status==='rejected'))throw fail('無法載入回覆，請確認求助訊息和聊天室仍可使用。');
    return {
      replies:results.flatMap(result=>result.status==='fulfilled'?result.value:[])
        .sort((a,b)=>(Number(a.sentAt)||0)-(Number(b.sentAt)||0)),
      incomplete:results.some(result=>result.status==='rejected')
    };
  }

  async function renderChatPdf(dialog,preview,status,bytes,initialPage=1,opts={}){
    dialog.classList.add('chat-pdf-dialog');
    status.textContent='正在載入 PDF 預覽…';
    let task, rendering;
    dialog.addEventListener('close',()=>{
      rendering?.cancel();
      if(task)void task.destroy().catch(()=>{});
    },{once:true});
    const svgIcon=(path,size=15)=>'<svg viewBox="0 0 24 24" width="'+size+'" height="'+size+'" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+path+'</svg>';
    const prevSvg=svgIcon('<polyline points="15 18 9 12 15 6"/>');
    const nextSvg=svgIcon('<polyline points="9 18 15 12 9 6"/>');
    const minusSvg=svgIcon('<line x1="5" y1="12" x2="19" y2="12"/>');
    const plusSvg=svgIcon('<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>');
    try{
      const pdfjs=await import(pdfJsBase+'legacy/build/pdf.mjs');
      if(!dialog.open)return;
      pdfjs.GlobalWorkerOptions.workerSrc=pdfJsBase+'legacy/build/pdf.worker.mjs';
      task=pdfjs.getDocument({
        data:new Uint8Array(bytes),isEvalSupported:false,
        cMapUrl:pdfJsBase+'cmaps/',cMapPacked:true,standardFontDataUrl:pdfJsBase+'standard_fonts/'
      });
      const pdf=await task.promise;
      if(!dialog.open)return;
      const downloadHtml=opts.downloadUrl
        ?'<span class="chat-pdf-sep" aria-hidden="true"></span><a class="chat-pdf-icon-btn chat-pdf-download-link" href="'+safe(opts.downloadUrl)+'" download="'+safe(opts.downloadName||'score.pdf')+'" title="下載 PDF" aria-label="下載 PDF">'+chatIcons.download+'</a>'
        :'';
      preview.innerHTML='<div class="chat-pdf-pages">'+
        '<div class="chat-pdf-page-ctrl" data-page-ctrl><button type="button" class="chat-pdf-icon-btn" data-prev aria-label="上一頁" title="上一頁">'+prevSvg+'</button>'+
        '<output aria-live="polite"></output><button type="button" class="chat-pdf-icon-btn" data-next aria-label="下一頁" title="下一頁">'+nextSvg+'</button></div>'+
        '<span class="chat-pdf-sep" data-page-sep aria-hidden="true"></span>'+
        '<div class="chat-pdf-zoom-ctrl" role="group" aria-label="縮放"><button type="button" class="chat-pdf-icon-btn" data-zoom-out aria-label="縮小" title="縮小">'+minusSvg+'</button>'+
        '<button type="button" class="chat-pdf-zoom-pill" data-zoom-reset title="重設為 100%">100%</button>'+
        '<button type="button" class="chat-pdf-icon-btn" data-zoom-in aria-label="放大" title="放大">'+plusSvg+'</button></div>'+downloadHtml+'</div>'+
        '<div class="chat-pdf-sheet"><canvas role="img" aria-label="PDF 樂譜"></canvas></div>';
      const canvas=preview.querySelector('canvas'), output=preview.querySelector('output');
      const sheetWrap=preview.querySelector('.chat-pdf-sheet');
      const pageCtrl=preview.querySelector('[data-page-ctrl]'), pageSep=preview.querySelector('[data-page-sep]');
      const prev=preview.querySelector('[data-prev]'), next=preview.querySelector('[data-next]');
      const zoomOut=preview.querySelector('[data-zoom-out]'), zoomIn=preview.querySelector('[data-zoom-in]'), zoomReset=preview.querySelector('[data-zoom-reset]');
      const singlePage=pdf.numPages<=1;
      if(pageCtrl)pageCtrl.hidden=singlePage;
      if(pageSep)pageSep.hidden=singlePage;
      const startPage=Math.min(pdf.numPages,Math.max(1,Number(initialPage)||1));
      let page=startPage, zoom=1;
      const applyZoom=()=>{
        zoom=Math.min(2,Math.max(0.75,Math.round(zoom*4)/4));
        if(Math.abs(zoom-1)<0.001){
          canvas.style.width='100%';
        }else{
          const baseW=Math.max(240,sheetWrap.clientWidth||620);
          canvas.style.width=Math.round(baseW*zoom)+'px';
        }
        zoomReset.textContent=Math.round(zoom*100)+'%';
        zoomOut.disabled=zoom<=0.75;
        zoomIn.disabled=zoom>=2;
      };
      const draw=async number=>{
        prev.disabled=next.disabled=true;
        status.textContent='正在呈現樂譜…';
        try{
          const sheet=await pdf.getPage(number);
          if(!dialog.open)return;
          const original=sheet.getViewport({scale:1});
          const viewport=sheet.getViewport({scale:1500/Math.max(original.width,original.height)});
          canvas.width=Math.ceil(viewport.width);
          canvas.height=Math.ceil(viewport.height);
          rendering=sheet.render({canvasContext:canvas.getContext('2d'),viewport});
          await rendering.promise;
          if(!dialog.open)return;
          page=number;
          output.textContent=page+' / '+pdf.numPages;
          canvas.setAttribute('aria-label','PDF 樂譜第 '+page+' 頁');
          status.textContent='';
          sheetWrap.scrollTop=0;
          applyZoom();
        }catch{
          if(dialog.open)status.textContent='無法呈現這一頁，請重新開啟預覽。';
        }finally{
          if(dialog.open){prev.disabled=page<=1;next.disabled=page>=pdf.numPages;}
        }
      };
      prev.onclick=()=>{if(page>1)void draw(page-1);};
      next.onclick=()=>{if(page<pdf.numPages)void draw(page+1);};
      zoomOut.onclick=()=>{zoom-=0.25;applyZoom();};
      zoomIn.onclick=()=>{zoom+=0.25;applyZoom();};
      zoomReset.onclick=()=>{zoom=1;applyZoom();};
      const jumpBtn=dialog.querySelector('[data-jump-asked-page]');
      if(jumpBtn)jumpBtn.onclick=()=>{void draw(startPage);};
      await draw(startPage);
    }catch{
      if(dialog.open)status.textContent='無法開啟 PDF 預覽，請確認網路後重試。';
    }
  }

  function linkifyChatText(raw){
    const text=String(raw||'');
    const urlRe=/https?:\/\/[^\s<>"'`]+/gi;
    let out='', last=0, m;
    while((m=urlRe.exec(text))!==null){
      if(m.index>last)out+=safe(text.slice(last,m.index));
      let url=m[0], trail='';
      while(url.length>8&&/[.,!?;:)\]}）)」』】、。，！？]$/.test(url)){
        trail=url.slice(-1)+trail;
        url=url.slice(0,-1);
      }
      out+='<a class="chat-link" href="'+safe(url)+'" target="_blank" rel="noopener noreferrer">'+safe(url)+'</a>'+safe(trail);
      last=m.index+m[0].length;
    }
    if(last<text.length)out+=safe(text.slice(last));
    return out;
  }

  function extractChatGoalMeta(text,threadTitle){
    const raw=String(text||'').trim();
    if(!raw)return null;
    if(/^(?:求助搭子|小節求助)\s*·/.test(raw)){
      const parsed=parseScoreHelpContext(raw,'');
      const goalText=(parsed.question||raw).trim();
      return {
        goalName:(parsed.title||threadTitle||'練習筆記').slice(0,120),
        goalBars:[parsed.page?'第 '+parsed.page+' 頁':'',parsed.measures||''].filter(Boolean).join(' · '),
        goalText
      };
    }
    const replyMatch=raw.match(/^💬\s*回覆樂譜求助（([^）]+)）：([\s\S]+)$/);
    if(replyMatch){
      const parts=replyMatch[1].split(/\s*·\s*/);
      return {
        goalName:(parts[0]||threadTitle||'練習目標').slice(0,120),
        goalBars:parts.slice(1).join(' · '),
        goalText:replyMatch[2].trim()
      };
    }
    return {
      goalName:(threadTitle||'聊天練琴建議').slice(0,120),
      goalBars:'',
      goalText:raw
    };
  }

  function syncChatHubThread(){
    if(!isChatHubMounted())return;
    const host=select('chat-hub-thread');
    if(!host)return;
    const all=chatThreads();
    if(chatSelectedKey&&!all.some(t=>t.key===chatSelectedKey)){
      chatSelectedKey='';
      chatMobileThread=false;
    }
    const thread=all.find(t=>t.key===chatSelectedKey);
    syncChatHubBackButton();
    if(!thread){
      stopChatHubThread();
      drawChatHubList();
      host.innerHTML='<div class="chat-thread-placeholder"><h2>開始聊天</h2><p>從左側選擇好友或群組對話，就能直接查看與傳送訊息。</p>'+
        (all.length?'':'<button type="button" class="primary" data-a="go:7">前往加入好友</button>')+'</div>';
      return;
    }
    if(chatThreadKey===thread.key&&select('chat-hub-form'))return;
    stopChatHubThread();
    chatThreadKey=thread.key;
    removeChatToast(thread.key);
    const uid=user.uid, epoch=authEpoch, threadEpoch=++chatThreadEpoch;
    const avatar=thread.type==='group'?groupAvatarHtml(thread.title,thread.avatar):
      '<span class="chat-avatar-wrap">'+avatarHtml(thread.avatar,thread.title)+(thread.active?'<i class="chat-online-dot" title="練習中" aria-label="練習中"></i>':'')+'</span>';
    const title=thread.type==='group'
      ?'<button type="button" id="chat-hub-group-options" aria-haspopup="dialog"><span id="chat-thread-title">'+safe(thread.title)+'</span><span aria-hidden="true">⌄</span></button>'
      :'<span id="chat-thread-title">'+safe(thread.title)+'</span>';
    host.innerHTML='<header class="chat-thread-header">'+
      '<button type="button" id="chat-thread-back-btn" class="chat-back-btn chat-thread-back-btn" aria-label="返回對話列表" title="返回對話列表">←</button>'+
      '<div class="chat-thread-identity"><span id="chat-thread-avatar">'+avatar+'</span><div class="chat-thread-meta"><h2>'+title+'</h2><small id="chat-thread-sub">'+(thread.active?presenceHtml(thread.subtitle):safe(thread.subtitle))+'</small></div></div>'+
      (thread.type==='group'?'':'<div class="chat-thread-actions"><button type="button" id="chat-hub-profile">個人資料</button></div>')+'</header>'+
      '<div class="chat-messages-wrap"><div id="chat-hub-messages" class="chat-hub-messages" role="log" aria-label="聊天訊息"><p class="chat-loading">正在載入訊息…</p></div>'+
      '<button type="button" id="chat-jump-bottom" class="chat-jump-bottom" hidden>'+chatIcons.down+'<span data-jump-label>回到最新</span></button></div>'+
      '<form id="chat-hub-form" class="chat-hub-composer">'+
        '<div class="chat-reply-draft" data-reply-draft hidden><div><strong data-reply-author></strong><span data-reply-summary></span></div><button type="button" aria-label="取消回覆" data-cancel-reply>×</button></div>'+
        '<div class="chat-composer-row"><textarea id="chat-hub-input" rows="1" maxlength="500" placeholder="訊息…" aria-label="輸入訊息" required></textarea>'+
        chatEmojiPicker()+chatVoiceControls()+'<button type="button" data-chat-photo aria-label="上傳照片" title="上傳照片">'+chatIcons.image+'</button>'+
        '<input type="file" data-chat-photo-file accept="image/*" hidden>'+
        '<button class="primary chat-send-btn" type="submit" aria-label="送出" title="送出">'+chatIcons.send+'</button></div>'+
        '<small id="chat-char-count" class="chat-char-count" hidden></small>'+
        '<p class="chat-recording-clock" data-recording-clock hidden></p>'+
        '<div class="chat-voice-preview" data-voice-preview hidden>'+chatVoicePlayer('preview','錄音預覽')+
        '<button type="button" data-voice-clear>捨棄錄音</button><button class="primary" type="button" data-voice-send>傳送語音</button></div>'+
        '<p id="chat-hub-send-status" role="status"></p></form>'+
        '<dialog class="chat-message-actions" id="chat-message-actions" aria-labelledby="chat-message-actions-title">'+
        '<div class="chat-action-heading"><h3 id="chat-message-actions-title">訊息選項</h3>'+
        '<button type="button" data-dismiss-recall aria-label="關閉訊息選項">'+chatIcons.close+'</button></div>'+
        '<div class="chat-action-list">'+
        '<button type="button" data-reply-msg>'+chatIcons.reply+'<span>回覆</span></button>'+
        '<button type="button" data-copy-msg>'+chatIcons.copy+'<span>複製文字</span></button>'+
        '<button type="button" data-goal-msg>'+chatIcons.goal+'<span>加入練習目標</span></button>'+
        '<button type="button" data-confirm-recall>'+chatIcons.recall+'<span>收回這則訊息</span></button>'+
        '</div><p role="status"></p></dialog>';
    const threadBackBtn=select('chat-thread-back-btn');
    if(threadBackBtn)threadBackBtn.onclick=handleChatHubBack;
    const input=select('chat-hub-input'), status=select('chat-hub-send-status'), form=select('chat-hub-form');
    const replyDraft=form.querySelector('[data-reply-draft]');
    let replyTo='';
    function replyAuthor(message){
      if(!message)return '';
      if(message.from===uid)return '自己';
      return thread.nameFor(message);
    }
    function setReply(id,author='',summary=''){
      replyTo=id;
      replyDraft.hidden=!id;
      replyDraft.querySelector('[data-reply-author]').textContent=id?'回覆給 '+author:'';
      replyDraft.querySelector('[data-reply-summary]').textContent=summary;
    }
    replyDraft.querySelector('[data-cancel-reply]').onclick=()=>{setReply('');input.focus();};
    const charCount=select('chat-char-count');
    const syncCharCount=()=>{
      if(!charCount)return;
      const len=input.value.length;
      if(len<420){charCount.hidden=true;charCount.textContent='';return;}
      charCount.hidden=false;
      charCount.classList.toggle('is-near-limit',len>=480);
      charCount.textContent=len+' / '+input.maxLength;
    };
    const stopEmojiOutside=bindChatEmojiPicker(form,input,status);
    const sendMessage=fields=>{
      if(epoch!==authEpoch||threadEpoch!==chatThreadEpoch)throw Error('Conversation changed');
      const msg={from:uid,...fields,sentAt:api.serverTimestamp()};
      if(thread.type==='group')msg.name=socialProfile?.name||profile.name;
      return api.addDoc(thread.collection,msg);
    };
    const attachments=new Map();
    const messageMetaMap=new Map();
    const messageBox=select('chat-hub-messages');
    const jumpBtn=select('chat-jump-bottom'), jumpLabel=jumpBtn?.querySelector('[data-jump-label]');
    const voicePlayer=bindChatVoicePlayer(host,status);
    const stopVoice=bindChatVoice(form,status,sendMessage,voicePlayer,async recording=>{
      try{
        await sendChatAttachment(thread,'audio',recording,chatAudioNameFromMime(recording.type),'語音訊息',epoch);
      }catch(error){
        if(error?.code!=='permission-denied')throw error;
        const data=await readChatAttachmentPart(recording);
        if(epoch!==authEpoch||threadEpoch!==chatThreadEpoch)return;
        await sendMessage({text:'語音訊息',audio:data,audioMime:recording.type});
      }
    });
    const actionsDialog=select('chat-message-actions');
    const msgActions=bindChatMessageActions(
      messageBox,
      actionsDialog,
      id=>{
        const item=messageMetaMap.get(id);
        if(!item)return null;
        const chatGoalId='chat:'+thread.key+':'+id;
        return {
          copyText:item.copyText,
          goalText:item.goal?.goalText||'',
          goalAdopted:Boolean(item.goal?.goalText&&d.tasks.some(t=>t.chatGoalId===chatGoalId&&!t.deleted)),
          canRecall:item.canRecall,canReply:Boolean(item.replySummary)
        };
      },
      {
        reply(id){
          const item=messageMetaMap.get(id);
          if(!item?.replySummary||threadEpoch!==chatThreadEpoch)return;
          setReply(id,item.replyAuthor,item.replySummary);
          input.focus();
        },
        async copy(id){
          const text=messageMetaMap.get(id)?.copyText;
          if(!text)return false;
          try{await navigator.clipboard.writeText(text);return true;}
          catch{
            try{
              const ta=document.createElement('textarea');
              ta.value=text;ta.style.position='fixed';ta.style.opacity='0';
              document.body.append(ta);ta.select();
              const ok=document.execCommand('copy');
              ta.remove();
              return ok;
            }catch{return false;}
          }
        },
        addGoal(id){
          const item=messageMetaMap.get(id);
          if(!item?.goal?.goalText||typeof storePracticeChanges!=='function')return false;
          const chatGoalId='chat:'+thread.key+':'+id;
          if(d.tasks.some(t=>t.chatGoalId===chatGoalId&&!t.deleted))return true;
          return storePracticeChanges({tasks:[...d.tasks,{
            name:item.goal.goalName,
            bars:item.goal.goalBars||'',
            goal:item.goal.goalText.slice(0,240),
            method:'',
            bpm:60,
            done:false,
            chatGoalId
          }]});
        },
        async recall(id){
          if(epoch!==authEpoch||threadEpoch!==chatThreadEpoch)return;
          const message=api.doc(thread.collection,id);
          const updates={text:'已收回訊息',recalledAt:api.serverTimestamp(),
            audio:api.deleteField(),audioMime:api.deleteField(),attachment:api.deleteField()};
          const attachmentInfo=attachments.get(id);
          const attachment=attachmentInfo?.file;
          void chatMediaCacheDelete(message.path);
          if(!attachment||attachmentInfo.cleared){await api.updateDoc(message,updates);return;}
          const batch=api.writeBatch(api.db);
          batch.update(message,updates);
          for(let i=0;i<attachment.count;i++)batch.delete(api.doc(message,'parts',String(i)));
          await batch.commit();
        }
      }
    );

    let liveDocs=[], olderDocs=[], hasMoreOlder=false, loadingOlder=false, liveInitialized=false, lastLiveId='';
    const mergeDescendingDocs=()=>{
      const seen=new Set(), merged=[];
      for(const doc of liveDocs){
        if(!seen.has(doc.id)){seen.add(doc.id);merged.push(doc);}
      }
      for(const doc of olderDocs){
        if(!seen.has(doc.id)){seen.add(doc.id);merged.push(doc);}
      }
      return merged;
    };
    const syncJumpPill=(forceVisible=false)=>{
      if(!jumpBtn)return;
      const dist=messageBox.scrollHeight-messageBox.scrollTop-messageBox.clientHeight;
      if(dist<=60){
        jumpBtn.hidden=true;
        jumpBtn.classList.remove('has-new');
        if(jumpLabel)jumpLabel.textContent='回到最新';
      }else if(forceVisible||dist>180){
        jumpBtn.hidden=false;
      }
    };
    if(jumpBtn){
      jumpBtn.onclick=()=>{
        messageBox.scrollTo({top:messageBox.scrollHeight,behavior:'smooth'});
        jumpBtn.hidden=true;
        jumpBtn.classList.remove('has-new');
        if(jumpLabel)jumpLabel.textContent='回到最新';
      };
    }
    messageBox.onscroll=()=>syncJumpPill(false);

    const renderMessages=(scrollMode='auto',newIncoming=false)=>{
      const prevHeight=messageBox.scrollHeight;
      const wasEmpty=messageBox.querySelector('.chat-loading')!==null;
      const nearBottom=wasEmpty||messageBox.scrollHeight-messageBox.scrollTop-messageBox.clientHeight<60;
      const desc=mergeDescendingDocs();
      const docs=desc.slice().reverse();
      const voiceMessages=new Map();
      attachments.clear();
      messageMetaMap.clear();
      if(!docs.length){
        voicePlayer.setMessages(voiceMessages);
        messageBox.innerHTML='<div class="chat-hub-empty"><p>還沒有訊息，傳第一則訊息打聲招呼吧！</p></div>';
        syncJumpPill(false);
        return;
      }
      const olderBar=hasMoreOlder
        ?'<div class="chat-load-older-wrap"><button type="button" class="chat-load-older-btn" data-load-older'+(loadingOlder?' disabled':'')+'>'+(loadingOlder?'正在載入…':'載入更早訊息')+'</button></div>'
        :'';
      let lastDay='';
      const meta=docs.map(item=>{
        const data=item.data();
        const ms=data.sentAt?.toMillis?.()||0;
        const dayLabel=ms?formatDayDivider(ms):'';
        const isNotice=thread.type==='group'&&Boolean(data.joinedMember||data.removedMember);
        const time=ms?new Date(ms).toLocaleTimeString('zh-TW',{hour:'2-digit',minute:'2-digit',hour12:false}):'';
        return {item,data,ms,dayLabel,isNotice,time};
      });
      const byId=new Map(meta.map(({item,data})=>[item.id,data]));
      const replySummary=data=>{
        if(!data)return '較早的訊息';
        if(data.recalledAt)return '原訊息已收回';
        const text=data.text||({photo:'照片',audio:'語音訊息',pdf:'PDF'}[data.attachment?.kind])||'訊息';
        return String(text).trim().slice(0,140)||'訊息';
      };
      if(replyTo&&byId.get(replyTo)?.recalledAt)setReply('');
      messageBox.innerHTML=olderBar+meta.map((cur,idx)=>{
        const {item,data,ms,dayLabel,isNotice,time}=cur;
        const divider=dayLabel&&dayLabel!==lastDay?(lastDay=dayLabel,'<div class="chat-day-divider"><span>'+safe(dayLabel)+'</span></div>'):'';
        if(isNotice){
          const member=data.joinedMember||data.removedMember;
          const label=member===uid?'你':(friends.get(member)?.social?.name||friends.get(member)?.name||
            (data.removedMember?'一位成員':'新成員'));
          const action=data.removedMember?'已被移出群組':'已加入群組';
          return divider+'<p class="chat-group-join-notice">'+safe(label+action)+'</p>';
        }
        const prev=idx>0?meta[idx-1]:null;
        const next=idx<meta.length-1?meta[idx+1]:null;
        const samePrev=Boolean(prev&&!prev.isNotice&&!divider&&prev.data.from===data.from&&(!ms||!prev.ms||Math.abs(ms-prev.ms)<=180000));
        const sameNext=Boolean(next&&!next.isNotice&&(!next.dayLabel||next.dayLabel===dayLabel)&&next.data.from===data.from&&(!ms||!next.ms||Math.abs(next.ms-ms)<=180000));
        const hideTime=sameNext&&Boolean(time&&next.time===time);
        const mine=data.from===uid;
        const senderName=thread.nameFor(data);
        const sender=!mine&&!samePrev&&thread.type==='group'?'<small class="chat-bubble-sender">'+safe(senderName)+'</small>':'';
        const groupAvatar=(!mine&&thread.type==='group')
          ?('<span class="chat-msg-avatar">'+(samePrev?'':avatarHtml(friends.get(data.from)?.social?.avatar||'',senderName))+'</span>')
          :'';
        const rawAttachment=!data.recalledAt&&chatAttachmentValid(data.attachment)?data.attachment:null;
        const audioAttachment=rawAttachment?.kind==='audio'?rawAttachment:null;
        const attachment=rawAttachment&&rawAttachment.kind!=='audio'?rawAttachment:null;
        const voice=chatVoiceSource(data);
        const voiceExp=audioAttachment||voice?chatAttachmentExpiryInfo(data):null;
        const clearedVoice=Boolean(!data.recalledAt&&data.attachmentClearedAt&&(audioAttachment||voice||data.text==='語音訊息'));
        const voiceExpired=Boolean(voiceExp?.expired||clearedVoice);
        if(audioAttachment){
          const cleared=Boolean(data.attachmentClearedAt);
          attachments.set(item.id,{file:audioAttachment,text:data.text||'',from:data.from||'',expired:voiceExp.expired,cleared,sentMs:ms});
          if(voiceExp.expired){
            if(!cleared)void cleanupExpiredChatAttachment(thread.collection,item.id,audioAttachment);
          }else{
            const msgRef=api.doc(thread.collection,item.id);
            voiceMessages.set(item.id,{load:()=>loadChatAttachmentBlob(msgRef,audioAttachment,ms)});
          }
        }else if(voice){
          if(voiceExp.expired){
            void cleanupExpiredInlineVoice(thread.collection,item.id);
          }else{
            voiceMessages.set(item.id,voice);
          }
        }
        const isVoiceMessage=Boolean(audioAttachment||voice||clearedVoice);
        const rawCopyText=(!data.recalledAt&&!isVoiceMessage&&attachment?.kind!=='photo'&&typeof data.text==='string')?data.text.trim():'';
        const goal=rawCopyText?extractChatGoalMeta(rawCopyText,thread.title):null;
        const canRecall=mine&&!data.recalledAt;
        const canReply=!data.recalledAt;
        if(canReply||canRecall)messageMetaMap.set(item.id,{
          copyText:rawCopyText,goal,canRecall,
          replyAuthor:replyAuthor(data),replySummary:canReply?replySummary(data):''
        });
        const body=data.recalledAt?'<p class="chat-recalled">已收回訊息</p>':
          isVoiceMessage?(voiceExpired?'<div class="chat-attachment-expired"><span>🎤 語音訊息已過期（超過 '+CHAT_ATTACHMENT_TTL_DAYS+' 天已清除）</span></div>':chatVoicePlayer(item.id)):
          '<p>'+linkifyChatText(data.text)+'</p>';
        let attachmentButton='';
        let hidePhotoText=false;
        if(attachment){
          const exp=chatAttachmentExpiryInfo(data);
          const cleared=Boolean(data.attachmentClearedAt);
          attachments.set(item.id,{file:attachment,text:data.text||'',from:data.from||'',expired:exp.expired,cleared,sentMs:ms});
          if(exp.expired){
            if(!cleared)void cleanupExpiredChatAttachment(thread.collection,item.id,attachment);
            if(attachment.kind==='photo'){
              hidePhotoText=true;
              attachmentButton='<div class="chat-attachment-expired"><span>🖼 照片已過期（超過 '+CHAT_ATTACHMENT_TTL_DAYS+' 天已清除）</span><small>'+safe(attachment.name)+'</small></div>';
            }else{
              attachmentButton='<div class="chat-attachment-expired"><span>📄 PDF 已過期（超過 '+CHAT_ATTACHMENT_TTL_DAYS+' 天已清除）</span><small>'+safe(attachment.name)+'</small><button type="button" class="chat-expired-replies-btn" data-chat-expired-replies="'+safe(item.id)+'">查看好友回覆</button></div>';
            }
          }else{
            hidePhotoText=attachment.kind==='photo';
            const ttlNote=exp.remainingDays<=1?'即將到期':'剩 '+exp.remainingDays+' 天';
            attachmentButton='<button type="button" class="chat-attachment" data-chat-attachment="'+safe(item.id)+'">'+
              (attachment.kind==='photo'?'🖼 查看照片':'📄 預覽 PDF 與回覆')+'<small>'+safe(attachment.name)+' · '+ttlNote+'</small></button>';
          }
        }
        const actionable=(canReply||canRecall)?' tabindex="0" aria-haspopup="dialog" data-message-actions="'+safe(item.id)+'"':'';
        const moreBtn=(canReply||canRecall)?'<button type="button" class="chat-msg-more-btn" data-msg-more="'+safe(item.id)+'" aria-label="訊息選項" title="訊息選項">'+chatIcons.more+'</button>':'';
        const rowCls='chat-bubble-row'+(mine?' mine':'')+(samePrev?' is-cont':'')+(sameNext?' has-next':'');
        const original=byId.get(data.replyTo);
        const author=replyAuthor(original);
        const quote=!data.recalledAt&&data.replyTo?'<blockquote class="chat-reply-quote">'+
          (author?'<strong>回覆給 '+safe(author)+'</strong>':'')+
          '<span>'+safe(replySummary(original))+'</span></blockquote>':'';
        return divider+'<article class="'+rowCls+'">'+groupAvatar+
          (mine?moreBtn:'')+
          '<div class="chat-bubble"'+actionable+'>'+sender+
          quote+
          (hidePhotoText?'':body)+attachmentButton+
          (hideTime?'':'<div class="chat-bubble-footer"><time class="chat-bubble-time">'+safe(time)+'</time></div>')+
          '</div>'+(!mine?moreBtn:'')+'</article>';
      }).join('');
      voicePlayer.setMessages(voiceMessages);
      if(scrollMode==='preserve'){
        messageBox.scrollTop+=messageBox.scrollHeight-prevHeight;
        syncJumpPill(false);
        return;
      }
      const latest=thread.type==='group'?liveDocs.find(doc=>!isGroupMemberNotice(doc)):liveDocs[0];
      if(nearBottom||latest?.data().from===uid){
        messageBox.scrollTop=messageBox.scrollHeight;
        syncJumpPill(false);
      }else if(newIncoming&&jumpBtn){
        jumpBtn.classList.add('has-new');
        if(jumpLabel)jumpLabel.textContent='有新訊息';
        syncJumpPill(true);
      }else{
        syncJumpPill(false);
      }
    };

    const loadOlderMessages=async()=>{
      if(loadingOlder||!hasMoreOlder||epoch!==authEpoch||threadEpoch!==chatThreadEpoch)return;
      const desc=mergeDescendingDocs();
      const oldest=desc[desc.length-1];
      if(!oldest){hasMoreOlder=false;return;}
      loadingOlder=true;
      const btn=messageBox.querySelector('[data-load-older]');
      if(btn){btn.disabled=true;btn.textContent='正在載入…';}
      try{
        const snap=await api.getDocs(api.query(thread.collection,api.orderBy('sentAt','desc'),api.startAfter(oldest),api.limit(60)));
        if(epoch!==authEpoch||threadEpoch!==chatThreadEpoch)return;
        olderDocs=olderDocs.concat(snap.docs);
        hasMoreOlder=snap.docs.length>=60;
        loadingOlder=false;
        renderMessages('preserve');
      }catch{
        loadingOlder=false;
        if(btn){btn.disabled=false;btn.textContent='載入更早訊息';}
      }
    };

    messageBox.addEventListener('click',event=>{
      if(event.target.closest('[data-load-older]')){
        void loadOlderMessages();
        return;
      }
      const moreBtn=event.target.closest('[data-msg-more]');
      if(moreBtn){
        const bubble=moreBtn.closest('.chat-bubble-row')?.querySelector('[data-message-actions]');
        if(bubble)msgActions.openByTarget(bubble);
        return;
      }
      const replyId=event.target.closest('[data-chat-expired-replies]')?.dataset.chatExpiredReplies;
      if(replyId){
        const item=attachments.get(replyId);
        if(item?.file?.kind==='pdf')openExpiredPdfReplies(api.doc(thread.collection,replyId),item.file,{text:item.text,from:item.from,thread,sentMs:item.sentMs});
        return;
      }
      const id=event.target.closest('[data-chat-attachment]')?.dataset.chatAttachment;
      const item=attachments.get(id);
      if(item){
        if(item.expired){
          if(item.file?.kind==='pdf')openExpiredPdfReplies(api.doc(thread.collection,id),item.file,{text:item.text,from:item.from,thread,sentMs:item.sentMs});
          return;
        }
        void viewChatAttachment(api.doc(thread.collection,id),item.file,{text:item.text,from:item.from,thread,sentMs:item.sentMs});
      }
    });
    const photoButton=form.querySelector('[data-chat-photo]'), photoInput=form.querySelector('[data-chat-photo-file]');
    photoButton.onclick=()=>photoInput.click();
    photoInput.onchange=async()=>{
      const file=photoInput.files[0];
      photoInput.value='';
      if(!file||!window.confirm('要把這張照片傳到「'+thread.title+'」嗎？（照片將於 '+CHAT_ATTACHMENT_TTL_DAYS+' 天後自動清除）'))return;
      photoButton.disabled=true;
      status.textContent='正在傳送照片…';
      try{
        const photo=await makeChatPhoto(file);
        if(threadEpoch!==chatThreadEpoch)return;
        await sendChatAttachment(thread,'photo',photo,file.name.replace(/\.[^.]+$/,'')+'.jpg','照片',epoch);
        status.textContent='';
      }catch(error){status.textContent=error.messageZh||'無法傳送照片，請換一張或稍後再試。';}
      finally{photoButton.disabled=false;}
    };
    cleanupChatThreadControls=()=>{voicePlayer.cleanup();stopVoice();stopEmojiOutside();msgActions.cancel();if(actionsDialog.open)actionsDialog.close();};
    const resizeInput=()=>{
      if(!input.value){input.style.height='';input.style.overflowY='hidden';return;}
      const minH=parseFloat(getComputedStyle(input).minHeight)||42;
      input.style.height=minH+'px';
      const borderY=input.offsetHeight-input.clientHeight;
      const next=Math.min(Math.max(minH,input.scrollHeight+borderY),120);
      input.style.height=next+'px';
      input.style.overflowY=input.scrollHeight+borderY>120?'auto':'hidden';
    };
    input.value=chatDrafts.get(thread.key)||'';
    resizeInput();
    syncCharCount();
    input.oninput=()=>{
      if(input.value)chatDrafts.set(thread.key,input.value);
      else chatDrafts.delete(thread.key);
      saveChatDrafts();
      resizeInput();
      syncCharCount();
    };
    const profileButton=select('chat-hub-profile');
    if(profileButton)profileButton.onclick=()=>openFriendProfile(invites.get(thread.key));
    const groupOptions=select('chat-hub-group-options');
    const openGroupOptions=()=>{
      if(threadEpoch!==chatThreadEpoch)return;
      const group=groups.get(thread.group.id);
      if(!group?.members.includes(user?.uid))return;
      const dialog=openChatDetails(group.name,
        '<div class="chat-group-options"><button type="button" data-group-members>成員</button>'+
        '<button type="button" data-group-edit>編輯群組</button>'+
        '<button type="button" data-group-leave>退出群組</button></div>');
      dialog.querySelector('[data-group-members]').onclick=()=>openGroupMembers(group.id,openGroupOptions);
      dialog.querySelector('[data-group-edit]').onclick=()=>{
        const current=groups.get(group.id);
        if(!current?.members.includes(user?.uid))return;
        dialog.close();
        openGroupEditor(current,openGroupOptions);
      };
      dialog.querySelector('[data-group-leave]').onclick=()=>{
        if(!window.confirm('確定退出「'+group.name+'」？'))return;
        dialog.close();
        tryAction(()=>api.updateDoc(ref('buddyGroups',group.id),{members:api.arrayRemove(user.uid)}));
      };
    };
    if(groupOptions)groupOptions.onclick=openGroupOptions;
    const query=api.query(thread.collection,api.orderBy('sentAt','desc'),api.limit(60));
    chatThreadStop=api.onSnapshot(query,snapshot=>{
      if(epoch!==authEpoch||threadEpoch!==chatThreadEpoch)return;
      const latest=thread.type==='group'?snapshot.docs.find(doc=>!isGroupMemberNotice(doc)):snapshot.docs[0];
      if(latest&&latest.data().from!==uid&&isViewingThread(thread.key)){
        markThreadRead(thread.key,latest.id);
        if(thread.entry)thread.entry.unread=false;
        drawFriends();drawGroups();drawChatHubList();updateMessageBadge();
      }
      const latestId=latest?.id||'';
      const newIncoming=Boolean(liveInitialized&&latestId&&latestId!==lastLiveId&&latest?.data().from!==uid);
      if(!liveInitialized){
        liveInitialized=true;
        hasMoreOlder=snapshot.docs.length>=60;
      }
      lastLiveId=latestId;
      liveDocs=snapshot.docs.slice();
      renderMessages('auto',newIncoming);
    },()=>{if(status)status.textContent='目前無法載入訊息。';});
    form.onsubmit=async event=>{
      event.preventDefault();
      const text=input.value.trim();
      const submitBtn=form.querySelector('[type=submit]');
      if(!text||epoch!==authEpoch||threadEpoch!==chatThreadEpoch)return;
      status.textContent='';submitBtn.disabled=true;input.readOnly=true;
      try{
        const target=replyTo;
        await sendMessage(target?{text,replyTo:target}:{text});
        if(replyTo===target)setReply('');
        input.value='';chatDrafts.delete(thread.key);saveChatDrafts();resizeInput();syncCharCount();input.focus();
      }catch(error){status.textContent=replyTo&&error?.code==='permission-denied'
        ?'回覆未送出。請確認原訊息仍在，並已啟用新版聊天室權限。'
        :'訊息未送出，請確認你仍有這個聊天室的使用權限。';}
      finally{submitBtn.disabled=false;input.readOnly=false;}
    };
    input.onkeydown=event=>{
      const isCoarse=Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
      if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing&&!isCoarse&&!form.querySelector('[type=submit]').disabled){
        event.preventDefault();
        form.requestSubmit();
      }
    };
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

  function formatPracticeShareText(entry){
    if(Array.isArray(entry)){
      if(!entry.length)return '🎵 今日練習完成！';
      if(entry.length===1)return formatPracticeShareText(entry[0]);
      const totalSec=entry.reduce((sum,item)=>sum+(Number(item?.durationSeconds)||Number(item?.minutes||0)*60),0);
      const totalMin=Math.round(totalSec/60);
      const totalLabel=totalMin>0?totalMin+' 分鐘':(totalSec>0?totalSec+' 秒':'完成練習');
      const lines=['🎵 今日練習完成（共 '+entry.length+' 段 · '+totalLabel+'）'];
      entry.forEach(item=>{
        const name=(item?.name||'自由練習').trim();
        const minutes=Number(item?.minutes)||0;
        const secsCount=Number(item?.durationSeconds)||0;
        const duration=minutes>0?minutes+' 分鐘':(secsCount>0?secsCount+' 秒':'已練');
        lines.push('• '+name+'（'+duration+'）');
      });
      const text=lines.join('\n');
      return text.length>500?text.slice(0,499)+'…':text;
    }
    const name=(entry?.name||'自由練習').trim();
    const minutes=Number(entry?.minutes)||0;
    const secsCount=Number(entry?.durationSeconds)||0;
    const duration=minutes>0?minutes+' 分鐘':(secsCount>0?secsCount+' 秒':'完成練習');
    const lines=['🎵 剛練完《'+name+'》（'+duration+'）'];
    if(entry?.improve)lines.push('進步：'+String(entry.improve).trim());
    if(entry?.reflection)lines.push('心得：'+String(entry.reflection).trim());
    if(entry?.next)lines.push('下次從：'+String(entry.next).trim());
    const text=lines.join('\n');
    return text.length>500?text.slice(0,499)+'…':text;
  }

  function openPracticeShare(entry){
    shareDialog?.close();
    const epoch=authEpoch;
    const defaultText=formatPracticeShareText(entry);
    const dialog=document.createElement('dialog');
    shareDialog=dialog;
    dialog.className='cal-editor chat-dialog';
    dialog.setAttribute('aria-labelledby','practice-share-title');
    const threads=user?.emailVerified&&profile?chatThreads():[];
    if(!user?.emailVerified){
      dialog.innerHTML='<form><div class="row"><h2 id="practice-share-title">練習已儲存</h2><button type="button" data-close>關閉</button></div>'+
        '<p>登入並驗證帳號後，就能把練習打卡直接分享到好友或群組聊天室。</p>'+
        '<label for="practice-share-text">打卡文字</label><textarea id="practice-share-text" rows="4" readonly>'+safe(defaultText)+'</textarea>'+
        '<p role="status"></p><div class="buddy-buttons"><button type="button" data-copy>複製文字</button><button type="button" class="primary" data-go="10">前往我的帳號</button></div></form>';
    }else if(!profile||!threads.length){
      dialog.innerHTML='<form><div class="row"><h2 id="practice-share-title">練習已儲存</h2><button type="button" data-close>關閉</button></div>'+
        '<p>'+(profile?'目前還沒有已加入的好友或群組。先到「練習搭子」加入好友，就能直接分享到聊天室。':'先建立自己的 ID 並加入好友，就能把練習打卡直接分享到聊天室。')+'</p>'+
        '<label for="practice-share-text">打卡文字</label><textarea id="practice-share-text" rows="4" readonly>'+safe(defaultText)+'</textarea>'+
        '<p role="status"></p><div class="buddy-buttons"><button type="button" data-copy>複製文字</button><button type="button" class="primary" data-go="7">前往練習搭子</button></div></form>';
    }else{
      dialog.innerHTML='<form><div class="row"><h2 id="practice-share-title">分享練習給好友</h2><button type="button" data-close>略過</button></div>'+
        '<p><small>練習紀錄已儲存。勾選要傳送的好友或群組聊天室：</small></p>'+
        '<fieldset class="share-targets"><legend>選擇聊天室（可複選）</legend><div class="share-target-list">'+
        threads.map(t=>'<label class="chat-member share-target-row"><input type="checkbox" name="target" value="'+safe(t.key)+'"><span>'+safe(t.title)+'</span>'+
          (t.type==='group'?'<span class="chat-type-pill">群組</span>':'')+'</label>').join('')+
        '</div></fieldset>'+
        '<label for="practice-share-text">分享訊息（可自由編輯）</label>'+
        '<textarea id="practice-share-text" rows="4" maxlength="500" required>'+safe(defaultText)+'</textarea>'+
        '<div class="row share-meta-row"><small id="practice-share-count">'+defaultText.length+' / 500</small><button type="button" data-copy>複製文字</button></div>'+
        '<p role="status"></p><div class="row"><button type="button" data-close>取消</button><button type="submit" class="primary">分享到聊天室</button></div></form>';
    }
    const form=dialog.querySelector('form');
    const status=form.querySelector('[role=status]');
    const textArea=form.querySelector('#practice-share-text');
    const countEl=form.querySelector('#practice-share-count');
    if(textArea&&countEl)textArea.oninput=()=>{countEl.textContent=textArea.value.length+' / 500';};
    form.querySelectorAll('[data-close]').forEach(btn=>{btn.onclick=()=>dialog.close();});
    const copyBtn=form.querySelector('[data-copy]');
    if(copyBtn)copyBtn.onclick=async()=>{
      try{
        await navigator.clipboard.writeText(textArea?.value||defaultText);
        if(status)status.textContent='已複製打卡文字。';
      }catch{
        if(status)status.textContent='無法自動複製，請手動選取文字複製。';
      }
    };
    const goBtn=form.querySelector('[data-go]');
    if(goBtn)goBtn.onclick=()=>{
      const next=Number(goBtn.dataset.go);
      dialog.close();
      page=next;render();$('#studio-main')?.focus({preventScroll:true});window.scrollTo(0,0);
    };
    if(threads.length){
      form.onsubmit=async event=>{
        event.preventDefault();
        const selectedKeys=[...new FormData(form).getAll('target')];
        const text=(textArea?.value||'').trim();
        const submitBtn=form.querySelector('[type=submit]');
        if(!selectedKeys.length){status.textContent='請至少勾選一位好友或一個群組。';return;}
        if(!text){status.textContent='請輸入要分享的訊息內容。';return;}
        if(epoch!==authEpoch)return;
        const currentMap=new Map(chatThreads().map(t=>[t.key,t]));
        const targets=selectedKeys.map(key=>currentMap.get(key)).filter(Boolean);
        if(!targets.length){status.textContent='所選聊天室已無法使用，請重新確認。';return;}
        submitBtn.disabled=true;
        status.textContent='正在分享…';
        try{
          const uid=user.uid;
          const results=await Promise.allSettled(targets.map(t=>{
            const msg={from:uid,text,sentAt:api.serverTimestamp()};
            if(t.type==='group')msg.name=socialProfile?.name||profile.name;
            return api.addDoc(t.collection,msg);
          }));
          if(epoch!==authEpoch)return;
          const sent=[], failed=[];
          results.forEach((res,idx)=>{
            if(res.status==='fulfilled')sent.push(targets[idx]);
            else failed.push(targets[idx]);
          });
          if(!failed.length){
            dialog.close();
            const label=sent.length===1?sent[0].title:sent.length+' 個聊天室';
            showChatToast('practice-share',label,()=>openConversationInHub(sent[0].key),'已分享練習打卡','開啟聊天室');
          }else{
            sent.forEach(t=>{
              const box=form.querySelector('input[name="target"][value="'+CSS.escape(t.key)+'"]');
              if(box){box.checked=false;box.disabled=true;}
            });
            status.textContent=sent.length
              ?'已分享給 '+sent.length+' 個聊天室，另有 '+failed.length+' 個未送出，可再試一次。'
              :'訊息未能送出，請確認網路或聊天室權限後再試。';
          }
        }finally{submitBtn.disabled=false;}
      };
    }
    dialog.addEventListener('close',()=>{if(shareDialog===dialog)shareDialog=null;dialog.remove();},{once:true});
    document.body.append(dialog);
    dialog.showModal();
  }

  function practiceSnapshot(){
    const current=typeof currentPracticeSnapshot==='function'?currentPracticeSnapshot():null;
    const title=(current?.title||'自由練習').trim().slice(0,120)||'自由練習';
    const minutes=current&&current.seconds>0
      ?current.minutes
      :(practiceStartedAt?Math.min(1440,Math.floor((Date.now()-practiceStartedAt)/60000)):0);
    return {title,minutes:Math.max(0,Math.min(1440,Math.floor(minutes)))};
  }

  function stopPresenceHeartbeat(){
    clearInterval(presenceTimer);
    presenceTimer=null;
  }

  function startPresenceHeartbeat(){
    stopPresenceHeartbeat();
    presenceTimer=setInterval(()=>{
      if(isPracticing())publishPresence(true).catch(()=>{});
      else stopPresenceHeartbeat();
    },PRESENCE_REFRESH_MS);
  }

  let presenceQueue=Promise.resolve();
  function publishPresence(active){
    const uid=user?.uid;
    if(!uid||!profile||!api||(!profile.showPresence&&active))return Promise.resolve();
    const snap=active?practiceSnapshot():null;
    const update=async()=>{
      if(user?.uid!==uid)return;
      const dbRef=updateRef(uid);
      if(active){
        await api.setDoc(dbRef,{
          presence:{session:sessionId,active:true,updatedAt:api.serverTimestamp()},
          progress:{title:snap.title,minutes:snap.minutes,sharedAt:api.serverTimestamp()}
        },{merge:true});
        ownPresence=true;
        lastPresencePush=Date.now();
      }else if(ownPresence){
        await api.runTransaction(api.db,async tx=>{
          const current=(await tx.get(dbRef)).data()?.presence;
          if(current?.session===sessionId){
            tx.update(dbRef,{
              presence:{session:sessionId,active:false,updatedAt:api.serverTimestamp()},
              progress:api.deleteField()
            });
          }
        });
        ownPresence=false;
        lastPresencePush=0;
      }
    };
    presenceQueue=presenceQueue.catch(()=>{}).then(update);
    return presenceQueue;
  }

  function practiceActivityChanged(source,active){
    const was=isPracticing();
    if(active){
      clearTimeout(presenceStopTimer);
      presenceStopTimer=null;
      activeTools.add(source);
      if(!was){
        practiceStartedAt=Date.now();
        startPresenceHeartbeat();
        publishPresence(true).catch(()=>notify('目前無法更新練習狀態。'));
      }
    }else{
      activeTools.delete(source);
      if(was&&!isPracticing()){
        clearTimeout(presenceStopTimer);
        presenceStopTimer=setTimeout(()=>{
          presenceStopTimer=null;
          if(isPracticing())return;
          practiceStartedAt=0;
          stopPresenceHeartbeat();
          publishPresence(false).catch(()=>notify('目前無法更新練習狀態。'));
        },350);
      }
    }
  }

  function practiceTargetChanged(){
    if(isPracticing()&&profile?.showPresence){
      publishPresence(true).catch(()=>{});
    }
  }

  setInterval(()=>{drawFriends();drawChatHubList();drawWeekly();refreshWeekly();},30000);
  document.addEventListener('visibilitychange',()=>{
    if(document.visibilityState==='visible'&&isPracticing()&&profile?.showPresence&&Date.now()-lastPresencePush>=PRESENCE_REFRESH_MS){
      publishPresence(true).catch(()=>{});
    }
  });
  window.addEventListener('resize',()=>{if(isChatHubMounted())syncChatHubThread();});
  window.addEventListener('online',()=>{if(user?.emailVerified&&Object.keys(studioPending).length)flushStudioSync(user.uid,authEpoch);});
  window.addEventListener('pagehide',()=>{if(user?.emailVerified&&Object.keys(studioPending).length)flushStudioSync(user.uid,authEpoch);clearTimeout(presenceStopTimer);stopPresenceHeartbeat();publishPresence(false).catch(()=>{});});
  captureGuestStudioSnapshot();
  draw();
  guestLogs();
  d.logs=visibleRecords(guestLogs());
  connect();
  return {
    mount(){
      guestLogs();
      const host=document.querySelector('#practice-buddies');
      if(!host?.hasAttribute('data-chat-hub')){stopChatHubThread();chatMobileThread=false;}
      if(host){host.append(root);draw();}
      window.practiceClassroom?.mount(document.querySelector('#classroom'));
      syncActiveViewSubscriptions();
      if(friendUpdatesActive)refreshFriendUpdates(authEpoch);
      if(weeklySelfActive||weeklyFriendsActive)refreshWeekly();
      if(page===6&&user?.emailVerified&&api)void ensureFullHistory(user.uid,authEpoch,false);
      updateAccountButton();
      updateWeeklyOptIn();
      updateMessageBadge();
      connect();
    },
    guestLogs,
    saveStudio,
    studioChanged,
    recordPractice,
    changePractice,
    deletedPractice,
    weeklyContribution(seconds){
      if(!weeklyReady||!Number.isFinite(seconds)||seconds<1)return {};
      return {weeklyWeek:weekStart(),weeklySeconds:Math.min(Math.round(seconds),86400)};
    },
    timerChanged(running){
      timerRunning=running;
      practiceActivityChanged('timer',running);
    },
    practiceActivityChanged,
    practiceTargetChanged,
    openPracticeShare,
    openScoreQuestionShare,
    loadScoreQuestionReplies,
    findSentScoreQuestions,
    isStudioReady:()=>Boolean(user?.emailVerified&&api),
    syncChatRoute,
    openChatHome,
    resetChatHome,
    friendName:uid=>friends.get(uid)?.social?.name||''
  };
})();

window.practiceClassroom = (() => {
  const readSession=(key,fallback)=>{try{return sessionStorage.getItem(key)??fallback;}catch{return fallback;}};
  const writeSession=(key,value)=>{try{sessionStorage.setItem(key,value);}catch{}};
  let host, api, user, profile, displayName='', listeners=[], selected='', mode=readSession('classroom-mode','teacher')==='student'?'student':'teacher', opened=readSession('classroom-open','0')==='1', message='';
  let outgoing=[], incoming=[], sent=[], received=[], draft={}, sending=false, accountVersion=0, subscribed=false;
  let localAliases={}, aliasEditor;
  const safe=value=>esc(value??'');
  const doc=(collection,id)=>api.doc(api.db,collection,id);
  const validCode=value=>String(value||'').trim().replace(/[\s-]/g,'').toUpperCase();
  const aliasKey=()=>user?.uid?'classroom-student-aliases:'+user.uid:'';
  function loadLocalAliases(){
    localAliases={};
    const key=aliasKey();
    if(!key)return;
    try{
      const parsed=JSON.parse(localStorage.getItem(key)||'{}');
      if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed)){
        for(const [uid,value] of Object.entries(parsed)){
          if(typeof value==='string')localAliases[uid]=value.trim().slice(0,48);
        }
      }
    }catch{}
  }
  function saveLocalAliases(){
    const key=aliasKey();
    if(!key)return false;
    try{
      if(Object.keys(localAliases).length)localStorage.setItem(key,JSON.stringify(localAliases));
      else localStorage.removeItem(key);
      return true;
    }catch{return false;}
  }
  const hasLocalAlias=uid=>Object.prototype.hasOwnProperty.call(localAliases,uid);
  const cloudAlias=link=>typeof link?.studentAlias==='string'?link.studentAlias.trim():'';
  const studentAlias=link=>link?(hasLocalAlias(link.studentUid)?localAliases[link.studentUid]:cloudAlias(link)):'';
  const defaultStudentName=link=>link?(window.practiceBuddies?.friendName?.(link.studentUid)||link.studentName||'學生'):'';
  const studentDisplayName=link=>link?(studentAlias(link)||defaultStudentName(link)):'';
  const choices=()=>outgoing.filter(link=>link.state==='accepted').map(link=>({
    ...link,originalStudentName:defaultStudentName(link),studentName:studentDisplayName(link)
  }));
  const activeStudent=()=>choices().find(link=>link.studentUid===selected);
  const studentLabel=uid=>choices().find(link=>link.studentUid===uid)?.studentName||'';
  const ordered=items=>items.slice().sort((a,b)=>b.note.date.localeCompare(a.note.date)||(b.sentAt?.toMillis()||0)-(a.sentAt?.toMillis()||0));
  const teacherName=()=>displayName||profile?.name||'';
  const refreshForms=()=>{
    document.querySelectorAll('#lesson-quick-form,.lesson-editor form').forEach(form=>form.refreshLessonChoices?.());
    document.querySelectorAll('[data-student-label]').forEach(el=>{
      const label=studentLabel(el.dataset.studentLabel);
      if(label)el.textContent=label;
    });
  };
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
    content.lesson=lessonShareContent(note);
    content.next=lessonReminder(note);
    content.feedback='';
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

  function ensureSubscribed(){
    if(subscribed||!user?.emailVerified||!api)return;
    subscribed=true;
    listen('lessonConnections','teacherUid',items=>{
      outgoing=items;
      let cleaned=false;
      for(const item of items){
        if(hasLocalAlias(item.studentUid)&&cloudAlias(item)===localAliases[item.studentUid]){
          delete localAliases[item.studentUid];
          cleaned=true;
        }
      }
      if(cleaned)saveLocalAliases();
    });
    listen('lessonConnections','studentUid',items=>{incoming=items;});
    listen('classroomNotes','teacherUid',items=>{sent=items;});
    listen('classroomNotes','studentUid',items=>{received=items;});
  }

  function accountChanged(service,account){
    accountVersion++;
    subscribed=false;
    aliasEditor?.close();
    listeners.forEach(stop=>stop());
    listeners=[];
    outgoing=[];incoming=[];sent=[];received=[];
    localAliases={};
    selected='';draft={};sending=false;message='';
    api=service;user=account;profile=null;displayName='';
    draw();
    refreshForms();
    if(!user?.emailVerified)return;
    loadLocalAliases();
    if(host&&host.isConnected)ensureSubscribed();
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
      ${pending.length?`<p>等待接受：${pending.map(link=>safe(defaultStudentName(link))).join('、')}</p>`:''}
      ${roster.length?`<label for="classroom-student">目前學生</label><div class="classroom-row"><select id="classroom-student">
        ${roster.map(link=>`<option value="${safe(link.studentUid)}" ${link.studentUid===selected?'selected':''}>${safe(link.studentName)}</option>`).join('')}</select>
        <button type="button" id="classroom-rename-student">編輯暱稱</button></div>`:'<p>學生接受邀請後，就能選擇學生並分享筆記。</p>'}
      ${student?`<form id="classroom-compose"><h3>寫給 ${safe(student.studentName)}</h3>
        ${lessonFormFields('classroom-note',{...draft,date:draft.date||date()},false,false)}
        <button type="submit" class="primary" ${sending?'disabled':''}>分享給 ${safe(student.studentName)}</button></form>
        <h3>${safe(student.studentName)}的課堂紀錄</h3>
        ${ordered(sent.filter(item=>item.studentUid===selected)).map(item=>card(item,false)).join('')||'<p>這位學生還沒有收到課堂筆記。</p>'}`:''}`;
  }

  function openStudentAliasEditor(student){
    if(!student||!user?.emailVerified)return;
    aliasEditor?.close();
    const version=accountVersion;
    const original=student.originalStudentName||student.studentName||'學生';
    const current=studentAlias(student);
    const dialog=document.createElement('dialog');
    aliasEditor=dialog;
    dialog.className='cal-editor';
    dialog.setAttribute('aria-labelledby','student-alias-title');
    dialog.innerHTML=`<form><div class="row"><h2 id="student-alias-title">編輯學生暱稱</h2><button type="button" data-close>取消</button></div>
      <p><small>學生原本暱稱：${safe(original)} · ID：${safe(student.studentCode)}</small></p>
      <label for="student-alias-input">顯示暱稱（留空則恢復原本暱稱）</label>
      <input id="student-alias-input" type="text" maxlength="48" value="${safe(current)}" placeholder="${safe(original)}" autocomplete="off">
      <p role="status"></p>
      <div class="row">${current?'<button type="button" data-reset>恢復原本暱稱</button>':'<span></span>'}<button type="submit" class="primary">儲存暱稱</button></div></form>`;
    const form=dialog.querySelector('form');
    const input=form.querySelector('#student-alias-input');
    const status=form.querySelector('[role=status]');
    const saveButton=form.querySelector('[type=submit]');
    const resetButton=form.querySelector('[data-reset]');
    form.querySelector('[data-close]').onclick=()=>dialog.close();
    async function commitAlias(next){
      const trimmed=String(next||'').trim().slice(0,48);
      if(version!==accountVersion)return;
      if(trimmed===cloudAlias(student)){
        if(hasLocalAlias(student.studentUid)){
          const previous=localAliases[student.studentUid];
          delete localAliases[student.studentUid];
          if(!saveLocalAliases()){
            localAliases[student.studentUid]=previous;
            status.textContent='未能儲存暱稱，請確認瀏覽器允許儲存資料。';
            return;
          }
          dialog.close();
          draw();
          refreshForms();
          notice(trimmed?'已更新學生暱稱。':'已恢復學生原本暱稱。');
          return;
        }
        dialog.close();
        return;
      }
      saveButton.disabled=true;
      if(resetButton)resetButton.disabled=true;
      status.textContent='';
      try{
        await api.updateDoc(doc('lessonConnections',student.id),{
          studentAlias:trimmed?trimmed:api.deleteField()
        });
        if(version!==accountVersion)return;
        const item=outgoing.find(entry=>entry.id===student.id);
        if(item){
          if(trimmed)item.studentAlias=trimmed;
          else delete item.studentAlias;
        }
        delete localAliases[student.studentUid];
        saveLocalAliases();
        dialog.close();
        draw();
        refreshForms();
        notice(trimmed?'已更新學生暱稱。':'已恢復學生原本暱稱。');
      }catch(error){
        if(version!==accountVersion)return;
        if(error?.code==='permission-denied'){
          const hadPrevious=hasLocalAlias(student.studentUid);
          const previous=localAliases[student.studentUid];
          if(trimmed)localAliases[student.studentUid]=trimmed;
          else if(cloudAlias(student))localAliases[student.studentUid]='';
          else delete localAliases[student.studentUid];
          if(!saveLocalAliases()){
            if(hadPrevious)localAliases[student.studentUid]=previous;
            else delete localAliases[student.studentUid];
            status.textContent='未能儲存暱稱，請確認瀏覽器允許儲存資料。';
            return;
          }
          dialog.close();
          draw();
          refreshForms();
          notice(trimmed?'已在此裝置更新學生暱稱（待雲端規則更新後即可跨裝置同步）。':'已在此裝置恢復原本暱稱。');
        }else{
          status.textContent='暱稱未能儲存，請確認網路後再試一次。';
        }
      }finally{
        saveButton.disabled=false;
        if(resetButton)resetButton.disabled=false;
      }
    }
    if(resetButton)resetButton.onclick=()=>commitAlias('');
    form.onsubmit=event=>{event.preventDefault();commitAlias(input.value);};
    dialog.addEventListener('close',()=>{if(aliasEditor===dialog)aliasEditor=null;dialog.remove();},{once:true});
    document.body.append(dialog);
    dialog.showModal();
    input.focus();
    input.select();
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
    host.querySelector('details').ontoggle=event=>{opened=event.currentTarget.open;writeSession('classroom-open',opened?'1':'0');};
    host.querySelectorAll('[data-classroom-mode]').forEach(button=>{button.onclick=()=>{
      mode=button.dataset.classroomMode;writeSession('classroom-mode',mode);notice('');draw();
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
    const renameStudent=host.querySelector('#classroom-rename-student');
    if(renameStudent)renameStudent.onclick=()=>{const student=activeStudent();if(student)openStudentAliasEditor(student);};
    const compose=host.querySelector('#classroom-compose');
    if(compose){
      const fields=lessonFields(compose,'classroom-note');
      compose.oninput=()=>{draft=fields.read();};
      compose.onsubmit=event=>{
        event.preventDefault();
        if(sending||!fields.check())return;
        const student=activeStudent();
        const note=fields.read();
        if(!student||(!note.pieceEntries?.length&&!['piece','course','lesson','feedback','homework','next'].some(key=>note[key]))){
          notice('請先填寫這堂課的筆記。');return;
        }
        if(lessonShareContent(note).length>5000){notice('課堂重點與曲目筆記超過 5,000 字，請分兩份分享。');return;}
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
    mount(element){host=element;if(element)ensureSubscribed();draw();},
    accountChanged,
    setProfile(value){profile=value;draw();refreshForms();},
    setDisplayName(value){displayName=value||'';refreshForms();},
    refreshNames(){draw();refreshForms();},
    ownerId:()=>user?.uid,
    teacherName,
    students:choices,
    studentLabel,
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

window.practiceBuddies?.mount();
