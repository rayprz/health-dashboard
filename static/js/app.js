/* ── Health Dashboard v2 — Frontend ── */
const API = '';
let USERS = [];
let DASH = null;
const charts = {};
const P = {a:'#7c6aff',g:'#00d68f',t:'#00b4d8',o:'#ff9f43',r:'#ff6b6b',p:'#a78bfa',pk:'#f472b6',gold:'#fbbf24'};
const userColors = [P.a, P.pk, P.t, P.o]; // up to 4 users

Chart.defaults.color = '#4e5370';
Chart.defaults.borderColor = 'rgba(255,255,255,0.05)';
Chart.defaults.font.family = "'Segoe UI',system-ui,sans-serif";
Chart.defaults.plugins.legend.display = false;

const grid = {color:'rgba(255,255,255,0.05)'};
const tip = {backgroundColor:'#161a2e',borderColor:'rgba(255,255,255,0.08)',borderWidth:1,padding:10,cornerRadius:8};

function ln(label,data,color,extra={}){
  return {label,data,borderColor:color,backgroundColor:color+'18',borderWidth:2.2,
    pointRadius:2.5,pointHoverRadius:5,tension:0.4,fill:true,...extra};
}
function br(label,data,color){
  return {label,data,backgroundColor:color+'bb',borderRadius:6,borderSkipped:false};
}
function mk(id,cfg){
  const el=document.getElementById(id);if(!el)return;
  if(charts[id])charts[id].destroy();
  charts[id]=new Chart(el,cfg);
}
function baseOpts(yTitle=''){
  return{responsive:true,maintainAspectRatio:false,interaction:{mode:'index',intersect:false},
    scales:{x:{grid,ticks:{maxTicksLimit:12}},y:{grid,title:yTitle?{display:true,text:yTitle,color:'#4e5370'}:{display:false}}},
    plugins:{tooltip:tip}};
}

// ── API calls ──────────────────────────────────────────────────────────────
async function api(path, opts={}){
  const r = await fetch(API+path, opts);
  const d = await r.json();
  if(!r.ok) throw new Error(d.error||'Error');
  return d;
}

// ── Init ────────────────────────────────────────────────────────────────────
async function init(){
  try{
    USERS = await api('/api/users');
  }catch(e){ USERS = []; }
  if(USERS.length === 0){
    document.getElementById('wizard').classList.remove('hidden');
  } else {
    document.getElementById('wizard').classList.add('hidden');
    populateFilters();
    await loadDash();
  }
}

// ── Wizard ─────────────────────────────────────────────────────────────────
async function addUser(){
  const name = document.getElementById('wiz-name').value.trim();
  if(!name) return;
  const device = document.getElementById('wiz-device').value;
  const avatar = document.getElementById('wiz-avatar').value;
  const res = await api('/api/users', {
    method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({name, device, avatar})
  });
  USERS = await api('/api/users');
  renderWizUsers();
  document.getElementById('wiz-name').value = '';
}

function renderWizUsers(){
  const c = document.getElementById('wiz-users');
  c.innerHTML = USERS.map(u=>`
    <div class="wiz-user">
      <span class="avatar">${u.avatar}</span>
      <span>${u.name}</span>
      <span class="device-tag">${u.device}</span>
    </div>
  `).join('');

  const ouraUsers = USERS.filter(u=>u.device==='oura');
  const tokenSec = document.getElementById('wiz-token-section');
  if(ouraUsers.length){
    tokenSec.classList.remove('hidden');
    const sel = document.getElementById('wiz-token-user');
    sel.innerHTML = ouraUsers.map(u=>`<option value="${u.id}">${u.avatar} ${u.name}</option>`).join('');
  } else {
    tokenSec.classList.add('hidden');
  }
  if(USERS.length >= 1) document.getElementById('wiz-done-btn').style.display = 'block';
}

async function saveUserToken(){
  const uid = document.getElementById('wiz-token-user').value;
  const token = document.getElementById('wiz-token').value.trim();
  const err = document.getElementById('wiz-token-err');
  err.textContent = '';
  if(!token){err.textContent='Ingresa el token';return;}
  try{
    await api('/api/users/token', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({user_id: +uid, token})
    });
    err.style.color = 'var(--green)';
    err.textContent = '✅ Token conectado';
    USERS = await api('/api/users');
    renderWizUsers();
  }catch(e){
    err.style.color = 'var(--red)';
    err.textContent = e.message;
  }
}

