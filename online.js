/* =========================================================
   ARKANOID NEÓN — MÓDULO ONLINE (FIREBASE REALTIME DB)
   - 4 Rankings Globales (Campaña, Pesadilla, Infinito, 1v1)
   - Estilo Arcade Clásico: cada partida guarda su propia marca y nombre
   - Duelo 1 vs 1 con Salas, Apuestas 💎, Ataques y Anti-Abandono
   ========================================================= */
(() => {
  'use strict';

  const DB_URL = 'https://arkanoid-neon-default-rtdb.firebaseio.com';
  const BET_OPTIONS = [0, 10, 25, 50, 100];
  const NAME_KEY = 'arkanoid_neon_online_name';
  const PID_KEY = 'arkanoid_neon_online_pid';

  let playerName = (localStorage.getItem(NAME_KEY) || 'NEO').toUpperCase().slice(0, 10);
  let playerId = localStorage.getItem(PID_KEY);
  if (!playerId) {
    playerId = 'p_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    localStorage.setItem(PID_KEY, playerId);
  }

  // Última partida jugada para poder actualizar su nombre exacto al tocar "Guardar Marca"
  let lastRun = null; // { board, runId, score, meta }

  // Estado del Duelo 1v1
  const duel = {
    active: false,
    inLobby: false,
    code: null,
    role: null, // 'p1' | 'p2'
    bet: 0,
    betDeducted: false,
    resolved: false,
    skipNextEndlessSubmit: false,
    pollTimer: null,
    attacksSent: 0,
    lastRivalAttacks: 0,
    rivalName: 'RIVAL'
  };

  let currentRankTab = 'campaign';

  // --- Utilidades Firebase REST ---
  async function fbGet(path) {
    const res = await fetch(`${DB_URL}/${path}.json`, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  async function fbPut(path, data) {
    const res = await fetch(`${DB_URL}/${path}.json`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  async function fbPatch(path, data) {
    const res = await fetch(`${DB_URL}/${path}.json`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  function genCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let s = '';
    for (let i = 0; i < 4; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }

  function genRunId() {
    return 'r_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  }

  function safeGame() {
    return window.ArkanoidGame || null;
  }

  function sanitizeName(raw) {
    return String(raw || '').toUpperCase().replace(/[^A-Z0-9 _-]/g, '').trim().slice(0, 10) || 'NEO';
  }

  function syncNameInputs() {
    const duelInput = document.getElementById('onNameInput');
    const rankInput = document.getElementById('onRankNameInput');
    const endInput = document.getElementById('onEndNameInput');
    if (duelInput && duelInput.value !== playerName) duelInput.value = playerName;
    if (rankInput && rankInput.value !== playerName) rankInput.value = playerName;
    if (endInput && endInput.value !== playerName) endInput.value = playerName;
  }

  function setDefaultPlayerName(newName) {
    playerName = sanitizeName(newName);
    localStorage.setItem(NAME_KEY, playerName);
    syncNameInputs();
  }

  // Guarda o actualiza el nombre de la partida que acaba de terminar en Firebase
  async function saveLastRunWithName(chosenName) {
    const cleanName = sanitizeName(chosenName);
    setDefaultPlayerName(cleanName);
    if (!lastRun) return;

    const { board, runId, score, meta } = lastRun;
    try {
      await fbPut(`rankings/${board}/${runId}`, {
        playerId,
        name: cleanName,
        score,
        meta,
        updatedAt: Date.now()
      });
      safeGame()?.notify('RANKING GLOBAL', `${cleanName} • ${score.toLocaleString('es-AR')} PTS`, '🌍');
    } catch {
      safeGame()?.notify('SIN CONEXIÓN', 'No se pudo subir al Ranking Global', '⚠️');
    }
  }

  // --- Inyección de Estilos y Pantallas Online ---
  function injectUI() {
    const stage = document.getElementById('phoneStage');
    if (!stage || document.getElementById('onlineDuelOverlay')) return;

    const style = document.createElement('style');
    style.textContent = `
      .on-tabs { display:grid; grid-template-columns:repeat(4,1fr); gap:5px; width:100%; }
      .on-tab { padding:8px 4px; border-radius:9px; border:1px solid rgba(0,243,255,0.35); background:rgba(12,19,46,0.9); color:#93a6cf; font-family:var(--font-display); font-size:0.62rem; font-weight:900; cursor:pointer; }
      .on-tab.active { background:rgba(0,243,255,0.22); color:#fff; border-color:#00f3ff; box-shadow:0 0 10px rgba(0,243,255,0.35); }
      .on-card { width:100%; padding:12px; border-radius:12px; background:rgba(12,19,46,0.9); border:1px solid rgba(0,243,255,0.32); display:flex; flex-direction:column; gap:8px; }
      .on-bets { display:grid; grid-template-columns:repeat(5,1fr); gap:5px; }
      .on-bet { padding:8px 2px; border-radius:8px; border:1px solid rgba(125,211,252,0.35); background:#081028; color:#93a6cf; font-family:var(--font-display); font-size:0.68rem; font-weight:900; cursor:pointer; }
      .on-bet.active { border-color:#ffe600; color:#ffe600; background:rgba(255,230,0,0.16); }
      .on-code-big { font-family:var(--font-display); font-size:2rem; letter-spacing:0.22em; color:#ffe600; text-shadow:0 0 14px rgba(255,230,0,0.5); text-align:center; padding:8px; background:#040818; border-radius:10px; border:1.5px dashed #ffe600; cursor:pointer; }
      .on-duel-hud { position:absolute; top:96px; left:8px; right:8px; z-index:9; display:none; align-items:center; justify-content:space-between; gap:6px; padding:5px 10px; border-radius:9px; background:rgba(28,8,34,0.92); border:1.5px solid #ff2a85; box-shadow:0 0 12px rgba(255,42,133,0.45); font-family:var(--font-display); font-size:0.66rem; pointer-events:none; }
      .on-duel-hud.show { display:flex; }
      .on-duel-hud.hit { animation: onHitFlash 0.35s ease; }
      @keyframes onHitFlash { 0%,100% { border-color:#ff2a85; } 50% { border-color:#ffe600; background:rgba(255,42,133,0.45); } }
      .on-status { font-size:0.74rem; color:#7dd3fc; text-align:center; min-height:18px; }
      .on-player-row { display:flex; justify-content:space-between; align-items:center; padding:8px 10px; border-radius:9px; background:#060c22; border:1px solid rgba(255,255,255,0.12); font-size:0.78rem; }
      #onRankList .rank-row { grid-template-columns: 34px minmax(72px, 110px) 1fr auto; }
      #onRankList .rank-name { letter-spacing: 0.05em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    `;
    document.head.appendChild(style);

    // 1. Botones en el Menú Principal
    const modeStack = document.querySelector('#startOverlay .mode-stack');
    if (modeStack) {
      const duelBtn = document.createElement('button');
      duelBtn.id = 'openDuelBtn';
      duelBtn.type = 'button';
      duelBtn.className = 'arcade-btn hero-btn';
      duelBtn.style.cssText = 'border-color:#ffe600;background:linear-gradient(135deg,rgba(255,230,0,0.2),rgba(255,123,0,0.2));';
      duelBtn.innerHTML = '<span>⚔️ DUELO 1 VS 1 ONLINE</span><small>Salas por código • Apuestas 💎 • Ataques en vivo</small>';
      duelBtn.addEventListener('click', openDuelLobby);
      modeStack.appendChild(duelBtn);
    }

    const oldRankBtn = document.getElementById('openRankBtn');
    if (oldRankBtn) {
      const clone = oldRankBtn.cloneNode(true);
      clone.innerHTML = '<span class="tile-icon">🌍</span><span>Ranking Global</span>';
      oldRankBtn.parentNode.replaceChild(clone, oldRankBtn);
      clone.addEventListener('click', openGlobalRank);
    }

    // 2. Caja de nombre online en pantalla Fin de Partida (si el puntaje no entró al Top 5 local)
    const endBody = document.querySelector('#endOverlay .fs-body');
    if (endBody && !document.getElementById('onEndGlobalBox')) {
      const endBox = document.createElement('div');
      endBox.id = 'onEndGlobalBox';
      endBox.className = 'on-card';
      endBox.style.display = 'none';
      endBox.innerHTML = `
        <span class="section-label">Guardar en Ranking Global</span>
        <div class="code-row">
          <input id="onEndNameInput" class="code-input" maxlength="10" value="${playerName}" placeholder="TU NOMBRE" style="text-transform:uppercase;font-weight:900" />
          <button id="onEndNameSaveBtn" class="arcade-btn primary sm" style="width:auto;padding:10px 14px" type="button">Guardar</button>
        </div>
      `;
      endBody.appendChild(endBox);

      document.getElementById('onEndNameSaveBtn').addEventListener('click', () => {
        const val = document.getElementById('onEndNameInput').value;
        saveLastRunWithName(val);
        endBox.style.display = 'none';
      });
    }

    // 3. Barra HUD del Rival en vivo
    const hudBar = document.createElement('div');
    hudBar.id = 'onDuelHud';
    hudBar.className = 'on-duel-hud';
    hudBar.innerHTML = `
      <span id="onRivalLabel" style="color:#ff8bc2">⚔️ RIVAL: 0</span>
      <span id="onPoolLabel" style="color:#ffe600">💎 0</span>
      <span id="onRivalLives" style="color:#2cff7b">❤️❤️❤️</span>
    `;
    stage.appendChild(hudBar);

    // 4. Pantalla Ranking Global (4 Pestañas + Nombre por defecto)
    const rankSec = document.createElement('section');
    rankSec.id = 'onlineRankOverlay';
    rankSec.className = 'fs-screen hidden';
    rankSec.innerHTML = `
      <div class="fs-header">
        <button id="onRankBackBtn" class="fs-back-btn" type="button">◀ VOLVER</button>
        <h2 class="fs-header-title">RANKING GLOBAL</h2>
        <span class="version-tag">TOP 20</span>
      </div>
      <div class="fs-body">
        <div class="on-card">
          <span class="section-label">Tu Nombre por Defecto</span>
          <div class="code-row">
            <input id="onRankNameInput" class="code-input" maxlength="10" value="${playerName}" placeholder="TU NOMBRE" style="text-transform:uppercase;font-weight:900" />
            <button id="onRankNameSaveBtn" class="arcade-btn primary sm" style="width:auto;padding:10px 14px" type="button">Guardar</button>
          </div>
        </div>
        <div class="on-tabs" id="onRankTabs">
          <button type="button" class="on-tab active" data-tab="campaign">Campaña</button>
          <button type="button" class="on-tab" data-tab="pesadilla">Pesadilla</button>
          <button type="button" class="on-tab" data-tab="endless">Infinito</button>
          <button type="button" class="on-tab" data-tab="duel">1 vs 1</button>
        </div>
        <p id="onRankStatus" class="on-status">Conectando con Firebase...</p>
        <div id="onRankList" class="list-stack"></div>
      </div>
    `;
    stage.appendChild(rankSec);

    // 5. Pantalla Duelo 1 vs 1
    const duelSec = document.createElement('section');
    duelSec.id = 'onlineDuelOverlay';
    duelSec.className = 'fs-screen hidden';
    duelSec.innerHTML = `
      <div class="fs-header">
        <button id="onDuelBackBtn" class="fs-back-btn" type="button">◀ VOLVER</button>
        <h2 class="fs-header-title">DUELO 1 VS 1</h2>
        <div id="onDuelWallet" class="wallet-badge">💎 0</div>
      </div>
      <div class="fs-body">
        <div class="on-card">
          <span class="section-label">Tu Nombre Arcade</span>
          <div class="code-row">
            <input id="onNameInput" class="code-input" maxlength="10" value="${playerName}" placeholder="TU NOMBRE" style="text-transform:uppercase;font-weight:900" />
            <button id="onDuelNameSaveBtn" class="arcade-btn primary sm" style="width:auto;padding:10px 14px" type="button">Guardar</button>
          </div>
        </div>

        <div id="onSetupBox" style="display:flex;flex-direction:column;gap:10px">
          <div class="on-card">
            <span class="section-label">Apuesta de Cristales (Ganador lleva x2)</span>
            <div class="on-bets" id="onBetBar">
              ${BET_OPTIONS.map((b, i) => `<button type="button" class="on-bet ${i === 0 ? 'active' : ''}" data-bet="${b}">${b === 0 ? 'FREE' : b + '💎'}</button>`).join('')}
            </div>
            <button id="onCreateRoomBtn" class="arcade-btn primary" type="button">➕ Crear Sala Nueva</button>
          </div>

          <div class="on-card">
            <span class="section-label">Unirse con Código de Amigo</span>
            <div class="code-row">
              <input id="onJoinInput" class="code-input" maxlength="4" placeholder="EJ: K7P2" style="text-transform:uppercase;text-align:center;font-weight:900;letter-spacing:0.2em" />
              <button id="onJoinRoomBtn" class="arcade-btn pink sm" style="width:auto;padding:10px 14px" type="button">Unirse</button>
            </div>
          </div>
        </div>

        <div id="onRoomBox" class="on-card" style="display:none">
          <span class="section-label">Código de Sala (tocá para copiar)</span>
          <div id="onRoomCodeBig" class="on-code-big">----</div>
          <div id="onRoomBetInfo" class="on-status" style="color:#ffe600">Apuesta: Amistoso (0 💎)</div>
          <div id="onP1Row" class="on-player-row"><span>Jugador 1</span><span>...</span></div>
          <div id="onP2Row" class="on-player-row"><span>Esperando rival...</span><span>⏳</span></div>
          <button id="onReadyBtn" class="arcade-btn primary" type="button">⚡ ESTOY LISTO</button>
          <button id="onLeaveRoomBtn" class="arcade-btn secondary sm" type="button">Salir de la Sala</button>
        </div>

        <p id="onDuelStatus" class="on-status">Combo x6 o Fiebre Neón envía una fila extra al rival.</p>
      </div>
    `;
    stage.appendChild(duelSec);

    // Eventos UI Ranking
    document.getElementById('onRankBackBtn').addEventListener('click', () => {
      rankSec.classList.add('hidden');
      safeGame()?.goMenu();
    });
    document.getElementById('onRankTabs').addEventListener('click', (e) => {
      const btn = e.target.closest('.on-tab');
      if (!btn) return;
      currentRankTab = btn.dataset.tab;
      document.querySelectorAll('#onRankTabs .on-tab').forEach(b => b.classList.toggle('active', b === btn));
      loadGlobalRank();
    });
    document.getElementById('onRankNameSaveBtn').addEventListener('click', () => {
      const val = document.getElementById('onRankNameInput').value;
      setDefaultPlayerName(val);
      safeGame()?.notify('NOMBRE GUARDADO', `Próximas partidas: ${playerName}`, '✅');
    });

    // Eventos UI Duelo
    document.getElementById('onNameInput').addEventListener('input', (e) => {
      setDefaultPlayerName(e.target.value);
    });
    document.getElementById('onDuelNameSaveBtn').addEventListener('click', () => {
      const val = document.getElementById('onNameInput').value;
      setDefaultPlayerName(val);
      setDuelStatus(`Nombre guardado: ${playerName}`);
    });

    // Al guardar las 3 iniciales al terminar una partida, actualizar ESA partida específica en Firebase
    const saveInitialsBtn = document.getElementById('saveInitialsBtn');
    if (saveInitialsBtn) {
      saveInitialsBtn.addEventListener('click', () => {
        const l0 = document.getElementById('let0')?.textContent || '';
        const l1 = document.getElementById('let1')?.textContent || '';
        const l2 = document.getElementById('let2')?.textContent || '';
        const initials = (l0 + l1 + l2).trim();
        if (initials.length === 3) {
          saveLastRunWithName(initials);
        }
      });
    }

    document.getElementById('onBetBar').addEventListener('click', (e) => {
      const btn = e.target.closest('.on-bet');
      if (!btn) return;
      duel.bet = Number(btn.dataset.bet);
      document.querySelectorAll('#onBetBar .on-bet').forEach(b => b.classList.toggle('active', b === btn));
    });

    document.getElementById('onCreateRoomBtn').addEventListener('click', createRoom);
    document.getElementById('onJoinRoomBtn').addEventListener('click', joinRoom);
    document.getElementById('onReadyBtn').addEventListener('click', markReady);
    document.getElementById('onLeaveRoomBtn').addEventListener('click', leaveRoom);
    document.getElementById('onDuelBackBtn').addEventListener('click', () => {
      leaveRoom();
      duelSec.classList.add('hidden');
      safeGame()?.goMenu();
    });
    document.getElementById('onRoomCodeBig').addEventListener('click', () => {
      if (!duel.code) return;
      navigator.clipboard?.writeText(duel.code).catch(() => {});
      setDuelStatus(`¡Código ${duel.code} copiado! Pasáselo a tu rival.`);
    });
  }

  function setDuelStatus(msg) {
    const el = document.getElementById('onDuelStatus');
    if (el) el.textContent = msg;
  }

  // --- RANKINGS GLOBALES ---
  function openGlobalRank() {
    document.getElementById('startOverlay')?.classList.add('hidden');
    document.getElementById('onlineRankOverlay').classList.remove('hidden');
    syncNameInputs();
    loadGlobalRank();
  }

  async function loadGlobalRank() {
    const listEl = document.getElementById('onRankList');
    const stEl = document.getElementById('onRankStatus');
    listEl.innerHTML = '';
    stEl.textContent = 'Cargando desde Firebase...';
    try {
      const data = await fbGet(`rankings/${currentRankTab}`);
      const arr = data ? Object.values(data) : [];
      arr.sort((a, b) => (currentRankTab === 'duel' ? (b.wins - a.wins || b.score - a.score) : b.score - a.score));
      const top = arr.slice(0, 20);
      stEl.textContent = top.length ? `Mostrando Top ${top.length} mundial` : 'Sé el primero en entrar a este ranking.';
      top.forEach((it, idx) => {
        const row = document.createElement('div');
        row.className = 'rank-row';
        const val = currentRankTab === 'duel' ? `${it.wins || 0}V` : (it.score || 0).toLocaleString('es-AR');
        row.innerHTML = `
          <span class="rank-pos">#${idx + 1}</span>
          <span class="rank-name">${String(it.name || 'NEO').slice(0, 10)}</span>
          <span class="rank-meta">${it.meta || ''}</span>
          <span class="rank-pts">${val}</span>
        `;
        listEl.appendChild(row);
      });
    } catch {
      stEl.textContent = 'Sin conexión a internet — jugá offline y subí tu marca al volver.';
    }
  }

  async function submitScore(board, score, meta, isDuelWin = false) {
    try {
      if (board === 'duel') {
        const prev = await fbGet(`rankings/duel/${playerId}`);
        const wins = (prev?.wins || 0) + (isDuelWin ? 1 : 0);
        const bestScore = Math.max(prev?.score || 0, score);
        await fbPut(`rankings/duel/${playerId}`, {
          name: playerName,
          wins,
          score: bestScore,
          meta: `${wins} victorias`,
          updatedAt: Date.now()
        });
      } else {
        // Modo arcade clásico: cada partida tiene su propio ID único y nunca pisa las anteriores
        const runId = genRunId();
        lastRun = { board, runId, score, meta };
        await fbPut(`rankings/${board}/${runId}`, {
          playerId,
          name: playerName,
          score,
          meta,
          updatedAt: Date.now()
        });
      }
    } catch { /* offline: si luego guarda iniciales con conexión, saveLastRunWithName reintenta */ }
  }

  // --- DUELO 1 VS 1 ---
  function openDuelLobby() {
    document.getElementById('startOverlay')?.classList.add('hidden');
    const sec = document.getElementById('onlineDuelOverlay');
    sec.classList.remove('hidden');
    syncNameInputs();
    const c = safeGame()?.getCrystals() || 0;
    document.getElementById('onDuelWallet').textContent = `💎 ${c}`;
    document.getElementById('onSetupBox').style.display = 'flex';
    document.getElementById('onRoomBox').style.display = 'none';
  }

  async function createRoom() {
    const g = safeGame();
    const myCrystals = g?.getCrystals() || 0;
    if (myCrystals < duel.bet) {
      setDuelStatus(`Necesitás ${duel.bet} 💎 para crear esta apuesta.`);
      return;
    }
    setDuelStatus('Creando sala...');
    try {
      const code = genCode();
      const roomData = {
        bet: duel.bet,
        status: 'waiting',
        createdAt: Date.now(),
        p1: { id: playerId, name: playerName, ready: false, score: 0, lives: 3, alive: true, attacksSent: 0, lastPing: Date.now() }
      };
      await fbPut(`rooms/${code}`, roomData);
      enterRoomUI(code, 'p1', duel.bet);
    } catch {
      setDuelStatus('Error de conexión con Firebase. Revisá tu internet.');
    }
  }

  async function joinRoom() {
    const code = (document.getElementById('onJoinInput').value || '').trim().toUpperCase();
    if (code.length !== 4) {
      setDuelStatus('Ingresá un código de 4 caracteres.');
      return;
    }
    setDuelStatus(`Buscando sala ${code}...`);
    try {
      const room = await fbGet(`rooms/${code}`);
      if (!room || !room.p1) { setDuelStatus('Esa sala no existe.'); return; }
      if (room.status !== 'waiting' || (room.p2 && room.p2.id !== playerId)) {
        setDuelStatus('La sala ya está llena o en curso.');
        return;
      }
      const myCrystals = safeGame()?.getCrystals() || 0;
      const bet = room.bet || 0;
      if (myCrystals < bet) {
        setDuelStatus(`Esta sala apuesta ${bet} 💎 y tenés ${myCrystals} 💎.`);
        return;
      }
      await fbPatch(`rooms/${code}`, {
        p2: { id: playerId, name: playerName, ready: false, score: 0, lives: 3, alive: true, attacksSent: 0, lastPing: Date.now() }
      });
      enterRoomUI(code, 'p2', bet);
    } catch {
      setDuelStatus('No se pudo conectar con Firebase.');
    }
  }

  function enterRoomUI(code, role, bet) {
    duel.code = code;
    duel.role = role;
    duel.bet = bet;
    duel.inLobby = true;
    duel.active = false;
    duel.betDeducted = false;
    duel.resolved = false;
    duel.skipNextEndlessSubmit = false;
    duel.attacksSent = 0;
    duel.lastRivalAttacks = 0;

    document.getElementById('onSetupBox').style.display = 'none';
    document.getElementById('onRoomBox').style.display = 'flex';
    document.getElementById('onRoomCodeBig').textContent = code;
    document.getElementById('onRoomBetInfo').textContent = bet > 0 ? `Apuesta: ${bet} 💎 c/u (Pozo: ${bet * 2} 💎)` : 'Modo Amistoso (Sin apuesta)';
    document.getElementById('onReadyBtn').disabled = false;
    document.getElementById('onReadyBtn').textContent = '⚡ ESTOY LISTO';
    setDuelStatus('Pasá el código y toquen "Estoy Listo" para arrancar.');
    startPolling();
  }

  async function markReady() {
    if (!duel.code || !duel.role) return;
    document.getElementById('onReadyBtn').disabled = true;
    document.getElementById('onReadyBtn').textContent = '✓ LISTO — ESPERANDO...';
    try {
      await fbPatch(`rooms/${duel.code}/${duel.role}`, { ready: true, lastPing: Date.now() });
    } catch {}
  }

  function leaveRoom() {
    stopPolling();
    if (duel.code && duel.role) {
      fbPatch(`rooms/${duel.code}/${duel.role}`, { alive: false, ready: false }).catch(() => {});
    }
    duel.inLobby = false;
    duel.active = false;
    duel.code = null;
    duel.role = null;
    document.getElementById('onDuelHud')?.classList.remove('show');
    document.getElementById('onSetupBox').style.display = 'flex';
    document.getElementById('onRoomBox').style.display = 'none';
  }

  function startPolling() {
    stopPolling();
    duel.pollTimer = setInterval(syncRoomTick, 1200);
    syncRoomTick();
  }

  function stopPolling() {
    if (duel.pollTimer) { clearInterval(duel.pollTimer); duel.pollTimer = null; }
  }

  async function syncRoomTick() {
    if (!duel.code) return;
    try {
      const room = await fbGet(`rooms/${duel.code}`);
      if (!room) return;
      const meKey = duel.role;
      const rivKey = meKey === 'p1' ? 'p2' : 'p1';
      const riv = room[rivKey];

      if (duel.inLobby && !duel.active) {
        document.getElementById('onP1Row').innerHTML = `<span>${room.p1?.name || 'P1'}</span><span>${room.p1?.ready ? '✅ LISTO' : '⏳'}</span>`;
        document.getElementById('onP2Row').innerHTML = room.p2
          ? `<span>${room.p2.name}</span><span>${room.p2.ready ? '✅ LISTO' : '⏳'}</span>`
          : `<span>Esperando rival...</span><span>⏳</span>`;

        if (room.p1?.ready && room.p2?.ready) {
          if (meKey === 'p1' && room.status === 'waiting') {
            await fbPatch(`rooms/${duel.code}`, { status: 'playing', startedAt: Date.now() });
          }
          beginDuelMatch(riv?.name || 'RIVAL');
        }
        return;
      }

      if (duel.active && !duel.resolved) {
        const g = safeGame();
        const stats = g?.getLiveStats() || { score: 0, lives: 0 };
        await fbPatch(`rooms/${duel.code}/${meKey}`, {
          score: stats.score,
          lives: stats.lives,
          alive: stats.lives > 0,
          attacksSent: duel.attacksSent,
          lastPing: Date.now()
        });

        if (riv) {
          duel.rivalName = riv.name || 'RIVAL';
          document.getElementById('onRivalLabel').textContent = `⚔️ ${duel.rivalName}: ${(riv.score || 0).toLocaleString('es-AR')}`;
          document.getElementById('onPoolLabel').textContent = duel.bet > 0 ? `Pozo ${duel.bet * 2} 💎` : 'AMISTOSO';
          document.getElementById('onRivalLives').textContent = '❤️'.repeat(Math.max(0, riv.lives || 0)) || '💀';

          if ((riv.attacksSent || 0) > duel.lastRivalAttacks) {
            const diff = riv.attacksSent - duel.lastRivalAttacks;
            duel.lastRivalAttacks = riv.attacksSent;
            const hud = document.getElementById('onDuelHud');
            hud.classList.remove('hit'); void hud.offsetWidth; hud.classList.add('hit');
            g?.receiveAttack(diff);
          }

          const disconnected = riv.lastPing && (Date.now() - riv.lastPing > 10000);
          if (riv.alive === false || disconnected) {
            resolveDuel(true, disconnected ? 'Rival desconectado' : '¡Derrotaste a tu rival!');
          }
        }
      }
    } catch { /* reintentará en el siguiente tick */ }
  }

  function beginDuelMatch(rivalName) {
    const g = safeGame();
    if (!g) return;
    duel.inLobby = false;
    duel.active = true;
    duel.rivalName = rivalName;
    if (!duel.betDeducted && duel.bet > 0) {
      g.addCrystals(-duel.bet);
      duel.betDeducted = true;
    }
    document.getElementById('onlineDuelOverlay').classList.add('hidden');
    document.getElementById('onDuelHud').classList.add('show');
    g.startDuel();
  }

  function resolveDuel(iWon, reason) {
    if (duel.resolved) return;
    duel.resolved = true;
    duel.active = false;
    stopPolling();
    document.getElementById('onDuelHud')?.classList.remove('show');

    const g = safeGame();
    const stats = g?.getLiveStats() || { score: 0 };
    if (duel.code && duel.role) {
      fbPatch(`rooms/${duel.code}/${duel.role}`, { alive: iWon, score: stats.score, lastPing: Date.now() }).catch(() => {});
    }

    if (iWon) {
      const prize = duel.bet * 2;
      if (prize > 0) g?.addCrystals(prize);
      submitScore('duel', stats.score, '', true);
      g?.notify('¡GANASTE EL DUELO!', prize > 0 ? `${reason} (+${prize} 💎)` : reason, '🏆');
      duel.skipNextEndlessSubmit = true;
      g?.finishDuelUI(true, `${reason} vs ${duel.rivalName}`);
    } else {
      g?.notify('DUELO PERDIDO', duel.bet > 0 ? `Perdiste ${duel.bet} 💎` : reason, '💀');
    }
  }

  // Protección anti-abandono al cerrar pestaña/app
  window.addEventListener('pagehide', () => {
    if (duel.active && duel.code && duel.role) {
      fetch(`${DB_URL}/rooms/${duel.code}/${duel.role}.json`, {
        method: 'PATCH',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alive: false, lives: 0 })
      }).catch(() => {});
    }
  });

  // --- API Pública para conectar con index.html ---
  window.ArkanoidOnline = {
    isDuelActive: () => duel.active,
    sendAttack(count = 1) {
      if (!duel.active) return;
      duel.attacksSent += count;
      safeGame()?.notify('⚔️ ¡ATAQUE ENVIADO!', `Mandaste +${count} fila(s) a ${duel.rivalName}`, '🔥');
    },
    onRunEnd({ mode, difficulty, score, levelIndex, waveNumber }) {
      const endBox = document.getElementById('onEndGlobalBox');
      if (endBox) endBox.style.display = 'none';
      lastRun = null;

      if (duel.skipNextEndlessSubmit) {
        duel.skipNextEndlessSubmit = false;
        return;
      }
      if (duel.active && !duel.resolved) {
        resolveDuel(false, 'Te quedaste sin vidas');
        return;
      }
      if (!score || score <= 0 || mode === 'custom') return;

      let board = 'campaign';
      let meta = '';
      if (mode === 'endless') {
        board = 'endless';
        meta = `Ol ${waveNumber}`;
      } else if (difficulty === 'pesadilla') {
        board = 'pesadilla';
        const w = Math.floor(Math.min(levelIndex, 31) / 8) + 1;
        const l = (Math.min(levelIndex, 31) % 8) + 1;
        meta = `M${w}-${l}`;
      } else {
        board = 'campaign';
        const w = Math.floor(Math.min(levelIndex, 31) / 8) + 1;
        const l = (Math.min(levelIndex, 31) % 8) + 1;
        meta = `M${w}-${l}`;
      }

      submitScore(board, score, meta);

      // Si el cuadro local de 3 iniciales quedó oculto, mostrar el selector online
      const initBox = document.getElementById('initialsBox');
      if (endBox && (!initBox || initBox.style.display === 'none')) {
        syncNameInputs();
        endBox.style.display = 'flex';
      }
    }
  };

  window.addEventListener('DOMContentLoaded', injectUI);
})();
