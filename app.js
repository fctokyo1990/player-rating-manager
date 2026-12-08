
'use strict';

const DB_NAME = 'player-rating-local-v1';
const DB_VERSION = 1;

let db;
let players = [];
let matches = [];
let formations = [];
let pending = [];

const $ = id => document.getElementById(id);

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({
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

function notify(message) {
  const notice = $('notice');
  notice.textContent = message;
  notice.style.display = 'block';

  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => {
    notice.style.display = 'none';
  }, 2400);
}

/* ------------------------------
   データベース
------------------------------ */

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const database = request.result;

      if (!database.objectStoreNames.contains('state')) {
        database.createObjectStore('state');
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function getState() {
  return new Promise((resolve, reject) => {
    const request = db.transaction('state')
      .objectStore('state')
      .get('main');

    request.onsuccess = () => {
      resolve(request.result || {
        players: [],
        matches: [],
        formations: []
      });
    };

    request.onerror = () => reject(request.error);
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
    tx.onabort = () => reject(tx.error);
  });
}

/* ------------------------------
   評価計算
   既存の計算式を維持
------------------------------ */

function scoreFor(player, record, cleanSheet) {
  const weights = {
    FW: [1.5, 1, .15, .5, .1],
    MF: [1.1, 1.2, .35, .5, .25],
    DF: [.7, .7, .55, .5, .8],
    GK: [.2, .3, .5, .6, 1.2]
  }[player.position] || [1, 1, .2, .5, .2];

  const numerical = Math.max(1, Math.min(
    10,
    5 +
    record.goals * weights[0] +
    record.assists * weights[1] +
    record.defense * weights[2] -
    record.mistakes * weights[3] +
    (cleanSheet ? weights[4] : 0)
  ));

  return Math.round((
    numerical * .7 +
    (record.subjective * 2) * .3
  ) * 10) / 10;
}

/* ------------------------------
   大会・節の管理
------------------------------ */

function getStages(competition) {
  if (['N1リーグ', 'N2リーグ', 'Sリーグ', 'Fリーグ'].includes(competition)) {
    return Array.from({ length: 52 }, (_, i) => `第${i + 1}節`);
  }

  if (competition === 'ジャパン杯') {
    return ['1回戦', '2回戦', '準々決勝', '準決勝', '決勝'];
  }

  if (competition === 'ワールドCC') {
    return ['準々決勝', '準決勝', '決勝'];
  }

  if (competition === 'アジアCT') {
    return [
      'リーグ戦 第1戦',
      'リーグ戦 第2戦',
      'リーグ戦 第3戦',
      '決勝'
    ];
  }

  return [];
}

function updateStages() {
  const select = $('stage');
  const previous = select.value;
  const stages = getStages($('competition').value);

  select.innerHTML = stages.map(stage =>
    `<option value="${esc(stage)}">${esc(stage)}</option>`
  ).join('');

  if (stages.includes(previous)) {
    select.value = previous;
  }
}

/* ------------------------------
   フォーメーション
------------------------------ */

function formationNumbers(name) {
  return String(name).split('-').map(Number);
}

function isValidFormationName(name) {
  if (!/^\d+(?:-\d+)+$/.test(name)) return false;

  const numbers = formationNumbers(name);

  return (
    numbers.length >= 2 &&
    numbers.length <= 5 &&
    numbers.every(n => Number.isInteger(n) && n >= 1 && n <= 5) &&
    numbers.reduce((sum, n) => sum + n, 0) === 10
  );
}

// フォーメーション表記はDF-MF-FWの順
function formationPositions(name) {
  const numbers = formationNumbers(name);

  return numbers.map((count, lineIndex) => {
    let position = 'MF';

    if (lineIndex === 0) {
      position = 'DF';
    } else if (lineIndex === numbers.length - 1) {
      position = 'FW';
    }

    return Array.from({ length: count }, (_, index) => ({
      position,
      lineIndex,
      index
    }));
  });
}

function updateFormationSelect() {
  const select = $('formationSelect');
  const previous = select.value;

  select.innerHTML = `
    <option value="">選択しない</option>
    ${formations.map(formation => `
      <option value="${esc(formation.id)}">
        ${esc(formation.name)}
      </option>
    `).join('')}
  `;

  if (formations.some(f => f.id === previous)) {
    select.value = previous;
  }

  renderFormationSlots();
}

function renderFormationSlots() {
  const id = $('formationSelect').value;
  const formation = formations.find(f => f.id === id);
  const element = $('formationSlots');

  if (!formation) {
    element.innerHTML =
      '<p class="hint">フォーメーションを選択すると選手の配置欄が表示されます。</p>';
    return;
  }

  const lines = formationPositions(formation.name);

  element.innerHTML = lines.map((line, lineIndex) => {
    const position = line[0].position;

    return `
      <div class="formation-line">
        <h4>${position}（${line.length}人）</h4>
        <div class="grid">
          ${line.map((slot, index) => `
            <label>
              ${position} ${index + 1}
              <select data-formation-player="${lineIndex}-${index}">
                <option value="">未配置</option>
                ${players.filter(p => p.position !== 'GK').map(p => `
                  <option value="${esc(p.id)}">
                    ${esc(p.name)}（${esc(p.position)}）
                  </option>
                `).join('')}
              </select>
            </label>
          `).join('')}
        </div>
      </div>
    `;
  }).join('') + `
    <div class="formation-line">
      <h4>GK（1人）</h4>
      <label>
        ゴールキーパー
        <select data-formation-player="goalkeeper">
          <option value="">未配置</option>
          ${players.filter(p => p.position === 'GK').map(p => `
            <option value="${esc(p.id)}">
              ${esc(p.name)}（GK）
            </option>
          `).join('')}
        </select>
      </label>
    </div>
    <p class="hint">選手を配置しない枠は空欄でも構いません。</p>
  `;
}

function getSelectedFormation() {
  const id = $('formationSelect').value;
  const formation = formations.find(f => f.id === id);

  if (!formation) return null;

  const lines = formationPositions(formation.name);

  const savedLines = lines.map((line, lineIndex) => ({
    position: line[0].position,
    players: line.map((slot, index) => {
      const select = document.querySelector(
        `[data-formation-player="${lineIndex}-${index}"]`
      );

      return select?.value || null;
    })
  }));

  const goalkeeper =
    document.querySelector('[data-formation-player="goalkeeper"]')?.value || null;

  const selectedIds = savedLines.flatMap(line =>
    line.players.filter(Boolean)
  );

  if (goalkeeper) selectedIds.push(goalkeeper);

  if (new Set(selectedIds).size !== selectedIds.length) {
    notify('同じ選手を複数のポジションに配置できません');
    return undefined;
  }

  return {
    formationId: formation.id,
    formationName: formation.name,
    lines: savedLines,
    goalkeeper
  };
}

function renderFormations() {
  const element = $('formationsList');

  element.innerHTML = formations.length
    ? formations.map(formation => `
        <div class="item">
          <b>${esc(formation.name)}</b>
          <button class="danger"
            data-delete-formation="${esc(formation.id)}">
            削除
          </button>
        </div>
      `).join('')
    : 'フォーメーションがありません。';

  updateFormationSelect();
}

function renderMatchFormation(formation) {
  if (!formation) {
    return '<p class="hint">フォーメーションは登録されていません。</p>';
  }

  const lines = [...(formation.lines || [])].reverse();

  const lineHtml = lines.map(line => `
    <div class="formation-display-line">
      <b>${esc(line.position)}</b>
      <div class="formation-display">
        ${(line.players || []).map(id => {
          const player = players.find(p => p.id === id);
          const record = player ? player.name : '未配置';

          return `<span class="formation-player">${esc(record)}</span>`;
        }).join('')}
      </div>
    </div>
  `).join('');

  const goalkeeper = players.find(p => p.id === formation.goalkeeper);

  return `
    <h4>${esc(formation.formationName)}</h4>
    ${lineHtml}
    <div class="formation-display-line">
      <b>GK</b>
      <div class="formation-display">
        <span class="formation-player">
          ${esc(goalkeeper?.name || '未配置')}
        </span>
      </div>
    </div>
  `;
}

/* ------------------------------
   セレクトボックス
------------------------------ */

function fillSelects() {
  const playerSelect = $('playerSelect');
  const previousPlayer = playerSelect.value;

  playerSelect.innerHTML = players.map(player => `
    <option value="${esc(player.id)}">
      ${esc(player.name)}（${esc(player.position)}）
    </option>
  `).join('');

  if (players.some(p => p.id === previousPlayer)) {
    playerSelect.value = previousPlayer;
  }

  const seasonSelect = $('season');
  const previousSeason = seasonSelect.value;

  seasonSelect.innerHTML = Array.from({ length: 30 }, (_, i) => `
    <option value="${i + 1}">第${i + 1}シーズン</option>
  `).join('');

  if (previousSeason) {
    seasonSelect.value = previousSeason;
  }

  updateStages();
}

/* ------------------------------
   画面表示
------------------------------ */

function renderPending() {
  const element = $('pendingList');

  if (!pending.length) {
    element.textContent = 'まだ選手が追加されていません。';
    return;
  }

  element.innerHTML = pending.map((record, index) => {
    const player = players.find(p => p.id === record.playerId);

    return `
      <div class="item">
        <div>
          <b>${esc(player?.name || record.playerName || '削除済み選手')}</b>
          <small>
            ${esc(record.status)}
            ${record.status === '未出場' ? '' :
              ` / 得点${record.goals}・アシスト${record.assists}・主観${record.subjective}`}
          </small>
        </div>
        <button class="danger" data-remove-pending="${index}">削除</button>
      </div>
    `;
  }).join('');
}

function renderPlayers() {
  $('playersList').innerHTML = players.length
    ? players.map(player => `
        <div class="item">
          <div>
            <b>${esc(player.name)}</b>
            <small>${esc(player.position)}</small>
          </div>
          <button class="danger"
            data-delete-player="${esc(player.id)}">削除</button>
        </div>
      `).join('')
    : '選手が登録されていません。';
}

function renderRanking() {
  const rows = players.map(player => {
    const records = matches.flatMap(match =>
      (match.records || [])
        .filter(record =>
          record.playerId === player.id &&
          record.status !== '未出場'
        )
        .map(record => ({ record, match }))
    );

    const average = records.length
      ? records.reduce((sum, item) =>
          sum + scoreFor(
            player,
            item.record,
            item.match.theirScore === 0
          ), 0) / records.length
      : 0;

    return {
      player,
      records,
      average,
      goals: records.reduce((sum, x) => sum + (Number(x.record.goals) || 0), 0),
      assists: records.reduce((sum, x) => sum + (Number(x.record.assists) || 0), 0),
      clean: records.filter(x => x.match.theirScore === 0).length
    };
  }).sort((a, b) => b.average - a.average);

  $('rankingList').innerHTML = rows.length
    ? rows.map((row, index) => `
        <div class="item">
          <div>
            <b>${index + 1}位 ${esc(row.player.name)}</b>
            <small>
              ${esc(row.player.position)} /
              出場記録 ${row.records.length}試合 /
              得点 ${row.goals} /
              アシスト ${row.assists} /
              無失点 ${row.clean}
            </small>
          </div>
          <span class="score">
            ${row.records.length ? row.average.toFixed(1) : '—'}
          </span>
        </div>
      `).join('')
    : '選手を登録してください。';
}

function matchLabel(match) {
  if (match.competition && match.stage) {
    return `${esc(match.competition)}・${esc(match.stage)}`;
  }

  return `旧記録・第${esc(match.round)}節`;
}

function renderHistory() {
  $('historyList').innerHTML = matches.length
    ? [...matches]
        .sort((a, b) => (b.created || 0) - (a.created || 0))
        .map(match => {
          const played = (match.records || []).filter(
            record => record.status !== '未出場'
          );

          return `
            <div class="history-card">
              <button class="history-toggle"
                data-toggle-detail="${esc(match.id)}">
                <b>
                  第${esc(match.season)}シーズン・
                  ${matchLabel(match)}　
                  ${esc(match.opponent)}
                </b>
                <span>${match.ourScore} - ${match.theirScore}</span>
                <small>
                  出場 ${played.length}人 /
                  登録 ${(match.records || []).length}人
                </small>
              </button>

              <div class="history-detail" id="detail-${esc(match.id)}" hidden>
                <h3>試合詳細</h3>
                <p>
                  ${match.ourScore} - ${match.theirScore}
                  ${match.theirScore === 0 ? '（無失点）' : ''}
                </p>

                <h4>フォーメーション</h4>
                ${renderMatchFormation(match.formation)}

                <h4>出場選手の評価</h4>
                ${played.length ? played.map(record => {
                  const player = players.find(p => p.id === record.playerId);
                  const name = player?.name || record.playerName || '削除済み選手';
                  const position = player?.position || record.position || 'MF';
                  const rating = scoreFor(
                    { position },
                    record,
                    match.theirScore === 0
                  );

                  return `
                    <div class="item">
                      <div>
                        <b>${esc(name)}</b>
                        <small>
                          ${esc(record.status)} /
                          得点 ${record.goals} /
                          アシスト ${record.assists}
                        </small>
                      </div>
                      <span class="score">${rating.toFixed(1)}</span>
                    </div>
                  `;
                }).join('') : '<p>出場選手の記録はありません。</p>'}

                <h4>未出場選手</h4>
                ${(match.records || []).filter(r => r.status === '未出場').length
                  ? (match.records || [])
                      .filter(r => r.status === '未出場')
                      .map(record => {
                        const player = players.find(p => p.id === record.playerId);
                        return `<p>${esc(player?.name || record.playerName || '削除済み選手')}</p>`;
                      }).join('')
                  : '<p>なし</p>'}
              </div>

              <button class="danger"
                data-delete-match="${esc(match.id)}">試合を削除</button>
            </div>
          `;
        }).join('')
    : '試合履歴はありません。';
}

function render() {
  fillSelects();
  renderPending();
  renderPlayers();
  renderRanking();
  renderHistory();
  renderFormations();

  $('storageStatus').textContent =
    `保存先：このブラウザのIndexedDB / 選手${players.length}人・試合${matches.length}件・フォーメーション${formations.length}種類`;
}

/* ------------------------------
   入力補助
------------------------------ */

function validInt(id) {
  const value = Number($(id).value);

  return Number.isInteger(value) && value >= 0 && value <= 99
    ? value
    : 0;
}

function clearRecordForm() {
  $('goals').value = 0;
  $('assists').value = 0;
  $('defense').value = 0;
  $('mistakes').value = 0;
  $('subjective').value = 3;
  $('status').value = '出場';
}

/* ------------------------------
   タブ切り替え
------------------------------ */

document.querySelectorAll('.tab').forEach(button => {
  button.addEventListener('click', () => {
    document.querySelectorAll('.tab,.panel').forEach(element => {
      element.classList.remove('active');
    });

    button.classList.add('active');
    $(button.dataset.tab).classList.add('active');
  });
});

/* ------------------------------
   選手登録
------------------------------ */

$('addPlayer').addEventListener('click', async () => {
  const name = $('newPlayerName').value.trim();

  if (!name) {
    return notify('選手名を入力してください');
  }

  if (players.some(player => player.name === name)) {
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

/* ------------------------------
   フォーメーション登録・削除
------------------------------ */

$('addFormation').addEventListener('click', async () => {
  const name = $('newFormationName').value.trim();

  if (!isValidFormationName(name)) {
    return notify('数字の合計が10になる形式で入力してください');
  }

  if (formations.some(f => f.name === name)) {
    return notify('同じフォーメーションが登録されています');
  }

  formations.push({
    id: crypto.randomUUID(),
    name
  });

  $('newFormationName').value = '';

  await putState();
  render();
  notify(`${name}を追加しました`);
});

$('formationSelect').addEventListener('change', renderFormationSlots);
$('competition').addEventListener('change', updateStages);

/* ------------------------------
   個人成績の追加
------------------------------ */

$('addRecord').addEventListener('click', () => {
  if (!players.length) {
    return notify('先に選手を登録してください');
  }

  const playerId = $('playerSelect').value;
  const player = players.find(p => p.id === playerId);

  if (!player) {
    return notify('選手を選択してください');
  }

  if (pending.some(record => record.playerId === playerId)) {
    return notify('この選手は追加済みです');
  }

  const status = $('status').value;

  pending.push({
    playerId,
    playerName: player.name,
    position: player.position,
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

$('addAllUnused').addEventListener('click', () => {
  const added = new Set(pending.map(record => record.playerId));
  const remaining = players.filter(player => !added.has(player.id));

  remaining.forEach(player => {
    pending.push({
      playerId: player.id,
      playerName: player.name,
      position: player.position,
      status: '未出場',
      goals: 0,
      assists: 0,
      defense: 0,
      mistakes: 0,
      subjective: 3
    });
  });

  renderPending();
  notify(`${remaining.length}人を未出場として追加しました`);
});

/* ------------------------------
   試合登録
------------------------------ */

$('saveMatch').addEventListener('click', async () => {
  if (!pending.length) {
    return notify('個人成績を追加してください');
  }

  const opponent = $('opponent').value.trim();

  if (!opponent) {
    return notify('対戦相手を入力してください');
  }

  const season = Number($('season').value);
  const competition = $('competition').value;
  const stage = $('stage').value;

  if (!competitions.includes(competition) || !stage) {
    return notify('大会・節またはラウンドを確認してください');
  }

  if (matches.some(match =>
    match.season === season &&
    match.competition === competition &&
    match.stage === stage
  )) {
    return notify('このシーズン・大会・節またはラウンドは登録済みです');
  }

  const formation = getSelectedFormation();

  if (formation === undefined) return;

  const leagueRound = [
    'N1リーグ', 'N2リーグ', 'Sリーグ', 'Fリーグ'
  ].includes(competition)
    ? Number(stage.match(/\d+/)?.[0])
    : null;

  const records = pending.map(record => ({
    ...record
  }));

  matches.push({
    id: crypto.randomUUID(),
    season,
    competition,
    stage,
    round: leagueRound,
    opponent,
    ourScore: validInt('ourScore'),
    theirScore: validInt('theirScore'),
    formation,
    records,
    created: Date.now()
  });

  pending = [];

  $('opponent').value = '';
  $('ourScore').value = 0;
  $('theirScore').value = 0;
  $('formationSelect').value = '';

  renderFormationSlots();

  await putState();
  render();
  notify('試合を保存しました');
});

/* ------------------------------
   履歴の詳細表示・削除
------------------------------ */

document.addEventListener('click', async event => {
  const button = event.target.closest('button');

  if (!button) return;

  if (button.dataset.removePending !== undefined) {
    pending.splice(Number(button.dataset.removePending), 1);
    renderPending();
    return;
  }

  if (button.dataset.toggleDetail) {
    const detail = $(`detail-${button.dataset.toggleDetail}`);

    if (detail) {
      detail.hidden = !detail.hidden;
    }

    return;
  }

  if (button.dataset.deletePlayer) {
    if (!confirm('この選手を削除しますか？過去の試合記録は残ります。')) {
      return;
    }

    players = players.filter(p => p.id !== button.dataset.deletePlayer);

    await putState();
    render();
    notify('選手を削除しました');
    return;
  }

  if (button.dataset.deleteFormation) {
    if (!confirm('このフォーメーションを削除しますか？過去の試合記録は残ります。')) {
      return;
    }

    formations = formations.filter(
      f => f.id !== button.dataset.deleteFormation
    );

    await putState();
    render();
    notify('フォーメーションを削除しました');
    return;
  }

  if (button.dataset.deleteMatch) {
    if (!confirm('この試合記録を削除しますか？')) {
      return;
    }

    matches = matches.filter(
      match => match.id !== button.dataset.deleteMatch
    );

    await putState();
    render();
    notify('試合を削除しました');
  }
});

/* ------------------------------
   バックアップ書き出し
------------------------------ */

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
  const link = document.createElement('a');

  link.href = url;
  link.download = '選手評価バックアップ.json';
  link.click();

  setTimeout(() => URL.revokeObjectURL(url), 1000);

  notify('バックアップを書き出しました');
});

/* ------------------------------
   バックアップ読み込み
------------------------------ */

$('importFile').addEventListener('change', async event => {
  const file = event.target.files[0];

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

    if (
      data.players.length > 1000 ||
      data.matches.length > 10000
    ) {
      throw new Error('データ件数が上限を超えています');
    }

    const ids = new Set();

    for (const player of data.players) {
      if (
        typeof player.id !== 'string' ||
        typeof player.name !== 'string' ||
        !['FW', 'MF', 'DF', 'GK'].includes(player.position) ||
        ids.has(player.id)
      ) {
        throw new Error('選手データに不備があります');
      }

      ids.add(player.id);
    }

    for (const match of data.matches) {
      const validOldRound =
        Number.isInteger(match.round) &&
        match.round >= 1 &&
        match.round <= 52;

      const validNewStage =
        typeof match.competition === 'string' &&
        competitions.includes(match.competition) &&
        typeof match.stage === 'string' &&
        match.stage.length > 0 &&
        match.stage.length <= 40;

      if (
        !Number.isInteger(match.season) ||
        match.season < 1 ||
        match.season > 30 ||
        (!validOldRound && !validNewStage) ||
        !Array.isArray(match.records) ||
        match.records.length > 100
      ) {
        throw new Error('試合データに不備があります');
      }

      for (const record of match.records) {
        if (
          typeof record.playerId !== 'string' ||
          !ids.has(record.playerId) ||
          !['出場', '途中出場', '未出場'].includes(record.status) ||
          ![
            record.goals,
            record.assists,
            record.defense,
            record.mistakes,
            record.subjective
          ].every(Number.isFinite)
        ) {
          throw new Error('個人成績データに不備があります');
        }
      }
    }

    const importedFormations = data.formations ?? [];

    if (!Array.isArray(importedFormations) || importedFormations.length > 100) {
      throw new Error('フォーメーションデータに不備があります');
    }

    const formationIds = new Set();

    for (const formation of importedFormations) {
      if (
        typeof formation.id !== 'string' ||
        typeof formation.name !== 'string' ||
        !isValidFormationName(formation.name) ||
        formationIds.has(formation.id)
      ) {
        throw new Error('フォーメーションデータに不備があります');
      }

      formationIds.add(formation.id);
    }

    if (!confirm('現在のデータをバックアップ内容に置き換えます。続けますか？')) {
      return;
    }

    players = data.players;
    matches = data.matches;
    formations = importedFormations.length
      ? importedFormations
      : defaultFormations.map(name => ({
          id: crypto.randomUUID(),
          name
        }));

    await putState();
    render();

    notify('バックアップを復元しました');
  } catch (error) {
    notify('読み込み失敗：' + error.message);
  } finally {
    event.target.value = '';
  }
});

/* ------------------------------
   初期化
------------------------------ */

(async () => {
  try {
    if (!('indexedDB' in window)) {
      throw new Error('IndexedDBが利用できません');
    }

    db = await openDB();

    const state = await getState();

    players = Array.isArray(state.players) ? state.players : [];
    matches = Array.isArray(state.matches) ? state.matches : [];

    formations = Array.isArray(state.formations)
      ? state.formations
      : [];

    if (formations.length === 0) {
      formations = defaultFormations.map(name => ({
        id: crypto.randomUUID(),
        name
      }));
    }

    await putState();
    render();

    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    notify('アプリを読み込みました');
  } catch (error) {
    notify('初期化できません：' + error.message);
  }
})();