async function finishWizard(){
  document.getElementById('wizard').classList.add('hidden');
  populateFilters();
  await syncAll();
}

// ── Filters ────────────────────────────────────────────────────────────────
function populateFilters(){
  const sel = document.getElementById('filter-user');
  sel.innerHTML = '<option value="all">👥 Todos</option>' +
    USERS.map(u=>`<option value="${u.id}">${u.avatar} ${u.name}</option>`).join('');
}

// ── Sync ────────────────────────────────────────────────────────────────────
async function syncAll(){
  const btn = document.getElementById('sync-btn');
  btn.disabled=true; btn.innerHTML='<span class="spin">⟳</span>';
  const days = +document.getElementById('filter-days').value;
  for(const u of USERS){
    if(u.device==='oura' && u.has_token){
      try{ await api('/api/sync',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({user_id:u.id,days})}); }catch(e){}
    }
  }
  btn.disabled=false; btn.innerHTML='⟳ Sync';
  document.getElementById('sync-sub').textContent=`Sync: ${new Date().toLocaleTimeString('es',{hour:'2-digit',minute:'2-digit'})}`;
  await loadDash();
}

// ── Load Dashboard ──────────────────────────────────────────────────────────
async function loadDash(){
  const uid = document.getElementById('filter-user').value;
  const days = document.getElementById('filter-days').value;
  try{
    DASH = await api(`/api/dashboard?user_id=${uid}&days=${days}`);
    renderAll();
  }catch(e){ console.error(e); }
}

// ── Render ──────────────────────────────────────────────────────────────────
function avg(arr,fn){const v=arr.map(fn).filter(x=>x!=null&&!isNaN(x));return v.length?+(v.reduce((a,b)=>a+b)/v.length).toFixed(1):null;}

function renderAll(){
  const{data,ranking,streaks}=DASH;
  if(!data.length){
    document.getElementById('empty').classList.remove('hidden');
    document.getElementById('dash').style.display='none';
    return;
  }
  document.getElementById('empty').classList.add('hidden');

  renderRanking(ranking);
  renderStreaks(streaks);
  renderCards(data);
  renderCharts(data);
  document.getElementById('dash').style.display='grid';
}

// ── Ranking ─────────────────────────────────────────────────────────────────
function renderRanking(ranking){
  const sec = document.getElementById('sec-ranking');
  if(ranking.length<2){sec.classList.add('hidden');return;}
  sec.classList.remove('hidden');
  const grid = document.getElementById('ranking-grid');

  const metrics = [
    {key:'avg_sleep',label:'Sueño',icon:'😴',higher:true},
    {key:'avg_steps',label:'Pasos',icon:'👟',higher:true,fmt:v=>Math.round(v).toLocaleString('es')},
    {key:'avg_hrv',label:'HRV',icon:'💓',higher:true},
    {key:'avg_readiness',label:'Readiness',icon:'⚡',higher:true},
    {key:'avg_hours',label:'Hrs Sueño',icon:'🌙',higher:true,fmt:v=>v+'h'},
  ];

  grid.innerHTML = ranking.map((r,i)=>{
    const wins = metrics.filter(m=>{
      const myVal = r[m.key];
      const otherBest = Math.max(...ranking.filter(x=>x.id!==r.id).map(x=>x[m.key]||0));
      return m.higher ? myVal > otherBest : myVal < otherBest;
    }).length;
    const isWinner = wins > metrics.length/2;

    return `<div class="rank-card${isWinner?' winner':''}">
      ${isWinner?'<div class="crown">👑</div>':''}
      <div class="rank-header">
        <div class="rank-avatar">${r.avatar}</div>
        <div><div class="rank-name">${r.name}</div><div class="rank-device">${wins}/${metrics.length} categorías</div></div>
      </div>
      <div class="rank-stats">
        ${metrics.map(m=>{
          const val = r[m.key];
          const allVals = ranking.map(x=>x[m.key]).filter(x=>x!=null);
          const isBest = m.higher ? val>=Math.max(...allVals) : val<=Math.min(...allVals);
          const display = val!=null ? (m.fmt?m.fmt(val):val) : '—';
          return `<div class="rank-stat"><div class="label">${m.icon} ${m.label}</div><div class="val${isBest?' best':''}">${display}</div></div>`;
        }).join('')}
      </div>
    </div>`;
  }).join('');
}

