(() => {
  const panel = document.createElement('section');
  panel.className = 'audio-tools';
  const sounds = metronomeSounds;
  const clickSounds = typeof metronomeClickSounds==='object'?metronomeClickSounds:metronomeSounds;
  const defaultMasterVolume=85;
  const masterVolumeIds=['poly-master-volume','gradual-master-volume'];
  let masterVolume=defaultMasterVolume;
  const soundOptions = Object.entries(sounds).map(([value,label]) => `<option value="${value}">${label}</option>`).join('');
  const trackWaves=['sine','triangle','square','sine','triangle'];
  const clickSoundOptions=selected=>Object.entries(clickSounds).map(([value,label])=>
    `<option value="${value}" ${value===selected?'selected':''}>${label}</option>`).join('');
  const number = (id, label, value, min, max, step=1) =>
    `<label>${label}<input id="${id}" type="number" value="${value}" min="${min}" max="${max}" step="${step}" required></label>`;
  const svg = (path, size=15) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
  const icons = {
    play: svg('<polygon points="7 4 20 12 7 20 7 4" fill="currentColor" stroke="none"/>', 13),
    stop: svg('<rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor" stroke="none"/>', 13),
    reset: svg('<polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>', 15),
    gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>', 14),
    close: svg('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>', 14),
    plus: svg('<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>', 14),
    minus: svg('<line x1="5" y1="12" x2="19" y2="12"/>', 14),
    trash: svg('<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>', 15),
    mic: svg('<path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/>', 14),
    mute: svg('<path d="M9 5 5 9H2v6h3l4 4V5m6 4 6 6m0-6-6 6"/>',15),
    vol: svg('<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>', 15)
  };
  panel.innerHTML = `
    <div class="audio-tabs audio-metronome-tabs" role="tablist" aria-label="音樂工具">
      <button type="button" role="tab" id="audio-tab-single" aria-controls="audio-single" aria-selected="true">單節奏</button>
      <button type="button" role="tab" id="audio-tab-rhythm" aria-controls="audio-rhythm" aria-selected="false" tabindex="-1">複節奏</button>
      <button type="button" role="tab" id="audio-tab-tempo" aria-controls="audio-tempo" aria-selected="false" tabindex="-1" title="漸進速度" aria-label="漸進速度">漸進</button>
      <button type="button" role="tab" id="audio-tab-tuner" aria-controls="audio-tuner" aria-selected="false" tabindex="-1">調音器</button>
      <button type="button" role="tab" id="audio-tab-tone" aria-controls="audio-tone" aria-selected="false" tabindex="-1">參考音</button>
    </div>
    <div class="audio-view" id="audio-single" role="tabpanel" aria-labelledby="audio-tab-single"></div>
    <div class="audio-view" id="audio-rhythm" role="tabpanel" aria-labelledby="audio-tab-rhythm" hidden>
      <form id="poly-settings" novalidate>
        <div class="poly-hero">
          <div class="poly-bpm-row">
            <button type="button" id="poly-bpm-down" class="audio-icon-btn poly-step-btn" title="降低 1 BPM" aria-label="降低 1 BPM">${icons.minus}</button>
            <div class="poly-bpm-display">
              <input id="poly-bpm" type="number" inputmode="numeric" value="80" min="25" max="300" step="1" aria-label="BPM" required>
              <small>BPM</small>
            </div>
            <button type="button" id="poly-bpm-up" class="audio-icon-btn poly-step-btn" title="提高 1 BPM" aria-label="提高 1 BPM">${icons.plus}</button>
          </div>
          <div class="poly-controls-row">
            <label class="poly-beats-pill"><span>每循環</span><input id="poly-beats" type="number" inputmode="numeric" value="1" min="1" max="16" step="1" aria-label="每循環拍數" required><span>拍</span></label>
            <div class="rhythm-playback">
              <button class="primary poly-play-btn" id="poly-play" type="button" aria-label="播放複節奏">${icons.play}<span>播放</span></button>
              <button id="poly-reset" class="audio-icon-btn poly-reset-btn" type="button" title="恢復預設（80 BPM・預設軌道）" aria-label="恢復預設">${icons.reset}</button>
            </div>
          </div>
        </div>
        <div role="status" id="poly-status"></div>
        <div class="audio-pendulum" id="poly-pendulum">${metronomePendulum(metronomeVolumeControl(masterVolumeIds[0],masterVolume))}</div>
        <div class="rhythm-heading"><h2>節奏軌道 <small class="rhythm-hint">點數字切換空拍</small></h2><output class="audio-rhythm-summary" id="rhythm-summary"></output></div>
        <div id="rhythm-tracks"></div>
        <button type="button" id="rhythm-add-track" class="rhythm-add-track">${icons.plus}<span>新增軌道</span></button>
      </form>
      <details class="poly-presets-details"><summary>常用組合</summary>
        <form id="preset-form"><input id="preset-name" maxlength="48" placeholder="新組合名稱" aria-label="組合名稱" required><button type="submit" class="poly-preset-btn">儲存</button></form>
        <div class="audio-actions poly-preset-row"><select id="presets" aria-label="已儲存組合"></select><button id="preset-load" class="poly-preset-btn" type="button">載入</button><button id="preset-remove" class="audio-icon-btn audio-icon-subtle audio-icon-danger" type="button" title="移除選取組合" aria-label="移除選取組合">${icons.trash}</button></div>
      </details>
    </div>
    <div class="audio-view" id="audio-tempo" role="tabpanel" aria-labelledby="audio-tab-tempo" hidden>
      <div class="tempo-head-row">
        <button type="button" id="tempo-track-pill" class="audio-pill-btn" title="點擊切換到複節奏調整軌道">沿用複節奏 · <strong id="tempo-track-summary">3 : 2</strong></button>
      </div>
      <form id="tempo-form"><div class="audio-fields tempo-fields">
        ${number('tempo-start','起始 BPM',60,25,300)}
        ${number('tempo-goal','目標 BPM',100,25,300)}
        ${number('tempo-step','每次 +BPM',5,1,100)}
        ${number('tempo-cycles','每幾循環',4,1,100)}
      </div><div class="audio-center-actions">
        <button class="primary poly-play-btn" id="tempo-play" type="button" aria-label="開始漸進練習">${icons.play}<span>開始</span></button>
        <button id="tempo-reset" class="audio-icon-btn poly-reset-btn" type="button" title="恢復預設" aria-label="恢復預設">${icons.reset}</button>
      </div></form>
      <div role="status" id="tempo-status"></div>
      <div class="audio-pendulum" id="tempo-pendulum">${metronomePendulum(metronomeVolumeControl(masterVolumeIds[1],masterVolume))}</div>
    </div>
    <div class="audio-view" id="audio-tuner" role="tabpanel" aria-labelledby="audio-tab-tuner" hidden>
      <div class="tuner-top-row">
        <button type="button" id="tuner-a4-toggle" class="audio-pill-btn" aria-expanded="false" title="調整 A4 基準頻率">A4 <strong id="tuner-a4-label">440</strong> Hz</button>
      </div>
      <div id="tuner-a4-drawer" class="audio-mini-drawer" hidden>${number('tuner-a4','A4 基準（Hz）',440,400,480,.1)}</div>
      <div class="tuner-readout-card">
        <div class="pitch-readout"><strong id="tuner-note">—</strong><div class="tuner-sub-metrics"><span id="tuner-frequency">— Hz</span><span id="tuner-cents">— cents</span></div></div>
        <meter id="tuner-meter" min="-50" max="50" low="-5" high="5" optimum="0" value="0" aria-label="音高偏差"></meter>
        <div class="row tuner-scale-labels"><small>偏低</small><small>準音</small><small>偏高</small></div>
      </div>
      <div class="audio-center-actions">
        <button class="primary poly-play-btn" id="tuner-toggle" type="button" aria-pressed="false">${icons.mic}<span>開始調音</span></button>
      </div>
      <div role="status" id="tuner-status"></div>
    </div>
    <div class="audio-view" id="audio-tone" role="tabpanel" aria-labelledby="audio-tab-tone" hidden>
      <form id="tone-form" novalidate>
        <div class="tone-top-row">
          <div class="tone-mode-switch" role="group" aria-label="輸入方式">
            <button type="button" data-tone-mode="note" aria-pressed="true">音名</button>
            <button type="button" data-tone-mode="frequency" aria-pressed="false">Hz</button>
          </div>
          <button type="button" id="tone-settings-toggle" class="audio-pill-btn" aria-expanded="false" title="參考音設定">${icons.gear}<span>設定</span></button>
        </div>
        <div class="tone-readout-card">
          <strong id="tone-display">A4</strong>
          <span id="tone-hz-readout">440.00 Hz</span>
        </div>
        <div class="audio-fields tone-inputs">
          <label id="tone-note-field">音名<select id="tone-note"></select></label>
          <label id="tone-octave-field">八度<select id="tone-octave"></select></label>
          <div id="tone-hz-field" hidden>${number('tone-hz','頻率（Hz）',440,20,5000,.01)}</div>
        </div>
        <div id="tone-settings-drawer" class="audio-mini-drawer" hidden>
          <div class="audio-fields">
            ${number('tone-a4','A4 基準（Hz）',440,400,480,.1)}
            <label>音色<select id="tone-wave">${soundOptions}</select></label>
          </div>
          <div class="beat-volume tone-volume-row">
            <span class="beat-vol-icon" aria-hidden="true">${icons.vol}</span>
            <input id="tone-volume" type="range" min="0" max="100" value="20" aria-label="參考音音量" style="--volume-fill:20%">
            <output id="tone-volume-value" for="tone-volume">20%</output>
          </div>
        </div>
        <div class="audio-center-actions">
          <button class="primary poly-play-btn" id="tone-play" type="button" aria-pressed="false">${icons.play}<span>播放</span></button>
        </div>
      </form>
      <div role="status" id="tone-status"></div>
    </div>`;

  const get = id => panel.querySelector('#'+id);
  const notes = ['C','C♯/D♭','D','D♯/E♭','E','F','F♯/G♭','G','G♯/A♭','A','A♯/B♭','B'];
  get('tone-note').innerHTML = notes.map((note,i) => `<option value="${i}" ${i===9?'selected':''}>${note}</option>`).join('');
  get('tone-octave').innerHTML = Array.from({length:9},(_,i) => `<option ${i===4?'selected':''}>${i}</option>`).join('');
  get('rhythm-tracks').innerHTML = [3,2,4,5,7].map((beats,i) => `
    <fieldset class="rhythm-track" data-track="${i}" ${i<2?'':'hidden'}>
      <input id="enable-${i}" type="checkbox" ${i<2?'checked':''} class="sr-only-input" aria-label="啟用軌道 ${i+1}">
      <div class="rhythm-track-head">
        <div class="rhythm-track-title"><span class="rhythm-dot" aria-hidden="true"></span><strong>軌道 ${i+1}</strong></div>
        <label class="rhythm-beats-inline"><input id="beats-${i}" type="number" value="${beats}" min="1" max="32" step="1" required aria-label="軌道 ${i+1} 每循環擊數"><span>擊</span></label>
        <div class="rhythm-track-ops">
          <button type="button" class="rhythm-mute-btn" data-track-mute="${i}" aria-pressed="false" aria-label="靜音軌道 ${i+1}" title="靜音軌道 ${i+1}">${icons.vol}</button>
          <button type="button" class="audio-icon-btn audio-icon-subtle" data-track-settings="${i}" aria-expanded="false" title="音色、音量與首拍重音" aria-label="軌道 ${i+1} 設定">${icons.gear}</button>
          <button type="button" class="audio-icon-btn audio-icon-subtle audio-icon-danger" data-track-remove="${i}" title="移除這條軌道" aria-label="移除軌道 ${i+1}">${icons.close}</button>
        </div>
      </div>
      <div class="rhythm-pulses" id="pulses-${i}" role="group" aria-label="軌道 ${i+1} 擊點與空拍"></div>
      <div class="rhythm-track-settings" data-track-settings-panel="${i}" hidden>
        <div class="audio-fields">
          <label>音色<select id="wave-${i}">${clickSoundOptions(trackWaves[i])}</select></label>
          <label>音量<span class="beat-volume"><input id="volume-${i}" type="range" min="0" max="100" value="85" style="--volume-fill:85%"><output id="volume-${i}-value" for="volume-${i}">85%</output></span></label>
          <label class="rhythm-enable"><input id="accent-${i}" type="checkbox">首拍重音</label>
        </div>
      </div>
    </fieldset>`).join('');
  const isDisabled=i=>!get('enable-'+i).checked;
  const muteButton=i=>panel.querySelector('[data-track-mute="'+i+'"]');
  const isSilenced=i=>muteButton(i).getAttribute('aria-pressed')==='true';
  function setTrackSilence(i,silent){
    const button=muteButton(i);
    button.setAttribute('aria-pressed',String(silent));
    const label=(silent?'取消靜音軌道 ':'靜音軌道 ')+(i+1);
    button.setAttribute('aria-label',label);
    button.title=label;
    button.innerHTML=silent?icons.mute:icons.vol;
  }
  const rests=Array.from({length:5},()=>new Set());
  const count = id => Number(get(id).value);
  const readRhythm = () => ({
    bpm:count('poly-bpm'), beats:count('poly-beats'),
    tracks:Array.from({length:5},(_,i) => ({
      beats:count('beats-'+i), wave:get('wave-'+i).value, volume:count('volume-'+i),
      mute:isDisabled(i), silent:isSilenced(i), accent:get('accent-'+i).checked,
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
      syncMetronomeVolume(get('volume-'+i),track.volume);
      get('enable-'+i).checked=!track.mute;
      setTrackSilence(i,track.silent===true);
      get('accent-'+i).checked=track.accent===true;
      rests[i]=new Set(Array.isArray(track.rests)?track.rests.filter(step=>Number.isInteger(step)&&step>=0&&step<track.beats):[]);
    });
    if(wasPlaying)startRhythm(null);
    else{
      drawPulses();
      status('poly-status','已載入 '+preset.name);
    }
    syncTrackVisibility();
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
  function syncTrackVisibility(){
    let enabled=0;
    for(let i=0;i<5;i++){
      const on=get('enable-'+i).checked;
      const track=get('pulses-'+i)?.closest('.rhythm-track');
      if(track)track.hidden=!on;
      if(on)enabled++;
    }
    for(const btn of panel.querySelectorAll('[data-track-remove]'))btn.disabled=enabled<=1;
    const addBtn=get('rhythm-add-track');
    if(addBtn)addBtn.hidden=enabled>=5;
  }
  function syncPolyPlayButton(){
    const playingPoly=Boolean(rhythm&&!rhythm.plan);
    const btn=get('poly-play');
    if(!btn)return;
    btn.innerHTML=playingPoly?icons.stop+'<span>停止</span>':icons.play+'<span>播放</span>';
    btn.classList.toggle('is-playing',playingPoly);
    btn.setAttribute('aria-label',playingPoly?'停止複節奏':'播放複節奏');
  }
  function drawPulses(config=readRhythm()){
    syncTrackVisibility();
    refreshRhythmSummary(config);
    config.tracks.forEach((track,i) => {
      const row=get('pulses-'+i);
      row.closest('.rhythm-track').classList.toggle('rhythm-off',track.mute);
      row.closest('.rhythm-track').classList.toggle('rhythm-silent',track.silent);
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
  function syncTempoPlayButton(){
    const playingTempo=Boolean(rhythm&&rhythm.plan);
    const btn=get('tempo-play');
    if(!btn)return;
    btn.innerHTML=playingTempo?icons.stop+'<span>停止</span>':icons.play+'<span>開始</span>';
    btn.classList.toggle('is-playing',playingTempo);
    btn.setAttribute('aria-label',playingTempo?'停止漸進練習':'開始漸進練習');
  }
  function refreshRhythmSummary(config){
    const counts=config.tracks.filter(track=>!track.mute && track.beats>0).map(track=>track.beats);
    status('rhythm-summary',counts.length?counts.join(' : ')+' · '+counts.length+'/5 軌':'尚未啟用軌道');
    const sum=get('tempo-track-summary');
    if(sum)sum.textContent=counts.length?counts.join(' : '):'未啟用';
  }
  function rhythmValid(){
    const form=get('poly-settings');
    if(form.checkValidity())return true;
    return form.reportValidity();
  }
  drawPulses();
  get('rhythm-tracks').onclick=event=>{
    const mute=event.target.closest('[data-track-mute]');
    if(mute){
      const index=Number(mute.dataset.trackMute), silent=!isSilenced(index);
      setTrackSilence(index,silent);
      if(rhythm){
        rhythm.config.tracks[index].silent=silent;
        rhythm.gains[index].gain.setTargetAtTime(silent?0:count('volume-'+index)/100,audio.currentTime,.008);
      }
      mute.closest('.rhythm-track').classList.toggle('rhythm-silent',silent);
      return;
    }
    const setBtn=event.target.closest('[data-track-settings]');
    if(setBtn){
      const track=setBtn.dataset.trackSettings;
      const drawer=panel.querySelector('[data-track-settings-panel="'+track+'"]');
      if(drawer){
        drawer.hidden=!drawer.hidden;
        setBtn.setAttribute('aria-expanded',String(!drawer.hidden));
      }
      return;
    }
    const remBtn=event.target.closest('[data-track-remove]');
    if(remBtn){
      const i=Number(remBtn.dataset.trackRemove);
      const enabled=[0,1,2,3,4].filter(k=>get('enable-'+k).checked).length;
      if(enabled<=1)return;
      get('enable-'+i).checked=false;
      const drawer=panel.querySelector('[data-track-settings-panel="'+i+'"]');
      if(drawer)drawer.hidden=true;
      const gear=panel.querySelector('[data-track-settings="'+i+'"]');
      if(gear)gear.setAttribute('aria-expanded','false');
      if(rhythm){
        rhythm.config.tracks[i].mute=true;
        rhythm.gains[i].gain.setTargetAtTime(0,audio.currentTime,.008);
        refreshRhythmSummary({tracks:rhythm.config.tracks.map((track,index)=>({...track,mute:isDisabled(index)}))});
      }else drawPulses();
      syncTrackVisibility();
      return;
    }
    const button=event.target.closest('[data-step]');
    if(!button)return;
    const track=Number(button.closest('[data-track]').dataset.track), step=Number(button.dataset.step);
    const set=rests[track];
    if(set.has(step))set.delete(step);
    else set.add(step);
    button.setAttribute('aria-pressed',String(set.has(step)));
    if(rhythm)rhythm.config.tracks[track].rests=[...set];
  };
  get('rhythm-add-track').onclick=()=>{
    const next=[0,1,2,3,4].find(i=>!get('enable-'+i).checked);
    if(next===undefined)return;
    get('enable-'+next).checked=true;
    if(rhythm){
      rhythm.config.tracks[next].mute=false;
      rhythm.gains[next].gain.setTargetAtTime(isSilenced(next)?0:count('volume-'+next)/100,audio.currentTime,.008);
      refreshRhythmSummary({tracks:rhythm.config.tracks.map((track,index)=>({...track,mute:isDisabled(index)}))});
    }else drawPulses();
    syncTrackVisibility();
  };
  get('poly-settings').addEventListener('input',event=>{
    if(event.target.id==='poly-master-volume'||event.target.matches('[data-metronome-visual]'))return;
    if(event.target.id.startsWith('volume-'))syncMetronomeVolume(event.target,event.target.value);
    if(!rhythm)drawPulses();
    if(rhythm&&event.target.id.startsWith('accent-')){
      const i=Number(event.target.id.slice(7));
      rhythm.config.tracks[i].accent=event.target.checked;
    }
    if(rhythm&&/^(beats-|poly-bpm$|poly-beats$)/.test(event.target.id)){
      clearTimeout(rhythmEdit);
      if(event.target.checkValidity())rhythmEdit=setTimeout(()=>{if(rhythm)startRhythm(rhythm.plan);},250);
    }
    if(rhythm&&/^(enable|volume)-/.test(event.target.id)){
      const i=Number(event.target.id.split('-')[1]);
      rhythm.config.tracks[i].mute=isDisabled(i);
      rhythm.config.tracks[i].volume=count('volume-'+i);
      rhythm.gains[i].gain.setTargetAtTime(isDisabled(i)||isSilenced(i)?0:count('volume-'+i)/100,audio.currentTime,.008);
      get('pulses-'+i).closest('.rhythm-track').classList.toggle('rhythm-off',isDisabled(i));
      refreshRhythmSummary({tracks:rhythm.config.tracks.map((track,index)=>({...track,mute:isDisabled(index)}))});
    }
  });
  get('poly-settings').addEventListener('change',event=>{
    if(event.target.id.startsWith('wave-')){
      const index=Number(event.target.id.slice(5));
      if(rhythm)rhythm.config.tracks[index].wave=event.target.value;
      if(isMetronomeVoiceWave(event.target.value)){
        fetchMandarinVoiceRaw().catch(()=>{});
        if(audio)ensureMandarinVoices(audio);
      }
      return;
    }
    if(rhythm&&/^(beats-|poly-bpm$|poly-beats$)/.test(event.target.id)&&event.target.checkValidity()){
      startRhythm(rhythm.plan);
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
    syncPolyPlayButton();
    syncTempoPlayButton();
    status('poly-status','');
    status('tempo-status','');
    if(wasPlaying)window.practiceBuddies?.practiceActivityChanged('rhythm',false);
  }
  function playClick(time,track,index,step,stepInterval,mixGain){
    playMetronomeBeat(audio,rhythm.gains[index],time,{
      wave:track.wave,count:step+1,strong:track.accent&&step===0,interval:stepInterval,gain:mixGain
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
          if(time>=now){
            const audible=!track.mute&&!track.silent&&track.volume>0&&!track.rests.includes(step);
            if(audible){
              const coincident=state.config.tracks.filter(other=>{
                const position=step*other.beats/track.beats;
                return !other.mute&&!other.silent&&other.volume>0&&Number.isInteger(position)&&!other.rests.includes(position);
              });
              const mixGain=Math.max(...coincident.map(other=>other.volume))/coincident.reduce((sum,other)=>sum+other.volume,0);
              playClick(time,track,i,step,duration/track.beats,mixGain);
            }
            visuals.push({time,track:i,step,bpm,audible});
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
        && !isDisabled(beat.track)){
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
        gain.gain.value=track.mute||track.silent?0:track.volume/100;
        gain.connect(rhythmPreBus);
        return gain;
      });
      const start=audio.currentTime+.1;
      rhythm={config,plan,gains,origin:start,cycleStart:start,cycle:0,steps:[0,0,0,0,0],cycleMarked:false,visual:{time:start,bpm:plan?.start||config.bpm,offset:0}};
      drawPulses(config);
      syncPolyPlayButton();
      syncTempoPlayButton();
      if(!plan)status(feedback,`播放中 · ${config.bpm} BPM`);
      schedule();
      ticker=createMetronomeTicker(schedule,25);
      animate();
    } catch {
      if(request===rhythmRequest)status(feedback,'無法播放。請確認瀏覽器允許音訊。');
    }
  }
  function stepPolyBpm(delta){
    const input=get('poly-bpm');
    if(!input)return;
    const next=Math.min(300,Math.max(25,Math.round((Number(input.value)||80)+delta)));
    input.value=String(next);
    input.dispatchEvent(new Event('input',{bubbles:true}));
  }
  get('poly-bpm-down').onclick=()=>stepPolyBpm(-1);
  get('poly-bpm-up').onclick=()=>stepPolyBpm(1);
  get('poly-settings').onsubmit=event=>{event.preventDefault();startRhythm(null);};
  get('poly-play').onclick=()=>{if(rhythm&&!rhythm.plan)stopRhythm();else startRhythm(null);};
  get('tempo-track-pill').onclick=()=>selectTool(tabs[1]);
  get('tempo-play').onclick=()=>{if(rhythm&&rhythm.plan)stopRhythm();else get('tempo-form').requestSubmit();};
  get('tempo-form').onsubmit=event=>{
    event.preventDefault();
    const plan={start:count('tempo-start'),goal:count('tempo-goal'),step:count('tempo-step'),cycles:count('tempo-cycles')};
    if(plan.goal<plan.start){status('tempo-status','目標 BPM 必須大於或等於起始 BPM。');return;}
    startRhythm(plan);
  };
  get('poly-reset').onclick=()=>{
    stopRhythm();
    get('poly-settings').reset();
    for(let i=0;i<5;i++){
      setTrackSilence(i,false);
      syncMetronomeVolume(get('volume-'+i),count('volume-'+i));
      const drawer=panel.querySelector('[data-track-settings-panel="'+i+'"]');
      if(drawer)drawer.hidden=true;
      const gear=panel.querySelector('[data-track-settings="'+i+'"]');
      if(gear)gear.setAttribute('aria-expanded','false');
    }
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

  let tone, toneRequest=0, toneModeVal='note';
  function syncTonePlayButton(){
    const playing=Boolean(tone);
    const btn=get('tone-play');
    if(!btn)return;
    btn.innerHTML=playing?icons.stop+'<span>停止</span>':icons.play+'<span>播放</span>';
    btn.classList.toggle('is-playing',playing);
    btn.setAttribute('aria-pressed',String(playing));
    btn.setAttribute('aria-label',playing?'停止參考音':'播放參考音');
  }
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
    syncTonePlayButton();
    status('tone-status','');
    if(hadTone)window.practiceBuddies?.practiceActivityChanged('tone',false);
  }
  function toneFrequency(){
    return toneModeVal==='frequency'?count('tone-hz'):
      count('tone-a4')*2**(((count('tone-octave')+1)*12+count('tone-note')-69)/12);
  }
  function updateTone(){
    const vol=count('tone-volume');
    const volInput=get('tone-volume');
    if(volInput)volInput.style.setProperty('--volume-fill',vol+'%');
    const volOut=get('tone-volume-value');
    if(volOut)volOut.textContent=vol+'%';
    const frequency=toneFrequency();
    const displayEl=get('tone-display'), hzEl=get('tone-hz-readout');
    if(frequency>=20&&frequency<=5000){
      if(displayEl)displayEl.textContent=toneModeVal==='frequency'?frequency.toFixed(1)+' Hz':notes[count('tone-note')]+count('tone-octave');
      if(hzEl)hzEl.textContent=toneModeVal==='frequency'?'自訂頻率':frequency.toFixed(2)+' Hz';
    }
    if(!(frequency>=20&&frequency<=5000))return;
    if(tone){
      tone.osc.frequency.setTargetAtTime(frequency,audio.currentTime,.015);
      tone.osc.type=get('tone-wave').value;
      tone.gain.gain.setTargetAtTime(vol/100*.27,audio.currentTime,.015);
      status('tone-status','播放中 · '+frequency.toFixed(2)+' Hz');
    }else{
      status('tone-status','');
    }
  }
  function toneMode(){
    const isNote=toneModeVal==='note';
    for(const btn of panel.querySelectorAll('[data-tone-mode]')){
      btn.setAttribute('aria-pressed',String(btn.dataset.toneMode===toneModeVal));
    }
    get('tone-note-field').hidden=get('tone-octave-field').hidden=!isNote;
    get('tone-hz-field').hidden=isNote;
    get('tone-hz').disabled=isNote;
    get('tone-a4').disabled=!isNote;
    get('tone-a4').closest('label').hidden=!isNote;
  }
  toneMode();
  updateTone();
  for(const btn of panel.querySelectorAll('[data-tone-mode]')){
    btn.onclick=()=>{toneModeVal=btn.dataset.toneMode;toneMode();updateTone();};
  }
  get('tone-settings-toggle').onclick=()=>{
    const drawer=get('tone-settings-drawer');
    if(!drawer)return;
    drawer.hidden=!drawer.hidden;
    get('tone-settings-toggle').setAttribute('aria-expanded',String(!drawer.hidden));
  };
  get('tone-play').onclick=()=>{if(tone)stopTone();else get('tone-form').requestSubmit();};
  get('tone-form').addEventListener('input',()=>{toneMode();updateTone();});
  get('tone-form').onsubmit=async event=>{
    event.preventDefault();
    const frequency=toneFrequency();
    if(!get('tone-hz').disabled&&!get('tone-hz').reportValidity())return;
    if(!get('tone-a4').disabled&&!get('tone-a4').validity.valid){
      const drawer=get('tone-settings-drawer');
      if(drawer){drawer.hidden=false;get('tone-settings-toggle')?.setAttribute('aria-expanded','true');}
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
      syncTonePlayButton();
      updateTone();
      osc.start();
      window.practiceBuddies?.practiceActivityChanged('tone',true);
    } catch {
      if(request===toneRequest){syncTonePlayButton();status('tone-status','無法播放參考音。');}
    }
  };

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
  let microphone, microphoneRequest=0, poll, micStarting=false;
  function syncTunerButton(){
    const active=Boolean(microphone)||micStarting;
    const btn=get('tuner-toggle');
    if(!btn)return;
    btn.innerHTML=active?icons.stop+'<span>停止</span>':icons.mic+'<span>開始調音</span>';
    btn.classList.toggle('is-playing',active);
    btn.setAttribute('aria-pressed',String(active));
    btn.setAttribute('aria-label',active?'停止調音':'開始調音');
  }
  get('tuner-a4-toggle').onclick=()=>{
    const drawer=get('tuner-a4-drawer');
    if(!drawer)return;
    drawer.hidden=!drawer.hidden;
    get('tuner-a4-toggle').setAttribute('aria-expanded',String(!drawer.hidden));
    if(!drawer.hidden)get('tuner-a4')?.focus();
  };
  get('tuner-a4').oninput=()=>{
    const val=get('tuner-a4').value;
    const label=get('tuner-a4-label');
    if(label&&val)label.textContent=val;
  };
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
    micStarting=false;
    clearInterval(poll);
    if(microphone){
      microphone.source.disconnect();
      microphone.stream.getTracks().forEach(track=>track.stop());
      microphone=null;
    }
    syncTunerButton();
    showPitch(null);
    status('tuner-status','');
    if(hadMic)window.practiceBuddies?.practiceActivityChanged('tuner',false);
  }
  get('tuner-toggle').onclick=async()=>{
    if(microphone||micStarting){stopMic();return;}
    const request=++microphoneRequest;
    micStarting=true;
    syncTunerButton();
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
      micStarting=false;
      syncTunerButton();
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
  const tabs = [...panel.querySelectorAll('[role=tab]')];
  const audioTabKey = 'practice-studio-audio-tab';
  function readSavedAudioTab(){
    try{
      const id=sessionStorage.getItem(audioTabKey);
      if(id)return tabs.find(button=>button.id===id)||null;
    }catch{}
    return null;
  }
  function selectTool(tab,persist=true){
    if(!tab)return;
    if(persist){try{sessionStorage.setItem(audioTabKey,tab.id);}catch{}}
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
  const savedAudioTab=readSavedAudioTab();
  if(savedAudioTab)selectTool(savedAudioTab,false);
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
        const single=host.querySelector(':scope > .single-metronome');
        if(single)get('audio-single').replaceChildren(single);
        if(!host.contains(panel))host.append(panel);
      }else{
        stopSingleMetronome();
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
