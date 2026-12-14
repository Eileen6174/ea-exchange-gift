// Run only in an isolated browser profile with the test runner.
const fixture = ['Binadus','JBMPD'].map(id => ({
  id, name:id, families:[], round:null, history:[],
  players:[1,2,3,4].map(i=>({id:String(i),name:id+i,excludes:[],family:''}))
}));
fixture[1].players[0].name='JBMPD Alexandria Longfamilynameinternational';
for(let i=5;i<=11;i++) fixture[1].players.push({id:String(i),name:'JBMPD'+i,excludes:[],family:''});
const baseline = JSON.stringify(fixture[0]);
const restored=sessionStorage.getItem('mock-cloud');
if(restored) fixture.splice(0,2,...JSON.parse(restored));
else {
  const stale=structuredClone(fixture);
  stale[1].players.splice(-2);
  localStorage.setItem('gift-circle-v1',JSON.stringify({events:stale,activeEventId:'Binadus'}));
}
localStorage.setItem('ea-exchange-gift-license-v1',JSON.stringify({expires:'2099-01-01'}));
let release, gate = new Promise(resolve=>release=resolve);
let releaseRoster, rosterGate = new Promise(resolve=>releaseRoster=resolve);
const writes=[];
window.fetch=async (url,opts={})=>{
  if(url.includes('merge_app_state')){
    const data=JSON.parse(opts.body).p_data;
    writes.push(data);
    for(const item of data.events) fixture[fixture.findIndex(e=>e.id===item.id)]=item;
    return new Response('{}');
  }
  if(url.includes('app_state')){
    if(!restored) await rosterGate;
    return Response.json([{data:{events:fixture,activeEventId:'Binadus'}}]);
  }
  if(url.includes('player_photos')){
    await gate;
    const key=decodeURIComponent(url).split('"')[1];
    return Response.json([{player_id:key,photo:key}]);
  }
  return new Response('',{status:404});
};
async function verify(){
  const check=(ok,label)=>{if(!ok)throw Error(label)};
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const choose=id=>byId('event-select').onchange({target:{value:id}});
  const click=id=>byId(id).click();
  const mode=byId('reveal-display');
  function setMode(value){
    mode.value=value;
    mode.dispatchEvent(new Event('change'));
  }
  function checkCards(){
    for(const role of ['giver','recipient']){
      const box=byId(role+'-photo'), caption=byId(role+'-name');
      const text=box.querySelector('.reveal-name span');
      const character=box.querySelector('.name-character');
      check(text && text.textContent===caption.textContent && character &&
        character.style.backgroundImage.includes('/assets/name-only/'+role+'-'),role+' name only character');
      check(getComputedStyle(caption).visibility==='hidden','duplicate caption');
      check(box.clientWidth && text.scrollWidth<=box.clientWidth && text.scrollHeight<=box.clientHeight,role+' fit');
      const card=box.getBoundingClientRect(), name=text.getBoundingClientRect();
      check(Math.abs(card.left+card.right-name.left-name.right)<3 &&
        name.bottom<=card.bottom && name.top>card.top+card.height*.7,role+' name at bottom');
    }
  }
  if(restored){
    release();
    await wait(500);
    check(activeEvent.id==='JBMPD' && round.revealed===2 && players[0].photo==='JBMPD:1','reload');
    check(JSON.stringify(round)===JSON.stringify(fixture[1].round),'restored assignments');
    check(mode.value==='name','restored name mode');
    checkCards();
    const dimensions=()=>['giver-photo','recipient-photo'].map(id=>[byId(id).offsetWidth,byId(id).offsetHeight]).join();
    const before=dimensions();
    setMode('photo');
    check(dimensions()===before,'unchanged boxes');
    check(document.querySelectorAll('#game .portrait img').length===2,'restored photos');
    setMode('name');
    checkCards();
    choose('Binadus');
    check(mode.value==='photo','independent default');
    check(round.revealed===1 && players[0].photo==='Binadus:1','independent Binadus progress');
    document.body.innerText='PASS dashboard fullscreen event switch writes reload name fitting photo restoration';
    return;
  }
  await wait(50);
  choose('JBMPD');
  check(players.length===9,'cached roster');
  showSettings(true);
  releaseRoster();
  await wait(150);
  check(players.length===11 && byId('player-count').textContent==='(11)' &&
    ['JBMPD10','JBMPD11'].every(name=>byId('players').textContent.includes(name)),'restored roster before photos');
  showSettings(false);
  check(mode.value==='photo','default mode');
  setMode('name');
  byId('first-player').onchange({target:{value:'1'}});
  click('action');
  click('action');
  release();
  await wait(10500);
  check(activeEvent.id==='JBMPD' && round.revealed===1,'dashboard reveal');
  checkCards();
  showFullScreen(true);
  click('stage');
  click('stage');
  await loadCloudState();
  await wait(10500);
  check(fullScreen && activeEvent.id==='JBMPD' && round.revealed===2,'fullscreen reveal');
  checkCards();
  showFullScreen(false);
  const progress=JSON.stringify(round);
  await saveCloudState();
  await loadCloudState();
  check(activeEvent.id==='JBMPD' && players.every(p=>p.name.startsWith('JBMPD')),'refresh');
  choose('Binadus');
  check(!round && players[0].photo==='Binadus:1','Binadus data');
  choose('JBMPD');
  check(JSON.stringify(round)===progress,'return');
  check(JSON.stringify(fixture[0])===baseline && writes.length && writes.every(w=>!w.activeEventId && w.events.every(e=>e.id==='JBMPD')),'isolated writes');
  const cache=JSON.parse(localStorage.getItem(storageKey));
  check(cache.activeEventId==='JBMPD' && JSON.stringify(cache.events.find(e=>e.id==='JBMPD').round)===progress,'cache');
  choose('Binadus');
  byId('first-player').onchange({target:{value:'2'}});
  click('action');
  click('action');
  await wait(10500);
  await saveCloudState();
  choose('JBMPD');
  check(JSON.stringify(round)===progress && writes.at(-1).events.length===1,'independent saves');
  sessionStorage.setItem('mock-cloud',JSON.stringify(fixture));
  location.reload();
}