// ── Streaks ─────────────────────────────────────────────────────────────────
function renderStreaks(streaks){
  const sec = document.getElementById('sec-streaks');
  if(!streaks.length){sec.classList.add('hidden');return;}
  sec.classList.remove('hidden');

  const icons = {sleep_hours:'😴',steps:'👟',sleep_score:'⭐'};
  const labels = {sleep_hours:'Hrs Sueño Meta',steps:'Pasos Meta',sleep_score:'Sleep Score ≥75'};

  document.getElementById('streaks-grid').innerHTML = streaks.map(s=>`
    <div class="streak-card">
      <div class="streak-icon">${s.current_count>0?'🔥':'⏸️'}</div>
      <div class="streak-info">
        <div class="streak-label">${icons[s.streak_type]||''} ${labels[s.streak_type]||s.streak_type}</div>
        <div class="streak-count">${s.current_count} días</div>
        <div class="streak-best">Mejor: ${s.best_count} días</div>
      </div>
      <div class="streak-name">${s.avatar} ${s.name}</div>
    </div>
  `).join('');
}

// ── Summary Cards ──────────────────────────────────────────────────────────
function renderCards(data){
  const cards = [
    {icon:'😴',label:'Sueño Score',fn:d=>d.sleep_score,color:P.p,sub:'promedio'},
    {icon:'🌙',label:'Horas Sueño',fn:d=>d.sleep_hours,color:P.t,fmt:v=>v.toFixed(1)+'h',sub:'por noche'},
    {icon:'⚡',label:'Readiness',fn:d=>d.readiness_score,color:P.g,sub:'recuperación'},
    {icon:'👟',label:'Pasos/día',fn:d=>d.steps,color:P.o,fmt:v=>Math.round(v).toLocaleString('es'),sub:'promedio'},
    {icon:'💓',label:'HRV',fn:d=>d.hrv_avg,color:P.r,fmt:v=>Math.round(v)+'ms',sub:'promedio'},
    {icon:'🫀',label:'FC Reposo',fn:d=>d.rhr,color:P.a,fmt:v=>Math.round(v)+'bpm',sub:'promedio'},
    {icon:'🌡️',label:'Temp',fn:d=>d.temperature_deviation,color:P.pk,fmt:v=>(v>=0?'+':'')+v.toFixed(1)+'°',sub:'desviación'},
    {icon:'🫁',label:'SpO2',fn:d=>d.spo2,color:P.g,fmt:v=>v.toFixed(1)+'%',sub:'oxígeno'},
  ];

  document.getElementById('cards-grid').innerHTML = cards.map(c=>{
    const v = avg(data,c.fn);
    const display = v!=null ? (c.fmt?c.fmt(v):v) : '—';
    return `<div class="card"><div class="card-icon">${c.icon}</div>
      <div class="card-label">${c.label}</div>
      <div class="card-val" style="color:${c.color}">${display}</div>
      <div class="card-sub">${c.sub}</div></div>`;
  }).join('');
}

