
'use strict';

const DB_NAME = 'player-rating-local-v1';
const DB_VERSION = 1;

let db, players = [], matches = [], pending = [];

const $ = id => document.getElementById(id);

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;',
  '"': '&quot;', "'": '&#39;'
}[c]));

const competitions = [
  'N1リーグ', 'N2リーグ', 'Sリーグ', 'Fリーグ',
  'ジャパン杯', 'アジアCT', 'ワールドCC'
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
      players: [], matches: []
    });
    r.onerror = () => reject(r.error);
  });
}

function putState() {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('state', 'readwrite');
    tx.objectStore('state').put({ players, matches }, 'main');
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
    5 + r.goals * w[0] + r.assists * w[1] +
    r.defense * w[2] - r.mistakes * w[3] +
    (cleanSheet ? w[4] : 0)
  ));

  return Math.round((n * .7 + (r.subjective * 2) * .3) * 10) / 10;
}

// 大会に応じて節・ラウンドの選択肢を切り替える
function updateStages() {
  const competition = $('competition').value;
  let stages = [];

  if (['N1リーグ', 'N2リーグ', 'Sリーグ', 'Fリーグ'].includes(competition)) {
    stages = Array.from({ length: 52 }, (_, i) => `第${i + 1}節`);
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

  $('stage').innerHTML = stages
    .map(s => `<option value="${esc(s)}">${esc(s)}</option>`)
    .join('');
}

function fillSelects() {
  $('playerSelect').innerHTML = players.map(p =>
    `<option value="${esc(p.id)}">${esc(p.name)}（${esc(p.position)}）</option>`
  ).join('');

  $('season').innerHTML = Array.from({ length: 30 }, (_, i) =>
    `<option value="${i + 1}">第${i + 1}シーズン</option>`
  ).join('');

  updateStages();
}

function renderPending() {
  const el = $('pendingList');

  if (!pending.length) {
    el.textContent = 'まだ選手が追加されていません。';
    return;
  }

  el.innerHTML = pending.map((r, i) => {
    const p = players.find(x => x.id === r.playerId);
    return `<div class="item">
      <div><b>${esc(p?.name || '削除済み選手')}</b>
      <small>${esc(r.status)}${r.status === '未出場' ? '' :
        ` / 得点${r.goals}・アシスト${r.assists}・主観${r.subjective}`}</small></div>
      <button class="danger" data-remove-pending="${i}">削除</button>
    </div>`;
  }).join('');
}

function renderPlayers() {
  $('playersList').innerHTML = players.length
    ? players.map(p => `<div class="item">
        <div><b>${esc(p.name)}</b><small>${esc(p.position)}</small></div>
        <button class="danger" data-delete-player="${esc(p.id)}">削除</button>
      </div>`).join('')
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
      p, recs, avg,
      goals: recs.reduce((s, x) => s + x.r.goals, 0),
      assists: recs.reduce((s, x) => s + x.r.assists, 0),
      clean: recs.filter(x => x.m.theirScore === 0).length
    };
  }).sort((a, b) => b.avg - a.avg);

  $('rankingList').innerHTML = rows.length
    ? rows.map((x, i) => `<div class="item">
        <div><b>${i + 1}位 ${esc(x.p.name)}</b>
        <small>${esc(x.p.position)} / 出場記録 ${x.recs.length}試合 /
        得点 ${x.goals} / アシスト ${x.assists} / 無失点 ${x.clean}</small></div>
        <span class="score">${x.recs.length ? x.avg.toFixed(1) : '—'}</span>
      </div>`).join('')
    : '選手を登録してください。';
}

function matchLabel(m) {
  // 新形式の記録
  if (m.competition && m.stage) {
    return `${esc(m.competition)}・${esc(m.stage)}`;
  }

  // 旧形式の記録は従来どおり表示
  return `旧記録・第${m.round}節`;
}

function renderHistory() {
  $('historyList').innerHTML = matches.length
    ? [...matches].sort((a, b) => b.created - a.created).map(m =>
        `<div class="item">
          <div>
            <b>第${m.season}シーズン・${matchLabel(m)}　${esc(m.opponent)}</b>
            <small>${m.ourScore} - ${m.theirScore} / 登録選手 ${(m.records || []).length}人</small>
            ${(m.records || []).map(r => {
              const p = players.find(x => x.id === r.playerId);
              return `<small>${esc(p?.name || '削除済み')}：${esc(r.status)}${
                r.status === '未出場' ? '' :
                `・評価 ${scoreFor(p || { position: 'MF' }, r, m.theirScore === 0).toFixed(1)}`
              }</small>`;
            }).join('')}
          </div>
          <button class="danger" data-delete-match="${esc(m.id)}">削除</button>
        </div>`
      ).join('')
    : '試合履歴はありません。';
}

function render() {
  fillSelects();
  renderPending();
  renderPlayers();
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

document.querySelectorAll('.tab').forEach(b =>
  b.addEventListener('click', () => {
    document.querySelectorAll('.tab,.panel')
      .forEach(x => x.classList.remove('active'));
    b.classList.add('active');
    $(b.dataset.tab).classList.add('active');
  })
);

$('competition').addEventListener('change', updateStages);

$('addPlayer').addEventListener('click', async () => {
  const name = $('newPlayerName').value.trim();
  if (!name) return notify('選手名を入力してください');
  if (players.some(p => p.name === name)) return notify('同じ名前の選手がいます');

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

  // 旧形式との互換性のため、リーグ戦ではroundも保持
  const leagueRound = ['N1リーグ', 'N2リーグ', 'Sリーグ', 'Fリーグ']
    .includes(competition) ? Number(stage.match(/\d+/)?.[0]) : null;

  matches.push({
    id: crypto.randomUUID(),
    season,
    competition,
    stage,
    round: leagueRound,
    opponent,
    ourScore: validInt('ourScore'),
    theirScore: validInt('theirScore'),
    records: pending,
    created: Date.now()
  });

  pending = [];
  $('opponent').value = '';
  $('ourScore').value = 0;
  $('theirScore').value = 0;

  await putState();
  render();
  notify('試合を保存しました');
});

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
});

$('exportData').addEventListener('click', () => {
  const payload = {
    app: 'player-rating-manager',
    version: 1,
    exportedAt: new Date().toISOString(),
    players,
    matches
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json'
  });

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = '選手評価バックアップ.json';
  a.click();

  setTimeout(() => URL.revokeObjectURL(url), 1000);
  notify('バックアップを書き出しました');
});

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
        Number.isInteger(m.round) && m.round >= 1 && m.round <= 52;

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
    await putState();
    render();
    notify('バックアップを復元しました');
  } catch (err) {
    notify('読み込み失敗：' + err.message);
  } finally {
    e.target.value = '';
  }
});

(async () => {
  try {
    if (!('indexedDB' in window)) {
      throw new Error('IndexedDBが利用できません');
    }

    db = await openDB();
    const s = await getState();

    players = Array.isArray(s.players) ? s.players : [];
    matches = Array.isArray(s.matches) ? s.matches : [];

    render();

    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  } catch (e) {
    notify('初期化できません：' + e.message);
  }
})();
