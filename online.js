/* =========================================================
   ARKANOID NEÓN — MÓDULO ONLINE V4.4 (FIREBASE REALTIME DB)
   - Registro único de Nick al inicio (y cambio rápido desde el menú)
   - Guardado automático en Ranking Global al perder (sin 3 iniciales)
   - 5 Rankings Globales (Campaña, Pesadilla, Infinito, Diario, 1v1) con filtro
   - Duelo 1 vs 1: Salas Públicas y Privadas, Apuestas 💎, Sabotajes visuales
     y limpieza automática de salas viejas
   ========================================================= */
(() => {
  'use strict';

  const DB_URL = 'https://arkanoid-neon-default-rtdb.firebaseio.com';
  const BET_OPTIONS = [0, 10, 25, 50, 100];
  const NAME_KEY = 'arkanoid_neon_online_name';
  const PID_KEY = 'arkanoid_neon_online_pid';
  const ROOM_TTL_MS = 180000; // 3 minutos máximo para salas en espera
  const BOSS_SCORE_STEP = 15000; // Cada 15.000 pts en 1 vs 1 enviás un Jefe invasor al rival

  let savedRawName = (localStorage.getItem(NAME_KEY) || '').trim();
  let playerName = savedRawName ? savedRawName.toUpperCase().slice(0, 10) : '';
  let playerId = localStorage.getItem(PID_KEY);
  if (!playerId) {
    playerId = 'p_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    localStorage.setItem(PID_KEY, playerId);
  }

  // Estado del Ranking
  let currentRankTab = 'campaign';
  let rankBestOnly = false; // false = Todas las partidas | true = Mejor por Nick

  // Estado del Duelo 1v1
  const duel = {
    active: false,
    inLobby: false,
    code: null,
    role: null, // 'p1' | 'p2'
    bet: 0,
    isPublic: true,
    betDeducted: false,
    resolved: false,
    skipNextEndlessSubmit: false,
    pollTimer: null,
    attacksSent: 0,
    lastRivalAttacks: 0,
    bossesSent: 0,
    lastRivalBosses: 0,
    rivalName: 'RIVAL'
  };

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

  async function fbDelete(path) {
    const res = await fetch(`${DB_URL}/${path}.json`, { method: 'DELETE' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  function genCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let s = '';
    for (let i = 0; i < 4; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }

  function getTodayKey() {
    if (safeGame()?.getTodayKey) return safeGame().getTodayKey();
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function genRunId() {
    return 'r_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  }

  function safeGame() {
    return window.ArkanoidGame || null;
  }

  function sanitizeName(raw) {
    return String(raw || '').toUpperCase().replace(/[^A-Z0-9 _-]/g, '').trim().slice(0, 10);
  }

  function getActiveName() {
    return playerName || 'NEO';
  }

  function syncNickUI() {
    const name = getActiveName();
    const menuBadge = document.getElementById('onNickBadge');
    if (menuBadge) menuBadge.textContent = `👤 ${name} ✎`;

    const rankLabel = document.getElementById('onRankNickLabel');
    if (rankLabel) rankLabel.textContent = name;

    const duelLabel = document.getElementById('onDuelNickLabel');
    if (duelLabel) duelLabel.textContent = name;
  }

  function openNickModal(allowCancel = true) {
    const modal = document.getElementById('onNickModal');
    const input = document.getElementById('onNickModalInput');
    const cancelBtn = document.getElementById('onNickCancelBtn');
    const errEl = document.getElementById('onNickModalErr');
    if (!modal || !input) return;

    input.value = playerName || '';
    if (errEl) errEl.textContent = '';
    if (cancelBtn) cancelBtn.style.display = allowCancel ? 'flex' : 'none';
    modal.classList.remove('hidden');
    setTimeout(() => input.focus(), 80);
  }

  function closeNickModal() {
    document.getElementById('onNickModal')?.classList.add('hidden');
  }

  function confirmNickModal() {
    const input = document.getElementById('onNickModalInput');
    const errEl = document.getElementById('onNickModalErr');
    const clean = sanitizeName(input?.value || '');
    if (clean.length < 2) {
      if (errEl) errEl.textContent = 'Escribí al menos 2 letras o números.';
      return;
    }
    playerName = clean;
    localStorage.setItem(NAME_KEY, playerName);
    syncNickUI();
    closeNickModal();
    safeGame()?.notify('NICK GUARDADO', `Jugando como ${playerName}`, '👤');
  }

  // --- Efectos visuales de Sabotaje en Duelo 1 vs 1 ---
  let sabotageTimer = null;
  function triggerSabotageVisual(attackIndex) {
    const fx = document.getElementById('onSabotageFx');
    if (!fx) return;
    clearTimeout(sabotageTimer);
    fx.className = 'on-sabotage-fx';
    void fx.offsetWidth;

    const kind = attackIndex % 3;
    if (kind === 1) {
      fx.classList.add('show', 'glitch');
      fx.innerHTML = `<div class="on-sab-banner">⚡ INTERFERENCIA DE ${duel.rivalName} (+1 FILA)</div>`;
      sabotageTimer = setTimeout(() => { fx.className = 'on-sabotage-fx'; }, 3400);
    } else if (kind === 2) {
      fx.classList.add('show', 'blackout');
      fx.innerHTML = `<div class="on-sab-banner">🌑 APAGÓN DE ${duel.rivalName} (+1 FILA)</div>`;
      sabotageTimer = setTimeout(() => { fx.className = 'on-sabotage-fx'; }, 3200);
    } else {
      fx.classList.add('show', 'surge');
      fx.innerHTML = `<div class="on-sab-banner">🔥 ¡OLEADA EXTRA DE ${duel.rivalName}!</div>`;
      sabotageTimer = setTimeout(() => { fx.className = 'on-sabotage-fx'; }, 2000);
    }
  }

  // --- Inyección de Estilos y Pantallas Online ---
  function injectUI() {
    const stage = document.getElementById('phoneStage');
    if (!stage || document.getElementById('onlineDuelOverlay')) return;

    const style = document.createElement('style');
    style.textContent = `
      /* Ocultar siempre el viejo selector de 3 iniciales al terminar la partida */
      #initialsBox { display: none !important; }

      .on-tabs { display:grid; grid-template-columns:repeat(5,1fr); gap:4px; width:100%; }
      .on-tab { padding:8px 2px; border-radius:9px; border:1px solid rgba(0,243,255,0.35); background:rgba(12,19,46,0.9); color:#93a6cf; font-family:var(--font-display); font-size:0.56rem; font-weight:900; cursor:pointer; }
      .on-tab.active { background:rgba(0,243,255,0.22); color:#fff; border-color:#00f3ff; box-shadow:0 0 10px rgba(0,243,255,0.35); }

      .on-filter-bar { display:grid; grid-template-columns:repeat(2,1fr); gap:6px; width:100%; }
      .on-filter-btn { padding:7px 6px; border-radius:9px; border:1px solid rgba(168,85,247,0.4); background:rgba(12,19,46,0.85); color:#93a6cf; font-family:var(--font-display); font-size:0.62rem; font-weight:900; cursor:pointer; }
      .on-filter-btn.active { border-color:#ffe600; color:#ffe600; background:rgba(255,230,0,0.14); }

      .on-card { width:100%; padding:12px; border-radius:12px; background:rgba(12,19,46,0.9); border:1px solid rgba(0,243,255,0.32); display:flex; flex-direction:column; gap:8px; }
      .on-bets { display:grid; grid-template-columns:repeat(5,1fr); gap:5px; }
      .on-bet { padding:8px 2px; border-radius:8px; border:1px solid rgba(125,211,252,0.35); background:#081028; color:#93a6cf; font-family:var(--font-display); font-size:0.68rem; font-weight:900; cursor:pointer; }
      .on-bet.active { border-color:#ffe600; color:#ffe600; background:rgba(255,230,0,0.16); }

      .on-vis-row { display:grid; grid-template-columns:repeat(2,1fr); gap:6px; }
      .on-vis-btn { padding:7px 6px; border-radius:8px; border:1px solid rgba(0,243,255,0.32); background:#081028; color:#93a6cf; font-family:var(--font-display); font-size:0.64rem; font-weight:900; cursor:pointer; }
      .on-vis-btn.active { border-color:#2cff7b; color:#2cff7b; background:rgba(44,255,123,0.14); }

      .on-open-head { display:flex; align-items:center; justify-content:space-between; gap:8px; }
      .on-open-list { display:flex; flex-direction:column; gap:6px; max-height:148px; overflow-y:auto; }
      .on-open-item { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:8px 10px; border-radius:9px; background:#060c22; border:1px solid rgba(0,243,255,0.28); }
      .on-open-meta { display:flex; flex-direction:column; gap:2px; text-align:left; min-width:0; }
      .on-open-name { font-family:var(--font-display); font-size:0.74rem; color:#fff; font-weight:900; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
      .on-open-sub { font-size:0.64rem; color:#ffe600; font-weight:700; }

      .on-code-big { font-family:var(--font-display); font-size:2rem; letter-spacing:0.22em; color:#ffe600; text-shadow:0 0 14px rgba(255,230,0,0.5); text-align:center; padding:8px; background:#040818; border-radius:10px; border:1.5px dashed #ffe600; cursor:pointer; }
      .on-duel-hud { position:absolute; top:96px; left:8px; right:8px; z-index:9; display:none; align-items:center; justify-content:space-between; gap:6px; padding:5px 10px; border-radius:9px; background:rgba(28,8,34,0.92); border:1.5px solid #ff2a85; box-shadow:0 0 12px rgba(255,42,133,0.45); font-family:var(--font-display); font-size:0.66rem; pointer-events:none; }
      .on-duel-hud.show { display:flex; }
      .on-duel-hud.hit { animation: onHitFlash 0.35s ease; }
      @keyframes onHitFlash { 0%,100% { border-color:#ff2a85; } 50% { border-color:#ffe600; background:rgba(255,42,133,0.45); } }
      .on-status { font-size:0.74rem; color:#7dd3fc; text-align:center; min-height:18px; }
      .on-player-row { display:flex; justify-content:space-between; align-items:center; padding:8px 10px; border-radius:9px; background:#060c22; border:1px solid rgba(255,255,255,0.12); font-size:0.78rem; }

      /* Capa de Sabotajes Visuales (no bloquea el toque) */
      .on-sabotage-fx {
        position:absolute; top:112px; left:6px; right:6px; height:44%;
        z-index:8; pointer-events:none; display:none;
        align-items:flex-start; justify-content:center; padding-top:14px;
        border-radius:10px; overflow:hidden;
      }
      .on-sabotage-fx.show { display:flex; }
      .on-sabotage-fx.glitch {
        background: repeating-linear-gradient(
          0deg,
          rgba(255,42,133,0.22) 0px, rgba(255,42,133,0.22) 3px,
          rgba(0,243,255,0.16) 3px, rgba(0,243,255,0.16) 6px,
          rgba(4,7,22,0.55) 6px, rgba(4,7,22,0.55) 11px
        );
        animation: onGlitchFlicker 0.22s infinite alternate;
      }
      .on-sabotage-fx.blackout {
        background: linear-gradient(180deg, rgba(2,4,14,0.88) 0%, rgba(2,4,14,0.68) 65%, rgba(2,4,14,0) 100%);
      }
      .on-sabotage-fx.surge {
        background: radial-gradient(circle at 50% 0%, rgba(255,42,133,0.42), transparent 70%);
      }
      @keyframes onGlitchFlicker {
        0% { opacity:0.85; transform:translateX(-2px); }
        100% { opacity:0.45; transform:translateX(2px); }
      }
      .on-sab-banner {
        padding:6px 12px; border-radius:999px;
        background:rgba(24,6,30,0.95); border:1.5px solid #ff2a85;
        color:#ffe600; font-family:var(--font-display); font-size:0.66rem; font-weight:900;
        letter-spacing:0.06em; box-shadow:0 0 16px rgba(255,42,133,0.6);
      }

      /* Botón de Nick en el Header del Menú */
      .on-nick-pill {
        display:inline-flex; align-items:center; justify-content:center; gap:4px;
        padding:5px 10px; border-radius:999px;
        background:rgba(0,243,255,0.12); border:1px solid rgba(0,243,255,0.55);
        color:#eef6ff; font-family:var(--font-display); font-size:0.7rem; font-weight:900;
        cursor:pointer; max-width:138px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
      }
      .on-nick-pill:active { transform:scale(0.94); }

      /* Barra compacta de Nick dentro de Ranking y Duelo */
      .on-nick-bar {
        display:flex; align-items:center; justify-content:space-between; gap:8px;
        padding:9px 12px; border-radius:11px;
        background:rgba(12,19,46,0.9); border:1px solid rgba(0,243,255,0.32);
      }
      .on-nick-bar-txt { font-size:0.74rem; color:#93a6cf; }
      .on-nick-bar-txt strong { color:#00f3ff; font-family:var(--font-display); letter-spacing:0.06em; font-size:0.84rem; }

      /* Modal de Registro / Cambio de Nick */
      .on-nick-modal {
        position:absolute; inset:0; z-index:40;
        display:flex; align-items:center; justify-content:center; padding:20px;
        background:rgba(3,5,16,0.92); backdrop-filter:blur(8px); -webkit-backdrop-filter:blur(8px);
      }
      .on-nick-modal.hidden { display:none; }
      .on-nick-box {
        width:100%; max-width:340px; padding:18px 16px; border-radius:16px;
        background:linear-gradient(180deg, rgba(12,20,52,0.98), rgba(8,12,32,0.98));
        border:1.5px solid #00f3ff; box-shadow:0 0 28px rgba(0,243,255,0.32);
        display:flex; flex-direction:column; gap:11px; text-align:center;
      }
      .on-nick-box h3 {
        font-family:var(--font-display); font-size:1.1rem; font-weight:900;
        color:#00f3ff; letter-spacing:0.08em; text-transform:uppercase;
      }
      .on-nick-box p { font-size:0.76rem; color:#c5d6fa; line-height:1.35; }
      .on-nick-err { font-size:0.72rem; color:#ff5252; min-height:16px; font-weight:700; }

      #onRankList .rank-row { grid-template-columns: 34px minmax(86px, 122px) 1fr auto; }
      #onRankList .rank-name { letter-spacing: 0.04em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    `;
    document.head.appendChild(style);

    // 1. Pill de Nick en el Header del Menú Principal
    const startHeader = document.querySelector('#startOverlay .fs-header');
    const menuWallet = document.getElementById('menuWallet');
    if (startHeader && menuWallet) {
      const nickPill = document.createElement('button');
      nickPill.id = 'onNickBadge';
      nickPill.type = 'button';
      nickPill.className = 'on-nick-pill';
      nickPill.title = 'Cambiar Nick';
      nickPill.textContent = `👤 ${getActiveName()} ✎`;
      nickPill.addEventListener('click', () => openNickModal(true));
      startHeader.insertBefore(nickPill, menuWallet);
    }

    // 2. Botones Online en el Menú Principal
    const modeStack = document.querySelector('#startOverlay .mode-stack');
    if (modeStack) {
      const duelBtn = document.createElement('button');
      duelBtn.id = 'openDuelBtn';
      duelBtn.type = 'button';
      duelBtn.className = 'arcade-btn hero-btn';
      duelBtn.style.cssText = 'border-color:#ffe600;background:linear-gradient(135deg,rgba(255,230,0,0.2),rgba(255,123,0,0.2));';
      duelBtn.innerHTML = '<span>⚔️ DUELO 1 VS 1 ONLINE</span><small>Salas abiertas o por código • Apuestas 💎 • Sabotajes</small>';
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

    // 3. Modal de Registro / Cambio de Nick
    const nickModal = document.createElement('div');
    nickModal.id = 'onNickModal';
    nickModal.className = 'on-nick-modal hidden';
    nickModal.innerHTML = `
      <div class="on-nick-box">
        <h3>👤 TU NICK ARCADE</h3>
        <p>Este nombre se guarda automáticamente en el <strong>Ranking Global</strong> y en <strong>Duelos 1 vs 1</strong> (hasta 10 letras).</p>
        <input id="onNickModalInput" class="code-input" maxlength="10" placeholder="EJ: FALKOR" style="text-transform:uppercase;text-align:center;font-weight:900;font-size:1.05rem;letter-spacing:0.12em" />
        <div id="onNickModalErr" class="on-nick-err"></div>
        <button id="onNickConfirmBtn" class="arcade-btn primary" type="button">⚡ Guardar y Jugar</button>
        <button id="onNickCancelBtn" class="arcade-btn secondary sm" type="button" style="display:none">Cancelar</button>
      </div>
    `;
    stage.appendChild(nickModal);

    document.getElementById('onNickConfirmBtn').addEventListener('click', confirmNickModal);
    document.getElementById('onNickCancelBtn').addEventListener('click', closeNickModal);
    document.getElementById('onNickModalInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') confirmNickModal();
    });

    // 4. Barra HUD del Rival + Capa de Sabotajes Visuales
    const hudBar = document.createElement('div');
    hudBar.id = 'onDuelHud';
    hudBar.className = 'on-duel-hud';
    hudBar.innerHTML = `
      <span id="onRivalLabel" style="color:#ff8bc2">⚔️ RIVAL: 0</span>
      <span id="onBossProg" style="color:#00f3ff">👾 0/15k</span>
      <span id="onPoolLabel" style="color:#ffe600">💎 0</span>
      <span id="onRivalLives" style="color:#2cff7b">❤️❤️❤️</span>
    `;
    stage.appendChild(hudBar);

    const sabFx = document.createElement('div');
    sabFx.id = 'onSabotageFx';
    sabFx.className = 'on-sabotage-fx';
    stage.appendChild(sabFx);

    // 5. Pantalla Ranking Global (4 Pestañas + Filtro Todas / Mejor por Nick)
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
        <div class="on-nick-bar">
          <span class="on-nick-bar-txt">Jugando como: <strong id="onRankNickLabel">${getActiveName()}</strong></span>
          <button id="onRankChangeNickBtn" class="arcade-btn sm" style="width:auto;padding:6px 10px" type="button">✎ Cambiar</button>
        </div>
        <div class="on-tabs" id="onRankTabs">
          <button type="button" class="on-tab active" data-tab="campaign">Campaña</button>
          <button type="button" class="on-tab" data-tab="pesadilla">Pesadilla</button>
          <button type="button" class="on-tab" data-tab="endless">Infinito</button>
          <button type="button" class="on-tab" data-tab="daily">Diario</button>
          <button type="button" class="on-tab" data-tab="duel">1 vs 1</button>
        </div>
        <div class="on-filter-bar" id="onRankFilterBar">
          <button type="button" class="on-filter-btn active" data-best="0">📋 Todas las partidas</button>
          <button type="button" class="on-filter-btn" data-best="1">👑 Mejor por Nick</button>
        </div>
        <p id="onRankStatus" class="on-status">Conectando con Firebase...</p>
        <div id="onRankList" class="list-stack"></div>
      </div>
    `;
    stage.appendChild(rankSec);

    // 6. Pantalla Duelo 1 vs 1 (Salas Abiertas + Crear Pública/Privada + Código)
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
        <div class="on-nick-bar">
          <span class="on-nick-bar-txt">Tu Nick: <strong id="onDuelNickLabel">${getActiveName()}</strong></span>
          <button id="onDuelChangeNickBtn" class="arcade-btn sm" style="width:auto;padding:6px 10px" type="button">✎ Cambiar</button>
        </div>

        <div id="onSetupBox" style="display:flex;flex-direction:column;gap:10px">
          <div class="on-card">
            <div class="on-open-head">
              <span class="section-label" style="margin:0">🌐 Salas Abiertas Ahora</span>
              <button id="onRefreshRoomsBtn" class="arcade-btn sm" style="width:auto;padding:5px 10px" type="button">↻ Buscar</button>
            </div>
            <div id="onOpenRoomsList" class="on-open-list">
              <p class="on-status">Buscando rivales...</p>
            </div>
          </div>

          <div class="on-card">
            <span class="section-label">Crear Sala Nueva (Ganador lleva x2)</span>
            <div class="on-bets" id="onBetBar">
              ${BET_OPTIONS.map((b, i) => `<button type="button" class="on-bet ${i === 0 ? 'active' : ''}" data-bet="${b}">${b === 0 ? 'FREE' : b + '💎'}</button>`).join('')}
            </div>
            <div class="on-vis-row" id="onVisBar">
              <button type="button" class="on-vis-btn active" data-pub="1">🌐 Pública (Visible)</button>
              <button type="button" class="on-vis-btn" data-pub="0">🔒 Privada (Código)</button>
            </div>
            <button id="onCreateRoomBtn" class="arcade-btn primary" type="button">➕ Crear Sala</button>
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

        <p id="onDuelStatus" class="on-status">Combo x6/Fiebre envía sabotajes • ¡Cada 15.000 pts mandás un JEFE de película al rival!</p>
      </div>
    `;
    stage.appendChild(duelSec);

    // Eventos UI Ranking
    document.getElementById('onRankBackBtn').addEventListener('click', () => {
      rankSec.classList.add('hidden');
      safeGame()?.goMenu();
    });
    document.getElementById('onRankChangeNickBtn').addEventListener('click', () => openNickModal(true));
    document.getElementById('onRankTabs').addEventListener('click', (e) => {
      const btn = e.target.closest('.on-tab');
      if (!btn) return;
      currentRankTab = btn.dataset.tab;
      document.querySelectorAll('#onRankTabs .on-tab').forEach(b => b.classList.toggle('active', b === btn));
      const filterBar = document.getElementById('onRankFilterBar');
      if (filterBar) filterBar.style.display = currentRankTab === 'duel' ? 'none' : 'grid';
      loadGlobalRank();
    });
    document.getElementById('onRankFilterBar').addEventListener('click', (e) => {
      const btn = e.target.closest('.on-filter-btn');
      if (!btn) return;
      rankBestOnly = btn.dataset.best === '1';
      document.querySelectorAll('#onRankFilterBar .on-filter-btn').forEach(b => b.classList.toggle('active', b === btn));
      loadGlobalRank();
    });

    // Eventos UI Duelo
    document.getElementById('onDuelChangeNickBtn').addEventListener('click', () => openNickModal(true));
    document.getElementById('onRefreshRoomsBtn').addEventListener('click', loadOpenRooms);
    document.getElementById('onBetBar').addEventListener('click', (e) => {
      const btn = e.target.closest('.on-bet');
      if (!btn) return;
      duel.bet = Number(btn.dataset.bet);
      document.querySelectorAll('#onBetBar .on-bet').forEach(b => b.classList.toggle('active', b === btn));
    });
    document.getElementById('onVisBar').addEventListener('click', (e) => {
      const btn = e.target.closest('.on-vis-btn');
      if (!btn) return;
      duel.isPublic = btn.dataset.pub === '1';
      document.querySelectorAll('#onVisBar .on-vis-btn').forEach(b => b.classList.toggle('active', b === btn));
    });

    document.getElementById('onCreateRoomBtn').addEventListener('click', createRoom);
    document.getElementById('onJoinRoomBtn').addEventListener('click', () => {
      const code = (document.getElementById('onJoinInput').value || '').trim().toUpperCase();
      joinRoomByCode(code);
    });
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

    syncNickUI();

    if (!playerName || playerName === 'NEO') {
      openNickModal(false);
    }
  }

  function setDuelStatus(msg) {
    const el = document.getElementById('onDuelStatus');
    if (el) el.textContent = msg;
  }

  // --- RANKINGS GLOBALES ---
  function openGlobalRank() {
    document.getElementById('startOverlay')?.classList.add('hidden');
    document.getElementById('onlineRankOverlay').classList.remove('hidden');
    syncNickUI();
    loadGlobalRank();
  }

  async function loadGlobalRank() {
    const listEl = document.getElementById('onRankList');
    const stEl = document.getElementById('onRankStatus');
    listEl.innerHTML = '';
    stEl.textContent = 'Cargando desde Firebase...';
    try {
      const path = currentRankTab === 'daily' ? `rankings/daily/${getTodayKey()}` : `rankings/${currentRankTab}`;
      const data = await fbGet(path);
      let arr = data ? Object.values(data) : [];
      arr.sort((a, b) => (currentRankTab === 'duel' ? (b.wins - a.wins || b.score - a.score) : b.score - a.score));

      // Filtro "Mejor por Nick": muestra solo el mejor puntaje de cada jugador
      if (rankBestOnly && currentRankTab !== 'duel') {
        const seen = new Set();
        arr = arr.filter((it) => {
          const key = sanitizeName(it.name || 'NEO');
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
      }

      const top = arr.slice(0, 20);
      const modeLabel = (rankBestOnly && currentRankTab !== 'duel') ? 'mejores jugadores' : 'partidas';
      const dailyTag = currentRankTab === 'daily' ? ` • ${getTodayKey()}` : '';
      stEl.textContent = top.length ? `Mostrando Top ${top.length} (${modeLabel}${dailyTag})` : `Sé el primero en entrar a este ranking${dailyTag}.`;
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
    const nick = getActiveName();
    try {
      if (board === 'duel') {
        const prev = await fbGet(`rankings/duel/${playerId}`);
        const wins = (prev?.wins || 0) + (isDuelWin ? 1 : 0);
        const bestScore = Math.max(prev?.score || 0, score);
        await fbPut(`rankings/duel/${playerId}`, {
          name: nick,
          wins,
          score: bestScore,
          meta: `${wins} victorias`,
          updatedAt: Date.now()
        });
      } else {
        const runId = genRunId();
        const path = board === 'daily' ? `rankings/daily/${getTodayKey()}/${runId}` : `rankings/${board}/${runId}`;
        await fbPut(path, {
          playerId,
          name: nick,
          score,
          meta,
          updatedAt: Date.now()
        });
        safeGame()?.notify('RANKING GLOBAL', `${nick} • ${score.toLocaleString('es-AR')} PTS`, '🌍');
      }
    } catch {
      /* offline */
    }
  }

  // --- DUELO 1 VS 1 + SALAS ABIERTAS ---
  function openDuelLobby() {
    document.getElementById('startOverlay')?.classList.add('hidden');
    const sec = document.getElementById('onlineDuelOverlay');
    sec.classList.remove('hidden');
    syncNickUI();
    const c = safeGame()?.getCrystals() || 0;
    document.getElementById('onDuelWallet').textContent = `💎 ${c}`;
    document.getElementById('onSetupBox').style.display = 'flex';
    document.getElementById('onRoomBox').style.display = 'none';
    loadOpenRooms();
  }

  async function loadOpenRooms() {
    const listEl = document.getElementById('onOpenRoomsList');
    if (!listEl) return;
    listEl.innerHTML = '<p class="on-status">Buscando salas abiertas...</p>';
    try {
      const rooms = await fbGet('rooms');
      const now = Date.now();
      const open = [];
      if (rooms && typeof rooms === 'object') {
        for (const [code, r] of Object.entries(rooms)) {
          if (!r || !r.p1) continue;
          const age = now - (r.createdAt || 0);
          // Limpiar salas viejas abandonadas (+10 min)
          if (age > 600000) {
            fbDelete(`rooms/${code}`).catch(() => {});
            continue;
          }
          if (r.status === 'waiting' && !r.p2 && r.isPublic !== false && age < ROOM_TTL_MS && r.p1.id !== playerId) {
            open.push({ code, host: r.p1.name || 'RIVAL', bet: r.bet || 0 });
          }
        }
      }
      listEl.innerHTML = '';
      if (open.length === 0) {
        listEl.innerHTML = '<p class="on-status" style="color:#93a6cf">No hay salas públicas esperando. ¡Creá una y aparece acá!</p>';
        return;
      }
      open.slice(0, 6).forEach((rm) => {
        const item = document.createElement('div');
        item.className = 'on-open-item';
        item.innerHTML = `
          <div class="on-open-meta">
            <span class="on-open-name">⚔️ ${rm.host}</span>
            <span class="on-open-sub">${rm.bet > 0 ? `Apuesta ${rm.bet} 💎 (Pozo ${rm.bet * 2} 💎)` : 'Amistoso (FREE)'}</span>
          </div>
          <button type="button" class="arcade-btn pink sm" style="width:auto;padding:7px 12px">Unirse</button>
        `;
        item.querySelector('button').addEventListener('click', () => joinRoomByCode(rm.code));
        listEl.appendChild(item);
      });
    } catch {
      listEl.innerHTML = '<p class="on-status">Sin conexión para buscar salas.</p>';
    }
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
        isPublic: duel.isPublic,
        status: 'waiting',
        createdAt: Date.now(),
        p1: { id: playerId, name: getActiveName(), ready: false, score: 0, lives: 3, alive: true, attacksSent: 0, bossesSent: 0, lastPing: Date.now() }
      };
      await fbPut(`rooms/${code}`, roomData);
      enterRoomUI(code, 'p1', duel.bet);
    } catch {
      setDuelStatus('Error de conexión con Firebase. Revisá tu internet.');
    }
  }

  async function joinRoomByCode(code) {
    if (!code || code.length !== 4) {
      setDuelStatus('Ingresá un código de 4 caracteres.');
      return;
    }
    setDuelStatus(`Buscando sala ${code}...`);
    try {
      const room = await fbGet(`rooms/${code}`);
      if (!room || !room.p1) { setDuelStatus('Esa sala no existe o ya cerró.'); return; }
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
        p2: { id: playerId, name: getActiveName(), ready: false, score: 0, lives: 3, alive: true, attacksSent: 0, bossesSent: 0, lastPing: Date.now() }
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
    duel.bossesSent = 0;
    duel.lastRivalBosses = 0;

    document.getElementById('onSetupBox').style.display = 'none';
    document.getElementById('onRoomBox').style.display = 'flex';
    document.getElementById('onRoomCodeBig').textContent = code;
    const visTxt = duel.isPublic ? 'Pública' : 'Privada';
    document.getElementById('onRoomBetInfo').textContent = bet > 0
      ? `${visTxt} • Apuesta: ${bet} 💎 c/u (Pozo: ${bet * 2} 💎)`
      : `${visTxt} • Modo Amistoso (FREE)`;
    document.getElementById('onReadyBtn').disabled = false;
    document.getElementById('onReadyBtn').textContent = '⚡ ESTOY LISTO';
    setDuelStatus('Pasá el código o esperá rival y toquen "Estoy Listo".');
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
      if (duel.inLobby && duel.role === 'p1') {
        fbDelete(`rooms/${duel.code}`).catch(() => {});
      } else {
        fbPatch(`rooms/${duel.code}/${duel.role}`, { alive: false, ready: false }).catch(() => {});
      }
    }
    duel.inLobby = false;
    duel.active = false;
    duel.code = null;
    duel.role = null;
    document.getElementById('onDuelHud')?.classList.remove('show');
    const fx = document.getElementById('onSabotageFx');
    if (fx) fx.className = 'on-sabotage-fx';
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
      if (!room) {
        if (duel.inLobby) {
          setDuelStatus('El anfitrión cerró la sala.');
          leaveRoom();
        }
        return;
      }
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
        const earnedBosses = Math.floor((stats.score || 0) / BOSS_SCORE_STEP);
        if (earnedBosses > duel.bossesSent) {
          duel.bossesSent = earnedBosses;
          g?.notify('👾 ¡JEFE ENVIADO!', `¡Invasión de cine a ${duel.rivalName}!`, '🎬');
        }

        const nextTarget = (duel.bossesSent + 1) * BOSS_SCORE_STEP;
        const bossProgEl = document.getElementById('onBossProg');
        if (bossProgEl) {
          bossProgEl.textContent = `👾 ${((stats.score || 0) / 1000).toFixed(1)}k/${Math.round(nextTarget / 1000)}k`;
        }

        await fbPatch(`rooms/${duel.code}/${meKey}`, {
          score: stats.score,
          lives: stats.lives,
          alive: stats.lives > 0,
          attacksSent: duel.attacksSent,
          bossesSent: duel.bossesSent,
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
            triggerSabotageVisual(duel.lastRivalAttacks);
            g?.receiveAttack(diff);
          }

          if ((riv.bossesSent || 0) > duel.lastRivalBosses) {
            duel.lastRivalBosses = riv.bossesSent;
            const hud = document.getElementById('onDuelHud');
            hud.classList.remove('hit'); void hud.offsetWidth; hud.classList.add('hit');
            g?.receiveBossInvasion(duel.rivalName, duel.lastRivalBosses);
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
    const fx = document.getElementById('onSabotageFx');
    if (fx) fx.className = 'on-sabotage-fx';

    const g = safeGame();
    const stats = g?.getLiveStats() || { score: 0 };
    const finishedCode = duel.code;
    if (finishedCode && duel.role) {
      fbPatch(`rooms/${finishedCode}/${duel.role}`, { alive: iWon, score: stats.score, lastPing: Date.now() }).catch(() => {});
      if (iWon) {
        setTimeout(() => fbDelete(`rooms/${finishedCode}`).catch(() => {}), 8000);
      }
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
      const labels = ['+1 Fila Extra', 'Interferencia + Fila', 'Apagón + Fila'];
      const atkName = labels[duel.attacksSent % 3];
      safeGame()?.notify('⚔️ ¡SABOTAJE ENVIADO!', `${atkName} a ${duel.rivalName}`, '🔥');
    },
    onRunEnd({ mode, difficulty, score, levelIndex, waveNumber, victory }) {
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
      if (mode === 'daily') {
        board = 'daily';
        meta = victory ? '★ Completado' : 'Intento';
      } else if (mode === 'endless') {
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
    }
  };

  window.addEventListener('DOMContentLoaded', injectUI);
})();