// ── Charts ──────────────────────────────────────────────────────────────────
function renderCharts(data){
  // Group by user
  const users = [...new Set(data.map(d=>d.name))];
  const multiUser = users.length > 1;

  // Group data by user
  const byUser = {};
  users.forEach(u=>{
    byUser[u] = data.filter(d=>d.name===u).sort((a,b)=>a.date.localeCompare(b.date));
  });

  // Common dates (union)
  const allDates = [...new Set(data.map(d=>d.date))].sort();
  const labels = allDates.map(d=>d.slice(5));

  function userDatasets(metricFn, chartType='line'){
    return users.map((u,i)=>{
      const ud = byUser[u];
      const dateMap = {};
      ud.forEach(d=>dateMap[d.date]=metricFn(d));
      const vals = allDates.map(d=>dateMap[d]??null);
      const color = userColors[i%userColors.length];
      return chartType==='line' ? ln(u,vals,color) : br(u,vals,color);
    });
  }

  const legend = multiUser ? {display:true,labels:{color:'#e8eaf4',boxWidth:12,padding:10}} : {display:false};

  // Sleep Score
  mk('ch-sleep',{type:'line',
    data:{labels,datasets:userDatasets(d=>d.sleep_score)},
    options:{...baseOpts('Score'),scales:{x:{grid,ticks:{maxTicksLimit:12}},y:{grid,min:0,max:100}},plugins:{tooltip:tip,legend}}});

  // Sleep Hours
  mk('ch-hours',{type:'bar',
    data:{labels,datasets:userDatasets(d=>d.sleep_hours?+d.sleep_hours.toFixed(1):null,'bar')},
    options:{...baseOpts('Horas'),plugins:{tooltip:tip,legend}}});

  // Sleep Stages (first user only or stacked per user)
  if(!multiUser){
    const u = users[0]; const ud = byUser[u];
    const sl = ud; const slLabels = sl.map(d=>d.date.slice(5));
    mk('ch-stages',{type:'bar',
      data:{labels:slLabels,datasets:[
        br('Profundo',sl.map(s=>s.deep_sleep_hours?+s.deep_sleep_hours.toFixed(1):0),P.a),
        br('REM',sl.map(s=>s.rem_sleep_hours?+s.rem_sleep_hours.toFixed(1):0),P.p),
        br('Ligero',sl.map(s=>s.light_sleep_hours?+s.light_sleep_hours.toFixed(1):0),P.t),
      ]},
      options:{responsive:true,maintainAspectRatio:false,
        scales:{x:{stacked:true,grid},y:{stacked:true,grid,title:{display:true,text:'Horas',color:'#4e5370'}}},
        plugins:{tooltip:tip,legend:{display:true,labels:{color:'#e8eaf4',boxWidth:12}}}}});
  } else {
    mk('ch-stages',{type:'bar',
      data:{labels,datasets:userDatasets(d=>{
        return (d.deep_sleep_hours||0)+(d.rem_sleep_hours||0)+(d.light_sleep_hours||0);
      },'bar')},
      options:{...baseOpts('Horas total'),plugins:{tooltip:tip,legend}}});
  }

  // Sleep Debt — exponential decay model (matches Oura's algorithm).
  // Recent nights weigh more; older debt decays ~10% per day.
  {
    const DECAY = 0.9; // each day, previous debt retains 90%
    const datasets = users.map((u,i)=>{
      const ud = byUser[u];
      const goal = USERS.find(x=>x.name===u)?.sleep_goal || 8;
      const dateMap = {};
      let debt = 0;
      ud.forEach(d=>{
        if(d.sleep_hours != null && d.sleep_hours > 0){
          const deficit = goal - d.sleep_hours; // positive = slept less than needed
          debt = Math.max(0, debt * DECAY + deficit);
        }
        dateMap[d.date] = +debt.toFixed(1);
      });
      return ln(u, allDates.map(d=>dateMap[d]??null), userColors[i%userColors.length]);
    });
    mk('ch-debt',{type:'line',data:{labels,datasets},
      options:{...baseOpts('Horas'),plugins:{tooltip:tip,legend}}});
  }

  // Readiness
  mk('ch-ready',{type:'line',
    data:{labels,datasets:userDatasets(d=>d.readiness_score)},
    options:{...baseOpts('Score'),scales:{x:{grid,ticks:{maxTicksLimit:12}},y:{grid,min:0,max:100}},plugins:{tooltip:tip,legend}}});

  // Temperature
  mk('ch-temp',{type:'line',
    data:{labels,datasets:userDatasets(d=>d.temperature_deviation)},
    options:{...baseOpts('°C desviación'),plugins:{tooltip:tip,legend}}});

  // Steps
  mk('ch-steps',{type:'bar',
    data:{labels,datasets:userDatasets(d=>d.steps,'bar')},
    options:{...baseOpts('Pasos'),plugins:{tooltip:tip,legend}}});

  // SpO2
  mk('ch-spo2',{type:'line',
    data:{labels,datasets:userDatasets(d=>d.spo2)},
    options:{...baseOpts('%'),scales:{x:{grid,ticks:{maxTicksLimit:12}},y:{grid,suggestedMin:90,suggestedMax:100}},plugins:{tooltip:tip,legend}}});

  // HRV
  mk('ch-hrv',{type:'line',
    data:{labels,datasets:userDatasets(d=>d.hrv_avg?Math.round(d.hrv_avg):null)},
    options:{...baseOpts('ms'),plugins:{tooltip:tip,legend}}});

  // RHR
  mk('ch-rhr',{type:'line',
    data:{labels,datasets:userDatasets(d=>d.rhr)},
    options:{...baseOpts('BPM'),plugins:{tooltip:tip,legend}}});

  // Activity breakdown
  if(!multiUser){
    const ud = byUser[users[0]];
    mk('ch-act',{type:'bar',
      data:{labels:ud.map(d=>d.date.slice(5)),datasets:[
        br('Alta',ud.map(d=>d.high_activity_min||0),P.r),
        br('Media',ud.map(d=>d.medium_activity_min||0),P.o),
        br('Baja',ud.map(d=>d.low_activity_min||0),P.g),
      ]},
      options:{responsive:true,maintainAspectRatio:false,
        scales:{x:{stacked:true,grid,ticks:{maxTicksLimit:14}},y:{stacked:true,grid,title:{display:true,text:'Min',color:'#4e5370'}}},
        plugins:{tooltip:tip,legend:{display:true,labels:{color:'#e8eaf4',boxWidth:12}}}}});
  } else {
    mk('ch-act',{type:'bar',
      data:{labels,datasets:userDatasets(d=>(d.high_activity_min||0)+(d.medium_activity_min||0),'bar')},
      options:{...baseOpts('Minutos actividad'),plugins:{tooltip:tip,legend}}});
  }
}

