
'use strict';

const DB_NAME = 'player-rating-local-v1';
const DB_VERSION = 1;

let db;
let players = [];
let matches = [];
let pending = [];
let formations = [];

const $ = id => document.getElementById(id);

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
}[c]));

const competitions = [
  'N1リーグ', 'N2リーグ', 'Sリーグ', 'Fリーグ',
  'ジャパン杯', 'アジアCT', 'ワールドCC'
];

const defaultFormations = [
  '4-3-3',
  '4-4-2',
  '4-2-3-1',
  '3-5-2',
  '3-4-3',
  '4-1-4-1',
  '5-3-2'
];

function notify(msg) {
  const n = $('notice');
  n.textContent = msg;
  n.style.display = 'block';
  setTimeout(() => n.style.display = 'none', 2400);
}

function openDB() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('state')) {
        d.createObjectStore('state');
      }
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function getState() {
  return new Promise((resolve, reject) => {
    const r = db.transaction('state')
      .objectStore('state').get('main');
    r.onsuccess = () => resolve(r.result || {
      players: [], matches: [], formations: []
    });
    r.onerror = () => reject(r.error);
  });
}

function putState() {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('state', 'readwrite');
    tx.objectStore('state').put({
      players,
      matches,
      formations
    }, 'main');
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

function scoreFor(p, r, cleanSheet) {
  const w = {
    FW: [1.5, 1, .15, .5, .1],
    MF: [1.1, 1.2, .35, .5, .25],
    DF: [.7, .7, .55, .5, .8],
    GK: [.2, .3, .5, .6, 1.2]
  }[p.position] || [1, 1, .2, .5, .2];

  const n = Math.max(1, Math.min(
    10,
    5 + r.goals * w[0] +
    r.assists * w[1] +
    r.defense * w[2] -
    r.mistakes * w[3] +
    (cleanSheet ? w[4] : 0)
  ));

  return Math.round(
    (n * .7 + (r.subjective * 2) * .3) * 10
  ) / 10;
}

// 大会に応じて節・ラウンドを切り替える
function updateStages() {
  const competition = $('competition').value;
  let stages = [];

  if (['N1リーグ', 'N2リーグ', 'Sリーグ', 'Fリーグ'].includes(competition)) {
    stages = Array.from(
      { length: 52 },
      (_, i) => `第${i + 1}節`
    );
  } else if (competition === 'ジャパン杯') {
    stages = ['1回戦', '2回戦', '準々決勝', '準決勝', '決勝'];
  } else if (competition === 'ワールドCC') {
    stages = ['準々決勝', '準決勝', '決勝'];
  } else if (competition === 'アジアCT') {
    stages = [
      'リーグ戦 第1戦',
      'リーグ戦 第2戦',
      'リーグ戦 第3戦',
      '決勝'
    ];
  }

  $('stage').innerHTML = stages.map(s =>
    `<option value="${esc(s)}">${esc(s)}</option>`
  ).join('');
}

// フォーメーションの数字を取得
function formationNumbers(name) {
  return name.split('-').map(Number);
}

// フォーメーションの配置枠を作成
function formationPositions(name) {
  const numbers = formationNumbers(name);
  const lines = [];

  numbers.forEach((count, lineIndex) => {
    const line = [];

    for (let i = 0; i < count; i++) {
      let position = 'MF';

      if (lineIndex === 0) position = 'FW';
      else if (lineIndex === numbers.length - 1) position = 'DF';

      line.push({
        position,
        lineIndex,
        index: i
      });
    }

    lines.push(line);
  });

  return lines;
}

function fillSelects() {
  $('playerSelect').innerHTML = players.map(p =>
    `<option value="${esc(p.id)}">${esc(p.name)}（${esc(p.position)}）</option>`
  ).join('');

  $('season').innerHTML = Array.from(
    { length: 30 },
    (_, i) => `<option value="${i + 1}">第${i + 1}シーズン</option>`
  ).join('');

  updateStages();
  renderFormationSelect();
}

// フォーメーション選択欄
function renderFormationSelect() {
  const selected = $('formationSelect').value;

  $('formationSelect').innerHTML =
    '<option value="">選択しない</option>' +
    formations.map(f =>
      `<option value="${esc(f.id)}">${esc(f.name)}</option>`
    ).join('');

  if (formations.some(f => f.id === selected)) {
    $('formationSelect').value = selected;
  }

  renderFormationSlots();
}

// 選手配置欄
function renderFormationSlots() {
  const id = $('formationSelect').value;
  const formation = formations.find(f => f.id === id);
  const el = $('formationSlots');

  if (!formation) {
    el.innerHTML =
      '<p class="hint">フォーメーションを選択すると選手の配置欄が表示されます。</p>';
    return;
  }

  const lines = formationPositions(formation.name);
  const labels = {
    FW: 'FW',
    MF: 'MF',
    DF: 'DF'
  };

  el.innerHTML = lines.map((line, lineIndex) => `
    <div class="formation-line">
      <h4>${labels[line[0].position]}（${line.length}人）</h4>
      <div class="grid">
        ${line.map((slot, i) => `
          <label>
            ${labels[slot.position]} ${i + 1}
            <select data-formation-player="${lineIndex}-${i}">
              <option value="">未配置</option>
              ${players.map(p => `
                <option value="${esc(p.id)}">
                  ${esc(p.name)}（${esc(p.position)}）
                </option>
              `).join('')}
            </select>
          </label>
        `).join('')}
      </div>
    </div>
  `).join('') +
  '<p class="hint">選手を配置しない枠は空欄でも構いません。</p>';
}

// フォーメーション管理
function renderFormations() {
  $('formationsList').innerHTML = formations.length
    ? formations.map(f => `
        <div class="item">
          <div><b>${esc(f.name)}</b></div>
          <button class="danger"
            data-delete-formation="${esc(f.id)}">削除</button>
        </div>
      `).join('')
    : 'フォーメーションがありません。';

  renderFormationSelect();
}

// 登録待ち選手
function renderPending() {
  const el = $('pendingList');

  if (!pending.length) {
    el.textContent = 'まだ選手が追加されていません。';
    return;
  }

  el.innerHTML = pending.map((r, i) => {
    const p = players.find(x => x.id === r.playerId);

    return `
      <div class="item">
        <div>
          <b>${esc(p?.name || '削除済み選手')}</b>
          <small>${esc(r.status)}${
            r.status === '未出場' ? '' :
            ` / 得点${r.goals}・アシスト${r.assists}・主観${r.subjective}`
          }</small>
        </div>
        <button class="danger" data-remove-pending="${i}">削除</button>
      </div>
    `;
  }).join('');
}

function renderPlayers() {
  $('playersList').innerHTML = players.length
    ? players.map(p => `
        <div class="item">
          <div>
            <b>${esc(p.name)}</b>
            <small>${esc(p.position)}</small>
          </div>
          <button class="danger"
            data-delete-player="${esc(p.id)}">削除</button>
        </div>
      `).join('')
    : '選手が登録されていません。';
}

function renderRanking() {
  const rows = players.map(p => {
    const recs = matches.flatMap(m =>
      (m.records || [])
        .filter(r => r.playerId === p.id && r.status !== '未出場')
        .map(r => ({ r, m }))
    );

    const avg = recs.length
      ? recs.reduce((s, x) =>
          s + scoreFor(p, x.r, x.m.theirScore === 0), 0) / recs.length
      : 0;

    return {
      p,
      recs,
      avg,
      goals: recs.reduce((s, x) => s + x.r.goals, 0),
      assists: recs.reduce((s, x) => s + x.r.assists, 0),
      clean: recs.filter(x => x.m.theirScore === 0).length
    };
  }).sort((a, b) => b.avg - a.avg);

  $('rankingList').innerHTML = rows.length
    ? rows.map((x, i) => `
        <div class="item">
          <div>
            <b>${i + 1}位 ${esc(x.p.name)}</b>
            <small>${esc(x.p.position)} / 出場記録 ${x.recs.length}試合 /
              得点 ${x.goals} / アシスト ${x.assists} / 無失点 ${x.clean}
            </small>
          </div>
          <span class="score">${x.recs.length ? x.avg.toFixed(1) : '—'}</span>
        </div>
      `).join('')
    : '選手を登録してください。';
}

function matchLabel(m) {
  if (m.competition && m.stage) {
    return `${esc(m.competition)}・${esc(m.stage)}`;
  }
  return `旧記録・第${m.round}節`;
}

// 試合のフォーメーション詳細
function renderMatchFormation(m) {
  const f = m.formation;
  if (!f || !f.name) return '<p>フォーメーションの記録はありません。</p>';

  const lines = f.lines || [];

  return `
    <div class="match-formation">
      <h4>フォーメーション：${esc(f.name)}</h4>
      <div class="formation-display">
        ${lines.map(line => `
          <div class="formation-display-line">
            ${line.map(slot => `
              <div class="formation-player">
                <b>${esc(slot.name || '未配置')}</b>
                <small>${esc(slot.position || '')}</small>
              </div>
            `).join('')}
          </div>
        `).join('')}
        <div class="formation-display-line">
          <div class="formation-player goalkeeper">
            <b>${esc(f.goalkeeper?.name || 'GK未配置')}</b>
            <small>GK</small>
          </div>
        </div>
      </div>
    </div>
  `;
}

// 試合詳細
function renderMatchDetails(m) {
  const records = (m.records || []).filter(
    r => r.status !== '未出場'
  );

  const table = records.length
    ? `
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>選手</th>
              <th>出場</th>
              <th>評価</th>
              <th>G</th>
              <th>A</th>
            </tr>
          </thead>
          <tbody>
            ${records.map(r => {
              const p = players.find(x => x.id === r.playerId);
              const name = p?.name || r.playerName || '削除済み選手';
              const position = p?.position || r.position || 'MF';
              const score = scoreFor(
                { position },
                r,
                m.theirScore === 0
              );

              return `
                <tr>
                  <td>${esc(name)}</td>
                  <td>${esc(r.status)}</td>
                  <td>${score.toFixed(1)}</td>
                  <td>${r.goals}</td>
                  <td>${r.assists}</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `
    : '<p>出場選手の記録はありません。</p>';

  return `
    <div class="match-details">
      ${renderMatchFormation(m)}
      <h4>出場選手の成績</h4>
      ${table}
    </div>
  `;
}

function renderHistory() {
  $('historyList').innerHTML = matches.length
    ? [...matches].sort((a, b) => b.created - a.created).map(m => `
        <div class="history-card">
          <div class="item">
            <div>
              <b>第${m.season}シーズン・${matchLabel(m)}　${esc(m.opponent)}</b>
              <small>${m.ourScore} - ${m.theirScore} / 登録選手 ${(m.records || []).length}人</small>
            </div>
            <div class="actions">
              <button class="secondary"
                data-detail-match="${esc(m.id)}">詳細を見る</button>
              <button class="danger"
                data-delete-match="${esc(m.id)}">削除</button>
            </div>
          </div>
          <div id="detail-${esc(m.id)}" class="history-detail" hidden>
            ${renderMatchDetails(m)}
          </div>
        </div>
      `).join('')
    : '試合履歴はありません。';
}

function render() {
  fillSelects();
  renderPending();
  renderPlayers();
  renderFormations();
  renderRanking();
  renderHistory();

  $('storageStatus').textContent =
    `保存先：このブラウザのIndexedDB / 選手${players.length}人・試合${matches.length}件`;
}

function validInt(id) {
  const v = Number($(id).value);
  return Number.isInteger(v) && v >= 0 && v <= 99 ? v : 0;
}

function clearRecordForm() {
  $('goals').value = 0;
  $('assists').value = 0;
  $('defense').value = 0;
  $('mistakes').value = 0;
  $('subjective').value = 3;
  $('status').value = '出場';
}

// タブ切り替え
document.querySelectorAll('.tab').forEach(b =>
  b.addEventListener('click', () => {
    document.querySelectorAll('.tab,.panel')
      .forEach(x => x.classList.remove('active'));

    b.classList.add('active');
    $(b.dataset.tab).classList.add('active');
  })
);

$('competition').addEventListener('change', updateStages);

$('formationSelect').addEventListener('change', renderFormationSlots);

// 選手登録
$('addPlayer').addEventListener('click', async () => {
  const name = $('newPlayerName').value.trim();

  if (!name) return notify('選手名を入力してください');
  if (players.some(p => p.name === name)) {
    return notify('同じ名前の選手がいます');
  }

  players.push({
    id: crypto.randomUUID(),
    name,
    position: $('newPlayerPos').value
  });

  $('newPlayerName').value = '';

  await putState();
  render();
  notify('選手を保存しました');
});

// フォーメーション追加
$('addFormation').addEventListener('click', async () => {
  const name = $('newFormationName').value.trim();
  const nums = formationNumbers(name);

  if (!/^\d+(-\d+)+$/.test(name)) {
    return notify('例：4-3-3 の形式で入力してください');
  }

  if (nums.some(n => n < 1 || n > 10) ||
      nums.reduce((a, b) => a + b, 0) !== 10) {
    return notify('数字の合計は10にしてください');
  }

  if (formations.some(f => f.name === name)) {
    return notify('同じフォーメーションが登録済みです');
  }

  formations.push({
    id: crypto.randomUUID(),
    name
  });

  $('newFormationName').value = '';

  await putState();
  render();
  notify('フォーメーションを追加しました');
});

// 個人成績追加
$('addRecord').addEventListener('click', () => {
  if (!players.length) return notify('先に選手を登録してください');

  const playerId = $('playerSelect').value;
  if (!playerId) return notify('選手を選択してください');

  if (pending.some(r => r.playerId === playerId)) {
    return notify('この選手は追加済みです');
  }

  const status = $('status').value;

  pending.push({
    playerId,
    status,
    goals: status === '未出場' ? 0 : validInt('goals'),
    assists: status === '未出場' ? 0 : validInt('assists'),
    defense: status === '未出場' ? 0 : validInt('defense'),
    mistakes: status === '未出場' ? 0 : validInt('mistakes'),
    subjective: Number($('subjective').value)
  });

  renderPending();
  clearRecordForm();
});

// 未出場選手の一括追加
$('addAllUnused').addEventListener('click', () => {
  const added = new Set(pending.map(r => r.playerId));
  const remaining = players.filter(p => !added.has(p.id));

  remaining.forEach(p => pending.push({
    playerId: p.id,
    status: '未出場',
    goals: 0,
    assists: 0,
    defense: 0,
    mistakes: 0,
    subjective: 3
  }));

  renderPending();
  notify(`${remaining.length}人を未出場として追加しました`);
});

// フォーメーション情報を取得
function getSelectedFormation() {
  const id = $('formationSelect').value;
  if (!id) return null;

  const formation = formations.find(f => f.id === id);
  if (!formation) return null;

  const lines = formationPositions(formation.name);
  const savedLines = [];
  const used = new Set();

  lines.forEach((line, lineIndex) => {
    const savedLine = [];

    line.forEach((slot, i) => {
      const select = document.querySelector(
        `[data-formation-player="${lineIndex}-${i}"]`
      );
      const player = players.find(p => p.id === select?.value);

      if (player) {
        if (used.has(player.id)) {
          throw new Error('同じ選手を複数の位置に配置できません');
        }
        used.add(player.id);
      }

      savedLine.push({
        position: slot.position,
        playerId: player?.id || '',
        name: player?.name || ''
      });
    });

    savedLines.push(savedLine);
  });

  const goalkeeperSelect = document.querySelector(
    '[data-formation-player="goalkeeper"]'
  );

  const goalkeeper = players.find(
    p => p.id === goalkeeperSelect?.value
  );

  if (goalkeeper) {
    if (used.has(goalkeeper.id)) {
      throw new Error('同じ選手を複数の位置に配置できません');
    }
    used.add(goalkeeper.id);
  }

  return {
    name: formation.name,
    lines: savedLines,
    goalkeeper: {
      playerId: goalkeeper?.id || '',
      name: goalkeeper?.name || '',
      position: 'GK'
    }
  };
}

// 試合登録
$('saveMatch').addEventListener('click', async () => {
  if (!pending.length) return notify('個人成績を追加してください');

  const opponent = $('opponent').value.trim();
  if (!opponent) return notify('対戦相手を入力してください');

  const season = Number($('season').value);
  const competition = $('competition').value;
  const stage = $('stage').value;

  if (!competitions.includes(competition) || !stage) {
    return notify('大会・節またはラウンドを確認してください');
  }

  if (matches.some(m =>
    m.season === season &&
    m.competition === competition &&
    m.stage === stage
  )) {
    return notify('このシーズン・大会・節またはラウンドは登録済みです');
  }

  let formation;

  try {
    formation = getSelectedFormation();
  } catch (e) {
    return notify(e.message);
  }

  const leagueRound = [
    'N1リーグ', 'N2リーグ', 'Sリーグ', 'Fリーグ'
  ].includes(competition)
    ? Number(stage.match(/\d+/)?.[0])
    : null;

  const records = pending.map(r => {
    const p = players.find(x => x.id === r.playerId);
    return {
      ...r,
      playerName: p?.name || '',
      position: p?.position || 'MF'
    };
  });

  matches.push({
    id: crypto.randomUUID(),
    season,
    competition,
    stage,
    round: leagueRound,
    opponent,
    ourScore: validInt('ourScore'),
    theirScore: validInt('theirScore'),
    records,
    formation,
    created: Date.now()
  });

  pending = [];

  $('opponent').value = '';
  $('ourScore').value = 0;
  $('theirScore').value = 0;
  $('formationSelect').value = '';

  await putState();
  render();
  notify('試合を保存しました');
});

// 一覧の操作
document.addEventListener('click', async e => {
  const t = e.target;

  if (t.dataset.removePending !== undefined) {
    pending.splice(Number(t.dataset.removePending), 1);
    renderPending();
  }

  if (t.dataset.deletePlayer) {
    if (!confirm('この選手を削除しますか？過去の試合記録は残ります。')) return;

    players = players.filter(p => p.id !== t.dataset.deletePlayer);
    await putState();
    render();
  }

  if (t.dataset.deleteMatch) {
    if (!confirm('この試合記録を削除しますか？')) return;

    matches = matches.filter(m => m.id !== t.dataset.deleteMatch);
    await putState();
    render();
  }

  if (t.dataset.deleteFormation) {
    if (!confirm('このフォーメーションを削除しますか？過去の試合記録は残ります。')) return;

    formations = formations.filter(
      f => f.id !== t.dataset.deleteFormation
    );

    await putState();
    render();
    notify('フォーメーションを削除しました');
  }

  if (t.dataset.detailMatch) {
    const detail = $(`detail-${t.dataset.detailMatch}`);
    if (detail) detail.hidden = !detail.hidden;
  }
});

// バックアップ書き出し
$('exportData').addEventListener('click', () => {
  const payload = {
    app: 'player-rating-manager',
    version: 1,
    exportedAt: new Date().toISOString(),
    players,
    matches,
    formations
  };

  const blob = new Blob(
    [JSON.stringify(payload, null, 2)],
    { type: 'application/json' }
  );

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');

  a.href = url;
  a.download = '選手評価バックアップ.json';
  a.click();

  setTimeout(() => URL.revokeObjectURL(url), 1000);
  notify('バックアップを書き出しました');
});

// バックアップ読み込み
$('importFile').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;

  try {
    if (file.size > 5 * 1024 * 1024) {
      throw new Error('ファイルサイズが大きすぎます');
    }

    const data = JSON.parse(await file.text());

    if (
      data.app !== 'player-rating-manager' ||
      data.version !== 1 ||
      !Array.isArray(data.players) ||
      !Array.isArray(data.matches)
    ) {
      throw new Error('対応していないバックアップ形式です');
    }

    if (data.players.length > 1000 || data.matches.length > 10000) {
      throw new Error('データ件数が上限を超えています');
    }

    const ids = new Set();

    for (const p of data.players) {
      if (
        typeof p.id !== 'string' ||
        typeof p.name !== 'string' ||
        !['FW', 'MF', 'DF', 'GK'].includes(p.position) ||
        ids.has(p.id)
      ) {
        throw new Error('選手データに不備があります');
      }
      ids.add(p.id);
    }

    for (const m of data.matches) {
      const validOldRound =
        Number.isInteger(m.round) &&
        m.round >= 1 &&
        m.round <= 52;

      const validNewStage =
        typeof m.competition === 'string' &&
        competitions.includes(m.competition) &&
        typeof m.stage === 'string' &&
        m.stage.length > 0 &&
        m.stage.length <= 40;

      if (
        !Number.isInteger(m.season) ||
        m.season < 1 ||
        m.season > 30 ||
        (!validOldRound && !validNewStage) ||
        !Array.isArray(m.records) ||
        m.records.length > 100
      ) {
        throw new Error('試合データに不備があります');
      }

      for (const r of m.records) {
        if (
          !ids.has(r.playerId) ||
          !['出場', '途中出場', '未出場'].includes(r.status) ||
          ![r.goals, r.assists, r.defense, r.mistakes, r.subjective]
            .every(Number.isFinite)
        ) {
          throw new Error('個人成績データに不備があります');
        }
      }
    }

    if (!confirm('現在のデータをバックアップ内容に置き換えます。続けますか？')) {
      return;
    }

    players = data.players;
    matches = data.matches;
    formations = Array.isArray(data.formations)
      ? data.formations
      : defaultFormations.map(name => ({
          id: crypto.randomUUID(),
          name
        }));

    await putState();
    render();
    notify('バックアップを復元しました');

  } catch (err) {
    notify('読み込み失敗：' + err.message);
  } finally {
    e.target.value = '';
  }
});

// 初期化
(async () => {
  try {
    if (!('indexedDB' in window)) {
      throw new Error('IndexedDBが利用できません');
    }

    db = await openDB();
    const s = await getState();

    players = Array.isArray(s.players) ? s.players : [];
    matches = Array.isArray(s.matches) ? s.matches : [];

    formations = Array.isArray(s.formations) && s.formations.length
      ? s.formations
      : defaultFormations.map(name => ({
          id: crypto.randomUUID(),
          name
        }));

    await putState();
    render();

    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

  } catch (e) {
    notify('初期化できません：' + e.message);
  }
})();
