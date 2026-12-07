(() => {
  const panel = document.createElement('section');
  panel.className = 'audio-tools';
  const sounds = metronomeSounds;
  const clickSounds = typeof metronomeClickSounds==='object'?metronomeClickSounds:metronomeSounds;
  const defaultMasterVolume=85;
  const masterVolumeIds=['poly-master-volume','gradual-master-volume'];
  let masterVolume=defaultMasterVolume;
  const soundOptions = Object.entries(sounds).map(([value,label]) => `<option value="${value}">${label}</option>`).join('');
  const clickSoundOptions = Object.entries(clickSounds).map(([value,label]) => `<option value="${value}">${label}</option>`).join('');
  const number = (id, label, value, min, max, step=1) =>
    `<label>${label}<input id="${id}" type="number" value="${value}" min="${min}" max="${max}" step="${step}" required></label>`;
  panel.innerHTML = `
    <div class="audio-tabs audio-metronome-tabs" role="tablist" aria-label="音樂工具">
      <button type="button" role="tab" id="audio-tab-single" aria-controls="audio-single" aria-selected="true">單節奏</button>
      <button type="button" role="tab" id="audio-tab-rhythm" aria-controls="audio-rhythm" aria-selected="false" tabindex="-1">複節奏</button>
      <button type="button" role="tab" id="audio-tab-tempo" aria-controls="audio-tempo" aria-selected="false" tabindex="-1">漸進速度</button>
      <button type="button" role="tab" id="audio-tab-tuner" aria-controls="audio-tuner" aria-selected="false" tabindex="-1">調音器</button>
      <button type="button" role="tab" id="audio-tab-tone" aria-controls="audio-tone" aria-selected="false" tabindex="-1">參考音</button>
    </div>
    <div class="audio-view" id="audio-single" role="tabpanel" aria-labelledby="audio-tab-single"></div>
    <div class="audio-view" id="audio-rhythm" role="tabpanel" aria-labelledby="audio-tab-rhythm" hidden>
      <form id="poly-settings" novalidate>
        <div class="audio-transport">
          ${number('poly-bpm','BPM',80,25,300)}
          ${number('poly-beats','每循環拍數',1,1,16)}
          <div class="rhythm-playback"><button class="primary" id="poly-play">播放複節奏</button><button id="poly-stop" type="button">停止</button>
            <button id="poly-reset" type="button">恢復預設</button></div>
        </div>
        <div role="status" id="poly-status"></div>
        <div class="audio-pendulum" id="poly-pendulum">${metronomePendulum(metronomeVolumeControl(masterVolumeIds[0],masterVolume))}</div>
        <p class="audio-rhythm-help">鐘擺到端點時是主拍。點軌道上的數字，可切換那一擊的空拍。</p>
        <div class="rhythm-heading"><h2>節奏軌道</h2><output class="audio-rhythm-summary" id="rhythm-summary"></output></div>
        <div id="rhythm-tracks"></div>
      </form>
      <details><summary>常用組合</summary>
        <form id="preset-form"><label>組合名稱<input id="preset-name" maxlength="48" required></label><button>儲存組合</button></form>
        <div class="audio-actions"><label>已儲存組合<select id="presets"></select></label><button id="preset-load" type="button">載入</button><button id="preset-remove" type="button">移除</button></div>
      </details>
    </div>
    <div class="audio-view" id="audio-tempo" role="tabpanel" aria-labelledby="audio-tab-tempo" hidden>
      <p>沿用「複節奏」的軌道。每完成指定循環數就加速一次，到達目標後維持該速度。</p>
      <form id="tempo-form"><div class="audio-fields">
        ${number('tempo-start','起始 BPM',60,25,300)}
        ${number('tempo-goal','目標 BPM',100,25,300)}
        ${number('tempo-step','每次增加 BPM',5,1,100)}
        ${number('tempo-cycles','每次加速前的循環數',4,1,100)}
      </div><div class="audio-actions"><button class="primary">開始漸進練習</button><button id="tempo-stop" type="button">停止</button>
        <button id="tempo-reset" type="button">恢復預設</button></div></form>
      <div role="status" id="tempo-status"></div>
      <div class="audio-pendulum" id="tempo-pendulum">${metronomePendulum(metronomeVolumeControl(masterVolumeIds[1],masterVolume))}</div>
    </div>
    <div class="audio-view" id="audio-tuner" role="tabpanel" aria-labelledby="audio-tab-tuner" hidden>
      <p>開啟麥克風後，持續彈奏或唱出單音。音訊在此瀏覽器內分析。</p>

      <div class="audio-actions"><button class="primary" id="tuner-start" type="button">開啟麥克風</button><button id="tuner-stop" type="button" disabled>關閉麥克風</button></div>
      <div class="pitch-readout"><strong id="tuner-note">—</strong><span id="tuner-frequency">— Hz</span><span id="tuner-cents">— cents</span></div>
      <meter id="tuner-meter" min="-50" max="50" low="-5" high="5" optimum="0" value="0" aria-label="音高偏差"></meter>
      <div class="row"><small>偏低</small><small>準音</small><small>偏高</small></div>
      <div role="status" id="tuner-status"></div>
      <details><summary>調音器設定</summary><div class="audio-fields">${number('tuner-a4','A4 基準（Hz）',440,400,480,.1)}</div></details>
    </div>
    <div class="audio-view" id="audio-tone" role="tabpanel" aria-labelledby="audio-tab-tone" hidden>
      <form id="tone-form" novalidate><div class="audio-fields">
        <label>輸入方式<select id="tone-mode"><option value="note">音名</option><option value="frequency">自訂頻率</option></select></label>
        <label id="tone-note-field">音名<select id="tone-note"></select></label>
        <label id="tone-octave-field">八度<select id="tone-octave"></select></label>
        <div id="tone-hz-field" hidden>${number('tone-hz','頻率（Hz）',440,20,5000,.01)}</div>
      </div><div class="audio-actions"><button class="primary">播放參考音</button><button id="tone-stop" type="button">停止</button></div>
      <details><summary>參考音設定</summary><div class="audio-fields">
        ${number('tone-a4','A4 基準（Hz）',440,400,480,.1)}
        <label>音色<select id="tone-wave">${soundOptions}</select></label>
        <label>音量<input id="tone-volume" type="range" min="0" max="100" value="20"></label>
      </div></details></form>
      <div role="status" id="tone-status"></div>
    </div>`;

  const get = id => panel.querySelector('#'+id);
  const notes = ['C','C♯/D♭','D','D♯/E♭','E','F','F♯/G♭','G','G♯/A♭','A','A♯/B♭','B'];
  get('tone-note').innerHTML = notes.map((note,i) => `<option value="${i}" ${i===9?'selected':''}>${note}</option>`).join('');
  get('tone-octave').innerHTML = Array.from({length:9},(_,i) => `<option ${i===4?'selected':''}>${i}</option>`).join('');
  get('rhythm-tracks').innerHTML = [3,2,4,5,7].map((beats,i) => `
    <fieldset class="rhythm-track" data-track="${i}">
      <legend>軌道 ${i+1}</legend>
      <div class="rhythm-track-controls">
        <label class="rhythm-enable"><input id="enable-${i}" type="checkbox" ${i<2?'checked':''}>啟用</label>
        ${number('beats-'+i,'每循環擊數',beats,1,32)}
      </div>
      <div class="rhythm-pulses" id="pulses-${i}" role="group" aria-label="軌道 ${i+1} 擊點與空拍"></div>
      <details><summary>音色、音量與首拍重音</summary><div class="audio-fields">
        <label>音色<select id="wave-${i}">${clickSoundOptions}</select></label>
        <label>音量<input id="volume-${i}" type="range" min="0" max="100" value="85"></label>
        <label class="rhythm-enable"><input id="accent-${i}" type="checkbox">首拍重音</label>
      </div></details>
    </fieldset>`).join('');
  const isMuted=i=>!get('enable-'+i).checked;
  const rests=Array.from({length:5},()=>new Set());
  const count = id => Number(get(id).value);
  const readRhythm = () => ({
    bpm:count('poly-bpm'), beats:count('poly-beats'),
    tracks:Array.from({length:5},(_,i) => ({
      beats:count('beats-'+i), wave:get('wave-'+i).value, volume:count('volume-'+i),
      mute:isMuted(i), accent:get('accent-'+i).checked,
      rests:[...rests[i]].filter(step=>step<count('beats-'+i))
    }))
  });
  const status = (id,message) => { get(id).textContent=message; };
  const presetKey = 'practice-studio-rhythm-presets';
  let presets = [];
  try { const saved=JSON.parse(localStorage.getItem(presetKey)||'[]'); if(Array.isArray(saved))presets=saved; } catch {}
  function showPresets(index=0){
    get('presets').replaceChildren(...presets.map(({name},i) => new Option(name,i)));
    get('presets').selectedIndex=index;
    get('preset-load').disabled=get('preset-remove').disabled=!presets.length;
  }
  function writePresets(next,index,silent=false){
    try {
      localStorage.setItem(presetKey,JSON.stringify(next));
      presets=next;
      showPresets(index);
      if(!silent)window.practiceBuddies?.studioChanged?.('prefs');
      return true;
    } catch {
      status('poly-status','無法儲存組合。請檢查瀏覽器的儲存空間設定。');
      return false;
    }
  }
  showPresets();
  get('preset-form').onsubmit = event => {
    event.preventDefault();
    const name=get('preset-name').value.trim();
    if(!name || !rhythmValid())return;
    const next=presets.slice();
    let index=next.findIndex(item=>item.name===name);
    if(index<0)index=next.length;
    next[index]={name,...readRhythm()};
    if(writePresets(next,index))status('poly-status','已儲存 '+name);
  };
  get('preset-load').onclick = () => {
    const preset=presets[get('presets').selectedIndex];
    if(!preset)return;
    get('poly-bpm').value=preset.bpm;
    get('poly-beats').value=preset.beats;
    const wasPlaying=Boolean(rhythm);
    preset.tracks.slice(0,5).forEach((track,i) => {
      get('beats-'+i).value=track.beats;
      get('wave-'+i).value=Object.hasOwn(clickSounds,track.wave)?track.wave:'sine';
      get('volume-'+i).value=track.volume;
      get('enable-'+i).checked=!track.mute;
      get('accent-'+i).checked=track.accent===true;
      rests[i]=new Set(Array.isArray(track.rests)?track.rests.filter(step=>Number.isInteger(step)&&step>=0&&step<track.beats):[]);
    });
    if(wasPlaying)startRhythm(null);
    else{
      drawPulses();
      status('poly-status','已載入 '+preset.name);
    }
  };
  get('preset-remove').onclick=()=>{
    const index=get('presets').selectedIndex;
    if(index>=0&&writePresets(presets.filter((_,i)=>i!==index),Math.max(0,index-1)))status('poly-status','已移除組合');
  };

  let audio, rhythm, rhythmRequest=0, rhythmEdit, ticker, frame, rhythmPreBus, rhythmBus, limiter, visuals=[];
  function setMasterVolume(value){
    masterVolume=value;
    for(const id of masterVolumeIds){
      syncMetronomeVolume(get(id),value);
    }
    if(rhythmBus&&audio)rhythmBus.gain.setTargetAtTime(masterVolume/100,audio.currentTime,.01);
  }
  for(const id of masterVolumeIds)get(id).oninput=event=>setMasterVolume(Number(event.target.value));
  const audioReady = async () => {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if(!AudioContext)throw new Error('Web Audio unavailable');
    audio ||= new AudioContext();
    await audio.resume();
    if(audio.state!=='running')throw new Error('Audio context is not running');
    return audio;
  };
  function drawPulses(config=readRhythm()){
    refreshRhythmSummary(config);
    config.tracks.forEach((track,i) => {
      const row=get('pulses-'+i);
      row.closest('.rhythm-track').classList.toggle('rhythm-off',track.mute);
      row.replaceChildren(...Array.from({length:Math.min(32,Math.max(0,track.beats))},(_,step)=>{
        const beat=document.createElement('button');
        beat.type='button';
        beat.dataset.step=step;
        beat.textContent=String(step+1);
        beat.setAttribute('aria-label','第 '+(step+1)+' 擊空拍');
        beat.setAttribute('aria-pressed',String(rests[i].has(step)));
        return beat;
      }));
    });
  }
  function refreshRhythmSummary(config){
    const counts=config.tracks.filter(track=>!track.mute && track.beats>0).map(track=>track.beats);
    status('rhythm-summary',counts.length?counts.join(' : ')+' · '+counts.length+'/5 軌':'尚未啟用軌道');
  }
  function rhythmValid(){
    const form=get('poly-settings');
    if(form.checkValidity())return true;
    return form.reportValidity();
  }
  drawPulses();
  get('rhythm-tracks').onclick=event=>{
    const button=event.target.closest('[data-step]');
    if(!button)return;
    const track=Number(button.closest('[data-track]').dataset.track), step=Number(button.dataset.step);
    const set=rests[track];
    if(set.has(step))set.delete(step);
    else set.add(step);
    button.setAttribute('aria-pressed',String(set.has(step)));
    if(rhythm)rhythm.config.tracks[track].rests=[...set];
  };
  get('poly-settings').addEventListener('input',event=>{
    if(event.target.id==='poly-master-volume'||event.target.matches('[data-metronome-visual]'))return;
    if(!rhythm)drawPulses();
    if(rhythm&&event.target.id.startsWith('accent-')){
      const i=Number(event.target.id.slice(7));
      rhythm.config.tracks[i].accent=event.target.checked;
    }
    if(rhythm&&/^(beats-|poly-bpm$|poly-beats$)/.test(event.target.id)){
      clearTimeout(rhythmEdit);
      if(event.target.checkValidity())rhythmEdit=setTimeout(()=>startRhythm(null),250);
    }
    if(rhythm&&/^(enable|volume)-/.test(event.target.id)){
      const i=Number(event.target.id.split('-')[1]);
      rhythm.config.tracks[i].mute=isMuted(i);
      rhythm.gains[i].gain.setTargetAtTime(isMuted(i)?0:count('volume-'+i)/100,audio.currentTime,.008);
      get('pulses-'+i).closest('.rhythm-track').classList.toggle('rhythm-off',isMuted(i));
      refreshRhythmSummary({tracks:rhythm.config.tracks.map((track,index)=>({...track,mute:isMuted(index)}))});
    }
  });
  get('poly-settings').addEventListener('change',event=>{
    if(event.target.id.startsWith('wave-')&&isMetronomeVoiceWave(event.target.value)){
      fetchMandarinVoiceRaw().catch(()=>{});
      if(audio)ensureMandarinVoices(audio);
    }
    if(rhythm&&/^(beats-|wave-|poly-bpm$|poly-beats$)/.test(event.target.id)&&event.target.checkValidity()){
      startRhythm(null);
    }
  });
  function stopRhythm(){
    const wasPlaying=Boolean(rhythm);
    rhythmRequest++;
    clearTimeout(rhythmEdit);
    ticker?.stop?.();
    ticker=null;
    cancelAnimationFrame(frame);
    frame=0;
    if(rhythmPreBus)rhythmPreBus.disconnect();
    if(rhythmBus)rhythmBus.disconnect();
    if(limiter)limiter.disconnect();
    rhythmPreBus=null;
    rhythmBus=null;
    limiter=null;
    rhythm=null;
    visuals=[];
    for(const id of ['poly-pendulum','tempo-pendulum'])drawMetronomePendulum(get(id).querySelector('.beat-pendulum'),0);
    drawPulses();
    status('poly-status','');
    status('tempo-status','');
    if(wasPlaying)window.practiceBuddies?.practiceActivityChanged('rhythm',false);
  }
  function playClick(time,track,index,step,stepInterval){
    const accent=track.accent&&step===0;
    const freq=[760,560,960,440,1180][index]*(accent?1.2:1);
    if(isMetronomeVoiceWave(track.wave)){
      playMetronomeVoice(audio,rhythm.gains[index],time,step+1,{
        gain:1,
        strong:accent,
        interval:stepInterval,
        withClick:track.wave==='voice-zh-click',
        clickFreq:freq
      });
      return;
    }
    playMetronomeTone(audio,rhythm.gains[index],time,{
      freq,
      wave:track.wave,
      gain:accent?1.25:0.95,
      strong:accent
    });
  }
  function schedule(){
    if(!rhythm||!audio||audio.state!=='running')return;
    const state=rhythm, now=audio.currentTime, horizon=now+.18;
    const cycleBpm=cycle=>state.plan
      ?Math.min(state.plan.goal,state.plan.start+Math.floor(cycle/state.plan.cycles)*state.plan.step)
      :state.config.bpm;
    const cycleDuration=cycle=>60/cycleBpm(cycle)*state.config.beats;
    if(state.cycleStart+cycleDuration(state.cycle)<now-.6){
      state.origin=now+.08;
      state.cycleStart=state.origin;
      state.cycle=0;
      state.steps.fill(0);
      state.cycleMarked=false;
      visuals=[];
      for(let i=0;i<5;i++)get('pulses-'+i)?.querySelector('.active')?.classList.remove('active');
    }
    while(state.cycleStart<horizon){
      const bpm=cycleBpm(state.cycle);
      const duration=60/bpm*state.config.beats;
      if(!state.cycleMarked){
        visuals.push({time:state.cycleStart,bpm,cycle:state.cycle});
        state.cycleMarked=true;
      }
      state.config.tracks.forEach((track,i) => {
        while(state.steps[i]<track.beats){
          const step=state.steps[i], time=state.cycleStart+duration*step/track.beats;
          if(time>=horizon)break;
          if(time>=now-.04){
            const playTime=Math.max(time,now);
            const audible=!track.mute&&!track.rests.includes(step);
            if(audible)playClick(playTime,track,i,step,duration/track.beats);
            visuals.push({time:playTime,track:i,step,bpm,audible});
          }
          state.steps[i]++;
        }
      });
      if(state.cycleStart+duration>=horizon)break;
      if(!state.config.tracks.every((track,i)=>state.steps[i]>=track.beats))break;
      state.cycle++;
      state.cycleStart=state.plan?(state.cycleStart+duration):(state.origin+state.cycle*duration);
      state.steps.fill(0);
      state.cycleMarked=false;
    }
    visuals.sort((a,b)=>a.time-b.time||(a.track===undefined?-1:b.track===undefined?1:a.track-b.track));
  }
  function animate(){
    if(!rhythm)return;
    const now=metronomeOutputTime(audio);
    if(visuals.length>120){
      const stale=visuals.filter(v=>v.time<=now);
      const future=visuals.filter(v=>v.time>now);
      const latestCycle=[...stale].reverse().find(v=>v.track===undefined);
      const latestByTrack=[];
      for(let i=0;i<5;i++){
        const hit=[...stale].reverse().find(v=>v.track===i);
        if(hit)latestByTrack.push(hit);
      }
      visuals=[...(latestCycle?[latestCycle]:[]),...latestByTrack,...future];
    }
    while(visuals.length && visuals[0].time<=now){
      const beat=visuals.shift();
      if(beat.track===undefined){
        rhythm.visual={time:beat.time,bpm:beat.bpm,offset:(beat.cycle*rhythm.config.beats)%2};
        if(rhythm.plan)status('tempo-status',`目前 ${beat.bpm} BPM · 第 ${beat.cycle+1} 循環${beat.bpm===rhythm.plan.goal?' · 已達目標':''}`);
        continue;
      }
      const row=get('pulses-'+beat.track);
      row.querySelector('.active')?.classList.remove('active');
      row.children[beat.step]?.classList.add('active');
      if(beat.audible&&masterVolume>0&&audio.state==='running'&&rhythm.gains[beat.track].gain.value>0
        && !isMuted(beat.track)){
        markMetronomeUsed(rhythm.plan?'gradual':'poly',beat.bpm);
      }
    }
    const {time,bpm,offset}=rhythm.visual;
    const progressed=Math.min(rhythm.config.beats,Math.max(0,(now-time)*bpm/60));
    drawMetronomePendulum(get(rhythm.plan?'tempo-pendulum':'poly-pendulum').querySelector('.beat-pendulum'),offset+progressed);
    frame=requestAnimationFrame(animate);
  }
  async function startRhythm(plan){
    stopRhythm();
    const request=rhythmRequest;
    if(!rhythmValid())return;
    const config=readRhythm();
    const feedback=plan?'tempo-status':'poly-status';
    if(config.tracks.every(track=>track.mute)){
      status(feedback,'請先啟用至少一條軌道。');
      return;
    }
    try {
      await audioReady();
      if(request!==rhythmRequest)return;
      if(config.tracks.some(track=>!track.mute&&isMetronomeVoiceWave(track.wave))){
        await ensureMandarinVoices(audio);
        if(request!==rhythmRequest)return;
      }
      window.practiceBuddies?.practiceActivityChanged('rhythm',true);
      stopSingleMetronome();
      rhythmPreBus=audio.createGain();
      rhythmPreBus.gain.value=1.15;
      limiter=createLoudLimiter(audio);
      rhythmBus=audio.createGain();
      rhythmBus.gain.value=masterVolume/100;
      rhythmPreBus.connect(limiter).connect(rhythmBus).connect(audio.destination);
      const gains=config.tracks.map(track=>{
        const gain=audio.createGain();
        gain.gain.value=track.mute?0:track.volume/100;
        gain.connect(rhythmPreBus);
        return gain;
      });
      const start=audio.currentTime+.1;
      rhythm={config,plan,gains,origin:start,cycleStart:start,cycle:0,steps:[0,0,0,0,0],cycleMarked:false,visual:{time:start,bpm:plan?.start||config.bpm,offset:0}};
      drawPulses(config);
      if(!plan)status(feedback,`播放中 · ${config.bpm} BPM`);
      schedule();
      ticker=createMetronomeTicker(schedule,25);
      animate();
    } catch {
      if(request===rhythmRequest)status(feedback,'無法播放。請確認瀏覽器允許音訊。');
    }
  }
  get('poly-settings').onsubmit=event=>{event.preventDefault();startRhythm(null);};
  get('tempo-form').onsubmit=event=>{
    event.preventDefault();
    const plan={start:count('tempo-start'),goal:count('tempo-goal'),step:count('tempo-step'),cycles:count('tempo-cycles')};
    if(plan.goal<plan.start){status('tempo-status','目標 BPM 必須大於或等於起始 BPM。');return;}
    startRhythm(plan);
  };
  get('poly-stop').onclick=get('tempo-stop').onclick=stopRhythm;
  get('poly-reset').onclick=()=>{
    stopRhythm();
    get('poly-settings').reset();
    setMasterVolume(defaultMasterVolume);
    rests.forEach(set=>set.clear());
    drawPulses();
    status('poly-status','已恢復 80 BPM 和預設軌道。');
  };
  get('tempo-reset').onclick=()=>{
    stopRhythm();
    get('tempo-form').reset();
    setMasterVolume(defaultMasterVolume);
    status('tempo-status','已恢復預設速度與加速間隔。');
  };

  let tone, toneRequest=0;
  function stopTone(){
    const hadTone=Boolean(tone);
    toneRequest++;
    if(tone){
      const now=audio.currentTime;
      tone.gain.gain.cancelScheduledValues(now);
      tone.gain.gain.setTargetAtTime(0,now,.008);
      tone.osc.stop(now+.05);
      tone=null;
    }
    status('tone-status','');
    if(hadTone)window.practiceBuddies?.practiceActivityChanged('tone',false);
  }
  function toneFrequency(){
    return get('tone-mode').value==='frequency'?count('tone-hz'):
      count('tone-a4')*2**(((count('tone-octave')+1)*12+count('tone-note')-69)/12);
  }
  function updateTone(){
    const frequency=toneFrequency();
    if(!(frequency>=20&&frequency<=5000))return;
    if(tone){
      tone.osc.frequency.setTargetAtTime(frequency,audio.currentTime,.015);
      tone.osc.type=get('tone-wave').value;
      tone.gain.gain.setTargetAtTime(count('tone-volume')/100*.27,audio.currentTime,.015);
    }
    status('tone-status',(tone?'播放中 · ':'')+frequency.toFixed(2)+' Hz');
  }
  function toneMode(){
    const isNote=get('tone-mode').value==='note';
    get('tone-note-field').hidden=get('tone-octave-field').hidden=!isNote;
    get('tone-hz-field').hidden=isNote;
    get('tone-hz').disabled=isNote;
    get('tone-a4').disabled=!isNote;
    get('tone-a4').closest('label').hidden=!isNote;
  }
  toneMode();
  updateTone();
  get('tone-form').addEventListener('input',()=>{toneMode();updateTone();});
  get('tone-form').onsubmit=async event=>{
    event.preventDefault();
    const frequency=toneFrequency();
    if(!get('tone-hz').disabled&&!get('tone-hz').reportValidity())return;
    if(!get('tone-a4').disabled&&!get('tone-a4').validity.valid){
      get('tone-a4').closest('details').open=true;
      get('tone-a4').reportValidity();
      return;
    }
    if(!(frequency>=20&&frequency<=5000)){status('tone-status','請選擇介於 20 到 5,000 Hz 的音高。');return;}
    stopTone();
    const request=toneRequest;
    try {
      await audioReady();
      if(request!==toneRequest)return;
      const osc=audio.createOscillator(),gain=audio.createGain();
      gain.gain.value=0;
      osc.connect(gain).connect(audio.destination);
      osc.onended=()=>{osc.disconnect();gain.disconnect();};
      tone={osc,gain};
      updateTone();
      osc.start();
      window.practiceBuddies?.practiceActivityChanged('tone',true);
    } catch {if(request===toneRequest)status('tone-status','無法播放參考音。');}
  };
  get('tone-stop').onclick=stopTone;

  // YIN-style normalized difference with a parabolic estimate around the best period.
  function detectPitch(samples,sampleRate,difference){
    const length=samples.length>>1;
    let energy=0, mean=0;
    for(let i=0;i<samples.length;i++)mean+=samples[i];
    mean/=samples.length;
    for(let i=0;i<samples.length;i++)energy+=(samples[i]-mean)**2;
    if(Math.sqrt(energy/samples.length)<.006)return null;
    const maxLag=Math.min(length-1,Math.ceil(sampleRate/40));
    const minLag=Math.floor(sampleRate/2000);
    let sum=0;
    for(let lag=1;lag<=maxLag;lag++){
      let result=0;
      for(let i=0;i<length;i+=2){const delta=samples[i]-samples[i+lag];result+=delta*delta;}
      sum+=result;
      difference[lag]=sum?result*lag/sum:1;
      if(lag>minLag+1 && difference[lag-1]<.15 && difference[lag-1]<difference[lag-2] && difference[lag-1]<=difference[lag]){
        const left=difference[lag-2], center=difference[lag-1], right=difference[lag];
        const correction=(left-right)/(2*(left-2*center+right));
        const frequency=sampleRate/(lag-1+correction);
        return frequency>=40&&frequency<=2000?frequency:null;
      }
    }
    return null;
  }
  let microphone, microphoneRequest=0, poll;
  function showPitch(frequency){
    const ref=count('tuner-a4');
    if(!frequency||!get('tuner-a4').validity.valid){
      get('tuner-note').textContent='—';
      get('tuner-frequency').textContent='— Hz';
      get('tuner-cents').textContent='— cents';
      get('tuner-meter').value=0;
      return;
    }
    const note=69+12*Math.log2(frequency/ref), rounded=Math.round(note);
    const cents=Math.round((note-rounded)*100);
    get('tuner-note').textContent=notes[((rounded%12)+12)%12]+(Math.floor(rounded/12)-1);
    get('tuner-frequency').textContent=frequency.toFixed(1)+' Hz';
    get('tuner-cents').textContent=(cents>0?'+':'')+cents+' cents';
    get('tuner-meter').value=cents;
    get('tuner-meter').setAttribute('aria-valuetext',cents+' cents');
  }
  function stopMic(){
    const hadMic=Boolean(microphone);
    microphoneRequest++;
    clearInterval(poll);
    if(microphone){
      microphone.source.disconnect();
      microphone.stream.getTracks().forEach(track=>track.stop());
      microphone=null;
    }
    get('tuner-start').disabled=false;
    get('tuner-stop').disabled=true;
    showPitch(null);
    status('tuner-status','');
    if(hadMic)window.practiceBuddies?.practiceActivityChanged('tuner',false);
  }
  get('tuner-start').onclick=async()=>{
    const request=++microphoneRequest;
    get('tuner-start').disabled=true;
    get('tuner-stop').disabled=false;
    status('tuner-status','等待麥克風權限…');
    let stream,source;
    try {
      if(!navigator.mediaDevices?.getUserMedia)throw new Error('Microphone unavailable');
      await audioReady();
      if(request!==microphoneRequest)return;
      stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}});
      if(request!==microphoneRequest){stream.getTracks().forEach(track=>track.stop());return;}
      source=audio.createMediaStreamSource(stream);
      const analyser=audio.createAnalyser();
      analyser.fftSize=4096;
      source.connect(analyser);
      microphone={stream,source};
      window.practiceBuddies?.practiceActivityChanged('tuner',true);
      stream.getAudioTracks().forEach(track=>track.addEventListener('ended',()=>{
        if(microphone?.stream===stream){stopMic();status('tuner-status','麥克風連線已中斷。');}
      }));
      const samples=new Float32Array(analyser.fftSize), difference=new Float32Array(samples.length/2);
      status('tuner-status','麥克風已開啟');
      poll=setInterval(()=>{
        analyser.getFloatTimeDomainData(samples);
        showPitch(detectPitch(samples,audio.sampleRate,difference));
      },80);
    } catch {
      source?.disconnect();
      stream?.getTracks().forEach(track=>track.stop());
      if(request!==microphoneRequest)return;
      stopMic();
      status('tuner-status','無法使用麥克風。請確認連接及網站權限。');
    }
  };
  get('tuner-stop').onclick=stopMic;
  const tabs = [...panel.querySelectorAll('[role=tab]')];
  function selectTool(tab){
    if(tab.getAttribute('aria-selected')==='true')return;
    tabs.forEach(button=>{
      const active=button===tab;
      button.setAttribute('aria-selected',String(active));
      button.tabIndex=active?0:-1;
      get(button.getAttribute('aria-controls')).hidden=!active;
    });
    if(tab!==tabs[0])stopSingleMetronome();
    stopMic();
    stopTone();
    stopRhythm();
  }
  tabs.forEach((tab,index)=>{
    tab.onclick=()=>selectTool(tab);
    tab.onkeydown=event=>{
      const {key}=event;
      const order={ArrowLeft:(index+tabs.length-1)%tabs.length,ArrowRight:(index+1)%tabs.length,Home:0,End:tabs.length-1};
      if(!Object.hasOwn(order,key))return;
      event.preventDefault();
      tabs[order[key]].focus();
      selectTool(tabs[order[key]]);
    };
  });
  window.addEventListener('pagehide',()=>{stopRhythm();stopTone();stopMic();});
  window.practiceAudio = {
    mount(){
      const host=document.querySelector('#practice-audio');
      if(host){
        const single=host.querySelector('.single-metronome');
        if(single)get('audio-single').replaceChildren(single);
        host.append(panel);
      }else{
        stopSingleMetronome();
        selectTool(tabs[0]);
        stopRhythm();
        stopTone();
        stopMic();
      }
    },
    stopRhythm,
    getPresets:()=>presets.slice(),
    setPresets(next,silent=true){
      if(!Array.isArray(next))return;
      writePresets(next.slice(),0,silent);
    }
  };
  window.practiceAudio.mount();
})();