// ── Settings ────────────────────────────────────────────────────────────────
async function openSettings(){
  USERS = await api('/api/users');
  const c = document.getElementById('settings-users');
  c.innerHTML = '<h3>Usuarios</h3>' + USERS.map(u=>`
    <div class="setting-user">
      <div class="setting-user-left">
        <span class="av">${u.avatar}</span>
        <div><div class="name">${u.name}</div><div class="dev">${u.device}</div></div>
      </div>
      <div class="setting-user-right">
        ${u.device==='oura' ? `<span class="token-status ${u.has_token?'ok':'no'}">${u.has_token?'✓ Token':'✗ Sin token'}</span>` : ''}
        ${u.device==='oura' && !u.has_token ? `<button class="btn btn-primary" onclick="promptToken(${u.id})">Conectar</button>` : ''}
      </div>
    </div>
  `).join('');

  // CSV user dropdown
  const csvSel = document.getElementById('csv-user');
  csvSel.innerHTML = USERS.map(u=>`<option value="${u.id}">${u.avatar} ${u.name}</option>`).join('');

  document.getElementById('settings-modal').classList.remove('hidden');
}

function closeSettings(){document.getElementById('settings-modal').classList.add('hidden');}

async function promptToken(uid){
  const token = prompt('Pega tu token de Oura:');
  if(!token) return;
  try{
    await api('/api/users/token',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({user_id:uid,token})});
    alert('✅ Token conectado');
    openSettings();
  }catch(e){alert('Token inválido: '+e.message);}
}

async function addUserFromSettings(){
  const name = document.getElementById('set-name').value.trim();
  if(!name) return;
  await api('/api/users',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({name,device:document.getElementById('set-device').value,
      avatar:document.getElementById('set-avatar').value})});
  USERS = await api('/api/users');
  populateFilters();
  openSettings();
  document.getElementById('set-name').value='';
}

async function uploadCSV(){
  const uid = document.getElementById('csv-user').value;
  const file = document.getElementById('csv-file').files[0];
  const msg = document.getElementById('csv-msg');
  msg.textContent='';
  if(!file){msg.textContent='Selecciona un archivo CSV';return;}
  const form = new FormData();
  form.append('file', file);
  try{
    const r = await fetch(`/api/upload-csv?user_id=${uid}`,{method:'POST',body:form});
    const d = await r.json();
    if(d.ok){
      msg.style.color='var(--green)';
      msg.textContent=`✅ ${d.rows} registros importados`;
      await loadDash();
    } else {
      msg.style.color='var(--red)';
      msg.textContent=d.error||'Error';
    }
  }catch(e){msg.style.color='var(--red)';msg.textContent=e.message;}
}

// ── Start ───────────────────────────────────────────────────────────────────
init();
