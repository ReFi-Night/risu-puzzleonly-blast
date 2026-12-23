//@name risu-puzzleonly-blast
//@api 3.0
//@version 0.26.2
//@update-url https://raw.githubusercontent.com/ReFi-Night/risu-puzzleonly-blast/main/risu-puzzleonly-blast.js
//@display-name 퍼즐온리 블라스트 0.26.2
//@arg button_location string 실행 버튼 위치 (chat, action, hamburger 중 입력 / 기본값: chat)
//@arg sound_enabled string 기본 효과음 설정 (on 또는 off / 기본값: on)

/**
 * RisuAI Plugin API v3.0 — 퍼즐온리 블라스트 (v0.26.2)
 *
 * - 즉시 진입(바로 보드 이어하기/시작) + RisuAI 답장 생성/도착 실시간 알림 배지(클릭 시 채팅 즉시 복귀)
 * - 레벨/EXP 폐지 · 공격력 10 고정(UI 비표시) · ❤️ 3회 피격 하트 체력(1회 공격 시 -1 · 총 15~20턴 마지노선)
 * - 중앙 적 공격 카운트다운(교대 공격 · 보스 단독 3턴 고속 공격 & 선처치 공격 저지) + 스테이지 진행 비례 난이도 상승
 * - 웨이브 구성: 일반 스테이지(1→1→2마리) · 보스 스테이지(2→3→보스 단독 1마리)
 * - 동료 20인 체계 & 1명 집중 동행(동료 영입 & 강화 · 소드 스윙 제거 · 영입 전용 축하 팝업에서 동행하기/대기시키기 즉시 선택)
 * - RisuAI 채팅 답장 완료 시 🎟️ 부스터 이용권(💣 폭탄 · 🚀 폭죽 · 🌈 무지개) 중 랜덤 1장 지급, 스테이지 시작 전 자유 선택 사용!
 * - 동적 4색 보드(동행 동료 속성 최우선 → 적 약점 우선 → 기타 랜덤) + 연타 가능한 쾌속 구체/입력 버퍼링!
 * - 15개 랜드 × 5스테이지 × 3웨이브(총 75스테이지, 5-3 보스 단독전) · 총 56종 몬스터(일반 43 · 보스 13)!
 * - 스테이지 공식 기믹 11종 + 3단계 라이브 튜토리얼 & 기믹 도감
 *
 * 설치 방법:
 *   RisuAI 설정 -> 플러그인 -> 플러그인 가져오기(Import Plugin) -> 이 파일 선택
 */

(async () => {
  'use strict';

  const RisuAPI =
    typeof Risuai !== 'undefined'
      ? Risuai
      : typeof risuai !== 'undefined'
        ? risuai
        : null;

  const STORAGE_KEY = 'risu_cute_monster_rpg_v5';
  const GRID_SIZE = 8;
  const MAX_WAVE = 3;
  const BOARD_COLOR_COUNT = 4;
  const MAX_OBSTACLE_ON_BOARD = 16;
  const MAX_EQUIPPED_SKILLS = 1;
  const BOOSTER_TICKET_TYPES = [
    { id: 'bomb', name: '폭탄 이용권', shortName: '폭탄', icon: '💣', booster: 'bomb', desc: '시작 시 보드에 💣 폭탄 1개 배치' },
    { id: 'rocket', name: '폭죽 이용권', shortName: '폭죽', icon: '🚀', booster: 'rocket', desc: '시작 시 보드에 🚀 폭죽(로켓) 1개 배치' },
    { id: 'rainbow', name: '무지개 이용권', shortName: '무지개', icon: '🌈', booster: 'rainbow', desc: '시작 시 보드에 🌈 무지개 오브 1개 배치' },
  ];
  const BOOSTER_TICKET_MAP = Object.fromEntries(BOOSTER_TICKET_TYPES.map((t) => [t.id, t]));
  const STAT_SCALE = 10;
  const BASE_MAX_HERO_HP = 3;
  const HP_PER_LEVEL = 0;
  const BASE_HERO_ATK = 1 * STAT_SCALE;
  const ATK_PER_LEVEL = 0;
  const HONEY_ATK_BONUS = 0.2 * STAT_SCALE;
  function formatAtkDisplay(val) { return (Math.round((Number(val) || 0) * 10) / 10).toFixed(1); }

  // =========================================================================
  // 1. Storage & RisuAI Helpers
  // =========================================================================

  // =========================================================================
  // 15 Lands × 5 Sub-Stages × 3 Waves (v0.19.1 — 75 Stages Total · S.5 W.3 Fixed Boss)
  // =========================================================================

  const STAGE_WAVE_COUNT = 3;
  const LAND_SUBSTAGE_COUNT = 5;
  const TOTAL_LAND_WAVES = LAND_SUBSTAGE_COUNT * STAGE_WAVE_COUNT; // 15
  const ROCKFALL_POP_THRESHOLD = 35;
  const DYNAMITE_FUSE_MAX = 2;
  const DYNAMITE_POP_THRESHOLD = 35;
  const SODA_FOUNTAIN_CHARGE_MAX = 10;
  const BASE_EXP_MAX = 75;
  const EXP_GROWTH_RATE = 1.09;
  // v0.20.0: 보스 클리어률 ~40% 리밸런싱 및 목표 보스 도전 레벨(3~56) 맞춤 EXP 곡선 보정
  const BASE_STAGE_T0_EXP = 6;
  const BASE_STAGE_T1_EXP = 19;
  const STAGE_EXP_TIER_RATIO = 1.396;

  function calcHeroExpMax(lv) {
    const n = Math.max(1, Math.floor(Number(lv) || 1));
    return Math.round(BASE_EXP_MAX * Math.pow(EXP_GROWTH_RATE, n - 1));
  }

  function calcStageNormalExp(tier) {
    const t = Math.max(0, tier || 0);
    if (t === 0) return BASE_STAGE_T0_EXP;
    return Math.round(BASE_STAGE_T1_EXP * Math.pow(STAGE_EXP_TIER_RATIO, t - 1));
  }

  function calcSubStageClearExp(tier, subStage = LAND_SUBSTAGE_COUNT) {
    const s = Math.max(1, Math.min(LAND_SUBSTAGE_COUNT, Math.floor(Number(subStage) || 1)));
    const mult = s >= LAND_SUBSTAGE_COUNT ? 2.5 : 1.5;
    return Math.round(calcStageNormalExp(tier) * mult);
  }

  function calcStageFirstClearBonus(tier, subStage = LAND_SUBSTAGE_COUNT) {
    // v0.20.0: 후르츠 아일랜드(tier >= 1)부터 1~4스테이지 각 150코인, 5스테이지(보스) 400코인 (합계 1,000코인 유지)
    if ((Number(tier) || 0) < 1) return 0;
    const s = Math.max(1, Math.min(LAND_SUBSTAGE_COUNT, Math.floor(Number(subStage) || 1)));
    return s >= LAND_SUBSTAGE_COUNT ? 400 : 150;
  }

  function getSubStageClearedCount(data, stageId) {
    if (!data || !stageId) return 0;
    if (Array.isArray(data.clearedStages) && data.clearedStages.includes(stageId)) {
      return LAND_SUBSTAGE_COUNT;
    }
    return Math.max(0, Math.min(LAND_SUBSTAGE_COUNT, Math.floor(Number(data.stageSubCleared?.[stageId]) || 0)));
  }

  function toGlobalWave(subStage, waveNum) {
    const s = Math.max(1, Math.min(LAND_SUBSTAGE_COUNT, Math.floor(Number(subStage) || 1)));
    const w = Math.max(1, Math.min(STAGE_WAVE_COUNT, Math.floor(Number(waveNum) || 1)));
    return (s - 1) * STAGE_WAVE_COUNT + w;
  }

  function toEffectiveWave(subStage, waveNum) {
    const s = Math.max(1, Math.min(LAND_SUBSTAGE_COUNT, Math.floor(Number(subStage) || 1)));
    const w = Math.max(1, Math.min(STAGE_WAVE_COUNT, Math.floor(Number(waveNum) || 1)));
    return Math.min(10, (s - 1) * 2 + (w === STAGE_WAVE_COUNT ? 2 : 1));
  }

  const STARTER_STAGE_IDS = ['chili_desert', 'lemon_cave', 'pistachio_forest', 'mint_beach'];

  const STAGES = [
    {
      id: 'chili_desert',
      name: '칠리 사막',
      icon: '🌶️',
      tier: 0,
      hpScale: 0.83,
      dmgScale: 0.80,
      gimmick: null,
      reqStages: [],
      bossKey: 'peppergolem',
      accent: '#ff6b4a',
      monsters: ['salamander', 'currycat', 'pycorpion'],
      bossWave: [
        { key: 'salamander', boss: false },
        { key: 'peppergolem', boss: true },
        { key: 'currycat', boss: false },
        { key: 'pycorpion', boss: false },
      ],
    },
    {
      id: 'lemon_cave',
      name: '레몬 동굴',
      icon: '🍋',
      tier: 0,
      hpScale: 1.13,
      dmgScale: 1.05,
      gimmick: null,
      reqStages: ['chili_desert'],
      bossKey: 'sourzestgolem',
      accent: '#f5b324',
      monsters: ['orangerat', 'limesalter', 'thunderpion'],
      bossWave: [
        { key: 'orangerat', boss: false },
        { key: 'sourzestgolem', boss: true },
        { key: 'limesalter', boss: false },
        { key: 'thunderpion', boss: false },
      ],
    },
    {
      id: 'pistachio_forest',
      name: '피스타치오 숲',
      icon: '🌿',
      tier: 0,
      hpScale: 1.46,
      dmgScale: 1.36,
      gimmick: null,
      reqStages: ['lemon_cave'],
      bossKey: 'savorynutsgolem',
      accent: '#7cd92c',
      monsters: ['squitling', 'almondeagle', 'namonkey'],
      bossWave: [
        { key: 'squitling', boss: false },
        { key: 'savorynutsgolem', boss: true },
        { key: 'almondeagle', boss: false },
        { key: 'namonkey', boss: false },
      ],
    },
    {
      id: 'mint_beach',
      name: '민트 해변',
      icon: '🏖️',
      tier: 0,
      hpScale: 1.66,
      dmgScale: 1.52,
      gimmick: null,
      reqStages: ['pistachio_forest'],
      bossKey: 'chillingsodagolem',
      accent: '#38bdf8',
      monsters: ['crewcrab', 'blumonkey', 'sodawhale'],
      bossWave: [
        { key: 'crewcrab', boss: false },
        { key: 'chillingsodagolem', boss: true },
        { key: 'blumonkey', boss: false },
        { key: 'sodawhale', boss: false },
      ],
    },
    {
      id: 'fruit_island',
      name: '후르츠 아일랜드',
      icon: '🍇',
      tier: 1,
      hpScale: 1.32,
      dmgScale: 1.19,
      gimmick: 'grape_bomb',
      reqStages: ['mint_beach'],
      bossKey: 'sweetfruitsgolem',
      accent: '#c084fc',
      monsters: ['ollime', 'applepenguin', 'mangobird'],
      bossWave: [
        { key: 'ollime', boss: false },
        { key: 'sweetfruitsgolem', boss: true },
        { key: 'applepenguin', boss: false },
        { key: 'mangobird', boss: false },
      ],
    },
    {
      id: 'catad_catacombs',
      name: '망자의 카타콤',
      icon: '👻',
      tier: 2,
      hpScale: 1.11,
      dmgScale: 1.02,
      gimmick: 'soul',
      reqStages: ['fruit_island'],
      bossKey: 'catadknight',
      accent: '#94a3b8',
      monsters: ['catadskeleton', 'catadslime'],
      bossWave: [
        { key: 'catadskeleton', boss: false },
        { key: 'catadknight', boss: true },
        { key: 'catadslime', boss: false },
        { key: 'catadskeleton', boss: false },
      ],
    },
    {
      id: 'blackpepper_pyramid',
      name: '블랙페퍼 피라미드',
      icon: '🧻',
      tier: 3,
      hpScale: 0.89,
      dmgScale: 0.85,
      gimmick: 'mummy',
      reqStages: ['catad_catacombs'],
      bossKey: 'giantmummy',
      accent: '#eab308',
      monsters: ['mummy', 'mummycat'],
      bossWave: [
        { key: 'mummy', boss: false },
        { key: 'giantmummy', boss: true },
        { key: 'mummy', boss: false },
        { key: 'mummycat', boss: false },
      ],
    },
    {
      id: 'shineberry_garden',
      name: '샤인베리 정원',
      icon: '✨',
      tier: 4,
      hpScale: 1.04,
      dmgScale: 1.00,
      gimmick: 'light_prison',
      reqStages: ['blackpepper_pyramid'],
      bossKey: 'nightmarepumpkin',
      accent: '#fde047',
      monsters: ['brilly', 'rosevine', 'sundead'],
      bossWave: [
        { key: 'brilly', boss: false },
        { key: 'nightmarepumpkin', boss: true },
        { key: 'rosevine', boss: false },
        { key: 'sundead', boss: false },
      ],
    },
    {
      id: 'cinnamon_mine',
      name: '시나몬 광산',
      icon: '🧨',
      tier: 5,
      hpScale: 1.17,
      dmgScale: 1.09,
      gimmick: 'dynamite',
      reqStages: ['shineberry_garden'],
      bossKey: 'stoneeater',
      accent: '#a8a29e',
      monsters: ['rubyrock', 'sapphirock', 'emerock', 'diarock'],
      bossWave: [
        { key: 'rubyrock', boss: false },
        { key: 'stoneeater', boss: true },
        { key: 'sapphirock', boss: false },
        { key: 'emerock', boss: false },
      ],
    },
    {
      id: 'soda_strait',
      name: '소다 해협',
      icon: '⛲',
      tier: 6,
      hpScale: 0.86,
      dmgScale: 0.84,
      gimmick: 'soda_fountain',
      reqStages: ['cinnamon_mine'],
      bossKey: 'jetbird',
      accent: '#67e8f9',
      monsters: ['crewcrab', 'sodawhale', 'mangobird', 'jetbird'],
      bossWave: [
        { key: 'crewcrab', boss: false },
        { key: 'jetbird', boss: true },
        { key: 'mangobird', boss: false },
        { key: 'sodawhale', boss: false },
      ],
    },
    {
      id: 'honeydduk_forest',
      name: '꿀떡 숲',
      icon: '🍯',
      tier: 7,
      hpScale: 0.95,
      dmgScale: 0.92,
      gimmick: 'honey_pot',
      reqStages: ['soda_strait'],
      bossKey: 'giantbear',
      accent: '#f59e0b',
      monsters: ['fluffyfox', 'furwolf', 'vbear'],
      bossWave: [
        { key: 'fluffyfox', boss: false },
        { key: 'giantbear', boss: true },
        { key: 'vbear', boss: false },
        { key: 'furwolf', boss: false },
      ],
    },
    {
      id: 'yogurt_mountain',
      name: '요거트 설산',
      icon: '🏔️',
      tier: 8,
      hpScale: 0.74,
      dmgScale: 0.74,
      gimmick: 'hard_ice',
      reqStages: ['honeydduk_forest'],
      bossKey: 'taebaekho',
      accent: '#bae6fd',
      monsters: ['cookingbear', 'snowpangolin', 'snowfox'],
      bossWave: [
        { key: 'cookingbear', boss: false },
        { key: 'taebaekho', boss: true },
        { key: 'snowpangolin', boss: false },
        { key: 'snowfox', boss: false },
      ],
    },
    {
      id: 'steam_forest',
      name: '증기의 숲',
      icon: '🎋',
      tier: 9,
      hpScale: 0.84,
      dmgScale: 0.84,
      gimmick: 'bamboo',
      reqStages: ['yogurt_mountain'],
      bossKey: 'ulroof',
      accent: '#10b981',
      monsters: ['repanfu', 'ulroof', 'pigilpi'],
      bossWave: [
        { key: 'repanfu', boss: false },
        { key: 'ulroof', boss: true },
        { key: 'pigilpi', boss: false },
        { key: 'ulroof', boss: false },
      ],
    },
    {
      id: 'ghost_forest',
      name: '고스트 포레스트',
      icon: '🏮',
      tier: 10,
      hpScale: 0.81,
      dmgScale: 0.78,
      gimmick: 'ghost_lamp',
      reqStages: ['steam_forest'],
      bossKey: 'ruinedknight',
      accent: '#6366f1',
      monsters: ['undeadwolf', 'ghosaxe', 'petarn'],
      bossWave: [
        { key: 'undeadwolf', boss: false },
        { key: 'ruinedknight', boss: true },
        { key: 'ghosaxe', boss: false },
        { key: 'petarn', boss: false },
      ],
    },
    {
      id: 'bourbon_canyon',
      name: '버번 협곡',
      icon: '🥃',
      tier: 11,
      hpScale: 1.17,
      dmgScale: 1.08,
      gimmick: 'rockfall',
      reqStages: ['ghost_forest'],
      bossKey: 'roaringflame',
      accent: '#d97706',
      monsters: ['whiskeycoyote', 'oakboar', 'toximadillo', 'bourbonta'],
      bossWave: [
        { key: 'oakboar', boss: false },
        { key: 'roaringflame', boss: true },
        { key: 'toximadillo', boss: false },
        { key: 'bourbonta', boss: false },
      ],
    },
  ];

  function getStageById(stageId) {
    return STAGES.find((st) => st.id === stageId) || STAGES[0];
  }

  function isStageUnlocked(stageOrId, data) {
    const st = typeof stageOrId === 'string' ? STAGES.find((s) => s.id === stageOrId) : stageOrId;
    if (!st) return false;
    if (!Array.isArray(st.reqStages) || st.reqStages.length === 0) return true;
    const cleared = new Set(Array.isArray(data?.clearedStages) ? data.clearedStages : []);
    return st.reqStages.every((reqId) => cleared.has(reqId));
  }

  function getUnlockedStages(data) {
    return STAGES.filter((st) => isStageUnlocked(st, data));
  }

  function normalizeBoosterTickets(raw) {
    const out = { bomb: 0, rocket: 0, rainbow: 0 };
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const t of BOOSTER_TICKET_TYPES) {
        out[t.id] = Math.max(0, Math.floor(Number(raw[t.id]) || 0));
      }
    }
    return out;
  }

  function normalizeSelectedTickets(raw, tickets) {
    const owned = normalizeBoosterTickets(tickets);
    if (!Array.isArray(raw)) return [];
    return [...new Set(raw.filter((id) => Boolean(BOOSTER_TICKET_MAP[id]) && (owned[id] || 0) > 0))];
  }

  function getTotalTicketCount(data) {
    const tk = normalizeBoosterTickets(data?.boosterTickets);
    return tk.bomb + tk.rocket + tk.rainbow;
  }

  function grantRandomBoosterTicket(data) {
    if (!data) return null;
    data.boosterTickets = normalizeBoosterTickets(data.boosterTickets);
    const pick = BOOSTER_TICKET_TYPES[Math.floor(Math.random() * BOOSTER_TICKET_TYPES.length)];
    data.boosterTickets[pick.id] = (data.boosterTickets[pick.id] || 0) + 1;
    return pick;
  }

  function createDefaultSaveData() {
    return {
      coins: 0,
      unlockedSkills: [],
      equippedSkills: [],
      skillLevels: {},
      boosterTickets: { bomb: 0, rocket: 0, rainbow: 0 },
      selectedTickets: [],
      pendingTicketNotices: [],
      bestKills: 0,
      heroLv: 1,
      heroExp: 0,
      heroExpMax: BASE_EXP_MAX,
      clearedStages: [],
      stageSubCleared: {},
      stageBestWaves: {},
      lastStageId: 'chili_desert',
      lastSubStage: 1,
      bestWave: 0,
      bestClearedWave: 0,
      bestLevel: 1,
      debugMode: false,
      bestScore: 0,
      totalKills: 0,
      bestCombo: 0,
      leaderboard: [],
      selectedSkill: null,
      soundOn: true,
      seenMonsters: [],
      seenGimmicks: [],
      basicTutorialSeen: false,
      welcomeTicketGranted: false,
      activeRun: null,
    };
  }

  async function loadSaveData() {
    const defaults = createDefaultSaveData();
    try {
      let raw = null;
      if (RisuAPI && RisuAPI.pluginStorage) {
        raw = await RisuAPI.pluginStorage.getItem(STORAGE_KEY);
      } else if (typeof localStorage !== 'undefined') {
        raw = localStorage.getItem(STORAGE_KEY);
      }
      if (!raw) return defaults;
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      const merged = { ...defaults, ...parsed };
      merged.unlockedSkills = Array.isArray(merged.unlockedSkills)
        ? [...new Set(merged.unlockedSkills.filter((id) => Boolean(HERO_SKILLS[id])))]
        : [];

      const cleanLevels = {};
      if (merged.skillLevels && typeof merged.skillLevels === 'object' && !Array.isArray(merged.skillLevels)) {
        for (const [sid, lvVal] of Object.entries(merged.skillLevels)) {
          if (!HERO_SKILLS[sid]) continue;
          const maxLv = getSkillMaxLevel(sid);
          const n = Math.floor(Number(lvVal) || 0);
          if (n > 0 && maxLv > 0) cleanLevels[sid] = Math.min(maxLv, n);
        }
      }
      merged.skillLevels = cleanLevels;

      let eq = Array.isArray(merged.equippedSkills) ? merged.equippedSkills : [];
      if (eq.length === 0 && merged.selectedSkill && HERO_SKILLS[merged.selectedSkill] && merged.unlockedSkills.includes(merged.selectedSkill)) {
        eq = [merged.selectedSkill];
      }
      eq = [...new Set(eq.filter((id) => HERO_SKILLS[id] && merged.unlockedSkills.includes(id)))].slice(0, MAX_EQUIPPED_SKILLS);
      merged.equippedSkills = eq;
      merged.selectedSkill = eq[0] || null;
      merged.boosterTickets = normalizeBoosterTickets(merged.boosterTickets);
      merged.selectedTickets = normalizeSelectedTickets(merged.selectedTickets, merged.boosterTickets);
      merged.pendingTicketNotices = Array.isArray(merged.pendingTicketNotices)
        ? merged.pendingTicketNotices.filter((id) => Boolean(BOOSTER_TICKET_MAP[id])).slice(-12)
        : [];

      if (typeof merged.coins !== 'number' || Number.isNaN(merged.coins)) merged.coins = 0;
      if (typeof merged.bestClearedWave !== 'number' || Number.isNaN(merged.bestClearedWave)) {
        merged.bestClearedWave = Math.max(0, (merged.bestWave || 0) - 1);
      }
      if (!Array.isArray(merged.seenMonsters)) merged.seenMonsters = [];
      if (!Array.isArray(merged.seenGimmicks)) merged.seenGimmicks = [];
      if (typeof merged.basicTutorialSeen !== 'boolean') merged.basicTutorialSeen = false;
      if (typeof merged.welcomeTicketGranted !== 'boolean') merged.welcomeTicketGranted = false;
      merged.heroLv = Math.max(1, Math.floor(Number(merged.heroLv) || 1));
      merged.heroExpMax = calcHeroExpMax(merged.heroLv);
      merged.heroExp = Math.max(0, Math.min(merged.heroExpMax - 1, Math.floor(Number(merged.heroExp) || 0)));
      if (merged.heroLv > (merged.bestLevel || 1)) merged.bestLevel = merged.heroLv;
      const validStageIds = new Set(STAGES.map((st) => st.id));
      merged.clearedStages = Array.isArray(merged.clearedStages)
        ? [...new Set(merged.clearedStages.filter((id) => validStageIds.has(id)))]
        : [];
      const cleanSubCleared = {};
      if (merged.stageSubCleared && typeof merged.stageSubCleared === 'object' && !Array.isArray(merged.stageSubCleared)) {
        for (const [sid, sv] of Object.entries(merged.stageSubCleared)) {
          if (validStageIds.has(sid)) cleanSubCleared[sid] = Math.max(0, Math.min(LAND_SUBSTAGE_COUNT, Math.floor(Number(sv) || 0)));
        }
      }
      const cleanStageWaves = {};
      if (merged.stageBestWaves && typeof merged.stageBestWaves === 'object' && !Array.isArray(merged.stageBestWaves)) {
        for (const [sid, wv] of Object.entries(merged.stageBestWaves)) {
          if (validStageIds.has(sid)) {
            const val = Math.max(0, Math.min(TOTAL_LAND_WAVES, Math.floor(Number(wv) || 0)));
            cleanStageWaves[sid] = val;
          }
        }
      }
      for (const cid of merged.clearedStages) {
        cleanSubCleared[cid] = LAND_SUBSTAGE_COUNT;
        cleanStageWaves[cid] = TOTAL_LAND_WAVES;
      }
      merged.stageSubCleared = cleanSubCleared;
      merged.stageBestWaves = cleanStageWaves;
      merged.lastSubStage = Math.max(1, Math.min(LAND_SUBSTAGE_COUNT, Math.floor(Number(merged.lastSubStage) || 1)));
      if (!validStageIds.has(merged.lastStageId)) merged.lastStageId = 'chili_desert';
      const autoRecruited = autoRecruitUnlockedCompanions(merged);
      for (const sk of autoRecruited) {
        if (merged.equippedSkills.length < MAX_EQUIPPED_SKILLS && !merged.equippedSkills.includes(sk.id)) {
          merged.equippedSkills.push(sk.id);
        }
      }
      merged.selectedSkill = merged.equippedSkills[0] || null;
      if (merged.activeRun && (!Array.isArray(merged.activeRun.grid) || !Array.isArray(merged.activeRun.monsters) || !validStageIds.has(merged.activeRun.stageId))) {
        merged.activeRun = null;
      }
      return merged;
    } catch (err) {
      console.log('[MonsterPuzzle] Load save error:', err?.message || err);
      return defaults;
    }
  }

  async function saveGameData(data) {
    try {
      const payload = JSON.stringify(data);
      if (RisuAPI && RisuAPI.pluginStorage) {
        await Promise.race([
          RisuAPI.pluginStorage.setItem(STORAGE_KEY, payload),
          new Promise((resolve) => setTimeout(resolve, 1500)),
        ]);
      } else if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, payload);
      }
    } catch (err) {
      console.log('[MonsterPuzzle] Save error:', err?.message || err);
    }
  }

  function updateBestRecords(data, run) {
    if (!data || !run) return;
    const wave = Math.max(1, run.wave || 1);
    const level = Math.max(1, run.level || 1);
    const kills = Math.max(0, run.kills || 0);
    const score = Math.max(0, run.score || 0);

    if (wave > (data.bestWave || 0)) data.bestWave = wave;
    if (level > (data.bestLevel || 1)) data.bestLevel = level;
    if (kills > (data.bestKills || 0)) data.bestKills = kills;
    if (score > (data.bestScore || 0)) data.bestScore = score;
  }

  async function getActiveCharacterName() {
    if (!RisuAPI || typeof RisuAPI.getCharacter !== 'function') return null;
    try {
      const ch = await RisuAPI.getCharacter();
      if (ch && ch.name) return String(ch.name).slice(0, 24);
    } catch (_) {}
    return null;
  }

  // =========================================================================
  // 2. Cute Pop, Orb Impact & Skill Spawn Web Audio SFX Engine
  // =========================================================================

  class SoundEngine {
    constructor(enabled = true) {
      this.enabled = enabled;
      this.ctx = null;
    }

    ensureContext() {
      if (!this.enabled) return null;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    playPop(combo = 1, count = 2, isWeak = false) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const baseFreq = Math.min(920, (isWeak ? 420 : 320) + combo * 30 + Math.min(count, 10) * 16);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseFreq, now);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.48, now + 0.08);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.12, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.11);
    }

    playOrbHit(isWeak = false, idx = 0) {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const pitch = Math.min(1250, (isWeak ? 660 : 480) + (idx % 7) * 48);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = isWeak ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(pitch, now);
      osc.frequency.exponentialRampToValueAtTime(pitch * (isWeak ? 1.55 : 1.28), now + 0.065);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(isWeak ? 0.13 : 0.09, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.09);
    }

    playSkillSpawn() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      [587.33, 739.99, 880, 1174.66].forEach((f, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        const t = now + i * 0.045;
        osc.frequency.setValueAtTime(f, t);
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.13, t + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.19);
      });
    }

    playInvalid() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(200, now);
      osc.frequency.linearRampToValueAtTime(145, now + 0.08);
      gain.gain.setValueAtTime(0.1, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.1);
    }

    playBoosterCreate() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        const t = now + i * 0.04;
        osc.frequency.setValueAtTime(f, t);
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.11, t + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.15);
      });
    }

    playSlash() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.exponentialRampToValueAtTime(1260, now + 0.16);
      gain.gain.setValueAtTime(0.13, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.2);
    }

    playFireball() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(170, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.24);
      gain.gain.setValueAtTime(0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.27);
    }

    playArcane() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      [523.25, 659.25, 783.99, 987.77, 1174.66, 1318.5].forEach((f, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        const t = now + i * 0.032;
        osc.frequency.setValueAtTime(f, t);
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.1, t + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.21);
      });
    }

    playMonsterDefeat() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        const t = now + i * 0.06;
        osc.frequency.setValueAtTime(f, t);
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.13, t + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.26);
      });
    }

    playPenaltyCast() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      [250, 160].forEach((f, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sawtooth';
        const t = now + i * 0.075;
        osc.frequency.setValueAtTime(f, t);
        osc.frequency.exponentialRampToValueAtTime(f * 0.58, t + 0.13);
        gain.gain.setValueAtTime(0.09, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.16);
      });
    }

    playUnlock() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(660, now);
      osc.frequency.exponentialRampToValueAtTime(1046.5, now + 0.08);
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.1);
    }

    playRecruitFanfare() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      // 경쾌한 팡파르 아르페지오 + 화음 마무리 (C5-E5-G5-B5-C6 + 반짝 하모니)
      const notes = [
        { f: 523.25, t: 0.0, d: 0.18, type: 'triangle', v: 0.13 },
        { f: 659.25, t: 0.075, d: 0.18, type: 'triangle', v: 0.13 },
        { f: 783.99, t: 0.15, d: 0.2, type: 'triangle', v: 0.14 },
        { f: 987.77, t: 0.225, d: 0.22, type: 'sine', v: 0.12 },
        { f: 1046.5, t: 0.31, d: 0.45, type: 'triangle', v: 0.16 },
        { f: 1318.51, t: 0.31, d: 0.42, type: 'sine', v: 0.11 },
        { f: 1567.98, t: 0.36, d: 0.38, type: 'sine', v: 0.09 },
      ];
      for (const n of notes) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = n.type;
        const st = now + n.t;
        osc.frequency.setValueAtTime(n.f, st);
        gain.gain.setValueAtTime(0.001, st);
        gain.gain.linearRampToValueAtTime(n.v, st + 0.018);
        gain.gain.exponentialRampToValueAtTime(0.001, st + n.d);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(st);
        osc.stop(st + n.d + 0.02);
      }
    }

    playSplash() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      [520, 680, 420].forEach((f, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        const t = now + i * 0.045;
        osc.frequency.setValueAtTime(f, t);
        osc.frequency.exponentialRampToValueAtTime(f * 0.55, t + 0.14);
        gain.gain.setValueAtTime(0.09, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.16);
      });
    }

    playGameOver() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      [392, 349.23, 311.13, 261.63].forEach((f, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        const t = now + i * 0.12;
        osc.frequency.setValueAtTime(f, t);
        gain.gain.setValueAtTime(0.11, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.27);
      });
    }

    playReplyArrived() {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      [783.99, 1046.5, 1318.5].forEach((f, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        const t = now + i * 0.065;
        osc.frequency.setValueAtTime(f, t);
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.11, t + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.23);
      });
    }

    close() {
      if (this.ctx) {
        this.ctx.close().catch(() => {});
        this.ctx = null;
      }
    }
  }

  // =========================================================================
  // 3. 5 Elemental Blocks, 4 Regions & Chili Desert Monster Roster
  // =========================================================================

  const BLOCKS = [
    { id: 0, name: '불', fullName: '빨강 불꽃', emoji: '🔥', fill: '#ff4757', light: '#ff9aa2', dark: '#c21833', shape: 'flame' },
    { id: 1, name: '빛', fullName: '노랑 빛', emoji: '✨', fill: '#ffc312', light: '#fff28c', dark: '#cf8500', shape: 'light' },
    { id: 2, name: '풀', fullName: '초록 잎사귀', emoji: '🍃', fill: '#26c963', light: '#93f5b4', dark: '#11803c', shape: 'leaf' },
    { id: 3, name: '물', fullName: '파랑 물방울', emoji: '💧', fill: '#258fff', light: '#96d4ff', dark: '#1054b5', shape: 'drop' },
    { id: 4, name: '어둠', fullName: '보라 반달', emoji: '🌙', fill: '#9b4dff', light: '#ddb8ff', dark: '#5b1ab5', shape: 'moon' },
  ];

  // Companion SD Character Portraits (256x256 transparent WebP data URIs)
  const COMPANION_PORTRAITS = {
    burning_crash: "data:image/webp;base64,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",
    plasma_dash: "data:image/webp;base64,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",
    grass_arrow: "data:image/webp;base64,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",
    aqua_ball: "data:image/webp;base64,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",
  };

  function getCompanionPortrait(skillOrId) {
    const id = typeof skillOrId === 'string' ? skillOrId : skillOrId?.id;
    return (id && COMPANION_PORTRAITS[id]) || '';
  }

  const HERO_SKILLS = {
    burning_crash: {
      id: 'burning_crash',
      name: '블레인',
      skillName: '버닝 크래쉬',
      icon: '🔥',
      color: '#ff4757',
      reqColor: 0, // 불
      reqLabel: '🔥 불 블록 25개',
      chargeMax: 25,
      cost: 0,
      autoRecruit: true,
      element: 0,
      unlockSubClear: { stageId: 'chili_desert', subStage: 1 },
      desc: '십자 방향으로 모든 블록 파괴(14칸) → 🔥 불 속성 피해.',
    },
    plasma_dash: {
      id: 'plasma_dash',
      name: '일레스',
      skillName: '플라즈마 대쉬',
      icon: '⚡',
      color: '#ffc312',
      reqColor: 1, // 빛
      reqLabel: '✨ 빛 블록 25개',
      chargeMax: 25,
      cost: 0,
      autoRecruit: true,
      element: 1,
      unlockSubClear: { stageId: 'lemon_cave', subStage: 1 },
      desc: '대각선 네 방향으로 튕겨가며 14칸 파괴 → ✨ 빛 속성 피해.',
    },
    grass_arrow: {
      id: 'grass_arrow',
      name: '리플론',
      skillName: '그래스 애로우',
      icon: '🍀',
      color: '#26c963',
      reqColor: 2, // 풀
      reqLabel: '🍃 풀 블록 25개',
      chargeMax: 25,
      cost: 0,
      autoRecruit: true,
      element: 2,
      unlockSubClear: { stageId: 'pistachio_forest', subStage: 1 },
      desc: '십자 방향으로 모든 블록 파괴(14칸) → 🍃 풀 속성 피해.',
    },
    aqua_ball: {
      id: 'aqua_ball',
      name: '아클란',
      skillName: '아쿠아볼',
      icon: '💧',
      color: '#258fff',
      reqColor: 3, // 물
      reqLabel: '💧 물 블록 25개',
      chargeMax: 25,
      cost: 0,
      autoRecruit: true,
      element: 3,
      unlockSubClear: { stageId: 'mint_beach', subStage: 1 },
      desc: '주변 14칸 파괴 → 💧 물 속성 피해.',
    },
    block_convert: {
      id: 'block_convert',
      name: '그레트',
      skillName: '어둠의 연금술',
      icon: '🧬',
      color: '#9b4dff',
      reqColor: 4, // 어둠
      reqLabel: '🌙 어둠 블록 30개',
      chargeMax: 30,
      cost: 1500,
      element: 4,
      unlockSubClear: { stageId: 'fruit_island', subStage: 1 },
      desc: '무작위 20칸 파괴 → 🌙 어둠 속성 피해.',
    },
    coconut_chakram: {
      id: 'coconut_chakram',
      name: '루뱃',
      skillName: '코코넛 차크람',
      icon: '🥥',
      color: '#26c963',
      reqColor: 2, // 풀
      reqLabel: '🍃 풀 블록 30개',
      chargeMax: 30,
      cost: 1500,
      element: 2,
      unlockSubClear: { stageId: 'fruit_island', subStage: 1 },
      desc: '대각선 네 방향으로 튕겨가며 20칸 파괴 → 🍃 풀 속성 피해.',
    },
    healing_light: {
      id: 'healing_light',
      name: '세빌트',
      skillName: '치유의 빛',
      icon: '⚜️',
      color: '#fde047',
      reqColor: 1, // 빛
      reqLabel: '✨ 빛 블록 35개',
      chargeMax: 35,
      cost: 2000,
      element: 1,
      unlockSubClear: { stageId: 'catad_catacombs', subStage: 1 },
      desc: '무작위 20칸 파괴 → ✨ 빛 속성 피해 → 체력 ❤️ 1 회복(최대 체력 초과 불가).',
    },
    treasure_hunting: {
      id: 'treasure_hunting',
      name: '지롬',
      skillName: '트레져헌팅',
      icon: '💎',
      color: '#ff4757',
      reqColor: 0, // 불
      reqLabel: '🔥 불 블록 35개',
      chargeMax: 35,
      cost: 2000,
      element: 0,
      unlockSubClear: { stageId: 'blackpepper_pyramid', subStage: 1 },
      desc: '무작위 20칸 파괴 → 🔥 불 속성 피해 → 블록 5개 만큼의 추가 피해.',
    },
    shining_road: {
      id: 'shining_road',
      name: '베롯',
      skillName: '샤이닝 로드',
      icon: '🌟',
      color: '#fbbf24',
      reqColor: 1, // 빛
      reqLabel: '✨ 빛 블록 35개',
      chargeMax: 35,
      cost: 2000,
      element: 1,
      unlockSubClear: { stageId: 'shineberry_garden', subStage: 1 },
      desc: '이 위치와 무작위 구간들 세로 20칸 파괴 → ✨ 빛 속성 피해 → 2턴간 주는 데미지 50% 증가.',
    },
    heavy_dynamite: {
      id: 'heavy_dynamite',
      name: '마기오',
      skillName: '헤비 픽스액스',
      icon: '⛏️',
      color: '#ff4757',
      reqColor: 4, // 어둠
      reqLabel: '🌙 어둠 블록 30개',
      chargeMax: 30,
      cost: 1500,
      element: 0,
      unlockSubClear: { stageId: 'cinnamon_mine', subStage: 1 },
      desc: '대각선 네 방향으로 튕겨가며 20칸 파괴 → 🔥 불 속성 피해.',
    },
    marine_screw: {
      id: 'marine_screw',
      name: '마론',
      skillName: '마린 스크류',
      icon: '⚓️',
      color: '#0ea5e9',
      reqColor: 3, // 물
      reqLabel: '💧 물 블록 30개',
      chargeMax: 30,
      cost: 1500,
      element: 3,
      unlockSubClear: { stageId: 'soda_strait', subStage: 1 },
      desc: '이 위치와 무작위 구간들 세로 25칸 파괴 → 💧 물 속성 피해.',
    },
    pirate_sword: {
      id: 'pirate_sword',
      name: '피오립',
      skillName: '파이럿 소드',
      icon: '🦞',
      color: '#7c3aed',
      reqColor: 4, // 어둠
      reqLabel: '🌙 어둠 블록 30개',
      chargeMax: 30,
      cost: 1500,
      element: 4,
      unlockSubClear: { stageId: 'soda_strait', subStage: 1 },
      desc: '이 위치와 무작위 구간들 가로 25칸 파괴 → 🌙 어둠 속성 피해.',
    },
    engineering: {
      id: 'engineering',
      name: '에이엘',
      skillName: '엔지니어링',
      icon: '🔧',
      color: '#26c963',
      reqColor: 2, // 풀
      reqLabel: '🍃 풀 블록 30개',
      chargeMax: 30,
      cost: 1500,
      element: 2,
      unlockSubClear: { stageId: 'honeydduk_forest', subStage: 1 },
      desc: '무작위 25칸 파괴 → 🍃 풀 속성 피해.',
    },
    hammer_smash: {
      id: 'hammer_smash',
      name: '니엘',
      skillName: '해머 내려찍기',
      icon: '🔨',
      color: '#ef4444',
      reqColor: 0, // 불
      reqLabel: '🔥 불 블록 30개',
      chargeMax: 30,
      cost: 1500,
      element: 0,
      unlockSubClear: { stageId: 'honeydduk_forest', subStage: 1 },
      desc: '주변 25칸 파괴 → 🔥 불 속성 피해.',
    },
    bind_whip: {
      id: 'bind_whip',
      name: '메루올',
      skillName: '바인드 휩',
      icon: '❄️',
      color: '#ffc312',
      reqColor: 3, // 물
      reqLabel: '💧 물 블록 35개',
      chargeMax: 35,
      cost: 2000,
      element: 1,
      unlockSubClear: { stageId: 'yogurt_mountain', subStage: 1 },
      desc: '대각선 네 방향으로 튕겨가며 25칸 파괴 → ✨ 빛 속성 피해 → 다음 적의 공격 턴 2턴 지연.',
    },
    blue_qi_fist: {
      id: 'blue_qi_fist',
      name: '치룬',
      skillName: '청기혈권',
      icon: '🤜',
      color: '#0ea5e9',
      reqColor: 3, // 물
      reqLabel: '💧 물 블록 30개',
      chargeMax: 30,
      cost: 1500,
      element: 3,
      unlockSubClear: { stageId: 'steam_forest', subStage: 1 },
      desc: '무작위 세 곳에 폭발점을 두어 총 30칸 파괴 → 💧 물 속성 피해.',
    },
    sling_spear: {
      id: 'sling_spear',
      name: '린오',
      skillName: '슬링 스피어',
      icon: '📍',
      color: '#f97316',
      reqColor: 0, // 불
      reqLabel: '🔥 불 블록 30개',
      chargeMax: 30,
      cost: 1500,
      element: 0,
      unlockSubClear: { stageId: 'steam_forest', subStage: 1 },
      desc: '이 위치와 무작위 구간들 세로 30칸 파괴 → 🔥 불 속성 피해.',
    },
    soul_ascension: {
      id: 'soul_ascension',
      name: '세이루스',
      skillName: '혼의 성불',
      icon: '☁️',
      color: '#7c3aed',
      reqColor: 4, // 어둠
      reqLabel: '🌙 어둠 블록 35개',
      chargeMax: 35,
      cost: 2000,
      element: 4,
      unlockSubClear: { stageId: 'ghost_forest', subStage: 1 },
      desc: '무작위 30칸 파괴 → 🌙 어둠 속성 피해 → 파괴한 블록 중 5개 어둠 블록으로 변환.',
    },
    crossbow_shot: {
      id: 'crossbow_shot',
      name: '비로쉬',
      skillName: '크로스보우 샷',
      icon: '🎯',
      color: '#7c3aed',
      reqColor: 4, // 어둠
      reqLabel: '🌙 어둠 블록 30개',
      chargeMax: 30,
      cost: 1500,
      element: 4,
      unlockSubClear: { stageId: 'bourbon_canyon', subStage: 1 },
      desc: '이 위치와 무작위 구간들 세로 30칸 파괴 → 🌙 어둠 속성 피해.',
    },
    axe_bite: {
      id: 'axe_bite',
      name: '바크',
      skillName: '액스바이트',
      icon: '🪓',
      color: '#fbbf24',
      reqColor: 1, // 빛
      reqLabel: '✨ 빛 블록 30개',
      chargeMax: 30,
      cost: 1500,
      element: 1,
      unlockSubClear: { stageId: 'bourbon_canyon', subStage: 1 },
      desc: '정중앙을 타격해 주변 30칸 파괴 → ✨ 빛 속성 피해.',
    },
  };

  // v0.24.1 동료 기본 요구 블록 수(25 / 30 / 35)별 +1~+5강 테이블 (100~500코인 · 소드 스윙 강화 제거)
  const SKILL_UPGRADE_TIERS = {
    25: [
      { level: 1, cost: 100, chargeMax: 24 },
      { level: 2, cost: 200, chargeMax: 23 },
      { level: 3, cost: 300, chargeMax: 22 },
      { level: 4, cost: 400, chargeMax: 21 },
      { level: 5, cost: 500, chargeMax: 20 },
    ],
    30: [
      { level: 1, cost: 100, chargeMax: 29 },
      { level: 2, cost: 200, chargeMax: 28 },
      { level: 3, cost: 300, chargeMax: 27 },
      { level: 4, cost: 400, chargeMax: 26 },
      { level: 5, cost: 500, chargeMax: 25 },
    ],
    35: [
      { level: 1, cost: 100, chargeMax: 34 },
      { level: 2, cost: 200, chargeMax: 33 },
      { level: 3, cost: 300, chargeMax: 32 },
      { level: 4, cost: 400, chargeMax: 31 },
      { level: 5, cost: 500, chargeMax: 30 },
    ],
  };

  function resolveSkillObj(skillOrId) {
    if (!skillOrId) return null;
    if (typeof skillOrId === 'string') return HERO_SKILLS[skillOrId] || null;
    return skillOrId;
  }

  function getSkillUpgradeSteps(skillOrId) {
    const sk = resolveSkillObj(skillOrId);
    if (!sk) return [];
    return SKILL_UPGRADE_TIERS[sk.chargeMax] || [];
  }

  function getSkillMaxLevel(skillOrId) {
    return getSkillUpgradeSteps(skillOrId).length;
  }

  function getSkillLevel(skillOrId, data) {
    const sk = resolveSkillObj(skillOrId);
    if (!sk) return 0;
    const raw = data?.skillLevels?.[sk.id];
    const n = Math.floor(Number(raw) || 0);
    if (n <= 0) return 0;
    return Math.min(getSkillMaxLevel(sk), n);
  }

  function getEffectiveSkillChargeMax(skillOrId, data) {
    const sk = resolveSkillObj(skillOrId);
    if (!sk) return 60;
    const lv = getSkillLevel(sk, data);
    if (lv <= 0) return sk.chargeMax;
    const steps = getSkillUpgradeSteps(sk);
    const step = steps[lv - 1];
    return step ? step.chargeMax : sk.chargeMax;
  }

  function getNextSkillUpgrade(skillOrId, data) {
    const sk = resolveSkillObj(skillOrId);
    if (!sk) return null;
    const lv = getSkillLevel(sk, data);
    const steps = getSkillUpgradeSteps(sk);
    return steps[lv] || null;
  }

  function getEffectiveSkillReqLabel(skillOrId, data) {
    const sk = resolveSkillObj(skillOrId);
    if (!sk) return '';
    const req = getEffectiveSkillChargeMax(sk, data);
    if (sk.reqColor === -1) return `아무 블록 ${req}개`;
    const blk = BLOCKS[sk.reqColor];
    return blk ? `${blk.emoji} ${blk.name} 블록 ${req}개` : `${req}개`;
  }

  function getSkillDisplayName(skillOrId, data) {
    const sk = resolveSkillObj(skillOrId);
    if (!sk) return '';
    const lv = getSkillLevel(sk, data);
    return lv > 0 ? `${sk.name} +${lv}` : sk.name;
  }

  function isSkillUnlockedByWave(sk, data) {
    if (!sk) return true;
    if (sk.unlockSubClear) {
      const subCleared = getSubStageClearedCount(data, sk.unlockSubClear.stageId);
      return subCleared >= (sk.unlockSubClear.subStage || 1);
    }
    if (sk.unlockStageClear) {
      return Array.isArray(data?.clearedStages) && data.clearedStages.includes(sk.unlockStageClear);
    }
    if (sk.unlockStageId && sk.unlockWave) {
      const targetWave = sk.unlockWave >= 10 ? TOTAL_LAND_WAVES : sk.unlockWave;
      const reached = Number(data?.stageBestWaves?.[sk.unlockStageId]) || 0;
      return reached >= targetWave;
    }
    if (sk.unlockStageOpen) {
      return isStageUnlocked(sk.unlockStageOpen, data);
    }
    return true;
  }

  function autoRecruitUnlockedCompanions(data) {
    if (!data) return [];
    if (!Array.isArray(data.unlockedSkills)) data.unlockedSkills = [];
    const recruited = [];
    for (const sk of Object.values(HERO_SKILLS)) {
      if (sk.autoRecruit && isSkillUnlockedByWave(sk, data) && !data.unlockedSkills.includes(sk.id)) {
        data.unlockedSkills.push(sk.id);
        recruited.push(sk);
      }
    }
    return recruited;
  }

  function getSkillUnlockLabel(sk) {
    if (!sk) return '';
    if (sk.unlockSubClear) {
      const st = getStageById(sk.unlockSubClear.stageId);
      const sub = sk.unlockSubClear.subStage || 1;
      return sk.autoRecruit
        ? `${st.name} ${sub}스테이지 클리어 (자동 영입)`
        : `${st.name} ${sub}스테이지 클리어`;
    }
    if (sk.unlockStageClear) {
      const st = getStageById(sk.unlockStageClear);
      return `${st.name} ${LAND_SUBSTAGE_COUNT}-${STAGE_WAVE_COUNT} 클리어`;
    }
    if (sk.unlockStageId && sk.unlockWave) {
      const st = getStageById(sk.unlockStageId);
      const label = sk.unlockWave >= 10 ? `${LAND_SUBSTAGE_COUNT}-${STAGE_WAVE_COUNT}` : `W.${sk.unlockWave}`;
      return `${st.name} ${label} 도달`;
    }
    if (sk.unlockStageOpen) {
      const st = getStageById(sk.unlockStageOpen);
      return `${st.name} 해금`;
    }
    return '';
  }

  function getUnlockedShopSkillSet(data) {
    const set = new Set();
    for (const sk of Object.values(HERO_SKILLS)) {
      if (isSkillUnlockedByWave(sk, data)) set.add(sk.id);
    }
    return set;
  }

  function getNewlyUnlockedSkillsFromSet(prevShopSet, data) {
    const owned = new Set(Array.isArray(data?.unlockedSkills) ? data.unlockedSkills : []);
    return Object.values(HERO_SKILLS).filter(
      (sk) => !prevShopSet.has(sk.id) && isSkillUnlockedByWave(sk, data) && (sk.autoRecruit || !owned.has(sk.id))
    );
  }

  function formatUnlockSummary(skills) {
    if (!skills || skills.length === 0) return '';
    const autoList = skills.filter((s) => s.autoRecruit);
    const shopList = skills.filter((s) => !s.autoRecruit);
    const parts = [];
    if (autoList.length > 0) {
      parts.push(
        autoList.length === 1
          ? `🎉 ${autoList[0].name} 동료가 자동 영입되었습니다!`
          : `🎉 ${autoList[0].name} 외 ${autoList.length - 1}명의 동료가 자동 영입되었습니다!`
      );
    }
    if (shopList.length > 0) {
      parts.push(
        shopList.length === 1
          ? `🤝 ${shopList[0].name} 동료가 영입 가능해졌습니다.`
          : `🤝 ${shopList[0].name} 외 ${shopList.length - 1}명의 동료가 영입 가능해졌습니다.`
      );
    }
    return parts.join(' ');
  }

  const MONSTER_SPRITES = {"salamander":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ic2FsQm9keSIgY3g9IjQyJSIgY3k9IjMwJSIgcj0iNzIlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2Y1YmE4MiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjUyJSIgc3RvcC1jb2xvcj0iI2NmODE0OSIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiM5ZTUzMjUiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgICA8cmFkaWFsR3JhZGllbnQgaWQ9InNhbEhlYWQiIGN4PSI0OCUiIGN5PSIzMCUiIHI9IjY4JSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmUwYjUiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI1NSUiIHN0b3AtY29sb3I9IiNkZjk0NWEiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjYWQ2MDJlIi8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPHJhZGlhbEdyYWRpZW50IGlkPSJzYWxHaWxsIiBjeD0iMzUlIiBjeT0iMzAlIiByPSI3NSUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZkMTVjIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNDglIiBzdG9wLWNvbG9yPSIjZmY3YTIyIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2Q2M2YxMSIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ic2FsRW1iZXIiIGN4PSI1MCUiIGN5PSI1MCUiIHI9IjUyJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmFhMWQiIHN0b3Atb3BhY2l0eT0iMC45NSIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjU1JSIgc3RvcC1jb2xvcj0iI2ZmN2IxYyIgc3RvcC1vcGFjaXR5PSIwLjcyIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2ZmN2IxYyIgc3RvcC1vcGFjaXR5PSIwIi8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPHJhZGlhbEdyYWRpZW50IGlkPSJzYWxCZWxseSIgY3g9IjUwJSIgY3k9IjM1JSIgcj0iNjUlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2ZmZjRkYiIvPgogICAgICA8c3RvcCBvZmZzZXQ9Ijc1JSIgc3RvcC1jb2xvcj0iI2Y3Y2ZhMCIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNlM2E2NmYiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgPC9kZWZzPgoKICA8IS0tIEN1cnZpbmcgcGx1bXAgc2FsYW1hbmRlciB0YWlsIHN3ZWVwaW5nIGJlaGluZCAmIHVwIC0tPgogIDxwYXRoIGQ9Ik0xMzIgMTQ2IEMxNTggMTE4IDIwNiAxMDYgMjE4IDY4IEMyMjQgNDggMjEyIDMwIDE5OCAzMiBDMTg4IDM0IDE5MCA1MiAxNzggNjYgQzE2MiA4NCAxMjggODQgMTA2IDExMiBaIgogICAgICAgIGZpbGw9InVybCgjc2FsQm9keSkiIHN0cm9rZT0iIzRkMjYxMiIgc3Ryb2tlLXdpZHRoPSI3LjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDwhLS0gT3JhbmdlIGZsYW1lLWZpbiByaW0gYWxvbmcgdG9wIG9mIHRhaWwgLS0+CiAgPHBhdGggZD0iTTE5OCAzNiBDMjEwIDQyIDIxNCA2MCAyMDIgNzggQzE5MCA5NCAxNzAgMTA0IDE1MiAxMTQiCiAgICAgICAgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmY4YTJiIiBzdHJva2Utd2lkdGg9IjYuNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjkiLz4KICA8cGF0aCBkPSJNMTkyIDQ2IEMxODggNjAgMTc2IDc0IDE1OCA4NCIKICAgICAgICBmaWxsPSJub25lIiBzdHJva2U9IiNmZmU0YmQiIHN0cm9rZS13aWR0aD0iNC41IiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9IjAuNjUiLz4KCiAgPCEtLSBCYWNrIGxpdHRsZSBzcGxheWVkIHNhbGFtYW5kZXIgZmVldCAtLT4KICA8ZyBzdHJva2U9IiM0ZDI2MTIiIHN0cm9rZS13aWR0aD0iNiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIiBmaWxsPSIjYzk3OTQyIj4KICAgIDwhLS0gTGVmdCBiYWNrIGxlZyAmIDMgY3V0ZSB0b2VzIC0tPgogICAgPGVsbGlwc2UgY3g9IjY2IiBjeT0iMTgyIiByeD0iMjIiIHJ5PSIxNSIgdHJhbnNmb3JtPSJyb3RhdGUoLTE4IDY2IDE4MikiLz4KICAgIDxlbGxpcHNlIGN4PSI0NCIgY3k9IjE4NCIgcng9IjciIHJ5PSI0LjUiIHRyYW5zZm9ybT0icm90YXRlKC0yNCA0NCAxODQpIi8+CiAgICA8ZWxsaXBzZSBjeD0iNDgiIGN5PSIxOTMiIHJ4PSI3IiByeT0iNC41IiB0cmFuc2Zvcm09InJvdGF0ZSgtNDIgNDggMTkzKSIvPgogICAgPGVsbGlwc2UgY3g9IjU3IiBjeT0iMTk4IiByeD0iNi41IiByeT0iNC41IiB0cmFuc2Zvcm09InJvdGF0ZSgtNjIgNTcgMTk4KSIvPgogICAgPCEtLSBSaWdodCBiYWNrIGxlZyAmIDMgY3V0ZSB0b2VzIC0tPgogICAgPGVsbGlwc2UgY3g9IjE5MiIgY3k9IjE4MiIgcng9IjIyIiByeT0iMTUiIHRyYW5zZm9ybT0icm90YXRlKDE4IDE5MiAxODIpIi8+CiAgICA8ZWxsaXBzZSBjeD0iMjE0IiBjeT0iMTg0IiByeD0iNyIgcnk9IjQuNSIgdHJhbnNmb3JtPSJyb3RhdGUoMjQgMjE0IDE4NCkiLz4KICAgIDxlbGxpcHNlIGN4PSIyMTAiIGN5PSIxOTMiIHJ4PSI3IiByeT0iNC41IiB0cmFuc2Zvcm09InJvdGF0ZSg0MiAyMTAgMTkzKSIvPgogICAgPGVsbGlwc2UgY3g9IjIwMSIgY3k9IjE5OCIgcng9IjYuNSIgcnk9IjQuNSIgdHJhbnNmb3JtPSJyb3RhdGUoNjIgMjAxIDE5OCkiLz4KICA8L2c+CgogIDwhLS0gUGx1bXAgZ2xvc3N5IHRvcnNvIChzaXR0aW5nL2NyYXdsaW5nIGFkb3JhYmxlIHBvc2UpIC0tPgogIDxlbGxpcHNlIGN4PSIxMjgiIGN5PSIxNTQiIHJ4PSI2NiIgcnk9IjU2IiBmaWxsPSJ1cmwoI3NhbEJvZHkpIiBzdHJva2U9IiM0ZDI2MTIiIHN0cm9rZS13aWR0aD0iNy41Ii8+CiAgPCEtLSBTb2Z0IGNyZWFtLXBlYWNoIHR1bW15IC0tPgogIDxlbGxpcHNlIGN4PSIxMjgiIGN5PSIxNzgiIHJ4PSI0NCIgcnk9IjI2IiBmaWxsPSJ1cmwoI3NhbEJlbGx5KSIvPgogIDwhLS0gR2xvc3N5IGplbGx5IGhpZ2hsaWdodCBvbiBiYWNrIC0tPgogIDxlbGxpcHNlIGN4PSIxMTAiIGN5PSIxMTYiIHJ4PSIxOCIgcnk9IjgiIGZpbGw9IiNmZmU2YzQiIG9wYWNpdHk9IjAuNTIiIHRyYW5zZm9ybT0icm90YXRlKC0xNCAxMTAgMTE2KSIvPgoKICA8IS0tIDMgZmllcnktb3JhbmdlIGF4b2xvdGwgZ2lsbCBmcm9uZHMgb24gTEVGVCBzaWRlIG9mIGhlYWQgLS0+CiAgPGcgc3Ryb2tlPSIjNGQyNjEyIiBzdHJva2Utd2lkdGg9IjYuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIgZmlsbD0idXJsKCNzYWxHaWxsKSI+CiAgICA8cGF0aCBkPSJNNjggMTI0IEM0MiAxMDQgMjAgMTAwIDE4IDExMiBDMTYgMTI0IDM4IDEzNCA2NCAxMzYgWiIvPgogICAgPHBhdGggZD0iTTYyIDE0MCBDMzAgMTMyIDEwIDEzOCAxMiAxNTAgQzE0IDE2MiAzNiAxNjAgNjIgMTU0IFoiLz4KICAgIDxwYXRoIGQ9Ik02NiAxNTggQzM4IDE2NCAyMCAxNzggMjYgMTg4IEMzMiAxOTggNTQgMTg2IDcyIDE3MCBaIi8+CiAgPC9nPgogIDwhLS0gMyBmaWVyeS1vcmFuZ2UgYXhvbG90bCBnaWxsIGZyb25kcyBvbiBSSUdIVCBzaWRlIG9mIGhlYWQgLS0+CiAgPGcgc3Ryb2tlPSIjNGQyNjEyIiBzdHJva2Utd2lkdGg9IjYuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIgZmlsbD0idXJsKCNzYWxHaWxsKSI+CiAgICA8cGF0aCBkPSJNMTg4IDEyNCBDMjE0IDEwNCAyMzYgMTAwIDIzOCAxMTIgQzI0MCAxMjQgMjE4IDEzNCAxOTIgMTM2IFoiLz4KICAgIDxwYXRoIGQ9Ik0xOTQgMTQwIEMyMjYgMTMyIDI0NiAxMzggMjQ0IDE1MCBDMjQyIDE2MiAyMjAgMTYwIDE5NCAxNTQgWiIvPgogICAgPHBhdGggZD0iTTE5MCAxNTggQzIxOCAxNjQgMjM2IDE3OCAyMzAgMTg4IEMyMjQgMTk4IDIwMiAxODYgMTg0IDE3MCBaIi8+CiAgPC9nPgoKICA8IS0tIEJpZyBjdXRlIHdpZGUgcm91bmQgc2FsYW1hbmRlciBoZWFkIC0tPgogIDxlbGxpcHNlIGN4PSIxMjgiIGN5PSIxNDgiIHJ4PSI3MiIgcnk9IjU2IiBmaWxsPSJ1cmwoI3NhbEhlYWQpIiBzdHJva2U9IiM0ZDI2MTIiIHN0cm9rZS13aWR0aD0iNy41Ii8+CgogIDwhLS0gU2lnbmF0dXJlIGdsb3dpbmcgb3JhbmdlLWdvbGQgZW1iZXIgcGF0Y2ggb24gZm9yZWhlYWQgKGZyb20gMDEucG5nISkgLS0+CiAgPGVsbGlwc2UgY3g9IjEyOCIgY3k9IjEzNCIgcng9IjQwIiByeT0iMjYiIGZpbGw9InVybCgjc2FsRW1iZXIpIi8+CiAgPCEtLSBDdXRlIGVtYmVyIHNwZWNrbGVzIC0tPgogIDxnIGZpbGw9IiNmZjdiMTQiIG9wYWNpdHk9IjAuNzgiPgogICAgPGNpcmNsZSBjeD0iMTEwIiBjeT0iMTI2IiByPSIzLjIiLz4KICAgIDxjaXJjbGUgY3g9IjEyNCIgY3k9IjExOCIgcj0iMi42Ii8+CiAgICA8Y2lyY2xlIGN4PSIxNDIiIGN5PSIxMjIiIHI9IjMuNCIvPgogICAgPGNpcmNsZSBjeD0iMTUwIiBjeT0iMTM2IiByPSIyLjUiLz4KICAgIDxjaXJjbGUgY3g9IjEwNCIgY3k9IjE0MCIgcj0iMi44Ii8+CiAgICA8Y2lyY2xlIGN4PSIxMzIiIGN5PSIxMzYiIHI9IjMiLz4KICAgIDxjaXJjbGUgY3g9IjExOCIgY3k9IjE0MiIgcj0iMi4yIi8+CiAgPC9nPgogIDxnIGZpbGw9IiNmZmUxNjkiIG9wYWNpdHk9IjAuODgiPgogICAgPGNpcmNsZSBjeD0iMTE4IiBjeT0iMTI3IiByPSIyLjQiLz4KICAgIDxjaXJjbGUgY3g9IjEzNiIgY3k9IjEyOCIgcj0iMi42Ii8+CiAgICA8Y2lyY2xlIGN4PSIxMjciIGN5PSIxNDAiIHI9IjIiLz4KICA8L2c+CiAgPCEtLSBUb3AgY2FuZHkgc2hpbmUgb24gZm9yZWhlYWQgLS0+CiAgPGVsbGlwc2UgY3g9IjExMiIgY3k9IjEwOCIgcng9IjIyIiByeT0iOCIgZmlsbD0iI2ZmZjZlMCIgb3BhY2l0eT0iMC41OCIgdHJhbnNmb3JtPSJyb3RhdGUoLTggMTEyIDEwOCkiLz4KCiAgPCEtLSBGcm9udCBjdXRlIGxpdHRsZSBwYXdzIHBlZWtpbmcgYmVsb3cgY2hpbiAtLT4KICA8ZyBzdHJva2U9IiM0ZDI2MTIiIHN0cm9rZS13aWR0aD0iNiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIiBmaWxsPSIjZGY5NDVhIj4KICAgIDxlbGxpcHNlIGN4PSI3OCIgY3k9IjIwNiIgcng9IjE4IiByeT0iMTIiIHRyYW5zZm9ybT0icm90YXRlKC0xMiA3OCAyMDYpIi8+CiAgICA8ZWxsaXBzZSBjeD0iMTc4IiBjeT0iMjA2IiByeD0iMTgiIHJ5PSIxMiIgdHJhbnNmb3JtPSJyb3RhdGUoMTIgMTc4IDIwNikiLz4KICA8L2c+CiAgPCEtLSBMaXR0bGUgdG9lIGxpbmVzIG9uIGZyb250IHBhd3MgLS0+CiAgPHBhdGggZD0iTTY4IDIxMiBMNjUgMjE3IE03NyAyMTQgTDc2IDIxOSBNODYgMjEzIEw4NyAyMTgiIHN0cm9rZT0iIzRkMjYxMiIgc3Ryb2tlLXdpZHRoPSIzLjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik0xODggMjEyIEwxOTEgMjE3IE0xNzkgMjE0IEwxODAgMjE5IE0xNzAgMjEzIEwxNjkgMjE4IiBzdHJva2U9IiM0ZDI2MTIiIHN0cm9rZS13aWR0aD0iMy41IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KCiAgPCEtLSBCaWcgc3BhcmtseSBDb29raWVSdW4gZXllcyBzZXQgd2lkZSBsaWtlIDAxLnBuZyAtLT4KICA8Zz4KICAgIDwhLS0gTGVmdCBleWUgLS0+CiAgICA8ZWxsaXBzZSBjeD0iODMiIGN5PSIxNTQiIHJ4PSIxMiIgcnk9IjE0IiBmaWxsPSIjM2ExYTBkIi8+CiAgICA8ZWxsaXBzZSBjeD0iODAiIGN5PSIxNDkiIHJ4PSI0LjUiIHJ5PSI1LjUiIGZpbGw9IiNmZmZmZmYiLz4KICAgIDxjaXJjbGUgY3g9Ijg4IiBjeT0iMTYwIiByPSIyLjQiIGZpbGw9IiNmZmZmZmYiIG9wYWNpdHk9IjAuOSIvPgogICAgPCEtLSBSaWdodCBleWUgLS0+CiAgICA8ZWxsaXBzZSBjeD0iMTczIiBjeT0iMTU0IiByeD0iMTIiIHJ5PSIxNCIgZmlsbD0iIzNhMWEwZCIvPgogICAgPGVsbGlwc2UgY3g9IjE3MCIgY3k9IjE0OSIgcng9IjQuNSIgcnk9IjUuNSIgZmlsbD0iI2ZmZmZmZiIvPgogICAgPGNpcmNsZSBjeD0iMTc4IiBjeT0iMTYwIiByPSIyLjQiIGZpbGw9IiNmZmZmZmYiIG9wYWNpdHk9IjAuOSIvPgogIDwvZz4KCiAgPCEtLSBSb3N5IGJsdXNoIGNoZWVrcyAtLT4KICA8ZWxsaXBzZSBjeD0iNzYiIGN5PSIxNzEiIHJ4PSIxMSIgcnk9IjYuMiIgZmlsbD0iI2ZmNzM2OSIgb3BhY2l0eT0iMC41MiIvPgogIDxlbGxpcHNlIGN4PSIxODAiIGN5PSIxNzEiIHJ4PSIxMSIgcnk9IjYuMiIgZmlsbD0iI2ZmNzM2OSIgb3BhY2l0eT0iMC41MiIvPgoKICA8IS0tIEN1dGUgdGlueSBub3N0cmlscyAmIHdpZGUgaGFwcHkgc2FsYW1hbmRlciBzbWlsZSAtLT4KICA8Y2lyY2xlIGN4PSIxMTciIGN5PSIxNjYiIHI9IjIuMiIgZmlsbD0iIzVlMmQxNCIvPgogIDxjaXJjbGUgY3g9IjEzOSIgY3k9IjE2NiIgcj0iMi4yIiBmaWxsPSIjNWUyZDE0Ii8+CiAgPHBhdGggZD0iTTk4IDE3OCBRMTI4IDE5NCAxNTggMTc4IiBmaWxsPSJub25lIiBzdHJva2U9IiM0ZDI2MTIiIHN0cm9rZS13aWR0aD0iNS41IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8IS0tIFRpbnkgY3V0ZSBwaW5rIHRvbmd1ZSBwZWVrIC0tPgogIDxwYXRoIGQ9Ik0xMjAgMTg1IFExMjggMTk3IDEzNiAxODUgWiIgZmlsbD0iI2ZmN2I4OSIgc3Ryb2tlPSIjNGQyNjEyIiBzdHJva2Utd2lkdGg9IjMuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgo8L3N2Zz4=","orangerat":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0icmF0RnVyIiBjeD0iNDIlIiBjeT0iMjglIiByPSI3MiUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZkNDY2Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iNDglIiBzdG9wLWNvbG9yPSIjZjc5MTI4Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2JkNTExMyIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0icmF0QmVsbHkiIGN4PSI1MCUiIGN5PSIzNSUiIHI9IjY1JSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmZlZjUiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI2OCUiIHN0b3AtY29sb3I9IiNmZmYwYmMiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjZWVjODc4Ii8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPHJhZGlhbEdyYWRpZW50IGlkPSJyYXRFYXIiIGN4PSI0NSUiIGN5PSIzNSUiIHI9IjY1JSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmI4OTkiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI2NSUiIHN0b3AtY29sb3I9IiNlZjdkNjAiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjYzQ0ZTM5Ii8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPGxpbmVhckdyYWRpZW50IGlkPSJyYXRUYWlsIiB4MT0iMCUiIHkxPSIwJSIgeDI9IjEwMCUiIHkyPSIxMDAlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2ZmYWE0MiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNkNDVlMWMiLz4KICAgIDwvbGluZWFyR3JhZGllbnQ+CiAgICA8bGluZWFyR3JhZGllbnQgaWQ9InJhdFRpcCIgeDE9IjAlIiB5MT0iMCUiIHgyPSIxMDAlIiB5Mj0iMTAwJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmY1OGYiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI1NSUiIHN0b3AtY29sb3I9IiNmZmMzMTIiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjZmY3YTE4Ii8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogIDwvZGVmcz4KCiAgPCEtLSBEeW5hbWljIHdoaXAtbGlrZSBtb25zdGVyIHRhaWwgY3VydmluZyB1cCBvbiB0aGUgcmlnaHQgd2l0aCBhIGphZ2dlZCBnb2xkZW4tc3BhcmsgdGlwISAtLT4KICA8cGF0aCBkPSJNMTc0IDE4NiBDMjE0IDE4NCAyMzYgMTUwIDIyOCAxMTIgQzIyMiA4NiAyMDYgNzIgMjE0IDU0IgogICAgICAgIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzRkMjYxMiIgc3Ryb2tlLXdpZHRoPSIxOSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgPHBhdGggZD0iTTE3NCAxODYgQzIxNCAxODQgMjM2IDE1MCAyMjggMTEyIEMyMjIgODYgMjA2IDcyIDIxNCA1NCIKICAgICAgICBmaWxsPSJub25lIiBzdHJva2U9InVybCgjcmF0VGFpbCkiIHN0cm9rZS13aWR0aD0iOSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgPCEtLSBTcGlreSBnbG93aW5nIHN0YXItdHVmdCAvIHRodW5kZXItYmFyYiBvbiB0YWlsIHRpcCAoZmFudGFzeSBtb25zdGVyIHRvdWNoISkgLS0+CiAgPHBhdGggZD0iTTIxNCA1NCBMMjAwIDMyIEwyMTggNDAgTDIzMiAyMiBMMjI4IDQ2IEwyNDYgNDggTDIyNCA2MiBMMjEwIDY2IFoiCiAgICAgICAgZmlsbD0idXJsKCNyYXRUaXApIiBzdHJva2U9IiM0ZDI2MTIiIHN0cm9rZS13aWR0aD0iNS44IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPGNpcmNsZSBjeD0iMjIwIiBjeT0iNDYiIHI9IjUiIGZpbGw9IiNmZmZmZmYiIG9wYWNpdHk9IjAuODUiLz4KCiAgPCEtLSBCaWcgZXhwcmVzc2l2ZSBtb25zdGVyIHJhdCBlYXJzIChvbmUgd2l0aCBhIGNoZWVreSBiYXR0bGUgbm90Y2ghKSAtLT4KICA8ZyBzdHJva2U9IiM0ZDI2MTIiIHN0cm9rZS13aWR0aD0iNy4yIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDwhLS0gTGVmdCBlYXIgKHRhbGwgJiBzbGlnaHRseSBwb2ludGVkLXJvdW5kKSAtLT4KICAgIDxwYXRoIGQ9Ik02OCA4NiBDNDIgNjIgNDYgMjggNzQgMjYgQzk2IDI0IDEwOCA1MCAxMDAgNzggWiIgZmlsbD0idXJsKCNyYXRFYXIpIi8+CiAgICA8cGF0aCBkPSJNNzEgNzYgQzU2IDYwIDU4IDM4IDc1IDM3IEM4OCAzNiA5NiA1MiA5MCA3MCBaIiBmaWxsPSIjZTY2ODUwIiBzdHJva2U9Im5vbmUiLz4KICAgIDwhLS0gUmlnaHQgZWFyIHdpdGggY2hlZWt5IGJhdHRsZSBuaWNrIC0tPgogICAgPHBhdGggZD0iTTE3OCA4NiBDMjA0IDYyIDIwMCAyOCAxNzIgMjYgQzE2NCAyNSAxNTggMzAgMTU2IDM2IEwxNjUgNDQgTDE1MiA0OCBDMTQ0IDU4IDE0NCA3MCAxNDggNzggWiIgZmlsbD0idXJsKCNyYXRFYXIpIi8+CiAgICA8cGF0aCBkPSJNMTc1IDc2IEMxOTAgNjAgMTg4IDM4IDE3MSAzNyBDMTYwIDM3IDE1NCA1MiAxNTggNzAgWiIgZmlsbD0iI2U2Njg1MCIgc3Ryb2tlPSJub25lIi8+CiAgPC9nPgoKICA8IS0tIFBsYW50ZWQgY2xhd2VkIGJhdHRsZSBmZWV0IC0tPgogIDxnIHN0cm9rZT0iIzRkMjYxMiIgc3Ryb2tlLXdpZHRoPSI2IiBzdHJva2UtbGluZWpvaW49InJvdW5kIiBmaWxsPSIjZmZhZDkwIj4KICAgIDxlbGxpcHNlIGN4PSI4NiIgY3k9IjIxOCIgcng9IjIzIiByeT0iMTIiIHRyYW5zZm9ybT0icm90YXRlKC0xMCA4NiAyMTgpIi8+CiAgICA8ZWxsaXBzZSBjeD0iMTYyIiBjeT0iMjE4IiByeD0iMjMiIHJ5PSIxMiIgdHJhbnNmb3JtPSJyb3RhdGUoMTAgMTYyIDIxOCkiLz4KICA8L2c+CiAgPCEtLSBMaXR0bGUgd2hpdGUgbW9uc3RlciBjbGF3cyBvbiBmZWV0IC0tPgogIDxnIGZpbGw9IiNmZmZmZmYiIHN0cm9rZT0iIzRkMjYxMiIgc3Ryb2tlLXdpZHRoPSIzLjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPHBhdGggZD0iTTY0IDIyMCBMNTYgMjI2IEw2OCAyMjYgWiIvPgogICAgPHBhdGggZD0iTTc0IDIyNCBMNjkgMjMxIEw3OSAyMjkgWiIvPgogICAgPHBhdGggZD0iTTE4NCAyMjAgTDE5MiAyMjYgTDE4MCAyMjYgWiIvPgogICAgPHBhdGggZD0iTTE3NCAyMjQgTDE3OSAyMzEgTDE2OSAyMjkgWiIvPgogIDwvZz4KCiAgPCEtLSBDaHViYnkgc3Bpa3ktdHVmdGVkIG9yYW5nZSBtb25zdGVyIHJhdCBib2R5IC0tPgogIDxwYXRoIGQ9Ik0xMjQgNDQKICAgICAgICAgICBMMTE0IDI4IEwxMjYgMzYgTDEzNiAyMiBMMTQwIDM4IEwxNTIgMzQgTDE0NCA0NgogICAgICAgICAgIEMxNzQgNTIgMTkyIDc4IDE5MCAxMDgKICAgICAgICAgICBMMjAyIDExNCBMMTkxIDEyNAogICAgICAgICAgIEMyMDQgMTUwIDIwMiAxODggMTg2IDIwNgogICAgICAgICAgIEMxNzIgMjIyIDE1MCAyMjQgMTI0IDIyNAogICAgICAgICAgIEM5OCAyMjQgNzYgMjIyIDYyIDIwNgogICAgICAgICAgIEM0NiAxODggNDQgMTUwIDU3IDEyNAogICAgICAgICAgIEw0NiAxMTQgTDU4IDEwOAogICAgICAgICAgIEM1NiA3OCA3NCA1MiAxMDQgNDYgWiIKICAgICAgICBmaWxsPSJ1cmwoI3JhdEZ1cikiIHN0cm9rZT0iIzRkMjYxMiIgc3Ryb2tlLXdpZHRoPSI3LjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KCiAgPCEtLSBGbHVmZnkgY3JlYW0gYmVsbHkgd2l0aCBzcGlreSB0b3AgZWRnZSAtLT4KICA8cGF0aCBkPSJNNzQgMTY2IEM3NCAxMzQgOTQgMTI0IDEwNiAxMjYgTDExNCAxMTYgTDEyNCAxMjYgTDEzNCAxMTYgTDE0MiAxMjYgQzE1NCAxMjQgMTc0IDEzNCAxNzQgMTY2IEMxNzQgMjAyIDE1NCAyMTYgMTI0IDIxNiBDOTQgMjE2IDc0IDIwMiA3NCAxNjYgWiIKICAgICAgICBmaWxsPSJ1cmwoI3JhdEJlbGx5KSIvPgoKICA8IS0tIEdsb3dpbmcgZ29sZGVuIHN0YXItcnVuZSBtYXJrIG9uIGZvcmVoZWFkICh0aWVzIHRvIExpZ2h0LXR5cGUgbW9uc3RlciAvIERhcmsgd2Vha25lc3MhKSAtLT4KICA8cGF0aCBkPSJNMTI0IDU0IEwxMjggNjMgTDEzNyA2NiBMMTI4IDY5IEwxMjQgNzggTDEyMCA2OSBMMTExIDY2IEwxMjAgNjMgWiIKICAgICAgICBmaWxsPSIjZmZmNTlkIiBzdHJva2U9IiNkOTZiMTYiIHN0cm9rZS13aWR0aD0iMi40IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CgogIDwhLS0gUHVmZnkgY3JlYW0gbXV6emxlIGNoZWVrcyAtLT4KICA8ZWxsaXBzZSBjeD0iMTA1IiBjeT0iMTExIiByeD0iMjMiIHJ5PSIxNiIgZmlsbD0iI2ZmZjJjYyIvPgogIDxlbGxpcHNlIGN4PSIxNDMiIGN5PSIxMTEiIHJ4PSIyMyIgcnk9IjE2IiBmaWxsPSIjZmZmMmNjIi8+CiAgPGVsbGlwc2UgY3g9IjEyNCIgY3k9IjEwNCIgcng9IjIwIiByeT0iMTQiIGZpbGw9IiNmZmY2ZGIiLz4KCiAgPCEtLSBGZWlzdHkgZHluYW1pYyBjbGF3ZWQgYXJtcyAobGVmdCBwYXcgcmFpc2VkIHJlYWR5IHRvIHBvdW5jZSwgcmlnaHQgcGF3IGNsZW5jaGVkISkgLS0+CiAgPGcgc3Ryb2tlPSIjNGQyNjEyIiBzdHJva2Utd2lkdGg9IjYiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+CiAgICA8IS0tIExlZnQgcmFpc2VkIGJhdHRsZSBwYXcgLS0+CiAgICA8cGF0aCBkPSJNNjIgMTMyIEM0MCAxMjQgMzQgMTA2IDQ2IDk2IEM1OCA4OCA3NCAxMDQgNzggMTIyIiBmaWxsPSIjZjA4NzI0Ii8+CiAgICA8ZWxsaXBzZSBjeD0iNTAiIGN5PSI5OCIgcng9IjEyIiByeT0iMTAiIGZpbGw9IiNmZmFkOTAiIHRyYW5zZm9ybT0icm90YXRlKC0yNSA1MCA5OCkiLz4KICAgIDwhLS0gU2hhcnAgbWluaSBjbGF3cyBvbiBsZWZ0IHBhdyAtLT4KICAgIDxwYXRoIGQ9Ik00MCA5MiBMMzQgODQgTDQ1IDg3IFoiIGZpbGw9IiNmZmZmZmYiIHN0cm9rZS13aWR0aD0iMyIvPgogICAgPHBhdGggZD0iTTQ4IDg4IEw0NiA3OSBMNTQgODUgWiIgZmlsbD0iI2ZmZmZmZiIgc3Ryb2tlLXdpZHRoPSIzIi8+CiAgICA8IS0tIFJpZ2h0IHBhdyB0dWNrZWQgZm9yd2FyZCAtLT4KICAgIDxwYXRoIGQ9Ik0xODYgMTMyIEMxOTYgMTUwIDE4NCAxNjggMTY0IDE2NCIgZmlsbD0iI2U2NzkxZSIvPgogICAgPGVsbGlwc2UgY3g9IjE2MiIgY3k9IjE2MiIgcng9IjEzIiByeT0iMTAiIGZpbGw9IiNmZmFkOTAiIHRyYW5zZm9ybT0icm90YXRlKC0xNCAxNjIgMTYyKSIvPgogICAgPHBhdGggZD0iTTE1MCAxNjQgTDE0NCAxNjggTDE1MyAxNjkgWiIgZmlsbD0iI2ZmZmZmZiIgc3Ryb2tlLXdpZHRoPSIyLjgiLz4KICA8L2c+CgogIDwhLS0gRmllcmNlLWN1dGUgQ29va2llUnVuIG1vbnN0ZXIgZXllcyB3aXRoIGZ1cnJvd2VkIGV5ZWJyb3dzISAtLT4KICA8Zz4KICAgIDwhLS0gTGVmdCBleWUgLS0+CiAgICA8ZWxsaXBzZSBjeD0iOTQiIGN5PSI5MSIgcng9IjExLjUiIHJ5PSIxMyIgZmlsbD0iIzNhMWEwZCIvPgogICAgPGVsbGlwc2UgY3g9IjkxIiBjeT0iODYiIHJ4PSI0LjUiIHJ5PSI1LjIiIGZpbGw9IiNmZmZmZmYiLz4KICAgIDxjaXJjbGUgY3g9Ijk4IiBjeT0iOTYiIHI9IjIuNCIgZmlsbD0iI2ZmZTE2OSIvPgogICAgPCEtLSBSaWdodCBleWUgLS0+CiAgICA8ZWxsaXBzZSBjeD0iMTU0IiBjeT0iOTEiIHJ4PSIxMS41IiByeT0iMTMiIGZpbGw9IiMzYTFhMGQiLz4KICAgIDxlbGxpcHNlIGN4PSIxNTEiIGN5PSI4NiIgcng9IjQuNSIgcnk9IjUuMiIgZmlsbD0iI2ZmZmZmZiIvPgogICAgPGNpcmNsZSBjeD0iMTU4IiBjeT0iOTYiIHI9IjIuNCIgZmlsbD0iI2ZmZTE2OSIvPgogICAgPCEtLSBNaXNjaGlldm91cyBhbmdsZWQgbW9uc3RlciBleWVicm93cyAtLT4KICAgIDxwYXRoIGQ9Ik03NyA3NyBMMTA3IDg2IiBzdHJva2U9IiM0ZDI2MTIiIHN0cm9rZS13aWR0aD0iNi41IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICAgIDxwYXRoIGQ9Ik0xNzEgNzcgTDE0MSA4NiIgc3Ryb2tlPSIjNGQyNjEyIiBzdHJva2Utd2lkdGg9IjYuNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgPC9nPgoKICA8IS0tIFJvc3kgYmx1c2ggLS0+CiAgPGVsbGlwc2UgY3g9IjgwIiBjeT0iMTA3IiByeD0iMTAiIHJ5PSI1LjgiIGZpbGw9IiNmZjZiNmIiIG9wYWNpdHk9IjAuNTQiLz4KICA8ZWxsaXBzZSBjeD0iMTY4IiBjeT0iMTA3IiByeD0iMTAiIHJ5PSI1LjgiIGZpbGw9IiNmZjZiNmIiIG9wYWNpdHk9IjAuNTQiLz4KCiAgPCEtLSBDdXRlIHBpbmsgbm9zZSAtLT4KICA8cGF0aCBkPSJNMTE3IDk4IFExMjQgOTMgMTMxIDk4IFExMjggMTA2IDEyNCAxMDYgUTEyMCAxMDYgMTE3IDk4IFoiCiAgICAgICAgZmlsbD0iI2ZmN2E3YSIgc3Ryb2tlPSIjNGQyNjEyIiBzdHJva2Utd2lkdGg9IjMuOCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgoKICA8IS0tIE1pc2NoaWV2b3VzIG1vbnN0ZXIgZ3JpbiB3aXRoIHR3aW4gc2hhcnAgZmFuZ3MhIC0tPgogIDxwYXRoIGQ9Ik0xMDUgMTE0IFExMjQgMTM4IDE0MyAxMTQgUTEzMyAxMTggMTI0IDExMyBRMTE1IDExOCAxMDUgMTE0IFoiCiAgICAgICAgZmlsbD0iI2M5MzY0OCIgc3Ryb2tlPSIjNGQyNjEyIiBzdHJva2Utd2lkdGg9IjQuMiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDwhLS0gVHdpbiBwb2ludHkgZmFuZ3MgLS0+CiAgPHBvbHlnb24gcG9pbnRzPSIxMTEsMTE1IDExNiwxMjUgMTIxLDExNSIgZmlsbD0iI2ZmZmZmZiIgc3Ryb2tlPSIjNGQyNjEyIiBzdHJva2Utd2lkdGg9IjIuNCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxwb2x5Z29uIHBvaW50cz0iMTI3LDExNSAxMzIsMTI1IDEzNywxMTUiIGZpbGw9IiNmZmZmZmYiIHN0cm9rZT0iIzRkMjYxMiIgc3Ryb2tlLXdpZHRoPSIyLjQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8IS0tIEN1dGUgcGluayB0b25ndWUgLS0+CiAgPHBhdGggZD0iTTExNiAxMjQgUTEyNCAxMjkgMTMyIDEyNCBRMTI0IDEyMCAxMTYgMTI0IFoiIGZpbGw9IiNmZjg1OTkiLz4KCiAgPCEtLSBTaGFycCBlbmVyZ2V0aWMgd2hpc2tlcnMgLS0+CiAgPGcgc3Ryb2tlPSIjZmZmZmZmIiBzdHJva2Utd2lkdGg9IjMuNCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjk1Ij4KICAgIDxwYXRoIGQ9Ik03MiAxMDggTDM2IDEwMiIvPgogICAgPHBhdGggZD0iTTcwIDExNiBMMzIgMTIyIi8+CiAgICA8cGF0aCBkPSJNMTc2IDEwOCBMMjEyIDEwMiIvPgogICAgPHBhdGggZD0iTTE3OCAxMTYgTDIxNiAxMjIiLz4KICA8L2c+CiAgPGcgc3Ryb2tlPSIjNGQyNjEyIiBzdHJva2Utd2lkdGg9IjEuNCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjYiPgogICAgPHBhdGggZD0iTTcyIDEwOCBMMzYgMTAyIi8+CiAgICA8cGF0aCBkPSJNNzAgMTE2IEwzMiAxMjIiLz4KICAgIDxwYXRoIGQ9Ik0xNzYgMTA4IEwyMTIgMTAyIi8+CiAgICA8cGF0aCBkPSJNMTc4IDExNiBMMjE2IDEyMiIvPgogIDwvZz4KPC9zdmc+","squitling":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ic3FCb2R5IiBjeD0iNDIlIiBjeT0iMzIlIiByPSI2OCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZTlmZjhmIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNTUlIiBzdG9wLWNvbG9yPSIjYjRlODRjIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzc2YmMyMSIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ic3FCZWxseSIgY3g9IjUwJSIgY3k9IjM1JSIgcj0iNjUlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2ZmZmVmNSIvPgogICAgICA8c3RvcCBvZmZzZXQ9Ijc1JSIgc3RvcC1jb2xvcj0iI2ZmZjNjNCIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNmMmRiOTkiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgICA8cmFkaWFsR3JhZGllbnQgaWQ9InNxVGFpbCIgY3g9IjM1JSIgY3k9IjMwJSIgcj0iNzIlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2YwZmY5ZSIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjUwJSIgc3RvcC1jb2xvcj0iI2E2ZTIzYyIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiM2MWE4MWEiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgPC9kZWZzPgogIDwhLS0gQmlnIGZsdWZmeSBjdXJsZWQgc3F1aXJyZWwgdGFpbCAtLT4KICA8cGF0aCBkPSJNMTU4IDE3OCBDMjE4IDE3NiAyNDYgMTIyIDIzMiA3MCBDMjIyIDM0IDE4MCAyMCAxNTAgNDAgQzEyNiA1NiAxMjggOTIgMTUyIDEwNCBDMTcwIDExMiAxOTAgOTggMTg0IDgwIEMxODAgNjggMTY2IDY4IDE2NCA3OCIKICAgICAgICBmaWxsPSJ1cmwoI3NxVGFpbCkiIHN0cm9rZT0iIzRkMjYxMiIgc3Ryb2tlLXdpZHRoPSI3LjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik0xNjggNDYgQzE5MiAzOCAyMTQgNTQgMjE4IDgyIiBmaWxsPSJub25lIiBzdHJva2U9IiNmNWZmYzIiIHN0cm9rZS13aWR0aD0iNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjciLz4KICA8IS0tIExpdHRsZSBiYWNrIGZlZXQgLS0+CiAgPGVsbGlwc2UgY3g9Ijg2IiBjeT0iMjEyIiByeD0iMTgiIHJ5PSIxMSIgZmlsbD0iIzhmZDEyZiIgc3Ryb2tlPSIjNGQyNjEyIiBzdHJva2Utd2lkdGg9IjYuNSIgdHJhbnNmb3JtPSJyb3RhdGUoLTE0IDg2IDIxMikiLz4KICA8ZWxsaXBzZSBjeD0iMTQ0IiBjeT0iMjEyIiByeD0iMTgiIHJ5PSIxMSIgZmlsbD0iIzhmZDEyZiIgc3Ryb2tlPSIjNGQyNjEyIiBzdHJva2Utd2lkdGg9IjYuNSIgdHJhbnNmb3JtPSJyb3RhdGUoMTQgMTQ0IDIxMikiLz4KICA8IS0tIFBsdW1wIGJvZHkgLS0+CiAgPGVsbGlwc2UgY3g9IjExNSIgY3k9IjE0NiIgcng9IjY4IiByeT0iNjYiIGZpbGw9InVybCgjc3FCb2R5KSIgc3Ryb2tlPSIjNGQyNjEyIiBzdHJva2Utd2lkdGg9IjcuNSIvPgogIDwhLS0gQ3JlYW0gYmVsbHkgJiBjaGVla3MgLS0+CiAgPHBhdGggZD0iTTU2IDE1NCBDNTYgMTE2IDg2IDEwNiAxMTUgMTA2IEMxNDQgMTA2IDE3NCAxMTYgMTc0IDE1NCBDMTc0IDE5NCAxNDggMjA4IDExNSAyMDggQzgyIDIwOCA1NiAxOTQgNTYgMTU0IFoiCiAgICAgICAgZmlsbD0idXJsKCNzcUJlbGx5KSIvPgogIDwhLS0gRWFycyAtLT4KICA8cGF0aCBkPSJNNTggMTAyIEM0NiA3MCA2NCA1MCA4NCA3MiBDOTAgNzkgOTAgOTAgODYgOTYiIGZpbGw9InVybCgjc3FCb2R5KSIgc3Ryb2tlPSIjNGQyNjEyIiBzdHJva2Utd2lkdGg9IjciIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik02NCA5MCBDNjAgNzYgNjggNjggNzggNzgiIGZpbGw9IiNmZmI4OTkiIHN0cm9rZT0ibm9uZSIvPgogIDxwYXRoIGQ9Ik0xNDggOTQgQzE1NCA2MiAxNzggNTIgMTg0IDc4IEMxODYgOTAgMTc4IDEwMiAxNjYgMTA4IiBmaWxsPSJ1cmwoI3NxQm9keSkiIHN0cm9rZT0iIzRkMjYxMiIgc3Ryb2tlLXdpZHRoPSI3IiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8cGF0aCBkPSJNMTU4IDg4IEMxNjIgNzQgMTcyIDcyIDE3NCA4NCIgZmlsbD0iI2ZmYjg5OSIgc3Ryb2tlPSJub25lIi8+CiAgPCEtLSBDdXRlIHJhaXNlZCBwYXdzIC0tPgogIDxwYXRoIGQ9Ik01NCAxNDYgQzMyIDEzOCAyNCAxMjAgMzQgMTEwIEM0MiAxMDIgNTYgMTEyIDY0IDEyNiIgZmlsbD0iI2ZmZjNjNCIgc3Ryb2tlPSIjNGQyNjEyIiBzdHJva2Utd2lkdGg9IjYuNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPHBhdGggZD0iTTE2OCAxNDQgQzE5MCAxMzQgMTk4IDExNiAxODggMTA2IEMxODAgOTggMTY2IDEwOCAxNTggMTI0IiBmaWxsPSIjZmZmM2M0IiBzdHJva2U9IiM0ZDI2MTIiIHN0cm9rZS13aWR0aD0iNi41IiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8IS0tIEhlYWQgc2hpbmUgLS0+CiAgPGVsbGlwc2UgY3g9IjEwMiIgY3k9Ijk2IiByeD0iMjIiIHJ5PSI5IiBmaWxsPSIjZmZmZmZmIiBvcGFjaXR5PSIwLjQ1IiB0cmFuc2Zvcm09InJvdGF0ZSgtMTAgMTAyIDk2KSIvPgogIDwhLS0gTWlzY2hpZXZvdXMgY3V0ZSBleWVzICYgZXllYnJvd3MgLS0+CiAgPGNpcmNsZSBjeD0iODQiIGN5PSIxMjgiIHI9IjEzLjUiIGZpbGw9IiMyZTE1MDkiLz4KICA8Y2lyY2xlIGN4PSI4MCIgY3k9IjEyMyIgcj0iNSIgZmlsbD0iI2ZmZmZmZiIvPgogIDxjaXJjbGUgY3g9Ijg5IiBjeT0iMTMzIiByPSIyLjMiIGZpbGw9IiNmZmZmZmYiLz4KICA8Y2lyY2xlIGN4PSIxNDIiIGN5PSIxMjgiIHI9IjEzLjUiIGZpbGw9IiMyZTE1MDkiLz4KICA8Y2lyY2xlIGN4PSIxMzgiIGN5PSIxMjMiIHI9IjUiIGZpbGw9IiNmZmZmZmYiLz4KICA8Y2lyY2xlIGN4PSIxNDciIGN5PSIxMzMiIHI9IjIuMyIgZmlsbD0iI2ZmZmZmZiIvPgogIDxwYXRoIGQ9Ik03MiAxMTAgTDk1IDExNyIgc3Ryb2tlPSIjNGQyNjEyIiBzdHJva2Utd2lkdGg9IjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik0xNTQgMTEwIEwxMzEgMTE3IiBzdHJva2U9IiM0ZDI2MTIiIHN0cm9rZS13aWR0aD0iNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgPCEtLSBCbHVzaCAtLT4KICA8ZWxsaXBzZSBjeD0iNjYiIGN5PSIxNDQiIHJ4PSIxMSIgcnk9IjYuNSIgZmlsbD0iI2ZmOGZhMyIgb3BhY2l0eT0iMC41NSIvPgogIDxlbGxpcHNlIGN4PSIxNjAiIGN5PSIxNDQiIHJ4PSIxMSIgcnk9IjYuNSIgZmlsbD0iI2ZmOGZhMyIgb3BhY2l0eT0iMC41NSIvPgogIDwhLS0gTm9zZSAmIGZpZXJjZSBjdXRlIGZhbmcgc21pbGUgLS0+CiAgPGVsbGlwc2UgY3g9IjExMyIgY3k9IjEzMiIgcng9IjQuNSIgcnk9IjMuMiIgZmlsbD0iI2UwN2E1ZiIvPgogIDxwYXRoIGQ9Ik05MiAxNDIgUTExMyAxMzYgMTM0IDE0MiBDMTM0IDE2MiAxMjQgMTcwIDExMyAxNzAgQzEwMiAxNzAgOTIgMTYyIDkyIDE0MiBaIiBmaWxsPSIjYTgzMjQ2IiBzdHJva2U9IiM0ZDI2MTIiIHN0cm9rZS13aWR0aD0iNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik0xMDAgMTYzIFExMTMgMTU2IDEyNiAxNjMgUTExMyAxNzAgMTAwIDE2MyBaIiBmaWxsPSIjZmY4ZmEzIi8+CiAgPCEtLSBUaW55IGZhbmdzIC0tPgogIDxwb2x5Z29uIHBvaW50cz0iOTcsMTQyIDEwMywxNDIgMTAwLDE1MSIgZmlsbD0iI2ZmZmZmZiIvPgogIDxwb2x5Z29uIHBvaW50cz0iMTIzLDE0MiAxMjksMTQyIDEyNiwxNTEiIGZpbGw9IiNmZmZmZmYiLz4KPC9zdmc+","crewcrab":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0iY2JTaGVsbCIgY3g9IjQ0JSIgY3k9IjI2JSIgcj0iNzIlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2E4ZjVmZiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjQ1JSIgc3RvcC1jb2xvcj0iIzJmYTRlMyIvPgogICAgICA8c3RvcCBvZmZzZXQ9Ijg1JSIgc3RvcC1jb2xvcj0iIzE4NWQ5OSIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiMxMDNkNmUiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgICA8cmFkaWFsR3JhZGllbnQgaWQ9ImNiUmVkIiBjeD0iMzQlIiBjeT0iMjYlIiByPSI3MiUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmY5MzdkIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNDglIiBzdG9wLWNvbG9yPSIjZjA0MjM1Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2E4MWIxNiIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0iY2JTcGlrZSIgeDE9IjAlIiB5MT0iMCUiIHgyPSIxMDAlIiB5Mj0iMTAwJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmMGZkZmYiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI1MCUiIHN0b3AtY29sb3I9IiM2OWQyZmYiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMWE2M2ExIi8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogICAgPHJhZGlhbEdyYWRpZW50IGlkPSJjYlVuZGVyIiBjeD0iNTAlIiBjeT0iMzAlIiByPSI3MCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZkNWI4Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2U4OGE2OCIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICA8L2RlZnM+CgogIDwhLS0gU2hhcnAgam9pbnRlZCBiYXR0bGUgY3JhYiBsZWdzICgzIHBlciBzaWRlKSAtLT4KICA8ZyBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPHBhdGggZD0iTTc0IDE2NiBMMzggMTc2IEwyMiAyMDQiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzRkMWUxNCIgc3Ryb2tlLXdpZHRoPSIxOCIvPgogICAgPHBhdGggZD0iTTc0IDE2NiBMMzggMTc2IEwyMiAyMDQiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2UwMzYyYSIgc3Ryb2tlLXdpZHRoPSI5Ii8+CiAgICA8cGF0aCBkPSJNODQgMTgwIEw1NCAxOTYgTDQ2IDIyNiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjNGQxZTE0IiBzdHJva2Utd2lkdGg9IjE4Ii8+CiAgICA8cGF0aCBkPSJNODQgMTgwIEw1NCAxOTYgTDQ2IDIyNiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZjA0NzNhIiBzdHJva2Utd2lkdGg9IjkiLz4KICAgIDxwYXRoIGQ9Ik05OCAxOTAgTDc2IDIxMCBMNzggMjM2IiBmaWxsPSJub25lIiBzdHJva2U9IiM0ZDFlMTQiIHN0cm9rZS13aWR0aD0iMTciLz4KICAgIDxwYXRoIGQ9Ik05OCAxOTAgTDc2IDIxMCBMNzggMjM2IiBmaWxsPSJub25lIiBzdHJva2U9IiNmZjVjNGQiIHN0cm9rZS13aWR0aD0iOC41Ii8+CgogICAgPHBhdGggZD0iTTE4NiAxNjYgTDIyMiAxNzYgTDIzOCAyMDQiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzRkMWUxNCIgc3Ryb2tlLXdpZHRoPSIxOCIvPgogICAgPHBhdGggZD0iTTE4NiAxNjYgTDIyMiAxNzYgTDIzOCAyMDQiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2UwMzYyYSIgc3Ryb2tlLXdpZHRoPSI5Ii8+CiAgICA8cGF0aCBkPSJNMTc2IDE4MCBMMjA2IDE5NiBMMjE0IDIyNiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjNGQxZTE0IiBzdHJva2Utd2lkdGg9IjE4Ii8+CiAgICA8cGF0aCBkPSJNMTc2IDE4MCBMMjA2IDE5NiBMMjE0IDIyNiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZjA0NzNhIiBzdHJva2Utd2lkdGg9IjkiLz4KICAgIDxwYXRoIGQ9Ik0xNjIgMTkwIEwxODQgMjEwIEwxODIgMjM2IiBmaWxsPSJub25lIiBzdHJva2U9IiM0ZDFlMTQiIHN0cm9rZS13aWR0aD0iMTciLz4KICAgIDxwYXRoIGQ9Ik0xNjIgMTkwIEwxODQgMjEwIEwxODIgMjM2IiBmaWxsPSJub25lIiBzdHJva2U9IiNmZjVjNGQiIHN0cm9rZS13aWR0aD0iOC41Ii8+CiAgPC9nPgoKICA8IS0tIFJhaXNlZCBiYXR0bGUgcGluY2VyIGFybXMgLS0+CiAgPHBhdGggZD0iTTcyIDEzOCBDNDIgMTI2IDMyIDEwMCA0MiA3OCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjNGQxZTE0IiBzdHJva2Utd2lkdGg9IjIwIiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8cGF0aCBkPSJNNzIgMTM4IEM0MiAxMjYgMzIgMTAwIDQyIDc4IiBmaWxsPSJub25lIiBzdHJva2U9IiNmMDQ3M2EiIHN0cm9rZS13aWR0aD0iMTAiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik0xODggMTM4IEMyMTggMTI2IDIyOCAxMDAgMjE4IDc4IiBmaWxsPSJub25lIiBzdHJva2U9IiM0ZDFlMTQiIHN0cm9rZS13aWR0aD0iMjAiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik0xODggMTM4IEMyMTggMTI2IDIyOCAxMDAgMjE4IDc4IiBmaWxsPSJub25lIiBzdHJva2U9IiNmMDQ3M2EiIHN0cm9rZS13aWR0aD0iMTAiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgoKICA8IS0tIExlZnQgR0lBTlQgc2VycmF0ZWQgYmF0dGxlIHBpbmNlciBjbGF3IC0tPgogIDxwYXRoIGQ9Ik00NiA5NgogICAgICAgICAgIEMxOCA5NiA4IDY4IDE2IDQwCiAgICAgICAgICAgQzIyIDIyIDQyIDE2IDUwIDMyCiAgICAgICAgICAgTDQ0IDQ2IEw1NCA1MCBMNDYgNjIgTDU4IDY2CiAgICAgICAgICAgTDY2IDQ0IEM3MCAyOCA4MiAzMiA4MiA1NAogICAgICAgICAgIEM4MiA4MCA2OCA5NiA0NiA5NiBaIgogICAgICAgIGZpbGw9InVybCgjY2JSZWQpIiBzdHJva2U9IiM0ZDFlMTQiIHN0cm9rZS13aWR0aD0iNyIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxlbGxpcHNlIGN4PSIyOSIgY3k9IjQ4IiByeD0iNi41IiByeT0iMTIiIGZpbGw9IiNmZmMyYjgiIG9wYWNpdHk9IjAuNiIgdHJhbnNmb3JtPSJyb3RhdGUoLTE2IDI5IDQ4KSIvPgoKICA8IS0tIFJpZ2h0IEdJQU5UIHNlcnJhdGVkIGJhdHRsZSBwaW5jZXIgY2xhdyAtLT4KICA8cGF0aCBkPSJNMjE0IDk2CiAgICAgICAgICAgQzI0MiA5NiAyNTIgNjggMjQ0IDQwCiAgICAgICAgICAgQzIzOCAyMiAyMTggMTYgMjEwIDMyCiAgICAgICAgICAgTDIxNiA0NiBMMjA2IDUwIEwyMTQgNjIgTDIwMiA2NgogICAgICAgICAgIEwxOTQgNDQgQzE5MCAyOCAxNzggMzIgMTc4IDU0CiAgICAgICAgICAgQzE3OCA4MCAxOTIgOTYgMjE0IDk2IFoiCiAgICAgICAgZmlsbD0idXJsKCNjYlJlZCkiIHN0cm9rZT0iIzRkMWUxNCIgc3Ryb2tlLXdpZHRoPSI3IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPGVsbGlwc2UgY3g9IjIzMSIgY3k9IjQ4IiByeD0iNi41IiByeT0iMTIiIGZpbGw9IiNmZmMyYjgiIG9wYWNpdHk9IjAuNiIgdHJhbnNmb3JtPSJyb3RhdGUoMTYgMjMxIDQ4KSIvPgoKICA8IS0tIEJvbGQgYXJtb3JlZCBjcnlzdGFsLWhvcm4gc3Bpa2VzIGNyb3duaW5nIHRoZSBibHVlIGNhcmFwYWNlIC0tPgogIDxnIGZpbGw9InVybCgjY2JTcGlrZSkiIHN0cm9rZT0iIzRkMWUxNCIgc3Ryb2tlLXdpZHRoPSI3IiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDwhLS0gVGFsbCBjZW50ZXIgY3J5c3RhbCBob3JuIC0tPgogICAgPHBvbHlnb24gcG9pbnRzPSIxMTMsOTggMTMwLDUyIDE0Nyw5OCIvPgogICAgPCEtLSBQcm9ub3VuY2VkIHNob3VsZGVyIGFybW9yIHNwaWtlcyAtLT4KICAgIDxwb2x5Z29uIHBvaW50cz0iNzQsMTE0IDQ4LDg0IDk2LDEwMCIvPgogICAgPHBvbHlnb24gcG9pbnRzPSIxODYsMTE0IDIxMiw4NCAxNjQsMTAwIi8+CiAgICA8IS0tIFNoYXJwIGxhdGVyYWwgY2FyYXBhY2UgYmFyYnMgKGZyb20gMTYucG5nISkgLS0+CiAgICA8cG9seWdvbiBwb2ludHM9IjYyLDE0MCAzMiwxMzggNjYsMTYwIi8+CiAgICA8cG9seWdvbiBwb2ludHM9IjE5OCwxNDAgMjI4LDEzOCAxOTQsMTYwIi8+CiAgPC9nPgogIDwhLS0gQ3Jpc3Agc2hpbmUgaW5zaWRlIGNlbnRlciBjcnlzdGFsIGhvcm4gLS0+CiAgPHBvbHlnb24gcG9pbnRzPSIxMjQsOTAgMTMwLDY2IDEzNSw5MCIgZmlsbD0iI2ZmZmZmZiIgb3BhY2l0eT0iMC43MiIvPgoKICA8IS0tIEFybW9yZWQgYW5ndWxhciBibHVlIGNyeXN0YWwgY2FyYXBhY2UgLS0+CiAgPHBhdGggZD0iTTYwIDE0NgogICAgICAgICAgIEM1NiAxMTAgODYgOTAgMTMwIDkwCiAgICAgICAgICAgQzE3NCA5MCAyMDQgMTEwIDIwMCAxNDYKICAgICAgICAgICBDMTk2IDE4NCAxNzAgMjA0IDEzMCAyMDQKICAgICAgICAgICBDOTAgMjA0IDY0IDE4NCA2MCAxNDYgWiIKICAgICAgICBmaWxsPSJ1cmwoI2NiU2hlbGwpIiBzdHJva2U9IiM0ZDFlMTQiIHN0cm9rZS13aWR0aD0iNy41IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CgogIDwhLS0gR2xvd2luZyBnZW9tZXRyaWMgYXJtb3IgcGxhdGVzIChmYWl0aGZ1bCB0byAxNi5wbmchKSAtLT4KICA8cGF0aCBkPSJNODQgMTE2IEwxMTAgMTMwIEwxNTAgMTMwIEwxNzYgMTE2IE0xMTAgMTMwIEw5NiAxNjYgTTE1MCAxMzAgTDE2NCAxNjYgTTEwMiAxNTQgTDE1OCAxNTQiCiAgICAgICAgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZDFmOWZmIiBzdHJva2Utd2lkdGg9IjQuMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIiBvcGFjaXR5PSIwLjc2Ii8+CiAgPHBhdGggZD0iTTkyIDEwNiBRMTMwIDk0IDE2OCAxMDYiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2ZmZmZmZiIgc3Ryb2tlLXdpZHRoPSI1LjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC42Ii8+CgogIDwhLS0gQXJtb3JlZCBsb3dlciBqYXcgcGxhdGUgLS0+CiAgPHBhdGggZD0iTTgyIDE3MCBRMTMwIDE1OCAxNzggMTcwIFExNzAgMjAwIDEzMCAyMDAgUTkwIDIwMCA4MiAxNzAgWiIKICAgICAgICBmaWxsPSJ1cmwoI2NiVW5kZXIpIiBzdHJva2U9IiM0ZDFlMTQiIHN0cm9rZS13aWR0aD0iNiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgoKICA8IS0tIEZpZXJjZS1jdXRlIG1vbnN0ZXIgY3JhYiBleWVzIG9uIHN0dXJkeSByZWQgc3RhbGtzIC0tPgogIDxnPgogICAgPHBhdGggZD0iTTEwMCAxMTggTDk0IDk2IiBzdHJva2U9IiM0ZDFlMTQiIHN0cm9rZS13aWR0aD0iMTQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogICAgPHBhdGggZD0iTTEwMCAxMTggTDk0IDk2IiBzdHJva2U9IiNmMDQ3M2EiIHN0cm9rZS13aWR0aD0iNi41IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICAgIDxwYXRoIGQ9Ik0xNjAgMTE4IEwxNjYgOTYiIHN0cm9rZT0iIzRkMWUxNCIgc3Ryb2tlLXdpZHRoPSIxNCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgICA8cGF0aCBkPSJNMTYwIDExOCBMMTY2IDk2IiBzdHJva2U9IiNmMDQ3M2EiIHN0cm9rZS13aWR0aD0iNi41IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KCiAgICA8IS0tIExlZnQgZ2xvd2luZyBnb2xkZW4gbW9uc3RlciBleWUgLS0+CiAgICA8Y2lyY2xlIGN4PSI5NCIgY3k9Ijk0IiByPSIxNSIgZmlsbD0iI2ZmZjdjMiIgc3Ryb2tlPSIjNGQxZTE0IiBzdHJva2Utd2lkdGg9IjYiLz4KICAgIDxjaXJjbGUgY3g9Ijk2IiBjeT0iOTUiIHI9IjguNSIgZmlsbD0iIzNhMWEwZCIvPgogICAgPGNpcmNsZSBjeD0iOTIiIGN5PSI5MCIgcj0iMy42IiBmaWxsPSIjZmZmZmZmIi8+CiAgICA8Y2lyY2xlIGN4PSIxMDAiIGN5PSI5OSIgcj0iMS45IiBmaWxsPSIjN2JlZWZmIi8+CgogICAgPCEtLSBSaWdodCBnbG93aW5nIGdvbGRlbiBtb25zdGVyIGV5ZSAtLT4KICAgIDxjaXJjbGUgY3g9IjE2NiIgY3k9Ijk0IiByPSIxNSIgZmlsbD0iI2ZmZjdjMiIgc3Ryb2tlPSIjNGQxZTE0IiBzdHJva2Utd2lkdGg9IjYiLz4KICAgIDxjaXJjbGUgY3g9IjE2NCIgY3k9Ijk1IiByPSI4LjUiIGZpbGw9IiMzYTFhMGQiLz4KICAgIDxjaXJjbGUgY3g9IjE2MCIgY3k9IjkwIiByPSIzLjYiIGZpbGw9IiNmZmZmZmYiLz4KICAgIDxjaXJjbGUgY3g9IjE2OCIgY3k9Ijk5IiByPSIxLjkiIGZpbGw9IiM3YmVlZmYiLz4KCiAgICA8IS0tIEZpZXJjZSBhbmdsZWQgZXllYnJvd3MgLS0+CiAgICA8cGF0aCBkPSJNNzcgNzkgTDExMSA5MCIgc3Ryb2tlPSIjNGQxZTE0IiBzdHJva2Utd2lkdGg9IjciIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogICAgPHBhdGggZD0iTTE4MyA3OSBMMTQ5IDkwIiBzdHJva2U9IiM0ZDFlMTQiIHN0cm9rZS13aWR0aD0iNyIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgPC9nPgoKICA8IS0tIEphZ2dlZCBhcm1vcmVkIGNyYWItbW9uc3RlciBqYXcgZ3JpbiArIGZyb3N0eSBidWJibGVzIC0tPgogIDxwYXRoIGQ9Ik05OCAxNzggTDExMCAxODYgTDEyMCAxNzcgTDEzMCAxODcgTDE0MCAxNzcgTDE1MCAxODYgTDE2MiAxNzgiCiAgICAgICAgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjNGQxZTE0IiBzdHJva2Utd2lkdGg9IjUuNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPGNpcmNsZSBjeD0iMTY5IiBjeT0iMTc4IiByPSI3LjUiIGZpbGw9IiNkOWY5ZmYiIHN0cm9rZT0iIzRkMWUxNCIgc3Ryb2tlLXdpZHRoPSIzLjIiLz4KICA8Y2lyY2xlIGN4PSIxNzkiIGN5PSIxNzEiIHI9IjUiIGZpbGw9IiNmZmZmZmYiIHN0cm9rZT0iIzRkMWUxNCIgc3Ryb2tlLXdpZHRoPSIyLjYiLz4KICA8Y2lyY2xlIGN4PSIxNjciIGN5PSIxNzYiIHI9IjIuMiIgZmlsbD0iI2ZmZmZmZiIvPgo8L3N2Zz4=","currycat":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0iY2NGdXIiIGN4PSI0MiUiIGN5PSIzMiUiIHI9IjcyJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmQ1NmIiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI1MCUiIHN0b3AtY29sb3I9IiNmMjliMzgiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjYzQ2MjE4Ii8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPHJhZGlhbEdyYWRpZW50IGlkPSJjY0NoZXN0IiBjeD0iNTAlIiBjeT0iMzUlIiByPSI2OCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmZmZmIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNzUlIiBzdG9wLWNvbG9yPSIjZmZmNGRiIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2VlZDZhZCIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0iY2NIZWxtIiB4MT0iMjUlIiB5MT0iMCUiIHgyPSI4MCUiIHkyPSIxMDAlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iIzg3NWEzZSIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjQ1JSIgc3RvcC1jb2xvcj0iIzU3MzUyMiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiMzMzFjMTEiLz4KICAgIDwvbGluZWFyR3JhZGllbnQ+CiAgICA8cmFkaWFsR3JhZGllbnQgaWQ9ImNjRXllIiBjeD0iNDUlIiBjeT0iMzglIiByPSI2MCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZDRmZjVlIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNTUlIiBzdG9wLWNvbG9yPSIjNmVlMDI4Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzJjOGYxMSIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICA8L2RlZnM+CgogIDwhLS0gU3RyaXBlZCBjdXJ2aW5nIGN1cnJ5LW9yYW5nZSBjYXQgdGFpbCBiZWhpbmQgb24gbGVmdCAtLT4KICA8cGF0aCBkPSJNNzQgMTc2IEMzNiAxNzIgMTggMTQwIDI4IDEwNiBDMzIgOTIgNDggOTIgNDggMTA2IEM0NiAxMjYgNTQgMTQ2IDc4IDE1MiBaIgogICAgICAgIGZpbGw9InVybCgjY2NGdXIpIiBzdHJva2U9IiM0MjFmMGUiIHN0cm9rZS13aWR0aD0iNyIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik0yNyAxMjQgTDQ0IDEyOCBNMzQgMTQ2IEw1MiAxNDYiIHN0cm9rZT0iI2I4NTQxMiIgc3Ryb2tlLXdpZHRoPSI2IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KCiAgPCEtLSBCYWNrIHBhd3MgLS0+CiAgPGVsbGlwc2UgY3g9Ijc4IiBjeT0iMjE2IiByeD0iMjIiIHJ5PSIxMyIgZmlsbD0iI2ZmZjZlMCIgc3Ryb2tlPSIjNDIxZjBlIiBzdHJva2Utd2lkdGg9IjYuNSIvPgogIDxlbGxpcHNlIGN4PSIxODIiIGN5PSIyMTYiIHJ4PSIyMiIgcnk9IjEzIiBmaWxsPSIjZmZmNmUwIiBzdHJva2U9IiM0MjFmMGUiIHN0cm9rZS13aWR0aD0iNi41Ii8+CgogIDwhLS0gUGx1bXAgdGFiYnkgY2F0IGJvZHkgLS0+CiAgPHBhdGggZD0iTTYyIDE1OCBDNTYgMTIwIDgyIDEwNCAxMzAgMTA0IEMxNzggMTA0IDIwNCAxMjAgMTk4IDE1OCBDMTk0IDIwMiAxNjggMjIwIDEzMCAyMjAgQzkyIDIyMCA2NiAyMDIgNjIgMTU4IFoiCiAgICAgICAgZmlsbD0idXJsKCNjY0Z1cikiIHN0cm9rZT0iIzQyMWYwZSIgc3Ryb2tlLXdpZHRoPSI3LjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8IS0tIEN1dGUgdGFiYnkgc3RyaXBlcyBvbiBmbGFua3MgLS0+CiAgPHBhdGggZD0iTTY4IDE1NiBRODIgMTUyIDg4IDE2MiBNNjYgMTc0IFE4MiAxNzAgODggMTc4IiBzdHJva2U9IiNjNDVjMTQiIHN0cm9rZS13aWR0aD0iNiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBmaWxsPSJub25lIiBvcGFjaXR5PSIwLjcyIi8+CiAgPHBhdGggZD0iTTE5MiAxNTYgUTE3OCAxNTIgMTcyIDE2MiBNMTk0IDE3NCBRMTc4IDE3MCAxNzIgMTc4IiBzdHJva2U9IiNjNDVjMTQiIHN0cm9rZS13aWR0aD0iNiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBmaWxsPSJub25lIiBvcGFjaXR5PSIwLjcyIi8+CgogIDwhLS0gRmx1ZmZ5IGNyZWFtIGNoZXN0IHBhdGNoIChmcm9tIDAyLnBuZyEpIC0tPgogIDxwYXRoIGQ9Ik05MCAxNTYgQzkwIDEzMCAxMDggMTIyIDEzMCAxMjIgQzE1MiAxMjIgMTcwIDEzMCAxNzAgMTU2IEMxNzAgMTg4IDE1MiAyMDQgMTMwIDIwNCBDMTA4IDIwNCA5MCAxODggOTAgMTU2IFoiCiAgICAgICAgZmlsbD0idXJsKCNjY0NoZXN0KSIvPgoKICA8IS0tIEZyb250IHdoaXRlIHBhd3Mgd2l0aCB1bnNoZWF0aGVkIHNoYXJwIGdvbGRlbiBjbGF3cyAoc2lnbmF0dXJlIDAyLnBuZyBkZXRhaWwhKSAtLT4KICA8ZyBzdHJva2U9IiM0MjFmMGUiIHN0cm9rZS13aWR0aD0iNi4yIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxlbGxpcHNlIGN4PSI5NiIgY3k9IjIxNCIgcng9IjIyIiByeT0iMTUiIGZpbGw9IiNmZmY4ZTgiLz4KICAgIDxlbGxpcHNlIGN4PSIxNjQiIGN5PSIyMTQiIHJ4PSIyMiIgcnk9IjE1IiBmaWxsPSIjZmZmOGU4Ii8+CiAgPC9nPgogIDxnIGZpbGw9IiNmNWQ1NzYiIHN0cm9rZT0iIzQyMWYwZSIgc3Ryb2tlLXdpZHRoPSIzLjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPHBvbHlnb24gcG9pbnRzPSI4MCwyMjQgNzYsMjM4IDg3LDIyOCIvPgogICAgPHBvbHlnb24gcG9pbnRzPSI5MiwyMjYgOTIsMjQxIDEwMCwyMjciLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iMTA1LDIyNCAxMDgsMjM4IDExMywyMjUiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iMTQ3LDIyNSAxNTIsMjM4IDE1NSwyMjQiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iMTYwLDIyNyAxNjgsMjQxIDE2OCwyMjYiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iMTczLDIyOCAxODQsMjM4IDE4MCwyMjQiLz4KICA8L2c+CgogIDwhLS0gUG9pbnR5IGN1cnJ5IGNhdCBlYXJzIHBva2luZyBjbGVhbmx5IG91dCBvZiB0aGUgaGVsbWV0ISAtLT4KICA8ZyBzdHJva2U9IiM0MjFmMGUiIHN0cm9rZS13aWR0aD0iNyIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+CiAgICA8cG9seWdvbiBwb2ludHM9IjYyLDc4IDQ0LDMyIDk2LDUyIiBmaWxsPSJ1cmwoI2NjRnVyKSIvPgogICAgPHBvbHlnb24gcG9pbnRzPSI2NSw3MCA1NSw0NCA4Niw1NiIgZmlsbD0iI2ZmOWU4ZiIgc3Ryb2tlPSJub25lIi8+CiAgICA8cG9seWdvbiBwb2ludHM9IjE5OCw3OCAyMTYsMzIgMTY0LDUyIiBmaWxsPSJ1cmwoI2NjRnVyKSIvPgogICAgPHBvbHlnb24gcG9pbnRzPSIxOTUsNzAgMjA1LDQ0IDE3NCw1NiIgZmlsbD0iI2ZmOWU4ZiIgc3Ryb2tlPSJub25lIi8+CiAgPC9nPgoKICA8IS0tIFJvdW5kIGNhdCBoZWFkIC0tPgogIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSIxMDgiIHJ4PSI2NCIgcnk9IjUyIiBmaWxsPSJ1cmwoI2NjRnVyKSIgc3Ryb2tlPSIjNDIxZjBlIiBzdHJva2Utd2lkdGg9IjcuNSIvPgogIDwhLS0gTGlnaHRlciBtdXp6bGUgY2hlZWtzIC0tPgogIDxlbGxpcHNlIGN4PSIxMTQiIGN5PSIxMjYiIHJ4PSIyMCIgcnk9IjE0IiBmaWxsPSIjZmZlN2IzIi8+CiAgPGVsbGlwc2UgY3g9IjE0NiIgY3k9IjEyNiIgcng9IjIwIiByeT0iMTQiIGZpbGw9IiNmZmU3YjMiLz4KCiAgPCEtLSBHbG9zc3kgZGFyay1icm93biBsZWF0aGVyIGF2aWF0b3IgY29tYmF0IGhlbG1ldCAoZmFpdGhmdWwgdG8gMDIucG5nISkgLS0+CiAgPHBhdGggZD0iTTYyIDk4IEM2MCA1MCA5MiAyNiAxMzAgMjYgQzE2OCAyNiAyMDAgNTAgMTk4IDk4CiAgICAgICAgICAgTDIwMCAxMjggQzIwMCAxMzYgMTg4IDEzOCAxODQgMTI2IEwxODAgMTAyCiAgICAgICAgICAgQzE1NiA5MCAxMDQgOTAgODAgMTAyIEw3NiAxMjYgQzcyIDEzOCA2MCAxMzYgNjAgMTI4IFoiCiAgICAgICAgZmlsbD0idXJsKCNjY0hlbG0pIiBzdHJva2U9IiMyZTE1MDkiIHN0cm9rZS13aWR0aD0iNyIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDwhLS0gSGVsbWV0IHZlcnRpY2FsIHBhbmVsIHNlYW1zICYgbWV0YWxsaWMgcml2ZXQgLS0+CiAgPHBhdGggZD0iTTExMCAyOCBMMTA0IDg2IE0xNTAgMjggTDE1NiA4NiIgc3Ryb2tlPSIjMmUxNTA5IiBzdHJva2Utd2lkdGg9IjQuNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgPHBhdGggZD0iTTY0IDg0IFExMzAgNjggMTk2IDg0IiBmaWxsPSJub25lIiBzdHJva2U9IiM4ZjYzNDYiIHN0cm9rZS13aWR0aD0iNyIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgPHBhdGggZD0iTTY0IDg0IFExMzAgNjggMTk2IDg0IiBmaWxsPSJub25lIiBzdHJva2U9IiMyZTE1MDkiIHN0cm9rZS13aWR0aD0iMy41IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8IS0tIEdsb3NzeSB3aGl0ZSBoZWxtZXQgaGlnaGxpZ2h0ICsgc2lsdmVyIHN0dWQgLS0+CiAgPGVsbGlwc2UgY3g9Ijk2IiBjeT0iNDgiIHJ4PSIxNCIgcnk9IjciIGZpbGw9IiNmZmZmZmYiIG9wYWNpdHk9IjAuNTIiIHRyYW5zZm9ybT0icm90YXRlKC0yNiA5NiA0OCkiLz4KICA8Y2lyY2xlIGN4PSIxMzAiIGN5PSI1NCIgcj0iNC41IiBmaWxsPSIjZDZkY2U1IiBzdHJva2U9IiMyZTE1MDkiIHN0cm9rZS13aWR0aD0iMi41Ii8+CgogIDwhLS0gRGFuZ2xpbmcgbGVhdGhlciBjaGluc3RyYXBzICsgbWV0YWwgYnVja2xlIChpY29uaWMgMDIucG5nIGRldGFpbCEpIC0tPgogIDxwYXRoIGQ9Ik02OCAxMjQgTDYyIDE1OCBDNjEgMTY0IDcwIDE2NiA3MiAxNjAgTDc3IDEyNiIgZmlsbD0iIzU3MzUyMiIgc3Ryb2tlPSIjMmUxNTA5IiBzdHJva2Utd2lkdGg9IjUuMiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik0xOTIgMTI0IEwxOTggMTUyIEMxOTkgMTU4IDE5MCAxNjAgMTg4IDE1NCBMMTgzIDEyNiIgZmlsbD0iIzU3MzUyMiIgc3Ryb2tlPSIjMmUxNTA5IiBzdHJva2Utd2lkdGg9IjUuMiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxyZWN0IHg9IjE4NCIgeT0iMTQyIiB3aWR0aD0iMTciIGhlaWdodD0iMTQiIHJ4PSIzIiBmaWxsPSIjYjhjNGQ0IiBzdHJva2U9IiMyZTE1MDkiIHN0cm9rZS13aWR0aD0iMy44Ii8+CiAgPHJlY3QgeD0iMTg5IiB5PSIxNDYiIHdpZHRoPSI3IiBoZWlnaHQ9IjYiIHJ4PSIxIiBmaWxsPSIjNTczNTIyIi8+CgogIDwhLS0gRmllcmNlIGdsb3dpbmcgZW1lcmFsZC1ncmVlbiBjYXQgZXllcyAoZmFpdGhmdWwgdG8gMDIucG5nISkgLS0+CiAgPGc+CiAgICA8IS0tIExlZnQgZXllIC0tPgogICAgPGVsbGlwc2UgY3g9IjEwMSIgY3k9IjExMCIgcng9IjEzIiByeT0iMTIiIGZpbGw9InVybCgjY2NFeWUpIiBzdHJva2U9IiMyZTE1MDkiIHN0cm9rZS13aWR0aD0iNC44Ii8+CiAgICA8ZWxsaXBzZSBjeD0iMTAzIiBjeT0iMTEwIiByeD0iNC41IiByeT0iOSIgZmlsbD0iIzFjMjQxMCIvPgogICAgPGNpcmNsZSBjeD0iOTciIGN5PSIxMDUiIHI9IjMuNiIgZmlsbD0iI2ZmZmZmZiIvPgogICAgPCEtLSBSaWdodCBleWUgLS0+CiAgICA8ZWxsaXBzZSBjeD0iMTU5IiBjeT0iMTEwIiByeD0iMTMiIHJ5PSIxMiIgZmlsbD0idXJsKCNjY0V5ZSkiIHN0cm9rZT0iIzJlMTUwOSIgc3Ryb2tlLXdpZHRoPSI0LjgiLz4KICAgIDxlbGxpcHNlIGN4PSIxNTciIGN5PSIxMTAiIHJ4PSI0LjUiIHJ5PSI5IiBmaWxsPSIjMWMyNDEwIi8+CiAgICA8Y2lyY2xlIGN4PSIxNTMiIGN5PSIxMDUiIHI9IjMuNiIgZmlsbD0iI2ZmZmZmZiIvPgogICAgPCEtLSBBbmdyeS1jdXRlIGZ1cnJvd2VkIG1vbnN0ZXIgYnJvdyAtLT4KICAgIDxwYXRoIGQ9Ik04NCA5NiBMMTE2IDEwNSIgc3Ryb2tlPSIjMmUxNTA5IiBzdHJva2Utd2lkdGg9IjYuNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgICA8cGF0aCBkPSJNMTc2IDk2IEwxNDQgMTA1IiBzdHJva2U9IiMyZTE1MDkiIHN0cm9rZS13aWR0aD0iNi41IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8L2c+CgogIDwhLS0gUGluayBjYXQgbm9zZSArIGZlaXN0eSBzY293bGluZyBzbWlyayB3aXRoIHRpbnkgZmFuZyAtLT4KICA8cG9seWdvbiBwb2ludHM9IjEyMiwxMjAgMTM4LDEyMCAxMzAsMTI4IiBmaWxsPSIjZmY3ODg4IiBzdHJva2U9IiM0MjFmMGUiIHN0cm9rZS13aWR0aD0iMy41IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPHBhdGggZD0iTTExMiAxMzUgUTEyMiAxMzAgMTMwIDEzNCBRMTM4IDEzMCAxNDggMTM1IiBmaWxsPSJub25lIiBzdHJva2U9IiM0MjFmMGUiIHN0cm9rZS13aWR0aD0iNC41IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8cG9seWdvbiBwb2ludHM9IjE0MCwxMzMgMTQ1LDE0MSAxNDgsMTM0IiBmaWxsPSIjZmZmZmZmIiBzdHJva2U9IiM0MjFmMGUiIHN0cm9rZS13aWR0aD0iMi40IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CgogIDwhLS0gQ3Jpc3Agd2hpdGUgY2F0IHdoaXNrZXJzIC0tPgogIDxnIHN0cm9rZT0iI2ZmZmZmZiIgc3Ryb2tlLXdpZHRoPSIzLjIiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC45MiI+CiAgICA8cGF0aCBkPSJNODQgMTI2IEw1NCAxMjIgTTg0IDEzNCBMNTYgMTM4Ii8+CiAgICA8cGF0aCBkPSJNMTc2IDEyNiBMMjA2IDEyMiBNMTc2IDEzNCBMMjA0IDEzOCIvPgogIDwvZz4KPC9zdmc+","pycorpion":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0icHlDYXJhcGFjZSIgY3g9IjQyJSIgY3k9IjI4JSIgcj0iNzIlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2M5NWI0NSIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjUwJSIgc3RvcC1jb2xvcj0iIzhjMmUyMiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiM0ZDE0MGUiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgICA8cmFkaWFsR3JhZGllbnQgaWQ9InB5R2xvdyIgY3g9IjM1JSIgY3k9IjM1JSIgcj0iNzIlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2ZmZWY3YSIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjM4JSIgc3RvcC1jb2xvcj0iI2ZmNmIxYSIvPgogICAgICA8c3RvcCBvZmZzZXQ9Ijc4JSIgc3RvcC1jb2xvcj0iI2Q2MjgxOCIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiM3YTE1MGUiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgICA8bGluZWFyR3JhZGllbnQgaWQ9InB5RmxhbWUiIHgxPSI1MCUiIHkxPSIxMDAlIiB4Mj0iNTAlIiB5Mj0iMCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmZmZmIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNDAlIiBzdG9wLWNvbG9yPSIjZmZlMDY2Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iODAlIiBzdG9wLWNvbG9yPSIjZmY2YjFhIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2ZmMmUxNyIvPgogICAgPC9saW5lYXJHcmFkaWVudD4KICA8L2RlZnM+CgogIDwhLS0gQXJjaGVkIHNlZ21lbnRlZCBzY29ycGlvbiB0YWlsIGN1cmxpbmcgaGlnaCBvdmVyaGVhZCAoZmFpdGhmdWwgdG8gMDMucG5nISkgLS0+CiAgPGcgc3Ryb2tlPSIjM2IxMDBiIiBzdHJva2Utd2lkdGg9IjciIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPGNpcmNsZSBjeD0iMTc2IiBjeT0iMTM0IiByPSIyMCIgZmlsbD0idXJsKCNweUNhcmFwYWNlKSIvPgogICAgPGNpcmNsZSBjeD0iMTk0IiBjeT0iMTA4IiByPSIxOSIgZmlsbD0idXJsKCNweUNhcmFwYWNlKSIvPgogICAgPGNpcmNsZSBjeD0iMTkyIiBjeT0iNzYiIHI9IjE4IiBmaWxsPSJ1cmwoI3B5Q2FyYXBhY2UpIi8+CiAgICA8Y2lyY2xlIGN4PSIxNzIiIGN5PSI1MCIgcj0iMTgiIGZpbGw9InVybCgjcHlDYXJhcGFjZSkiLz4KICAgIDxjaXJjbGUgY3g9IjE0MiIgY3k9IjQwIiByPSIyMCIgZmlsbD0idXJsKCNweUNhcmFwYWNlKSIvPgogICAgPCEtLSBCbGF6aW5nIG1vbHRlbi1yZWQgc3RpbmdlciBidWxiICYgc2hhcnAgZ2xvd2luZyBiYXJiISAtLT4KICAgIDxwYXRoIGQ9Ik0xMzIgMjQgQzEwNCAyMCA4MiAzOCA3OCA2OCBDODggNTIgMTA0IDU0IDExOCA2MiBDMTM2IDY2IDE1MCA1NCAxNDggMzggQzE0NiAyOCAxNDAgMjUgMTMyIDI0IFoiCiAgICAgICAgICBmaWxsPSJ1cmwoI3B5R2xvdykiLz4KICA8L2c+CiAgPCEtLSBGaWVyeSBoaWdobGlnaHQgb24gc3RpbmdlciB0aXAgLS0+CiAgPHBhdGggZD0iTTExNCAzNCBDOTggMzQgODggNDYgODQgNjAiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2ZmZjI5YyIgc3Ryb2tlLXdpZHRoPSI0LjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC44NSIvPgoKICA8IS0tIEpvaW50ZWQgc2NvcnBpb24gbGVncyAoMyBwZXIgc2lkZSkgLS0+CiAgPGcgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxwYXRoIGQ9Ik03NCAxNDggTDM2IDE0NCBMMTggMTY4IiBmaWxsPSJub25lIiBzdHJva2U9IiMzYjEwMGIiIHN0cm9rZS13aWR0aD0iMTUiLz4KICAgIDxwYXRoIGQ9Ik03NCAxNDggTDM2IDE0NCBMMTggMTY4IiBmaWxsPSJub25lIiBzdHJva2U9IiM5ZTM0MjYiIHN0cm9rZS13aWR0aD0iNyIvPgogICAgPHBhdGggZD0iTTc0IDE2MiBMMzggMTcyIEwyNiAyMDAiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzNiMTAwYiIgc3Ryb2tlLXdpZHRoPSIxNSIvPgogICAgPHBhdGggZD0iTTc0IDE2MiBMMzggMTcyIEwyNiAyMDAiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2IzM2QyZCIgc3Ryb2tlLXdpZHRoPSI3Ii8+CiAgICA8cGF0aCBkPSJNODQgMTc0IEw1NiAxOTYgTDUyIDIyMiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjM2IxMDBiIiBzdHJva2Utd2lkdGg9IjE0Ii8+CiAgICA8cGF0aCBkPSJNODQgMTc0IEw1NiAxOTYgTDUyIDIyMiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjYzQ0NzM1IiBzdHJva2Utd2lkdGg9IjYuNSIvPgoKICAgIDxwYXRoIGQ9Ik0xODYgMTQ4IEwyMjQgMTQ0IEwyNDIgMTY4IiBmaWxsPSJub25lIiBzdHJva2U9IiMzYjEwMGIiIHN0cm9rZS13aWR0aD0iMTUiLz4KICAgIDxwYXRoIGQ9Ik0xODYgMTQ4IEwyMjQgMTQ0IEwyNDIgMTY4IiBmaWxsPSJub25lIiBzdHJva2U9IiM5ZTM0MjYiIHN0cm9rZS13aWR0aD0iNyIvPgogICAgPHBhdGggZD0iTTE4NiAxNjIgTDIyMiAxNzIgTDIzNCAyMDAiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzNiMTAwYiIgc3Ryb2tlLXdpZHRoPSIxNSIvPgogICAgPHBhdGggZD0iTTE4NiAxNjIgTDIyMiAxNzIgTDIzNCAyMDAiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2IzM2QyZCIgc3Ryb2tlLXdpZHRoPSI3Ii8+CiAgICA8cGF0aCBkPSJNMTc2IDE3NCBMMjA0IDE5NiBMMjA4IDIyMiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjM2IxMDBiIiBzdHJva2Utd2lkdGg9IjE0Ii8+CiAgICA8cGF0aCBkPSJNMTc2IDE3NCBMMjA0IDE5NiBMMjA4IDIyMiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjYzQ0NzM1IiBzdHJva2Utd2lkdGg9IjYuNSIvPgogIDwvZz4KCiAgPCEtLSBQbHVtcCBnbG9zc3kgYXJtb3JlZCBzY29ycGlvbiBib2R5IC0tPgogIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSIxNDQiIHJ4PSI2NCIgcnk9IjQ0IiBmaWxsPSJ1cmwoI3B5Q2FyYXBhY2UpIiBzdHJva2U9IiMzYjEwMGIiIHN0cm9rZS13aWR0aD0iNy41Ii8+CiAgPCEtLSBTaGVsbCBhcm1vciByaWRnZSBoaWdobGlnaHQgLS0+CiAgPHBhdGggZD0iTTg0IDEyOCBRMTMwIDExMCAxNzYgMTI4IiBmaWxsPSJub25lIiBzdHJva2U9IiNlODhhNzQiIHN0cm9rZS13aWR0aD0iNS41IiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9IjAuNTgiLz4KCiAgPCEtLSBDdXRlLWZpZXJjZSBzY29ycGlvbiBoZWFkIHNoaWVsZCAtLT4KICA8ZWxsaXBzZSBjeD0iMTMwIiBjeT0iMTU2IiByeD0iNDQiIHJ5PSIyOCIgZmlsbD0iIzljMzMyNiIgc3Ryb2tlPSIjM2IxMDBiIiBzdHJva2Utd2lkdGg9IjYuOCIvPgoKICA8IS0tIEJsYXppbmcgZ2xvd2luZyByZWQtYW1iZXIgZXllcyAoZmFpdGhmdWwgdG8gMDMucG5nISkgLS0+CiAgPGc+CiAgICA8cGF0aCBkPSJNOTYgMTQ2IFExMTAgMTQ0IDExOCAxNTggUTEwNCAxNjQgOTYgMTQ2IFoiIGZpbGw9IiNmZjQ3MjYiIHN0cm9rZT0iIzNiMTAwYiIgc3Ryb2tlLXdpZHRoPSI0LjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICAgIDxjaXJjbGUgY3g9IjEwNiIgY3k9IjE1MiIgcj0iMy41IiBmaWxsPSIjZmZmNTlkIi8+CiAgICA8cGF0aCBkPSJNMTY0IDE0NiBRMTUwIDE0NCAxNDIgMTU4IFExNTYgMTY0IDE2NCAxNDYgWiIgZmlsbD0iI2ZmNDcyNiIgc3Ryb2tlPSIjM2IxMDBiIiBzdHJva2Utd2lkdGg9IjQuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogICAgPGNpcmNsZSBjeD0iMTU0IiBjeT0iMTUyIiByPSIzLjUiIGZpbGw9IiNmZmY1OWQiLz4KICA8L2c+CgogIDwhLS0gTGl0dGxlIGN1cnZlZCBtb3V0aCBtYW5kaWJsZXMgKyBmaWVyeSBmbGFtZSBicmVhdGghIC0tPgogIDxwYXRoIGQ9Ik0xMDggMTY4IEMxMDQgMTgyIDExNCAxODggMTIyIDE4MiIgZmlsbD0iI2I4M2UyYyIgc3Ryb2tlPSIjM2IxMDBiIiBzdHJva2Utd2lkdGg9IjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik0xNTIgMTY4IEMxNTYgMTgyIDE0NiAxODggMTM4IDE4MiIgZmlsbD0iI2I4M2UyYyIgc3Ryb2tlPSIjM2IxMDBiIiBzdHJva2Utd2lkdGg9IjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogIDwhLS0gR2xvd2luZyBmaXJlIHB1ZmYgYnJlYXRoZWQgYmV0d2VlbiBjbGF3cyAoZnJvbSAwMy5wbmchKSAtLT4KICA8cGF0aCBkPSJNMTMwIDE3MiBDMTQyIDE4NiAxNDYgMjA0IDEzMCAyMTQgQzExNCAyMDQgMTE4IDE4NiAxMzAgMTcyIFoiCiAgICAgICAgZmlsbD0idXJsKCNweUZsYW1lKSIgc3Ryb2tlPSIjZmY2YjFhIiBzdHJva2Utd2lkdGg9IjMiIG9wYWNpdHk9IjAuOTUiLz4KCiAgPCEtLSBIdWdlIGdsb3dpbmcgaGVhdGVkLW1hZ21hIGZyb250IHNlcnJhdGVkIHBpbmNlcnMhIC0tPgogIDxnIHN0cm9rZT0iIzNiMTAwYiIgc3Ryb2tlLXdpZHRoPSI3IiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDwhLS0gTGVmdCBwaW5jZXIgYXJtICsgYmlnIGhlYXRlZCBjbGF3IC0tPgogICAgPHBhdGggZD0iTTg0IDE3NiBDNTYgMTg2IDQ4IDIxNCA2OCAyMzIgQzg0IDI0NiAxMTIgMjQyIDEyMCAyMjYKICAgICAgICAgICAgIEwxMDQgMjIyIEwxMTIgMjE0IEw5OCAyMTAgTDExNCAxOTgKICAgICAgICAgICAgIEM5NCAxOTQgODIgMjA0IDgyIDIwNCBDODIgMTkyIDkyIDE4MiA4NCAxNzYgWiIKICAgICAgICAgIGZpbGw9InVybCgjcHlHbG93KSIvPgogICAgPCEtLSBSaWdodCBwaW5jZXIgYXJtICsgYmlnIGhlYXRlZCBjbGF3IC0tPgogICAgPHBhdGggZD0iTTE3NiAxNzYgQzIwNCAxODYgMjEyIDIxNCAxOTIgMjMyIEMxNzYgMjQ2IDE0OCAyNDIgMTQwIDIyNgogICAgICAgICAgICAgTDE1NiAyMjIgTDE0OCAyMTQgTDE2MiAyMTAgTDE0NiAxOTgKICAgICAgICAgICAgIEMxNjYgMTk0IDE3OCAyMDQgMTc4IDIwNCBDMTc4IDE5MiAxNjggMTgyIDE3NiAxNzYgWiIKICAgICAgICAgIGZpbGw9InVybCgjcHlHbG93KSIvPgogIDwvZz4KICA8IS0tIE1vbHRlbiBjbGF3IGVkZ2Ugc2hpbmUgLS0+CiAgPHBhdGggZD0iTTc0IDIyOCBROTQgMjM4IDExMiAyMjgiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2ZmZjI5YyIgc3Ryb2tlLXdpZHRoPSIzLjgiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC44Ii8+CiAgPHBhdGggZD0iTTE4NiAyMjggUTE2NiAyMzggMTQ4IDIyOCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmMjljIiBzdHJva2Utd2lkdGg9IjMuOCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjgiLz4KPC9zdmc+","peppergolem":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0icGdDbGF5IiBjeD0iMzglIiBjeT0iMjYlIiByPSI3NCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZhYTdhIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNDYlIiBzdG9wLWNvbG9yPSIjZTM2YjQ0Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzllMzUxZSIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0icGdIZWFkIiBjeD0iNDIlIiBjeT0iMjUlIiByPSI3MiUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZjMDk0Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iNTAlIiBzdG9wLWNvbG9yPSIjZTg3NDRhIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2E2M2MyMiIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0icGdGbGFtZSIgeDE9IjUwJSIgeTE9IjEwMCUiIHgyPSI1MCUiIHkyPSIwJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmY5YjgiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI0MiUiIHN0b3AtY29sb3I9IiNmZmMzMTIiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI4MiUiIHN0b3AtY29sb3I9IiNmZjZiMWEiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjZTgyZTE3Ii8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogICAgPHJhZGlhbEdyYWRpZW50IGlkPSJwZ0Zpc3QiIGN4PSI0MCUiIGN5PSIzNSUiIHI9IjcwJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNjOWE1N2IiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI2NSUiIHN0b3AtY29sb3I9IiM4ZjZiNDciLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjNWM0MTI4Ii8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogIDwvZGVmcz4KCiAgPCEtLSBCbGF6aW5nIGF1cmEgZmxhbWVzIHJpc2luZyBiZWhpbmQgYm90aCBib3VsZGVyIGFybXMgKGZyb20gMDQucG5nISkgLS0+CiAgPHBhdGggZD0iTTM2IDE2NCBDMTAgMTQ0IDEyIDEwOCAzMiA5MiBDMjggMTEyIDQyIDExNCA0NCA5OCBDNTggMTE2IDU4IDE0NiA0NiAxNjggWiIKICAgICAgICBmaWxsPSJ1cmwoI3BnRmxhbWUpIiBzdHJva2U9IiM4YzI2MGQiIHN0cm9rZS13aWR0aD0iNC41IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPHBhdGggZD0iTTIyNCAxNjQgQzI1MCAxNDQgMjQ4IDEwOCAyMjggOTIgQzIzMiAxMTIgMjE4IDExNCAyMTYgOTggQzIwMiAxMTYgMjAyIDE0NiAyMTQgMTY4IFoiCiAgICAgICAgZmlsbD0idXJsKCNwZ0ZsYW1lKSIgc3Ryb2tlPSIjOGMyNjBkIiBzdHJva2Utd2lkdGg9IjQuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgoKICA8IS0tIFN0dXJkeSB0ZXJyYWNvdHRhIHN0b25lIGxlZ3MgLS0+CiAgPGcgc3Ryb2tlPSIjNDUxOTBkIiBzdHJva2Utd2lkdGg9IjcuMiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+CiAgICA8cmVjdCB4PSI3NCIgeT0iMTgyIiB3aWR0aD0iNDQiIGhlaWdodD0iNTgiIHJ4PSIxOCIgZmlsbD0idXJsKCNwZ0NsYXkpIi8+CiAgICA8cmVjdCB4PSIxNDIiIHk9IjE4MiIgd2lkdGg9IjQ0IiBoZWlnaHQ9IjU4IiByeD0iMTgiIGZpbGw9InVybCgjcGdDbGF5KSIvPgogICAgPCEtLSBIZWF2eSBzdG9uZSBib290cy9hbmtsZXMgLS0+CiAgICA8cGF0aCBkPSJNNzQgMjE4IEwxMTggMjE4IEwxMTYgMjM0IEMxMTQgMjQyIDc4IDI0MiA3NiAyMzQgWiIgZmlsbD0idXJsKCNwZ0Zpc3QpIi8+CiAgICA8cGF0aCBkPSJNMTQyIDIxOCBMMTg2IDIxOCBMMTg0IDIzNCBDMTgyIDI0MiAxNDYgMjQyIDE0NCAyMzQgWiIgZmlsbD0idXJsKCNwZ0Zpc3QpIi8+CiAgPC9nPgoKICA8IS0tIE1hc3NpdmUgd2lkZSBzdG9uZSB0b3JzbyAtLT4KICA8cGF0aCBkPSJNNjggMTA2IEM2OCA4MiA5NCA3NCAxMzAgNzQgQzE2NiA3NCAxOTIgODIgMTkyIDEwNgogICAgICAgICAgIEwxODYgMTg0IEMxODQgMjAyIDE2MiAyMTAgMTMwIDIxMCBDOTggMjEwIDc2IDIwMiA3NCAxODQgWiIKICAgICAgICBmaWxsPSJ1cmwoI3BnQ2xheSkiIHN0cm9rZT0iIzQ1MTkwZCIgc3Ryb2tlLXdpZHRoPSI3LjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8IS0tIFN0b25lIHBsYXRlIGNyYWNrIGxpbmVzIGFjcm9zcyBjaGVzdCAoZmFpdGhmdWwgdG8gMDQucG5nISkgLS0+CiAgPHBhdGggZD0iTTg0IDE0NiBRMTMwIDE1NiAxNzYgMTQ2IE0xMDIgMTEyIEwxMTIgMTI2IEwxMDYgMTM2IE0xNTYgMTU2IEwxNjYgMTcyIgogICAgICAgIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzVlMjExMiIgc3Ryb2tlLXdpZHRoPSI0LjIiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIgb3BhY2l0eT0iMC43MiIvPgogIDxwYXRoIGQ9Ik04OCAxMDAgUTEzMCA4OCAxNzIgMTAwIiBmaWxsPSJub25lIiBzdHJva2U9IiNmZmQyYjAiIHN0cm9rZS13aWR0aD0iNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjUiLz4KCiAgPCEtLSBIdWdlIHNlZ21lbnRlZCBib3VsZGVyIGFybXMgJiBjbGVuY2hlZCBmaXN0cyAtLT4KICA8ZyBzdHJva2U9IiM0NTE5MGQiIHN0cm9rZS13aWR0aD0iNy4yIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDwhLS0gTGVmdCBzaG91bGRlciArIGZvcmVhcm0gKyBmaXN0IC0tPgogICAgPGVsbGlwc2UgY3g9IjY0IiBjeT0iMTE2IiByeD0iMjgiIHJ5PSIyNiIgZmlsbD0idXJsKCNwZ0NsYXkpIi8+CiAgICA8cmVjdCB4PSIyOCIgeT0iMTI4IiB3aWR0aD0iNDYiIGhlaWdodD0iNTQiIHJ4PSIyMCIgZmlsbD0idXJsKCNwZ0NsYXkpIiB0cmFuc2Zvcm09InJvdGF0ZSgxMCA1MSAxNTUpIi8+CiAgICA8ZWxsaXBzZSBjeD0iNTIiIGN5PSIxODYiIHJ4PSIyMiIgcnk9IjE4IiBmaWxsPSJ1cmwoI3BnRmlzdCkiLz4KICAgIDwhLS0gUmlnaHQgc2hvdWxkZXIgKyBmb3JlYXJtICsgZmlzdCAtLT4KICAgIDxlbGxpcHNlIGN4PSIxOTYiIGN5PSIxMTYiIHJ4PSIyOCIgcnk9IjI2IiBmaWxsPSJ1cmwoI3BnQ2xheSkiLz4KICAgIDxyZWN0IHg9IjE4NiIgeT0iMTI4IiB3aWR0aD0iNDYiIGhlaWdodD0iNTQiIHJ4PSIyMCIgZmlsbD0idXJsKCNwZ0NsYXkpIiB0cmFuc2Zvcm09InJvdGF0ZSgtMTAgMjA5IDE1NSkiLz4KICAgIDxlbGxpcHNlIGN4PSIyMDgiIGN5PSIxODYiIHJ4PSIyMiIgcnk9IjE4IiBmaWxsPSJ1cmwoI3BnRmlzdCkiLz4KICA8L2c+CgogIDwhLS0gQmxhemluZyBmaXJlIGN1ZmZzIHdyYXBwaW5nIEJPVEggZm9yZWFybXMgKGljb25pYyAwNC5wbmcgc2lnbmF0dXJlISkgLS0+CiAgPHBhdGggZD0iTTIyIDE1NCBDMTQgMTc2IDMyIDE5OCA2MiAxOTIgQzc0IDE4OCA3OCAxNzIgNjggMTY0IEM2MiAxNzggNDQgMTgwIDM2IDE2OCBDMzIgMTYyIDI4IDE1OCAyMiAxNTQgWiIKICAgICAgICBmaWxsPSJ1cmwoI3BnRmxhbWUpIiBzdHJva2U9IiM3YTFlMGEiIHN0cm9rZS13aWR0aD0iNC4yIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPHBhdGggZD0iTTIzOCAxNTQgQzI0NiAxNzYgMjI4IDE5OCAxOTggMTkyIEMxODYgMTg4IDE4MiAxNzIgMTkyIDE2NCBDMTk4IDE3OCAyMTYgMTgwIDIyNCAxNjggQzIyOCAxNjIgMjMyIDE1OCAyMzggMTU0IFoiCiAgICAgICAgZmlsbD0idXJsKCNwZ0ZsYW1lKSIgc3Ryb2tlPSIjN2ExZTBhIiBzdHJva2Utd2lkdGg9IjQuMiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDwhLS0gQnJpZ2h0IHllbGxvdyBmbGFtZSBjb3JlcyAtLT4KICA8cGF0aCBkPSJNMzAgMTcwIFE0NCAxODYgNjAgMTc4IiBmaWxsPSJub25lIiBzdHJva2U9IiNmZmZmZmYiIHN0cm9rZS13aWR0aD0iNCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjg1Ii8+CiAgPHBhdGggZD0iTTIzMCAxNzAgUTIxNiAxODYgMjAwIDE3OCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmZmZmIiBzdHJva2Utd2lkdGg9IjQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC44NSIvPgoKICA8IS0tIFJvdW5kZWQgYmxvY2t5IHRlcnJhY290dGEgR29sZW0gaGVhZCAoZmFpdGhmdWwgdG8gMDQucG5nISkgLS0+CiAgPHJlY3QgeD0iODYiIHk9IjI0IiB3aWR0aD0iODgiIGhlaWdodD0iNzYiIHJ4PSIzNCIgZmlsbD0idXJsKCNwZ0hlYWQpIiBzdHJva2U9IiM0NTE5MGQiIHN0cm9rZS13aWR0aD0iNy44Ii8+CiAgPCEtLSBDdXRlIHN0b25lIGNyYWNrIG9uIGZvcmVoZWFkICsgc2hpbmUgLS0+CiAgPHBhdGggZD0iTTEwOCAzMCBMMTE0IDQ0IEwxMDYgNTAgTTE2MiA0MiBMMTU0IDUwIiBmaWxsPSJub25lIiBzdHJva2U9IiM1ZTIxMTIiIHN0cm9rZS13aWR0aD0iNCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPGVsbGlwc2UgY3g9IjExNCIgY3k9IjM5IiByeD0iMTQiIHJ5PSI2LjUiIGZpbGw9IiNmZmUyYzQiIG9wYWNpdHk9IjAuNiIgdHJhbnNmb3JtPSJyb3RhdGUoLTE0IDExNCAzOSkiLz4KCiAgPCEtLSBCbGF6aW5nIGdsb3dpbmcgYnJpZ2h0LXllbGxvdyBhbmdyeSBHb2xlbSBleWVzIChleGFjdCAwNC5wbmcgZXhwcmVzc2lvbiEpIC0tPgogIDxnPgogICAgPHBhdGggZD0iTTk4IDU4IEwxMjQgNjYgQzEyMCA3OCAxMDIgNzggOTggNTggWiIgZmlsbD0iI2ZmZjY4ZiIgc3Ryb2tlPSIjNDUxOTBkIiBzdHJva2Utd2lkdGg9IjQuOCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogICAgPHBhdGggZD0iTTE2MiA1OCBMMTM2IDY2IEMxNDAgNzggMTU4IDc4IDE2MiA1OCBaIiBmaWxsPSIjZmZmNjhmIiBzdHJva2U9IiM0NTE5MGQiIHN0cm9rZS13aWR0aD0iNC44IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgICA8Y2lyY2xlIGN4PSIxMTAiIGN5PSI2NyIgcj0iMy41IiBmaWxsPSIjZmZmZmZmIi8+CiAgICA8Y2lyY2xlIGN4PSIxNTAiIGN5PSI2NyIgcj0iMy41IiBmaWxsPSIjZmZmZmZmIi8+CiAgPC9nPgogIDwhLS0gU3Rlcm4gZ29sZW0gbW91dGggc2xpdCAtLT4KICA8cGF0aCBkPSJNMTEwIDg2IFExMzAgODIgMTUwIDg2IiBmaWxsPSJub25lIiBzdHJva2U9IiM0NTE5MGQiIHN0cm9rZS13aWR0aD0iNS41IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KCiAgPCEtLSBUaW55IGZsb2F0aW5nIGVtYmVyIHNwYXJrcyBhcm91bmQgYm9zcyAtLT4KICA8Y2lyY2xlIGN4PSIyNCIgY3k9Ijc2IiByPSI0LjUiIGZpbGw9IiNmZmMzMTIiIHN0cm9rZT0iIzhjMjYwZCIgc3Ryb2tlLXdpZHRoPSIyIi8+CiAgPGNpcmNsZSBjeD0iMjM4IiBjeT0iNzQiIHI9IjUiIGZpbGw9IiNmZjdhMTgiIHN0cm9rZT0iIzhjMjYwZCIgc3Ryb2tlLXdpZHRoPSIyIi8+CiAgPGNpcmNsZSBjeD0iMjQ0IiBjeT0iMTA4IiByPSIzLjUiIGZpbGw9IiNmZmYyOGMiLz4KPC9zdmc+","limesalter":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0ibHNGcm9udCIgeDE9IjAlIiB5MT0iMCUiIHgyPSIxMDAlIiB5Mj0iMTAwJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNlNWZmNzgiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI1NSUiIHN0b3AtY29sb3I9IiNiOGNmMzYiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjN2M4ZjFkIi8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogICAgPGxpbmVhckdyYWRpZW50IGlkPSJsc1NpZGUiIHgxPSIwJSIgeTE9IjAlIiB4Mj0iMTAwJSIgeTI9IjEwMCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZjJmZjllIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNTUlIiBzdG9wLWNvbG9yPSIjY2ZlMDQ4Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzkwYTYyNCIvPgogICAgPC9saW5lYXJHcmFkaWVudD4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0ibHNUb3AiIHgxPSIwJSIgeTE9IjAlIiB4Mj0iMTAwJSIgeTI9IjEwMCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZjdmZmMyIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2M2ZGI0MiIvPgogICAgPC9saW5lYXJHcmFkaWVudD4KICA8L2RlZnM+CiAgPCEtLSBGbG9hdGluZyBlbGVjdHJpYyBzYWx0IHNwYXJrcyAtLT4KICA8cGF0aCBkPSJNMjQgOTggTDM2IDg2IEwzMiA5OCBMNDQgOTIgTDMyIDExMCBMMzYgMTAwIFoiIGZpbGw9IiNmZmY3OTkiIHN0cm9rZT0iIzQ1NGExMCIgc3Ryb2tlLXdpZHRoPSIzIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPHBhdGggZD0iTTIyNCA3MiBMMjM4IDU4IEwyMzQgNzIgTDI0NiA2NiBMMjMyIDg2IEwyMzYgNzQgWiIgZmlsbD0iI2ZmZjc5OSIgc3Ryb2tlPSIjNDU0YTEwIiBzdHJva2Utd2lkdGg9IjMiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KCiAgPCEtLSBCb3R0b20gbGFyZ2VyIGN1YmUgKGlzb21ldHJpYyBjdXRlIGNodW5reSBjdWJlKSAtLT4KICA8ZyBzdHJva2U9IiMzZDQyMTAiIHN0cm9rZS13aWR0aD0iNy4yIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDwhLS0gVG9wIGZhY2UgLS0+CiAgICA8cG9seWdvbiBwb2ludHM9IjQ0LDEzMiAxMzIsMTEwIDIxOCwxMzIgMTMyLDE1OCIgZmlsbD0idXJsKCNsc1RvcCkiLz4KICAgIDwhLS0gTGVmdCBmYWNlIChmYWNlIHNpZGUhKSAtLT4KICAgIDxwYXRoIGQ9Ik00NCwxMzIgTDEzMiwxNTggTDEzMiwyMzYgUTEyOCwyNDIgMTIwLDIzOCBMNTAsMjE0IFE0MiwyMTAgNDIsMjAyIFoiIGZpbGw9InVybCgjbHNGcm9udCkiLz4KICAgIDwhLS0gUmlnaHQgZmFjZSAoemlnLXphZyBjcmVzdCBzaWRlISkgLS0+CiAgICA8cGF0aCBkPSJNMTMyLDE1OCBMMjE4LDEzMiBMMjE4LDIwMiBRMjE4LDIxMCAyMTAsMjE0IEwxNDIsMjM4IFExMzQsMjQyIDEzMiwyMzYgWiIgZmlsbD0idXJsKCNsc1NpZGUpIi8+CiAgPC9nPgogIDwhLS0gR2xvd2luZyB3aGl0ZSB6aWd6YWcgZW1ibGVtIG9uIGJvdHRvbS1yaWdodCBmYWNlIChmcm9tIDA3LnBuZyEpIC0tPgogIDxwYXRoIGQ9Ik0xNDggMTgyIFExNTggMTY0IDE2OCAxODQgTDE3OCAxNzIgTDE4OCAxOTAgUTE5OCAxNjQgMjA2IDE4MiIKICAgICAgICBmaWxsPSJub25lIiBzdHJva2U9IiNmZmZmZWIiIHN0cm9rZS13aWR0aD0iMTEiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDwhLS0gR2xvd2luZyBmaWVyY2UgbW9uc3RlciBleWVzICYgemlnemFnIG1vdXRoIG9uIGJvdHRvbS1sZWZ0IGZhY2UhIC0tPgogIDxwYXRoIGQ9Ik01NiAxNjQgUTcwIDE3NiA4MCAxNzQgUTc0IDE4OCA1OCAxNzggWiIgZmlsbD0iI2ZmZmZlMCIgc3Ryb2tlPSIjNDU0YTEwIiBzdHJva2Utd2lkdGg9IjMuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik0xMjAgMTc2IFExMDYgMTg0IDk2IDE4MCBRMTAyIDE5NCAxMTggMTg4IFoiIGZpbGw9IiNmZmZmZTAiIHN0cm9rZT0iIzQ1NGExMCIgc3Ryb2tlLXdpZHRoPSIzLjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8cGF0aCBkPSJNNjggMjAyIEw3OCAyMTAgTDg4IDE5OCBMOTggMjE0IEwxMDggMjA2IiBmaWxsPSJub25lIiBzdHJva2U9IiNmZmZmZTAiIHN0cm9rZS13aWR0aD0iNi41IiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KCiAgPCEtLSBUb3Agc2xpZ2h0bHkgc21hbGxlciBzdGFja2VkIGN1YmUgKHRpbHRlZCBwbGF5ZnVsbHkhKSAtLT4KICA8ZyBzdHJva2U9IiMzZDQyMTAiIHN0cm9rZS13aWR0aD0iNy4yIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxwb2x5Z29uIHBvaW50cz0iNjIsNDYgMTM0LDI4IDIwMiw0OCAxMzAsNjgiIGZpbGw9InVybCgjbHNUb3ApIi8+CiAgICA8cGF0aCBkPSJNNjIsNDYgTDEzMCw2OCBMMTMwLDEzNiBRMTI2LDE0MiAxMTgsMTM5IEw2OCwxMjIgUTYwLDExOCA2MCwxMTAgWiIgZmlsbD0idXJsKCNsc0Zyb250KSIvPgogICAgPHBhdGggZD0iTTEzMCw2OCBMMjAyLDQ4IEwyMDIsMTE0IFEyMDIsMTIyIDE5NCwxMjUgTDEzOCwxNDAgUTEzMiwxNDIgMTMwLDEzNiBaIiBmaWxsPSJ1cmwoI2xzU2lkZSkiLz4KICA8L2c+CiAgPCEtLSBUb3AgamVsbHkgZ2xvc3MgcmltIC0tPgogIDxwYXRoIGQ9Ik0xMzAgNzIgTDEzMCAxMzIiIHN0cm9rZT0iI2ZmZmZmZiIgc3Ryb2tlLXdpZHRoPSI0LjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC42MiIvPgogIDxwYXRoIGQ9Ik0xMzIgMTYyIEwxMzIgMjMwIiBzdHJva2U9IiNmZmZmZmYiIHN0cm9rZS13aWR0aD0iNC41IiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9IjAuNjIiLz4KICA8IS0tIEdsb3dpbmcgd2hpdGUgbGlnaHRuaW5nIHdhdmUgb24gdG9wLXJpZ2h0IGZhY2UgLS0+CiAgPHBhdGggZD0iTTE0NCA4OCBMMTU2IDEwNCBMMTY4IDgyIEwxODAgMTEwIEwxOTIgOTgiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2ZmZmZlYiIgc3Ryb2tlLXdpZHRoPSIxMCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+Cjwvc3ZnPg==","thunderpion":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0idHBCb2R5IiBjeD0iNDIlIiBjeT0iMjglIiByPSI3MiUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZkZTdhIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNTAlIiBzdG9wLWNvbG9yPSIjZGI5NDM3Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzhjNGUxOCIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0idHBDbGF3IiBjeD0iMzUlIiBjeT0iMzAlIiByPSI3MiUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmNGE4Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iNTAlIiBzdG9wLWNvbG9yPSIjZmZiZTNiIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2I4NjYxNCIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICA8L2RlZnM+CgogIDwhLS0gQ3JhY2tsaW5nIGN5YW4gZWxlY3RyaWMgYXJjcyAmIGZsb2F0aW5nIHRodW5kZXIgY3ViZXMgKGljb25pYyAwOC5wbmchKSAtLT4KICA8ZyBzdHJva2U9IiM1ZWVlZmYiIHN0cm9rZS13aWR0aD0iNCIgZmlsbD0ibm9uZSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxwYXRoIGQ9Ik0xODggNzYgTDIwOCA2MiBMMjAyIDc2IEwyMjQgNjgiLz4KICAgIDxwYXRoIGQ9Ik03NCA2MiBMNTIgNTQgTDYwIDcwIEwzNiA2OCIvPgogICAgPHBhdGggZD0iTTM2IDE2NCBMNTIgMTUyIEw0OCAxNjggTDY0IDE2MiIvPgogIDwvZz4KICA8ZyBzdHJva2U9IiMxYjVkN2EiIHN0cm9rZS13aWR0aD0iMy4yIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxyZWN0IHg9IjIxNCIgeT0iNDgiIHdpZHRoPSIyMiIgaGVpZ2h0PSIyMiIgcng9IjQiIGZpbGw9IiM4MGY3ZmYiIHRyYW5zZm9ybT0icm90YXRlKDE0IDIyNSA1OSkiLz4KICAgIDxyZWN0IHg9IjI0IiB5PSI1NCIgd2lkdGg9IjE4IiBoZWlnaHQ9IjE4IiByeD0iNCIgZmlsbD0iIzgwZjdmZiIgdHJhbnNmb3JtPSJyb3RhdGUoLTE2IDMzIDYzKSIvPgogICAgPHJlY3QgeD0iMTgiIHk9IjE1NiIgd2lkdGg9IjE4IiBoZWlnaHQ9IjE4IiByeD0iNCIgZmlsbD0iIzgwZjdmZiIgdHJhbnNmb3JtPSJyb3RhdGUoMTAgMjcgMTY1KSIvPgogIDwvZz4KCiAgPCEtLSBBcmNoZWQgZ29sZGVuIHNlZ21lbnRlZCBzY29ycGlvbiB0YWlsIC0tPgogIDxnIHN0cm9rZT0iIzRhMjMwYiIgc3Ryb2tlLXdpZHRoPSI3IiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxjaXJjbGUgY3g9IjE3NiIgY3k9IjEzNCIgcj0iMTkiIGZpbGw9InVybCgjdHBCb2R5KSIvPgogICAgPGNpcmNsZSBjeD0iMTkyIiBjeT0iMTA4IiByPSIxOCIgZmlsbD0idXJsKCN0cEJvZHkpIi8+CiAgICA8Y2lyY2xlIGN4PSIxODgiIGN5PSI3NiIgcj0iMTciIGZpbGw9InVybCgjdHBCb2R5KSIvPgogICAgPGNpcmNsZSBjeD0iMTY2IiBjeT0iNTIiIHI9IjE3IiBmaWxsPSJ1cmwoI3RwQm9keSkiLz4KICAgIDxjaXJjbGUgY3g9IjEzNiIgY3k9IjQyIiByPSIxOSIgZmlsbD0idXJsKCN0cEJvZHkpIi8+CiAgICA8IS0tIFNoYXJwIGVsZWN0cmljIGdvbGRlbiBzdGluZ2VyIC0tPgogICAgPHBhdGggZD0iTTEyNiAyNiBDOTggMjIgNzYgNDIgNzQgNzAgQzg2IDU0IDEwMiA1NiAxMTYgNjIgQzEzNCA2NiAxNDYgNTQgMTQ0IDM4IFoiIGZpbGw9InVybCgjdHBDbGF3KSIvPgogIDwvZz4KICA8cGF0aCBkPSJNMTEwIDM1IEM5NCAzNiA4NiA0OCA4MiA2MCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmZmZmIiBzdHJva2Utd2lkdGg9IjQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC44Ii8+CgogIDwhLS0gSm9pbnRlZCBhbWJlciBzY29ycGlvbiBsZWdzIC0tPgogIDxnIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+CiAgICA8cGF0aCBkPSJNNzYgMTQ4IEw0MCAxNDQgTDIyIDE2OCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjNGEyMzBiIiBzdHJva2Utd2lkdGg9IjE1Ii8+CiAgICA8cGF0aCBkPSJNNzYgMTQ4IEw0MCAxNDQgTDIyIDE2OCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZDQ4YTJjIiBzdHJva2Utd2lkdGg9IjciLz4KICAgIDxwYXRoIGQ9Ik03NiAxNjQgTDQwIDE3NCBMMjggMjAyIiBmaWxsPSJub25lIiBzdHJva2U9IiM0YTIzMGIiIHN0cm9rZS13aWR0aD0iMTUiLz4KICAgIDxwYXRoIGQ9Ik03NiAxNjQgTDQwIDE3NCBMMjggMjAyIiBmaWxsPSJub25lIiBzdHJva2U9IiNlOGE0M2MiIHN0cm9rZS13aWR0aD0iNyIvPgogICAgPHBhdGggZD0iTTg2IDE3NiBMNTggMTk4IEw1NCAyMjIiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzRhMjMwYiIgc3Ryb2tlLXdpZHRoPSIxNCIvPgogICAgPHBhdGggZD0iTTg2IDE3NiBMNTggMTk4IEw1NCAyMjIiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2Y1YmU0ZSIgc3Ryb2tlLXdpZHRoPSI2LjUiLz4KCiAgICA8cGF0aCBkPSJNMTg0IDE0OCBMMjIwIDE0NCBMMjM4IDE2OCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjNGEyMzBiIiBzdHJva2Utd2lkdGg9IjE1Ii8+CiAgICA8cGF0aCBkPSJNMTg0IDE0OCBMMjIwIDE0NCBMMjM4IDE2OCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZDQ4YTJjIiBzdHJva2Utd2lkdGg9IjciLz4KICAgIDxwYXRoIGQ9Ik0xODQgMTY0IEwyMjAgMTc0IEwyMzIgMjAyIiBmaWxsPSJub25lIiBzdHJva2U9IiM0YTIzMGIiIHN0cm9rZS13aWR0aD0iMTUiLz4KICAgIDxwYXRoIGQ9Ik0xODQgMTY0IEwyMjAgMTc0IEwyMzIgMjAyIiBmaWxsPSJub25lIiBzdHJva2U9IiNlOGE0M2MiIHN0cm9rZS13aWR0aD0iNyIvPgogICAgPHBhdGggZD0iTTE3NCAxNzYgTDIwMiAxOTggTDIwNiAyMjIiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzRhMjMwYiIgc3Ryb2tlLXdpZHRoPSIxNCIvPgogICAgPHBhdGggZD0iTTE3NCAxNzYgTDIwMiAxOTggTDIwNiAyMjIiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2Y1YmU0ZSIgc3Ryb2tlLXdpZHRoPSI2LjUiLz4KICA8L2c+CgogIDwhLS0gUGx1bXAgZ2xvc3N5IGFtYmVyLWdvbGQgY2FyYXBhY2UgLS0+CiAgPGVsbGlwc2UgY3g9IjEzMCIgY3k9IjE0NCIgcng9IjY0IiByeT0iNDQiIGZpbGw9InVybCgjdHBCb2R5KSIgc3Ryb2tlPSIjNGEyMzBiIiBzdHJva2Utd2lkdGg9IjcuNSIvPgogIDxwYXRoIGQ9Ik04NCAxMjggUTEzMCAxMTIgMTc2IDEyOCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmMGI1IiBzdHJva2Utd2lkdGg9IjUuNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjY1Ii8+CgogIDwhLS0gR29sZGVuIHJvdW5kZWQgaGVhZCBzaGllbGQgd2l0aCBicmlnaHQgY3JlYW0gc25vdXQgKGZhaXRoZnVsIHRvIDA4LnBuZyEpIC0tPgogIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSIxNTgiIHJ4PSI0NiIgcnk9IjMwIiBmaWxsPSJ1cmwoI3RwQ2xhdykiIHN0cm9rZT0iIzRhMjMwYiIgc3Ryb2tlLXdpZHRoPSI3Ii8+CiAgPGVsbGlwc2UgY3g9IjEzMCIgY3k9IjE2OCIgcng9IjM0IiByeT0iMTQiIGZpbGw9IiNmZmYzYjUiLz4KCiAgPCEtLSBGaWVyY2UgY3JpbXNvbiBqZXdlbCBleWVzIChmcm9tIDA4LnBuZyEpIC0tPgogIDxnPgogICAgPHBhdGggZD0iTTk1IDE0OCBRMTEwIDE0NCAxMTggMTU5IFExMDIgMTY2IDk1IDE0OCBaIiBmaWxsPSIjYjgxZDFkIiBzdHJva2U9IiM0YTIzMGIiIHN0cm9rZS13aWR0aD0iNC41IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgICA8Y2lyY2xlIGN4PSIxMDUiIGN5PSIxNTMiIHI9IjMuNCIgZmlsbD0iI2ZmZmZmZiIvPgogICAgPHBhdGggZD0iTTE2NSAxNDggUTE1MCAxNDQgMTQyIDE1OSBRMTU4IDE2NiAxNjUgMTQ4IFoiIGZpbGw9IiNiODFkMWQiIHN0cm9rZT0iIzRhMjMwYiIgc3Ryb2tlLXdpZHRoPSI0LjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICAgIDxjaXJjbGUgY3g9IjE1NSIgY3k9IjE1MyIgcj0iMy40IiBmaWxsPSIjZmZmZmZmIi8+CiAgPC9nPgoKICA8IS0tIENodW5reSBnbG9zc3kgZ29sZGVuIHBpbmNlcnMgLS0+CiAgPGcgc3Ryb2tlPSIjNGEyMzBiIiBzdHJva2Utd2lkdGg9IjciIHN0cm9rZS1saW5lam9pbj0icm91bmQiIGZpbGw9InVybCgjdHBDbGF3KSI+CiAgICA8cGF0aCBkPSJNODIgMTc2IEM1NCAxODggNDYgMjE2IDY2IDIzNCBDODQgMjQ4IDExMiAyNDAgMTE4IDIyMiBMOTggMjE0IEwxMTIgMTk4IEM5MiAxOTQgODIgMjA0IDgyIDIwNCBaIi8+CiAgICA8cGF0aCBkPSJNMTc4IDE3NiBDMjA2IDE4OCAyMTQgMjE2IDE5NCAyMzQgQzE3NiAyNDggMTQ4IDI0MCAxNDIgMjIyIEwxNjIgMjE0IEwxNDggMTk4IEMxNjggMTk0IDE3OCAyMDQgMTc4IDIwNCBaIi8+CiAgPC9nPgogIDxlbGxpcHNlIGN4PSI3NiIgY3k9IjIxOCIgcng9IjkiIHJ5PSI1IiBmaWxsPSIjZmZmZmZmIiBvcGFjaXR5PSIwLjYiIHRyYW5zZm9ybT0icm90YXRlKC0yNCA3NiAyMTgpIi8+CiAgPGVsbGlwc2UgY3g9IjE4NCIgY3k9IjIxOCIgcng9IjkiIHJ5PSI1IiBmaWxsPSIjZmZmZmZmIiBvcGFjaXR5PSIwLjYiIHRyYW5zZm9ybT0icm90YXRlKDI0IDE4NCAyMTgpIi8+Cjwvc3ZnPg==","sourzestgolem":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ic3pHb2xkIiBjeD0iMzglIiBjeT0iMjQlIiByPSI3NCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmMjhjIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNDYlIiBzdG9wLWNvbG9yPSIjZjViMzI0Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2E4NjIwYyIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ic3pIZWFkIiBjeD0iNDIlIiBjeT0iMjUlIiByPSI3MiUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmN2IzIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNTAlIiBzdG9wLWNvbG9yPSIjZmZjMjMzIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2I1NmMxMCIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ic3pGaXN0IiBjeD0iNDAlIiBjeT0iMzUlIiByPSI3MCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmOWI4Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iNTUlIiBzdG9wLWNvbG9yPSIjZmZkMDNiIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2M0N2MxNCIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICA8L2RlZnM+CgogIDwhLS0gRmxvYXRpbmcgYmx1ZSB0aHVuZGVyIGNyeXN0YWxzIChmcm9tIDA5LnBuZyEpIC0tPgogIDxyZWN0IHg9IjE4IiB5PSI2NCIgd2lkdGg9IjE4IiBoZWlnaHQ9IjE4IiByeD0iNCIgZmlsbD0iIzhlZjdmZiIgc3Ryb2tlPSIjMWU1OTdhIiBzdHJva2Utd2lkdGg9IjMuMiIgdHJhbnNmb3JtPSJyb3RhdGUoLTE0IDI3IDczKSIvPgogIDxyZWN0IHg9IjIyNCIgeT0iNjIiIHdpZHRoPSIyMCIgaGVpZ2h0PSIyMCIgcng9IjQiIGZpbGw9IiM4ZWY3ZmYiIHN0cm9rZT0iIzFlNTk3YSIgc3Ryb2tlLXdpZHRoPSIzLjIiIHRyYW5zZm9ybT0icm90YXRlKDE2IDIzNCA3MikiLz4KCiAgPCEtLSBTdHVyZHkgZ29sZGVuIHN0b25lIGxlZ3MgLS0+CiAgPGcgc3Ryb2tlPSIjNGEyODA4IiBzdHJva2Utd2lkdGg9IjcuMiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+CiAgICA8cmVjdCB4PSI3NCIgeT0iMTgyIiB3aWR0aD0iNDQiIGhlaWdodD0iNTgiIHJ4PSIxOCIgZmlsbD0idXJsKCNzekdvbGQpIi8+CiAgICA8cmVjdCB4PSIxNDIiIHk9IjE4MiIgd2lkdGg9IjQ0IiBoZWlnaHQ9IjU4IiByeD0iMTgiIGZpbGw9InVybCgjc3pHb2xkKSIvPgogICAgPHBhdGggZD0iTTc0IDIxOCBMMTE4IDIxOCBMMTE2IDIzNCBDMTE0IDI0MiA3OCAyNDIgNzYgMjM0IFoiIGZpbGw9IiNjOTdkMTgiLz4KICAgIDxwYXRoIGQ9Ik0xNDIgMjE4IEwxODYgMjE4IEwxODQgMjM0IEMxODIgMjQyIDE0NiAyNDIgMTQ0IDIzNCBaIiBmaWxsPSIjYzk3ZDE4Ii8+CiAgPC9nPgoKICA8IS0tIE1hc3NpdmUgZ29sZGVuIHRvcnNvIC0tPgogIDxwYXRoIGQ9Ik02OCAxMDYgQzY4IDgyIDk0IDc0IDEzMCA3NCBDMTY2IDc0IDE5MiA4MiAxOTIgMTA2IEwxODYgMTg0IEMxODQgMjAyIDE2MiAyMTAgMTMwIDIxMCBDOTggMjEwIDc2IDIwMiA3NCAxODQgWiIKICAgICAgICBmaWxsPSJ1cmwoI3N6R29sZCkiIHN0cm9rZT0iIzRhMjgwOCIgc3Ryb2tlLXdpZHRoPSI3LjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8cGF0aCBkPSJNODQgMTQ2IFExMzAgMTU2IDE3NiAxNDYgTTEwMiAxMTIgTDExMiAxMjYgTTE1NiAxNTYgTDE2NiAxNzIiCiAgICAgICAgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjNzU0MTA4IiBzdHJva2Utd2lkdGg9IjQuMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjcyIi8+CiAgPHBhdGggZD0iTTg4IDEwMCBRMTMwIDg4IDE3MiAxMDAiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2ZmZjljNCIgc3Ryb2tlLXdpZHRoPSI1LjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC42NSIvPgoKICA8IS0tIEh1Z2UgYm91bGRlciBhcm1zICYgZWxlY3RyaWZpZWQgZ29sZGVuIGZpc3RzIC0tPgogIDxnIHN0cm9rZT0iIzRhMjgwOCIgc3Ryb2tlLXdpZHRoPSI3LjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPGVsbGlwc2UgY3g9IjY0IiBjeT0iMTE2IiByeD0iMjgiIHJ5PSIyNiIgZmlsbD0idXJsKCNzekdvbGQpIi8+CiAgICA8cmVjdCB4PSIyOCIgeT0iMTI4IiB3aWR0aD0iNDYiIGhlaWdodD0iNTQiIHJ4PSIyMCIgZmlsbD0idXJsKCNzekdvbGQpIiB0cmFuc2Zvcm09InJvdGF0ZSgxMCA1MSAxNTUpIi8+CiAgICA8ZWxsaXBzZSBjeD0iNTIiIGN5PSIxODYiIHJ4PSIyMyIgcnk9IjE5IiBmaWxsPSJ1cmwoI3N6RmlzdCkiLz4KICAgIDxlbGxpcHNlIGN4PSIxOTYiIGN5PSIxMTYiIHJ4PSIyOCIgcnk9IjI2IiBmaWxsPSJ1cmwoI3N6R29sZCkiLz4KICAgIDxyZWN0IHg9IjE4NiIgeT0iMTI4IiB3aWR0aD0iNDYiIGhlaWdodD0iNTQiIHJ4PSIyMCIgZmlsbD0idXJsKCNzekdvbGQpIiB0cmFuc2Zvcm09InJvdGF0ZSgtMTAgMjA5IDE1NSkiLz4KICAgIDxlbGxpcHNlIGN4PSIyMDgiIGN5PSIxODYiIHJ4PSIyMyIgcnk9IjE5IiBmaWxsPSJ1cmwoI3N6RmlzdCkiLz4KICA8L2c+CgogIDwhLS0gQ3JhY2tsaW5nIGdvbGRlbi13aGl0ZSBlbGVjdHJpYyBsaWdodG5pbmcgYm9sdHMgYXJvdW5kIEJPVEggZmlzdHMgKGZyb20gMDkucG5nISkgLS0+CiAgPGcgZmlsbD0ibm9uZSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxwYXRoIGQ9Ik0yMiAxNDYgTDEyIDE2NiBMMjggMTcyIEwxOCAxOTYgTDQyIDE5NCBMNTYgMjEwIEw3NiAxOTIiIHN0cm9rZT0iI2ZmZTYzYiIgc3Ryb2tlLXdpZHRoPSI2LjUiLz4KICAgIDxwYXRoIGQ9Ik0yMiAxNDYgTDEyIDE2NiBMMjggMTcyIEwxOCAxOTYgTDQyIDE5NCBMNTYgMjEwIEw3NiAxOTIiIHN0cm9rZT0iI2ZmZmZmZiIgc3Ryb2tlLXdpZHRoPSIyLjYiLz4KICAgIDxwYXRoIGQ9Ik0yMzggMTQ2IEwyNDggMTY2IEwyMzIgMTcyIEwyNDIgMTk2IEwyMTggMTk0IEwyMDQgMjEwIEwxODQgMTkyIiBzdHJva2U9IiNmZmU2M2IiIHN0cm9rZS13aWR0aD0iNi41Ii8+CiAgICA8cGF0aCBkPSJNMjM4IDE0NiBMMjQ4IDE2NiBMMjMyIDE3MiBMMjQyIDE5NiBMMjE4IDE5NCBMMjA0IDIxMCBMMTg0IDE5MiIgc3Ryb2tlPSIjZmZmZmZmIiBzdHJva2Utd2lkdGg9IjIuNiIvPgogIDwvZz4KCiAgPCEtLSBSb3VuZGVkIGdvbGRlbiBHb2xlbSBoZWFkIC0tPgogIDxyZWN0IHg9Ijg2IiB5PSIyNCIgd2lkdGg9Ijg4IiBoZWlnaHQ9Ijc2IiByeD0iMzQiIGZpbGw9InVybCgjc3pIZWFkKSIgc3Ryb2tlPSIjNGEyODA4IiBzdHJva2Utd2lkdGg9IjcuOCIvPgogIDxlbGxpcHNlIGN4PSIxMTQiIGN5PSIzOSIgcng9IjE0IiByeT0iNi41IiBmaWxsPSIjZmZmZmZmIiBvcGFjaXR5PSIwLjY1IiB0cmFuc2Zvcm09InJvdGF0ZSgtMTQgMTE0IDM5KSIvPgogIDxnPgogICAgPHBhdGggZD0iTTk4IDU4IEwxMjQgNjYgQzEyMCA3OCAxMDIgNzggOTggNTggWiIgZmlsbD0iI2ZmZmZiOCIgc3Ryb2tlPSIjNGEyODA4IiBzdHJva2Utd2lkdGg9IjQuOCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogICAgPHBhdGggZD0iTTE2MiA1OCBMMTM2IDY2IEMxNDAgNzggMTU4IDc4IDE2MiA1OCBaIiBmaWxsPSIjZmZmZmI4IiBzdHJva2U9IiM0YTI4MDgiIHN0cm9rZS13aWR0aD0iNC44IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPC9nPgogIDxwYXRoIGQ9Ik0xMTAgODYgUTEzMCA4MiAxNTAgODYiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzRhMjgwOCIgc3Ryb2tlLXdpZHRoPSI1LjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgo8L3N2Zz4=","almondeagle":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0iYWVCcm93biIgY3g9IjQ0JSIgY3k9IjI4JSIgcj0iNzIlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2M5ODg1YiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjUyJSIgc3RvcC1jb2xvcj0iIzhmNTEyZCIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiM1NzJjMTQiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgICA8cmFkaWFsR3JhZGllbnQgaWQ9ImFlQ3JlYW0iIGN4PSI1MCUiIGN5PSIzNSUiIHI9IjY4JSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmZlZjIiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI2OCUiIHN0b3AtY29sb3I9IiNmZmViYzIiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjZTNiZTg0Ii8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPGxpbmVhckdyYWRpZW50IGlkPSJhZUJlYWsiIHgxPSIwJSIgeTE9IjAlIiB4Mj0iMTAwJSIgeTI9IjEwMCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZlMjcwIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNjUlIiBzdG9wLWNvbG9yPSIjZTg5YTI1Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzllNTIxMCIvPgogICAgPC9saW5lYXJHcmFkaWVudD4KICA8L2RlZnM+CgogIDwhLS0gQ2xlYW4gc29saWQgc3ByZWFkIHNwaWt5IGJhdHRsZSBoYXdrIHdpbmdzIC0tPgogIDxnIHN0cm9rZT0iIzNkMWQwYyIgc3Ryb2tlLXdpZHRoPSI3LjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiIGZpbGw9InVybCgjYWVCcm93bikiPgogICAgPHBhdGggZD0iTTg0IDEyOCBDNTggMTAyIDM2IDc0IDIyIDYwIEMyMCA3OCAyOCA5MiA0MCAxMDAgTDE4IDEwNiBDMjQgMTIwIDM0IDEyNiA0NiAxMzAgTDI2IDE0NCBDNDAgMTU2IDYyIDE1OCA4NCAxNTYgWiIvPgogICAgPHBhdGggZD0iTTE3NiAxMjggQzIwMiAxMDIgMjI0IDc0IDIzOCA2MCBDMjQwIDc4IDIzMiA5MiAyMjAgMTAwIEwyNDIgMTA2IEMyMzYgMTIwIDIyNiAxMjYgMjE0IDEzMCBMMjM0IDE0NCBDMjIwIDE1NiAxOTggMTU4IDE3NiAxNTYgWiIvPgogIDwvZz4KICA8IS0tIENyaXNwIGFsbW9uZC1nb2xkIHdpbmcgZmVhdGhlciBoaWdobGlnaHRzIC0tPgogIDxwYXRoIGQ9Ik00MCA4NCBRNTYgOTggNzIgMTIyIE0yMjAgODQgUTIwNCA5OCAxODggMTIyIiBmaWxsPSJub25lIiBzdHJva2U9IiNmNWQyOWMiIHN0cm9rZS13aWR0aD0iNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjY1Ii8+CgogIDwhLS0gU2hhcnAgZ29sZGVuIGVhZ2xlIHRhbG9ucyAtLT4KICA8ZyBzdHJva2U9IiMzZDFkMGMiIHN0cm9rZS13aWR0aD0iNS44IiBzdHJva2UtbGluZWpvaW49InJvdW5kIiBmaWxsPSJ1cmwoI2FlQmVhaykiPgogICAgPHBhdGggZD0iTTk2IDIwNiBMODIgMjMyIEw5NiAyMjYgTDEwMiAyMzggTDEwOCAyMjQgTDExOCAyMzAgTDExMCAyMDYgWiIvPgogICAgPHBhdGggZD0iTTE2NCAyMDYgTDE3OCAyMzIgTDE2NCAyMjYgTDE1OCAyMzggTDE1MiAyMjQgTDE0MiAyMzAgTDE1MCAyMDYgWiIvPgogIDwvZz4KCiAgPCEtLSBQbHVtcCBhcm1vcmVkIGFsbW9uZC1icm93biBlYWdsZSBib2R5IC0tPgogIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSIxNTQiIHJ4PSI1OCIgcnk9IjYwIiBmaWxsPSJ1cmwoI2FlQnJvd24pIiBzdHJva2U9IiMzZDFkMGMiIHN0cm9rZS13aWR0aD0iNy41Ii8+CiAgPCEtLSBGbHVmZnkgY3JlYW0gYmVsbHkgd2l0aCB0b2FzdGVkLWFsbW9uZCBWLWNvbGxhciBjaGV2cm9uIC0tPgogIDxwYXRoIGQ9Ik04NCAxNTggQzg0IDEyOCAxMDQgMTE4IDEzMCAxMTggQzE1NiAxMTggMTc2IDEyOCAxNzYgMTU4IEMxNzYgMTk2IDE1NiAyMTAgMTMwIDIxMCBDMTA0IDIxMCA4NCAxOTYgODQgMTU4IFoiCiAgICAgICAgZmlsbD0idXJsKCNhZUNyZWFtKSIvPgogIDxwYXRoIGQ9Ik05OCAxMzQgTDEzMCAxNTYgTDE2MiAxMzQgTDE0OCAxMjQgTDEzMCAxMzggTDExMiAxMjQgWiIgZmlsbD0iI2M5NmUzMiIgc3Ryb2tlPSIjM2QxZDBjIiBzdHJva2Utd2lkdGg9IjQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KCiAgPCEtLSBTcGlreSBmZWF0aGVyZWQgZWFnbGUgaGVhZCAtLT4KICA8cGF0aCBkPSJNNzQgOTYgQzcwIDU4IDk2IDM2IDEzMCAzNiBMMTIyIDI0IEwxMzggMzQgTDE1MiAyNCBMMTQ4IDM4IEMxNzQgNDYgMTkwIDY4IDE4NiA5NgogICAgICAgICAgIEwxOTYgMTA2IEwxODAgMTE2IEMxNzIgMTMyIDE1NCAxMzggMTMwIDEzOCBDMTA2IDEzOCA4OCAxMzIgODAgMTE2IEw2NCAxMDYgWiIKICAgICAgICBmaWxsPSJ1cmwoI2FlQnJvd24pIiBzdHJva2U9IiMzZDFkMGMiIHN0cm9rZS13aWR0aD0iNy41IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPHBhdGggZD0iTTg0IDEwNCBRMTMwIDk0IDE3NiAxMDQgUTE2OCAxMzQgMTMwIDEzNCBROTIgMTM0IDg0IDEwNCBaIiBmaWxsPSIjZjBkNWIwIi8+CiAgPHBhdGggZD0iTTc4IDk2IEw5NCAxMDIgTDg2IDExMiBaIE0xODIgOTYgTDE2NiAxMDIgTDE3NCAxMTIgWiIgZmlsbD0iIzNkMWQwYyIvPgoKICA8IS0tIEZpZXJjZSBnb2xkZW4gYW1iZXIgaGF3ayBleWVzIC0tPgogIDxnPgogICAgPGVsbGlwc2UgY3g9IjEwMSIgY3k9Ijg4IiByeD0iMTMiIHJ5PSIxMiIgZmlsbD0iI2ZmYzMxMiIgc3Ryb2tlPSIjM2QxZDBjIiBzdHJva2Utd2lkdGg9IjQuOCIvPgogICAgPGNpcmNsZSBjeD0iMTAzIiBjeT0iODgiIHI9IjYuNSIgZmlsbD0iIzJiMTIwNiIvPgogICAgPGNpcmNsZSBjeD0iOTkiIGN5PSI4NCIgcj0iMy40IiBmaWxsPSIjZmZmZmZmIi8+CiAgICA8ZWxsaXBzZSBjeD0iMTU5IiBjeT0iODgiIHJ4PSIxMyIgcnk9IjEyIiBmaWxsPSIjZmZjMzEyIiBzdHJva2U9IiMzZDFkMGMiIHN0cm9rZS13aWR0aD0iNC44Ii8+CiAgICA8Y2lyY2xlIGN4PSIxNTciIGN5PSI4OCIgcj0iNi41IiBmaWxsPSIjMmIxMjA2Ii8+CiAgICA8Y2lyY2xlIGN4PSIxNTMiIGN5PSI4NCIgcj0iMy40IiBmaWxsPSIjZmZmZmZmIi8+CiAgICA8cGF0aCBkPSJNODQgNzQgTDExNiA4NCIgc3Ryb2tlPSIjM2QxZDBjIiBzdHJva2Utd2lkdGg9IjYuOCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgICA8cGF0aCBkPSJNMTc2IDc0IEwxNDQgODQiIHN0cm9rZT0iIzNkMWQwYyIgc3Ryb2tlLXdpZHRoPSI2LjgiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogIDwvZz4KCiAgPCEtLSBCb2xkIGhvb2tlZCBnb2xkZW4gZWFnbGUgYmVhayAtLT4KICA8cGF0aCBkPSJNMTE0IDk2IFExMzAgODYgMTQ2IDk2IEwxMzQgMTI0IFExMzAgMTI4IDEyNiAxMjQgWiIKICAgICAgICBmaWxsPSJ1cmwoI2FlQmVhaykiIHN0cm9rZT0iIzNkMWQwYyIgc3Ryb2tlLXdpZHRoPSI1LjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8cGF0aCBkPSJNMTIyIDk4IFExMzAgOTMgMTM4IDk4IiBmaWxsPSJub25lIiBzdHJva2U9IiNmZmY3YjgiIHN0cm9rZS13aWR0aD0iMy41IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KPC9zdmc+","namonkey":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ibm1HcmVlbiIgY3g9IjQyJSIgY3k9IjI4JSIgcj0iNzIlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iIzhjZjU3YSIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjUwJSIgc3RvcC1jb2xvcj0iIzJlYzQ0ZCIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiMxNDdhMmIiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgICA8cmFkaWFsR3JhZGllbnQgaWQ9Im5tRmFjZSIgY3g9IjUwJSIgY3k9IjM1JSIgcj0iNjglIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2ZmZjhkYyIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjcyJSIgc3RvcC1jb2xvcj0iI2Y1ZGY5YyIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNkNGIzNjYiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgPC9kZWZzPgoKICA8IS0tIEN1cmxlZCB2aW5lLWxpa2UgZ3JlZW4gbW9ua2V5IHRhaWwgd2l0aCBsZWFmIHRpcCBvbiByaWdodCEgLS0+CiAgPHBhdGggZD0iTTE3MiAxODYgQzIxNCAxODQgMjM4IDE1MCAyMjYgMTE0IEMyMTggOTAgMTk0IDg2IDE5NiAxMDYiCiAgICAgICAgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjMjQ0YTE2IiBzdHJva2Utd2lkdGg9IjE4IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8cGF0aCBkPSJNMTcyIDE4NiBDMjE0IDE4NCAyMzggMTUwIDIyNiAxMTQgQzIxOCA5MCAxOTQgODYgMTk2IDEwNiIKICAgICAgICBmaWxsPSJub25lIiBzdHJva2U9IiMzMmM5NTIiIHN0cm9rZS13aWR0aD0iOSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgPCEtLSBMZWFmIHRhaWwgdGlwIC0tPgogIDxwYXRoIGQ9Ik0xOTYgMTA2IEMxNzggOTAgMTg0IDY0IDIwNiA2NCBDMjE2IDgyIDIxMiA5OCAxOTYgMTA2IFoiCiAgICAgICAgZmlsbD0iIzdlZjU2OSIgc3Ryb2tlPSIjMjQ0YTE2IiBzdHJva2Utd2lkdGg9IjUuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgoKICA8IS0tIEJpZyByb3VuZCBtb25rZXkgZWFycyAtLT4KICA8ZyBzdHJva2U9IiMyNDRhMTYiIHN0cm9rZS13aWR0aD0iNyIgZmlsbD0idXJsKCNubUdyZWVuKSI+CiAgICA8Y2lyY2xlIGN4PSI2MiIgY3k9Ijk2IiByPSIyNCIvPgogICAgPGNpcmNsZSBjeD0iNjUiIGN5PSI5NiIgcj0iMTMiIGZpbGw9IiNmNWRmOWMiIHN0cm9rZT0ibm9uZSIvPgogICAgPGNpcmNsZSBjeD0iMTk4IiBjeT0iOTYiIHI9IjI0Ii8+CiAgICA8Y2lyY2xlIGN4PSIxOTUiIGN5PSI5NiIgcj0iMTMiIGZpbGw9IiNmNWRmOWMiIHN0cm9rZT0ibm9uZSIvPgogIDwvZz4KCiAgPCEtLSBNb25rZXkgZmVldCAtLT4KICA8ZWxsaXBzZSBjeD0iOTIiIGN5PSIyMTgiIHJ4PSIyMiIgcnk9IjEyIiBmaWxsPSIjZjVkZjljIiBzdHJva2U9IiMyNDRhMTYiIHN0cm9rZS13aWR0aD0iNi4yIiB0cmFuc2Zvcm09InJvdGF0ZSgtMTAgOTIgMjE4KSIvPgogIDxlbGxpcHNlIGN4PSIxNjgiIGN5PSIyMTgiIHJ4PSIyMiIgcnk9IjEyIiBmaWxsPSIjZjVkZjljIiBzdHJva2U9IiMyNDRhMTYiIHN0cm9rZS13aWR0aD0iNi4yIiB0cmFuc2Zvcm09InJvdGF0ZSgxMCAxNjggMjE4KSIvPgoKICA8IS0tIENodWJieSBhZ2lsZSBncmVlbiBtb25rZXkgYm9keSAtLT4KICA8ZWxsaXBzZSBjeD0iMTMwIiBjeT0iMTcyIiByeD0iNTIiIHJ5PSI0OCIgZmlsbD0idXJsKCNubUdyZWVuKSIgc3Ryb2tlPSIjMjQ0YTE2IiBzdHJva2Utd2lkdGg9IjcuNSIvPgogIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSIxNzgiIHJ4PSIzNCIgcnk9IjMwIiBmaWxsPSJ1cmwoI25tRmFjZSkiLz4KCiAgPCEtLSBEeW5hbWljIGJhdHRsZSBtb25rZXkgYXJtcyAob25lIHJhaXNlZCBoaWdoISkgLS0+CiAgPGcgc3Ryb2tlPSIjMjQ0YTE2IiBzdHJva2Utd2lkdGg9IjYuNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxwYXRoIGQ9Ik04NCAxNTYgQzUyIDE0NiAzOCAxMjIgNTAgMTA4IiBmaWxsPSJub25lIiBzdHJva2Utd2lkdGg9IjE4Ii8+CiAgICA8cGF0aCBkPSJNODQgMTU2IEM1MiAxNDYgMzggMTIyIDUwIDEwOCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjMmVjNDRkIiBzdHJva2Utd2lkdGg9IjkiLz4KICAgIDxjaXJjbGUgY3g9IjQ4IiBjeT0iMTA4IiByPSIxMyIgZmlsbD0iI2Y1ZGY5YyIvPgogICAgPHBhdGggZD0iTTE3NiAxNTYgQzIwMiAxNjIgMjA0IDE4NiAxODQgMTkwIiBmaWxsPSJub25lIiBzdHJva2Utd2lkdGg9IjE4Ii8+CiAgICA8cGF0aCBkPSJNMTc2IDE1NiBDMjAyIDE2MiAyMDQgMTg2IDE4NCAxOTAiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzJlYzQ0ZCIgc3Ryb2tlLXdpZHRoPSI5Ii8+CiAgICA8Y2lyY2xlIGN4PSIxODIiIGN5PSIxODgiIHI9IjEzIiBmaWxsPSIjZjVkZjljIi8+CiAgPC9nPgoKICA8IS0tIExlYWZ5IHNwcm91dCBjcmVzdCBhdG9wIGhlYWQgLS0+CiAgPHBhdGggZD0iTTEzMCA0NiBDMTEyIDI0IDEyMiAxMCAxMzQgMjAgQzE0MiA4IDE1OCAxOCAxNDQgNDYgWiIKICAgICAgICBmaWxsPSIjYTNmZjdhIiBzdHJva2U9IiMyNDRhMTYiIHN0cm9rZS13aWR0aD0iNiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgoKICA8IS0tIFJvdW5kIGdyZWVuIG1vbmtleSBoZWFkIC0tPgogIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSI5NiIgcng9IjU4IiByeT0iNTAiIGZpbGw9InVybCgjbm1HcmVlbikiIHN0cm9rZT0iIzI0NGExNiIgc3Ryb2tlLXdpZHRoPSI3LjUiLz4KICA8IS0tIEhlYXJ0LXNoYXBlZCBjcmVhbSBtb25rZXkgZmFjZSBtYXNrIC0tPgogIDxwYXRoIGQ9Ik04NCA5NiBDODQgNjggMTEyIDY2IDEzMCA4MiBDMTQ4IDY2IDE3NiA2OCAxNzYgOTYgQzE3NiAxMjYgMTU2IDE0MCAxMzAgMTQwIEMxMDQgMTQwIDg0IDEyNiA4NCA5NiBaIgogICAgICAgIGZpbGw9InVybCgjbm1GYWNlKSIvPgoKICA8IS0tIE1pc2NoaWV2b3VzIGJyaWdodCBSUEcgbW9uc3RlciBleWVzICsgYW5nbGVkIGV5ZWJyb3dzIC0tPgogIDxnPgogICAgPGVsbGlwc2UgY3g9IjEwNiIgY3k9Ijk0IiByeD0iMTEiIHJ5PSIxMyIgZmlsbD0iIzJlMTgwYyIvPgogICAgPGVsbGlwc2UgY3g9IjEwMyIgY3k9Ijg5IiByeD0iNC4yIiByeT0iNSIgZmlsbD0iI2ZmZmZmZiIvPgogICAgPGNpcmNsZSBjeD0iMTA5IiBjeT0iOTkiIHI9IjIuMiIgZmlsbD0iI2EzZmY3YSIvPgogICAgPGVsbGlwc2UgY3g9IjE1NCIgY3k9Ijk0IiByeD0iMTEiIHJ5PSIxMyIgZmlsbD0iIzJlMTgwYyIvPgogICAgPGVsbGlwc2UgY3g9IjE1MSIgY3k9Ijg5IiByeD0iNC4yIiByeT0iNSIgZmlsbD0iI2ZmZmZmZiIvPgogICAgPGNpcmNsZSBjeD0iMTU3IiBjeT0iOTkiIHI9IjIuMiIgZmlsbD0iI2EzZmY3YSIvPgogICAgPHBhdGggZD0iTTkwIDgwIEwxMTggODkiIHN0cm9rZT0iIzI0NGExNiIgc3Ryb2tlLXdpZHRoPSI2LjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogICAgPHBhdGggZD0iTTE3MCA4MCBMMTQyIDg5IiBzdHJva2U9IiMyNDRhMTYiIHN0cm9rZS13aWR0aD0iNi41IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8L2c+CiAgPCEtLSBDaGVla3kgYmx1c2ggKyBmYW5nZWQgZ3JpbiAtLT4KICA8ZWxsaXBzZSBjeD0iOTAiIGN5PSIxMTAiIHJ4PSI5IiByeT0iNSIgZmlsbD0iI2ZmN2E3YSIgb3BhY2l0eT0iMC41Ii8+CiAgPGVsbGlwc2UgY3g9IjE3MCIgY3k9IjExMCIgcng9IjkiIHJ5PSI1IiBmaWxsPSIjZmY3YTdhIiBvcGFjaXR5PSIwLjUiLz4KICA8Y2lyY2xlIGN4PSIxMjUiIGN5PSIxMDciIHI9IjIuNSIgZmlsbD0iIzRhMjYxMiIvPgogIDxjaXJjbGUgY3g9IjEzNSIgY3k9IjEwNyIgcj0iMi41IiBmaWxsPSIjNGEyNjEyIi8+CiAgPHBhdGggZD0iTTEwOCAxMTYgUTEzMCAxMzggMTUyIDExNiBaIiBmaWxsPSIjYzkzNjQ4IiBzdHJva2U9IiMyNDRhMTYiIHN0cm9rZS13aWR0aD0iNC4yIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPHBvbHlnb24gcG9pbnRzPSIxMTUsMTE3IDEyMCwxMjYgMTI1LDExNyIgZmlsbD0iI2ZmZmZmZiIgc3Ryb2tlPSIjMjQ0YTE2IiBzdHJva2Utd2lkdGg9IjIuMiIvPgogIDxwb2x5Z29uIHBvaW50cz0iMTM1LDExNyAxNDAsMTI2IDE0NSwxMTciIGZpbGw9IiNmZmZmZmYiIHN0cm9rZT0iIzI0NGExNiIgc3Ryb2tlLXdpZHRoPSIyLjIiLz4KPC9zdmc+","savorynutsgolem":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ic25Cb2R5IiBjeD0iMzglIiBjeT0iMjQlIiByPSI3NCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZjJjODZiIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNDUlIiBzdG9wLWNvbG9yPSIjYThjYzM1Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzRlN2QxOSIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ic25IZWFkIiBjeD0iNDIlIiBjeT0iMjQlIiByPSI3MiUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZkOTdkIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNTIlIiBzdG9wLWNvbG9yPSIjYjZkNjNjIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzVjOGExYyIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0ic25GbGFtZSIgeDE9IjUwJSIgeTE9IjEwMCUiIHgyPSI1MCUiIHkyPSIwJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmZmZmYiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIzOCUiIHN0b3AtY29sb3I9IiNkNGZmNjYiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI3OCUiIHN0b3AtY29sb3I9IiM0Y2U2MmUiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMTk5ZTI2Ii8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogICAgPHJhZGlhbEdyYWRpZW50IGlkPSJzbkZpc3QiIGN4PSI0MCUiIGN5PSIzNSUiIHI9IjcwJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNiNWYyNzkiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI2NSUiIHN0b3AtY29sb3I9IiM2OGI4MzIiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMzU2ZTE4Ii8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogIDwvZGVmcz4KCiAgPCEtLSBCbGF6aW5nIG5lb24tZ3JlZW4gbmF0dXJlIGZsYW1lcyByaXNpbmcgYmVoaW5kIEJPVEggYXJtcyAoZnJvbSAxNC5wbmchKSAtLT4KICA8cGF0aCBkPSJNMzQgMTY2IEM4IDE0NCAxMCAxMDYgMzIgOTAgQzI4IDExMCA0MiAxMTQgNDQgOTYgQzU4IDExNiA1OCAxNDggNDYgMTcwIFoiCiAgICAgICAgZmlsbD0idXJsKCNzbkZsYW1lKSIgc3Ryb2tlPSIjMWI1OTE2IiBzdHJva2Utd2lkdGg9IjQuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik0yMjYgMTY2IEMyNTIgMTQ0IDI1MCAxMDYgMjI4IDkwIEMyMzIgMTEwIDIxOCAxMTQgMjE2IDk2IEMyMDIgMTE2IDIwMiAxNDggMjE0IDE3MCBaIgogICAgICAgIGZpbGw9InVybCgjc25GbGFtZSkiIHN0cm9rZT0iIzFiNTkxNiIgc3Ryb2tlLXdpZHRoPSI0LjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KCiAgPCEtLSBTdHVyZHkgbnV0dHktZ3JlZW4gc3RvbmUgbGVncyAtLT4KICA8ZyBzdHJva2U9IiMyOTQwMTAiIHN0cm9rZS13aWR0aD0iNy4yIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxyZWN0IHg9Ijc0IiB5PSIxODIiIHdpZHRoPSI0NCIgaGVpZ2h0PSI1OCIgcng9IjE4IiBmaWxsPSJ1cmwoI3NuQm9keSkiLz4KICAgIDxyZWN0IHg9IjE0MiIgeT0iMTgyIiB3aWR0aD0iNDQiIGhlaWdodD0iNTgiIHJ4PSIxOCIgZmlsbD0idXJsKCNzbkJvZHkpIi8+CiAgICA8cGF0aCBkPSJNNzQgMjE4IEwxMTggMjE4IEwxMTYgMjM0IEMxMTQgMjQyIDc4IDI0MiA3NiAyMzQgWiIgZmlsbD0idXJsKCNzbkZpc3QpIi8+CiAgICA8cGF0aCBkPSJNMTQyIDIxOCBMMTg2IDIxOCBMMTg0IDIzNCBDMTgyIDI0MiAxNDYgMjQyIDE0NCAyMzQgWiIgZmlsbD0idXJsKCNzbkZpc3QpIi8+CiAgPC9nPgoKICA8IS0tIFdpZGUgYm91bGRlciB0b3JzbyAtLT4KICA8cGF0aCBkPSJNNjggMTA2IEM2OCA4MiA5NCA3NCAxMzAgNzQgQzE2NiA3NCAxOTIgODIgMTkyIDEwNiBMMTg2IDE4NCBDMTg0IDIwMiAxNjIgMjEwIDEzMCAyMTAgQzk4IDIxMCA3NiAyMDIgNzQgMTg0IFoiCiAgICAgICAgZmlsbD0idXJsKCNzbkJvZHkpIiBzdHJva2U9IiMyOTQwMTAiIHN0cm9rZS13aWR0aD0iNy44IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPHBhdGggZD0iTTg0IDE0NiBRMTMwIDE1NiAxNzYgMTQ2IE0xMDIgMTEyIEwxMTQgMTI2IE0xNTYgMTU2IEwxNjYgMTcyIgogICAgICAgIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzNlNWUxNCIgc3Ryb2tlLXdpZHRoPSI0LjIiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC43MiIvPgoKICA8IS0tIEh1Z2UgcGlzdGFjaGlvIGJvdWxkZXIgYXJtcyAmIGZpc3RzIC0tPgogIDxnIHN0cm9rZT0iIzI5NDAxMCIgc3Ryb2tlLXdpZHRoPSI3LjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPGVsbGlwc2UgY3g9IjY0IiBjeT0iMTE2IiByeD0iMjgiIHJ5PSIyNiIgZmlsbD0idXJsKCNzbkJvZHkpIi8+CiAgICA8cmVjdCB4PSIyOCIgeT0iMTI4IiB3aWR0aD0iNDYiIGhlaWdodD0iNTQiIHJ4PSIyMCIgZmlsbD0idXJsKCNzbkJvZHkpIiB0cmFuc2Zvcm09InJvdGF0ZSgxMCA1MSAxNTUpIi8+CiAgICA8ZWxsaXBzZSBjeD0iNTIiIGN5PSIxODYiIHJ4PSIyMyIgcnk9IjE5IiBmaWxsPSJ1cmwoI3NuRmlzdCkiLz4KICAgIDxlbGxpcHNlIGN4PSIxOTYiIGN5PSIxMTYiIHJ4PSIyOCIgcnk9IjI2IiBmaWxsPSJ1cmwoI3NuQm9keSkiLz4KICAgIDxyZWN0IHg9IjE4NiIgeT0iMTI4IiB3aWR0aD0iNDYiIGhlaWdodD0iNTQiIHJ4PSIyMCIgZmlsbD0idXJsKCNzbkJvZHkpIiB0cmFuc2Zvcm09InJvdGF0ZSgtMTAgMjA5IDE1NSkiLz4KICAgIDxlbGxpcHNlIGN4PSIyMDgiIGN5PSIxODYiIHJ4PSIyMyIgcnk9IjE5IiBmaWxsPSJ1cmwoI3NuRmlzdCkiLz4KICA8L2c+CgogIDwhLS0gTmVvbiBlbWVyYWxkIGZpcmUgY3VmZnMgd3JhcHBpbmcgQk9USCBmaXN0cyEgLS0+CiAgPHBhdGggZD0iTTIyIDE1NCBDMTQgMTc2IDMyIDE5OCA2MiAxOTIgQzc0IDE4OCA3OCAxNzIgNjggMTY0IEM2MiAxNzggNDQgMTgwIDM2IDE2OCBaIgogICAgICAgIGZpbGw9InVybCgjc25GbGFtZSkiIHN0cm9rZT0iIzFiNTkxNiIgc3Ryb2tlLXdpZHRoPSI0LjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8cGF0aCBkPSJNMjM4IDE1NCBDMjQ2IDE3NiAyMjggMTk4IDE5OCAxOTIgQzE4NiAxODggMTgyIDE3MiAxOTIgMTY0IEMxOTggMTc4IDIxNiAxODAgMjI0IDE2OCBaIgogICAgICAgIGZpbGw9InVybCgjc25GbGFtZSkiIHN0cm9rZT0iIzFiNTkxNiIgc3Ryb2tlLXdpZHRoPSI0LjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KCiAgPCEtLSBSb3VuZGVkIEdvbGVtIGhlYWQgLS0+CiAgPHJlY3QgeD0iODYiIHk9IjI0IiB3aWR0aD0iODgiIGhlaWdodD0iNzYiIHJ4PSIzNCIgZmlsbD0idXJsKCNzbkhlYWQpIiBzdHJva2U9IiMyOTQwMTAiIHN0cm9rZS13aWR0aD0iNy44Ii8+CiAgPGVsbGlwc2UgY3g9IjExNCIgY3k9IjM5IiByeD0iMTQiIHJ5PSI2LjUiIGZpbGw9IiNmZmY5ZDYiIG9wYWNpdHk9IjAuNiIgdHJhbnNmb3JtPSJyb3RhdGUoLTE0IDExNCAzOSkiLz4KICA8Zz4KICAgIDxwYXRoIGQ9Ik05OCA1OCBMMTI0IDY2IEMxMjAgNzggMTAyIDc4IDk4IDU4IFoiIGZpbGw9IiNmZmZmYmQiIHN0cm9rZT0iIzI5NDAxMCIgc3Ryb2tlLXdpZHRoPSI0LjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICAgIDxwYXRoIGQ9Ik0xNjIgNTggTDEzNiA2NiBDMTQwIDc4IDE1OCA3OCAxNjIgNTggWiIgZmlsbD0iI2ZmZmZiZCIgc3Ryb2tlPSIjMjk0MDEwIiBzdHJva2Utd2lkdGg9IjQuOCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDwvZz4KICA8cGF0aCBkPSJNMTEwIDg2IFExMzAgODIgMTUwIDg2IiBmaWxsPSJub25lIiBzdHJva2U9IiMyOTQwMTAiIHN0cm9rZS13aWR0aD0iNS41IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KPC9zdmc+","blumonkey":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0iYm1CbHVlIiBjeD0iNDIlIiBjeT0iMjglIiByPSI3MiUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjODdlNWZmIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNTAlIiBzdG9wLWNvbG9yPSIjMjg5NGYwIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzEyNGU5ZSIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0iYm1GYWNlIiBjeD0iNTAlIiBjeT0iMzUlIiByPSI2OCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmZmZmIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNzIlIiBzdG9wLWNvbG9yPSIjZDZmNGZmIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzk5ZDRmNSIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICA8L2RlZnM+CgogIDwhLS0gQ3VybGVkIG9jZWFuLWJsdWUgbW9ua2V5IHRhaWwgd2l0aCB3YXRlci1kcm9wbGV0IHNwbGFzaCB0aXAgb24gbGVmdCEgLS0+CiAgPHBhdGggZD0iTTg4IDE4NiBDNDYgMTg0IDIyIDE1MCAzNCAxMTQgQzQyIDkwIDY2IDg2IDY0IDEwNiIKICAgICAgICBmaWxsPSJub25lIiBzdHJva2U9IiMxMzJlNWMiIHN0cm9rZS13aWR0aD0iMTgiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik04OCAxODYgQzQ2IDE4NCAyMiAxNTAgMzQgMTE0IEM0MiA5MCA2NiA4NiA2NCAxMDYiCiAgICAgICAgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjM2FhNGZmIiBzdHJva2Utd2lkdGg9IjkiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogIDwhLS0gV2F0ZXIgZHJvcGxldCB0YWlsIHRpcCAtLT4KICA8cGF0aCBkPSJNNjQgMTA2IEM4MiA5MiA3OCA2NiA1NiA2NCBDNDQgODIgNDggOTggNjQgMTA2IFoiCiAgICAgICAgZmlsbD0iIzk5ZjBmZiIgc3Ryb2tlPSIjMTMyZTVjIiBzdHJva2Utd2lkdGg9IjUuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgoKICA8IS0tIEJpZyByb3VuZCBtb25rZXkgZWFycyAtLT4KICA8ZyBzdHJva2U9IiMxMzJlNWMiIHN0cm9rZS13aWR0aD0iNyIgZmlsbD0idXJsKCNibUJsdWUpIj4KICAgIDxjaXJjbGUgY3g9IjYyIiBjeT0iOTYiIHI9IjI0Ii8+CiAgICA8Y2lyY2xlIGN4PSI2NSIgY3k9Ijk2IiByPSIxMyIgZmlsbD0iI2Q2ZjRmZiIgc3Ryb2tlPSJub25lIi8+CiAgICA8Y2lyY2xlIGN4PSIxOTgiIGN5PSI5NiIgcj0iMjQiLz4KICAgIDxjaXJjbGUgY3g9IjE5NSIgY3k9Ijk2IiByPSIxMyIgZmlsbD0iI2Q2ZjRmZiIgc3Ryb2tlPSJub25lIi8+CiAgPC9nPgoKICA8IS0tIE1vbmtleSBmZWV0IC0tPgogIDxlbGxpcHNlIGN4PSI5MiIgY3k9IjIxOCIgcng9IjIyIiByeT0iMTIiIGZpbGw9IiNkNmY0ZmYiIHN0cm9rZT0iIzEzMmU1YyIgc3Ryb2tlLXdpZHRoPSI2LjIiIHRyYW5zZm9ybT0icm90YXRlKC0xMCA5MiAyMTgpIi8+CiAgPGVsbGlwc2UgY3g9IjE2OCIgY3k9IjIxOCIgcng9IjIyIiByeT0iMTIiIGZpbGw9IiNkNmY0ZmYiIHN0cm9rZT0iIzEzMmU1YyIgc3Ryb2tlLXdpZHRoPSI2LjIiIHRyYW5zZm9ybT0icm90YXRlKDEwIDE2OCAyMTgpIi8+CgogIDwhLS0gQ2h1YmJ5IGFnaWxlIGJsdWUgbW9ua2V5IGJvZHkgLS0+CiAgPGVsbGlwc2UgY3g9IjEzMCIgY3k9IjE3MiIgcng9IjUyIiByeT0iNDgiIGZpbGw9InVybCgjYm1CbHVlKSIgc3Ryb2tlPSIjMTMyZTVjIiBzdHJva2Utd2lkdGg9IjcuNSIvPgogIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSIxNzgiIHJ4PSIzNCIgcnk9IjMwIiBmaWxsPSJ1cmwoI2JtRmFjZSkiLz4KCiAgPCEtLSBEeW5hbWljIGJhdHRsZSBtb25rZXkgYXJtcyAocmlnaHQgYXJtIHJhaXNlZCBoaWdoISkgLS0+CiAgPGcgc3Ryb2tlPSIjMTMyZTVjIiBzdHJva2Utd2lkdGg9IjYuNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxwYXRoIGQ9Ik04NCAxNTYgQzU4IDE2MiA1NiAxODYgNzYgMTkwIiBmaWxsPSJub25lIiBzdHJva2Utd2lkdGg9IjE4Ii8+CiAgICA8cGF0aCBkPSJNODQgMTU2IEM1OCAxNjIgNTYgMTg2IDc2IDE5MCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjMjg5NGYwIiBzdHJva2Utd2lkdGg9IjkiLz4KICAgIDxjaXJjbGUgY3g9Ijc4IiBjeT0iMTg4IiByPSIxMyIgZmlsbD0iI2Q2ZjRmZiIvPgogICAgPHBhdGggZD0iTTE3NiAxNTYgQzIwOCAxNDYgMjIyIDEyMiAyMTAgMTA4IiBmaWxsPSJub25lIiBzdHJva2Utd2lkdGg9IjE4Ii8+CiAgICA8cGF0aCBkPSJNMTc2IDE1NiBDMjA4IDE0NiAyMjIgMTIyIDIxMCAxMDgiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzI4OTRmMCIgc3Ryb2tlLXdpZHRoPSI5Ii8+CiAgICA8Y2lyY2xlIGN4PSIyMTIiIGN5PSIxMDgiIHI9IjEzIiBmaWxsPSIjZDZmNGZmIi8+CiAgPC9nPgoKICA8IS0tIFNwbGFzaCB3YXZlIGZpbi10dWZ0IGF0b3AgaGVhZCAtLT4KICA8cGF0aCBkPSJNMTE0IDQ4IEMxMTYgMjAgMTQyIDEyIDE1NCAyOCBDMTQ0IDI2IDE0MiAzNiAxNDYgNDggWiIKICAgICAgICBmaWxsPSIjOTlmMGZmIiBzdHJva2U9IiMxMzJlNWMiIHN0cm9rZS13aWR0aD0iNiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgoKICA8IS0tIFJvdW5kIGJsdWUgbW9ua2V5IGhlYWQgLS0+CiAgPGVsbGlwc2UgY3g9IjEzMCIgY3k9Ijk2IiByeD0iNTgiIHJ5PSI1MCIgZmlsbD0idXJsKCNibUJsdWUpIiBzdHJva2U9IiMxMzJlNWMiIHN0cm9rZS13aWR0aD0iNy41Ii8+CiAgPHBhdGggZD0iTTg0IDk2IEM4NCA2OCAxMTIgNjYgMTMwIDgyIEMxNDggNjYgMTc2IDY4IDE3NiA5NiBDMTc2IDEyNiAxNTYgMTQwIDEzMCAxNDAgQzEwNCAxNDAgODQgMTI2IDg0IDk2IFoiCiAgICAgICAgZmlsbD0idXJsKCNibUZhY2UpIi8+CgogIDwhLS0gTWlzY2hpZXZvdXMgZ2xvd2luZyBleWVzIC0tPgogIDxnPgogICAgPGVsbGlwc2UgY3g9IjEwNiIgY3k9Ijk0IiByeD0iMTEiIHJ5PSIxMyIgZmlsbD0iIzEzMjM0NSIvPgogICAgPGVsbGlwc2UgY3g9IjEwMyIgY3k9Ijg5IiByeD0iNC4yIiByeT0iNSIgZmlsbD0iI2ZmZmZmZiIvPgogICAgPGNpcmNsZSBjeD0iMTA5IiBjeT0iOTkiIHI9IjIuMiIgZmlsbD0iIzgwZjdmZiIvPgogICAgPGVsbGlwc2UgY3g9IjE1NCIgY3k9Ijk0IiByeD0iMTEiIHJ5PSIxMyIgZmlsbD0iIzEzMjM0NSIvPgogICAgPGVsbGlwc2UgY3g9IjE1MSIgY3k9Ijg5IiByeD0iNC4yIiByeT0iNSIgZmlsbD0iI2ZmZmZmZiIvPgogICAgPGNpcmNsZSBjeD0iMTU3IiBjeT0iOTkiIHI9IjIuMiIgZmlsbD0iIzgwZjdmZiIvPgogICAgPHBhdGggZD0iTTkwIDgwIEwxMTggODkiIHN0cm9rZT0iIzEzMmU1YyIgc3Ryb2tlLXdpZHRoPSI2LjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogICAgPHBhdGggZD0iTTE3MCA4MCBMMTQyIDg5IiBzdHJva2U9IiMxMzJlNWMiIHN0cm9rZS13aWR0aD0iNi41IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8L2c+CiAgPGVsbGlwc2UgY3g9IjkwIiBjeT0iMTEwIiByeD0iOSIgcnk9IjUiIGZpbGw9IiNmZjdhYTgiIG9wYWNpdHk9IjAuNTIiLz4KICA8ZWxsaXBzZSBjeD0iMTcwIiBjeT0iMTEwIiByeD0iOSIgcnk9IjUiIGZpbGw9IiNmZjdhYTgiIG9wYWNpdHk9IjAuNTIiLz4KICA8Y2lyY2xlIGN4PSIxMjUiIGN5PSIxMDciIHI9IjIuNSIgZmlsbD0iIzFiM2E2ZSIvPgogIDxjaXJjbGUgY3g9IjEzNSIgY3k9IjEwNyIgcj0iMi41IiBmaWxsPSIjMWIzYTZlIi8+CiAgPHBhdGggZD0iTTEwOCAxMTYgUTEzMCAxMzggMTUyIDExNiBaIiBmaWxsPSIjZDkzODVhIiBzdHJva2U9IiMxMzJlNWMiIHN0cm9rZS13aWR0aD0iNC4yIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPHBvbHlnb24gcG9pbnRzPSIxMTYsMTE3IDEyMSwxMjYgMTI2LDExNyIgZmlsbD0iI2ZmZmZmZiIgc3Ryb2tlPSIjMTMyZTVjIiBzdHJva2Utd2lkdGg9IjIuMiIvPgo8L3N2Zz4=","sodawhale":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ic3dCb2R5IiBjeD0iNDIlIiBjeT0iMjglIiByPSI3MiUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZTNmYWZmIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNDglIiBzdG9wLWNvbG9yPSIjOTdjYWQ2Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzUzODc5YyIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ic3dCZWxseSIgY3g9IjUwJSIgY3k9IjM1JSIgcj0iNjUlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2ZmZmZmZiIvPgogICAgICA8c3RvcCBvZmZzZXQ9Ijc1JSIgc3RvcC1jb2xvcj0iI2YyZjdmNSIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNjZmUwZTMiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgICA8bGluZWFyR3JhZGllbnQgaWQ9InN3SmV0IiB4MT0iNTAlIiB5MT0iMTAwJSIgeDI9IjUwJSIgeTI9IjAlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iIzVjZThmZiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjYwJSIgc3RvcC1jb2xvcj0iI2I4ZjlmZiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNmZmZmZmYiLz4KICAgIDwvbGluZWFyR3JhZGllbnQ+CiAgPC9kZWZzPgoKICA8IS0tIEZpenp5IHNwYXJrbGluZyBzb2RhLXdhdGVyIGdleXNlciBzaG9vdGluZyBmcm9tIGJsb3dob2xlIChnaXZlcyBSUEcgbW9uc3RlciBtYWdpYyEpIC0tPgogIDxwYXRoIGQ9Ik0xMzAgOTIgQzEyNiA2MiAxMDQgNDIgODQgNDQgQzEwMiAzMCAxMjQgMzggMTMwIDU2IEMxMzYgMzggMTU4IDMwIDE3NiA0NCBDMTU2IDQyIDEzNCA2MiAxMzAgOTIgWiIKICAgICAgICBmaWxsPSJ1cmwoI3N3SmV0KSIgc3Ryb2tlPSIjMjQ1ZDc1IiBzdHJva2Utd2lkdGg9IjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8Y2lyY2xlIGN4PSI4OCIgY3k9IjI4IiByPSI3IiBmaWxsPSIjZDlmYmZmIiBzdHJva2U9IiMyNDVkNzUiIHN0cm9rZS13aWR0aD0iMyIvPgogIDxjaXJjbGUgY3g9IjE3NCIgY3k9IjI2IiByPSI2IiBmaWxsPSIjZmZmZmZmIiBzdHJva2U9IiMyNDVkNzUiIHN0cm9rZS13aWR0aD0iMi44Ii8+CgogIDwhLS0gU3dlZXBpbmcgYXJjaGVkIHdoYWxlIHRhaWwgJiBiaWcgZmx1a2UgcmlzaW5nIGJlaGluZCAoZXhhY3Qgc2lsaG91ZXR0ZSBvZiAxOC5wbmchKSAtLT4KICA8cGF0aCBkPSJNMTUwIDE0NCBDMTgwIDEyMCAyMDYgOTYgMTk2IDY2IEMxODggNTQgMTcyIDY0IDE2NiA3NiBDMTU4IDk0IDE0MCAxMDggMTIyIDEyNCBaIgogICAgICAgIGZpbGw9InVybCgjc3dCb2R5KSIgc3Ryb2tlPSIjMjQ0MjUyIiBzdHJva2Utd2lkdGg9IjcuMiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDwhLS0gV2lkZSBjdXJ2ZWQgZmx1a2UgZmlucyAtLT4KICA8cGF0aCBkPSJNMTk2IDY2IEMyMTQgNDggMjM4IDQ4IDI0MiA2NCBDMjMyIDc2IDIxMiA4MCAxOTQgNzQgQzE4MiA4OCAxNjQgOTIgMTUyIDgyIEMxNjQgNjggMTgwIDY0IDE5NiA2NiBaIgogICAgICAgIGZpbGw9InVybCgjc3dCb2R5KSIgc3Ryb2tlPSIjMjQ0MjUyIiBzdHJva2Utd2lkdGg9IjciIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KCiAgPCEtLSBTaWRlIHBhZGRsZSBmbGlwcGVycyAtLT4KICA8ZyBzdHJva2U9IiMyNDQyNTIiIHN0cm9rZS13aWR0aD0iNyIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIgZmlsbD0idXJsKCNzd0JvZHkpIj4KICAgIDxwYXRoIGQ9Ik02OCAxNzIgQzM2IDE4NCAyMiAyMDggMzIgMjIwIEM0NiAyMjYgNjggMjA4IDgyIDE5MCBaIi8+CiAgICA8cGF0aCBkPSJNMTg4IDE3MiBDMjIwIDE4NCAyMzQgMjA4IDIyNCAyMjAgQzIxMCAyMjYgMTg4IDIwOCAxNzQgMTkwIFoiLz4KICA8L2c+CgogIDwhLS0gUGx1bXAgZ2xvc3N5IGRvbHBoaW4td2hhbGUgYm9keSAtLT4KICA8ZWxsaXBzZSBjeD0iMTI4IiBjeT0iMTU2IiByeD0iNzAiIHJ5PSI2MCIgZmlsbD0idXJsKCNzd0JvZHkpIiBzdHJva2U9IiMyNDQyNTIiIHN0cm9rZS13aWR0aD0iNy41Ii8+CiAgPCEtLSBDcmVhbSBsb3dlciBjaGVlayAmIGJlbGx5IGN1cnZlIChmcm9tIDE4LnBuZyEpIC0tPgogIDxwYXRoIGQ9Ik02NCAxNjggQzc4IDE1NiAxMDIgMTU4IDEyOCAxNTggQzE1NCAxNTggMTc4IDE1NiAxOTIgMTY4IEMxODYgMTk4IDE2MiAyMTQgMTI4IDIxNCBDOTQgMjE0IDcwIDE5OCA2NCAxNjggWiIKICAgICAgICBmaWxsPSJ1cmwoI3N3QmVsbHkpIi8+CiAgPCEtLSBHbG9zc3kgZG9scGhpbiBmb3JlaGVhZCBzaGluZSAtLT4KICA8ZWxsaXBzZSBjeD0iMTEwIiBjeT0iMTE2IiByeD0iMjIiIHJ5PSI5IiBmaWxsPSIjZmZmZmZmIiBvcGFjaXR5PSIwLjY4IiB0cmFuc2Zvcm09InJvdGF0ZSgtMTQgMTEwIDExNikiLz4KCiAgPCEtLSBDdXRlIGRvbHBoaW4gc25vdXQgYmVhayAtLT4KICA8ZWxsaXBzZSBjeD0iMTI4IiBjeT0iMTY4IiByeD0iMzIiIHJ5PSIxNSIgZmlsbD0idXJsKCNzd0JvZHkpIiBzdHJva2U9IiMyNDQyNTIiIHN0cm9rZS13aWR0aD0iNiIvPgogIDxlbGxpcHNlIGN4PSIxMjAiIGN5PSIxNjQiIHJ4PSIxMCIgcnk9IjQuNSIgZmlsbD0iI2ZmZmZmZiIgb3BhY2l0eT0iMC42Ii8+CgogIDwhLS0gQ2hlZWt5IGNvbmZpZGVudCBSUEcgbW9uc3RlciBleWVzICYgZ3JpbiAtLT4KICA8Zz4KICAgIDxlbGxpcHNlIGN4PSI4NiIgY3k9IjE1NiIgcng9IjExLjUiIHJ5PSIxMy41IiBmaWxsPSIjMWUyZDNiIi8+CiAgICA8ZWxsaXBzZSBjeD0iODMiIGN5PSIxNTEiIHJ4PSI0LjQiIHJ5PSI1LjIiIGZpbGw9IiNmZmZmZmYiLz4KICAgIDxjaXJjbGUgY3g9IjkwIiBjeT0iMTYxIiByPSIyLjIiIGZpbGw9IiM4MGY3ZmYiLz4KICAgIDxlbGxpcHNlIGN4PSIxNzAiIGN5PSIxNTYiIHJ4PSIxMS41IiByeT0iMTMuNSIgZmlsbD0iIzFlMmQzYiIvPgogICAgPGVsbGlwc2UgY3g9IjE2NyIgY3k9IjE1MSIgcng9IjQuNCIgcnk9IjUuMiIgZmlsbD0iI2ZmZmZmZiIvPgogICAgPGNpcmNsZSBjeD0iMTc0IiBjeT0iMTYxIiByPSIyLjIiIGZpbGw9IiM4MGY3ZmYiLz4KICAgIDwhLS0gUGxheWZ1bCBmaWVyY2UgZXllYnJvd3MgLS0+CiAgICA8cGF0aCBkPSJNNzIgMTQxIEw5OCAxNDgiIHN0cm9rZT0iIzI0NDI1MiIgc3Ryb2tlLXdpZHRoPSI2IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICAgIDxwYXRoIGQ9Ik0xODQgMTQxIEwxNTggMTQ4IiBzdHJva2U9IiMyNDQyNTIiIHN0cm9rZS13aWR0aD0iNiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgPC9nPgogIDxlbGxpcHNlIGN4PSI3NiIgY3k9IjE3NCIgcng9IjkiIHJ5PSI1LjIiIGZpbGw9IiNmZjg1YTIiIG9wYWNpdHk9IjAuNTIiLz4KICA8ZWxsaXBzZSBjeD0iMTgwIiBjeT0iMTc0IiByeD0iOSIgcnk9IjUuMiIgZmlsbD0iI2ZmODVhMiIgb3BhY2l0eT0iMC41MiIvPgogIDwhLS0gQ29uZmlkZW50IHdpZGUgc21pbGUgd2l0aCB0aW55IHNwYXJrbGUgLS0+CiAgPHBhdGggZD0iTTk2IDE3OSBRMTI4IDE5NiAxNjAgMTc5IiBmaWxsPSJub25lIiBzdHJva2U9IiMyNDQyNTIiIHN0cm9rZS13aWR0aD0iNS4yIiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8Y2lyY2xlIGN4PSIxODIiIGN5PSIxMjYiIHI9IjYiIGZpbGw9IiNkOWZiZmYiIHN0cm9rZT0iIzI0NWQ3NSIgc3Ryb2tlLXdpZHRoPSIyLjYiLz4KPC9zdmc+","chillingsodagolem":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0iY3NCb2R5IiBjeD0iMzglIiBjeT0iMjQlIiByPSI3NCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZDZmYWZmIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNDglIiBzdG9wLWNvbG9yPSIjNmNjNGRiIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzJjNmY4ZiIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0iY3NIZWFkIiBjeD0iNDIlIiBjeT0iMjQlIiByPSI3MiUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZThmZGZmIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNTIlIiBzdG9wLWNvbG9yPSIjN2ZkMmU2Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzM1N2Q5ZSIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0iY3NXYXZlIiB4MT0iNTAlIiB5MT0iMTAwJSIgeDI9IjUwJSIgeTI9IjAlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iIzM4YmRmOCIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjU1JSIgc3RvcC1jb2xvcj0iI2E1ZjNmYyIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNmZmZmZmYiLz4KICAgIDwvbGluZWFyR3JhZGllbnQ+CiAgICA8cmFkaWFsR3JhZGllbnQgaWQ9ImNzRmlzdCIgY3g9IjQwJSIgY3k9IjM1JSIgcj0iNzAlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2JjZWVmZiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjY1JSIgc3RvcC1jb2xvcj0iIzViYThjNCIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiMyYTViNzMiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgPC9kZWZzPgoKICA8IS0tIFNwbGFzaGluZyBzb2RhIHdhdGVyIHdhdmVzICYgZml6eiBidWJibGVzIHJpc2luZyBiZWhpbmQgQk9USCBhcm1zIChmcm9tIDE5LnBuZyEpIC0tPgogIDxwYXRoIGQ9Ik0zNCAxNjggQzggMTQ2IDEyIDEwOCAzMiA5NCBDMjggMTE0IDQyIDExNiA0NCAxMDAgQzU4IDEyMCA1OCAxNTAgNDYgMTcyIFoiCiAgICAgICAgZmlsbD0idXJsKCNjc1dhdmUpIiBzdHJva2U9IiMxYjU0NzAiIHN0cm9rZS13aWR0aD0iNC41IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPHBhdGggZD0iTTIyNiAxNjggQzI1MiAxNDYgMjQ4IDEwOCAyMjggOTQgQzIzMiAxMTQgMjE4IDExNiAyMTYgMTAwIEMyMDIgMTIwIDIwMiAxNTAgMjE0IDE3MiBaIgogICAgICAgIGZpbGw9InVybCgjY3NXYXZlKSIgc3Ryb2tlPSIjMWI1NDcwIiBzdHJva2Utd2lkdGg9IjQuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxjaXJjbGUgY3g9IjIyIiBjeT0iNzYiIHI9IjYuNSIgZmlsbD0iI2UwZmJmZiIgc3Ryb2tlPSIjMWI1NDcwIiBzdHJva2Utd2lkdGg9IjIuOCIvPgogIDxjaXJjbGUgY3g9IjIzOCIgY3k9Ijc0IiByPSI3LjUiIGZpbGw9IiNlMGZiZmYiIHN0cm9rZT0iIzFiNTQ3MCIgc3Ryb2tlLXdpZHRoPSIyLjgiLz4KICA8Y2lyY2xlIGN4PSIyNDQiIGN5PSIxMDQiIHI9IjQuNSIgZmlsbD0iI2ZmZmZmZiIgc3Ryb2tlPSIjMWI1NDcwIiBzdHJva2Utd2lkdGg9IjIuMiIvPgoKICA8IS0tIFN0dXJkeSBmcm9zdGVkLWljZSBzb2RhIHN0b25lIGxlZ3MgLS0+CiAgPGcgc3Ryb2tlPSIjMWEzZDUyIiBzdHJva2Utd2lkdGg9IjcuMiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+CiAgICA8cmVjdCB4PSI3NCIgeT0iMTgyIiB3aWR0aD0iNDQiIGhlaWdodD0iNTgiIHJ4PSIxOCIgZmlsbD0idXJsKCNjc0JvZHkpIi8+CiAgICA8cmVjdCB4PSIxNDIiIHk9IjE4MiIgd2lkdGg9IjQ0IiBoZWlnaHQ9IjU4IiByeD0iMTgiIGZpbGw9InVybCgjY3NCb2R5KSIvPgogICAgPHBhdGggZD0iTTc0IDIxOCBMMTE4IDIxOCBMMTE2IDIzNCBDMTE0IDI0MiA3OCAyNDIgNzYgMjM0IFoiIGZpbGw9InVybCgjY3NGaXN0KSIvPgogICAgPHBhdGggZD0iTTE0MiAyMTggTDE4NiAyMTggTDE4NCAyMzQgQzE4MiAyNDIgMTQ2IDI0MiAxNDQgMjM0IFoiIGZpbGw9InVybCgjY3NGaXN0KSIvPgogIDwvZz4KCiAgPCEtLSBNYXNzaXZlIGljeS1zb2RhIHRvcnNvIC0tPgogIDxwYXRoIGQ9Ik02OCAxMDYgQzY4IDgyIDk0IDc0IDEzMCA3NCBDMTY2IDc0IDE5MiA4MiAxOTIgMTA2IEwxODYgMTg0IEMxODQgMjAyIDE2MiAyMTAgMTMwIDIxMCBDOTggMjEwIDc2IDIwMiA3NCAxODQgWiIKICAgICAgICBmaWxsPSJ1cmwoI2NzQm9keSkiIHN0cm9rZT0iIzFhM2Q1MiIgc3Ryb2tlLXdpZHRoPSI3LjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8cGF0aCBkPSJNODQgMTQ2IFExMzAgMTU2IDE3NiAxNDYgTTEwMiAxMTIgTDExNCAxMjYgTTE1NiAxNTYgTDE2NiAxNzIiCiAgICAgICAgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjMjQ1NTcwIiBzdHJva2Utd2lkdGg9IjQuMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjcyIi8+CiAgPHBhdGggZD0iTTg4IDEwMCBRMTMwIDg4IDE3MiAxMDAiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2ZmZmZmZiIgc3Ryb2tlLXdpZHRoPSI1LjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC43MiIvPgoKICA8IS0tIEh1Z2Ugc29kYS1pY2UgYXJtcyAmIGZpc3RzIC0tPgogIDxnIHN0cm9rZT0iIzFhM2Q1MiIgc3Ryb2tlLXdpZHRoPSI3LjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPGVsbGlwc2UgY3g9IjY0IiBjeT0iMTE2IiByeD0iMjgiIHJ5PSIyNiIgZmlsbD0idXJsKCNjc0JvZHkpIi8+CiAgICA8cmVjdCB4PSIyOCIgeT0iMTI4IiB3aWR0aD0iNDYiIGhlaWdodD0iNTQiIHJ4PSIyMCIgZmlsbD0idXJsKCNjc0JvZHkpIiB0cmFuc2Zvcm09InJvdGF0ZSgxMCA1MSAxNTUpIi8+CiAgICA8ZWxsaXBzZSBjeD0iNTIiIGN5PSIxODYiIHJ4PSIyMyIgcnk9IjE5IiBmaWxsPSJ1cmwoI2NzRmlzdCkiLz4KICAgIDxlbGxpcHNlIGN4PSIxOTYiIGN5PSIxMTYiIHJ4PSIyOCIgcnk9IjI2IiBmaWxsPSJ1cmwoI2NzQm9keSkiLz4KICAgIDxyZWN0IHg9IjE4NiIgeT0iMTI4IiB3aWR0aD0iNDYiIGhlaWdodD0iNTQiIHJ4PSIyMCIgZmlsbD0idXJsKCNjc0JvZHkpIiB0cmFuc2Zvcm09InJvdGF0ZSgtMTAgMjA5IDE1NSkiLz4KICAgIDxlbGxpcHNlIGN4PSIyMDgiIGN5PSIxODYiIHJ4PSIyMyIgcnk9IjE5IiBmaWxsPSJ1cmwoI2NzRmlzdCkiLz4KICA8L2c+CgogIDwhLS0gR2xvc3N5IGZyb3N0ZWQgc29kYSBzcGxhc2ggY3VmZnMgd3JhcHBpbmcgQk9USCBmb3JlYXJtcyAoZnJvbSAxOS5wbmchKSAtLT4KICA8cGF0aCBkPSJNMjIgMTU0IEMxNCAxNzYgMzIgMTk4IDYyIDE5MiBDNzQgMTg4IDc4IDE3MiA2OCAxNjQgQzYyIDE3OCA0NCAxODAgMzYgMTY4IFoiCiAgICAgICAgZmlsbD0idXJsKCNjc1dhdmUpIiBzdHJva2U9IiMxYjU0NzAiIHN0cm9rZS13aWR0aD0iNC4yIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPHBhdGggZD0iTTIzOCAxNTQgQzI0NiAxNzYgMjI4IDE5OCAxOTggMTkyIEMxODYgMTg4IDE4MiAxNzIgMTkyIDE2NCBDMTk4IDE3OCAyMTYgMTgwIDIyNCAxNjggWiIKICAgICAgICBmaWxsPSJ1cmwoI2NzV2F2ZSkiIHN0cm9rZT0iIzFiNTQ3MCIgc3Ryb2tlLXdpZHRoPSI0LjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KCiAgPCEtLSBSb3VuZGVkIGljZS1zb2RhIEdvbGVtIGhlYWQgLS0+CiAgPHJlY3QgeD0iODYiIHk9IjI0IiB3aWR0aD0iODgiIGhlaWdodD0iNzYiIHJ4PSIzNCIgZmlsbD0idXJsKCNjc0hlYWQpIiBzdHJva2U9IiMxYTNkNTIiIHN0cm9rZS13aWR0aD0iNy44Ii8+CiAgPGVsbGlwc2UgY3g9IjExNCIgY3k9IjM5IiByeD0iMTQiIHJ5PSI2LjUiIGZpbGw9IiNmZmZmZmYiIG9wYWNpdHk9IjAuNzgiIHRyYW5zZm9ybT0icm90YXRlKC0xNCAxMTQgMzkpIi8+CiAgPGc+CiAgICA8cGF0aCBkPSJNOTggNTggTDEyNCA2NiBDMTIwIDc4IDEwMiA3OCA5OCA1OCBaIiBmaWxsPSIjZmZmODk5IiBzdHJva2U9IiMxYTNkNTIiIHN0cm9rZS13aWR0aD0iNC44IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgICA8cGF0aCBkPSJNMTYyIDU4IEwxMzYgNjYgQzE0MCA3OCAxNTggNzggMTYyIDU4IFoiIGZpbGw9IiNmZmY4OTkiIHN0cm9rZT0iIzFhM2Q1MiIgc3Ryb2tlLXdpZHRoPSI0LjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8L2c+CiAgPHBhdGggZD0iTTExMCA4NiBRMTMwIDgyIDE1MCA4NiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjMWEzZDUyIiBzdHJva2Utd2lkdGg9IjUuNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+Cjwvc3ZnPg==","ollime":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ib2xCb2R5IiBjeD0iNDAlIiBjeT0iMjQlIiByPSI3NCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZlNzk0Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iNDIlIiBzdG9wLWNvbG9yPSIjZTM5NDM2Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iODIlIiBzdG9wLWNvbG9yPSIjYjU1ZjE5Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzdkM2EwYyIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ib2xDb3JlIiBjeD0iNTAlIiBjeT0iNTUlIiByPSI1MiUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjN2QzNjBkIiBzdG9wLW9wYWNpdHk9IjAuNTgiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI3MCUiIHN0b3AtY29sb3I9IiNiNTVmMTkiIHN0b3Atb3BhY2l0eT0iMC4xOCIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNlMzk0MzYiIHN0b3Atb3BhY2l0eT0iMCIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICA8L2RlZnM+CgogIDwhLS0gQm91bmN5IGZsb2F0aW5nIGNhcmFtZWwtaG9uZXkgc2xpbWUgZHJvcGxldHMgYXJvdW5kIGl0IC0tPgogIDxjaXJjbGUgY3g9IjQ0IiBjeT0iMTEwIiByPSIxMCIgZmlsbD0idXJsKCNvbEJvZHkpIiBzdHJva2U9IiM0YTIyMDgiIHN0cm9rZS13aWR0aD0iNSIvPgogIDxjaXJjbGUgY3g9IjQxIiBjeT0iMTA3IiByPSIzIiBmaWxsPSIjZmZmZmZmIiBvcGFjaXR5PSIwLjgiLz4KICA8Y2lyY2xlIGN4PSIyMTYiIGN5PSI5NiIgcj0iMTIiIGZpbGw9InVybCgjb2xCb2R5KSIgc3Ryb2tlPSIjNGEyMjA4IiBzdHJva2Utd2lkdGg9IjUiLz4KICA8Y2lyY2xlIGN4PSIyMTIiIGN5PSI5MiIgcj0iMy41IiBmaWxsPSIjZmZmZmZmIiBvcGFjaXR5PSIwLjgiLz4KICA8Y2lyY2xlIGN4PSIyMjIiIGN5PSIxMzAiIHI9IjciIGZpbGw9IiNmZmQ0NzgiIHN0cm9rZT0iIzRhMjIwOCIgc3Ryb2tlLXdpZHRoPSI0Ii8+CgogIDwhLS0gR2xvc3N5IHBlYXIvYmVsbC1zaGFwZWQgYW1iZXIgamVsbHkgc2xpbWUgYm9keSAoZmFpdGhmdWwgdG8gMjMucG5nISkgLS0+CiAgPHBhdGggZD0iTTEzMCAzNAogICAgICAgICAgIEMxNjggMzQgMTkwIDY2IDE4OCAxMTAKICAgICAgICAgICBDMTg4IDEzNCAyMTggMTU2IDIyMCAxOTAKICAgICAgICAgICBDMjIyIDIyMiAxODYgMjM0IDEzMCAyMzQKICAgICAgICAgICBDNzQgMjM0IDM4IDIyMiA0MCAxOTAKICAgICAgICAgICBDNDIgMTU2IDcyIDEzNCA3MiAxMTAKICAgICAgICAgICBDNzAgNjYgOTIgMzQgMTMwIDM0IFoiCiAgICAgICAgZmlsbD0idXJsKCNvbEJvZHkpIiBzdHJva2U9IiM0YTIyMDgiIHN0cm9rZS13aWR0aD0iNy44IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CgogIDwhLS0gVHJhbnNsdWNlbnQgamVsbHkgaW5uZXIgZGVwdGggc2hhZG93IChzaWduYXR1cmUgMjMucG5nIGxvb2shKSAtLT4KICA8ZWxsaXBzZSBjeD0iMTMwIiBjeT0iMTg2IiByeD0iNTQiIHJ5PSIzMCIgZmlsbD0idXJsKCNvbENvcmUpIi8+CgogIDwhLS0gTGlxdWlkIGdsb3NzeSBjYW5keSBoaWdobGlnaHRzIC0tPgogIDxwYXRoIGQ9Ik05OCA1NiBDMTEyIDQyIDEzOCA0MiAxNTAgNTQiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2ZmZjdkNiIgc3Ryb2tlLXdpZHRoPSIxMSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjgyIi8+CiAgPGVsbGlwc2UgY3g9Ijg2IiBjeT0iMTY2IiByeD0iMjIiIHJ5PSIxMiIgZmlsbD0iI2ZmZjVjYyIgb3BhY2l0eT0iMC41OCIgdHJhbnNmb3JtPSJyb3RhdGUoLTI0IDg2IDE2NikiLz4KICA8ZWxsaXBzZSBjeD0iMTcwIiBjeT0iOTQiIHJ4PSI4IiByeT0iMTgiIGZpbGw9IiNmZmY1Y2MiIG9wYWNpdHk9IjAuNDUiIHRyYW5zZm9ybT0icm90YXRlKC0xMCAxNzAgOTQpIi8+CgogIDwhLS0gQ3V0ZSBSUEcgc2xpbWUgZmFjZSAobWlzY2hpZXZvdXMgc3BhcmtseSBleWVzICsgc3dlZXQgc21pbGUhKSAtLT4KICA8Zz4KICAgIDxlbGxpcHNlIGN4PSIxMDYiIGN5PSIxMDgiIHJ4PSI5LjUiIHJ5PSIxMS41IiBmaWxsPSIjM2ExODA4Ii8+CiAgICA8ZWxsaXBzZSBjeD0iMTAzLjUiIGN5PSIxMDQiIHJ4PSIzLjgiIHJ5PSI0LjQiIGZpbGw9IiNmZmZmZmYiLz4KICAgIDxjaXJjbGUgY3g9IjEwOSIgY3k9IjExMiIgcj0iMiIgZmlsbD0iI2ZmZTA2NiIvPgoKICAgIDxlbGxpcHNlIGN4PSIxNTQiIGN5PSIxMDgiIHJ4PSI5LjUiIHJ5PSIxMS41IiBmaWxsPSIjM2ExODA4Ii8+CiAgICA8ZWxsaXBzZSBjeD0iMTUxLjUiIGN5PSIxMDQiIHJ4PSIzLjgiIHJ5PSI0LjQiIGZpbGw9IiNmZmZmZmYiLz4KICAgIDxjaXJjbGUgY3g9IjE1NyIgY3k9IjExMiIgcj0iMiIgZmlsbD0iI2ZmZTA2NiIvPgoKICAgIDwhLS0gU3VidGxlIGNoZWVreSBleWVicm93cyAmIHJvc3kgYmx1c2ggLS0+CiAgICA8cGF0aCBkPSJNOTQgOTQgTDExNCA5OSIgc3Ryb2tlPSIjNGEyMjA4IiBzdHJva2Utd2lkdGg9IjQuOCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgICA8cGF0aCBkPSJNMTY2IDk0IEwxNDYgOTkiIHN0cm9rZT0iIzRhMjIwOCIgc3Ryb2tlLXdpZHRoPSI0LjgiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogICAgPGVsbGlwc2UgY3g9IjkyIiBjeT0iMTIyIiByeD0iOSIgcnk9IjUiIGZpbGw9IiNmZjczNTQiIG9wYWNpdHk9IjAuNTIiLz4KICAgIDxlbGxpcHNlIGN4PSIxNjgiIGN5PSIxMjIiIHJ4PSI5IiByeT0iNSIgZmlsbD0iI2ZmNzM1NCIgb3BhY2l0eT0iMC41MiIvPgoKICAgIDwhLS0gSGFwcHkgd29iYmx5IGplbGx5IGdyaW4gLS0+CiAgICA8cGF0aCBkPSJNMTE2IDEyMiBRMTMwIDEzNCAxNDQgMTIyIiBmaWxsPSJub25lIiBzdHJva2U9IiM0YTIyMDgiIHN0cm9rZS13aWR0aD0iNS4yIiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8L2c+Cjwvc3ZnPg==","applepenguin":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0iYXBSZWQiIGN4PSI0MiUiIGN5PSIyOCUiIHI9IjcyJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZjc4NTQiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI1MiUiIHN0b3AtY29sb3I9IiNkNjNiMjIiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjOGMxZTEyIi8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPHJhZGlhbEdyYWRpZW50IGlkPSJhcEJlbGx5IiBjeD0iNTAlIiBjeT0iMzUlIiByPSI2OCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmZmZmIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNzIlIiBzdG9wLWNvbG9yPSIjZmZmNGQ2Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2UzY2ZhMCIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0iYXBDbG9hayIgeDE9IjI1JSIgeTE9IjAlIiB4Mj0iODAlIiB5Mj0iMTAwJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiM4YTYwNDUiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI1MCUiIHN0b3AtY29sb3I9IiM1ZTNkMjkiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjM2EyMjE1Ii8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogIDwvZGVmcz4KCiAgPCEtLSBXb29kZW4gbWFnZSB3YW5kL3N0YWZmIGhlbGQgaW4gbGVmdCBmbGlwcGVyIChpY29uaWMgMjEucG5nIGRldGFpbCEpIC0tPgogIDxwYXRoIGQ9Ik01OCAxNDggTDE4IDIwNiIgc3Ryb2tlPSIjM2QxZTBkIiBzdHJva2Utd2lkdGg9IjE0IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8cGF0aCBkPSJNNTggMTQ4IEwxOCAyMDYiIHN0cm9rZT0iIzk5NjEzOCIgc3Ryb2tlLXdpZHRoPSI2LjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogIDwhLS0gTGl0dGxlIGdsb3dpbmcgYXBwbGUtbGVhZiBtYWdpYyB0aXAgb24gc3RhZmYgLS0+CiAgPGNpcmNsZSBjeD0iMjIiIGN5PSIyMDAiIHI9IjYiIGZpbGw9IiNmZmUwNjYiIHN0cm9rZT0iIzNkMWUwZCIgc3Ryb2tlLXdpZHRoPSIzIi8+CgogIDwhLS0gRGFyayBjbGF3ZWQgcGVuZ3VpbiBmZWV0IC0tPgogIDxnIHN0cm9rZT0iIzI5MTQwYyIgc3Ryb2tlLXdpZHRoPSI2LjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiIGZpbGw9IiM1MjRhNTQiPgogICAgPHBhdGggZD0iTTg0IDIxNiBMNzAgMjM0IEw4NiAyMzAgTDk0IDIzOCBMMTA0IDIyOCBMMTE0IDIzNCBMMTEyIDIxNCBaIi8+CiAgICA8cGF0aCBkPSJNMTc2IDIxNiBMMTkwIDIzNCBMMTc0IDIzMCBMMTY2IDIzOCBMMTU2IDIyOCBMMTQ2IDIzNCBMMTQ4IDIxNCBaIi8+CiAgPC9nPgoKICA8IS0tIFJlZCBzaWRlIGZsaXBwZXJzIHBva2luZyBvdXQgZnJvbSBiZW5lYXRoIGNsb2FrIC0tPgogIDxnIHN0cm9rZT0iIzNkMTQwYyIgc3Ryb2tlLXdpZHRoPSI2LjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiIGZpbGw9InVybCgjYXBSZWQpIj4KICAgIDxwYXRoIGQ9Ik03NCAxMjggQzQ0IDEzOCAzMCAxNjIgNDAgMTcyIEM1MiAxNzggNzIgMTYyIDgyIDE0NiBaIi8+CiAgICA8cGF0aCBkPSJNMTg2IDEyOCBDMjE2IDEzOCAyMzAgMTYyIDIyMCAxNzIgQzIwOCAxNzggMTg4IDE2MiAxNzggMTQ2IFoiLz4KICA8L2c+CgogIDwhLS0gUGx1bXAgY2h1YmJ5IGFwcGxlLXJlZCBwZW5ndWluIGJvZHkgLS0+CiAgPGVsbGlwc2UgY3g9IjEzMCIgY3k9IjE0OCIgcng9IjY4IiByeT0iNzQiIGZpbGw9InVybCgjYXBSZWQpIiBzdHJva2U9IiMzZDE0MGMiIHN0cm9rZS13aWR0aD0iNy41Ii8+CgogIDwhLS0gRmx1ZmZ5IGNyZWFtIHBlbmd1aW4gYmVsbHkgLS0+CiAgPHBhdGggZD0iTTc4IDE2MCBDNzggMTE4IDEwMCAxMDYgMTMwIDEwNiBDMTYwIDEwNiAxODIgMTE4IDE4MiAxNjAgQzE4MiAyMDQgMTYwIDIxOCAxMzAgMjE4IEMxMDAgMjE4IDc4IDIwNCA3OCAxNjAgWiIKICAgICAgICBmaWxsPSJ1cmwoI2FwQmVsbHkpIi8+CgogIDwhLS0gQnJpZ2h0IGdvbGRlbi15ZWxsb3cgZW1wZXJvciBwZW5ndWluIG5lY2sgY3Jlc2NlbnQgKGZhaXRoZnVsIHRvIDIxLnBuZyEpIC0tPgogIDxwYXRoIGQ9Ik04NCA5NiBDOTggMTE4IDE2MiAxMTggMTc2IDk2IEMxODIgODIgMTc4IDY2IDE2OCA2MCBDMTY4IDg4IDE1MiAxMDAgMTMwIDEwMCBDMTA4IDEwMCA5MiA4OCA5MiA2MCBDODIgNjYgNzggODIgODQgOTYgWiIKICAgICAgICBmaWxsPSIjZmZkNDUyIi8+CgogIDwhLS0gRGFyay1icm93biBhZHZlbnR1cmVyIHNob3VsZGVyIGNhcGUvY2xvYWsgd2l0aCBnb2xkZW4gY2hhaW4gY2xhc3AgKGZhaXRoZnVsIHRvIDIxLnBuZyEpIC0tPgogIDxwYXRoIGQ9Ik03NCA5NiBDNjIgMTE0IDQ4IDEzOCA0NiAxNTQgQzY4IDE1MiA5NCAxMzYgMTE2IDExNiBMMTMwIDEyMCBMMTQ0IDExNiBDMTY2IDEzNiAxOTIgMTUyIDIxNCAxNTQgQzIxMiAxMzggMTk4IDExNCAxODYgOTYKICAgICAgICAgICBDMTcyIDEwOCAxNTIgMTE0IDEzMCAxMTQgQzEwOCAxMTQgODggMTA4IDc0IDk2IFoiCiAgICAgICAgZmlsbD0idXJsKCNhcENsb2FrKSIgc3Ryb2tlPSIjMmUxODBjIiBzdHJva2Utd2lkdGg9IjYuOCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDwhLS0gQ2xvYWsgY29sbGFyIGZvbGRzIC0tPgogIDxwYXRoIGQ9Ik03OCA5NiBRMTAwIDExMiAxMjQgMTE2IE0xODIgOTYgUTE2MCAxMTIgMTM2IDExNiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjOWU3MjU1IiBzdHJva2Utd2lkdGg9IjQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC42Ii8+CiAgPCEtLSBHb2xkZW4gY2hhaW4gY2xhc3AgLS0+CiAgPHBhdGggZD0iTTExOCAxMTcgTDE0MiAxMTciIHN0cm9rZT0iI2ZmZDg0ZCIgc3Ryb2tlLXdpZHRoPSI0LjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogIDxjaXJjbGUgY3g9IjExNiIgY3k9IjExNyIgcj0iNiIgZmlsbD0iI2ZmYzMxMiIgc3Ryb2tlPSIjM2QxZTBkIiBzdHJva2Utd2lkdGg9IjMiLz4KICA8Y2lyY2xlIGN4PSIxNDQiIGN5PSIxMTciIHI9IjYiIGZpbGw9IiNmZmMzMTIiIHN0cm9rZT0iIzNkMWUwZCIgc3Ryb2tlLXdpZHRoPSIzIi8+CgogIDwhLS0gUm91bmQgZ2xvc3N5IHJlZCBhcHBsZS1wZW5ndWluIGhlYWQgKHdpdGggdGlueSBncmVlbiBhcHBsZS1zdGVtIGxlYWYgdHVmdCBmb3IgZXh0cmEgUlBHIGNoYXJtISkgLS0+CiAgPGVsbGlwc2UgY3g9IjEzMCIgY3k9IjY4IiByeD0iNDgiIHJ5PSI0MCIgZmlsbD0idXJsKCNhcFJlZCkiIHN0cm9rZT0iIzNkMTQwYyIgc3Ryb2tlLXdpZHRoPSI3LjIiLz4KICA8cGF0aCBkPSJNOTAgNzggQzk4IDk4IDE2MiA5OCAxNzAgNzggQzE2MCA5MCAxNDYgOTIgMTMwIDkyIEMxMTQgOTIgMTAwIDkwIDkwIDc4IFoiIGZpbGw9IiNmZmQ0NTIiLz4KICA8ZWxsaXBzZSBjeD0iMTE0IiBjeT0iNDQiIHJ4PSIxNCIgcnk9IjYiIGZpbGw9IiNmZmI4YTMiIG9wYWNpdHk9IjAuNTgiIHRyYW5zZm9ybT0icm90YXRlKC0xNCAxMTQgNDQpIi8+CgogIDwhLS0gU2hhcnAtY3V0ZSBwZW5ndWluIG1hZ2UgZXllcyAmIHJlZCBiZWFrIC0tPgogIDxnPgogICAgPGVsbGlwc2UgY3g9IjEwNSIgY3k9IjY2IiByeD0iOS41IiByeT0iMTEiIGZpbGw9IiMyYjEyMDgiLz4KICAgIDxlbGxpcHNlIGN4PSIxMDIuNSIgY3k9IjYyIiByeD0iMy42IiByeT0iNC40IiBmaWxsPSIjZmZmZmZmIi8+CiAgICA8ZWxsaXBzZSBjeD0iMTU1IiBjeT0iNjYiIHJ4PSI5LjUiIHJ5PSIxMSIgZmlsbD0iIzJiMTIwOCIvPgogICAgPGVsbGlwc2UgY3g9IjE1Mi41IiBjeT0iNjIiIHJ4PSIzLjYiIHJ5PSI0LjQiIGZpbGw9IiNmZmZmZmYiLz4KICAgIDwhLS0gRGV0ZXJtaW5lZCBtYWdlIGJyb3cgLS0+CiAgICA8cGF0aCBkPSJNOTIgNTQgTDExNSA2MSIgc3Ryb2tlPSIjM2QxNDBjIiBzdHJva2Utd2lkdGg9IjUuMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgICA8cGF0aCBkPSJNMTY4IDU0IEwxNDUgNjEiIHN0cm9rZT0iIzNkMTQwYyIgc3Ryb2tlLXdpZHRoPSI1LjIiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogIDwvZz4KICA8IS0tIFBvaW50eSBjcmltc29uLW9yYW5nZSBiZWFrIC0tPgogIDxwYXRoIGQ9Ik0xMTYgNzQgUTEzMCA2NiAxNDQgNzQgTDEzMCA5MCBaIiBmaWxsPSIjZmY1NzMzIiBzdHJva2U9IiMzZDE0MGMiIHN0cm9rZS13aWR0aD0iNC44IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+Cjwvc3ZnPg==","mangobird":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ibWJHb2xkIiBjeD0iNDIlIiBjeT0iMjYlIiByPSI3NCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZlNTcwIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNTAlIiBzdG9wLWNvbG9yPSIjZjdhNDI4Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2M5NjUxMiIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ibWJCZWxseSIgY3g9IjUwJSIgY3k9IjM1JSIgcj0iNjglIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2ZmZmVmMCIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjcwJSIgc3RvcC1jb2xvcj0iI2ZmZWI5OSIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNlOGJkNWEiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgICA8bGluZWFyR3JhZGllbnQgaWQ9Im1iQmVhayIgeDE9IjAlIiB5MT0iMCUiIHgyPSIxMDAlIiB5Mj0iMTAwJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmYwOTkiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI2NSUiIHN0b3AtY29sb3I9IiNmMDljMjQiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjYjU1ZDBlIi8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogIDwvZGVmcz4KCiAgPCEtLSBGYW5uZWQgbWFuZ28tb3JhbmdlIHRhaWwgZmVhdGhlcnMgYmVoaW5kIG9uIGxlZnQgKGZhaXRoZnVsIHRvIDIyLnBuZyEpIC0tPgogIDxnIHN0cm9rZT0iIzRhMjMwYiIgc3Ryb2tlLXdpZHRoPSI2LjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiIGZpbGw9InVybCgjbWJHb2xkKSI+CiAgICA8cGF0aCBkPSJNNzYgMTY4IEM0MCAxNjIgMjAgMTQ0IDI2IDEzMCBDNDAgMTI0IDYyIDEzNiA4MCAxNTIgWiIvPgogICAgPHBhdGggZD0iTTc4IDE4MCBDMzggMTkwIDI0IDE4MCAzMCAxNjYgQzQ0IDE1OCA2NCAxNjIgODIgMTY4IFoiLz4KICA8L2c+CgogIDwhLS0gQmlyZCBjbGF3ZWQgZmVldCAtLT4KICA8ZyBzdHJva2U9IiM0YTIzMGIiIHN0cm9rZS13aWR0aD0iNS44IiBzdHJva2UtbGluZWpvaW49InJvdW5kIiBmaWxsPSIjZjBhODU0Ij4KICAgIDxwYXRoIGQ9Ik05OCAyMDggTDgwIDIzMiBMOTYgMjI2IEwxMDIgMjM4IEwxMDggMjI0IEwxMTggMjMyIEwxMTIgMjA4IFoiLz4KICAgIDxwYXRoIGQ9Ik0xNjIgMjA4IEwxODAgMjMyIEwxNjQgMjI2IEwxNTggMjM4IEwxNTIgMjI0IEwxNDIgMjMyIEwxNDggMjA4IFoiLz4KICA8L2c+CgogIDwhLS0gQm91bmN5IGRvdWJsZSBtYW5nby1mZWF0aGVyIGNyZXN0IG9uIHRvcCBvZiBoZWFkIChpY29uaWMgMjIucG5nISkgLS0+CiAgPGcgc3Ryb2tlPSIjNGEyMzBiIiBzdHJva2Utd2lkdGg9IjYuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIgZmlsbD0idXJsKCNtYkdvbGQpIj4KICAgIDxwYXRoIGQ9Ik0xMjYgNTIgQzExMCAyNiAxMTYgMTAgMTMyIDE2IEMxNDQgMjQgMTQyIDQwIDEzNCA1MiBaIi8+CiAgICA8cGF0aCBkPSJNMTM0IDUwIEMxNDIgMzIgMTU4IDI4IDE1OCA0MCBDMTU4IDUwIDE0NCA1NCAxMzQgNTQgWiIvPgogIDwvZz4KCiAgPCEtLSBDdXRlIHR1Y2tlZCBtYW5nby1yZWQgYWNjZW50ZWQgc2lkZSB3aW5ncyAtLT4KICA8ZyBzdHJva2U9IiM0YTIzMGIiIHN0cm9rZS13aWR0aD0iNyIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIgZmlsbD0idXJsKCNtYkdvbGQpIj4KICAgIDxwYXRoIGQ9Ik02OCAxMzQgQzQ0IDE0NiA0NCAxODAgNjggMTkyIEM3OCAxNzYgODAgMTUyIDc0IDEzNCBaIi8+CiAgICA8cGF0aCBkPSJNMTkyIDEzNCBDMjE2IDE0NiAyMTYgMTgwIDE5MiAxOTIgQzE4MiAxNzYgMTgwIDE1MiAxODYgMTM0IFoiLz4KICA8L2c+CiAgPHBhdGggZD0iTTU2IDE2MCBRNjIgMTc0IDY4IDE4MiBNMjA0IDE2MCBRMTk4IDE3NCAxOTIgMTgyIiBzdHJva2U9IiNkOTM4MjkiIHN0cm9rZS13aWR0aD0iNS41IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KCiAgPCEtLSBSb3VuZCBwbHVtcCBtYW5nby1iaXJkIGJvZHkgJiBoZWFkIC0tPgogIDxwYXRoIGQ9Ik0xMzAgNDYgQzE2OCA0NiAxOTAgNzQgMTkwIDExNiBDMjAyIDE0MiAxOTggMTg2IDE4MCAyMDQgQzE2NiAyMTggMTQ4IDIyMiAxMzAgMjIyIEMxMTIgMjIyIDk0IDIxOCA4MCAyMDQgQzYyIDE4NiA1OCAxNDIgNzAgMTE2IEM3MCA3NCA5MiA0NiAxMzAgNDYgWiIKICAgICAgICBmaWxsPSJ1cmwoI21iR29sZCkiIHN0cm9rZT0iIzRhMjMwYiIgc3Ryb2tlLXdpZHRoPSI3LjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KCiAgPCEtLSBGbHVmZnkgYnJpZ2h0LXllbGxvdyBtYW5nbyBiZWxseSAtLT4KICA8cGF0aCBkPSJNODQgMTY2IEM4NCAxMzQgMTA0IDEyNCAxMzAgMTI0IEMxNTYgMTI0IDE3NiAxMzQgMTc2IDE2NiBDMTc2IDIwMCAxNTYgMjE0IDEzMCAyMTQgQzEwNCAyMTQgODQgMjAwIDg0IDE2NiBaIgogICAgICAgIGZpbGw9InVybCgjbWJCZWxseSkiLz4KCiAgPCEtLSBHbG9zc3kgZm9yZWhlYWQgc2hpbmUgLS0+CiAgPGVsbGlwc2UgY3g9IjExNCIgY3k9IjY0IiByeD0iMTgiIHJ5PSI3IiBmaWxsPSIjZmZmN2NjIiBvcGFjaXR5PSIwLjY1IiB0cmFuc2Zvcm09InJvdGF0ZSgtMTQgMTE0IDY0KSIvPgoKICA8IS0tIFNpZ25hdHVyZSBiaWcgdml2aWQgcmVkLWNyaW1zb24gY2hlZWsgcGF0Y2hlcyAoZXhhY3QgMjIucG5nIGRldGFpbCEpIC0tPgogIDxlbGxpcHNlIGN4PSI4MiIgY3k9IjExNiIgcng9IjE0IiByeT0iMTgiIGZpbGw9IiNkOTM4MjkiIHN0cm9rZT0iIzRhMjMwYiIgc3Ryb2tlLXdpZHRoPSIzLjIiIHRyYW5zZm9ybT0icm90YXRlKC0xMiA4MiAxMTYpIi8+CiAgPGVsbGlwc2UgY3g9IjE3OCIgY3k9IjExNiIgcng9IjE0IiByeT0iMTgiIGZpbGw9IiNkOTM4MjkiIHN0cm9rZT0iIzRhMjMwYiIgc3Ryb2tlLXdpZHRoPSIzLjIiIHRyYW5zZm9ybT0icm90YXRlKDEyIDE3OCAxMTYpIi8+CgogIDwhLS0gRXhwcmVzc2l2ZSBzcGFya2x5IGV5ZXMgKyBmZWlzdHkgY3V0ZSBicm93IC0tPgogIDxnPgogICAgPGVsbGlwc2UgY3g9Ijk2IiBjeT0iOTIiIHJ4PSIxMS41IiByeT0iMTQiIGZpbGw9IiMzYTE4MDgiLz4KICAgIDxlbGxpcHNlIGN4PSI5MyIgY3k9Ijg3IiByeD0iNC40IiByeT0iNS41IiBmaWxsPSIjZmZmZmZmIi8+CiAgICA8Y2lyY2xlIGN4PSI5OSIgY3k9Ijk4IiByPSIyLjIiIGZpbGw9IiNmZmUwNjYiLz4KICAgIDxlbGxpcHNlIGN4PSIxNjQiIGN5PSI5MiIgcng9IjExLjUiIHJ5PSIxNCIgZmlsbD0iIzNhMTgwOCIvPgogICAgPGVsbGlwc2UgY3g9IjE2MSIgY3k9Ijg3IiByeD0iNC40IiByeT0iNS41IiBmaWxsPSIjZmZmZmZmIi8+CiAgICA8Y2lyY2xlIGN4PSIxNjciIGN5PSI5OCIgcj0iMi4yIiBmaWxsPSIjZmZlMDY2Ii8+CiAgICA8cGF0aCBkPSJNODIgNzYgTDEwOCA4NCIgc3Ryb2tlPSIjNGEyMzBiIiBzdHJva2Utd2lkdGg9IjYiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogICAgPHBhdGggZD0iTTE3OCA3NiBMMTUyIDg0IiBzdHJva2U9IiM0YTIzMGIiIHN0cm9rZS13aWR0aD0iNiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgPC9nPgoKICA8IS0tIE9wZW4gaGFwcHktZmVpc3R5IGdvbGRlbiBtYW5nbyBiZWFrIC0tPgogIDxwYXRoIGQ9Ik0xMTQgMTA2IFExMzAgMTMyIDE0NiAxMDYgWiIgZmlsbD0iI2Q5NGU1YSIgc3Ryb2tlPSIjNGEyMzBiIiBzdHJva2Utd2lkdGg9IjQuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik0xMTAgMTA0IFExMzAgODQgMTUwIDEwNCBRMTMwIDExNiAxMTAgMTA0IFoiIGZpbGw9InVybCgjbWJCZWFrKSIgc3Ryb2tlPSIjNGEyMzBiIiBzdHJva2Utd2lkdGg9IjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KPC9zdmc+","sweetfruitsgolem":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ic2ZCb2R5IiBjeD0iMzglIiBjeT0iMjQlIiByPSI3NCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmY5ZWM0Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iNDglIiBzdG9wLWNvbG9yPSIjY2Y0NDdjIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzc4MWI0NCIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ic2ZIZWFkIiBjeD0iNDIlIiBjeT0iMjQlIiByPSI3MiUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZiOGQ0Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iNTIlIiBzdG9wLWNvbG9yPSIjZGI1MTg5Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzg3MjA0ZCIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0ic2ZWaW5lIiB4MT0iMCUiIHkxPSIwJSIgeDI9IjEwMCUiIHkyPSIxMDAlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2I4ZTg0OCIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjU1JSIgc3RvcC1jb2xvcj0iIzZjYTgyMiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiMzYzY2MTAiLz4KICAgIDwvbGluZWFyR3JhZGllbnQ+CiAgICA8cmFkaWFsR3JhZGllbnQgaWQ9InNmRmlzdCIgY3g9IjQwJSIgY3k9IjM1JSIgcj0iNzAlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2U4NzRhNCIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjY1JSIgc3RvcC1jb2xvcj0iI2E2MmU2MCIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiM1ZTEyMzMiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgPC9kZWZzPgoKICA8IS0tIFN0dXJkeSBiZXJyeS1zdG9uZSBsZWdzIC0tPgogIDxnIHN0cm9rZT0iIzNkMGYyNCIgc3Ryb2tlLXdpZHRoPSI3LjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPHJlY3QgeD0iNzQiIHk9IjE4MiIgd2lkdGg9IjQ0IiBoZWlnaHQ9IjU4IiByeD0iMTgiIGZpbGw9InVybCgjc2ZCb2R5KSIvPgogICAgPHJlY3QgeD0iMTQyIiB5PSIxODIiIHdpZHRoPSI0NCIgaGVpZ2h0PSI1OCIgcng9IjE4IiBmaWxsPSJ1cmwoI3NmQm9keSkiLz4KICAgIDxwYXRoIGQ9Ik03NCAyMTggTDExOCAyMTggTDExNiAyMzQgQzExNCAyNDIgNzggMjQyIDc2IDIzNCBaIiBmaWxsPSJ1cmwoI3NmRmlzdCkiLz4KICAgIDxwYXRoIGQ9Ik0xNDIgMjE4IEwxODYgMjE4IEwxODQgMjM0IEMxODIgMjQyIDE0NiAyNDIgMTQ0IDIzNCBaIiBmaWxsPSJ1cmwoI3NmRmlzdCkiLz4KICA8L2c+CgogIDwhLS0gTWFzc2l2ZSBnbG9zc3kgYmVycnktbWFnZW50YSB0b3JzbyAtLT4KICA8cGF0aCBkPSJNNjggMTA2IEM2OCA4MiA5NCA3NCAxMzAgNzQgQzE2NiA3NCAxOTIgODIgMTkyIDEwNiBMMTg2IDE4NCBDMTg0IDIwMiAxNjIgMjEwIDEzMCAyMTAgQzk4IDIxMCA3NiAyMDIgNzQgMTg0IFoiCiAgICAgICAgZmlsbD0idXJsKCNzZkJvZHkpIiBzdHJva2U9IiMzZDBmMjQiIHN0cm9rZS13aWR0aD0iNy44IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPHBhdGggZD0iTTg0IDE0NiBRMTMwIDE1NiAxNzYgMTQ2IE0xMDIgMTEyIEwxMTQgMTI2IE0xNTYgMTU2IEwxNjYgMTcyIgogICAgICAgIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzVjMTQzNSIgc3Ryb2tlLXdpZHRoPSI0LjIiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC43MiIvPgogIDxwYXRoIGQ9Ik04OCAxMDAgUTEzMCA4OCAxNzIgMTAwIiBmaWxsPSJub25lIiBzdHJva2U9IiNmZmQ2ZTgiIHN0cm9rZS13aWR0aD0iNS41IiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9IjAuNjUiLz4KCiAgPCEtLSBIdWdlIGJlcnJ5LXN0b25lIGJvdWxkZXIgYXJtcyAmIGZpc3RzIC0tPgogIDxnIHN0cm9rZT0iIzNkMGYyNCIgc3Ryb2tlLXdpZHRoPSI3LjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPGVsbGlwc2UgY3g9IjY0IiBjeT0iMTE2IiByeD0iMjgiIHJ5PSIyNiIgZmlsbD0idXJsKCNzZkJvZHkpIi8+CiAgICA8cmVjdCB4PSIyOCIgeT0iMTI4IiB3aWR0aD0iNDYiIGhlaWdodD0iNTQiIHJ4PSIyMCIgZmlsbD0idXJsKCNzZkJvZHkpIiB0cmFuc2Zvcm09InJvdGF0ZSgxMCA1MSAxNTUpIi8+CiAgICA8ZWxsaXBzZSBjeD0iNTIiIGN5PSIxODYiIHJ4PSIyMyIgcnk9IjE5IiBmaWxsPSJ1cmwoI3NmRmlzdCkiLz4KICAgIDxlbGxpcHNlIGN4PSIxOTYiIGN5PSIxMTYiIHJ4PSIyOCIgcnk9IjI2IiBmaWxsPSJ1cmwoI3NmQm9keSkiLz4KICAgIDxyZWN0IHg9IjE4NiIgeT0iMTI4IiB3aWR0aD0iNDYiIGhlaWdodD0iNTQiIHJ4PSIyMCIgZmlsbD0idXJsKCNzZkJvZHkpIiB0cmFuc2Zvcm09InJvdGF0ZSgtMTAgMjA5IDE1NSkiLz4KICAgIDxlbGxpcHNlIGN4PSIyMDgiIGN5PSIxODYiIHJ4PSIyMyIgcnk9IjE5IiBmaWxsPSJ1cmwoI3NmRmlzdCkiLz4KICA8L2c+CgogIDwhLS0gVGhpY2sgdHdpc3RlZCBvbGl2ZS1ncmVlbiBncmFwZXZpbmUgY29pbHMgd3JhcHBpbmcgQk9USCBmb3JlYXJtcyAoZXhhY3QgMjQucG5nIHNpZ25hdHVyZSEpIC0tPgogIDxnIHN0cm9rZT0iIzI5NDUwYSIgc3Ryb2tlLXdpZHRoPSI1IiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiIGZpbGw9InVybCgjc2ZWaW5lKSI+CiAgICA8IS0tIExlZnQgYXJtIHZpbmUgY29pbHMgKyBzcHJvdXRpbmcgbGVhZiB0aXAgLS0+CiAgICA8cGF0aCBkPSJNMjQgMTQyIFE1MCAxMzIgNzYgMTQ2IFE1MCAxNTYgMjQgMTQyIFoiLz4KICAgIDxwYXRoIGQ9Ik0yMCAxNTggUTQ4IDE0OCA3NiAxNjIgUTQ4IDE3MiAyMCAxNTggWiIvPgogICAgPHBhdGggZD0iTTIyIDE3NCBRNTAgMTY2IDc0IDE3OCBRNTAgMTg4IDIyIDE3NCBaIi8+CiAgICA8cGF0aCBkPSJNNDAgMTM2IEMzMiAxMTQgNDQgOTggNTQgMTE0IEM1NiAxMjYgNTAgMTM2IDQwIDEzNiBaIi8+CiAgICA8IS0tIFJpZ2h0IGFybSB2aW5lIGNvaWxzICsgc3Byb3V0aW5nIGxlYWYgdGlwIC0tPgogICAgPHBhdGggZD0iTTIzNiAxNDIgUTIxMCAxMzIgMTg0IDE0NiBRMjEwIDE1NiAyMzYgMTQyIFoiLz4KICAgIDxwYXRoIGQ9Ik0yNDAgMTU4IFEyMTIgMTQ4IDE4NCAxNjIgUTIxMiAxNzIgMjQwIDE1OCBaIi8+CiAgICA8cGF0aCBkPSJNMjM4IDE3NCBRMjEwIDE2NiAxODYgMTc4IFEyMTAgMTg4IDIzOCAxNzQgWiIvPgogICAgPHBhdGggZD0iTTIyMCAxMzYgQzIyOCAxMTQgMjE2IDk4IDIwNiAxMTQgQzIwNCAxMjYgMjEwIDEzNiAyMjAgMTM2IFoiLz4KICA8L2c+CiAgPCEtLSBDdXRlIGxpdHRsZSBwdXJwbGUgZ3JhcGUgY2x1c3RlcnMgaGFuZ2luZyBmcm9tIHZpbmVzIC0tPgogIDxnIGZpbGw9IiM5YjRkZmYiIHN0cm9rZT0iIzNkMGYyNCIgc3Ryb2tlLXdpZHRoPSIyLjYiPgogICAgPGNpcmNsZSBjeD0iMjQiIGN5PSIxNTAiIHI9IjUiLz48Y2lyY2xlIGN4PSIxOCIgY3k9IjE1NiIgcj0iNC41Ii8+CiAgICA8Y2lyY2xlIGN4PSIyMzYiIGN5PSIxNTAiIHI9IjUiLz48Y2lyY2xlIGN4PSIyNDIiIGN5PSIxNTYiIHI9IjQuNSIvPgogIDwvZz4KCiAgPCEtLSBSb3VuZGVkIGdsb3NzeSBiZXJyeSBHb2xlbSBoZWFkIC0tPgogIDxyZWN0IHg9Ijg2IiB5PSIyNCIgd2lkdGg9Ijg4IiBoZWlnaHQ9Ijc2IiByeD0iMzQiIGZpbGw9InVybCgjc2ZIZWFkKSIgc3Ryb2tlPSIjM2QwZjI0IiBzdHJva2Utd2lkdGg9IjcuOCIvPgogIDxwYXRoIGQ9Ik0xNDggMjggTDE0MiA0MiBMMTUyIDQ2IiBmaWxsPSJub25lIiBzdHJva2U9IiM1YzE0MzUiIHN0cm9rZS13aWR0aD0iNCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPGVsbGlwc2UgY3g9IjExNCIgY3k9IjM5IiByeD0iMTQiIHJ5PSI2LjUiIGZpbGw9IiNmZmU2ZjIiIG9wYWNpdHk9IjAuNjgiIHRyYW5zZm9ybT0icm90YXRlKC0xNCAxMTQgMzkpIi8+CiAgPGc+CiAgICA8cGF0aCBkPSJNOTggNTggTDEyNCA2NiBDMTIwIDc4IDEwMiA3OCA5OCA1OCBaIiBmaWxsPSIjZmZmODk5IiBzdHJva2U9IiMzZDBmMjQiIHN0cm9rZS13aWR0aD0iNC44IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgICA8cGF0aCBkPSJNMTYyIDU4IEwxMzYgNjYgQzE0MCA3OCAxNTggNzggMTYyIDU4IFoiIGZpbGw9IiNmZmY4OTkiIHN0cm9rZT0iIzNkMGYyNCIgc3Ryb2tlLXdpZHRoPSI0LjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8L2c+CiAgPHBhdGggZD0iTTExMCA4NiBRMTMwIDgyIDE1MCA4NiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjM2QwZjI0IiBzdHJva2Utd2lkdGg9IjUuNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+Cjwvc3ZnPg==","catadskeleton":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0iY3NBcm1vciIgY3g9IjM4JSIgY3k9IjI4JSIgcj0iNzIlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2ZmZjRjYyIvPjxzdG9wIG9mZnNldD0iNDglIiBzdG9wLWNvbG9yPSIjZGZiODdhIi8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjOTY2YTM4Ii8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPHJhZGlhbEdyYWRpZW50IGlkPSJjc1NrdWxsIiBjeD0iNDIlIiBjeT0iMzAlIiByPSI2OCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmY2U4Ii8+PHN0b3Agb2Zmc2V0PSI2MCUiIHN0b3AtY29sb3I9IiNlZWRhYTgiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNiOTk4NWEiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgICA8bGluZWFyR3JhZGllbnQgaWQ9ImNzQmxhZGUiIHgxPSIwJSIgeTE9IjAlIiB4Mj0iMTAwJSIgeTI9IjEwMCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmZmZmIi8+PHN0b3Agb2Zmc2V0PSI1MCUiIHN0b3AtY29sb3I9IiNjYmQ1ZTEiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiM3YzhlYTYiLz4KICAgIDwvbGluZWFyR3JhZGllbnQ+CiAgPC9kZWZzPgogIDwhLS0gU3dvcmQgaGVsZCBvbiByaWdodCAtLT4KICA8ZyBzdHJva2U9IiMzZDIxMTAiIHN0cm9rZS13aWR0aD0iNiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIj4KICAgIDxwb2x5Z29uIHBvaW50cz0iMTk2LDE1OCAyNDIsNzQgMjMyLDY4IDE4NCwxNTAiIGZpbGw9InVybCgjY3NCbGFkZSkiLz4KICAgIDxsaW5lIHgxPSIxNzYiIHkxPSIxNDIiIHgyPSIyMDYiIHkyPSIxNjQiIHN0cm9rZT0iI2I5ODMzOCIgc3Ryb2tlLXdpZHRoPSIxMCIvPgogICAgPGxpbmUgeDE9IjE3NiIgeTE9IjE0MiIgeDI9IjIwNiIgeTI9IjE2NCIgc3Ryb2tlPSIjM2QyMTEwIiBzdHJva2Utd2lkdGg9IjMiLz4KICA8L2c+CiAgPCEtLSBBcm1vcmVkIGxlZ3MgJiBib255IGZlZXQgLS0+CiAgPGcgc3Ryb2tlPSIjM2QyMTEwIiBzdHJva2Utd2lkdGg9IjYuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+CiAgICA8cmVjdCB4PSI4NiIgeT0iMTgyIiB3aWR0aD0iMzIiIGhlaWdodD0iNDQiIHJ4PSIxNCIgZmlsbD0idXJsKCNjc0FybW9yKSIvPgogICAgPHJlY3QgeD0iMTQyIiB5PSIxODIiIHdpZHRoPSIzMiIgaGVpZ2h0PSI0NCIgcng9IjE0IiBmaWxsPSJ1cmwoI2NzQXJtb3IpIi8+CiAgICA8ZWxsaXBzZSBjeD0iOTgiIGN5PSIyMjYiIHJ4PSIxOCIgcnk9IjEwIiBmaWxsPSIjZWVkYWE4Ii8+CiAgICA8ZWxsaXBzZSBjeD0iMTYyIiBjeT0iMjI2IiByeD0iMTgiIHJ5PSIxMCIgZmlsbD0iI2VlZGFhOCIvPgogIDwvZz4KICA8IS0tIENoZXN0IGFybW9yIC0tPgogIDxwYXRoIGQ9Ik03OCAxMTggUTEzMCAxMDYgMTgyIDExOCBMMTc0IDE5MCBRMTMwIDIwMiA4NiAxOTAgWiIgZmlsbD0idXJsKCNjc0FybW9yKSIgc3Ryb2tlPSIjM2QyMTEwIiBzdHJva2Utd2lkdGg9IjciIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8IS0tIERpYWdvbmFsIGxlYXRoZXIgc3RyYXAgLS0+CiAgPHBhdGggZD0iTTkwIDEyNCBMMTcyIDE2MiIgc3Ryb2tlPSIjNWMzNjIwIiBzdHJva2Utd2lkdGg9IjExIiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8cGF0aCBkPSJNOTAgMTI0IEwxNzIgMTYyIiBzdHJva2U9IiMzZDIxMTAiIHN0cm9rZS13aWR0aD0iMi41IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8IS0tIFJlZCB3YWlzdCBzYXNoIC0tPgogIDxwYXRoIGQ9Ik04NCAxNzIgUTEzMCAxODQgMTc2IDE3MiBMMTcyIDE5NCBRMTMwIDIwNCA4OCAxOTQgWiIgZmlsbD0iI2Q5MzgyOSIgc3Ryb2tlPSIjM2QyMTEwIiBzdHJva2Utd2lkdGg9IjUuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik0xMTYgMTg0IEwxNDQgMTg0IEwxMzggMjE0IEwxMjIgMjA4IFoiIGZpbGw9IiNiOTI2MWIiIHN0cm9rZT0iIzNkMjExMCIgc3Ryb2tlLXdpZHRoPSI1IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPCEtLSBSb3VuZCBwYXVsZHJvbnMgJiBhcm1zIC0tPgogIDxnIHN0cm9rZT0iIzNkMjExMCIgc3Ryb2tlLXdpZHRoPSI2LjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPGVsbGlwc2UgY3g9IjcwIiBjeT0iMTM0IiByeD0iMjgiIHJ5PSIyMiIgZmlsbD0idXJsKCNjc0FybW9yKSIvPgogICAgPGVsbGlwc2UgY3g9IjE5MCIgY3k9IjEzNCIgcng9IjI4IiByeT0iMjIiIGZpbGw9InVybCgjY3NBcm1vcikiLz4KICAgIDxwYXRoIGQ9Ik01NiAxNDYgUTQ2IDE2OCA2MiAxNzgiIGZpbGw9Im5vbmUiIHN0cm9rZS13aWR0aD0iMTciIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogICAgPHBhdGggZD0iTTU2IDE0NiBRNDYgMTY4IDYyIDE3OCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSJ1cmwoI2NzQXJtb3IpIiBzdHJva2Utd2lkdGg9IjgiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogICAgPGNpcmNsZSBjeD0iNjQiIGN5PSIxODAiIHI9IjEzIiBmaWxsPSIjZWVkYWE4Ii8+CiAgICA8Y2lyY2xlIGN4PSIxOTQiIGN5PSIxNTgiIHI9IjEzIiBmaWxsPSIjZWVkYWE4Ii8+CiAgPC9nPgogIDwhLS0gQ3V0ZSBmaWVyY2Ugc2t1bGwgaGVhZCAtLT4KICA8cGF0aCBkPSJNODAgNzYgQzgwIDM0IDE4MCAzNCAxODAgNzYgQzE4MCA5NiAxNzAgMTA4IDE2MCAxMTQgTDE1NiAxMjggUTEzMCAxMzYgMTA0IDEyOCBMMTAwIDExNCBDOTAgMTA4IDgwIDk2IDgwIDc2IFoiIGZpbGw9InVybCgjY3NTa3VsbCkiIHN0cm9rZT0iIzNkMjExMCIgc3Ryb2tlLXdpZHRoPSI3LjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8ZWxsaXBzZSBjeD0iMTEwIiBjeT0iNTQiIHJ4PSIxOCIgcnk9IjciIGZpbGw9IiNmZmZmZmYiIG9wYWNpdHk9IjAuNTUiIHRyYW5zZm9ybT0icm90YXRlKC0xMiAxMTAgNTQpIi8+CiAgPCEtLSBEYXJrIHNrdWxsIGV5ZSBzb2NrZXRzIHdpdGggdGlueSBmaWVyY2UgZ2xpbnQgLS0+CiAgPGVsbGlwc2UgY3g9IjEwNiIgY3k9Ijg0IiByeD0iMTQiIHJ5PSIxNSIgZmlsbD0iIzIxMTIwYyIgdHJhbnNmb3JtPSJyb3RhdGUoLTggMTA2IDg0KSIvPgogIDxlbGxpcHNlIGN4PSIxNTQiIGN5PSI4NCIgcng9IjE0IiByeT0iMTUiIGZpbGw9IiMyMTEyMGMiIHRyYW5zZm9ybT0icm90YXRlKDggMTU0IDg0KSIvPgogIDxjaXJjbGUgY3g9IjEwNiIgY3k9Ijg0IiByPSIzLjgiIGZpbGw9IiNmZmUwNjYiLz4KICA8Y2lyY2xlIGN4PSIxNTQiIGN5PSI4NCIgcj0iMy44IiBmaWxsPSIjZmZlMDY2Ii8+CiAgPCEtLSBOb3NlIGNhdml0eSAmIHNrZWxldGFsIHRlZXRoIC0tPgogIDxwYXRoIGQ9Ik0xMjYgMTA0IEwxMzAgOTQgTDEzNCAxMDQgWiIgZmlsbD0iIzIxMTIwYyIvPgogIDxwYXRoIGQ9Ik0xMDYgMTE2IFExMzAgMTI0IDE1NCAxMTYiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzNkMjExMCIgc3Ryb2tlLXdpZHRoPSI0LjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik0xMTYgMTE0IEwxMTYgMTI2IE0xMjYgMTE2IEwxMjYgMTI4IE0xMzYgMTE2IEwxMzYgMTI4IE0xNDYgMTE0IEwxNDYgMTI2IiBzdHJva2U9IiMzZDIxMTAiIHN0cm9rZS13aWR0aD0iMy41IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KPC9zdmc+","catadslime":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0ic2xCb2R5IiB4MT0iNTAlIiB5MT0iMCUiIHgyPSI1MCUiIHkyPSIxMDAlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2M0NmEyZCIvPjxzdG9wIG9mZnNldD0iNDYlIiBzdG9wLWNvbG9yPSIjZGY4NjM2Ii8+PHN0b3Agb2Zmc2V0PSI3NiUiIHN0b3AtY29sb3I9IiNmZmQyNTciLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNmM2E1MzAiLz4KICAgIDwvbGluZWFyR3JhZGllbnQ+CiAgICA8cmFkaWFsR3JhZGllbnQgaWQ9InNsR2xvdyIgY3g9IjUwJSIgY3k9IjY4JSIgcj0iNDUlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2ZmZjhiOCIgc3RvcC1vcGFjaXR5PSIwLjkyIi8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjZmZkMjU3IiBzdG9wLW9wYWNpdHk9IjAiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgPC9kZWZzPgogIDwhLS0gTWVsdGVkIHB1ZGRsZSBmb2xkcyBhdCBib3R0b20gLS0+CiAgPHBhdGggZD0iTTM2IDIxOCBDMjIgMjA2IDQyIDE5MiA2NCAxODggTDE5NiAxODggQzIxOCAxOTIgMjM4IDIwNiAyMjQgMjE4IEMyMTAgMjMyIDE4NCAyMzQgMTMwIDIzNCBDNzYgMjM0IDUwIDIzMiAzNiAyMTggWiIgZmlsbD0iI2YzYTUzMCIgc3Ryb2tlPSIjNGQyNjEyIiBzdHJva2Utd2lkdGg9IjcuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDwhLS0gVGFsbCBnbG9zc3kgdG93ZXJpbmcgc2xpbWUgYm9keSAtLT4KICA8cGF0aCBkPSJNNTIgMjEyIEM0MiAyMDIgNTggMTc2IDY4IDEzNiBDNzggODYgODggMzggMTMwIDM4IEMxNzIgMzggMTgyIDg2IDE5MiAxMzYgQzIwMiAxNzYgMjE4IDIwMiAyMDggMjEyIEMxOTIgMjI2IDE2MiAyMjQgMTMwIDIyNCBDOTggMjI0IDY4IDIyNiA1MiAyMTIgWiIgZmlsbD0idXJsKCNzbEJvZHkpIiBzdHJva2U9IiM0ZDI2MTIiIHN0cm9rZS13aWR0aD0iNy41IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPGVsbGlwc2UgY3g9IjEzMCIgY3k9IjE2OCIgcng9IjU4IiByeT0iNDIiIGZpbGw9InVybCgjc2xHbG93KSIvPgogIDwhLS0gR2xvc3N5IGhpZ2hsaWdodHMgLS0+CiAgPHBhdGggZD0iTTk4IDc2IEM5MiAxMDIgODggMTI2IDg2IDE0MiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmZmZmIiBzdHJva2Utd2lkdGg9IjkiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC40NSIvPgogIDxlbGxpcHNlIGN4PSIxMTAiIGN5PSIxNzYiIHJ4PSIyMiIgcnk9IjkiIGZpbGw9IiNmZmZmZmYiIG9wYWNpdHk9IjAuNjUiIHRyYW5zZm9ybT0icm90YXRlKC0xMCAxMTAgMTc2KSIvPgogIDxlbGxpcHNlIGN4PSI4NiIgY3k9IjIxMiIgcng9IjE4IiByeT0iNiIgZmlsbD0iI2ZmZjZiOCIgc3Ryb2tlPSIjNGQyNjEyIiBzdHJva2Utd2lkdGg9IjQuNSIvPgogIDxlbGxpcHNlIGN4PSIxNzYiIGN5PSIyMTQiIHJ4PSIxNSIgcnk9IjUuNSIgZmlsbD0iI2ZmZjZiOCIgc3Ryb2tlPSIjNGQyNjEyIiBzdHJva2Utd2lkdGg9IjQuNSIvPgogIDwhLS0gQ3V0ZSB3aWRlIHBhbGUteWVsbG93LXJpbW1lZCBkYXJrIGV5ZXMgaGlnaCB1cCAoZmFpdGhmdWwgdG8gMjcucG5nISkgLS0+CiAgPGNpcmNsZSBjeD0iMTEyIiBjeT0iNzAiIHI9IjE0IiBmaWxsPSIjZjVmNWE4IiBzdHJva2U9IiM0ZDI2MTIiIHN0cm9rZS13aWR0aD0iNC41Ii8+CiAgPGNpcmNsZSBjeD0iMTEzIiBjeT0iNzAiIHI9IjkuNSIgZmlsbD0iIzFlMTQwYyIvPgogIDxjaXJjbGUgY3g9IjEwOSIgY3k9IjY2IiByPSIzLjIiIGZpbGw9IiNmZmZmZmYiLz4KICA8Y2lyY2xlIGN4PSIxNTIiIGN5PSI3NiIgcj0iMTQiIGZpbGw9IiNmNWY1YTgiIHN0cm9rZT0iIzRkMjYxMiIgc3Ryb2tlLXdpZHRoPSI0LjUiLz4KICA8Y2lyY2xlIGN4PSIxNTEiIGN5PSI3NiIgcj0iOS41IiBmaWxsPSIjMWUxNDBjIi8+CiAgPGNpcmNsZSBjeD0iMTQ3IiBjeT0iNzIiIHI9IjMuMiIgZmlsbD0iI2ZmZmZmZiIvPgogIDwhLS0gTGl0dGxlIGN1dGUgZHJvb2wvc21pbGUgLS0+CiAgPHBhdGggZD0iTTEyMiA5MiBRMTMyIDEwMCAxNDIgOTQiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzRkMjYxMiIgc3Ryb2tlLXdpZHRoPSI0LjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgo8L3N2Zz4=","catadknight":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0iY2tTdGVlbCIgeDE9IjIwJSIgeTE9IjAlIiB4Mj0iODAlIiB5Mj0iMTAwJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNlMmU4ZjAiLz48c3RvcCBvZmZzZXQ9IjQ1JSIgc3RvcC1jb2xvcj0iIzk0YTNiOCIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzQ3NTU2OSIvPgogICAgPC9saW5lYXJHcmFkaWVudD4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0iY2tHb2xkIiB4MT0iMCUiIHkxPSIwJSIgeDI9IjEwMCUiIHkyPSIxMDAlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2ZlZjA4YSIvPjxzdG9wIG9mZnNldD0iNTUlIiBzdG9wLWNvbG9yPSIjZWFiMzA4Ii8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjYTE2MjA3Ii8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogICAgPGxpbmVhckdyYWRpZW50IGlkPSJja0NhcGUiIHgxPSI1MCUiIHkxPSIwJSIgeDI9IjUwJSIgeTI9IjEwMCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjYjkxYzFjIi8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjNmIxMDEwIi8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogIDwvZGVmcz4KICA8IS0tIEZsb3dpbmcgY3JpbXNvbiBib3NzIGNhcGUgLS0+CiAgPHBhdGggZD0iTTY4IDEwNiBMMzQgMjI2IFExMzAgMjQyIDIyNiAyMjYgTDE5MiAxMDYgWiIgZmlsbD0idXJsKCNja0NhcGUpIiBzdHJva2U9IiMyOTE1MTIiIHN0cm9rZS13aWR0aD0iNyIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDwhLS0gR2lhbnQgYnJvYWRzd29yZCBiZWhpbmQgcmlnaHQgYXJtIC0tPgogIDxnIHN0cm9rZT0iIzI5MTUxMiIgc3Ryb2tlLXdpZHRoPSI2IiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxwb2x5Z29uIHBvaW50cz0iMjA4LDE2MiAyNDAsMzYgMjIyLDMwIDE5MiwxNTYiIGZpbGw9InVybCgjY2tTdGVlbCkiLz4KICAgIDxyZWN0IHg9IjE4NCIgeT0iMTUyIiB3aWR0aD0iMzgiIGhlaWdodD0iMTIiIHJ4PSI0IiBmaWxsPSJ1cmwoI2NrR29sZCkiIHRyYW5zZm9ybT0icm90YXRlKDE0IDIwMyAxNTgpIi8+CiAgPC9nPgogIDwhLS0gTXVzY3VsYXIgYXJtb3JlZCBsZWdzIC0tPgogIDxnIHN0cm9rZT0iIzI5MTUxMiIgc3Ryb2tlLXdpZHRoPSI3IiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxwYXRoIGQ9Ik04MCAxNzggTDcyIDIyOCBMMTEyIDIyOCBMMTE4IDE4MiBaIiBmaWxsPSJ1cmwoI2NrU3RlZWwpIi8+CiAgICA8cGF0aCBkPSJNMTgwIDE3OCBMMTg4IDIyOCBMMTQ4IDIyOCBMMTQyIDE4MiBaIiBmaWxsPSJ1cmwoI2NrU3RlZWwpIi8+CiAgPC9nPgogIDwhLS0gTWFzc2l2ZSBtdXNjdWxhciBzdGVlbCBicmVhc3RwbGF0ZSAtLT4KICA8cGF0aCBkPSJNNjYgMTA4IFExMzAgOTAgMTk0IDEwOCBMMTgwIDE4NiBRMTMwIDIwMiA4MCAxODYgWiIgZmlsbD0idXJsKCNja1N0ZWVsKSIgc3Ryb2tlPSIjMjkxNTEyIiBzdHJva2Utd2lkdGg9IjcuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDwhLS0gU2N1bHB0ZWQgY2hlc3QgcGVjcyAmIGFicyBhcm1vciBsaW5lcyAtLT4KICA8cGF0aCBkPSJNODQgMTI4IFExMDYgMTQ0IDEyOCAxMzQgUTE1NCAxNDQgMTc2IDEyOCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjMzM0MTU1IiBzdHJva2Utd2lkdGg9IjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik0xMDQgMTU2IEwxNTYgMTU2IE0xMDggMTcyIEwxNTIgMTcyIE0xMzAgMTM0IEwxMzAgMTgyIiBzdHJva2U9IiMzMzQxNTUiIHN0cm9rZS13aWR0aD0iNCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgPCEtLSBHb2xkIHdhaXN0IGJlbHQgLS0+CiAgPHJlY3QgeD0iNzgiIHk9IjE3MiIgd2lkdGg9IjEwNCIgaGVpZ2h0PSIxOCIgcng9IjYiIGZpbGw9InVybCgjY2tHb2xkKSIgc3Ryb2tlPSIjMjkxNTEyIiBzdHJva2Utd2lkdGg9IjUuNSIvPgogIDxjaXJjbGUgY3g9IjEzMCIgY3k9IjE4MSIgcj0iOCIgZmlsbD0iI2RjMjYyNiIgc3Ryb2tlPSIjMjkxNTEyIiBzdHJva2Utd2lkdGg9IjMuNSIvPgogIDwhLS0gSHVnZSBzcGlrZWQgcGF1bGRyb25zICYgbXVzY3VsYXIgZ2F1bnRsZXRzIC0tPgogIDxnIHN0cm9rZT0iIzI5MTUxMiIgc3Ryb2tlLXdpZHRoPSI3IiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxwYXRoIGQ9Ik0zNiAxMjAgQzM0IDg4IDc4IDg2IDkwIDExNiBMNzYgMTQ0IEw0MCAxMzggWiIgZmlsbD0idXJsKCNja1N0ZWVsKSIvPgogICAgPHBhdGggZD0iTTIyNCAxMjAgQzIyNiA4OCAxODIgODYgMTcwIDExNiBMMTg0IDE0NCBMMjIwIDEzOCBaIiBmaWxsPSJ1cmwoI2NrU3RlZWwpIi8+CiAgICA8cG9seWdvbiBwb2ludHM9IjM2LDEwOCAxOCw5MiA1MCw5NCIgZmlsbD0idXJsKCNja0dvbGQpIi8+CiAgICA8cG9seWdvbiBwb2ludHM9IjIyNCwxMDggMjQyLDkyIDIxMCw5NCIgZmlsbD0idXJsKCNja0dvbGQpIi8+CiAgICA8ZWxsaXBzZSBjeD0iNTIiIGN5PSIxNjQiIHJ4PSIyMiIgcnk9IjIwIiBmaWxsPSJ1cmwoI2NrU3RlZWwpIi8+CiAgICA8ZWxsaXBzZSBjeD0iMjA2IiBjeT0iMTY0IiByeD0iMjIiIHJ5PSIyMCIgZmlsbD0idXJsKCNja1N0ZWVsKSIvPgogIDwvZz4KICA8IS0tIE1lZGlldmFsIGhvcm5lZCBncmVhdC1oZWxtIHdpdGggcmVkIHBsdW1lIC0tPgogIDxwYXRoIGQ9Ik0xMzAgMTYgQzExMiAyMiAxMDQgMzggMTEyIDUyIEwxNDggNTIgQzE1NiAzOCAxNDggMjIgMTMwIDE2IFoiIGZpbGw9IiNkYzI2MjYiIHN0cm9rZT0iIzI5MTUxMiIgc3Ryb2tlLXdpZHRoPSI1LjUiLz4KICA8cGF0aCBkPSJNOTAgNTQgQzY4IDQyIDYyIDI4IDc0IDIyIEM4MiAzMiA5MCAzOCAxMDIgNDIgWiIgZmlsbD0idXJsKCNja0dvbGQpIiBzdHJva2U9IiMyOTE1MTIiIHN0cm9rZS13aWR0aD0iNS41IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPHBhdGggZD0iTTE3MCA1NCBDMTkyIDQyIDE5OCAyOCAxODYgMjIgQzE3OCAzMiAxNzAgMzggMTU4IDQyIFoiIGZpbGw9InVybCgjY2tHb2xkKSIgc3Ryb2tlPSIjMjkxNTEyIiBzdHJva2Utd2lkdGg9IjUuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxyZWN0IHg9Ijg2IiB5PSI0MiIgd2lkdGg9Ijg4IiBoZWlnaHQ9IjcyIiByeD0iMjYiIGZpbGw9InVybCgjY2tTdGVlbCkiIHN0cm9rZT0iIzI5MTUxMiIgc3Ryb2tlLXdpZHRoPSI3LjUiLz4KICA8cmVjdCB4PSI5NiIgeT0iNjgiIHdpZHRoPSI2OCIgaGVpZ2h0PSIyMiIgcng9IjgiIGZpbGw9IiMxODEyMWUiIHN0cm9rZT0iIzI5MTUxMiIgc3Ryb2tlLXdpZHRoPSI0Ii8+CiAgPCEtLSBHbG93aW5nIGZpZXJjZSB2aXNvciBleWVzIC0tPgogIDxlbGxpcHNlIGN4PSIxMTQiIGN5PSI3OSIgcng9IjkiIHJ5PSI2IiBmaWxsPSIjZmY1ZTU3Ii8+CiAgPGVsbGlwc2UgY3g9IjE0NiIgY3k9Ijc5IiByeD0iOSIgcnk9IjYiIGZpbGw9IiNmZjVlNTciLz4KICA8Y2lyY2xlIGN4PSIxMTQiIGN5PSI3OCIgcj0iMyIgZmlsbD0iI2ZmZiIvPgogIDxjaXJjbGUgY3g9IjE0NiIgY3k9Ijc4IiByPSIzIiBmaWxsPSIjZmZmIi8+CiAgPHBhdGggZD0iTTExNiA5OCBMMTQ0IDk4IE0xMjIgMTA1IEwxMzggMTA1IiBzdHJva2U9IiM0NzU1NjkiIHN0cm9rZS13aWR0aD0iNCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+Cjwvc3ZnPg==","mummy":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ibXVXcmFwIiBjeD0iNDAlIiBjeT0iMzAlIiByPSI3MiUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmMGNjIi8+PHN0b3Agb2Zmc2V0PSI1NSUiIHN0b3AtY29sb3I9IiNkZGI2N2YiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNhODdjNGEiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgPC9kZWZzPgogIDwhLS0gVHJhaWxpbmcgYmFuZGFnZSByaWJib24gLS0+CiAgPHBhdGggZD0iTTE3NiAxNTQgQzIwOCAxNTYgMjI2IDE3OCAyMTQgMTk4IEMyMDYgMjEwIDE5MiAyMDQgMTk2IDE5MCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjNGEyYjE2IiBzdHJva2Utd2lkdGg9IjE1IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8cGF0aCBkPSJNMTc2IDE1NCBDMjA4IDE1NiAyMjYgMTc4IDIxNCAxOTggQzIwNiAyMTAgMTkyIDIwNCAxOTYgMTkwIiBmaWxsPSJub25lIiBzdHJva2U9IiNlM2JlOGEiIHN0cm9rZS13aWR0aD0iNyIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgPCEtLSBMZWdzIC0tPgogIDxnIHN0cm9rZT0iIzRhMmIxNiIgc3Ryb2tlLXdpZHRoPSI3IiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxyZWN0IHg9Ijg4IiB5PSIxODIiIHdpZHRoPSIzMiIgaGVpZ2h0PSI0OCIgcng9IjE0IiBmaWxsPSJ1cmwoI211V3JhcCkiLz4KICAgIDxyZWN0IHg9IjE0MCIgeT0iMTgyIiB3aWR0aD0iMzIiIGhlaWdodD0iNDgiIHJ4PSIxNCIgZmlsbD0idXJsKCNtdVdyYXApIi8+CiAgPC9nPgogIDwhLS0gQ2h1YmJ5IGJhbmRhZ2VkIHRvcnNvIC0tPgogIDxwYXRoIGQ9Ik04MCAxMTIgUTEzMCA5OCAxODAgMTEyIEwxNzYgMTk0IFExMzAgMjA2IDg0IDE5NCBaIiBmaWxsPSJ1cmwoI211V3JhcCkiIHN0cm9rZT0iIzRhMmIxNiIgc3Ryb2tlLXdpZHRoPSI3LjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8IS0tIEJhbmRhZ2Ugd3JhcCBsaW5lcyBvbiB0b3JzbyAtLT4KICA8ZyBzdHJva2U9IiM3YzU0MmMiIHN0cm9rZS13aWR0aD0iMy44IiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9IjAuNzUiPgogICAgPHBhdGggZD0iTTg0IDEzMCBMMTc2IDEyMiIvPjxwYXRoIGQ9Ik04MiAxNDYgTDE3OCAxNTIiLz48cGF0aCBkPSJNODQgMTY2IEwxNzYgMTYwIi8+PHBhdGggZD0iTTg2IDE4MiBMMTc0IDE4NiIvPgogIDwvZz4KICA8IS0tIE91dHN0cmV0Y2hlZCBtdW1teSBhcm1zIHJlYWNoaW5nIGZvcndhcmQgLS0+CiAgPGcgc3Ryb2tlPSIjNGEyYjE2IiBzdHJva2Utd2lkdGg9IjciIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPGVsbGlwc2UgY3g9IjY0IiBjeT0iMTQ0IiByeD0iMjYiIHJ5PSIyMCIgZmlsbD0idXJsKCNtdVdyYXApIiB0cmFuc2Zvcm09InJvdGF0ZSgtMTggNjQgMTQ0KSIvPgogICAgPGVsbGlwc2UgY3g9IjE5NiIgY3k9IjE0NCIgcng9IjI2IiByeT0iMjAiIGZpbGw9InVybCgjbXVXcmFwKSIgdHJhbnNmb3JtPSJyb3RhdGUoMTggMTk2IDE0NCkiLz4KICAgIDxjaXJjbGUgY3g9IjQ4IiBjeT0iMTU2IiByPSIxNCIgZmlsbD0iI2YzZDhhOCIvPgogICAgPGNpcmNsZSBjeD0iMjEyIiBjeT0iMTU2IiByPSIxNCIgZmlsbD0iI2YzZDhhOCIvPgogIDwvZz4KICA8IS0tIEJhbmRhZ2VkIGhlYWQgLS0+CiAgPGVsbGlwc2UgY3g9IjEzMCIgY3k9Ijc2IiByeD0iNTAiIHJ5PSI0NiIgZmlsbD0idXJsKCNtdVdyYXApIiBzdHJva2U9IiM0YTJiMTYiIHN0cm9rZS13aWR0aD0iNy41Ii8+CiAgPGcgc3Ryb2tlPSIjN2M1NDJjIiBzdHJva2Utd2lkdGg9IjMuNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjcyIj4KICAgIDxwYXRoIGQ9Ik04OCA1NCBMMTcyIDQ4Ii8+PHBhdGggZD0iTTg0IDEwMiBMMTc2IDk2Ii8+PHBhdGggZD0iTTkyIDExMiBMMTY4IDExNCIvPgogIDwvZz4KICA8IS0tIERhcmsgaG9sbG93IGV5ZSBzbGl0ICYgY3V0ZSBiaWcgZGFyayBleWVzIC0tPgogIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSI3NiIgcng9IjM4IiByeT0iMTgiIGZpbGw9IiMyMzE0MGUiLz4KICA8ZWxsaXBzZSBjeD0iMTEwIiBjeT0iNzYiIHJ4PSIxMiIgcnk9IjEzIiBmaWxsPSIjMGQwODA2Ii8+CiAgPGVsbGlwc2UgY3g9IjE1MCIgY3k9Ijc2IiByeD0iMTIiIHJ5PSIxMyIgZmlsbD0iIzBkMDgwNiIvPgogIDxjaXJjbGUgY3g9IjExMiIgY3k9Ijc0IiByPSI0IiBmaWxsPSIjZmZmMDk5Ii8+CiAgPGNpcmNsZSBjeD0iMTQ4IiBjeT0iNzQiIHI9IjQiIGZpbGw9IiNmZmYwOTkiLz4KPC9zdmc+","mummycat":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ibWNXcmFwIiBjeD0iNDIlIiBjeT0iMzAlIiByPSI3MiUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmNGQ2Ii8+PHN0b3Agb2Zmc2V0PSI1NSUiIHN0b3AtY29sb3I9IiNlM2MyOGUiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNiMzg4NTIiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgPC9kZWZzPgogIDwhLS0gQ3VydmVkIGJhbmRhZ2VkIGNhdCB0YWlsIC0tPgogIDxwYXRoIGQ9Ik0xNjggMjAyIEMyMDYgMjA2IDIzMiAxODggMjI4IDE2NCBDMjI2IDE1MiAyMTIgMTU0IDIxMCAxNjYgQzIwOCAxODAgMTkyIDE4OCAxNjggMTg4IFoiIGZpbGw9InVybCgjbWNXcmFwKSIgc3Ryb2tlPSIjNGEyYjE2IiBzdHJva2Utd2lkdGg9IjciIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8IS0tIEN1dGUgY2h1bmt5IGNhdCBsZWdzIHdpdGggdGlueSBjbGF3cyAtLT4KICA8ZyBzdHJva2U9IiM0YTJiMTYiIHN0cm9rZS13aWR0aD0iNi41IiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxlbGxpcHNlIGN4PSI5NCIgY3k9IjIxMiIgcng9IjI0IiByeT0iMjAiIGZpbGw9InVybCgjbWNXcmFwKSIvPgogICAgPGVsbGlwc2UgY3g9IjE2NiIgY3k9IjIxMiIgcng9IjI0IiByeT0iMjAiIGZpbGw9InVybCgjbWNXcmFwKSIvPgogIDwvZz4KICA8IS0tIFBsdW1wIGJhbmRhZ2VkIGNhdCBib2R5IC0tPgogIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSIxNzAiIHJ4PSI1NCIgcnk9IjUyIiBmaWxsPSJ1cmwoI21jV3JhcCkiIHN0cm9rZT0iIzRhMmIxNiIgc3Ryb2tlLXdpZHRoPSI3LjUiLz4KICA8ZyBzdHJva2U9IiM4NTVkMzQiIHN0cm9rZS13aWR0aD0iMy42IiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9IjAuNzIiPgogICAgPHBhdGggZD0iTTg0IDE0NiBMMTc2IDE2MCIvPjxwYXRoIGQ9Ik04MiAxNzQgTDE3OCAxNjIiLz48cGF0aCBkPSJNODYgMTk0IEwxNzQgMTg0Ii8+CiAgPC9nPgogIDwhLS0gUmFpc2VkIGN1dGUga2l0dHkgcGF3cyB3aXRoIHNoYXJwIGxpdHRsZSBjbGF3cyAtLT4KICA8ZyBzdHJva2U9IiM0YTJiMTYiIHN0cm9rZS13aWR0aD0iNi41IiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxlbGxpcHNlIGN4PSI3OCIgY3k9IjE0NCIgcng9IjIwIiByeT0iMTYiIGZpbGw9InVybCgjbWNXcmFwKSIgdHJhbnNmb3JtPSJyb3RhdGUoLTI0IDc4IDE0NCkiLz4KICAgIDxlbGxpcHNlIGN4PSIxODIiIGN5PSIxNDQiIHJ4PSIyMCIgcnk9IjE2IiBmaWxsPSJ1cmwoI21jV3JhcCkiIHRyYW5zZm9ybT0icm90YXRlKDI0IDE4MiAxNDQpIi8+CiAgPC9nPgogIDxnIGZpbGw9IiNmZmY4ZTciIHN0cm9rZT0iIzRhMmIxNiIgc3Ryb2tlLXdpZHRoPSIyLjUiPgogICAgPHBvbHlnb24gcG9pbnRzPSI2NiwxNTQgNjIsMTYzIDcyLDE1OCIvPjxwb2x5Z29uIHBvaW50cz0iNzgsMTU2IDc3LDE2NiA4NCwxNTgiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iMTk0LDE1NCAxOTgsMTYzIDE4OCwxNTgiLz48cG9seWdvbiBwb2ludHM9IjE4MiwxNTYgMTgzLDE2NiAxNzYsMTU4Ii8+CiAgPC9nPgogIDwhLS0gUG9pbnR5IGJhbmRhZ2VkIGNhdCBlYXJzIC0tPgogIDxnIHN0cm9rZT0iIzRhMmIxNiIgc3Ryb2tlLXdpZHRoPSI3IiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxwb2x5Z29uIHBvaW50cz0iODIsNzYgNzQsMjYgMTE4LDUyIiBmaWxsPSJ1cmwoI21jV3JhcCkiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iMTc4LDc2IDE4NiwyNiAxNDIsNTIiIGZpbGw9InVybCgjbWNXcmFwKSIvPgogICAgPHBvbHlnb24gcG9pbnRzPSI4Nyw2NiA4NCw0MCAxMDgsNTQiIGZpbGw9IiNjNzllNmEiIHN0cm9rZT0ibm9uZSIvPgogICAgPHBvbHlnb24gcG9pbnRzPSIxNzMsNjYgMTc2LDQwIDE1Miw1NCIgZmlsbD0iI2M3OWU2YSIgc3Ryb2tlPSJub25lIi8+CiAgPC9nPgogIDwhLS0gUm91bmQgYmFuZGFnZWQgY2F0IGhlYWQgLS0+CiAgPGVsbGlwc2UgY3g9IjEzMCIgY3k9Ijg2IiByeD0iNTYiIHJ5PSI0NCIgZmlsbD0idXJsKCNtY1dyYXApIiBzdHJva2U9IiM0YTJiMTYiIHN0cm9rZS13aWR0aD0iNy41Ii8+CiAgPGcgc3Ryb2tlPSIjODU1ZDM0IiBzdHJva2Utd2lkdGg9IjMuNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjcyIj4KICAgIDxwYXRoIGQ9Ik04NCA2NCBMMTc2IDYwIi8+PHBhdGggZD0iTTgyIDEwOCBMMTc4IDEwMiIvPgogIDwvZz4KICA8IS0tIEJpZyBnbG9zc3kgZGFyayBtdW1teS1jYXQgZXllcyAtLT4KICA8ZWxsaXBzZSBjeD0iMTA0IiBjeT0iODYiIHJ4PSIxNSIgcnk9IjEzIiBmaWxsPSIjMTQwYzA4Ii8+CiAgPGVsbGlwc2UgY3g9IjE1NiIgY3k9Ijg2IiByeD0iMTUiIHJ5PSIxMyIgZmlsbD0iIzE0MGMwOCIvPgogIDxjaXJjbGUgY3g9IjEwMCIgY3k9IjgyIiByPSI0LjUiIGZpbGw9IiNmZmZmZmYiIG9wYWNpdHk9IjAuODUiLz4KICA8Y2lyY2xlIGN4PSIxNTIiIGN5PSI4MiIgcj0iNC41IiBmaWxsPSIjZmZmZmZmIiBvcGFjaXR5PSIwLjg1Ii8+CiAgPCEtLSBDdXRlIGNyaXNwIHdoaXNrZXJzIC0tPgogIDxnIHN0cm9rZT0iI2ZmZjhlNyIgc3Ryb2tlLXdpZHRoPSIzIiBzdHJva2UtbGluZWNhcD0icm91bmQiPgogICAgPGxpbmUgeDE9IjcyIiB5MT0iOTIiIHgyPSI0NCIgeTI9Ijg4Ii8+PGxpbmUgeDE9IjcyIiB5MT0iMTAwIiB4Mj0iNDYiIHkyPSIxMDQiLz4KICAgIDxsaW5lIHgxPSIxODgiIHkxPSI5MiIgeDI9IjIxNiIgeTI9Ijg4Ii8+PGxpbmUgeDE9IjE4OCIgeTE9IjEwMCIgeDI9IjIxNCIgeTI9IjEwNCIvPgogIDwvZz4KPC9zdmc+","giantmummy":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0iZ21XcmFwIiBjeD0iNDIlIiBjeT0iMjglIiByPSI3MiUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZTViZThhIi8+PHN0b3Agb2Zmc2V0PSI1NSUiIHN0b3AtY29sb3I9IiNiNTgzNTAiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiM2ZTQ2MjQiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgICA8bGluZWFyR3JhZGllbnQgaWQ9ImdtT296ZSIgeDE9IjUwJSIgeTE9IjAlIiB4Mj0iNTAlIiB5Mj0iMTAwJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiMzYjJmM2QiLz48c3RvcCBvZmZzZXQ9IjU1JSIgc3RvcC1jb2xvcj0iIzE0MGQxNyIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzA1MDMwNyIvPgogICAgPC9saW5lYXJHcmFkaWVudD4KICA8L2RlZnM+CiAgPCEtLSBGbHlpbmcgY3Vyc2VkIGJhbmRhZ2UgdGFpbHMgLS0+CiAgPHBhdGggZD0iTTUyIDE0NiBRMjAgMTU4IDI4IDE4OCBNMjA4IDEzNiBRMjQwIDE0NCAyMzQgMTc2IiBmaWxsPSJub25lIiBzdHJva2U9IiMzYjFlMGUiIHN0cm9rZS13aWR0aD0iMTUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik01MiAxNDYgUTIwIDE1OCAyOCAxODggTTIwOCAxMzYgUTI0MCAxNDQgMjM0IDE3NiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjYzc5NTVkIiBzdHJva2Utd2lkdGg9IjciIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogIDwhLS0gV2lkZSBwb3dlcmZ1bCBib3NzIHN0YW5jZSBsZWdzIC0tPgogIDxnIHN0cm9rZT0iIzNiMWUwZSIgc3Ryb2tlLXdpZHRoPSI3LjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPHBhdGggZD0iTTc0IDE4NiBMNjYgMjMyIEwxMTQgMjMyIEwxMjAgMTg4IFoiIGZpbGw9InVybCgjZ21XcmFwKSIvPgogICAgPHBhdGggZD0iTTE4NiAxODYgTDE5NCAyMzIgTDE0NiAyMzIgTDE0MCAxODggWiIgZmlsbD0idXJsKCNnbVdyYXApIi8+CiAgPC9nPgogIDwhLS0gSHVnZSBtdXNjdWxhciBiYW5kYWdlZCB0b3JzbyAtLT4KICA8cGF0aCBkPSJNNTggOTYgUTEzMCA3NCAyMDIgOTYgTDE4NiAxOTYgUTEzMCAyMTAgNzQgMTk2IFoiIGZpbGw9InVybCgjZ21XcmFwKSIgc3Ryb2tlPSIjM2IxZTBlIiBzdHJva2Utd2lkdGg9IjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8ZyBzdHJva2U9IiM1OTM1MTgiIHN0cm9rZS13aWR0aD0iNC4yIiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9IjAuNzgiPgogICAgPHBhdGggZD0iTTY4IDExOCBMMTkyIDEwOCIvPjxwYXRoIGQ9Ik02OCAxMzggTDE5MiAxNDYiLz48cGF0aCBkPSJNNzIgMTYyIEwxODggMTU2Ii8+PHBhdGggZD0iTTc2IDE4MiBMMTg0IDE4OCIvPgogIDwvZz4KICA8IS0tIE1hc3NpdmUgc2hvdWxkZXJzICsgZHJpcHBpbmcgYmxhY2sgc2hhZG93IGNsYXdzIChmYWl0aGZ1bCB0byAzMS5wbmchKSAtLT4KICA8ZyBzdHJva2U9IiMzYjFlMGUiIHN0cm9rZS13aWR0aD0iNyIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+CiAgICA8ZWxsaXBzZSBjeD0iNTIiIGN5PSIxMjQiIHJ4PSIyOCIgcnk9IjI2IiBmaWxsPSJ1cmwoI2dtV3JhcCkiLz4KICAgIDxlbGxpcHNlIGN4PSIyMDgiIGN5PSIxMTYiIHJ4PSIyOCIgcnk9IjI2IiBmaWxsPSJ1cmwoI2dtV3JhcCkiLz4KICA8L2c+CiAgPCEtLSBMZWZ0IG9vemluZyBibGFjayBjbGF3IC0tPgogIDxwYXRoIGQ9Ik0zNiAxNDIgQzI0IDE2NiAyNCAxOTYgMzggMjA2IEw0NCAxODggTDUyIDIxMiBMNjAgMTg4IEw2OCAyMDIgQzc2IDE4MiA2OCAxNTYgNjIgMTQyIFoiIGZpbGw9InVybCgjZ21Pb3plKSIgc3Ryb2tlPSIjMjMxMjJiIiBzdHJva2Utd2lkdGg9IjUuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDwhLS0gUmlnaHQgcmFpc2VkIG9vemluZyBibGFjayBjbGF3IC0tPgogIDxwYXRoIGQ9Ik0yMDIgOTQgQzIxMCA2NiAyMjYgNDggMjM4IDU2IEwyMjYgNzggTDI0NiA3MiBMMjI4IDk2IEwyNDQgMTAyIEMyMzQgMTE2IDIxNiAxMTggMjAyIDEwOCBaIiBmaWxsPSJ1cmwoI2dtT296ZSkiIHN0cm9rZT0iIzIzMTIyYiIgc3Ryb2tlLXdpZHRoPSI1LjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8IS0tIFB1cnBsZSBjdXJzZWQgZHJvcGxldHMgLS0+CiAgPGNpcmNsZSBjeD0iMzQiIGN5PSIyMTgiIHI9IjQuNSIgZmlsbD0iIzFlMTAyNCIvPgogIDxjaXJjbGUgY3g9IjIzNCIgY3k9IjQwIiByPSI0LjUiIGZpbGw9IiMxZTEwMjQiLz4KICA8IS0tIEZ1bGx5IHdyYXBwZWQgZXllbGVzcy1teXN0aWMgYm9zcyBtdW1teSBoZWFkIHdpdGggZ2xvd2luZyBjcmFjayAtLT4KICA8ZWxsaXBzZSBjeD0iMTMwIiBjeT0iNjAiIHJ4PSI0MCIgcnk9IjM4IiBmaWxsPSJ1cmwoI2dtV3JhcCkiIHN0cm9rZT0iIzNiMWUwZSIgc3Ryb2tlLXdpZHRoPSI3LjUiLz4KICA8ZyBzdHJva2U9IiM1OTM1MTgiIHN0cm9rZS13aWR0aD0iNCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIj4KICAgIDxwYXRoIGQ9Ik05NCA0NiBMMTY2IDM4Ii8+PHBhdGggZD0iTTkyIDY0IEwxNjggNTgiLz48cGF0aCBkPSJNOTggODAgTDE2MiA3NiIvPgogIDwvZz4KICA8IS0tIE1lbmFjaW5nIGdvbGRlbi1lbWJlciBnbG93IHBlZWtpbmcgdGhyb3VnaCBiYW5kYWdlIGdhcCAtLT4KICA8Y2lyY2xlIGN4PSIxMTYiIGN5PSI1NiIgcj0iNSIgZmlsbD0iI2ZmOWYxYyIvPgogIDxjaXJjbGUgY3g9IjE0NCIgY3k9IjU2IiByPSI1IiBmaWxsPSIjZmY5ZjFjIi8+Cjwvc3ZnPg==","brilly":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0iYnJQZXRhbCIgY3g9IjUwJSIgY3k9IjM1JSIgcj0iNzAlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2ZmZmVmNSIvPjxzdG9wIG9mZnNldD0iNzIlIiBzdG9wLWNvbG9yPSIjZjVlNmNjIi8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjZTVhMDhjIi8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPHJhZGlhbEdyYWRpZW50IGlkPSJickJvbWIiIGN4PSIzNSUiIGN5PSIzMCUiIHI9IjcwJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmZmZmYiLz48c3RvcCBvZmZzZXQ9IjY1JSIgc3RvcC1jb2xvcj0iI2UyZThmMCIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzk0YTNiOCIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICA8L2RlZnM+CiAgPCEtLSBWaW5lLXdyYXBwZWQgbGVncyAtLT4KICA8ZyBzdHJva2U9IiMzZDI0MTIiIHN0cm9rZS13aWR0aD0iNi41IiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxyZWN0IHg9Ijk2IiB5PSIxODIiIHdpZHRoPSIyNiIgaGVpZ2h0PSI0NiIgcng9IjEyIiBmaWxsPSIjOWVhMzZjIi8+CiAgICA8cmVjdCB4PSIxMzgiIHk9IjE4MiIgd2lkdGg9IjI2IiBoZWlnaHQ9IjQ2IiByeD0iMTIiIGZpbGw9IiM5ZWEzNmMiLz4KICAgIDxwYXRoIGQ9Ik05NCAxOTggTDEyNCAyMDYgTTk0IDIxNCBMMTI0IDIyMCBNMTM2IDE5NiBMMTY2IDIwNiBNMTM2IDIxMiBMMTY2IDIyMCIgc3Ryb2tlPSIjM2Y2YjMyIiBzdHJva2Utd2lkdGg9IjQuNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgPC9nPgogIDwhLS0gQnJvd24gdHVuaWMgLS0+CiAgPHBhdGggZD0iTTg0IDEyOCBRMTMwIDExNiAxNzYgMTI4IEwxODQgMTkwIFExMzAgMTk4IDc2IDE5MCBaIiBmaWxsPSIjYjk4ZDVjIiBzdHJva2U9IiMzZDI0MTIiIHN0cm9rZS13aWR0aD0iNyIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDwhLS0gTGVhZnkgY29sbGFyIC0tPgogIDxwYXRoIGQ9Ik03MiAxMzIgUTEwMCAxMTAgMTMwIDEyOCBRMTYwIDExMCAxODggMTMyIFExNjYgMTQ0IDEzMCAxMzYgUTk0IDE0NCA3MiAxMzIgWiIgZmlsbD0iIzRmODA0MiIgc3Ryb2tlPSIjM2QyNDEyIiBzdHJva2Utd2lkdGg9IjYiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8IS0tIEZsb3dlciBwZXRhbHMgcmluZyBhcm91bmQgaGVhZCAtLT4KICA8ZyBmaWxsPSJ1cmwoI2JyUGV0YWwpIiBzdHJva2U9IiMzZDI0MTIiIHN0cm9rZS13aWR0aD0iNS41IiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSIzNCIgcng9IjE2IiByeT0iMjYiLz4KICAgIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSIxMjYiIHJ4PSIxNCIgcnk9IjIyIi8+CiAgICA8ZWxsaXBzZSBjeD0iODIiIGN5PSI4MCIgcng9IjI2IiByeT0iMTUiLz4KICAgIDxlbGxpcHNlIGN4PSIxNzgiIGN5PSI4MCIgcng9IjI2IiByeT0iMTUiLz4KICAgIDxlbGxpcHNlIGN4PSI5NiIgY3k9IjQ2IiByeD0iMTYiIHJ5PSIyNCIgdHJhbnNmb3JtPSJyb3RhdGUoLTQyIDk2IDQ2KSIvPgogICAgPGVsbGlwc2UgY3g9IjE2NCIgY3k9IjQ2IiByeD0iMTYiIHJ5PSIyNCIgdHJhbnNmb3JtPSJyb3RhdGUoNDIgMTY0IDQ2KSIvPgogICAgPGVsbGlwc2UgY3g9Ijk2IiBjeT0iMTEyIiByeD0iMTUiIHJ5PSIyMiIgdHJhbnNmb3JtPSJyb3RhdGUoNDIgOTYgMTEyKSIvPgogICAgPGVsbGlwc2UgY3g9IjE2NCIgY3k9IjExMiIgcng9IjE1IiByeT0iMjIiIHRyYW5zZm9ybT0icm90YXRlKC00MiAxNjQgMTEyKSIvPgogIDwvZz4KICA8IS0tIFJvdW5kIGNyZWFtIGZsb3dlciBmYWNlIC0tPgogIDxjaXJjbGUgY3g9IjEzMCIgY3k9IjgwIiByPSIzNiIgZmlsbD0iI2Y1ZTZjYyIgc3Ryb2tlPSIjM2QyNDEyIiBzdHJva2Utd2lkdGg9IjYuNSIvPgogIDxlbGxpcHNlIGN4PSIxMTYiIGN5PSI4MCIgcng9IjYuNSIgcnk9IjEwIiBmaWxsPSIjMTgxMDBjIi8+CiAgPGVsbGlwc2UgY3g9IjE0NCIgY3k9IjgwIiByeD0iNi41IiByeT0iMTAiIGZpbGw9IiMxODEwMGMiLz4KICA8Y2lyY2xlIGN4PSIxMTQiIGN5PSI3NiIgcj0iMi41IiBmaWxsPSIjZmZmIi8+CiAgPGNpcmNsZSBjeD0iMTQyIiBjeT0iNzYiIHI9IjIuNSIgZmlsbD0iI2ZmZiIvPgogIDwhLS0gQ3V0ZSB3aGl0ZSBib21iIGhlbGQgaW4gZnJvbnQgKGZhaXRoZnVsIHRvIDMyLnBuZyEpIC0tPgogIDxwYXRoIGQ9Ik0xMzYgMTM0IFExNDYgMTIyIDE1MiAxMjgiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2Q5NzcwNiIgc3Ryb2tlLXdpZHRoPSI0LjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogIDxjaXJjbGUgY3g9IjE1NCIgY3k9IjEyOCIgcj0iNSIgZmlsbD0iI2ZkZTA0NyIvPgogIDxyZWN0IHg9IjEyMiIgeT0iMTMyIiB3aWR0aD0iMTYiIGhlaWdodD0iMTAiIHJ4PSIzIiBmaWxsPSIjY2JkNWUxIiBzdHJva2U9IiMzZDI0MTIiIHN0cm9rZS13aWR0aD0iNCIvPgogIDxjaXJjbGUgY3g9IjEzMCIgY3k9IjE2NiIgcj0iMjgiIGZpbGw9InVybCgjYnJCb21iKSIgc3Ryb2tlPSIjM2QyNDEyIiBzdHJva2Utd2lkdGg9IjYiLz4KICA8ZWxsaXBzZSBjeD0iMTIyIiBjeT0iMTY0IiByeD0iMy41IiByeT0iNi41IiBmaWxsPSIjMWUyOTNiIi8+CiAgPGVsbGlwc2UgY3g9IjEzOCIgY3k9IjE2NCIgcng9IjMuNSIgcnk9IjYuNSIgZmlsbD0iIzFlMjkzYiIvPgogIDwhLS0gTGl0dGxlIGhhbmRzIGh1Z2dpbmcgdGhlIGJvbWIgLS0+CiAgPGVsbGlwc2UgY3g9Ijk4IiBjeT0iMTY0IiByeD0iMTQiIHJ5PSIxMSIgZmlsbD0iI2M5OWM2OCIgc3Ryb2tlPSIjM2QyNDEyIiBzdHJva2Utd2lkdGg9IjUuNSIvPgogIDxlbGxpcHNlIGN4PSIxNjIiIGN5PSIxNjQiIHJ4PSIxNCIgcnk9IjExIiBmaWxsPSIjYzk5YzY4IiBzdHJva2U9IiMzZDI0MTIiIHN0cm9rZS13aWR0aD0iNS41Ii8+Cjwvc3ZnPg==","rosevine":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0icnZIZWFkIiBjeD0iNDIlIiBjeT0iMzIlIiByPSI3MCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZjdiYTg2Ii8+PHN0b3Agb2Zmc2V0PSI2MCUiIHN0b3AtY29sb3I9IiNkNjgyNTYiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiM5ZTRkMzIiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgPC9kZWZzPgogIDwhLS0gU2xlZWsgc3dvcmQgaGVsZCBvbiBsZWZ0IC0tPgogIDxnIHN0cm9rZT0iIzM4MjAxNSIgc3Ryb2tlLXdpZHRoPSI1LjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPHBvbHlnb24gcG9pbnRzPSI3MiwxNzQgMzQsMjM0IDQ2LDIzOCA4MiwxNzgiIGZpbGw9IiNlMmU4ZjAiLz4KICAgIDxsaW5lIHgxPSI2NCIgeTE9IjE2OCIgeDI9Ijg4IiB5Mj0iMTgwIiBzdHJva2U9IiNlYWIzMDgiIHN0cm9rZS13aWR0aD0iOCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgPC9nPgogIDwhLS0gQ29pbGVkIHRob3JueSBncmVlbiB2aW5lIGxlZ3MgLS0+CiAgPGcgc3Ryb2tlPSIjMzgyMDE1IiBzdHJva2Utd2lkdGg9IjYuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+CiAgICA8cGF0aCBkPSJNMTA0IDE3OCBDOTggMjAyIDEwOCAyMjggMTE4IDIzMiBMMTQyIDIzMiBDMTUyIDIyOCAxNjIgMjAyIDE1NiAxNzggWiIgZmlsbD0iIzZiODU0NCIvPgogICAgPHBhdGggZD0iTTk4IDE5MCBRMTMwIDIwMiAxNjIgMTkwIE0xMDIgMjEyIFExMzAgMjIyIDE1OCAyMTIiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzQ1NWUyOCIgc3Ryb2tlLXdpZHRoPSI2IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8L2c+CiAgPCEtLSBDcmVhbSBsYWNlZCBhZHZlbnR1cmUgdHVuaWMgKyBiZWx0ICsgcG91Y2ggLS0+CiAgPHBhdGggZD0iTTg0IDExNCBRMTMwIDEwNCAxNzYgMTE0IEwxODIgMTg0IFExMzAgMTk0IDc4IDE4NCBaIiBmaWxsPSIjZThlMWQ1IiBzdHJva2U9IiMzODIwMTUiIHN0cm9rZS13aWR0aD0iNyIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik0xMzAgMTEyIEwxMzAgMTg2IiBzdHJva2U9IiM3YzRhNDIiIHN0cm9rZS13aWR0aD0iNC41Ii8+CiAgPHBhdGggZD0iTTEyMiAxMjQgTDEzOCAxMjIgTTEyMiAxMzYgTDEzOCAxMzgiIHN0cm9rZT0iIzdjNGE0MiIgc3Ryb2tlLXdpZHRoPSI0IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8cGF0aCBkPSJNODIgMTU4IFExMzAgMTY4IDE3OCAxNTggTDE3OCAxNzIgUTEzMCAxODIgODIgMTcyIFoiIGZpbGw9IiM3YzRhNDIiIHN0cm9rZT0iIzM4MjAxNSIgc3Ryb2tlLXdpZHRoPSI0LjUiLz4KICA8cmVjdCB4PSIxNTAiIHk9IjE1NiIgd2lkdGg9IjIyIiBoZWlnaHQ9IjIwIiByeD0iNSIgZmlsbD0iIzljNzM1OCIgc3Ryb2tlPSIjMzgyMDE1IiBzdHJva2Utd2lkdGg9IjQuNSIvPgogIDwhLS0gQXJtcyAtLT4KICA8ZyBzdHJva2U9IiMzODIwMTUiIHN0cm9rZS13aWR0aD0iNi41IiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxlbGxpcHNlIGN4PSI3NiIgY3k9IjE1MCIgcng9IjE1IiByeT0iMjQiIGZpbGw9IiNlOGUxZDUiIHRyYW5zZm9ybT0icm90YXRlKDE0IDc2IDE1MCkiLz4KICAgIDxlbGxpcHNlIGN4PSIxODQiIGN5PSIxNTAiIHJ4PSIxNSIgcnk9IjI0IiBmaWxsPSIjZThlMWQ1IiB0cmFuc2Zvcm09InJvdGF0ZSgtMTQgMTg0IDE1MCkiLz4KICAgIDxjaXJjbGUgY3g9IjcyIiBjeT0iMTcyIiByPSIxMSIgZmlsbD0iIzUyMzIyZCIvPgogICAgPGNpcmNsZSBjeD0iMTg4IiBjeT0iMTcyIiByPSIxMSIgZmlsbD0iIzUyMzIyZCIvPgogIDwvZz4KICA8IS0tIEdyZWVuIHNlcGFsIGxlYXZlcyB1bmRlciByb3NlIGhlYWQgLS0+CiAgPHBhdGggZD0iTTg0IDEwNCBMNjQgOTggTDgyIDExNCBNMTc2IDEwNCBMMTk2IDk4IEwxNzggMTE0IiBmaWxsPSIjNGY2ZDM2IiBzdHJva2U9IiMzODIwMTUiIHN0cm9rZS13aWR0aD0iNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDwhLS0gU2N1bHB0ZWQgcGVhY2gtcm9zZSBidWQgaGVhZCAoZmFpdGhmdWwgdG8gMzMucG5nISkgLS0+CiAgPHBhdGggZD0iTTc4IDcyIEM3NiAzNCAxMDYgMjQgMTMwIDI0IEMxNTQgMjQgMTg0IDM0IDE4MiA3MiBDMTgwIDEwMCAxNTggMTEyIDEzMCAxMTIgQzEwMiAxMTIgODAgMTAwIDc4IDcyIFoiIGZpbGw9InVybCgjcnZIZWFkKSIgc3Ryb2tlPSIjMzgyMDE1IiBzdHJva2Utd2lkdGg9IjcuNSIvPgogIDwhLS0gUm9zZSBwZXRhbCBzd2lybCBvbiB0b3AgLS0+CiAgPHBhdGggZD0iTTEwOCAzOCBRMTMwIDI2IDE1MiAzOCBRMTM4IDQ4IDEyMiA0NCBRMTMwIDM2IDEzNiA0MCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjN2MzODIyIiBzdHJva2Utd2lkdGg9IjQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik05MCA1NCBRODQgNzQgOTYgOTYgTTE3MCA1NCBRMTc2IDc0IDE2NCA5NiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjN2MzODIyIiBzdHJva2Utd2lkdGg9IjMuOCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgPCEtLSBFeHByZXNzaXZlIGRhcmsgYW5nbGVkIGV5ZXMgLS0+CiAgPGVsbGlwc2UgY3g9IjEwNiIgY3k9Ijc2IiByeD0iMTAiIHJ5PSIxNSIgZmlsbD0iIzE0MGMwYSIgdHJhbnNmb3JtPSJyb3RhdGUoLTE2IDEwNiA3NikiLz4KICA8ZWxsaXBzZSBjeD0iMTU0IiBjeT0iNzYiIHJ4PSIxMCIgcnk9IjE1IiBmaWxsPSIjMTQwYzBhIiB0cmFuc2Zvcm09InJvdGF0ZSgxNiAxNTQgNzYpIi8+CiAgPGNpcmNsZSBjeD0iMTA0IiBjeT0iNzEiIHI9IjMiIGZpbGw9IiNmZmYiIG9wYWNpdHk9IjAuOCIvPgogIDxjaXJjbGUgY3g9IjE1MiIgY3k9IjcxIiByPSIzIiBmaWxsPSIjZmZmIiBvcGFjaXR5PSIwLjgiLz4KPC9zdmc+","sundead":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ic2RGYWNlIiBjeD0iNTAlIiBjeT0iNDUlIiByPSI2MCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjM2EzMzMwIi8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMTQxMTEwIi8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogIDwvZGVmcz4KICA8IS0tIEJhcmsgJiB2aW5lIGxlZ3MgLS0+CiAgPGcgc3Ryb2tlPSIjMjkxYTEyIiBzdHJva2Utd2lkdGg9IjYuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+CiAgICA8cmVjdCB4PSI5NiIgeT0iMTg2IiB3aWR0aD0iMjQiIGhlaWdodD0iNDQiIHJ4PSIxMCIgZmlsbD0iIzU5M2UyZSIvPgogICAgPHJlY3QgeD0iMTQwIiB5PSIxODYiIHdpZHRoPSIyNCIgaGVpZ2h0PSI0NCIgcng9IjEwIiBmaWxsPSIjNTkzZTJlIi8+CiAgICA8cGF0aCBkPSJNOTQgMjAyIEwxMjIgMjEyIE0xMzggMjA2IEwxNjYgMTk2IiBzdHJva2U9IiM1YzdjMzgiIHN0cm9rZS13aWR0aD0iNC41IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8L2c+CiAgPCEtLSBBcHJvbiBkcmVzcyAtLT4KICA8cGF0aCBkPSJNOTQgMTI0IEwxNjYgMTI0IEwxNzggMTk2IFExMzAgMjA0IDgyIDE5NiBaIiBmaWxsPSIjZDljZmMzIiBzdHJva2U9IiMyOTFhMTIiIHN0cm9rZS13aWR0aD0iNyIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik04OCAxNjQgTDE3MiAxNjQgTDE3OCAxOTYgUTEzMCAyMDQgODIgMTk2IFoiIGZpbGw9IiNhODhlN2IiIHN0cm9rZT0iIzI5MWExMiIgc3Ryb2tlLXdpZHRoPSI1LjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8IS0tIFZpbmUgYXJtcyArIHJpc2luZyBibGFjayBjdXJzZWQgd2lzcHMgLS0+CiAgPGcgc3Ryb2tlPSIjMjkxYTEyIiBzdHJva2Utd2lkdGg9IjYuNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIj4KICAgIDxwYXRoIGQ9Ik05MiAxMzYgUTYyIDE1NCA1NCAxNDAiIGZpbGw9Im5vbmUiIHN0cm9rZS13aWR0aD0iMTQiLz4KICAgIDxwYXRoIGQ9Ik05MiAxMzYgUTYyIDE1NCA1NCAxNDAiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzVlNzgzYyIgc3Ryb2tlLXdpZHRoPSI2Ii8+CiAgICA8cGF0aCBkPSJNMTY4IDEzNiBRMTk4IDE1NCAyMDYgMTQwIiBmaWxsPSJub25lIiBzdHJva2Utd2lkdGg9IjE0Ii8+CiAgICA8cGF0aCBkPSJNMTY4IDEzNiBRMTk4IDE1NCAyMDYgMTQwIiBmaWxsPSJub25lIiBzdHJva2U9IiM1ZTc4M2MiIHN0cm9rZS13aWR0aD0iNiIvPgogIDwvZz4KICA8IS0tIFNwb29reSBibGFjayBzaGFkb3cgZmxhbWUgd2lzcHMgb24gYm90aCBoYW5kcyAtLT4KICA8cGF0aCBkPSJNNDAgMTQ0IEMzNCAxMjAgNDggMTA2IDQ2IDkyIEM1OCAxMDQgNjIgMTIyIDY2IDE0MCBaIiBmaWxsPSIjMTgxMjFmIiBzdHJva2U9IiMwMDAiIHN0cm9rZS13aWR0aD0iMy41IiBvcGFjaXR5PSIwLjkiLz4KICA8cGF0aCBkPSJNMTk0IDE0MCBDMTk4IDEyMiAyMDIgMTA0IDIxNCA5MiBDMjEyIDEwNiAyMjYgMTIwIDIyMCAxNDQgWiIgZmlsbD0iIzE4MTIxZiIgc3Ryb2tlPSIjMDAwIiBzdHJva2Utd2lkdGg9IjMuNSIgb3BhY2l0eT0iMC45Ii8+CiAgPCEtLSBTdW5mbG93ZXIgcGV0YWxzIHJpbmcgLS0+CiAgPGcgZmlsbD0iI2YwZDliNSIgc3Ryb2tlPSIjM2IyNjE4IiBzdHJva2Utd2lkdGg9IjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPHBvbHlnb24gcG9pbnRzPSIxMzAsMTQgMTQyLDQwIDExOCw0MCIvPgogICAgPHBvbHlnb24gcG9pbnRzPSIxMzAsMTQyIDE0MiwxMTYgMTE4LDExNiIvPgogICAgPHBvbHlnb24gcG9pbnRzPSI2Niw3OCA5Miw2NiA5Miw5MCIvPgogICAgPHBvbHlnb24gcG9pbnRzPSIxOTQsNzggMTY4LDY2IDE2OCw5MCIvPgogICAgPHBvbHlnb24gcG9pbnRzPSI4NCwzMiAxMDgsNDYgOTQsNjAiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iMTc2LDMyIDE1Miw0NiAxNjYsNjAiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iODQsMTI0IDEwOCwxMTAgOTQsOTYiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iMTc2LDEyNCAxNTIsMTEwIDE2Niw5NiIvPgogICAgPHBvbHlnb24gcG9pbnRzPSIxMDYsMjAgMTIyLDQyIDEwNCw0OCIvPgogICAgPHBvbHlnb24gcG9pbnRzPSIxNTQsMjAgMTM4LDQyIDE1Niw0OCIvPgogICAgPHBvbHlnb24gcG9pbnRzPSI3Miw1NCA5Niw1NiA4OCw3MiIvPgogICAgPHBvbHlnb24gcG9pbnRzPSIxODgsNTQgMTY0LDU2IDE3Miw3MiIvPgogICAgPHBvbHlnb24gcG9pbnRzPSI3MiwxMDIgOTYsMTAwIDg4LDg0Ii8+CiAgICA8cG9seWdvbiBwb2ludHM9IjE4OCwxMDIgMTY0LDEwMCAxNzIsODQiLz4KICA8L2c+CiAgPCEtLSBHb2xkZW4gcmltICsgZGFyayBzdW5mbG93ZXIgZmFjZSArIGdsb3dpbmcgcGFsZS1saW1lIGV5ZXMgLS0+CiAgPGNpcmNsZSBjeD0iMTMwIiBjeT0iNzgiIHI9IjQyIiBmaWxsPSIjZTViMzY4IiBzdHJva2U9IiMzYjI2MTgiIHN0cm9rZS13aWR0aD0iNi41Ii8+CiAgPGNpcmNsZSBjeD0iMTMwIiBjeT0iNzgiIHI9IjM0IiBmaWxsPSJ1cmwoI3NkRmFjZSkiLz4KICA8Y2lyY2xlIGN4PSIxMTYiIGN5PSI3OCIgcj0iOCIgZmlsbD0iI2U2ZmY5OSIvPgogIDxjaXJjbGUgY3g9IjE0NCIgY3k9Ijc4IiByPSI4IiBmaWxsPSIjZTZmZjk5Ii8+CiAgPGNpcmNsZSBjeD0iMTE2IiBjeT0iNzgiIHI9IjQuNSIgZmlsbD0iI2ZmZmZmZiIvPgogIDxjaXJjbGUgY3g9IjE0NCIgY3k9Ijc4IiByPSI0LjUiIGZpbGw9IiNmZmZmZmYiLz4KPC9zdmc+","nightmarepumpkin":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ibnBIZWFkIiBjeD0iNDQlIiBjeT0iMzIlIiByPSI3MiUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZiODMwIi8+PHN0b3Agb2Zmc2V0PSI1NSUiIHN0b3AtY29sb3I9IiNmMjZiMWQiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNhODMyMGEiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgICA8bGluZWFyR3JhZGllbnQgaWQ9Im5wQm9keSIgeDE9IjUwJSIgeTE9IjAlIiB4Mj0iNTAlIiB5Mj0iMTAwJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiM1YjNiOGMiLz48c3RvcCBvZmZzZXQ9IjU1JSIgc3RvcC1jb2xvcj0iIzNhMjI2MyIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzFlMTEzOCIvPgogICAgPC9saW5lYXJHcmFkaWVudD4KICA8L2RlZnM+CiAgPCEtLSBUYXR0ZXJlZCBkYXJrIGNsb2FrIGJlaGluZCAtLT4KICA8cGF0aCBkPSJNNjIgMTE0IEwzMCAyMjYgTDY4IDIxNCBMOTYgMjMyIEwxMzAgMjE4IEwxNjQgMjMyIEwxOTIgMjE0IEwyMzAgMjI2IEwxOTggMTE0IFoiIGZpbGw9IiMyOTEyNDIiIHN0cm9rZT0iIzE4MGEyNiIgc3Ryb2tlLXdpZHRoPSI3IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPCEtLSBNdXNjdWxhciBsZWdzIC0tPgogIDxnIHN0cm9rZT0iIzE4MGEyNiIgc3Ryb2tlLXdpZHRoPSI3IiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxwYXRoIGQ9Ik04MiAxODQgTDc0IDIzMiBMMTE0IDIzMiBMMTIwIDE4NiBaIiBmaWxsPSJ1cmwoI25wQm9keSkiLz4KICAgIDxwYXRoIGQ9Ik0xNzggMTg0IEwxODYgMjMyIEwxNDYgMjMyIEwxNDAgMTg2IFoiIGZpbGw9InVybCgjbnBCb2R5KSIvPgogIDwvZz4KICA8IS0tIEh1bGtpbmcgbXVzY3VsYXIgaHVtYW5vaWQgdG9yc28gLS0+CiAgPHBhdGggZD0iTTYwIDExMiBRMTMwIDkyIDIwMCAxMTIgTDE4MiAxOTAgUTEzMCAyMDQgNzggMTkwIFoiIGZpbGw9InVybCgjbnBCb2R5KSIgc3Ryb2tlPSIjMTgwYTI2IiBzdHJva2Utd2lkdGg9IjcuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDwhLS0gU2N1bHB0ZWQgbXVzY3VsYXIgcGVjcyAmIGdsb3dpbmcgcHVycGxlLW9yYW5nZSBydW5lcyAtLT4KICA8cGF0aCBkPSJNODIgMTMyIFExMDYgMTUwIDEyOCAxMzggUTE1NCAxNTAgMTc4IDEzMiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjMTgwYTI2IiBzdHJva2Utd2lkdGg9IjUuNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgPHBhdGggZD0iTTEwMiAxNTggTDE1OCAxNTggTTEwOCAxNzQgTDE1MiAxNzQgTTEzMCAxMzggTDEzMCAxODYiIHN0cm9rZT0iIzE4MGEyNiIgc3Ryb2tlLXdpZHRoPSI0LjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogIDwhLS0gR2lhbnQgdmluZS13cmFwcGVkIG11c2N1bGFyIGFybXMgJiBmbGFtaW5nIGZpc3RzIC0tPgogIDxnIHN0cm9rZT0iIzE4MGEyNiIgc3Ryb2tlLXdpZHRoPSI3IiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxlbGxpcHNlIGN4PSI0OCIgY3k9IjEzNiIgcng9IjI2IiByeT0iMjQiIGZpbGw9InVybCgjbnBCb2R5KSIvPgogICAgPGVsbGlwc2UgY3g9IjIxMiIgY3k9IjEzNiIgcng9IjI2IiByeT0iMjQiIGZpbGw9InVybCgjbnBCb2R5KSIvPgogICAgPGNpcmNsZSBjeD0iNDQiIGN5PSIxNzQiIHI9IjIyIiBmaWxsPSIjZmY3YjFjIi8+CiAgICA8Y2lyY2xlIGN4PSIyMTYiIGN5PSIxNzQiIHI9IjIyIiBmaWxsPSIjZmY3YjFjIi8+CiAgPC9nPgogIDxjaXJjbGUgY3g9IjQ0IiBjeT0iMTc0IiByPSIxMSIgZmlsbD0iI2ZmZTY2ZCIvPgogIDxjaXJjbGUgY3g9IjIxNiIgY3k9IjE3NCIgcj0iMTEiIGZpbGw9IiNmZmU2NmQiLz4KICA8IS0tIFR3aXN0ZWQgZ3JlZW4gcHVtcGtpbiBzdGVtIC0tPgogIDxwYXRoIGQ9Ik0xMjQgMzggQzEyMCAxOCAxNDQgMTAgMTQ4IDIyIEMxMzggMjQgMTM2IDMyIDEzOCA0MCBaIiBmaWxsPSIjNGY5ZTI4IiBzdHJva2U9IiMyZDE2MGEiIHN0cm9rZS13aWR0aD0iNiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDwhLS0gQmlnIGZpZXJjZSBKYWNrLW8tTGFudGVybiBwdW1wa2luIGhlYWQgLS0+CiAgPGVsbGlwc2UgY3g9IjEzMCIgY3k9Ijc4IiByeD0iNTgiIHJ5PSI0NCIgZmlsbD0idXJsKCNucEhlYWQpIiBzdHJva2U9IiMyZDE2MGEiIHN0cm9rZS13aWR0aD0iNy41Ii8+CiAgPCEtLSBQdW1wa2luIHJpYnMgLS0+CiAgPHBhdGggZD0iTTEwMiAzOCBROTIgNzggMTA0IDExOCBNMTU4IDM4IFExNjggNzggMTU2IDExOCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjOWUzNTBiIiBzdHJva2Utd2lkdGg9IjQuNSIgb3BhY2l0eT0iMC43MiIvPgogIDwhLS0gR2xvd2luZyBjYXJ2ZWQgdHJpYW5nbGUgZXllcyAmIHNpbmlzdGVyIGphZ2dlZCBncmluIC0tPgogIDxwb2x5Z29uIHBvaW50cz0iOTQsNzYgMTE4LDY2IDExNCw4NiIgZmlsbD0iI2ZmZjI2NiIgc3Ryb2tlPSIjMmQxNjBhIiBzdHJva2Utd2lkdGg9IjQuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxwb2x5Z29uIHBvaW50cz0iMTY2LDc2IDE0Miw2NiAxNDYsODYiIGZpbGw9IiNmZmYyNjYiIHN0cm9rZT0iIzJkMTYwYSIgc3Ryb2tlLXdpZHRoPSI0LjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8cG9seWdvbiBwb2ludHM9Ijk0LDk0IDEwNiwxMDQgMTE4LDk2IDEzMCwxMDYgMTQyLDk2IDE1NCwxMDQgMTY2LDk0IDE1NiwxMTIgMTMwLDExNiAxMDQsMTEyIiBmaWxsPSIjZmZmMjY2IiBzdHJva2U9IiMyZDE2MGEiIHN0cm9rZS13aWR0aD0iNC41IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+Cjwvc3ZnPg==","rubyrock":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0icnJTdG9uZSIgY3g9IjM4JSIgY3k9IjI4JSIgcj0iNzIlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2M0YjM5ZSIvPjxzdG9wIG9mZnNldD0iNTUlIiBzdG9wLWNvbG9yPSIjOGM3YTY2Ii8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjNTI0NTM4Ii8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPHJhZGlhbEdyYWRpZW50IGlkPSJyclJ1YnkiIGN4PSI0NiUiIGN5PSI0NCUiIHI9IjU1JSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmYwZDQiLz48c3RvcCBvZmZzZXQ9IjMyJSIgc3RvcC1jb2xvcj0iI2ZmNDc1NyIvPjxzdG9wIG9mZnNldD0iNzUlIiBzdG9wLWNvbG9yPSIjYjkxYzFjIi8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjNDUwYTBhIi8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogIDwvZGVmcz4KICA8IS0tIENodW5reSBlZ2ctc2hhcGVkIHJvY2sgYm9keSAtLT4KICA8cGF0aCBkPSJNNjIgMTI0IEM1NiA4MCA4NiA0MiAxMzAgNDIgQzE3NCA0MiAyMDQgODAgMTk4IDEyNCBDMjAyIDE4NCAxNzYgMjI2IDEzMCAyMjYgQzg0IDIyNiA1OCAxODQgNjIgMTI0IFoiIGZpbGw9InVybCgjcnJTdG9uZSkiIHN0cm9rZT0iIzJlMjQxZCIgc3Ryb2tlLXdpZHRoPSI4IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPCEtLSBSb2NrIGZhY2V0IGNyYWNrIGxpbmVzIC0tPgogIDxnIHN0cm9rZT0iIzNkMzEyOCIgc3Ryb2tlLXdpZHRoPSI0LjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgZmlsbD0ibm9uZSI+CiAgICA8cGF0aCBkPSJNNzQgMTA4IEwxMzAgMTI4IEwxODYgMTA4Ii8+CiAgICA8cGF0aCBkPSJNMTMwIDEyOCBMMTMwIDIyMiIvPgogICAgPHBhdGggZD0iTTg0IDE1NiBMMTMwIDE3NCBMMTc4IDE1MiIvPgogICAgPHBhdGggZD0iTTkyIDU4IEwxMDggNzIgTTE2OCA1OCBMMTUyIDcyIi8+CiAgPC9nPgogIDwhLS0gSGlnaGxpZ2h0IHRvcCByb2NrIC0tPgogIDxwYXRoIGQ9Ik05OCA1NiBRMTMwIDQ4IDE2MiA1NiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZThkY2NiIiBzdHJva2Utd2lkdGg9IjYiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC42NSIvPgogIDwhLS0gR2xvd2luZyBjcmltc29uIHJ1YnkgY3ljbG9wcyBleWUgY2F2aXR5IChmYWl0aGZ1bCB0byAzNi5wbmchKSAtLT4KICA8cG9seWdvbiBwb2ludHM9Ijg4LDk2IDExMiw3NCAxNDgsNzQgMTcyLDk2IDE1MCwxMTQgMTEwLDExNCIgZmlsbD0iIzJiMDYwYSIgc3Ryb2tlPSIjMmUyNDFkIiBzdHJva2Utd2lkdGg9IjYiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8Y2lyY2xlIGN4PSIxMzAiIGN5PSI5NCIgcj0iMjEiIGZpbGw9InVybCgjcnJSdWJ5KSIvPgogIDxwYXRoIGQ9Ik0xMTYgOTQgUTEyNCA4MCAxMzggODYgTTE0MiA5OCBRMTMyIDEwOCAxMTggMTAyIiBmaWxsPSJub25lIiBzdHJva2U9IiNmZmIzYjgiIHN0cm9rZS13aWR0aD0iMyIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjgiLz4KICA8Y2lyY2xlIGN4PSIxMjYiIGN5PSI4OCIgcj0iNSIgZmlsbD0iI2ZmZmZmZiIvPgo8L3N2Zz4=","sapphirock":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ic3JTdG9uZSIgY3g9IjM4JSIgY3k9IjI2JSIgcj0iNzIlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2M5YWQ5MyIvPjxzdG9wIG9mZnNldD0iNTUlIiBzdG9wLWNvbG9yPSIjOGM3MjVjIi8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjNTI0MTMzIi8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPHJhZGlhbEdyYWRpZW50IGlkPSJzckV5ZSIgY3g9IjQ1JSIgY3k9IjQyJSIgcj0iNTUlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2ZmZmZmZiIvPjxzdG9wIG9mZnNldD0iNDAlIiBzdG9wLWNvbG9yPSIjMzhiZGY4Ii8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMWQ0ZWQ4Ii8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogIDwvZGVmcz4KICA8IS0tIEJlbGwtc2hhcGVkIHJvY2sgdG9yc28gLS0+CiAgPHBhdGggZD0iTTY4IDEyMiBRMTMwIDEwOCAxOTIgMTIyIEwyMDQgMjIyIFExMzAgMjM0IDU2IDIyMiBaIiBmaWxsPSJ1cmwoI3NyU3RvbmUpIiBzdHJva2U9IiMyZTIyMTkiIHN0cm9rZS13aWR0aD0iOCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik03NiAxNDYgTDEyNCAxNTYgTDE4NiAxNDIgTTEyNCAxNTYgTDExOCAyMjIgTTE1NiAxNTAgTDE2NCAyMjIiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzQ3MzYyOSIgc3Ryb2tlLXdpZHRoPSI0IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8IS0tIFJvdW5kIHN0b25lIGhlYWQgLS0+CiAgPGNpcmNsZSBjeD0iMTMwIiBjeT0iODQiIHI9IjQ2IiBmaWxsPSJ1cmwoI3NyU3RvbmUpIiBzdHJva2U9IiMyZTIyMTkiIHN0cm9rZS13aWR0aD0iNy41Ii8+CiAgPCEtLSBEYXJrIHZpc29yIGJhbmQgJiBnbG93aW5nIGVsZWN0cmljLWJsdWUgY3JhY2tzIC0tPgogIDxwYXRoIGQ9Ik05MCA3OCBRMTMwIDY4IDE3MCA3OCBMMTY4IDk4IFExMzAgODggOTIgOTggWiIgZmlsbD0iIzEyMTgyOSIvPgogIDxwYXRoIGQ9Ik05MiA2NCBMMTA4IDgyIEw5NCAxMDQgTTE2OCA2NCBMMTUyIDgyIEwxNjYgMTA0IiBmaWxsPSJub25lIiBzdHJva2U9IiMzOGJkZjgiIHN0cm9rZS13aWR0aD0iNC41IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8IS0tIFR3aW4gZ2xvd2luZyBzYXBwaGlyZSBvcmJzIC0tPgogIDxjaXJjbGUgY3g9IjExMCIgY3k9Ijg1IiByPSIxNCIgZmlsbD0idXJsKCNzckV5ZSkiLz4KICA8Y2lyY2xlIGN4PSIxNTAiIGN5PSI4NSIgcj0iMTQiIGZpbGw9InVybCgjc3JFeWUpIi8+CiAgPGNpcmNsZSBjeD0iMTA2IiBjeT0iODEiIHI9IjQiIGZpbGw9IiNmZmZmZmYiLz4KICA8Y2lyY2xlIGN4PSIxNDYiIGN5PSI4MSIgcj0iNCIgZmlsbD0iI2ZmZmZmZiIvPgogIDwhLS0gRmxvYXRpbmcgY2h1bmt5IHJvY2sgZmlzdHMgKGZhaXRoZnVsIHRvIDM3LnBuZyEpIC0tPgogIDxnIHN0cm9rZT0iIzJlMjIxOSIgc3Ryb2tlLXdpZHRoPSI2LjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiIGZpbGw9InVybCgjc3JTdG9uZSkiPgogICAgPHJlY3QgeD0iMzQiIHk9IjE1NiIgd2lkdGg9IjM4IiBoZWlnaHQ9IjQwIiByeD0iMTQiLz4KICAgIDxyZWN0IHg9IjE4OCIgeT0iMTUyIiB3aWR0aD0iMzgiIGhlaWdodD0iNDAiIHJ4PSIxNCIvPgogICAgPGxpbmUgeDE9IjQ0IiB5MT0iMTY4IiB4Mj0iNjQiIHkyPSIxNjgiIHN0cm9rZT0iIzQ3MzYyOSIgc3Ryb2tlLXdpZHRoPSIzLjUiLz4KICAgIDxsaW5lIHgxPSIxOTYiIHkxPSIxNjQiIHgyPSIyMTYiIHkyPSIxNjQiIHN0cm9rZT0iIzQ3MzYyOSIgc3Ryb2tlLXdpZHRoPSIzLjUiLz4KICA8L2c+Cjwvc3ZnPg==","emerock":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0iZXJTdG9uZSIgY3g9IjQwJSIgY3k9IjI4JSIgcj0iNzIlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2JmYTM4ZSIvPjxzdG9wIG9mZnNldD0iNTUlIiBzdG9wLWNvbG9yPSIjODc2YzU4Ii8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjNGQzYjJmIi8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPGxpbmVhckdyYWRpZW50IGlkPSJlckdlbSIgeDE9IjUwJSIgeTE9IjAlIiB4Mj0iNTAlIiB5Mj0iMTAwJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNiYmY3ZDAiLz48c3RvcCBvZmZzZXQ9IjQ1JSIgc3RvcC1jb2xvcj0iIzIyYzU1ZSIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzE0NTMyZCIvPgogICAgPC9saW5lYXJHcmFkaWVudD4KICA8L2RlZnM+CiAgPCEtLSBCYXJyZWwtY2hlc3RlZCBzY3VscHRlZCByb2NrIGJvZHkgLS0+CiAgPHBhdGggZD0iTTU4IDEyNCBDNTYgMTA0IDgyIDk0IDEzMCA5NCBDMTc4IDk0IDIwNCAxMDQgMjAyIDEyNCBMMTk0IDIxOCBRMTMwIDIzMiA2NiAyMTggWiIgZmlsbD0idXJsKCNlclN0b25lKSIgc3Ryb2tlPSIjMmQyMTE4IiBzdHJva2Utd2lkdGg9IjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8IS0tIFNjdWxwdGVkIHN0b25lIHBlY3MgJiBhYnMgKGZhaXRoZnVsIHRvIDM4LnBuZyEpIC0tPgogIDxnIHN0cm9rZT0iIzQyMzIyNiIgc3Ryb2tlLXdpZHRoPSI0LjgiIGZpbGw9Im5vbmUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCI+CiAgICA8cGF0aCBkPSJNODQgMTI2IFExMDYgMTE2IDEyNiAxMjggUTEyNiAxNTQgMTA0IDE1NiBRODAgMTU0IDg0IDEyNiBaIiBmaWxsPSIjYTg4Yzc2Ii8+CiAgICA8cGF0aCBkPSJNMTc2IDEyNiBRMTU0IDExNiAxMzQgMTI4IFExMzQgMTU0IDE1NiAxNTYgUTE4MCAxNTQgMTc2IDEyNiBaIiBmaWxsPSIjYTg4Yzc2Ii8+CiAgICA8cGF0aCBkPSJNMTA0IDE2NiBRMTMwIDE1OCAxNTYgMTY2IEwxNTAgMjAyIFExMzAgMjA4IDExMCAyMDIgWiIgZmlsbD0iIzljODA2YSIvPgogICAgPGxpbmUgeDE9IjEwOCIgeTE9IjE4NCIgeDI9IjE1MiIgeTI9IjE4NCIvPgogIDwvZz4KICA8IS0tIEZsYXQtdG9wcGVkIGhlbG1ldCByb2NrIGhlYWQgLS0+CiAgPHBhdGggZD0iTTg0IDEwNCBMOTIgNTQgUTEzMCA0NCAxNjggNTQgTDE3NiAxMDQgUTEzMCAxMTYgODQgMTA0IFoiIGZpbGw9InVybCgjZXJTdG9uZSkiIHN0cm9rZT0iIzJkMjExOCIgc3Ryb2tlLXdpZHRoPSI3LjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8IS0tIEVtZXJhbGQgcHlyYW1pZCBjcnlzdGFsIG9uIHRvcCBvZiBoZWFkISAtLT4KICA8cG9seWdvbiBwb2ludHM9IjEwNCw1NCAxMzAsMjQgMTU2LDU0IDEzMCw2MiIgZmlsbD0idXJsKCNlckdlbSkiIHN0cm9rZT0iIzE0NTMyZCIgc3Ryb2tlLXdpZHRoPSI1LjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8cG9seWdvbiBwb2ludHM9IjEyMiw1MiAxMzAsMzIgMTM2LDUyIiBmaWxsPSIjZGNmY2U3IiBvcGFjaXR5PSIwLjgiLz4KICA8IS0tIFR3aW4gZ2xvd2luZyBlbWVyYWxkIGV5ZXMgLS0+CiAgPHBvbHlnb24gcG9pbnRzPSI5Niw3NiAxMTgsODAgMTE0LDkyIDk4LDkwIiBmaWxsPSIjNGFkZTgwIiBzdHJva2U9IiMxNDUzMmQiIHN0cm9rZS13aWR0aD0iNCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxwb2x5Z29uIHBvaW50cz0iMTY0LDc2IDE0Miw4MCAxNDYsOTIgMTYyLDkwIiBmaWxsPSIjNGFkZTgwIiBzdHJva2U9IiMxNDUzMmQiIHN0cm9rZS13aWR0aD0iNCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxjaXJjbGUgY3g9IjEwOCIgY3k9Ijg0IiByPSIzIiBmaWxsPSIjZmZmZmZmIi8+CiAgPGNpcmNsZSBjeD0iMTUyIiBjeT0iODQiIHI9IjMiIGZpbGw9IiNmZmZmZmYiLz4KPC9zdmc+","diarock":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0iZHJTdG9uZSIgY3g9IjM4JSIgY3k9IjI0JSIgcj0iNzIlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2Q2YjlhNSIvPjxzdG9wIG9mZnNldD0iNTUlIiBzdG9wLWNvbG9yPSIjOWU3ZjZkIi8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjNWM0NTM5Ii8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPGxpbmVhckdyYWRpZW50IGlkPSJkckdlbSIgeDE9IjMwJSIgeTE9IjAlIiB4Mj0iNzAlIiB5Mj0iMTAwJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmZmZmYiLz48c3RvcCBvZmZzZXQ9IjQyJSIgc3RvcC1jb2xvcj0iIzdkZDNmYyIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzAyODRjNyIvPgogICAgPC9saW5lYXJHcmFkaWVudD4KICA8L2RlZnM+CiAgPCEtLSBXaWRlIHN0dXJkeSBzdG9uZSBsZWdzIC0tPgogIDxnIHN0cm9rZT0iIzMzMjMxYSIgc3Ryb2tlLXdpZHRoPSI3LjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiIGZpbGw9InVybCgjZHJTdG9uZSkiPgogICAgPHBvbHlnb24gcG9pbnRzPSI4MiwxNzQgNjIsMjMwIDEwOCwyMzAgMTE4LDE4NCIvPgogICAgPHBvbHlnb24gcG9pbnRzPSIxNzgsMTc0IDE5OCwyMzAgMTUyLDIzMCAxNDIsMTg0Ii8+CiAgPC9nPgogIDwhLS0gV2lkZSBmYWNldGVkIHN0b25lIGFybXMgJiBmaXN0cyAtLT4KICA8ZyBzdHJva2U9IiMzMzIzMWEiIHN0cm9rZS13aWR0aD0iNy41IiBzdHJva2UtbGluZWpvaW49InJvdW5kIiBmaWxsPSJ1cmwoI2RyU3RvbmUpIj4KICAgIDxwb2x5Z29uIHBvaW50cz0iNjgsMTA4IDMyLDE0NCA0NiwxODQgNzgsMTcyIi8+CiAgICA8cG9seWdvbiBwb2ludHM9IjE5MiwxMDggMjI4LDE0NCAyMTQsMTg0IDE4MiwxNzIiLz4KICAgIDxjaXJjbGUgY3g9IjU0IiBjeT0iMTc2IiByPSIxOCIvPgogICAgPGNpcmNsZSBjeD0iMjA2IiBjeT0iMTc2IiByPSIxOCIvPgogIDwvZz4KICA8IS0tIEFuZ3VsYXIgZmFjZXRlZCBzdG9uZSBjaGVzdCAtLT4KICA8cG9seWdvbiBwb2ludHM9Ijc0LDk0IDE4Niw5NCAxOTYsMTU0IDE2NiwxOTIgOTQsMTkyIDY0LDE1NCIgZmlsbD0idXJsKCNkclN0b25lKSIgc3Ryb2tlPSIjMzMyMzFhIiBzdHJva2Utd2lkdGg9IjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8IS0tIFJhZGlhbnQgY3lhbiBkaWFtb25kIGNvcmUgb24gY2hlc3QgKGZhaXRoZnVsIHRvIDM5LnBuZyEpIC0tPgogIDxwb2x5Z29uIHBvaW50cz0iMTMwLDEyMiAxNTIsMTUwIDEzMCwxNzggMTA4LDE1MCIgZmlsbD0idXJsKCNkckdlbSkiIHN0cm9rZT0iIzAzNjlhMSIgc3Ryb2tlLXdpZHRoPSI1IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPHBvbHlnb24gcG9pbnRzPSIxMzAsMTMwIDE0MCwxNTAgMTMwLDE2OCAxMjAsMTUwIiBmaWxsPSIjZmZmZmZmIiBvcGFjaXR5PSIwLjcyIi8+CiAgPCEtLSBUcmFwZXpvaWQgZmFjZXRlZCBzdG9uZSBoZWFkIC0tPgogIDxwb2x5Z29uIHBvaW50cz0iMTA0LDQ0IDE1Niw0NCAxNzAsOTQgOTAsOTQiIGZpbGw9InVybCgjZHJTdG9uZSkiIHN0cm9rZT0iIzMzMjMxYSIgc3Ryb2tlLXdpZHRoPSI3LjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8IS0tIEdsb3dpbmcgd2hpdGUtY3lhbiBkaWFtb25kIGV5ZXMgLS0+CiAgPHBvbHlnb24gcG9pbnRzPSIxMTAsNjAgMTIwLDcyIDExMCw4NCAxMDAsNzIiIGZpbGw9IiNlMGYyZmUiIHN0cm9rZT0iIzM4YmRmOCIgc3Ryb2tlLXdpZHRoPSIzLjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8cG9seWdvbiBwb2ludHM9IjE1MCw2MCAxNjAsNzIgMTUwLDg0IDE0MCw3MiIgZmlsbD0iI2UwZjJmZSIgc3Ryb2tlPSIjMzhiZGY4IiBzdHJva2Utd2lkdGg9IjMuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgo8L3N2Zz4=","stoneeater":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ic2VTY2FsZSIgY3g9IjQyJSIgY3k9IjI4JSIgcj0iNzIlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iIzUyNjA3MiIvPjxzdG9wIG9mZnNldD0iNTUlIiBzdG9wLWNvbG9yPSIjMmEzMzQyIi8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMTExNjIwIi8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPHJhZGlhbEdyYWRpZW50IGlkPSJzZUZ1cm5hY2UiIGN4PSI1MCUiIGN5PSI0OCUiIHI9IjU1JSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmZmZmYiLz48c3RvcCBvZmZzZXQ9IjM1JSIgc3RvcC1jb2xvcj0iI2ZkZTA0NyIvPjxzdG9wIG9mZnNldD0iNzAlIiBzdG9wLWNvbG9yPSIjZjk3MzE2Ii8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjN2YxZDFkIi8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogIDwvZGVmcz4KICA8IS0tIE1hc3NpdmUgY29pbGVkIG9ic2lkaWFuIHJvY2sgc2VycGVudCBib2R5IGxvb3BpbmcgYmVoaW5kIC0tPgogIDxwYXRoIGQ9Ik0yMiAyMTIgQzE4IDE1NiA1NiAxMzggOTAgMTU4IEMxMjYgMTgwIDE3NiAxNzYgMjA2IDE0NiBDMjM2IDExOCAyNDIgMTg0IDIzNiAyMjAgQzE5NiAyMzggNjQgMjM4IDIyIDIxMiBaIiBmaWxsPSJ1cmwoI3NlU2NhbGUpIiBzdHJva2U9IiMwOTBjMTIiIHN0cm9rZS13aWR0aD0iNy41IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPCEtLSBIdWdlIGhvb2RlZCB1cHBlciBuZWNrIGNvaWwgdG93ZXJpbmcgYmVoaW5kIGhlYWQgLS0+CiAgPHBhdGggZD0iTTU2IDEyNCBDNDIgNjIgNzggMjAgMTMyIDIwIEMxODYgMjAgMjIwIDYyIDIwNiAxMjQgQzE5NCAxNzYgMTY4IDIxNCAxMzAgMjIwIEM5MiAyMTQgNjYgMTc2IDU2IDEyNCBaIiBmaWxsPSJ1cmwoI3NlU2NhbGUpIiBzdHJva2U9IiMwOTBjMTIiIHN0cm9rZS13aWR0aD0iOCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDwhLS0gUm9jayBzY2FsZSBwbGF0ZXMgJiBlbWJlZGRlZCBnbG93aW5nIGdlbXMgb24gYm9keSAoZmFpdGhmdWwgdG8gNjEucG5nISkgLS0+CiAgPGcgc3Ryb2tlPSIjMTExODI3IiBzdHJva2Utd2lkdGg9IjMuNSIgZmlsbD0ibm9uZSIgb3BhY2l0eT0iMC44Ij4KICAgIDxwYXRoIGQ9Ik03NCA2MiBRMTMwIDQ4IDE4NiA2MiBNNjggOTIgUTEzMCA3OCAxOTIgOTIgTTQ2IDE4NCBRODAgMTcwIDEwOCAxOTAgTTE1MiAxOTAgUTE4NiAxNzAgMjE4IDE4NiIvPgogIDwvZz4KICA8cG9seWdvbiBwb2ludHM9IjQ4LDE3NiA1NiwxNjggNjIsMTc4IDU0LDE4NCIgZmlsbD0iI2VmNDQ0NCIgc3Ryb2tlPSIjMDkwYzEyIiBzdHJva2Utd2lkdGg9IjIuNSIvPgogIDxwb2x5Z29uIHBvaW50cz0iNzAsMTkyIDc4LDE4NiA4MiwxOTYgNzIsMjAwIiBmaWxsPSIjZWM0ODk5IiBzdHJva2U9IiMwOTBjMTIiIHN0cm9rZS13aWR0aD0iMi41Ii8+CiAgPHBvbHlnb24gcG9pbnRzPSIyMDQsMTc0IDIxNCwxNjggMjE4LDE3OCAyMDgsMTgyIiBmaWxsPSIjZjU5ZTBiIiBzdHJva2U9IiMwOTBjMTIiIHN0cm9rZS13aWR0aD0iMi41Ii8+CiAgPHBvbHlnb24gcG9pbnRzPSIxODYsMTk2IDE5NiwxOTAgMjAwLDIwMCAxOTAsMjA0IiBmaWxsPSIjMzhiZGY4IiBzdHJva2U9IiMwOTBjMTIiIHN0cm9rZS13aWR0aD0iMi41Ii8+CiAgPCEtLSBDb2xvc3NhbCByb2NreSBzZXJwZW50IHNub3V0ICYgd2lkZSBvcGVuIGZhbmdlZCBqYXchIC0tPgogIDxwYXRoIGQ9Ik03NCAxMTQgQzcyIDc4IDEwMCA1OCAxMzAgNTggQzE2MCA1OCAxODggNzggMTg2IDExNCBMMTcyIDE5OCBRMTMwIDIyNCA4OCAxOTggWiIgZmlsbD0iIzIzMmMzYiIgc3Ryb2tlPSIjMDkwYzEyIiBzdHJva2Utd2lkdGg9IjcuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDwhLS0gR2xvd2luZyBtYWdtYS1mdXJuYWNlIHRocm9hdCBpbnNpZGUgb3BlbiBqYXdzISAtLT4KICA8cGF0aCBkPSJNODggMTI0IEM5MiA5MiAxNjggOTIgMTcyIDEyNCBMMTYwIDE5MiBRMTMwIDIxMiAxMDAgMTkyIFoiIGZpbGw9InVybCgjc2VGdXJuYWNlKSIgc3Ryb2tlPSIjNDUwYTBhIiBzdHJva2Utd2lkdGg9IjUuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSIxNDQiIHJ4PSIyMiIgcnk9IjI2IiBmaWxsPSIjZmZmYmViIiBvcGFjaXR5PSIwLjg4Ii8+CiAgPCEtLSBHaWFudCBzaGFycCBjdXJ2ZWQgdXBwZXIgJiBsb3dlciBmYW5ncyAtLT4KICA8ZyBmaWxsPSIjZmZmOGRjIiBzdHJva2U9IiMzYjFkMGUiIHN0cm9rZS13aWR0aD0iNCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+CiAgICA8cG9seWdvbiBwb2ludHM9Ijk0LDExNiAxMDYsMTE4IDEwMCwxNTIiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iMTY2LDExNiAxNTQsMTE4IDE2MCwxNTIiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iMTA0LDE5MiAxMTQsMTk2IDExMCwxNzQiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iMTU2LDE5MiAxNDYsMTk2IDE1MCwxNzQiLz4KICA8L2c+CiAgPCEtLSBGb3JlaGVhZCBydWJ5LWdvbGQgY3Jvd24gZ2VtICsgZ2xvd2luZyBmaWVyeS1yZWQgZXllcyAtLT4KICA8cG9seWdvbiBwb2ludHM9IjEzMCw1MiAxNDQsNjYgMTMwLDc4IDExNiw2NiIgZmlsbD0iI2ZiYmYyNCIgc3Ryb2tlPSIjN2MyZDEyIiBzdHJva2Utd2lkdGg9IjQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8cG9seWdvbiBwb2ludHM9IjEzMCw1OCAxMzYsNjYgMTMwLDcyIDEyNCw2NiIgZmlsbD0iI2ZmZiIvPgogIDxlbGxpcHNlIGN4PSI5NCIgY3k9Ijg4IiByeD0iMTMiIHJ5PSI5IiBmaWxsPSIjZmYzYjMwIiBzdHJva2U9IiMwOTBjMTIiIHN0cm9rZS13aWR0aD0iNCIgdHJhbnNmb3JtPSJyb3RhdGUoLTI0IDk0IDg4KSIvPgogIDxlbGxpcHNlIGN4PSIxNjYiIGN5PSI4OCIgcng9IjEzIiByeT0iOSIgZmlsbD0iI2ZmM2IzMCIgc3Ryb2tlPSIjMDkwYzEyIiBzdHJva2Utd2lkdGg9IjQiIHRyYW5zZm9ybT0icm90YXRlKDI0IDE2NiA4OCkiLz4KICA8Y2lyY2xlIGN4PSI5NCIgY3k9Ijg3IiByPSI0IiBmaWxsPSIjZmVmMDhhIi8+CiAgPGNpcmNsZSBjeD0iMTY2IiBjeT0iODciIHI9IjQiIGZpbGw9IiNmZWYwOGEiLz4KPC9zdmc+","jetbird":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0iamJBdXJhIiBjeD0iNTAlIiBjeT0iNDglIiByPSI0OCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjMzhiZGY4IiBzdG9wLW9wYWNpdHk9IjAuNDIiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI1NSUiIHN0b3AtY29sb3I9IiMwZWE1ZTkiIHN0b3Atb3BhY2l0eT0iMC4xNiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiMwMjg0YzciIHN0b3Atb3BhY2l0eT0iMCIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0iamJKZXRXaW5nIiB4MT0iMCUiIHkxPSIwJSIgeDI9IjEwMCUiIHkyPSIxMDAlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iIzUzNjg3ZSIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjQ1JSIgc3RvcC1jb2xvcj0iIzMyNDE1NCIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiMxOTIzMzAiLz4KICAgIDwvbGluZWFyR3JhZGllbnQ+CiAgICA8bGluZWFyR3JhZGllbnQgaWQ9ImpiRmxhbWUiIHgxPSI1MCUiIHkxPSIwJSIgeDI9IjUwJSIgeTI9IjEwMCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmZmZmIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMzIlIiBzdG9wLWNvbG9yPSIjN2RkM2ZjIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNzIlIiBzdG9wLWNvbG9yPSIjMGVhNWU5Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzM4YmRmOCIgc3RvcC1vcGFjaXR5PSIwIi8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogICAgPGxpbmVhckdyYWRpZW50IGlkPSJqYkZsYW1lQ29yZSIgeDE9IjUwJSIgeTE9IjAlIiB4Mj0iNTAlIiB5Mj0iMTAwJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZWYwOGEiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI1NSUiIHN0b3AtY29sb3I9IiNmYjkyM2MiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjZWY0NDQ0IiBzdG9wLW9wYWNpdHk9IjAiLz4KICAgIDwvbGluZWFyR3JhZGllbnQ+CiAgICA8bGluZWFyR3JhZGllbnQgaWQ9ImpiSGVsbWV0IiB4MT0iMjUlIiB5MT0iMCUiIHgyPSI3NSUiIHkyPSIxMDAlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2YzY2Q4MiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjQ4JSIgc3RvcC1jb2xvcj0iI2M5OTM0NSIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiM3YzUyMjAiLz4KICAgIDwvbGluZWFyR3JhZGllbnQ+CiAgICA8cmFkaWFsR3JhZGllbnQgaWQ9ImpiSGVhZCIgY3g9IjQ0JSIgY3k9IjM0JSIgcj0iNjUlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iIzVhNmQ4MiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjU1JSIgc3RvcC1jb2xvcj0iIzM4NDc1OSIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiMxZjI5MzYiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgICA8bGluZWFyR3JhZGllbnQgaWQ9ImpiUG9uY2hvIiB4MT0iMjUlIiB5MT0iMCUiIHgyPSI4MCUiIHkyPSIxMDAlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2Y3ZjJlMiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjU4JSIgc3RvcC1jb2xvcj0iI2RmZDViYyIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNiNWE1ODQiLz4KICAgIDwvbGluZWFyR3JhZGllbnQ+CiAgICA8bGluZWFyR3JhZGllbnQgaWQ9ImpiTGVhdGhlciIgeDE9IjE1JSIgeTE9IjAlIiB4Mj0iODUlIiB5Mj0iMTAwJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNiZDc2NDAiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI1NSUiIHN0b3AtY29sb3I9IiM4ZDRmMjIiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjNTcyYzEwIi8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogIDwvZGVmcz4KCiAgPGNpcmNsZSBjeD0iMTMwIiBjeT0iMTI2IiByPSIxMTIiIGZpbGw9InVybCgjamJBdXJhKSIvPgogIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSIxMjQiIHJ4PSIxMDgiIHJ5PSI0MiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjN2RkM2ZjIiBzdHJva2Utd2lkdGg9IjIuNiIgc3Ryb2tlLWRhc2hhcnJheT0iMTggMTIiIG9wYWNpdHk9IjAuNTUiIHRyYW5zZm9ybT0icm90YXRlKC0xMCAxMzAgMTI0KSIvPgogIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSIxMzQiIHJ4PSI5NiIgcnk9IjM0IiBmaWxsPSJub25lIiBzdHJva2U9IiNiYWU2ZmQiIHN0cm9rZS13aWR0aD0iMiIgc3Ryb2tlLWRhc2hhcnJheT0iMTIgMTYiIG9wYWNpdHk9IjAuNDUiIHRyYW5zZm9ybT0icm90YXRlKDggMTMwIDEzNCkiLz4KCiAgPGc+CiAgICA8cGF0aCBkPSJNNTggMTU4IEwzOCAyMTQgTDY0IDE5NiBMNzIgMjIyIEw4NCAxNjYgWiIgZmlsbD0idXJsKCNqYkZsYW1lKSIvPgogICAgPHBhdGggZD0iTTYyIDE2MCBMNTEgMTk2IEw2NSAxODQgTDcwIDIwMiBMNzcgMTY2IFoiIGZpbGw9InVybCgjamJGbGFtZUNvcmUpIi8+CiAgICA8cGF0aCBkPSJNMjAyIDE1OCBMMjIyIDIxNCBMMTk2IDE5NiBMMTg4IDIyMiBMMTc2IDE2NiBaIiBmaWxsPSJ1cmwoI2piRmxhbWUpIi8+CiAgICA8cGF0aCBkPSJNMTk4IDE2MCBMMjA5IDE5NiBMMTk1IDE4NCBMMTkwIDIwMiBMMTgzIDE2NiBaIiBmaWxsPSJ1cmwoI2piRmxhbWVDb3JlKSIvPgogIDwvZz4KCiAgPGcgc3Ryb2tlPSIjMTQxYTI0IiBzdHJva2Utd2lkdGg9IjYuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIj4KICAgIDxwb2x5Z29uIHBvaW50cz0iMTA0LDExNCAxNCw5NiA0MiwxNjYgOTYsMTc0IiBmaWxsPSJ1cmwoI2piSmV0V2luZykiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iMTQsOTYgNDAsMTA0IDM0LDEyNiAyMiwxMTYiIGZpbGw9IiM5ZWEzOGEiIHN0cm9rZS13aWR0aD0iMy41Ii8+CiAgICA8cG9seWdvbiBwb2ludHM9IjE1NiwxMTQgMjQ2LDk2IDIxOCwxNjYgMTY0LDE3NCIgZmlsbD0idXJsKCNqYkpldFdpbmcpIi8+CiAgICA8cG9seWdvbiBwb2ludHM9IjI0Niw5NiAyMjAsMTA0IDIyNiwxMjYgMjM4LDExNiIgZmlsbD0iIzllYTM4YSIgc3Ryb2tlLXdpZHRoPSIzLjUiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iOTQsMTY2IDU2LDE5MiA3OCwyMDAgMTEyLDE3OCIgZmlsbD0iIzI3MzQ0NSIgc3Ryb2tlLXdpZHRoPSI1LjUiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iMTY2LDE2NiAyMDQsMTkyIDE4MiwyMDAgMTQ4LDE3OCIgZmlsbD0iIzI3MzQ0NSIgc3Ryb2tlLXdpZHRoPSI1LjUiLz4KICAgIDxwYXRoIGQ9Ik01OCAxNTIgTDgyIDE1NiBMODAgMTcyIEw1NiAxNjggWiIgZmlsbD0iIzFlMjkzYiIgc3Ryb2tlLXdpZHRoPSI0LjgiLz4KICAgIDxwYXRoIGQ9Ik0yMDIgMTUyIEwxNzggMTU2IEwxODAgMTcyIEwyMDQgMTY4IFoiIGZpbGw9IiMxZTI5M2IiIHN0cm9rZS13aWR0aD0iNC44Ii8+CiAgPC9nPgogIDxnIHN0cm9rZT0iIzkzYzVmZCIgc3Ryb2tlLXdpZHRoPSIyLjQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC43MiI+CiAgICA8bGluZSB4MT0iMzYiIHkxPSIxMTIiIHgyPSI4OCIgeTI9IjEyOCIvPgogICAgPGxpbmUgeDE9IjQ4IiB5MT0iMTQ2IiB4Mj0iOTAiIHkyPSIxNTQiLz4KICAgIDxsaW5lIHgxPSIyMjQiIHkxPSIxMTIiIHgyPSIxNzIiIHkyPSIxMjgiLz4KICAgIDxsaW5lIHgxPSIyMTIiIHkxPSIxNDYiIHgyPSIxNzAiIHkyPSIxNTQiLz4KICA8L2c+CgogIDxnIHN0cm9rZT0iIzE0MWEyNCIgc3Ryb2tlLXdpZHRoPSI1LjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCI+CiAgICA8bGluZSB4MT0iOTgiIHkxPSIzNiIgeDI9IjEwOCIgeTI9IjU0IiBzdHJva2Utd2lkdGg9IjUiLz4KICAgIDxsaW5lIHgxPSIxNjIiIHkxPSIzNiIgeDI9IjE1MiIgeTI9IjU0IiBzdHJva2Utd2lkdGg9IjUiLz4KICAgIDxsaW5lIHgxPSIxMzAiIHkxPSIyMiIgeDI9IjEzMCIgeTI9IjUwIiBzdHJva2Utd2lkdGg9IjUuNSIvPgogICAgPHBvbHlnb24gcG9pbnRzPSIxMzAsMTQgMjIsNDIgMTMwLDM4IiBmaWxsPSIjZWNlNGNhIi8+CiAgICA8cG9seWdvbiBwb2ludHM9IjEzMCwxNCAyMzgsNDIgMTMwLDM4IiBmaWxsPSIjMWQyNjMzIi8+CiAgICA8cGF0aCBkPSJNMjYgNDIgUTEzMCAyOCAyMzQgNDIiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzE0MWEyNCIgc3Ryb2tlLXdpZHRoPSI1Ii8+CiAgPC9nPgogIDxwb2x5Z29uIHBvaW50cz0iMTI0LDE4IDQ2LDM4IDEyNCwzMyIgZmlsbD0iI2ZmZmZmZiIgb3BhY2l0eT0iMC4zNSIvPgoKICA8ZyBzdHJva2U9IiMxNDFhMjQiIHN0cm9rZS13aWR0aD0iNS41IiBzdHJva2UtbGluZWpvaW49InJvdW5kIiBzdHJva2UtbGluZWNhcD0icm91bmQiPgogICAgPHBhdGggZD0iTTEwNCAxODIgTDk4IDIyMiBMMTE2IDIyNCBMMTIyIDE4NCBaIiBmaWxsPSIjZDljYmIwIi8+CiAgICA8cGF0aCBkPSJNMTU2IDE4MiBMMTYyIDIyMiBMMTQ0IDIyNCBMMTM4IDE4NCBaIiBmaWxsPSIjZDljYmIwIi8+CiAgICA8ZyBzdHJva2U9IiM3YTY4NGUiIHN0cm9rZS13aWR0aD0iMi40Ij4KICAgICAgPGxpbmUgeDE9IjEwMSIgeTE9IjE5NCIgeDI9IjEyMCIgeTI9IjE5OCIvPgogICAgICA8bGluZSB4MT0iMTAwIiB5MT0iMjA1IiB4Mj0iMTE5IiB5Mj0iMjA4Ii8+CiAgICAgIDxsaW5lIHgxPSI5OSIgeTE9IjIxNSIgeDI9IjExNyIgeTI9IjIxNyIvPgogICAgICA8bGluZSB4MT0iMTU5IiB5MT0iMTk0IiB4Mj0iMTQwIiB5Mj0iMTk4Ii8+CiAgICAgIDxsaW5lIHgxPSIxNjAiIHkxPSIyMDUiIHgyPSIxNDEiIHkyPSIyMDgiLz4KICAgICAgPGxpbmUgeDE9IjE2MSIgeTE9IjIxNSIgeDI9IjE0MyIgeTI9IjIxNyIvPgogICAgPC9nPgogICAgPHBhdGggZD0iTTk3IDIyMCBDOTIgMjMyIDk1IDI0NCAxMDQgMjQ2IEMxMTIgMjQ2IDExNyAyMzYgMTE2IDIyMiBaIiBmaWxsPSIjMjMyYzM4Ii8+CiAgICA8cGF0aCBkPSJNMTYzIDIyMCBDMTY4IDIzMiAxNjUgMjQ0IDE1NiAyNDYgQzE0OCAyNDYgMTQzIDIzNiAxNDQgMjIyIFoiIGZpbGw9IiMyMzJjMzgiLz4KICA8L2c+CgogIDxyZWN0IHg9Ijg2IiB5PSIxMDYiIHdpZHRoPSI4OCIgaGVpZ2h0PSI2MiIgcng9IjE0IiBmaWxsPSJ1cmwoI2piTGVhdGhlcikiIHN0cm9rZT0iIzE0MWEyNCIgc3Ryb2tlLXdpZHRoPSI2Ii8+CgogIDxnIHN0cm9rZT0iIzE0MWEyNCIgc3Ryb2tlLXdpZHRoPSI1LjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCI+CiAgICA8cGF0aCBkPSJNOTAgMTIwIEw0OCAxMDYgTDMyIDk0IEw0MiAxMTAgTDI4IDExNCBMNDYgMTIyIEw4NiAxMzggWiIgZmlsbD0iIzM3NDY1OSIvPgogICAgPHBhdGggZD0iTTE3MCAxMjAgTDIxMiAxMDYgTDIyOCA5NCBMMjE4IDExMCBMMjMyIDExNCBMMjE0IDEyMiBMMTc0IDEzOCBaIiBmaWxsPSIjMzc0NjU5Ii8+CiAgICA8cGF0aCBkPSJNOTQgMTE0IEw3OCAxMTIgTDc0IDEzNiBMOTIgMTQwIFoiIGZpbGw9IiNlY2U0Y2YiIHN0cm9rZS13aWR0aD0iNC41Ii8+CiAgICA8cGF0aCBkPSJNMTY2IDExNCBMMTgyIDExMiBMMTg2IDEzNiBMMTY4IDE0MCBaIiBmaWxsPSIjZWNlNGNmIiBzdHJva2Utd2lkdGg9IjQuNSIvPgogIDwvZz4KCiAgPGcgc3Ryb2tlPSIjMTQxYTI0IiBzdHJva2Utd2lkdGg9IjUuOCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIj4KICAgIDxyZWN0IHg9Ijk0IiB5PSIxMTQiIHdpZHRoPSI3MiIgaGVpZ2h0PSI3MiIgcng9IjE0IiBmaWxsPSIjMmUzYjRjIi8+CiAgICA8cGF0aCBkPSJNOTUgMTYyIEwxNjUgMTYyIEwxNjkgMTg4IEw5MSAxODggWiIgZmlsbD0iI2RjZDFiNiIvPgogICAgPHBhdGggZD0iTTk4IDExMiBMMTA2IDE2NCIgc3Ryb2tlPSIjOGQ0ZjIyIiBzdHJva2Utd2lkdGg9IjkiLz4KICAgIDxwYXRoIGQ9Ik0xNjIgMTEyIEwxNTQgMTY0IiBzdHJva2U9IiM4ZDRmMjIiIHN0cm9rZS13aWR0aD0iOSIvPgogICAgPHBhdGggZD0iTTk2IDExMiBMMTY0IDExMiBMMTY4IDE2NiBMMTQ2IDE2MiBMMTMwIDE3MiBMMTEyIDE2MyBMOTIgMTY4IFoiIGZpbGw9InVybCgjamJQb25jaG8pIi8+CiAgICA8cGF0aCBkPSJNOTYgMTA2IFExMzAgMTI0IDE2NCAxMDYgTDE2MCAxMjQgUTEzMCAxMzggMTAwIDEyNCBaIiBmaWxsPSIjZjVlZmUwIi8+CiAgICA8cmVjdCB4PSI5MCIgeT0iMTU2IiB3aWR0aD0iODAiIGhlaWdodD0iMTIiIHJ4PSI0IiBmaWxsPSIjN2M0MjFhIiBzdHJva2Utd2lkdGg9IjQuNSIvPgogICAgPHJlY3QgeD0iMTIyIiB5PSIxNTQiIHdpZHRoPSIxNiIgaGVpZ2h0PSIxNiIgcng9IjMiIGZpbGw9IiNlNWI5NmIiIHN0cm9rZS13aWR0aD0iNCIvPgogICAgPHJlY3QgeD0iODAiIHk9IjE1MCIgd2lkdGg9IjIyIiBoZWlnaHQ9IjMyIiByeD0iNiIgZmlsbD0idXJsKCNqYkxlYXRoZXIpIiBzdHJva2Utd2lkdGg9IjQuOCIvPgogICAgPHJlY3QgeD0iMTU4IiB5PSIxNTAiIHdpZHRoPSIyMiIgaGVpZ2h0PSIzMiIgcng9IjYiIGZpbGw9InVybCgjamJMZWF0aGVyKSIgc3Ryb2tlLXdpZHRoPSI0LjgiLz4KICAgIDxsaW5lIHgxPSI4MiIgeTE9IjE2MiIgeDI9IjEwMCIgeTI9IjE2MiIgc3Ryb2tlLXdpZHRoPSIzLjUiLz4KICAgIDxsaW5lIHgxPSIxNjAiIHkxPSIxNjIiIHgyPSIxNzgiIHkyPSIxNjIiIHN0cm9rZS13aWR0aD0iMy41Ii8+CiAgPC9nPgoKICA8ZyBzdHJva2U9IiMxNDFhMjQiIHN0cm9rZS13aWR0aD0iNiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIj4KICAgIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSI4OCIgcng9IjM4IiByeT0iMzIiIGZpbGw9InVybCgjamJIZWFkKSIvPgogICAgPHBhdGggZD0iTTk0IDc0IFExMzAgNjIgMTY2IDc0IEwxNjQgODQgUTEzMCA3NCA5NiA4NCBaIiBmaWxsPSIjZjNlZWUwIiBzdHJva2Utd2lkdGg9IjQiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iMTY0LDc0IDE4NCw3MCAxODAsODQgMTY0LDgyIiBmaWxsPSIjZjNlZWUwIiBzdHJva2Utd2lkdGg9IjQiLz4KICA8L2c+CgogIDxnPgogICAgPGVsbGlwc2UgY3g9IjExMSIgY3k9Ijg4IiByeD0iMTMiIHJ5PSIxMS41IiBmaWxsPSIjMGYxNTFlIiB0cmFuc2Zvcm09InJvdGF0ZSgxNCAxMTEgODgpIi8+CiAgICA8ZWxsaXBzZSBjeD0iMTQ5IiBjeT0iODgiIHJ4PSIxMyIgcnk9IjExLjUiIGZpbGw9IiMwZjE1MWUiIHRyYW5zZm9ybT0icm90YXRlKC0xNCAxNDkgODgpIi8+CiAgICA8cG9seWdvbiBwb2ludHM9IjEwMSw4MiAxMjAsODkgMTA5LDkzIiBmaWxsPSIjZmZmZmZmIi8+CiAgICA8cG9seWdvbiBwb2ludHM9IjE1OSw4MiAxNDAsODkgMTUxLDkzIiBmaWxsPSIjZmZmZmZmIi8+CiAgICA8cG9seWdvbiBwb2ludHM9IjEwNCw4NCAxMTgsODkgMTEwLDkxIiBmaWxsPSIjYmFlNmZkIi8+CiAgICA8cG9seWdvbiBwb2ludHM9IjE1Niw4NCAxNDIsODkgMTUwLDkxIiBmaWxsPSIjYmFlNmZkIi8+CiAgICA8cGF0aCBkPSJNOTcgNzggTDEyMiA4NiIgc3Ryb2tlPSIjMTQxYTI0IiBzdHJva2Utd2lkdGg9IjQuNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgICA8cGF0aCBkPSJNMTYzIDc4IEwxMzggODYiIHN0cm9rZT0iIzE0MWEyNCIgc3Ryb2tlLXdpZHRoPSI0LjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogICAgPHBvbHlnb24gcG9pbnRzPSIxMzAsOTAgMTM3LDk2IDEzMCwxMDIgMTIzLDk2IiBmaWxsPSIjZmZkMTY2IiBzdHJva2U9IiMxNDFhMjQiIHN0cm9rZS13aWR0aD0iMy4yIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPC9nPgoKICA8ZyBzdHJva2U9IiMxNDFhMjQiIHN0cm9rZS13aWR0aD0iNS44IiBzdHJva2UtbGluZWpvaW49InJvdW5kIiBzdHJva2UtbGluZWNhcD0icm91bmQiPgogICAgPHBhdGggZD0iTTk0IDc0IEw5MSAxMDQiIHN0cm9rZT0iIzllNWEyYiIgc3Ryb2tlLXdpZHRoPSI2LjUiLz4KICAgIDxwYXRoIGQ9Ik05NCA3NCBMOTEgMTA0IiBzdHJva2U9IiMxNDFhMjQiIHN0cm9rZS13aWR0aD0iMiIvPgogICAgPHBhdGggZD0iTTE2NiA3NCBMMTY5IDEwNCIgc3Ryb2tlPSIjOWU1YTJiIiBzdHJva2Utd2lkdGg9IjYuNSIvPgogICAgPHBhdGggZD0iTTE2NiA3NCBMMTY5IDEwNCIgc3Ryb2tlPSIjMTQxYTI0IiBzdHJva2Utd2lkdGg9IjIiLz4KICAgIDxwYXRoIGQ9Ik04OCA2OCBDODggNDIgMTcyIDQyIDE3MiA2OCBaIiBmaWxsPSJ1cmwoI2piSGVsbWV0KSIvPgogICAgPHBhdGggZD0iTTcyIDcyIFExMzAgNTYgMTg4IDcyIFExNzggODAgMTY2IDc2IFExMzAgNjggOTQgNzYgUTgyIDgwIDcyIDcyIFoiIGZpbGw9InVybCgjamJIZWxtZXQpIi8+CiAgPC9nPgogIDxlbGxpcHNlIGN4PSIxMTQiIGN5PSI1NCIgcng9IjE0IiByeT0iNSIgZmlsbD0iI2ZmZjdkNiIgb3BhY2l0eT0iMC41OCIgdHJhbnNmb3JtPSJyb3RhdGUoLTE0IDExNCA1NCkiLz4KICA8cG9seWdvbiBwb2ludHM9IjEzMCw1MiAxMzIuNSw1Ny41IDEzOCw1OCAxMzQsNjEuNSAxMzUsNjcgMTMwLDY0IDEyNSw2NyAxMjYsNjEuNSAxMjIsNTggMTI3LjUsNTcuNSIgZmlsbD0iI2ZlZjA4YSIgc3Ryb2tlPSIjN2M1MjIwIiBzdHJva2Utd2lkdGg9IjEuNSIvPgo8L3N2Zz4=","fluffyfox":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0iZmZGdXIiIGN4PSI0MiUiIGN5PSIzMiUiIHI9IjcyJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmMxNWUiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI1MiUiIHN0b3AtY29sb3I9IiNmMjg0MjYiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjYzQ0ZjEyIi8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPHJhZGlhbEdyYWRpZW50IGlkPSJmZkNyZWFtIiBjeD0iNDglIiBjeT0iMzUlIiByPSI3MCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmZmZmIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNzIlIiBzdG9wLWNvbG9yPSIjZmZmNGUzIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2U4ZDRiOCIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0iZmZTb2NrIiB4MT0iMCUiIHkxPSIwJSIgeDI9IjAlIiB5Mj0iMTAwJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiM1YzM1MjIiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI1NSUiIHN0b3AtY29sb3I9IiMzYjIwMTQiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMjQxMjBhIi8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogIDwvZGVmcz4KICA8IS0tIEJpZyBmbHVmZnkgY3VybGVkIGZveCB0YWlsIG9uIHJpZ2h0IC0tPgogIDxwYXRoIGQ9Ik0xNjggMTg2IEMyMTQgMTkwIDI0MiAxNTQgMjM0IDExNCBDMjI4IDk0IDIwNiA5NCAxOTYgMTEyIEMxODggMTI4IDE4NiAxNTQgMTY2IDE2NCBaIgogICAgICAgIGZpbGw9InVybCgjZmZGdXIpIiBzdHJva2U9IiM0MjFmMGUiIHN0cm9rZS13aWR0aD0iNyIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik0yMzQgMTE0IEMyMjggOTQgMjA2IDk0IDE5NiAxMTIgQzIwNCAxMTggMjE2IDEyMiAyMzIgMTI2IFoiCiAgICAgICAgZmlsbD0idXJsKCNmZkNyZWFtKSIgc3Ryb2tlPSIjNDIxZjBlIiBzdHJva2Utd2lkdGg9IjUuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDwhLS0gU2VhdGVkIHBsdW1wIGZveCBib2R5IC0tPgogIDxwYXRoIGQ9Ik02OCAxNjQgQzY0IDEyOCA4OCAxMTIgMTMwIDExMiBDMTcyIDExMiAxOTQgMTMwIDE5MCAxNjggQzE4NiAyMDYgMTYyIDIyMiAxMzAgMjIyIEM5NiAyMjIgNzIgMjA0IDY4IDE2NCBaIgogICAgICAgIGZpbGw9InVybCgjZmZGdXIpIiBzdHJva2U9IiM0MjFmMGUiIHN0cm9rZS13aWR0aD0iNy41IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPCEtLSBGbHVmZnkgc25vdy13aGl0ZSBjaGVzdCBydWZmIC0tPgogIDxwYXRoIGQ9Ik04NCAxNDggQzgyIDEyNCAxMDIgMTE4IDEzMCAxMTggQzE1OCAxMTggMTc4IDEyNiAxNzQgMTUyIEMxNzAgMTc2IDE1NiAxOTAgMTQ0IDE5NiBMMTMyIDE4OCBMMTIwIDE5OCBDMTA0IDE5MCA4OCAxNzQgODQgMTQ4IFoiCiAgICAgICAgZmlsbD0idXJsKCNmZkNyZWFtKSIgc3Ryb2tlPSIjNDIxZjBlIiBzdHJva2Utd2lkdGg9IjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8IS0tIFNpZ25hdHVyZSBkYXJrLWJyb3duIHNvY2tlZCBmcm9udCBsZWdzICYgcGF3cyAtLT4KICA8cGF0aCBkPSJNOTYgMTc4IEw5MiAyMTggQzkyIDIyNiAxMTQgMjI2IDExNCAyMTggTDExNCAxODAgWiIKICAgICAgICBmaWxsPSJ1cmwoI2ZmU29jaykiIHN0cm9rZT0iIzJiMTQwOSIgc3Ryb2tlLXdpZHRoPSI2LjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8cGF0aCBkPSJNMTM4IDE3OCBMMTM4IDIxOCBDMTM4IDIyNiAxNjAgMjI2IDE2MCAyMTggTDE1NiAxNzggWiIKICAgICAgICBmaWxsPSJ1cmwoI2ZmU29jaykiIHN0cm9rZT0iIzJiMTQwOSIgc3Ryb2tlLXdpZHRoPSI2LjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8IS0tIEJpZyBwb2ludHkgZm94IGVhcnMgd2l0aCBkYXJrLWJyb3duIHRpcHMgLS0+CiAgPGcgc3Ryb2tlPSIjNDIxZjBlIiBzdHJva2Utd2lkdGg9IjciIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPHBhdGggZD0iTTc0IDg4IEw0NiAyOCBMMTA4IDU2IFoiIGZpbGw9InVybCgjZmZGdXIpIi8+CiAgICA8cGF0aCBkPSJNNTggNTQgTDQ2IDI4IEw3NiA0MiBaIiBmaWxsPSIjM2IyMDE0IiBzdHJva2U9Im5vbmUiLz4KICAgIDxwYXRoIGQ9Ik03NCA3OCBMNTggNDYgTDk2IDYwIFoiIGZpbGw9InVybCgjZmZDcmVhbSkiIHN0cm9rZT0ibm9uZSIvPgogICAgPHBhdGggZD0iTTE4NiA4OCBMMjE0IDI4IEwxNTIgNTYgWiIgZmlsbD0idXJsKCNmZkZ1cikiLz4KICAgIDxwYXRoIGQ9Ik0yMDIgNTQgTDIxNCAyOCBMMTg0IDQyIFoiIGZpbGw9IiMzYjIwMTQiIHN0cm9rZT0ibm9uZSIvPgogICAgPHBhdGggZD0iTTE4NiA3OCBMMjAyIDQ2IEwxNjQgNjAgWiIgZmlsbD0idXJsKCNmZkNyZWFtKSIgc3Ryb2tlPSJub25lIi8+CiAgPC9nPgogIDwhLS0gQ3V0ZSBjaGVlay10dWZ0ZWQgZm94IGhlYWQgLS0+CiAgPHBhdGggZD0iTTY2IDEwNiBDNjQgNjQgOTQgNDggMTMwIDQ4IEMxNjYgNDggMTk2IDY0IDE5NCAxMDYgQzE5OCAxMTggMTkyIDEzMiAxNzggMTM2IEMxNjYgMTQ2IDE0OCAxNTIgMTMwIDE1MiBDMTEyIDE1MiA5NCAxNDYgODIgMTM2IEM2OCAxMzIgNjIgMTE4IDY2IDEwNiBaIgogICAgICAgIGZpbGw9InVybCgjZmZGdXIpIiBzdHJva2U9IiM0MjFmMGUiIHN0cm9rZS13aWR0aD0iNy41IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPCEtLSBXaGl0ZSBsb3dlciBjaGVla3MgJiBtdXp6bGUgLS0+CiAgPHBhdGggZD0iTTc2IDEyMiBDOTAgMTE2IDExMiAxMTggMTMwIDEyMCBDMTQ4IDExOCAxNzAgMTE2IDE4NCAxMjIgQzE3OCAxNDAgMTU2IDE1MCAxMzAgMTUwIEMxMDQgMTUwIDgyIDE0MCA3NiAxMjIgWiIKICAgICAgICBmaWxsPSJ1cmwoI2ZmQ3JlYW0pIi8+CiAgPCEtLSBSb3N5IGJsdXNoIGNoZWVrcyAtLT4KICA8ZWxsaXBzZSBjeD0iOTAiIGN5PSIxMjIiIHJ4PSIxMSIgcnk9IjYuNSIgZmlsbD0iI2ZmN2Q3ZCIgb3BhY2l0eT0iMC41MiIvPgogIDxlbGxpcHNlIGN4PSIxNzAiIGN5PSIxMjIiIHJ4PSIxMSIgcnk9IjYuNSIgZmlsbD0iI2ZmN2Q3ZCIgb3BhY2l0eT0iMC41MiIvPgogIDwhLS0gSGFwcHkgc3F1aW50aW5nIHNtaWxpbmcgZXllcyAoXiBeKSAtLT4KICA8cGF0aCBkPSJNODggMTA2IFExMDIgOTAgMTE2IDEwNiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjM2IxZDBkIiBzdHJva2Utd2lkdGg9IjYuNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgPHBhdGggZD0iTTE0NCAxMDYgUTE1OCA5MCAxNzIgMTA2IiBmaWxsPSJub25lIiBzdHJva2U9IiMzYjFkMGQiIHN0cm9rZS13aWR0aD0iNi41IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8IS0tIEdsb3NzeSBibGFjayBmb3ggbm9zZSAtLT4KICA8ZWxsaXBzZSBjeD0iMTMwIiBjeT0iMTE4IiByeD0iOC41IiByeT0iNiIgZmlsbD0iIzJiMTcwZSIvPgogIDxlbGxpcHNlIGN4PSIxMjgiIGN5PSIxMTYiIHJ4PSIzIiByeT0iMS44IiBmaWxsPSIjZmZmZmZmIiBvcGFjaXR5PSIwLjciLz4KICA8IS0tIFdpZGUgY2hlZXJmdWwgb3BlbiBzbWlsZSB3aXRoIHBpbmsgdG9uZ3VlICYgdGlueSBmYW5ncyAtLT4KICA8cGF0aCBkPSJNMTA4IDEyOCBRMTMwIDE1MiAxNTIgMTI4IFExMzAgMTM0IDEwOCAxMjggWiIgZmlsbD0iI2E4MzI0MiIgc3Ryb2tlPSIjM2IxZDBkIiBzdHJva2Utd2lkdGg9IjQuMiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSIxMzgiIHJ4PSIxMSIgcnk9IjUuNSIgZmlsbD0iI2ZmODU5NiIvPgogIDxwb2x5Z29uIHBvaW50cz0iMTE2LDEzMCAxMjAsMTM3IDEyNCwxMzEiIGZpbGw9IiNmZmZmZmYiLz4KICA8cG9seWdvbiBwb2ludHM9IjEzNiwxMzEgMTQwLDEzNyAxNDQsMTMwIiBmaWxsPSIjZmZmZmZmIi8+Cjwvc3ZnPg==","furwolf":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0iZndDb2F0IiBjeD0iNDQlIiBjeT0iMzAlIiByPSI3MiUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjOWU5Mjg2Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iNTIlIiBzdG9wLWNvbG9yPSIjNjk1ZjU2Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzNlMzYzMCIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0iZndUYW4iIGN4PSI0OCUiIGN5PSIzNSUiIHI9IjY4JSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmMGM3OTQiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI2NSUiIHN0b3AtY29sb3I9IiNjZmEwNjgiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjOWM3MDNlIi8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPHJhZGlhbEdyYWRpZW50IGlkPSJmd01hbmUiIGN4PSI1MCUiIGN5PSIzNSUiIHI9IjcwJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmZmZmYiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI3MiUiIHN0b3AtY29sb3I9IiNmN2VmZTIiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjZGZkMWJjIi8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPHJhZGlhbEdyYWRpZW50IGlkPSJmd0V5ZSIgY3g9IjQyJSIgY3k9IjM4JSIgcj0iNjAlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2ZmZjQ4ZiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjU1JSIgc3RvcC1jb2xvcj0iI2Y1YjMxYSIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNiNTZhMDAiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgPC9kZWZzPgogIDwhLS0gRmx1ZmZ5IGdyZXktYnJvd24gdGFpbCBwZWVraW5nIHJpZ2h0IC0tPgogIDxwYXRoIGQ9Ik0xNzggMTkyIEMyMTAgMTk0IDIyOCAxNzYgMjIyIDE1MiBDMjE2IDE0MCAxOTggMTQ4IDE4NiAxNjggWiIKICAgICAgICBmaWxsPSJ1cmwoI2Z3Q29hdCkiIHN0cm9rZT0iIzJlMjQxZCIgc3Ryb2tlLXdpZHRoPSI2LjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8IS0tIFNlYXRlZCBoaW5kIGhhdW5jaGVzICh3YXJtIHRhbikgLS0+CiAgPGVsbGlwc2UgY3g9IjgyIiBjeT0iMTk2IiByeD0iMzAiIHJ5PSIyNiIgZmlsbD0idXJsKCNmd1RhbikiIHN0cm9rZT0iIzJlMjQxZCIgc3Ryb2tlLXdpZHRoPSI3Ii8+CiAgPGVsbGlwc2UgY3g9IjE3OCIgY3k9IjE5NiIgcng9IjMwIiByeT0iMjYiIGZpbGw9InVybCgjZndUYW4pIiBzdHJva2U9IiMyZTI0MWQiIHN0cm9rZS13aWR0aD0iNyIvPgogIDwhLS0gU3R1cmR5IHdvbGYgdG9yc28gLS0+CiAgPHBhdGggZD0iTTcyIDE1NCBDNjggMTIyIDkyIDEwOCAxMzAgMTA4IEMxNjggMTA4IDE5MiAxMjIgMTg4IDE1NCBDMTg0IDE5OCAxNjQgMjE4IDEzMCAyMTggQzk2IDIxOCA3NiAxOTggNzIgMTU0IFoiCiAgICAgICAgZmlsbD0idXJsKCNmd0NvYXQpIiBzdHJva2U9IiMyZTI0MWQiIHN0cm9rZS13aWR0aD0iNy41IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPCEtLSBIdWdlIGZsdWZmeSBjcmVhbS13aGl0ZSB3b2xmIGNoZXN0IG1hbmUgLS0+CiAgPHBhdGggZD0iTTc4IDEzNCBDODQgMTE0IDEwNiAxMTAgMTMwIDExMCBDMTU0IDExMCAxNzYgMTE0IDE4MiAxMzQgQzE4NCAxNTYgMTcyIDE3NCAxNTYgMTg0IEwxNDQgMTc2IEwxMzAgMTkwIEwxMTYgMTc2IEwxMDQgMTg0IEM4OCAxNzQgNzYgMTU2IDc4IDEzNCBaIgogICAgICAgIGZpbGw9InVybCgjZndNYW5lKSIgc3Ryb2tlPSIjMmUyNDFkIiBzdHJva2Utd2lkdGg9IjUuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDwhLS0gRnJvbnQgbGVncyAodGFuIHVwcGVyLCBzbm93LXdoaXRlIHBhd3Mgd2l0aCBjbGF3cykgLS0+CiAgPGcgc3Ryb2tlPSIjMmUyNDFkIiBzdHJva2Utd2lkdGg9IjYuNCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+CiAgICA8cGF0aCBkPSJNOTAgMTY2IEw4NiAyMTQgQzg2IDIyNiAxMTYgMjI2IDExNiAyMTQgTDExNCAxNjYgWiIgZmlsbD0idXJsKCNmd1RhbikiLz4KICAgIDxwYXRoIGQ9Ik0xNDYgMTY2IEwxNDQgMjE0IEMxNDQgMjI2IDE3NCAyMjYgMTc0IDIxNCBMMTcwIDE2NiBaIiBmaWxsPSJ1cmwoI2Z3VGFuKSIvPgogICAgPGVsbGlwc2UgY3g9IjEwMCIgY3k9IjIxOCIgcng9IjE5IiByeT0iMTIiIGZpbGw9InVybCgjZndNYW5lKSIvPgogICAgPGVsbGlwc2UgY3g9IjE2MCIgY3k9IjIxOCIgcng9IjE5IiByeT0iMTIiIGZpbGw9InVybCgjZndNYW5lKSIvPgogIDwvZz4KICA8ZyBzdHJva2U9IiMyZTI0MWQiIHN0cm9rZS13aWR0aD0iMy4yIiBzdHJva2UtbGluZWNhcD0icm91bmQiPgogICAgPHBhdGggZD0iTTkxIDIyMiBMOTEgMjI3IE0xMDAgMjIzIEwxMDAgMjI4IE0xMDkgMjIyIEwxMDkgMjI3Ii8+CiAgICA8cGF0aCBkPSJNMTUxIDIyMiBMMTUxIDIyNyBNMTYwIDIyMyBMMTYwIDIyOCBNMTY5IDIyMiBMMTY5IDIyNyIvPgogIDwvZz4KICA8IS0tIFRhbGwgdXByaWdodCB3b2xmIGVhcnMgLS0+CiAgPGcgc3Ryb2tlPSIjMmUyNDFkIiBzdHJva2Utd2lkdGg9IjciIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPHBhdGggZD0iTTc2IDg2IEw1OCAyNiBMMTEwIDU2IFoiIGZpbGw9InVybCgjZndDb2F0KSIvPgogICAgPHBhdGggZD0iTTc4IDc2IEw2OSA0MiBMMTAwIDYwIFoiIGZpbGw9InVybCgjZndNYW5lKSIgc3Ryb2tlPSJub25lIi8+CiAgICA8cGF0aCBkPSJNMTg0IDg2IEwyMDIgMjYgTDE1MCA1NiBaIiBmaWxsPSJ1cmwoI2Z3Q29hdCkiLz4KICAgIDxwYXRoIGQ9Ik0xODIgNzYgTDE5MSA0MiBMMTYwIDYwIFoiIGZpbGw9InVybCgjZndNYW5lKSIgc3Ryb2tlPSJub25lIi8+CiAgPC9nPgogIDwhLS0gRmx1ZmZ5IHR1ZnRlZCB3b2xmIGhlYWQgLS0+CiAgPHBhdGggZD0iTTY4IDEwNCBDNjYgNjQgOTQgNDYgMTMwIDQ2IEMxNjYgNDYgMTk0IDY0IDE5MiAxMDQgQzE5OCAxMTggMTkwIDEzMiAxNzQgMTM2IEMxNjIgMTQ2IDE0NiAxNTAgMTMwIDE1MCBDMTE0IDE1MCA5OCAxNDYgODYgMTM2IEM3MCAxMzIgNjIgMTE4IDY4IDEwNCBaIgogICAgICAgIGZpbGw9InVybCgjZndDb2F0KSIgc3Ryb2tlPSIjMmUyNDFkIiBzdHJva2Utd2lkdGg9IjcuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDwhLS0gV2hpdGUgY2hlZWsgJiBzbm91dCBtYXNrICsgd2FybSB0YW4gbm9zZSBicmlkZ2UgLS0+CiAgPHBhdGggZD0iTTc4IDExOCBDODggMTAwIDEwNiA5NCAxMTggMTAyIEwxMzAgMTA2IEwxNDIgMTAyIEMxNTQgOTQgMTcyIDEwMCAxODIgMTE4IEMxNzYgMTM4IDE1NiAxNDggMTMwIDE0OCBDMTA0IDE0OCA4NCAxMzggNzggMTE4IFoiCiAgICAgICAgZmlsbD0idXJsKCNmd01hbmUpIi8+CiAgPHBhdGggZD0iTTExNiAxMDIgUTEzMCA5NCAxNDQgMTAyIEwxNDAgMTI0IFExMzAgMTI4IDEyMCAxMjQgWiIgZmlsbD0idXJsKCNmd1RhbikiLz4KICA8IS0tIFNoYXJwIGdvbGRlbi1hbWJlciB3b2xmIGV5ZXMgLS0+CiAgPGc+CiAgICA8ZWxsaXBzZSBjeD0iMTAyIiBjeT0iMTA0IiByeD0iMTEuNSIgcnk9IjkiIGZpbGw9InVybCgjZndFeWUpIiBzdHJva2U9IiMyZTI0MWQiIHN0cm9rZS13aWR0aD0iNC4yIi8+CiAgICA8Y2lyY2xlIGN4PSIxMDQiIGN5PSIxMDQiIHI9IjQuNSIgZmlsbD0iIzFlMTcxMiIvPgogICAgPGNpcmNsZSBjeD0iOTkiIGN5PSIxMDEiIHI9IjIuOCIgZmlsbD0iI2ZmZmZmZiIvPgogICAgPGVsbGlwc2UgY3g9IjE1OCIgY3k9IjEwNCIgcng9IjExLjUiIHJ5PSI5IiBmaWxsPSJ1cmwoI2Z3RXllKSIgc3Ryb2tlPSIjMmUyNDFkIiBzdHJva2Utd2lkdGg9IjQuMiIvPgogICAgPGNpcmNsZSBjeD0iMTU2IiBjeT0iMTA0IiByPSI0LjUiIGZpbGw9IiMxZTE3MTIiLz4KICAgIDxjaXJjbGUgY3g9IjE1MyIgY3k9IjEwMSIgcj0iMi44IiBmaWxsPSIjZmZmZmZmIi8+CiAgICA8cGF0aCBkPSJNODggOTQgUTEwMiA5OCAxMTQgOTYiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzJlMjQxZCIgc3Ryb2tlLXdpZHRoPSI0LjgiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogICAgPHBhdGggZD0iTTE3MiA5NCBRMTU4IDk4IDE0NiA5NiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjMmUyNDFkIiBzdHJva2Utd2lkdGg9IjQuOCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgPC9nPgogIDwhLS0gRGFyayBicm93biBub3NlICsgY29uZmlkZW50IHBvbGl0ZSB3b2xmIHNtaWxlIC0tPgogIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSIxMjAiIHJ4PSIxMCIgcnk9IjciIGZpbGw9IiMzMzIwMTYiLz4KICA8ZWxsaXBzZSBjeD0iMTI3IiBjeT0iMTE3LjUiIHJ4PSIzLjIiIHJ5PSIxLjgiIGZpbGw9IiNmZmZmZmYiIG9wYWNpdHk9IjAuNiIvPgogIDxwYXRoIGQ9Ik0xMDggMTMyIFExMjAgMTQwIDEzMCAxMzUgUTE0MCAxNDAgMTUyIDEzMiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjMmUyNDFkIiBzdHJva2Utd2lkdGg9IjQuNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+Cjwvc3ZnPg==","vbear":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0idmJGdXIiIGN4PSI0MiUiIGN5PSIzMCUiIHI9IjcyJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmMDliNTIiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI1MiUiIHN0b3AtY29sb3I9IiNjOTZiMmIiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjOGMzZjE0Ii8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPHJhZGlhbEdyYWRpZW50IGlkPSJ2YkNyZWFtIiBjeD0iNTAlIiBjeT0iMzUlIiByPSI2OCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmZGYyIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNzIlIiBzdG9wLWNvbG9yPSIjZmNlOGI4Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2UzYzA3YyIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0idmJFeWUiIGN4PSI0NSUiIGN5PSIzNSUiIHI9IjYyJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiM5NmY3ZmYiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI1MiUiIHN0b3AtY29sb3I9IiMyMmE2Y2MiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMGQ1MjZlIi8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogIDwvZGVmcz4KICA8IS0tIFJvdW5kIGNodWJieSBzZWF0ZWQgYmVhciBib2R5IC0tPgogIDxwYXRoIGQ9Ik01MiAxNjIgQzQ4IDExOCA3OCA5NiAxMzAgOTYgQzE4MiA5NiAyMTIgMTE4IDIwOCAxNjIgQzIwNCAyMDggMTc2IDIyNiAxMzAgMjI2IEM4NCAyMjYgNTYgMjA4IDUyIDE2MiBaIgogICAgICAgIGZpbGw9InVybCgjdmJGdXIpIiBzdHJva2U9IiM0NTFmMGEiIHN0cm9rZS13aWR0aD0iNy44IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPCEtLSBJY29uaWMgYnJpZ2h0IGNyZWFtIFYtbWFyayBvbiBjaGVzdCAoc2lnbmF0dXJlIDQzLnBuZyBkZXRhaWwhKSAtLT4KICA8cGF0aCBkPSJNODQgMTM0IEwxMzAgMTY0IEwxNzYgMTM0IEwxNjQgMTU4IEwxMzAgMTgyIEw5NiAxNTggWiIKICAgICAgICBmaWxsPSJ1cmwoI3ZiQ3JlYW0pIi8+CiAgPCEtLSBDaHViYnkgaGluZCBmZWV0IHdpdGggY3V0ZSBkYXJrIGJyb3duIHBhdyBwYWRzIC0tPgogIDxnIHN0cm9rZT0iIzQ1MWYwYSIgc3Ryb2tlLXdpZHRoPSI2LjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPGVsbGlwc2UgY3g9IjY2IiBjeT0iMjA0IiByeD0iMjIiIHJ5PSIxOCIgZmlsbD0iI2E4NTIxZSIgdHJhbnNmb3JtPSJyb3RhdGUoLTI0IDY2IDIwNCkiLz4KICAgIDxlbGxpcHNlIGN4PSIxOTQiIGN5PSIyMDQiIHJ4PSIyMiIgcnk9IjE4IiBmaWxsPSIjYTg1MjFlIiB0cmFuc2Zvcm09InJvdGF0ZSgyNCAxOTQgMjA0KSIvPgogIDwvZz4KICA8ZyBmaWxsPSIjNGQyNjEyIj4KICAgIDxlbGxpcHNlIGN4PSI2NCIgY3k9IjIwOCIgcng9IjEwIiByeT0iOCIgdHJhbnNmb3JtPSJyb3RhdGUoLTI0IDY0IDIwOCkiLz4KICAgIDxjaXJjbGUgY3g9IjU2IiBjeT0iMTk2IiByPSIzLjIiLz48Y2lyY2xlIGN4PSI2NCIgY3k9IjE5MyIgcj0iMy4yIi8+PGNpcmNsZSBjeD0iNzIiIGN5PSIxOTUiIHI9IjMuMiIvPgogICAgPGVsbGlwc2UgY3g9IjE5NiIgY3k9IjIwOCIgcng9IjEwIiByeT0iOCIgdHJhbnNmb3JtPSJyb3RhdGUoMjQgMTk2IDIwOCkiLz4KICAgIDxjaXJjbGUgY3g9IjE4OCIgY3k9IjE5NSIgcj0iMy4yIi8+PGNpcmNsZSBjeD0iMTk2IiBjeT0iMTkzIiByPSIzLjIiLz48Y2lyY2xlIGN4PSIyMDQiIGN5PSIxOTYiIHI9IjMuMiIvPgogIDwvZz4KICA8IS0tIFBsdW1wIGZyb250IGJlYXIgcGF3cyByZXN0aW5nIGZvcndhcmQgLS0+CiAgPGcgc3Ryb2tlPSIjNDUxZjBhIiBzdHJva2Utd2lkdGg9IjYuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+CiAgICA8ZWxsaXBzZSBjeD0iMTAyIiBjeT0iMjE4IiByeD0iMjIiIHJ5PSIxNSIgZmlsbD0idXJsKCN2YkZ1cikiLz4KICAgIDxlbGxpcHNlIGN4PSIxNTgiIGN5PSIyMTgiIHJ4PSIyMiIgcnk9IjE1IiBmaWxsPSJ1cmwoI3ZiRnVyKSIvPgogIDwvZz4KICA8ZyBzdHJva2U9IiMyZTE0MDYiIHN0cm9rZS13aWR0aD0iMy40IiBzdHJva2UtbGluZWNhcD0icm91bmQiPgogICAgPHBhdGggZD0iTTkyIDIyNCBMOTAgMjMxIE0xMDIgMjI1IEwxMDIgMjMyIE0xMTIgMjI0IEwxMTQgMjMxIi8+CiAgICA8cGF0aCBkPSJNMTQ4IDIyNCBMMTQ2IDIzMSBNMTU4IDIyNSBMMTU4IDIzMiBNMTY4IDIyNCBMMTcwIDIzMSIvPgogIDwvZz4KICA8IS0tIFJvdW5kIHRlZGR5LWJlYXIgZWFycyAtLT4KICA8ZyBzdHJva2U9IiM0NTFmMGEiIHN0cm9rZS13aWR0aD0iNy4yIj4KICAgIDxjaXJjbGUgY3g9Ijc0IiBjeT0iNjAiIHI9IjIyIiBmaWxsPSJ1cmwoI3ZiRnVyKSIvPgogICAgPGNpcmNsZSBjeD0iNzQiIGN5PSI2MCIgcj0iMTEiIGZpbGw9IiNlNjhhNGMiIHN0cm9rZT0ibm9uZSIvPgogICAgPGNpcmNsZSBjeD0iMTg2IiBjeT0iNjAiIHI9IjIyIiBmaWxsPSJ1cmwoI3ZiRnVyKSIvPgogICAgPGNpcmNsZSBjeD0iMTg2IiBjeT0iNjAiIHI9IjExIiBmaWxsPSIjZTY4YTRjIiBzdHJva2U9Im5vbmUiLz4KICA8L2c+CiAgPCEtLSBCaWcgcm91bmQgZnJpZW5kbHkgYmVhciBoZWFkIC0tPgogIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSI5NiIgcng9IjY0IiByeT0iNTIiIGZpbGw9InVybCgjdmJGdXIpIiBzdHJva2U9IiM0NTFmMGEiIHN0cm9rZS13aWR0aD0iNy44Ii8+CiAgPCEtLSBDdXRlIGNyZWFtIGRvdCBleWVicm93cyAtLT4KICA8ZWxsaXBzZSBjeD0iMTA2IiBjeT0iNzIiIHJ4PSI3LjUiIHJ5PSI0LjUiIGZpbGw9IiNmZmYyY2MiLz4KICA8ZWxsaXBzZSBjeD0iMTU0IiBjeT0iNzIiIHJ4PSI3LjUiIHJ5PSI0LjUiIGZpbGw9IiNmZmYyY2MiLz4KICA8IS0tIENyZWFtIG92YWwgbXV6emxlIC0tPgogIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSIxMTYiIHJ4PSIzMSIgcnk9IjIzIiBmaWxsPSJ1cmwoI3ZiQ3JlYW0pIi8+CiAgPCEtLSBCaWcgc3BhcmtsaW5nIHNreS1ibHVlIGV5ZXMgLS0+CiAgPGc+CiAgICA8Y2lyY2xlIGN4PSIxMDAiIGN5PSI5NCIgcj0iMTIiIGZpbGw9InVybCgjdmJFeWUpIiBzdHJva2U9IiMzODE4MDgiIHN0cm9rZS13aWR0aD0iNC4yIi8+CiAgICA8Y2lyY2xlIGN4PSIxMDEiIGN5PSI5NSIgcj0iNS41IiBmaWxsPSIjMTYyMjI5Ii8+CiAgICA8Y2lyY2xlIGN4PSI5NiIgY3k9IjkwIiByPSIzLjgiIGZpbGw9IiNmZmZmZmYiLz4KICAgIDxjaXJjbGUgY3g9IjE2MCIgY3k9Ijk0IiByPSIxMiIgZmlsbD0idXJsKCN2YkV5ZSkiIHN0cm9rZT0iIzM4MTgwOCIgc3Ryb2tlLXdpZHRoPSI0LjIiLz4KICAgIDxjaXJjbGUgY3g9IjE1OSIgY3k9Ijk1IiByPSI1LjUiIGZpbGw9IiMxNjIyMjkiLz4KICAgIDxjaXJjbGUgY3g9IjE1NSIgY3k9IjkwIiByPSIzLjgiIGZpbGw9IiNmZmZmZmYiLz4KICA8L2c+CiAgPCEtLSBCZWFyIG5vc2UgKyBqb3lmdWwgd2lkZSBvcGVuIHNtaWxlIHdpdGggY3V0ZSB0aW55IGZhbmdzIC0tPgogIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSIxMDQiIHJ4PSIxMiIgcnk9IjguNSIgZmlsbD0iIzNkMjIxNSIvPgogIDxlbGxpcHNlIGN4PSIxMjYiIGN5PSIxMDEiIHJ4PSI0IiByeT0iMi4yIiBmaWxsPSIjZmZmZmZmIiBvcGFjaXR5PSIwLjU1Ii8+CiAgPHBhdGggZD0iTTEwNiAxMTYgUTEzMCAxNDAgMTU0IDExNiBRMTMwIDEyMiAxMDYgMTE2IFoiIGZpbGw9IiM5YzJjM2MiIHN0cm9rZT0iIzNkMjIxNSIgc3Ryb2tlLXdpZHRoPSI0LjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8ZWxsaXBzZSBjeD0iMTMwIiBjeT0iMTI3IiByeD0iMTIiIHJ5PSI1LjUiIGZpbGw9IiNmZjgyOTQiLz4KICA8cG9seWdvbiBwb2ludHM9IjExMywxMTggMTE3LDEyNSAxMjEsMTE5IiBmaWxsPSIjZmZmZmZmIi8+CiAgPHBvbHlnb24gcG9pbnRzPSIxMzksMTE5IDE0MywxMjUgMTQ3LDExOCIgZmlsbD0iI2ZmZmZmZiIvPgo8L3N2Zz4=","giantbear":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0iZ2JGdXIiIGN4PSI0MiUiIGN5PSIyOCUiIHI9Ijc0JSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNjNDg3NTIiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI0OCUiIHN0b3AtY29sb3I9IiM4MDRhMjIiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjNDIyMTBiIi8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPHJhZGlhbEdyYWRpZW50IGlkPSJnYk11enpsZSIgY3g9IjQ4JSIgY3k9IjMyJSIgcj0iNjglIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2Y1YzY3OCIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjY1JSIgc3RvcC1jb2xvcj0iI2M5ODUzZSIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiM4NzRmMWIiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgICA8bGluZWFyR3JhZGllbnQgaWQ9ImdiSG9uZXkiIHgxPSIwJSIgeTE9IjAlIiB4Mj0iMTAwJSIgeTI9IjEwMCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmMjhjIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNDUlIiBzdG9wLWNvbG9yPSIjZjU5ZTBiIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2I0NTMwOSIvPgogICAgPC9saW5lYXJHcmFkaWVudD4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0iZ2JFeWUiIGN4PSI0NSUiIGN5PSI0MCUiIHI9IjYwJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmZmZmYiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI0NSUiIHN0b3AtY29sb3I9IiNmZmU4NGQiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjZDk3NzA2Ii8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogIDwvZGVmcz4KICA8IS0tIE1hc3NpdmUgaHVsa2luZyBtdXNjdWxhciBncml6emx5IHRvcnNvICYgYnJvYWQgZnVycnkgc2hvdWxkZXJzIC0tPgogIDxwYXRoIGQ9Ik0yNiAxNjggQzIyIDEwNCA2MiA2NiAxMzAgNjYgQzE5OCA2NiAyMzggMTA0IDIzNCAxNjggQzIzMCAyMTggMTk0IDIzNiAxMzAgMjM2IEM2NiAyMzYgMzAgMjE4IDI2IDE2OCBaIgogICAgICAgIGZpbGw9InVybCgjZ2JGdXIpIiBzdHJva2U9IiMyYjEyMDUiIHN0cm9rZS13aWR0aD0iOCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDwhLS0gTXVzY3VsYXIgY2hlc3QgZGVmaW5pdGlvbiBsaW5lcyAtLT4KICA8cGF0aCBkPSJNNzYgMTY2IFExMDQgMTgyIDEyNiAxNjggTTE4NCAxNjYgUTE1NiAxODIgMTM0IDE2OCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjM2QxZDBhIiBzdHJva2Utd2lkdGg9IjYiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC42NSIvPgogIDwhLS0gR2lhbnQgYm9zcyByb3VuZCBiZWFyIGVhcnMgLS0+CiAgPGcgc3Ryb2tlPSIjMmIxMjA1IiBzdHJva2Utd2lkdGg9IjcuMiI+CiAgICA8Y2lyY2xlIGN4PSI2OCIgY3k9IjU0IiByPSIyMiIgZmlsbD0idXJsKCNnYkZ1cikiLz4KICAgIDxjaXJjbGUgY3g9IjY4IiBjeT0iNTQiIHI9IjEwIiBmaWxsPSIjYTg2ODM4IiBzdHJva2U9Im5vbmUiLz4KICAgIDxjaXJjbGUgY3g9IjE5MiIgY3k9IjU0IiByPSIyMiIgZmlsbD0idXJsKCNnYkZ1cikiLz4KICAgIDxjaXJjbGUgY3g9IjE5MiIgY3k9IjU0IiByPSIxMCIgZmlsbD0iI2E4NjgzOCIgc3Ryb2tlPSJub25lIi8+CiAgPC9nPgogIDwhLS0gSHVnZSBmaWVyY2UgZ3JpenpseSBoZWFkIC0tPgogIDxwYXRoIGQ9Ik01OCA5OCBDNTYgNTQgODggMzQgMTMwIDM0IEMxNzIgMzQgMjA0IDU0IDIwMiA5OCBDMjAyIDEzOCAxNzIgMTU4IDEzMCAxNTggQzg4IDE1OCA1OCAxMzggNTggOTggWiIKICAgICAgICBmaWxsPSJ1cmwoI2diRnVyKSIgc3Ryb2tlPSIjMmIxMjA1IiBzdHJva2Utd2lkdGg9IjcuOCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDwhLS0gU25hcmxpbmcgZ29sZGVuLXRhbiBzbm91dCAmIGphdyAtLT4KICA8cGF0aCBkPSJNOTAgMTA4IEM5MCA4OCAxMTAgODIgMTMwIDgyIEMxNTAgODIgMTcwIDg4IDE3MCAxMDggQzE3MiAxMzggMTU0IDE1NiAxMzAgMTU2IEMxMDYgMTU2IDg4IDEzOCA5MCAxMDggWiIKICAgICAgICBmaWxsPSJ1cmwoI2diTXV6emxlKSIgc3Ryb2tlPSIjM2QxZDBhIiBzdHJva2Utd2lkdGg9IjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8IS0tIEdsb3dpbmcgZmllcmNlIGdvbGRlbiBib3NzIGV5ZXMgJiBoZWF2eSBhbmdyeSBicm93cyAtLT4KICA8Zz4KICAgIDxwb2x5Z29uIHBvaW50cz0iODAsODIgMTE0LDk0IDEwNiwxMDggODIsMTAyIiBmaWxsPSJ1cmwoI2diRXllKSIgc3Ryb2tlPSIjMmIxMjA1IiBzdHJva2Utd2lkdGg9IjQuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogICAgPGNpcmNsZSBjeD0iOTkiIGN5PSI5NiIgcj0iNC4yIiBmaWxsPSIjMmIxMjA1Ii8+CiAgICA8cG9seWdvbiBwb2ludHM9IjE4MCw4MiAxNDYsOTQgMTU0LDEwOCAxNzgsMTAyIiBmaWxsPSJ1cmwoI2diRXllKSIgc3Ryb2tlPSIjMmIxMjA1IiBzdHJva2Utd2lkdGg9IjQuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogICAgPGNpcmNsZSBjeD0iMTYxIiBjeT0iOTYiIHI9IjQuMiIgZmlsbD0iIzJiMTIwNSIvPgogICAgPHBhdGggZD0iTTc0IDc4IEwxMTggOTIgTTE4NiA3OCBMMTQyIDkyIiBzdHJva2U9IiMyYjEyMDUiIHN0cm9rZS13aWR0aD0iOCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgPC9nPgogIDwhLS0gQmlnIGRhcmsgZ3JpenpseSBub3NlIC0tPgogIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSIxMDAiIHJ4PSIxNCIgcnk9IjkuNSIgZmlsbD0iIzI0MTUwZSIvPgogIDxlbGxpcHNlIGN4PSIxMjYiIGN5PSI5NyIgcng9IjQuNSIgcnk9IjIuMiIgZmlsbD0iI2ZmZmZmZiIgb3BhY2l0eT0iMC41Ii8+CiAgPCEtLSBXaWRlIHJvYXJpbmcgbW91dGggd2l0aCBzaGFycCBmYW5ncyAmIHJvYXJpbmcgdG9uZ3VlIC0tPgogIDxwYXRoIGQ9Ik05OCAxMTggUTEzMCAxMTIgMTYyIDExOCBDMTY0IDE0NCAxNDggMTU0IDEzMCAxNTQgQzExMiAxNTQgOTYgMTQ0IDk4IDExOCBaIgogICAgICAgIGZpbGw9IiM2ZTEzMWYiIHN0cm9rZT0iIzJiMTIwNSIgc3Ryb2tlLXdpZHRoPSI1IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPGVsbGlwc2UgY3g9IjEzMCIgY3k9IjE0NCIgcng9IjE3IiByeT0iOCIgZmlsbD0iI2U2NTM2NyIvPgogIDxnIGZpbGw9IiNmZmZmZmYiIHN0cm9rZT0iIzJiMTIwNSIgc3Ryb2tlLXdpZHRoPSIyLjYiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPHBvbHlnb24gcG9pbnRzPSIxMDQsMTE3IDExMCwxMzIgMTE2LDExOCIvPgogICAgPHBvbHlnb24gcG9pbnRzPSIxNDQsMTE4IDE1MCwxMzIgMTU2LDExNyIvPgogICAgPHBvbHlnb24gcG9pbnRzPSIxMTgsMTE3IDEyMiwxMjUgMTI2LDExNyIvPgogICAgPHBvbHlnb24gcG9pbnRzPSIxMzQsMTE3IDEzOCwxMjUgMTQyLDExNyIvPgogICAgPHBvbHlnb24gcG9pbnRzPSIxMDksMTQ3IDExNCwxMzcgMTE5LDE0OCIvPgogICAgPHBvbHlnb24gcG9pbnRzPSIxNDEsMTQ4IDE0NiwxMzcgMTUxLDE0NyIvPgogIDwvZz4KICA8IS0tIER5bmFtaWMgZ29sZGVuIGhvbmV5IHdhdmUgc3BsYXNoIGFjcm9zcyBib3R0b20gcGF3cyAoaWNvbmljIDQ0LnBuZyEpIC0tPgogIDxwYXRoIGQ9Ik0xOCAxODggQzQ0IDIxMCA3OCAyMTQgMTE0IDIwMiBDMTQyIDE5MiAxNzggMjA4IDI0MiAxODIgQzIzNCAyMjIgMTk4IDI0MiAxMzAgMjQyIEM2MiAyNDIgMjYgMjI0IDE4IDE4OCBaIgogICAgICAgIGZpbGw9InVybCgjZ2JIb25leSkiIHN0cm9rZT0iIzVjMjgwNCIgc3Ryb2tlLXdpZHRoPSI2LjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8cGF0aCBkPSJNNDggMjE0IFE5NiAyMjYgMTQ4IDIxNCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmOGM0IiBzdHJva2Utd2lkdGg9IjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC44Ii8+CiAgPGNpcmNsZSBjeD0iMzgiIGN5PSIxNzYiIHI9IjYuNSIgZmlsbD0iI2ZkZTA0NyIgc3Ryb2tlPSIjNWMyODA0IiBzdHJva2Utd2lkdGg9IjMuMiIvPgogIDxjaXJjbGUgY3g9IjIyNCIgY3k9IjE2OCIgcj0iNy41IiBmaWxsPSIjZmRlMDQ3IiBzdHJva2U9IiM1YzI4MDQiIHN0cm9rZS13aWR0aD0iMy4yIi8+CiAgPGNpcmNsZSBjeD0iMjA2IiBjeT0iMTg2IiByPSI0LjUiIGZpbGw9IiNmZmY4YzQiLz4KPC9zdmc+","repanfu":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0icnBSZWQiIGN4PSIzOCUiIGN5PSIyOCUiIHI9Ijc0JSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmODcxNzEiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI0OCUiIHN0b3AtY29sb3I9IiNjODFlMWUiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjN2YxZDFkIi8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPHJhZGlhbEdyYWRpZW50IGlkPSJycFdoaXRlIiBjeD0iNDQlIiBjeT0iMzAlIiByPSI3MiUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmZmZmIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNzAlIiBzdG9wLWNvbG9yPSIjZjdmMWU2Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2RkZDFiZSIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0icnBTY2FyZiIgeDE9IjE1JSIgeTE9IjAlIiB4Mj0iODUlIiB5Mj0iMTAwJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiM0YjU1NjMiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI1MCUiIHN0b3AtY29sb3I9IiMyNzI3MmEiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMTExODI3Ii8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogICAgPGxpbmVhckdyYWRpZW50IGlkPSJycFBhbnRzIiB4MT0iMjAlIiB5MT0iMCUiIHgyPSI4MCUiIHkyPSIxMDAlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iIzUyNTI1YiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjU1JSIgc3RvcC1jb2xvcj0iIzM0Mzg0MCIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiMxZTIyMjkiLz4KICAgIDwvbGluZWFyR3JhZGllbnQ+CiAgPC9kZWZzPgoKICA8IS0tIE1hcnRpYWwgYXJ0cyBkYXJrIHBhbnRzICYgd2lkZSBwb3dlciBzdGFuY2UgbGVncyAtLT4KICA8ZyBzdHJva2U9IiMyOTEyMTIiIHN0cm9rZS13aWR0aD0iNy4yIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxwYXRoIGQ9Ik04NCAxNjYgTDQ0IDIxOCBDNDAgMjI4IDY2IDIzNiA4NiAyMjYgTDEyMCAxOTAgWiIgZmlsbD0idXJsKCNycFBhbnRzKSIvPgogICAgPHBhdGggZD0iTTE0OCAxNjQgTDE5MCAyMTggQzE5NCAyMzAgMTY0IDIzNiAxNDQgMjI2IEwxMjQgMTkwIFoiIGZpbGw9InVybCgjcnBQYW50cykiLz4KICAgIDxlbGxpcHNlIGN4PSI0OCIgY3k9IjIyNCIgcng9IjE2IiByeT0iMTEiIGZpbGw9InVybCgjcnBSZWQpIi8+CiAgICA8ZWxsaXBzZSBjeD0iMTgyIiBjeT0iMjI0IiByeD0iMTYiIHJ5PSIxMSIgZmlsbD0idXJsKCNycFJlZCkiLz4KICA8L2c+CgogIDwhLS0gQmFjayByaWdodCBhcm0gcHVuY2hpbmcgYmFjay1yaWdodCAtLT4KICA8ZyBzdHJva2U9IiMyOTEyMTIiIHN0cm9rZS13aWR0aD0iNy4yIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxwYXRoIGQ9Ik0xNjggMTA2IEMxOTggMTEyIDIyMiAxMjggMjMyIDE1MiBDMjM4IDE2NiAyMjAgMTgwIDIwMiAxNzQgQzE4NiAxNjggMTc2IDE0NiAxNjAgMTM0IFoiIGZpbGw9InVybCgjcnBSZWQpIi8+CiAgICA8Y2lyY2xlIGN4PSIyMjIiIGN5PSIxNjQiIHI9IjE5IiBmaWxsPSJ1cmwoI3JwUmVkKSIvPgogICAgPHBhdGggZD0iTTIxMiAxNjIgTDIxMiAxNzQgTTIyMiAxNjMgTDIyMiAxNzUgTTIzMSAxNjEgTDIzMSAxNzIiIHN0cm9rZT0iIzI5MTIxMiIgc3Ryb2tlLXdpZHRoPSIzLjYiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogIDwvZz4KCiAgPCEtLSBCcm9hZCBtdXNjdWxhciB0b3Jzbzogd2hpdGUgdXBwZXIgYmFjayArIGNyaW1zb24gY2hlc3QgKyBjcmVhbSBiZWxseSAtLT4KICA8cGF0aCBkPSJNNjIgMTI4IEM2NCA4OCA5NCA3NCAxMzQgNzYgQzE3MiA3OCAxOTIgOTggMTg2IDEzNCBMMTcyIDE4NCBDMTUwIDE5OCAxMDYgMTk4IDg0IDE4NCBaIgogICAgICAgIGZpbGw9InVybCgjcnBXaGl0ZSkiIHN0cm9rZT0iIzI5MTIxMiIgc3Ryb2tlLXdpZHRoPSI3LjYiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8cGF0aCBkPSJNNzIgMTE4IEM5OCAxMDIgMTU2IDEwMiAxODQgMTIwIEwxNzYgMTU0IEMxNTIgMTY2IDEwNCAxNjYgNzggMTUyIFoiCiAgICAgICAgZmlsbD0idXJsKCNycFJlZCkiIHN0cm9rZT0iIzI5MTIxMiIgc3Ryb2tlLXdpZHRoPSI1LjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8cGF0aCBkPSJNMTA0IDE1NiBRMTM0IDE0NiAxNjIgMTU2IFExNTYgMTg2IDEzMiAxODggUTEwNiAxODYgMTA0IDE1NiBaIiBmaWxsPSJ1cmwoI3JwV2hpdGUpIi8+CgogIDwhLS0gRmxvd2luZyBibGFjayBuZWNrZXJjaGllZiAvIG1hcnRpYWwgc2NhcmYgJiBrbm90IHRhaWxzIC0tPgogIDxnIHN0cm9rZT0iIzE4MTgxYiIgc3Ryb2tlLXdpZHRoPSI2LjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPHBhdGggZD0iTTExNCA3MCBMOTQgNDYgTDEyNCA1NiBaIiBmaWxsPSJ1cmwoI3JwU2NhcmYpIi8+CiAgICA8cGF0aCBkPSJNMTI2IDY4IEwxNDYgNDQgTDEzOCA2NiBaIiBmaWxsPSJ1cmwoI3JwU2NhcmYpIi8+CiAgICA8cGF0aCBkPSJNOTggNzggQzkyIDEwNiAxMTggMTI4IDE1NiAxNDIgQzE3NCAxMzAgMTg0IDExMCAxNzYgODYgQzE1NCA5OCAxMjQgOTQgOTggNzggWiIgZmlsbD0idXJsKCNycFNjYXJmKSIvPgogIDwvZz4KICA8cGF0aCBkPSJNMTEyIDk2IFExNDAgMTE0IDE2OCAxMDgiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzUyNTI1YiIgc3Ryb2tlLXdpZHRoPSIzLjgiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC42NSIvPgoKICA8IS0tIE1hc3NpdmUgZm9yZWdyb3VuZCBsZWZ0IG11c2N1bGFyIHJlZCBhcm0gJiBjbGVuY2hlZCBmaXN0IC0tPgogIDxnIHN0cm9rZT0iIzI5MTIxMiIgc3Ryb2tlLXdpZHRoPSI3LjQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPHBhdGggZD0iTTg0IDEwNiBDNTQgMTE0IDQ4IDE0OCA2NCAxNzYgTDg4IDIxNCBDOTYgMjI2IDEyMiAyMjIgMTI0IDIwNiBMMTEyIDE2MCBDMTIyIDE0MiAxMTYgMTE0IDg0IDEwNiBaIiBmaWxsPSJ1cmwoI3JwUmVkKSIvPgogICAgPGVsbGlwc2UgY3g9IjEwNCIgY3k9IjIxMiIgcng9IjI0IiByeT0iMjAiIGZpbGw9InVybCgjcnBSZWQpIi8+CiAgICA8cGF0aCBkPSJNOTAgMjEyIEw5MCAyMjYgTTEwMiAyMTQgTDEwMiAyMjggTTExNCAyMTIgTDExNCAyMjUiIHN0cm9rZT0iIzI5MTIxMiIgc3Ryb2tlLXdpZHRoPSI0IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8L2c+CiAgPHBhdGggZD0iTTY4IDEzNCBDNjYgMTQ4IDcyIDE2MiA4MiAxNzIiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2ZjYTVhNSIgc3Ryb2tlLXdpZHRoPSI0LjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC41MiIvPgoKICA8IS0tIFJvdW5kIHBhbmRhIGVhcnMgKHdoaXRlIG91dGVyLCBjcmltc29uIGlubmVyKSAtLT4KICA8ZyBzdHJva2U9IiMyOTEyMTIiIHN0cm9rZS13aWR0aD0iNi44IiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxjaXJjbGUgY3g9IjExMCIgY3k9IjQ4IiByPSIxOCIgZmlsbD0idXJsKCNycFdoaXRlKSIvPgogICAgPGNpcmNsZSBjeD0iMTEyIiBjeT0iNTAiIHI9IjEwIiBmaWxsPSIjYjkxYzFjIiBzdHJva2U9Im5vbmUiLz4KICAgIDxjaXJjbGUgY3g9IjE4MiIgY3k9IjQ0IiByPSIxOCIgZmlsbD0idXJsKCNycFdoaXRlKSIvPgogICAgPGNpcmNsZSBjeD0iMTgwIiBjeT0iNDYiIHI9IjEwIiBmaWxsPSIjYjkxYzFjIiBzdHJva2U9Im5vbmUiLz4KICA8L2c+CgogIDwhLS0gUm91bmQgZmllcmNlIHdoaXRlIHBhbmRhIGhlYWQgLS0+CiAgPGVsbGlwc2UgY3g9IjE0OCIgY3k9Ijg0IiByeD0iNDYiIHJ5PSI0MCIgZmlsbD0idXJsKCNycFdoaXRlKSIgc3Ryb2tlPSIjMjkxMjEyIiBzdHJva2Utd2lkdGg9IjcuNCIvPgoKICA8IS0tIENyaW1zb24gcGFuZGEgZXllIHBhdGNoZXMgLS0+CiAgPHBhdGggZD0iTTExNCA4NiBDMTEwIDcyIDEyNCA2NiAxMzggNzYgQzE0MiA4NiAxMzQgMTAyIDEyMiAxMDAgQzExNCA5OCAxMTQgOTIgMTE0IDg2IFoiIGZpbGw9IiNjODFlMWUiLz4KICA8cGF0aCBkPSJNMTg0IDgyIEMxODggNjggMTc0IDY0IDE2MiA3NCBDMTU4IDg0IDE2NiA5OCAxNzggOTYgQzE4NCA5NCAxODQgODggMTg0IDgyIFoiIGZpbGw9IiNjODFlMWUiLz4KCiAgPCEtLSBJbnRlbnNlIG1hcnRpYWwtYXJ0cyBwYW5kYSBleWVzICYgZmllcmNlIGJyb3dzIC0tPgogIDxnPgogICAgPGVsbGlwc2UgY3g9IjEzMSIgY3k9IjgxIiByeD0iOSIgcnk9IjcuNSIgZmlsbD0iI2ZmZmZmZiIgc3Ryb2tlPSIjMjkxMjEyIiBzdHJva2Utd2lkdGg9IjMuNiIvPgogICAgPGNpcmNsZSBjeD0iMTMzIiBjeT0iODEiIHI9IjMuOCIgZmlsbD0iIzE4MTgxYiIvPgogICAgPGNpcmNsZSBjeD0iMTMxIiBjeT0iNzkiIHI9IjEuNiIgZmlsbD0iI2ZmZmZmZiIvPgogICAgPGVsbGlwc2UgY3g9IjE2OSIgY3k9Ijc5IiByeD0iOC41IiByeT0iNyIgZmlsbD0iI2ZmZmZmZiIgc3Ryb2tlPSIjMjkxMjEyIiBzdHJva2Utd2lkdGg9IjMuNiIvPgogICAgPGNpcmNsZSBjeD0iMTY3IiBjeT0iNzkiIHI9IjMuNiIgZmlsbD0iIzE4MTgxYiIvPgogICAgPGNpcmNsZSBjeD0iMTY1IiBjeT0iNzciIHI9IjEuNSIgZmlsbD0iI2ZmZmZmZiIvPgogICAgPHBhdGggZD0iTTExOCA2OCBMMTQyIDc2IiBzdHJva2U9IiM3ZjFkMWQiIHN0cm9rZS13aWR0aD0iNiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgICA8cGF0aCBkPSJNMTgwIDY2IEwxNTggNzUiIHN0cm9rZT0iIzdmMWQxZCIgc3Ryb2tlLXdpZHRoPSI2IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8L2c+CgogIDwhLS0gUGFuZGEgc25vdXQsIG5vc2UgJiBjb25maWRlbnQgc21pcmsgLS0+CiAgPGVsbGlwc2UgY3g9IjE1NCIgY3k9Ijk1IiByeD0iMTEiIHJ5PSI3IiBmaWxsPSIjMjcyNzJhIi8+CiAgPGVsbGlwc2UgY3g9IjE1MSIgY3k9IjkzIiByeD0iMy41IiByeT0iMS44IiBmaWxsPSIjZmZmZmZmIiBvcGFjaXR5PSIwLjU1Ii8+CiAgPHBhdGggZD0iTTEzNiAxMDYgUTE1MiAxMTQgMTY4IDEwNCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjMjkxMjEyIiBzdHJva2Utd2lkdGg9IjQuNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+Cjwvc3ZnPg==","ulroof":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0idWxGdXIiIGN4PSI0MCUiIGN5PSIyOCUiIHI9Ijc0JSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiM3ZGQzZmMiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI1MCUiIHN0b3AtY29sb3I9IiMzOGJkZjgiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMDM2OWExIi8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPHJhZGlhbEdyYWRpZW50IGlkPSJ1bFdoaXRlIiBjeD0iNDglIiBjeT0iMzUlIiByPSI3MCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmZmZmIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNzIlIiBzdG9wLWNvbG9yPSIjZjFmNWY5Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2NiZDVlMSIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0idWxEYXJrIiB4MT0iMjAlIiB5MT0iMCUiIHgyPSI4MCUiIHkyPSIxMDAlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iIzQ3NTU2OSIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjU1JSIgc3RvcC1jb2xvcj0iIzI3MmUzYSIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiMxMTE4MjciLz4KICAgIDwvbGluZWFyR3JhZGllbnQ+CiAgICA8cmFkaWFsR3JhZGllbnQgaWQ9InVsRXllIiBjeD0iNDUlIiBjeT0iNDAlIiByPSI2MCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmVmMDhhIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNTUlIiBzdG9wLWNvbG9yPSIjZmFjYzE1Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2NhOGEwNCIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICA8L2RlZnM+CgogIDwhLS0gVGF0dGVyZWQgZGFyayBzY2FyZiB0YWlsIGZsdXR0ZXJpbmcgaGlnaCBiZWhpbmQgLS0+CiAgPHBhdGggZD0iTTEzMiA3MCBDMTE4IDQ0IDEwMiAzMCA5OCAxNCBDMTEyIDI0IDEyNiAzOCAxMzQgNTIgQzE0MCA0OCAxNDggNTYgMTQ2IDcyIFoiCiAgICAgICAgZmlsbD0idXJsKCN1bERhcmspIiBzdHJva2U9IiMxMzIyMzgiIHN0cm9rZS13aWR0aD0iNS42IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CgogIDwhLS0gRmx1ZmZ5IGN5YW4tdG8td2hpdGUgY3VydmVkIHdvbGYgdGFpbCBvbiBsZWZ0IC0tPgogIDxwYXRoIGQ9Ik03MiAxNzQgQzM2IDE3MiAxNiAxNDYgMjggMTEyIEMzNCAxMjQgNDQgMTI0IDQ2IDExNCBDNDggMTM2IDYyIDE0NiA4MCAxNTIgWiIKICAgICAgICBmaWxsPSJ1cmwoI3VsRnVyKSIgc3Ryb2tlPSIjMTMyMjM4IiBzdHJva2Utd2lkdGg9IjYuOCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik0yOCAxMTIgQzM2IDEyMiA0NCAxMjIgNDggMTMyIEMzOCAxMzYgMjggMTMwIDI0IDEyMiBaIiBmaWxsPSJ1cmwoI3VsV2hpdGUpIi8+CgogIDwhLS0gUmFpc2VkIHJpZ2h0IGFybSBjb2NrZWQgYmFjayBpbiBtYXJ0aWFsIHB1bmNoIC0tPgogIDxnIHN0cm9rZT0iIzEzMjIzOCIgc3Ryb2tlLXdpZHRoPSI3IiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxwYXRoIGQ9Ik0xNDggODIgQzE3MCA2MCAyMDIgNjAgMjI2IDc4IEwyMTYgOTggQzE5NiA5MCAxNzYgOTIgMTU4IDEwNiBaIiBmaWxsPSJ1cmwoI3VsRnVyKSIvPgogICAgPHJlY3QgeD0iMjAwIiB5PSI3MCIgd2lkdGg9IjE2IiBoZWlnaHQ9IjI0IiByeD0iNCIgZmlsbD0idXJsKCN1bERhcmspIiB0cmFuc2Zvcm09InJvdGF0ZSgxNCAyMDggODIpIi8+CiAgICA8Y2lyY2xlIGN4PSIyMjgiIGN5PSI4OCIgcj0iMTUiIGZpbGw9InVybCgjdWxGdXIpIi8+CiAgPC9nPgoKICA8IS0tIENyb3VjaGluZyBsZWdzIGluIGRhcmsgbWFydGlhbCBwYW50cyAtLT4KICA8ZyBzdHJva2U9IiMxMzIyMzgiIHN0cm9rZS13aWR0aD0iNy4yIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxwYXRoIGQ9Ik02OCAxNTggTDQ2IDIxNiBDNTggMjI4IDkwIDIyNiAxMDYgMjEyIEwxMTQgMTc2IFoiIGZpbGw9InVybCgjdWxEYXJrKSIvPgogICAgPHBhdGggZD0iTTEzNiAxNDggQzE3MiAxMzggMjA4IDE1MCAyMDYgMTc2IEMyMDQgMTk2IDE3MiAyMDQgMTM0IDE5NiBaIiBmaWxsPSJ1cmwoI3VsRGFyaykiLz4KICAgIDxwYXRoIGQ9Ik0xNTYgMTY0IEMxODAgMTU4IDE5OCAxNjYgMTk2IDE4MCBDMTk0IDE5MiAxNzQgMTk2IDE1MCAxOTIgWiIgZmlsbD0idXJsKCN1bEZ1cikiLz4KICA8L2c+CgogIDwhLS0gTXVzY3VsYXIgY3lhbiB3b2xmIHRvcnNvICYgd2hpdGUgY2hlc3QgZnVyIC0tPgogIDxwYXRoIGQ9Ik02OCAxMjQgQzY2IDg2IDk4IDcwIDEzNCA3NCBDMTY0IDc4IDE3NiAxMDQgMTY2IDE0NCBMMTQ0IDE4NCBDMTE2IDE5MiA4NCAxODQgNjggMTYyIFoiCiAgICAgICAgZmlsbD0idXJsKCN1bEZ1cikiIHN0cm9rZT0iIzEzMjIzOCIgc3Ryb2tlLXdpZHRoPSI3LjYiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8cGF0aCBkPSJNMTE0IDExNCBDMTMyIDEwNiAxNTQgMTEyIDE1OCAxMzQgQzE1NiAxNTYgMTQyIDE3MCAxMjQgMTcyIEMxMTYgMTU0IDExMiAxMzQgMTE0IDExNCBaIgogICAgICAgIGZpbGw9InVybCgjdWxXaGl0ZSkiLz4KCiAgPCEtLSBSZWQtYW5kLXdoaXRlIG1hcnRpYWwgc2FzaCBiZWx0IC0tPgogIDxwYXRoIGQ9Ik02OCAxNTQgUTEwMiAxNzIgMTQyIDE2NCBMMTM4IDE4MCBROTggMTg4IDY0IDE3MCBaIgogICAgICAgIGZpbGw9IiNmOGZhZmMiIHN0cm9rZT0iIzEzMjIzOCIgc3Ryb2tlLXdpZHRoPSI1LjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8cGF0aCBkPSJNNjcgMTYyIFExMDEgMTgwIDE0MCAxNzIiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2RjMjYyNiIgc3Ryb2tlLXdpZHRoPSI1LjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgoKICA8IS0tIEZvcmVncm91bmQgbXVzY3VsYXIgYXJtIGNyb3VjaGVkIGxvdyB3aXRoIHdyaXN0IHdyYXAgJiBjbGF3ZWQgaGFuZCAtLT4KICA8ZyBzdHJva2U9IiMxMzIyMzgiIHN0cm9rZS13aWR0aD0iNy4yIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj4KICAgIDxwYXRoIGQ9Ik05NiAxMjQgQzExNiAxMzggMTI0IDE3MCAxMzggMTk2IEwxNTYgMjA4IEMxNjYgMjE4IDE1NiAyMzIgMTQwIDIyOCBMMTEyIDIwNCBDOTQgMTgyIDgyIDE1NiA5NiAxMjQgWiIgZmlsbD0idXJsKCN1bEZ1cikiLz4KICAgIDxyZWN0IHg9IjEyOCIgeT0iMTkyIiB3aWR0aD0iMjIiIGhlaWdodD0iMTYiIHJ4PSI0IiBmaWxsPSJ1cmwoI3VsRGFyaykiIHRyYW5zZm9ybT0icm90YXRlKC0zMiAxMzkgMjAwKSIvPgogICAgPHBhdGggZD0iTTE0OCAyMDYgTDE3NiAyMTYgTDE3MCAyMjggTDE1NiAyMjYgTDE2MCAyMzYgTDE0NiAyMzIgTDEzOCAyMTggWiIgZmlsbD0idXJsKCN1bEZ1cikiLz4KICA8L2c+CgogIDwhLS0gVGhpY2sgZGFyayBuaW5qYS9tYXJ0aWFsIHNjYXJmIGFyb3VuZCBuZWNrIC0tPgogIDxwYXRoIGQ9Ik05MCA4OCBDMTA0IDExNCAxNDIgMTI0IDE2NiAxMTIgQzE2NCAxMjYgMTQ0IDEzOCAxMTggMTM0IEM5NCAxMzAgODIgMTEwIDkwIDg4IFoiCiAgICAgICAgZmlsbD0idXJsKCN1bERhcmspIiBzdHJva2U9IiMxMzIyMzgiIHN0cm9rZS13aWR0aD0iNi40IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CgogIDwhLS0gUG9pbnRlZCB3b2xmIGVhcnMgLS0+CiAgPGcgc3Ryb2tlPSIjMTMyMjM4IiBzdHJva2Utd2lkdGg9IjYuNiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+CiAgICA8cG9seWdvbiBwb2ludHM9IjExNiw3NCAxMTQsMzQgMTM4LDYwIiBmaWxsPSJ1cmwoI3VsRnVyKSIvPgogICAgPHBvbHlnb24gcG9pbnRzPSIxMTksNjYgMTE4LDQ0IDEzMiw1OCIgZmlsbD0idXJsKCN1bFdoaXRlKSIgc3Ryb2tlPSJub25lIi8+CiAgICA8cG9seWdvbiBwb2ludHM9IjE2NCw3NCAxOTIsNTggMTc2LDg4IiBmaWxsPSJ1cmwoI3VsRnVyKSIvPgogICAgPHBvbHlnb24gcG9pbnRzPSIxNjgsNzUgMTg0LDY1IDE3NCw4MiIgZmlsbD0idXJsKCN1bFdoaXRlKSIgc3Ryb2tlPSJub25lIi8+CiAgPC9nPgoKICA8IS0tIFNwaWt5IGN5YW4gd29sZiBoZWFkIC0tPgogIDxwYXRoIGQ9Ik0xMDAgODQgQzEwNCA1OCAxMzYgNDggMTY0IDYwIEMxODAgNjggMTg2IDg4IDE3NCAxMDYgQzE2MCAxMjAgMTMyIDEyNCAxMTAgMTEyIEM5OCAxMDQgOTYgOTQgMTAwIDg0IFoiCiAgICAgICAgZmlsbD0idXJsKCN1bEZ1cikiIHN0cm9rZT0iIzEzMjIzOCIgc3Ryb2tlLXdpZHRoPSI3LjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KCiAgPCEtLSBXaGl0ZSB3b2xmIGNoZWVrIGZsdWZmICYgbXV6emxlICsgZm9yZWhlYWQgZGlhbW9uZCAtLT4KICA8cGF0aCBkPSJNMTAyIDkwIEMxMTIgODggMTI0IDk2IDEzMCAxMDQgQzE0MiAxMDAgMTU4IDk4IDE3MiAxMDQgQzE2MiAxMTggMTM0IDEyMiAxMTIgMTEyIEMxMDIgMTA2IDk4IDk4IDEwMiA5MCBaIgogICAgICAgIGZpbGw9InVybCgjdWxXaGl0ZSkiLz4KICA8cG9seWdvbiBwb2ludHM9IjE0Miw2NCAxNDgsNzQgMTQyLDg0IDEzNiw3NCIgZmlsbD0iI2ZmZmZmZiIvPgoKICA8IS0tIEZpZXJjZSB5ZWxsb3cgd29sZiBleWVzICYgYnJvd3MgLS0+CiAgPGc+CiAgICA8cG9seWdvbiBwb2ludHM9IjExNCw4MiAxMzIsODggMTI4LDk4IDExNCw5NCIgZmlsbD0idXJsKCN1bEV5ZSkiIHN0cm9rZT0iIzEzMjIzOCIgc3Ryb2tlLXdpZHRoPSIzLjYiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICAgIDxjaXJjbGUgY3g9IjEyNCIgY3k9IjkxIiByPSIzIiBmaWxsPSIjMTMyMjM4Ii8+CiAgICA8cG9seWdvbiBwb2ludHM9IjE2NCw4NCAxNDYsODkgMTQ5LDk5IDE2Miw5NiIgZmlsbD0idXJsKCN1bEV5ZSkiIHN0cm9rZT0iIzEzMjIzOCIgc3Ryb2tlLXdpZHRoPSIzLjYiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICAgIDxjaXJjbGUgY3g9IjE1NCIgY3k9IjkyIiByPSIzIiBmaWxsPSIjMTMyMjM4Ii8+CiAgICA8cGF0aCBkPSJNMTEyIDc4IEwxMzQgODYiIHN0cm9rZT0iI2ZmZmZmZiIgc3Ryb2tlLXdpZHRoPSI0LjgiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogICAgPHBhdGggZD0iTTE2NiA4MCBMMTQ0IDg3IiBzdHJva2U9IiNmZmZmZmYiIHN0cm9rZS13aWR0aD0iNC44IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8L2c+CgogIDwhLS0gV29sZiBub3NlICYgZmllcmNlIG9wZW4gc25hcmwgLS0+CiAgPGVsbGlwc2UgY3g9IjEzMiIgY3k9IjEwNSIgcng9IjYuNSIgcnk9IjQuNSIgZmlsbD0iIzEzMjIzOCIvPgogIDxwYXRoIGQ9Ik0xMjIgMTE0IFExMzQgMTE4IDE0NCAxMTMiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzEzMjIzOCIgc3Ryb2tlLXdpZHRoPSI0IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KPC9zdmc+","pigilpi":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0icGdNaW50IiBjeD0iNDQlIiBjeT0iMzAlIiByPSI3MiUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjODZlZmFjIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNDglIiBzdG9wLWNvbG9yPSIjMzRkMzk5Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzA1OTY2OSIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0icGdEYXJrIiBjeD0iMzglIiBjeT0iMjglIiByPSI3MiUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjNTI1MjViIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNTUlIiBzdG9wLWNvbG9yPSIjMjcyNzJhIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzExMTgyNyIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0icGdTbm91dCIgY3g9IjQ2JSIgY3k9IjM1JSIgcj0iNjglIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2ZkYTRhZiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjU1JSIgc3RvcC1jb2xvcj0iI2Y0M2Y1ZSIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNiZTEyM2MiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgICA8bGluZWFyR3JhZGllbnQgaWQ9InBnQmFtYm9vIiB4MT0iMCUiIHkxPSIwJSIgeDI9IjAlIiB5Mj0iMTAwJSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZWYzYzciLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI1MCUiIHN0b3AtY29sb3I9IiNmNTllMGIiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjYjQ1MzA5Ii8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogIDwvZGVmcz4KCiAgPCEtLSBXb29kZW4gYmFtYm9vIGtlbmRvIHN3b3JkIChzaGluYWkpIGhlbGQgb3V0IHRvIHRoZSBsZWZ0IC0tPgogIDxnIHN0cm9rZT0iIzI5MWQxMiIgc3Ryb2tlLXdpZHRoPSI1LjYiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPHJlY3QgeD0iNiIgeT0iMTA2IiB3aWR0aD0iODQiIGhlaWdodD0iMTYiIHJ4PSI1IiBmaWxsPSJ1cmwoI3BnQmFtYm9vKSIgdHJhbnNmb3JtPSJyb3RhdGUoLTQgNDggMTE0KSIvPgogICAgPGxpbmUgeDE9IjI4IiB5MT0iMTA2IiB4Mj0iMjgiIHkyPSIxMjIiIHN0cm9rZT0iIzkyNDAwZSIgc3Ryb2tlLXdpZHRoPSIzIi8+CiAgICA8bGluZSB4MT0iNTYiIHkxPSIxMDQiIHgyPSI1NiIgeTI9IjEyMCIgc3Ryb2tlPSIjOTI0MDBlIiBzdHJva2Utd2lkdGg9IjMiLz4KICAgIDxlbGxpcHNlIGN4PSI4NiIgY3k9IjExMiIgcng9IjEwIiByeT0iMjAiIGZpbGw9IiNmZWYzYzciLz4KICA8L2c+CgogIDwhLS0gRGFyayBjaGFyY29hbCB3aWRlLXN0YW5jZSBsZWdzIC0tPgogIDxnIHN0cm9rZT0iIzE0MjkxZSIgc3Ryb2tlLXdpZHRoPSI3LjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPHBhdGggZD0iTTg0IDE3NiBDNjggMTk0IDc0IDIyNCA5OCAyMjggQzExNCAyMzAgMTI0IDIxNCAxMjggMTk2IFoiIGZpbGw9InVybCgjcGdEYXJrKSIvPgogICAgPHBhdGggZD0iTTE4MCAxNzYgQzE5OCAxOTQgMTkyIDIyNCAxNjggMjI4IEMxNTIgMjMwIDE0MiAyMTQgMTM4IDE5NiBaIiBmaWxsPSJ1cmwoI3BnRGFyaykiLz4KICA8L2c+CgogIDwhLS0gUmlnaHQgYXJtIGV4dGVuZGVkIHRvIGhvbGQgdGhlIGJhbWJvbyBzd29yZCAtLT4KICA8cGF0aCBkPSJNMTA0IDEyMCBDODQgMTA2IDY4IDEwNiA3NiAxMjYgQzgyIDE0MCA5OCAxNDggMTEyIDE0NiBaIgogICAgICAgIGZpbGw9InVybCgjcGdEYXJrKSIgc3Ryb2tlPSIjMTQyOTFlIiBzdHJva2Utd2lkdGg9IjciIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KCiAgPCEtLSBQbHVtcCByb3VuZCBtaW50LWdyZWVuIHBpZyBib2R5IC0tPgogIDxlbGxpcHNlIGN4PSIxNDQiIGN5PSIxNjYiIHJ4PSI1NiIgcnk9IjUwIiBmaWxsPSJ1cmwoI3BnTWludCkiIHN0cm9rZT0iIzE0MjkxZSIgc3Ryb2tlLXdpZHRoPSI3LjYiLz4KICA8IS0tIERhcmsgY2hhcmNvYWwgc2hvcnRzL2xvd2VyIGJlbGx5IC0tPgogIDxwYXRoIGQ9Ik05NCAxODIgUTE0NCAyMDIgMTk0IDE4MiBDMTg4IDIxMCAxNjggMjIwIDE0NCAyMjAgQzEyMCAyMjAgMTAwIDIxMCA5NCAxODIgWiIKICAgICAgICBmaWxsPSJ1cmwoI3BnRGFyaykiIHN0cm9rZT0iIzE0MjkxZSIgc3Ryb2tlLXdpZHRoPSI2LjQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KCiAgPCEtLSBGb3JlZ3JvdW5kIGRhcmsgY2hhcmNvYWwgbWFydGlhbCBhcm0gJiBob29mIGN1cmxlZCBhY3Jvc3MgY2hlc3QgLS0+CiAgPGcgc3Ryb2tlPSIjMTQyOTFlIiBzdHJva2Utd2lkdGg9IjcuMiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+CiAgICA8cGF0aCBkPSJNMTg4IDEzNCBDMjE2IDE0NCAyMTggMTgyIDE4NiAxOTYgQzE2NCAyMDQgMTQ2IDE5MiAxNDIgMTc4IEMxNTggMTcyIDE3MCAxNTYgMTc2IDE0MCBaIiBmaWxsPSJ1cmwoI3BnRGFyaykiLz4KICAgIDxwYXRoIGQ9Ik0xNDIgMTc4IEwxNTIgMTcyIE0xNDQgMTg2IEwxNTYgMTg0IiBzdHJva2U9IiM1MjUyNWIiIHN0cm9rZS13aWR0aD0iMy42IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8L2c+CgogIDwhLS0gU21hbGwgcG9pbnRlZCBtaW50IHBpZyBlYXJzIC0tPgogIDxnIHN0cm9rZT0iIzE0MjkxZSIgc3Ryb2tlLXdpZHRoPSI2LjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPHBvbHlnb24gcG9pbnRzPSIxMDQsNzYgOTIsNDAgMTI4LDU4IiBmaWxsPSJ1cmwoI3BnTWludCkiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iMTc4LDc0IDE5NiwzOCAxNTgsNTYiIGZpbGw9InVybCgjcGdNaW50KSIvPgogIDwvZz4KCiAgPCEtLSBCaWcgcm91bmQgbWludC1ncmVlbiBoZWFkIHdpdGggY2hlZWsgdHVmdHMgLS0+CiAgPHBhdGggZD0iTTg0IDEwOCBDODIgNjQgMTE0IDQ0IDE0NiA0NCBDMTc4IDQ0IDIwNiA2NiAyMDQgMTA2IEwyMTQgMTE0IEwyMDAgMTI0IEMxOTIgMTQ2IDE3MCAxNTYgMTQ0IDE1NiBDMTE4IDE1NiA5NiAxNDYgODggMTI0IEw3NiAxMTYgWiIKICAgICAgICBmaWxsPSJ1cmwoI3BnTWludCkiIHN0cm9rZT0iIzE0MjkxZSIgc3Ryb2tlLXdpZHRoPSI3LjYiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KCiAgPCEtLSBHbG9zc3kgZm9yZWhlYWQgc2hpbmUgLS0+CiAgPGVsbGlwc2UgY3g9IjE1OCIgY3k9IjcwIiByeD0iMTYiIHJ5PSIxMCIgZmlsbD0iI2QxZmFlNSIgb3BhY2l0eT0iMC42NSIgdHJhbnNmb3JtPSJyb3RhdGUoLTEyIDE1OCA3MCkiLz4KCiAgPCEtLSBGaWVyY2UgZGV0ZXJtaW5lZCBleWVzICYgY3V0ZSBvcmFuZ2Ugb3ZhbCBleWVicm93cyAtLT4KICA8Zz4KICAgIDxwYXRoIGQ9Ik0xMTAgOTYgUTEyMiA5MiAxMzAgMTA2IEMxMjYgMTE4IDExMiAxMTggMTEwIDk2IFoiIGZpbGw9IiNmZmZmZmYiIHN0cm9rZT0iIzE0MjkxZSIgc3Ryb2tlLXdpZHRoPSI0IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgICA8Y2lyY2xlIGN4PSIxMjIiIGN5PSIxMDUiIHI9IjQuNSIgZmlsbD0iIzE4MTgxYiIvPgogICAgPGNpcmNsZSBjeD0iMTIwIiBjeT0iMTAzIiByPSIxLjgiIGZpbGw9IiNmZmZmZmYiLz4KCiAgICA8cGF0aCBkPSJNMTc0IDk0IFExNjIgOTIgMTU0IDEwNiBDMTU4IDExOCAxNzIgMTE4IDE3NCA5NCBaIiBmaWxsPSIjZmZmZmZmIiBzdHJva2U9IiMxNDI5MWUiIHN0cm9rZS13aWR0aD0iNCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogICAgPGNpcmNsZSBjeD0iMTYyIiBjeT0iMTA0IiByPSI0LjUiIGZpbGw9IiMxODE4MWIiLz4KICAgIDxjaXJjbGUgY3g9IjE2MCIgY3k9IjEwMiIgcj0iMS44IiBmaWxsPSIjZmZmZmZmIi8+CgogICAgPCEtLSBTaWduYXR1cmUgb3JhbmdlIG92YWwgZXllYnJvd3MgLS0+CiAgICA8ZWxsaXBzZSBjeD0iMTI2IiBjeT0iOTMiIHJ4PSIxMCIgcnk9IjUuNSIgZmlsbD0iI2Y1OWUwYiIgc3Ryb2tlPSIjNzgzNTBmIiBzdHJva2Utd2lkdGg9IjMiIHRyYW5zZm9ybT0icm90YXRlKDI0IDEyNiA5MykiLz4KICAgIDxlbGxpcHNlIGN4PSIxNTgiIGN5PSI5MiIgcng9IjEwIiByeT0iNS41IiBmaWxsPSIjZjU5ZTBiIiBzdHJva2U9IiM3ODM1MGYiIHN0cm9rZS13aWR0aD0iMyIgdHJhbnNmb3JtPSJyb3RhdGUoLTI0IDE1OCA5MikiLz4KICA8L2c+CgogIDwhLS0gRGFyayBzbm91dCBiYXNlICsgYnJpZ2h0IHBpbmsgcGlnIHNub3V0ICsgdGlueSB3aGl0ZSB0dXNrIC0tPgogIDxlbGxpcHNlIGN4PSIxNDIiIGN5PSIxMjYiIHJ4PSIyNiIgcnk9IjE4IiBmaWxsPSIjMjcyNzJhIiBzdHJva2U9IiMxNDI5MWUiIHN0cm9rZS13aWR0aD0iNC41Ii8+CiAgPGVsbGlwc2UgY3g9IjE0MiIgY3k9IjEzMCIgcng9IjIwIiByeT0iMTMiIGZpbGw9InVybCgjcGdTbm91dCkiIHN0cm9rZT0iIzE0MjkxZSIgc3Ryb2tlLXdpZHRoPSIzLjYiLz4KICA8ZWxsaXBzZSBjeD0iMTM0IiBjeT0iMTMwIiByeD0iMy40IiByeT0iNSIgZmlsbD0iIzI3MjcyYSIvPgogIDxlbGxpcHNlIGN4PSIxNTAiIGN5PSIxMzAiIHJ4PSIzLjQiIHJ5PSI1IiBmaWxsPSIjMjcyNzJhIi8+CiAgPCEtLSBDdXRlIGxpdHRsZSB3aGl0ZSBib2FyIHR1c2sgb24gcmlnaHQgLS0+CiAgPHBvbHlnb24gcG9pbnRzPSIxNjMsMTM0IDE3NiwxNDIgMTY0LDE0NCIgZmlsbD0iI2ZmZmZmZiIgc3Ryb2tlPSIjMTQyOTFlIiBzdHJva2Utd2lkdGg9IjMiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KPC9zdmc+","cookingbear":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0iY2JGdXIiIGN4PSI0NCUiIGN5PSIyOCUiIHI9Ijc0JSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmZmZmYiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI2OCUiIHN0b3AtY29sb3I9IiNmMWY1ZjkiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjY2JkNWUxIi8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPHJhZGlhbEdyYWRpZW50IGlkPSJjYkhhdCIgY3g9IjQyJSIgY3k9IjI2JSIgcj0iNzUlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2ZmZmZmZiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjcyJSIgc3RvcC1jb2xvcj0iI2Y4ZjRlYyIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNkZGQ2YzgiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgICA8bGluZWFyR3JhZGllbnQgaWQ9ImNiUG90IiB4MT0iMTUlIiB5MT0iMCUiIHgyPSI4NSUiIHkyPSIxMDAlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2Y1OWUwYiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjUyJSIgc3RvcC1jb2xvcj0iI2Q5NzcwNiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiM5MjQwMGUiLz4KICAgIDwvbGluZWFyR3JhZGllbnQ+CiAgICA8cmFkaWFsR3JhZGllbnQgaWQ9ImNiT3JhbmdlIiBjeD0iMzUlIiBjeT0iMzAlIiByPSI3MCUiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmVmMDhhIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNTUlIiBzdG9wLWNvbG9yPSIjZmI5MjNjIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2VhNTgwYyIvPgogICAgPC9yYWRpYWxHcmFkaWVudD4KICA8L2RlZnM+CgogIDwhLS0gTGVncyAmIGZlZXQgLS0+CiAgPGcgc3Ryb2tlPSIjMjczMjQ0IiBzdHJva2Utd2lkdGg9IjYuNCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+CiAgICA8cGF0aCBkPSJNODQgMTg2IEw4MCAyMzIgQzgwIDI0MiAxMTQgMjQ0IDExOCAyMzIgTDEyMCAxOTggWiIgZmlsbD0idXJsKCNjYkZ1cikiLz4KICAgIDxwYXRoIGQ9Ik0xNzYgMTg2IEwxODAgMjMyIEMxODAgMjQyIDE0NiAyNDQgMTQyIDIzMiBMMTQwIDE5OCBaIiBmaWxsPSJ1cmwoI2NiRnVyKSIvPgogICAgPCEtLSBDbGF3cyBvbiBmZWV0IC0tPgogICAgPHBhdGggZD0iTTg2IDIzOCBMODQgMjQ0IE05NSAyNDAgTDk0IDI0NiBNMTA1IDI0MCBMMTA1IDI0NiIgc3Ryb2tlPSIjMWUyOTNiIiBzdHJva2Utd2lkdGg9IjMuNiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgICA8cGF0aCBkPSJNMTU1IDI0MCBMMTU1IDI0NiBNMTY1IDI0MCBMMTY2IDI0NiBNMTc0IDIzOCBMMTc2IDI0NCIgc3Ryb2tlPSIjMWUyOTNiIiBzdHJva2Utd2lkdGg9IjMuNiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+CiAgPC9nPgoKICA8IS0tIE1haW4gcG9sYXIgYmVhciBib2R5IC0tPgogIDxwYXRoIGQ9Ik03NCAxMjggQzY2IDE1NCA3MCAxOTYgODYgMjEyIEMxMDQgMjIyIDE1NiAyMjIgMTc0IDIxMiBDMTkwIDE5NiAxOTQgMTU0IDE4NiAxMjggQzE3OCAxMDIgMTYyIDg0IDEzMCA4NCBDOTggODQgODIgMTAyIDc0IDEyOCBaIgogICAgICAgIGZpbGw9InVybCgjY2JGdXIpIiBzdHJva2U9IiMyNzMyNDQiIHN0cm9rZS13aWR0aD0iNi42IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CgogIDwhLS0gSGVhZCAmIEVhcnMgLS0+CiAgPGcgc3Ryb2tlPSIjMjczMjQ0IiBzdHJva2Utd2lkdGg9IjYuNCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+CiAgICA8Y2lyY2xlIGN4PSI5NCIgY3k9Ijc0IiByPSIxNCIgZmlsbD0idXJsKCNjYkZ1cikiLz4KICAgIDxjaXJjbGUgY3g9IjE2NCIgY3k9IjcwIiByPSIxNCIgZmlsbD0idXJsKCNjYkZ1cikiLz4KICAgIDxjaXJjbGUgY3g9Ijk0IiBjeT0iNzUiIHI9IjYuNSIgZmlsbD0iI2UyZThmMCIgc3Ryb2tlPSJub25lIi8+CiAgICA8Y2lyY2xlIGN4PSIxNjQiIGN5PSI3MSIgcj0iNi41IiBmaWxsPSIjZTJlOGYwIiBzdHJva2U9Im5vbmUiLz4KICAgIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSI5NiIgcng9IjQxIiByeT0iMzUiIGZpbGw9InVybCgjY2JGdXIpIi8+CiAgPC9nPgoKICA8IS0tIENoZWYgSGF0ICh0b3F1ZSkgLS0+CiAgPGcgc3Ryb2tlPSIjMzM0MTU1IiBzdHJva2Utd2lkdGg9IjUuNiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+CiAgICA8cGF0aCBkPSJNOTggNjggQzgyIDU0IDg0IDMyIDEwNCAyOCBDMTEyIDE2IDE0MCAxNCAxNTAgMjYgQzE2OCAyNCAxNzggNDQgMTYyIDYwIEwxNTggNzYgQzE0MCA3MCAxMTYgNzAgMTAwIDc4IFoiIGZpbGw9InVybCgjY2JIYXQpIi8+CiAgICA8cGF0aCBkPSJNMTAwIDc0IEMxMTggNjYgMTQyIDY2IDE1OSA3NCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjNjQ3NDhiIiBzdHJva2Utd2lkdGg9IjMuNiIvPgogICAgPHBhdGggZD0iTTExNCA0NCBMMTEyIDY4IE0xMzIgNDAgTDEzMiA2NiBNMTQ4IDQ0IEwxNDcgNjgiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2NiZDVlMSIgc3Ryb2tlLXdpZHRoPSIzIiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KICA8L2c+CgogIDwhLS0gRmFjZSBkZXRhaWxzIC0tPgogIDxlbGxpcHNlIGN4PSIxMTQiIGN5PSI4OSIgcng9IjQuNCIgcnk9IjUuNiIgZmlsbD0iIzFlMjkzYiIvPgogIDxlbGxpcHNlIGN4PSIxNDQiIGN5PSI4NyIgcng9IjQuNCIgcnk9IjUuNiIgZmlsbD0iIzFlMjkzYiIvPgogIDxjaXJjbGUgY3g9IjExMi41IiBjeT0iODciIHI9IjEuNiIgZmlsbD0iI2ZmZmZmZiIvPgogIDxjaXJjbGUgY3g9IjE0Mi41IiBjeT0iODUiIHI9IjEuNiIgZmlsbD0iI2ZmZmZmZiIvPgogIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSIxMDAiIHJ4PSI4LjUiIHJ5PSI1LjYiIGZpbGw9IiMxZTI5M2IiLz4KICA8ZWxsaXBzZSBjeD0iMTI4IiBjeT0iOTguNSIgcng9IjMiIHJ5PSIxLjYiIGZpbGw9IiM5NGEzYjgiLz4KICA8cGF0aCBkPSJNMTE5IDEwOCBRMTMwIDExNSAxNDEgMTA3IiBmaWxsPSJub25lIiBzdHJva2U9IiMzMzQxNTUiIHN0cm9rZS13aWR0aD0iMy42IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KCiAgPCEtLSBMYWRsZSBzdGlja2luZyBvdXQgb2YgcG90IC0tPgogIDxnIHN0cm9rZT0iIzI3MzI0NCIgc3Ryb2tlLXdpZHRoPSI0LjQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+CiAgICA8bGluZSB4MT0iODgiIHkxPSIxMjYiIHgyPSIxMTIiIHkyPSIxNTAiIHN0cm9rZT0iIzk0YTNiOCIgc3Ryb2tlLXdpZHRoPSI1Ii8+CiAgICA8bGluZSB4MT0iODIiIHkxPSIxMjAiIHgyPSI5NiIgeTI9IjEzNCIgc3Ryb2tlPSIjZGMyNjI2IiBzdHJva2Utd2lkdGg9IjgiLz4KICA8L2c+CgogIDwhLS0gT3JhbmdlIFBvdCBmaWxsZWQgd2l0aCBjaXRydXMgLS0+CiAgPGcgc3Ryb2tlPSIjMjczMjQ0IiBzdHJva2Utd2lkdGg9IjUuNiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+CiAgICA8IS0tIFBvdCBoYW5kbGVzIC0tPgogICAgPHBhdGggZD0iTTg4IDE1MiBDNzggMTUwIDc4IDE2MiA4OCAxNjIiIGZpbGw9Im5vbmUiIHN0cm9rZS13aWR0aD0iNC42Ii8+CiAgICA8cGF0aCBkPSJNMTcyIDE1MiBDMTgyIDE1MCAxODIgMTYyIDE3MiAxNjIiIGZpbGw9Im5vbmUiIHN0cm9rZS13aWR0aD0iNC42Ii8+CiAgICA8IS0tIFBvdCBib3dsIC0tPgogICAgPHBhdGggZD0iTTg4IDE1MiBDODggMTg0IDExMCAyMDAgMTMwIDIwMCBDMTUwIDIwMCAxNzIgMTg0IDE3MiAxNTIgWiIgZmlsbD0idXJsKCNjYlBvdCkiLz4KICAgIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSIxNTIiIHJ4PSI0MiIgcnk9IjEzIiBmaWxsPSIjZmVmM2M3Ii8+CiAgICA8IS0tIE9yYW5nZXMgaW5zaWRlIC0tPgogICAgPGNpcmNsZSBjeD0iMTE2IiBjeT0iMTQ5IiByPSIxMSIgZmlsbD0idXJsKCNjYk9yYW5nZSkiIHN0cm9rZS13aWR0aD0iMy40Ii8+CiAgICA8Y2lyY2xlIGN4PSIxNDQiIGN5PSIxNTAiIHI9IjExIiBmaWxsPSJ1cmwoI2NiT3JhbmdlKSIgc3Ryb2tlLXdpZHRoPSIzLjQiLz4KICAgIDxjaXJjbGUgY3g9IjEzMCIgY3k9IjE0NCIgcj0iMTIiIGZpbGw9InVybCgjY2JPcmFuZ2UpIiBzdHJva2Utd2lkdGg9IjMuNiIvPgogICAgPHBhdGggZD0iTTEyOCAxMzQgQzEzMiAxMjggMTM4IDEyOCAxMzYgMTM1IFoiIGZpbGw9IiMyMmM1NWUiIHN0cm9rZS13aWR0aD0iMi40Ii8+CiAgPC9nPgoKICA8IS0tIEJlYXIgQXJtcyBodWdnaW5nIHRoZSBwb3QgLS0+CiAgPGcgc3Ryb2tlPSIjMjczMjQ0IiBzdHJva2Utd2lkdGg9IjYiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPHBhdGggZD0iTTc0IDEzNCBDNjAgMTU2IDY4IDE4MCA5NiAxODQgTDEyMCAxODQgQzEyNiAxODQgMTI2IDE3MCAxMTYgMTY4IEw5OCAxNjQgQzg4IDE2MiA4NCAxNTAgODYgMTQwIiBmaWxsPSJ1cmwoI2NiRnVyKSIvPgogICAgPHBhdGggZD0iTTE4NiAxMzQgQzIwMCAxNTYgMTkyIDE4MCAxNjQgMTg0IEwxNDAgMTg0IEMxMzQgMTg0IDEzNCAxNzAgMTQ0IDE2OCBMMTYyIDE2NCBDMTcyIDE2MiAxNzYgMTUwIDE3NCAxNDAiIGZpbGw9InVybCgjY2JGdXIpIi8+CiAgICA8cGF0aCBkPSJNMTIwIDE3MiBMMTI2IDE3MyBNMTIwIDE3OCBMMTI2IDE3OSBNMTQwIDE3MiBMMTM0IDE3MyBNMTQwIDE3OCBMMTM0IDE3OSIgc3Ryb2tlPSIjMWUyOTNiIiBzdHJva2Utd2lkdGg9IjMiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPgogIDwvZz4KPC9zdmc+","snowpangolin":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0ic3BGdXIiIGN4PSI0NSUiIGN5PSIyNSUiIHI9Ijc2JSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmZmZmYiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI2OCUiIHN0b3AtY29sb3I9IiNmMWY1ZjkiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjY2JkNWUxIi8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPGxpbmVhckdyYWRpZW50IGlkPSJzcFNub3V0IiB4MT0iNTAlIiB5MT0iMCUiIHgyPSI1MCUiIHkyPSIxMDAlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2ZmZmZmZiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjUyJSIgc3RvcC1jb2xvcj0iI2U3ZTVlNCIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiM3ODcxNmMiLz4KICAgIDwvbGluZWFyR3JhZGllbnQ+CiAgICA8bGluZWFyR3JhZGllbnQgaWQ9InNwSWNlIiB4MT0iMjAlIiB5MT0iMCUiIHgyPSI4MCUiIHkyPSIxMDAlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2UwZjJmZSIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjQ4JSIgc3RvcC1jb2xvcj0iIzM4YmRmOCIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiMwMzY5YTEiLz4KICAgIDwvbGluZWFyR3JhZGllbnQ+CiAgPC9kZWZzPgoKICA8IS0tIEZsdWZmeSB0YWlsIG9uIGxlZnQgLS0+CiAgPHBhdGggZD0iTTc2IDE2OCBDNDIgMTUyIDI0IDE2MiAyNCAxODQgQzI0IDIwNiA1NCAyMTQgODYgMjA2IFoiCiAgICAgICAgZmlsbD0idXJsKCNzcEZ1cikiIHN0cm9rZT0iIzI3MzI0NCIgc3Ryb2tlLXdpZHRoPSI2LjQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KCiAgPCEtLSBCYWNrIC8gc2lkZSBsZWdzIC0tPgogIDxnIHN0cm9rZT0iIzI3MzI0NCIgc3Ryb2tlLXdpZHRoPSI2LjQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPHBhdGggZD0iTTY4IDE1NiBDNTYgMTc4IDU4IDIwNiA3MiAyMTYgTDEwOCAyMTYgTDEwOCAxNzYgWiIgZmlsbD0idXJsKCNzcEZ1cikiLz4KICAgIDxwYXRoIGQ9Ik0xODggMTU2IEMyMDAgMTc4IDE5OCAyMDYgMTg0IDIxNiBMMTUwIDIxNiBMMTUwIDE3NiBaIiBmaWxsPSJ1cmwoI3NwRnVyKSIvPgogIDwvZz4KCiAgPCEtLSBCYWNrIGZlZXQgaWNlIGNsYXdzIC0tPgogIDxnIHN0cm9rZT0iIzBjNGE2ZSIgc3Ryb2tlLXdpZHRoPSIzLjYiIHN0cm9rZS1saW5lam9pbj0icm91bmQiIGZpbGw9InVybCgjc3BJY2UpIj4KICAgIDxwb2x5Z29uIHBvaW50cz0iNTYsMjE0IDQ0LDIyNCA2NiwyMjIiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iNzAsMjE1IDYyLDIyOCA4MCwyMjMiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iODQsMjE1IDgwLDIyOCA5NiwyMjIiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iMTc0LDIxNSAxNzAsMjI2IDE4NiwyMjIiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iMTg4LDIxNCAxOTAsMjI3IDIwNCwyMjAiLz4KICA8L2c+CgogIDwhLS0gTWFpbiBoZWF2eSB3aGl0ZSBib2R5IC0tPgogIDxwYXRoIGQ9Ik04NCA4NiBDNjQgMTEyIDYyIDE2MiA4NCAxOTYgQzEwMCAyMTQgMTYwIDIxNCAxNzYgMTk2IEMxOTggMTYyIDE5NiAxMTIgMTc2IDg2IEMxNjQgNTYgMTUwIDQwIDEzMCA0MCBDMTEwIDQwIDk2IDU2IDg0IDg2IFoiCiAgICAgICAgZmlsbD0idXJsKCNzcEZ1cikiIHN0cm9rZT0iIzI3MzI0NCIgc3Ryb2tlLXdpZHRoPSI2LjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KCiAgPCEtLSBEYXJrIGNoYXJjb2FsIGNoZXN0IFYtcGF0Y2ggLS0+CiAgPHBhdGggZD0iTTEwMiA5OCBDOTYgMTI2IDExMCAxNjYgMTMwIDE4NCBDMTUwIDE2NiAxNjQgMTI2IDE1OCA5OCBDMTQ0IDEwOCAxMTYgMTA4IDEwMiA5OCBaIgogICAgICAgIGZpbGw9IiMxZTI5M2IiLz4KCiAgPCEtLSBTbWFsbCBlYXJzIC0tPgogIDxnIHN0cm9rZT0iIzI3MzI0NCIgc3Ryb2tlLXdpZHRoPSI1LjYiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPgogICAgPGVsbGlwc2UgY3g9IjEwNCIgY3k9IjQ2IiByeD0iOSIgcnk9IjciIHRyYW5zZm9ybT0icm90YXRlKC0yNCAxMDQgNDYpIiBmaWxsPSJ1cmwoI3NwRnVyKSIvPgogICAgPGVsbGlwc2UgY3g9IjE1NiIgY3k9IjQ2IiByeD0iOSIgcnk9IjciIHRyYW5zZm9ybT0icm90YXRlKDI0IDE1NiA0NikiIGZpbGw9InVybCgjc3BGdXIpIi8+CiAgPC9nPgoKICA8IS0tIEJpZyB0aGljayBmcm9udCByaWdodCBhcm0gLS0+CiAgPHBhdGggZD0iTTE1OCAxMDggQzE3OCAxMzQgMTg0IDE4NiAxNjQgMjE4IEMxNTAgMjI4IDEyMiAyMjggMTE0IDIxMiBDMTA4IDE5MiAxMjAgMTU0IDEzNCAxMzIiCiAgICAgICAgZmlsbD0idXJsKCNzcEZ1cikiIHN0cm9rZT0iIzI3MzI0NCIgc3Ryb2tlLXdpZHRoPSI2LjYiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KCiAgPCEtLSBJY29uaWMgbG9uZyBhbnRlYXRlci9wYW5nb2xpbiBzbm91dCAtLT4KICA8cGF0aCBkPSJNMTEwIDcyIEMxMTAgMTA0IDExNCAxMzYgMTIyIDE0NiBDMTI4IDE1MiAxMzYgMTUyIDE0MiAxNDYgQzE1MCAxMzYgMTU0IDEwNCAxNTQgNzIiCiAgICAgICAgZmlsbD0idXJsKCNzcFNub3V0KSIgc3Ryb2tlPSIjMjczMjQ0IiBzdHJva2Utd2lkdGg9IjUuOCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CgogIDwhLS0gRXllcyAtLT4KICA8ZWxsaXBzZSBjeD0iMTA0IiBjeT0iNzAiIHJ4PSI0LjIiIHJ5PSI2LjIiIGZpbGw9IiMxZTI5M2IiLz4KICA8ZWxsaXBzZSBjeD0iMTU2IiBjeT0iNzAiIHJ4PSI0LjIiIHJ5PSI2LjIiIGZpbGw9IiMxZTI5M2IiLz4KICA8Y2lyY2xlIGN4PSIxMDMiIGN5PSI2OCIgcj0iMS42IiBmaWxsPSIjZmZmZmZmIi8+CiAgPGNpcmNsZSBjeD0iMTU1IiBjeT0iNjgiIHI9IjEuNiIgZmlsbD0iI2ZmZmZmZiIvPgoKICA8IS0tIFByb21pbmVudCBmcm9udCBnbG93aW5nIGljZSBjcnlzdGFsIGNsYXdzIC0tPgogIDxnIHN0cm9rZT0iIzBjNGE2ZSIgc3Ryb2tlLXdpZHRoPSI0LjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiIGZpbGw9InVybCgjc3BJY2UpIj4KICAgIDxwb2x5Z29uIHBvaW50cz0iMTE2LDIxNCAxMDgsMjQyIDEyNiwyMjYiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iMTI4LDIxOCAxMjQsMjQ4IDE0MCwyMjgiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iMTQyLDIxOCAxNDQsMjQ4IDE1NiwyMjgiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iMTU0LDIxNCAxNjIsMjQyIDE2OCwyMjAiLz4KICA8L2c+CiAgPCEtLSBJY2UgY2xhdyBzaGluZSAtLT4KICA8cGF0aCBkPSJNMTI2IDIyNiBMMTI4IDI0MCBNMTQyIDIyNiBMMTQ1IDI0MCIgc3Ryb2tlPSIjZmZmZmZmIiBzdHJva2Utd2lkdGg9IjIuMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+Cjwvc3ZnPg==","snowfox":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj48ZGVmcz48cmFkaWFsR3JhZGllbnQgaWQ9InNmQXVyYSIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIGN4PSIxNDUiIGN5PSIxMjYiIHI9IjEyMCI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2JhZTZmZCIgc3RvcC1vcGFjaXR5PSIwLjM2Ii8+PHN0b3Agb2Zmc2V0PSI1OCUiIHN0b3AtY29sb3I9IiMzOGJkZjgiIHN0b3Atb3BhY2l0eT0iMC4xMiIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzAyODRjNyIgc3RvcC1vcGFjaXR5PSIwIi8+PC9yYWRpYWxHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9InNmRnVySGVhZCIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIHgxPSI0NSIgeTE9IjUyIiB4Mj0iMTE1IiB5Mj0iMTQ2Ij48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmZmZmIi8+PHN0b3Agb2Zmc2V0PSI2MCUiIHN0b3AtY29sb3I9IiNmOGZhZmMiLz48c3RvcCBvZmZzZXQ9Ijg2JSIgc3RvcC1jb2xvcj0iI2UyZThmMCIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2NiZDVlMSIvPjwvbGluZWFyR3JhZGllbnQ+PGxpbmVhckdyYWRpZW50IGlkPSJzZkZ1ckJvZHkiIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIiB4MT0iNTAiIHkxPSIxMTUiIHgyPSIxNzUiIHkyPSIyMzgiPjxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmZmZmYiLz48c3RvcCBvZmZzZXQ9IjUyJSIgc3RvcC1jb2xvcj0iI2Y4ZmFmYyIvPjxzdG9wIG9mZnNldD0iODAlIiBzdG9wLWNvbG9yPSIjZTJlOGYwIi8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjY2JkNWUxIi8+PC9saW5lYXJHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9InNmRmFyTGVnIiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSIgeDE9IjcwIiB5MT0iMTY1IiB4Mj0iMTMwIiB5Mj0iMjQyIj48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjY2JkNWUxIi8+PHN0b3Agb2Zmc2V0PSI2NSUiIHN0b3AtY29sb3I9IiNiNGM0ZDgiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiM5NGEzYjgiLz48L2xpbmVhckdyYWRpZW50PjxsaW5lYXJHcmFkaWVudCBpZD0ic2ZFYXJJbiIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIHgxPSI2MCIgeTE9IjIyIiB4Mj0iODAiIHkyPSI4NSI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2Y1ZDBmZSIvPjxzdG9wIG9mZnNldD0iNTUlIiBzdG9wLWNvbG9yPSIjZGRkNmZlIi8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjYzRiNWZkIi8+PC9saW5lYXJHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9InNmVGFpbFVwIiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSIgeDE9IjE0NSIgeTE9IjE2MiIgeDI9IjE4NSIgeTI9IjIyIj48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmZmZmIi8+PHN0b3Agb2Zmc2V0PSI0NCUiIHN0b3AtY29sb3I9IiNmMWY1ZjkiLz48c3RvcCBvZmZzZXQ9IjY2JSIgc3RvcC1jb2xvcj0iI2JhZTZmZCIvPjxzdG9wIG9mZnNldD0iODUlIiBzdG9wLWNvbG9yPSIjMzhiZGY4Ii8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMDI4NGM3Ii8+PC9saW5lYXJHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9InNmVGFpbE1pZCIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIHgxPSIxNDIiIHkxPSIxNjgiIHgyPSIyNTIiIHkyPSI3OCI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2ZmZmZmZiIvPjxzdG9wIG9mZnNldD0iNDIlIiBzdG9wLWNvbG9yPSIjZjhmYWZjIi8+PHN0b3Agb2Zmc2V0PSI2NiUiIHN0b3AtY29sb3I9IiNiYWU2ZmQiLz48c3RvcCBvZmZzZXQ9Ijg1JSIgc3RvcC1jb2xvcj0iIzM4YmRmOCIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzAyODRjNyIvPjwvbGluZWFyR3JhZGllbnQ+PGxpbmVhckdyYWRpZW50IGlkPSJzZlRhaWxMb3ciIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIiB4MT0iMTQwIiB5MT0iMTcyIiB4Mj0iMjUyIiB5Mj0iMjE4Ij48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmZmZmIi8+PHN0b3Agb2Zmc2V0PSI0NiUiIHN0b3AtY29sb3I9IiNlMmU4ZjAiLz48c3RvcCBvZmZzZXQ9IjcwJSIgc3RvcC1jb2xvcj0iIzdkZDNmYyIvPjxzdG9wIG9mZnNldD0iODglIiBzdG9wLWNvbG9yPSIjMzhiZGY4Ii8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMDM2OWExIi8+PC9saW5lYXJHcmFkaWVudD48cmFkaWFsR3JhZGllbnQgaWQ9InNmRXllIiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSIgY3g9IjYyIiBjeT0iOTYiIHI9IjEwIj48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZjBmOWZmIi8+PHN0b3Agb2Zmc2V0PSI0NSUiIHN0b3AtY29sb3I9IiMzOGJkZjgiLz48c3RvcCBvZmZzZXQ9Ijg1JSIgc3RvcC1jb2xvcj0iIzAyODRjNyIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzBjNGE2ZSIvPjwvcmFkaWFsR3JhZGllbnQ+PHJhZGlhbEdyYWRpZW50IGlkPSJzZkV5ZVIiIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIiBjeD0iOTUiIGN5PSI5NiIgcj0iMTAiPjxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmMGY5ZmYiLz48c3RvcCBvZmZzZXQ9IjQ1JSIgc3RvcC1jb2xvcj0iIzM4YmRmOCIvPjxzdG9wIG9mZnNldD0iODUlIiBzdG9wLWNvbG9yPSIjMDI4NGM3Ii8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMGM0YTZlIi8+PC9yYWRpYWxHcmFkaWVudD48L2RlZnM+PCEtLSBTdWJ0bGUgaWN5IG5vYmxlIGF1cmEgLS0+PGVsbGlwc2UgY3g9IjE0NSIgY3k9IjEyNiIgcng9IjExNCIgcnk9IjEwNCIgZmlsbD0idXJsKCNzZkF1cmEpIi8+PCEtLSBHcm91bmQgc2hhZG93IC0tPjxlbGxpcHNlIGN4PSIxMTgiIGN5PSIyNDUiIHJ4PSI3OCIgcnk9IjEwIiBmaWxsPSIjMGYxNzJhIiBvcGFjaXR5PSIwLjMwIi8+PCEtLSA2IEx1c2ggRmFubmVkIE5pbmUtVGFpbGVkIEZveCBUYWlscyB3aXRoIENyeXN0YWxsaW5lIEljZSBUaXBzIC0tPjxnIHN0cm9rZT0iIzUwNmQ4YyIgc3Ryb2tlLXdpZHRoPSIyLjQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCI+PHBhdGggZD0iTTEyOCAxNDggQzExNCAxMDggMTE4IDY4IDE0MCA0MiBDMTYwIDcyIDE2MiAxMTIgMTQ2IDE1MCBaIiBmaWxsPSJ1cmwoI3NmVGFpbFVwKSIvPjxwYXRoIGQ9Ik0xMzYgMTUyIEMxMzIgOTggMTUwIDQ4IDE3OCAyNCBDMTk0IDYyIDE4NCAxMTAgMTU2IDE1NiBaIiBmaWxsPSJ1cmwoI3NmVGFpbFVwKSIvPjxwYXRoIGQ9Ik0xNDQgMTU4IEMxNjAgMTA0IDE4OCA1OCAyMjAgMzQgQzIyNCA3NiAyMDIgMTIyIDE2NiAxNjQgWiIgZmlsbD0idXJsKCNzZlRhaWxVcCkiLz48cGF0aCBkPSJNMTQ4IDE2NiBDMTgwIDEyNCAyMTggOTYgMjQ4IDgwIEMyNDAgMTIyIDIxMCAxNTggMTY2IDE3NCBaIiBmaWxsPSJ1cmwoI3NmVGFpbE1pZCkiLz48cGF0aCBkPSJNMTQ4IDE3NCBDMTg4IDE1MCAyMjggMTQwIDI1NCAxNDYgQzIzNiAxNzggMTk4IDE5NCAxNjIgMTg2IFoiIGZpbGw9InVybCgjc2ZUYWlsTWlkKSIvPjxwYXRoIGQ9Ik0xNDIgMTgwIEMxODQgMTc4IDIyNCAxOTIgMjUyIDIyMiBDMjEwIDIzMiAxNjggMjE4IDE0MCAxOTIgWiIgZmlsbD0idXJsKCNzZlRhaWxMb3cpIi8+PC9nPjwhLS0gU29mdCBMYXZlbmRlci1Sb3NlIERlcHRoIFNoYWRvd3MgYmV0d2VlbiBPdmVybGFwcGluZyBUYWlscyAtLT48ZyBmaWxsPSIjYzdkMmZlIiBvcGFjaXR5PSIwLjQ2Ij48cGF0aCBkPSJNMTM4IDE0OCBDMTQyIDExOCAxNTQgOTAgMTY2IDcyIEMxNTggMTA0IDE1MiAxMzAgMTQ2IDE1MCBaIi8+PHBhdGggZD0iTTE0OCAxNjAgQzE2NiAxMzQgMTg4IDExMCAyMDggOTIgQzE5MiAxMjIgMTc0IDE0NiAxNTYgMTY2IFoiLz48cGF0aCBkPSJNMTUyIDE3NiBDMTc4IDE2OCAyMDQgMTY0IDIyNCAxNjYgQzE5OCAxNzggMTc0IDE4NCAxNTQgMTgyIFoiLz48L2c+PCEtLSBUcmFuc2x1Y2VudCBJY2UgQ3J5c3RhbCBGYWNldCBQb2x5Z29ucyAmIEhpZ2hsaWdodHMgb24gVGFpbCBUaXBzIC0tPjxnIGZpbGw9IiNlMGYyZmUiIG9wYWNpdHk9IjAuNDIiPjxwb2x5Z29uIHBvaW50cz0iMTQwLDQ1IDEzMiw3NCAxNDAsNjgiLz48cG9seWdvbiBwb2ludHM9IjE3OCwyNyAxNjYsNjQgMTc2LDU2Ii8+PHBvbHlnb24gcG9pbnRzPSIyMTgsMzcgMTk2LDc0IDIxMCw2OCIvPjxwb2x5Z29uIHBvaW50cz0iMjQ0LDgzIDIxMiwxMDggMjI2LDExMiIvPjxwb2x5Z29uIHBvaW50cz0iMjUwLDE0OCAyMTYsMTU2IDIyNiwxNjYiLz48cG9seWdvbiBwb2ludHM9IjI0NiwyMjAgMjEwLDIwNiAyMTgsMjE4Ii8+PC9nPjxnIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2ZmZmZmZiIgc3Ryb2tlLXdpZHRoPSIxLjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC45MCI+PHBhdGggZD0iTTE0MCA0NiBMMTM0IDcyIE0xNDAgNDYgTDE0NyA3MCIvPjxwYXRoIGQ9Ik0xNzcgMjkgTDE2NyA2MiBNMTc3IDI5IEwxODIgNjAgTTE2OSA1OCBMMTgwIDUxIi8+PHBhdGggZD0iTTIxNiAzOSBMMTk4IDc0IE0yMTYgMzkgTDIxMiA3OCBNMjAyIDY4IEwyMTMgNjEiLz48cGF0aCBkPSJNMjQyIDg1IEwyMTYgMTA2IE0yNDIgODUgTDIyNCAxMTgiLz48cGF0aCBkPSJNMjQ4IDE0OSBMMjE4IDE1OCBNMjQ4IDE0OSBMMjI0IDE3MCIvPjxwYXRoIGQ9Ik0yNDQgMjE4IEwyMTQgMjA4IE0yNDQgMjE4IEwyMTggMjIwIi8+PC9nPjwhLS0gRmFyIEJhY2sgTGVncyAtLT48ZyBzdHJva2U9IiM1MDZkOGMiIHN0cm9rZS13aWR0aD0iMi42IiBzdHJva2UtbGluZWpvaW49InJvdW5kIiBzdHJva2UtbGluZWNhcD0icm91bmQiPjxwYXRoIGQ9Ik0xMTYgMTc2IEMxMTIgMTk4IDEwNCAyMTYgMTAyIDIzMiBDMTAwIDIzOCAxMTEgMjQwIDExNiAyMzQgQzEyMiAyMjAgMTI4IDIwMCAxMzIgMTgwIFoiIGZpbGw9InVybCgjc2ZGYXJMZWcpIi8+PHBhdGggZD0iTTcyIDE3OCBDNzAgMjAwIDcyIDIyMCA3NCAyMzQgQzc2IDI0MSA4OCAyNDEgOTAgMjM0IEM5MiAyMTggOTIgMTk2IDkyIDE3OCBaIiBmaWxsPSJ1cmwoI3NmRmFyTGVnKSIvPjwvZz48IS0tIFNsZW5kZXIgR3JhY2VmdWwgRm94IFRvcnNvIC0tPjxwYXRoIGQ9Ik01OCAxNDIgQzc2IDEyNiAxMTYgMTI0IDE0OCAxMzYgQzE2OCAxNDQgMTc4IDE2MiAxNzIgMTg0IEMxNjYgMjAwIDE0NiAyMDQgMTIyIDIwMCBDOTQgMjA0IDY4IDE5NCA1NiAxNzYgQzQ4IDE2NCA1MCAxNTAgNTggMTQyIFoiIGZpbGw9InVybCgjc2ZGdXJCb2R5KSIgc3Ryb2tlPSIjNTA2ZDhjIiBzdHJva2Utd2lkdGg9IjIuOCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxwYXRoIGQ9Ik02OCAxODQgQzkyIDE5NiAxMjYgMTk2IDE1MiAxOTAgQzEzNCAyMDIgOTQgMjAzIDY4IDE4NCBaIiBmaWxsPSIjY2JkNWUxIiBvcGFjaXR5PSIwLjcyIi8+PCEtLSBOZWFyIEhpbmQgTGVnICYgRGFpbnR5IFBhdyAtLT48ZyBzdHJva2U9IiM1MDZkOGMiIHN0cm9rZS13aWR0aD0iMi44IiBzdHJva2UtbGluZWpvaW49InJvdW5kIiBzdHJva2UtbGluZWNhcD0icm91bmQiPjxwYXRoIGQ9Ik0xNDAgMTYyIEMxNTggMTY2IDE2NiAxODQgMTYyIDIwMiBDMTYwIDIxNCAxNjYgMjI4IDE2OCAyMzggQzE2OSAyNDYgMTQ4IDI0NyAxNDYgMjM5IEMxNDUgMjI4IDE0MCAyMTIgMTM1IDE5OCBDMTI4IDE4NCAxMjggMTcwIDE0MCAxNjIgWiIgZmlsbD0idXJsKCNzZkZ1ckJvZHkpIi8+PHBhdGggZD0iTTE1MSAyNDIgTDE1MSAyMzUgTTE1OCAyNDMgTDE1OCAyMzYiIHN0cm9rZT0iIzY0NzQ4YiIgc3Ryb2tlLXdpZHRoPSIxLjYiLz48L2c+PCEtLSBOZWFyIEZyb250IExlZyAocG9pc2VkIGFyaXN0b2NyYXRpYyBzdGFuY2UpIC0tPjxnIHN0cm9rZT0iIzUwNmQ4YyIgc3Ryb2tlLXdpZHRoPSIyLjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCI+PHBhdGggZD0iTTg4IDE3MCBDOTIgMTkyIDkwIDIxOCA4MyAyMzggQzgwIDI0OCAxMDAgMjUwIDEwNSAyNDAgQzExMCAyMTggMTE0IDE5MiAxMTIgMTY4IFoiIGZpbGw9InVybCgjc2ZGdXJCb2R5KSIvPjxwYXRoIGQ9Ik04OSAyNDQgTDkwIDIzNyBNOTYgMjQ1IEw5NyAyMzgiIHN0cm9rZT0iIzY0NzQ4YiIgc3Ryb2tlLXdpZHRoPSIxLjYiLz48L2c+PCEtLSBMdXNoIEFyaXN0b2NyYXRpYyBDaGVzdCBNYW5lIC8gUnVmZiAtLT48cGF0aCBkPSJNNDggMTI4IEM0MCAxNDggNDQgMTcyIDYwIDE4OCBMNTYgMTc2IEM2NiAxOTIgODIgMjAwIDEwMCAxOTggTDk0IDE4NiBDMTA2IDE5MiAxMTggMTg0IDEyMiAxNjYgQzExOCAxNTAgMTA2IDEzNCA5NCAxMjIgQzc2IDExOCA1OCAxMjAgNDggMTI4IFoiIGZpbGw9InVybCgjc2ZGdXJCb2R5KSIgc3Ryb2tlPSIjNTA2ZDhjIiBzdHJva2Utd2lkdGg9IjIuNiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjwhLS0gU29mdCBMYXZlbmRlci1CbHVlIFNjdWxwdGVkIE1hbmUgU2hhZG93cyAtLT48cGF0aCBkPSJNNTIgMTQ2IEM1NCAxNjYgNjQgMTgwIDgyIDE5MCBDNjggMTg0IDU4IDE3MCA1MiAxNDYgWiIgZmlsbD0iI2M3ZDJmZSIgb3BhY2l0eT0iMC41MiIvPjxwYXRoIGQ9Ik02MCAxNDYgQzY2IDE2MiA3NCAxNzQgODggMTg0IE03NiAxNDAgQzgyIDE1NiA5MiAxNzAgMTA0IDE3NiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjY2JkNWUxIiBzdHJva2Utd2lkdGg9IjIuMyIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+PCEtLSBUYWxsIFBvaW50ZWQgRWFycyB3aXRoIFNvZnQgTGF2ZW5kZXIgSW5uZXIgRnVyIC0tPjxnIHN0cm9rZT0iIzUwNmQ4YyIgc3Ryb2tlLXdpZHRoPSIyLjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCI+PHBhdGggZD0iTTQ4IDg4IEMzOCA2MCAzOCAzMCA0NSAyMCBDNjIgMzIgNzggNTIgODIgNzYgWiIgZmlsbD0idXJsKCNzZkZ1ckhlYWQpIi8+PHBhdGggZD0iTTUwIDgwIEM0NCA2MCA0NiA0MCA0OSAzMiBDNjAgNDAgNzAgNTYgNzQgNzIgWiIgZmlsbD0idXJsKCNzZkVhckluKSIgc3Ryb2tlPSJub25lIi8+PHBhdGggZD0iTTg2IDc0IEM5NCA1MCAxMTAgMzAgMTI4IDIwIEMxMzQgMzQgMTMwIDY0IDExNCA5MiBaIiBmaWxsPSJ1cmwoI3NmRnVySGVhZCkiLz48cGF0aCBkPSJNOTQgNzIgQzEwMiA1NCAxMTIgMzggMTIyIDMwIEMxMjUgNDQgMTIxIDY0IDExMCA4MiBaIiBmaWxsPSJ1cmwoI3NmRWFySW4pIiBzdHJva2U9Im5vbmUiLz48L2c+PCEtLSBSZWZpbmVkIEZveCBIZWFkICYgU2N1bHB0ZWQgQ2hlZWsgUnVmZnMgLS0+PHBhdGggZD0iTTQ0IDk2IEM0NiA3MCA2OCA1OCA4OCA2MCBDMTA4IDYyIDEyMiA3OCAxMjAgMTAwIEwxMzIgMTA4IEwxMTQgMTE2IEMxMDUgMTI4IDkyIDE0MiA3OCAxNDQgQzY0IDE0MiA1NCAxMjYgNDggMTE2IEwzMiAxMDggTDQ0IDEwMCBaIiBmaWxsPSJ1cmwoI3NmRnVySGVhZCkiIHN0cm9rZT0iIzUwNmQ4YyIgc3Ryb2tlLXdpZHRoPSIyLjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48cGF0aCBkPSJNNTIgMTE2IEM2MSAxMzAgNzEgMTM4IDc4IDE0MCBDODUgMTM4IDk2IDEzMCAxMDYgMTE2IEM5NiAxMjQgODcgMTI4IDc4IDEyOCBDNjkgMTI4IDYwIDEyNCA1MiAxMTYgWiIgZmlsbD0iI2NiZDVlMSIgb3BhY2l0eT0iMC41OCIvPjwhLS0gUmVnYWwgU2VyZW5lIEFsbW9uZCBJY2UtQmx1ZSBFeWVzIHdpdGggQ3Jpc3AgRGFyayBFeWVsaW5lciAtLT48Zz48cGF0aCBkPSJNNTIgOTQgUTY0IDg5IDcyIDEwMiBRNjIgMTA5IDUyIDk0IFoiIGZpbGw9InVybCgjc2ZFeWUpIiBzdHJva2U9IiMxZTI5M2IiIHN0cm9rZS13aWR0aD0iMiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxwYXRoIGQ9Ik01MCA5MyBRNjMgODcgNzMgMTAxIiBmaWxsPSJub25lIiBzdHJva2U9IiMwZjE3MmEiIHN0cm9rZS13aWR0aD0iMi45IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz48ZWxsaXBzZSBjeD0iNjMiIGN5PSI5OSIgcng9IjIuMyIgcnk9IjQiIGZpbGw9IiMwZjE3MmEiLz48Y2lyY2xlIGN4PSI2MSIgY3k9Ijk3IiByPSIxLjUiIGZpbGw9IiNmZmZmZmYiLz48cGF0aCBkPSJNMTA4IDk0IFE5NiA4OSA4OCAxMDIgUTk4IDEwOSAxMDggOTQgWiIgZmlsbD0idXJsKCNzZkV5ZVIpIiBzdHJva2U9IiMxZTI5M2IiIHN0cm9rZS13aWR0aD0iMiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxwYXRoIGQ9Ik0xMTAgOTMgUTk3IDg3IDg3IDEwMSIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjMGYxNzJhIiBzdHJva2Utd2lkdGg9IjIuOSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+PGVsbGlwc2UgY3g9Ijk3IiBjeT0iOTkiIHJ4PSIyLjMiIHJ5PSI0IiBmaWxsPSIjMGYxNzJhIi8+PGNpcmNsZSBjeD0iOTUiIGN5PSI5NyIgcj0iMS41IiBmaWxsPSIjZmZmZmZmIi8+PC9nPjwhLS0gRGFpbnR5IERhcmsgTm9zZSAmIERlbGljYXRlIFdoaXNrZXJzIC0tPjxwYXRoIGQ9Ik03MSAxMjggUTc4IDEyNSA4NSAxMjggUTgzIDEzNiA3OCAxMzYgUTczIDEzNiA3MSAxMjggWiIgZmlsbD0iIzFlMjkzYiIvPjxlbGxpcHNlIGN4PSI3NyIgY3k9IjEyOSIgcng9IjIuNCIgcnk9IjEuMSIgZmlsbD0iIzk0YTNiOCIgb3BhY2l0eT0iMC43MiIvPjxnIHN0cm9rZT0iIzk0YTNiOCIgc3Ryb2tlLXdpZHRoPSIxLjQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC44OCI+PHBhdGggZD0iTTQ0IDEyNCBMNjUgMTI3IE00MiAxMzIgTDY0IDEzMiIvPjxwYXRoIGQ9Ik0xMTIgMTI0IEw5MSAxMjcgTTExNCAxMzIgTDkyIDEzMiIvPjwvZz48IS0tIEx1bWlub3VzIEljZS1EaWFtb25kIFNwYXJrbGVzIC0tPjxnIGZpbGw9IiNmZmZmZmYiIG9wYWNpdHk9IjAuOTUiPjxwYXRoIGQ9Ik0yMjAgMjIgTDIyMiAzMSBMMjMxIDMzIEwyMjIgMzUgTDIyMCA0NCBMMjE4IDM1IEwyMDkgMzMgTDIxOCAzMSBaIi8+PHBhdGggZD0iTTE3NCAxMiBMMTc1LjYgMTggTDE4MSAxOS42IEwxNzUuNiAyMS4yIEwxNzQgMjcgTDE3Mi40IDIxLjIgTDE2NyAxOS42IEwxNzIuNCAxOCBaIiBmaWxsPSIjZTBmMmZlIi8+PHBhdGggZD0iTTI0OCAxMTIgTDI0OS42IDExOCBMMjU1IDExOS42IEwyNDkuNiAxMjEuMiBMMjQ4IDEyNyBMMjQ2LjQgMTIxLjIgTDI0MSAxMTkuNiBMMjQ2LjQgMTE4IFoiLz48Y2lyY2xlIGN4PSIxOTgiIGN5PSIxNCIgcj0iMiIgZmlsbD0iI2JhZTZmZCIvPjxjaXJjbGUgY3g9IjI0MCIgY3k9IjY0IiByPSIyLjIiIGZpbGw9IiNlMGYyZmUiLz48L2c+PC9zdmc+","taebaekho":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj48ZGVmcz48cmFkaWFsR3JhZGllbnQgaWQ9InRiQXVyYSIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIGN4PSIxMzAiIGN5PSIxMzIiIHI9IjEyOCI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iIzM4YmRmOCIgc3RvcC1vcGFjaXR5PSIwLjM4Ii8+PHN0b3Agb2Zmc2V0PSI2MCUiIHN0b3AtY29sb3I9IiMwMjg0YzciIHN0b3Atb3BhY2l0eT0iMC4xNiIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzBmMTcyYSIgc3RvcC1vcGFjaXR5PSIwIi8+PC9yYWRpYWxHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9InRiQmFjayIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIHgxPSIxMzAiIHkxPSI2IiB4Mj0iMTMwIiB5Mj0iMTIyIj48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjY2JkNWUxIi8+PHN0b3Agb2Zmc2V0PSIzNSUiIHN0b3AtY29sb3I9IiNmMWY1ZjkiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNmZmZmZmYiLz48L2xpbmVhckdyYWRpZW50PjxsaW5lYXJHcmFkaWVudCBpZD0idGJGdXIiIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIiB4MT0iMTIwIiB5MT0iNDQiIHgyPSIxMzgiIHkyPSIyMzgiPjxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmZmZmYiLz48c3RvcCBvZmZzZXQ9IjU2JSIgc3RvcC1jb2xvcj0iI2Y4ZmFmYyIvPjxzdG9wIG9mZnNldD0iODQlIiBzdG9wLWNvbG9yPSIjZTJlOGYwIi8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjY2JkNWUxIi8+PC9saW5lYXJHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9InRiTGVnQmFjayIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIHgxPSI3MCIgeTE9IjEyNSIgeDI9IjExNSIgeTI9IjIyOCI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2UyZThmMCIvPjxzdG9wIG9mZnNldD0iNjUlIiBzdG9wLWNvbG9yPSIjY2JkNWUxIi8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjOTRhM2I4Ii8+PC9saW5lYXJHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9InRiSWNlIiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSIgeDE9IjEwOCIgeTE9IjE4NCIgeDI9IjIxNCIgeTI9IjI1NiI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2YwZjlmZiIvPjxzdG9wIG9mZnNldD0iMzQlIiBzdG9wLWNvbG9yPSIjN2RkM2ZjIi8+PHN0b3Agb2Zmc2V0PSI3MCUiIHN0b3AtY29sb3I9IiMwZWE1ZTkiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiMwMzY5YTEiLz48L2xpbmVhckdyYWRpZW50PjxsaW5lYXJHcmFkaWVudCBpZD0idGJTaGFyZEwiIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIiB4MT0iNCIgeTE9IjIyIiB4Mj0iNTYiIHkyPSIyMTIiPjxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmMGY5ZmYiLz48c3RvcCBvZmZzZXQ9IjQ1JSIgc3RvcC1jb2xvcj0iIzM4YmRmOCIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzAzNjlhMSIvPjwvbGluZWFyR3JhZGllbnQ+PGxpbmVhckdyYWRpZW50IGlkPSJ0YlNoYXJkUiIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIHgxPSIyNTYiIHkxPSIyMiIgeDI9IjIwNCIgeTI9IjIxMiI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2YwZjlmZiIvPjxzdG9wIG9mZnNldD0iNDUlIiBzdG9wLWNvbG9yPSIjMzhiZGY4Ii8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMDM2OWExIi8+PC9saW5lYXJHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9InRiTWF3IiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSIgeDE9IjEzMCIgeTE9IjEyNiIgeDI9IjEzMCIgeTI9IjE2OCI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iIzJhMGExMiIvPjxzdG9wIG9mZnNldD0iNTglIiBzdG9wLWNvbG9yPSIjNmIxODI4Ii8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjOWYyYTNjIi8+PC9saW5lYXJHcmFkaWVudD48cmFkaWFsR3JhZGllbnQgaWQ9InRiQ2xhd0dsb3ciIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIiBjeD0iMTU2IiBjeT0iMjMyIiByPSI2NCI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iIzdkZDNmYyIgc3RvcC1vcGFjaXR5PSIwLjY1Ii8+PHN0b3Agb2Zmc2V0PSI2MiUiIHN0b3AtY29sb3I9IiMwMjg0YzciIHN0b3Atb3BhY2l0eT0iMC4yNCIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzAyODRjNyIgc3RvcC1vcGFjaXR5PSIwIi8+PC9yYWRpYWxHcmFkaWVudD48cmFkaWFsR3JhZGllbnQgaWQ9InRiRXllR2xvd0wiIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIiBjeD0iMTAxIiBjeT0iOTkiIHI9IjE0Ij48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjN2RkM2ZjIiBzdG9wLW9wYWNpdHk9IjAuNzIiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiMwMjg0YzciIHN0b3Atb3BhY2l0eT0iMCIvPjwvcmFkaWFsR3JhZGllbnQ+PHJhZGlhbEdyYWRpZW50IGlkPSJ0YkV5ZUdsb3dSIiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSIgY3g9IjE1OSIgY3k9Ijk5IiByPSIxNCI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iIzdkZDNmYyIgc3RvcC1vcGFjaXR5PSIwLjcyIi8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMDI4NGM3IiBzdG9wLW9wYWNpdHk9IjAiLz48L3JhZGlhbEdyYWRpZW50PjwvZGVmcz48IS0tIEZyb3N0IFN0b3JtIEJvc3MgQXVyYSAtLT48ZWxsaXBzZSBjeD0iMTMwIiBjeT0iMTMyIiByeD0iMTI0IiByeT0iMTIwIiBmaWxsPSJ1cmwoI3RiQXVyYSkiLz48IS0tIEdyb3VuZCBTbm93IEltcGFjdCBTaGFkb3cgLS0+PGVsbGlwc2UgY3g9IjEzNCIgY3k9IjI0NSIgcng9IjkyIiByeT0iMTIiIGZpbGw9IiMwZjE3MmEiIG9wYWNpdHk9IjAuNDgiLz48IS0tIER5bmFtaWMgUmF6b3IgSWNlIFNoYXJkcyBGbGFua2luZyBCb3RoIFNpZGVzIC0tPjxnIHN0cm9rZT0iI2UwZjJmZSIgc3Ryb2tlLXdpZHRoPSIxLjMiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPjxwb2x5Z29uIHBvaW50cz0iOCwxOCA0Niw3MiAzNCw4MiAxMiw0NCIgZmlsbD0idXJsKCN0YlNoYXJkTCkiLz48cG9seWdvbiBwb2ludHM9IjMsODQgNDQsMTI2IDMwLDEzNiA2LDEwOCIgZmlsbD0idXJsKCN0YlNoYXJkTCkiLz48cG9seWdvbiBwb2ludHM9IjYsMTQyIDU4LDE5NiAzOCwyMDIgMTAsMTcyIiBmaWxsPSJ1cmwoI3RiU2hhcmRMKSIvPjxwb2x5Z29uIHBvaW50cz0iMjUyLDIwIDIxNCw3NCAyMjYsODQgMjQ4LDQ2IiBmaWxsPSJ1cmwoI3RiU2hhcmRSKSIvPjxwb2x5Z29uIHBvaW50cz0iMjU3LDg0IDIxNiwxMjggMjMwLDEzNiAyNTQsMTA4IiBmaWxsPSJ1cmwoI3RiU2hhcmRSKSIvPjxwb2x5Z29uIHBvaW50cz0iMjUyLDE0NCAyMDIsMTk2IDIyMiwyMDIgMjUwLDE3NCIgZmlsbD0idXJsKCN0YlNoYXJkUikiLz48L2c+PCEtLSBNYXNzaXZlIEFyY2hlZCBTdHJpcGVkIFRpZ2VyIEJhY2sgUmlzaW5nIHRvIFRvcCBFZGdlIC0tPjxwYXRoIGQ9Ik00NiAxMTggQzQwIDU4IDcwIDggMTMwIDYgQzE5MCA4IDIyMCA1OCAyMTQgMTE4IEMyMTggMTQ4IDIwNiAxODAgMTg2IDIwMCBMNzQgMjAwIEM1NCAxODAgNDIgMTQ4IDQ2IDExOCBaIiBmaWxsPSJ1cmwoI3RiQmFjaykiIHN0cm9rZT0iIzFlMjkzYiIgc3Ryb2tlLXdpZHRoPSIzLjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48IS0tIEJvbGQgSG9yaXpvbnRhbCBUaWdlciBTdHJpcGVzIEFjcm9zcyBBcmNoZWQgQmFjayAtLT48ZyBmaWxsPSIjMGYxNzJhIiBvcGFjaXR5PSIwLjkyIj48cGF0aCBkPSJNOTQgMTYgQzExNCAxMiAxNDYgMTIgMTY2IDE2IEMxNDggMjIgMTEyIDIyIDk0IDE2IFoiLz48cGF0aCBkPSJNODAgMzAgQzEwOCAyNCAxNTIgMjQgMTgwIDMwIEMxNTQgMzcgMTA2IDM3IDgwIDMwIFoiLz48cGF0aCBkPSJNNjggNDYgQzEwMiAzOCAxNTggMzggMTkyIDQ2IEMxNTggNTQgMTAyIDU0IDY4IDQ2IFoiLz48cGF0aCBkPSJNNjIgNjQgQzk4IDU2IDE2MiA1NiAxOTggNjQgQzE2NCA3MiA5NiA3MiA2MiA2NCBaIi8+PC9nPjwhLS0gRmFyIFJpZ2h0IEZvcmVsZWcgKHZpZXdlcidzIGxlZnQsIHN0cmlkaW5nIGJhY2spIC0tPjxwYXRoIGQ9Ik01MCAxMjggQzU2IDE2OCA3OCAyMDYgMTA2IDIzMCBDMTE4IDIzNiAxMzYgMjI4IDEzMiAyMDYgQzEyNCAxODIgMTEwIDE1NCAxMDQgMTI4IFoiIGZpbGw9InVybCgjdGJMZWdCYWNrKSIgc3Ryb2tlPSIjMWUyOTNiIiBzdHJva2Utd2lkdGg9IjMiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48cGF0aCBkPSJNNjAgMTUyIEM3NCAxNTggODggMTY4IDk2IDE3OCBDODQgMTc2IDcwIDE2OCA2MCAxNTIgWiIgZmlsbD0iIzBmMTcyYSIgb3BhY2l0eT0iMC44OCIvPjxwYXRoIGQ9Ik03MCAxNzggQzg0IDE4NCA5NiAxOTIgMTA0IDIwMiBDOTIgMjAwIDgwIDE5MiA3MCAxNzggWiIgZmlsbD0iIzBmMTcyYSIgb3BhY2l0eT0iMC44OCIvPjwhLS0gQ29sb3NzYWwgRm9yZWdyb3VuZCBMZWZ0IExlZyAmIEJyb2FkIE11c2N1bGFyIFBhdyBMdW5naW5nIEZvcndhcmQgLS0+PHBhdGggZD0iTTIxMCAxMTYgQzIxNCAxNTIgMjA0IDE4OCAyMDQgMjE4IEMyMDQgMjM4IDE4MiAyNDggMTU0IDI0OCBDMTI0IDI0OCAxMDIgMjM2IDEwNCAyMTIgQzEwOCAxODggMTM0IDE2NiAxNDggMTQwIEMxNjYgMTI2IDE5MCAxMTYgMjEwIDExNiBaIiBmaWxsPSJ1cmwoI3RiRnVyKSIgc3Ryb2tlPSIjMWUyOTNiIiBzdHJva2Utd2lkdGg9IjMuMiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxwYXRoIGQ9Ik0yMDYgMTM4IEMxODYgMTQ4IDE2OCAxNTggMTUyIDE3MCBDMTcwIDE2NiAxOTAgMTU2IDIwNiAxMzggWiIgZmlsbD0iIzBmMTcyYSIgb3BhY2l0eT0iMC45MCIvPjxwYXRoIGQ9Ik0yMDIgMTY2IEMxODQgMTc0IDE2OCAxODQgMTU2IDE5NCBDMTc0IDE5MCAxOTIgMTgwIDIwMiAxNjYgWiIgZmlsbD0iIzBmMTcyYSIgb3BhY2l0eT0iMC44NiIvPjwhLS0gTXVzY3VsYXIgUGF3IFRvZSBDb250b3VycyAtLT48cGF0aCBkPSJNMTI0IDE5OCBDMTIyIDIxMCAxMjIgMjIyIDEyNCAyMzAgTTE1MCAxOTYgQzE1MCAyMTAgMTUwIDIyNCAxNTAgMjM0IE0xNzYgMTk4IEMxNzggMjEwIDE3OCAyMjIgMTc2IDIzMCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjOTRhM2I4IiBzdHJva2Utd2lkdGg9IjIiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjwhLS0gTHVtaW5vdXMgSWNlIEdsb3cgQmVoaW5kIENsYXdzIC0tPjxlbGxpcHNlIGN4PSIxNTQiIGN5PSIyMzIiIHJ4PSI2NCIgcnk9IjI0IiBmaWxsPSJ1cmwoI3RiQ2xhd0dsb3cpIi8+PCEtLSA0IEh1Z2UgQ3VydmVkIEZhY2V0ZWQgR2xvd2luZyBDeWFuIEljZSBDcnlzdGFsIENsYXdzICg0OC5qcGcpIC0tPjxnIHN0cm9rZT0iIzBjNGE2ZSIgc3Ryb2tlLXdpZHRoPSIyIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj48cGF0aCBkPSJNMTE0IDIwMiBMMTAwIDIyNiBMMTEyIDI0NiBMMTI2IDIyNiBaIiBmaWxsPSJ1cmwoI3RiSWNlKSIvPjxwYXRoIGQ9Ik0xMzYgMjAwIEwxMjQgMjMwIEwxMzggMjU0IEwxNTIgMjI4IFoiIGZpbGw9InVybCgjdGJJY2UpIi8+PHBhdGggZD0iTTE2MiAyMDAgTDE1MiAyMzAgTDE2NiAyNTQgTDE4MCAyMjggWiIgZmlsbD0idXJsKCN0YkljZSkiLz48cGF0aCBkPSJNMTg4IDIwMiBMMTgwIDIyOCBMMTk0IDI0NiBMMjA2IDIyNCBaIiBmaWxsPSJ1cmwoI3RiSWNlKSIvPjwvZz48IS0tIENyaXNwIENyeXN0YWwgRmFjZXQgSGlnaGxpZ2h0cyAmIEZyb3N0IENyYWNrcyAtLT48ZyBmaWxsPSJub25lIiBzdHJva2U9IiNmZmZmZmYiIHN0cm9rZS13aWR0aD0iMS42IiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9IjAuOTQiPjxwYXRoIGQ9Ik0xMTQgMjA2IEwxMTIgMjQwIE0xMzYgMjA1IEwxMzggMjQ4IE0xNjIgMjA1IEwxNjYgMjQ4IE0xODggMjA2IEwxOTMgMjQwIi8+PC9nPjwhLS0gUm91bmRlZCBUaWdlciBFYXJzIHdpdGggQmxhY2sgUmltIC0tPjxnIHN0cm9rZT0iIzBmMTcyYSIgc3Ryb2tlLXdpZHRoPSIzIiBzdHJva2UtbGluZWpvaW49InJvdW5kIj48cGF0aCBkPSJNNjYgNzYgQzU4IDU4IDY0IDQyIDc4IDQ2IEM4OCA1MCA5MiA2MiA4OCA3NCBaIiBmaWxsPSIjMGYxNzJhIi8+PHBhdGggZD0iTTcwIDcyIEM2NiA2MCA3MCA1MiA3OCA1NCBDODQgNTYgODYgNjQgODMgNzIgWiIgZmlsbD0iI2NiZDVlMSIgc3Ryb2tlPSJub25lIi8+PHBhdGggZD0iTTE5NCA3NiBDMjAyIDU4IDE5NiA0MiAxODIgNDYgQzE3MiA1MCAxNjggNjIgMTcyIDc0IFoiIGZpbGw9IiMwZjE3MmEiLz48cGF0aCBkPSJNMTkwIDcyIEMxOTQgNjAgMTkwIDUyIDE4MiA1NCBDMTc2IDU2IDE3NCA2NCAxNzcgNzIgWiIgZmlsbD0iI2NiZDVlMSIgc3Ryb2tlPSJub25lIi8+PC9nPjwhLS0gTWFqZXN0aWMgQnJvYWQgVGlnZXIgSGVhZCB3aXRoIFdpbGQgVHVmdGVkIENoZWVrIFJ1ZmZzIC0tPjxwYXRoIGQ9Ik02NiA3NCBDODIgNTAgMTEwIDQ0IDEzMCA0NCBDMTUwIDQ0IDE3OCA1MCAxOTQgNzQgTDIxMCA4NiBMMTk2IDk2IEwyMTIgMTEwIEwxOTYgMTE4IEwyMDYgMTMyIEwxODIgMTM4IEMxNjggMTU2IDE1MiAxNzIgMTMwIDE3NCBDMTA4IDE3MiA5MiAxNTYgNzggMTM4IEw1NCAxMzIgTDY0IDExOCBMNDggMTEwIEw2NCA5NiBMNTAgODYgWiIgZmlsbD0idXJsKCN0YkZ1cikiIHN0cm9rZT0iIzFlMjkzYiIgc3Ryb2tlLXdpZHRoPSIzLjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48IS0tIEljb25pYyAn546LJyBGb3JlaGVhZCAmIENoZWVrIFN0cmlwZXMgLS0+PGcgZmlsbD0iIzBmMTcyYSIgb3BhY2l0eT0iMC45MiI+PHBhdGggZD0iTTk4IDU0IEMxMTQgNTAgMTQ2IDUwIDE2MiA1NCBDMTQ4IDYwIDExMiA2MCA5OCA1NCBaIi8+PHBhdGggZD0iTTEwNiA2NiBDMTE4IDYyIDE0MiA2MiAxNTQgNjYgQzE0MiA3MiAxMTggNzIgMTA2IDY2IFoiLz48cGF0aCBkPSJNMTI2IDU0IEwxMzQgNTQgTDEzMiA5NCBMMTI4IDk0IFoiLz48cGF0aCBkPSJNMTA4IDc2IEMxMTggODAgMTIyIDkwIDEyNCAxMDIgQzExNiA5NiAxMTAgODYgMTA4IDc2IFoiLz48cGF0aCBkPSJNMTUyIDc2IEMxNDIgODAgMTM4IDkwIDEzNiAxMDIgQzE0NCA5NiAxNTAgODYgMTUyIDc2IFoiLz48cGF0aCBkPSJNNzIgODYgQzg2IDg0IDk2IDg4IDEwMiA5NiBDOTIgOTQgODAgOTQgNzIgODYgWiIvPjxwYXRoIGQ9Ik02NiAxMDQgQzgwIDEwNCA5MiAxMDggOTggMTE0IEM4OCAxMTQgNzYgMTEyIDY2IDEwNCBaIi8+PHBhdGggZD0iTTc0IDEyMiBDODYgMTIyIDk4IDEyNCAxMDQgMTI4IEM5NCAxMzAgODIgMTI4IDc0IDEyMiBaIi8+PHBhdGggZD0iTTE4OCA4NiBDMTc0IDg0IDE2NCA4OCAxNTggOTYgQzE2OCA5NCAxODAgOTQgMTg4IDg2IFoiLz48cGF0aCBkPSJNMTk0IDEwNCBDMTgwIDEwNCAxNjggMTA4IDE2MiAxMTQgQzE3MiAxMTQgMTg0IDExMiAxOTQgMTA0IFoiLz48cGF0aCBkPSJNMTg2IDEyMiBDMTc0IDEyMiAxNjIgMTI0IDE1NiAxMjggQzE2NiAxMzAgMTc4IDEyOCAxODYgMTIyIFoiLz48L2c+PCEtLSBTbmFybGluZyBGdXJyb3dlZCBTbm91dCBCcmlkZ2UgLS0+PHBhdGggZD0iTTExNCAxMDYgUTEzMCAxMDAgMTQ2IDEwNiBNMTE4IDExNCBRMTMwIDEwOSAxNDIgMTE0IiBmaWxsPSJub25lIiBzdHJva2U9IiM5NGEzYjgiIHN0cm9rZS13aWR0aD0iMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+PCEtLSBGaWVyY2UgR2xvd2luZyBDeWFuLUJsdWUgQm9zcyBFeWVzIHdpdGggU3VidGxlIEF1cmEgLS0+PGNpcmNsZSBjeD0iMTAxIiBjeT0iOTkiIHI9IjE0IiBmaWxsPSJ1cmwoI3RiRXllR2xvd0wpIi8+PGNpcmNsZSBjeD0iMTU5IiBjeT0iOTkiIHI9IjE0IiBmaWxsPSJ1cmwoI3RiRXllR2xvd1IpIi8+PGc+PHBhdGggZD0iTTg4IDkxIEwxMTQgOTcgTDEwOCAxMDggUTk1IDExMCA4OCA5MSBaIiBmaWxsPSIjMGYxNzJhIi8+PGVsbGlwc2UgY3g9IjEwMSIgY3k9Ijk5IiByeD0iNy41IiByeT0iNS41IiBmaWxsPSIjMzhiZGY4Ii8+PGVsbGlwc2UgY3g9IjEwMSIgY3k9Ijk5IiByeD0iNC4yIiByeT0iMy4yIiBmaWxsPSIjZTBmMmZlIi8+PGNpcmNsZSBjeD0iMTAxIiBjeT0iOTkiIHI9IjIuMiIgZmlsbD0iIzBmMTcyYSIvPjxjaXJjbGUgY3g9Ijk5IiBjeT0iOTcuNSIgcj0iMS40IiBmaWxsPSIjZmZmZmZmIi8+PHBhdGggZD0iTTE3MiA5MSBMMTQ2IDk3IEwxNTIgMTA4IFExNjUgMTEwIDE3MiA5MSBaIiBmaWxsPSIjMGYxNzJhIi8+PGVsbGlwc2UgY3g9IjE1OSIgY3k9Ijk5IiByeD0iNy41IiByeT0iNS41IiBmaWxsPSIjMzhiZGY4Ii8+PGVsbGlwc2UgY3g9IjE1OSIgY3k9Ijk5IiByeD0iNC4yIiByeT0iMy4yIiBmaWxsPSIjZTBmMmZlIi8+PGNpcmNsZSBjeD0iMTU5IiBjeT0iOTkiIHI9IjIuMiIgZmlsbD0iIzBmMTcyYSIvPjxjaXJjbGUgY3g9IjE1NyIgY3k9Ijk3LjUiIHI9IjEuNCIgZmlsbD0iI2ZmZmZmZiIvPjwvZz48IS0tIEJyb2FkIFRlcnJhY290dGEtUGluayBUaWdlciBOb3NlIC0tPjxwYXRoIGQ9Ik0xMTYgMTIwIFExMzAgMTE1IDE0NCAxMjAgUTE0MSAxMzAgMTMwIDEzMiBRMTE5IDEzMCAxMTYgMTIwIFoiIGZpbGw9IiNkOTc3NjYiIHN0cm9rZT0iIzFlMjkzYiIgc3Ryb2tlLXdpZHRoPSIyLjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48cGF0aCBkPSJNMTIyIDEyMSBRMTMwIDExOSAxMzggMTIxIiBmaWxsPSJub25lIiBzdHJva2U9IiNmZWQ3YWEiIHN0cm9rZS13aWR0aD0iMS42IiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9IjAuNzgiLz48IS0tIFdpZGUgUm9hcmluZyBNYXcgd2l0aCBHbGlzdGVuaW5nIEljeSBGYW5ncyAtLT48cGF0aCBkPSJNMTA0IDEzNCBDMTEyIDEzMCAxMjIgMTM0IDEzMCAxMzQgQzEzOCAxMzQgMTQ4IDEzMCAxNTYgMTM0IEMxNTQgMTUyIDE0NiAxNjQgMTMwIDE2NiBDMTE0IDE2NCAxMDYgMTUyIDEwNCAxMzQgWiIgZmlsbD0idXJsKCN0Yk1hdykiIHN0cm9rZT0iIzBmMTcyYSIgc3Ryb2tlLXdpZHRoPSIyLjYiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48cGF0aCBkPSJNMTE2IDE1NiBRMTMwIDE0OCAxNDQgMTU2IFExMzYgMTY0IDEzMCAxNjQgUTEyNCAxNjQgMTE2IDE1NiBaIiBmaWxsPSIjYjkzODRhIi8+PGcgZmlsbD0iI2YwZjlmZiIgc3Ryb2tlPSIjMGYxNzJhIiBzdHJva2Utd2lkdGg9IjEuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+PHBvbHlnb24gcG9pbnRzPSIxMDksMTM1IDExMywxNTEgMTE4LDEzNiIvPjxwb2x5Z29uIHBvaW50cz0iMTUxLDEzNSAxNDcsMTUxIDE0MiwxMzYiLz48cG9seWdvbiBwb2ludHM9IjExMywxNjIgMTE3LDE0OSAxMjEsMTYyIi8+PHBvbHlnb24gcG9pbnRzPSIxNDcsMTYyIDE0MywxNDkgMTM5LDE2MiIvPjxwb2x5Z29uIHBvaW50cz0iMTIwLDEzNSAxMjMsMTQyIDEyNiwxMzUgMTMwLDE0MiAxMzQsMTM1IDEzNywxNDIgMTQwLDEzNSIvPjwvZz48IS0tIENyaXNwIFdoaXRlIFdoaXNrZXJzIC0tPjxnIHN0cm9rZT0iI2ZmZmZmZiIgc3Ryb2tlLXdpZHRoPSIxLjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC45MiI+PHBhdGggZD0iTTU2IDEyNCBMMTA0IDEzMCBNNTIgMTMyIEwxMDIgMTM1IE02MCAxNDAgTDEwMiAxMzkiLz48cGF0aCBkPSJNMjA0IDEyNCBMMTU2IDEzMCBNMjA4IDEzMiBMMTU4IDEzNSBNMjAwIDE0MCBMMTU4IDEzOSIvPjwvZz48L3N2Zz4=","undeadwolf":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj48ZGVmcz48cmFkaWFsR3JhZGllbnQgaWQ9InV3Rm9nIiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSIgY3g9IjEzMCIgY3k9IjE1NSIgcj0iMTIyIj48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjOTRhM2I4IiBzdG9wLW9wYWNpdHk9IjAuMzAiLz48c3RvcCBvZmZzZXQ9IjYwJSIgc3RvcC1jb2xvcj0iIzQ3NTU2OSIgc3RvcC1vcGFjaXR5PSIwLjE0Ii8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMGYxNzJhIiBzdG9wLW9wYWNpdHk9IjAiLz48L3JhZGlhbEdyYWRpZW50PjxsaW5lYXJHcmFkaWVudCBpZD0idXdGdXIiIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIiB4MT0iMTMwIiB5MT0iMjgiIHgyPSIxMzAiIHkyPSIyMTIiPjxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiM2NDc0OGIiLz48c3RvcCBvZmZzZXQ9IjMwJSIgc3RvcC1jb2xvcj0iIzNmNGE1YSIvPjxzdG9wIG9mZnNldD0iNzAlIiBzdG9wLWNvbG9yPSIjMWUyNjMxIi8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMGYxNzJhIi8+PC9saW5lYXJHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9InV3RmFjZSIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIHgxPSIxMzAiIHkxPSI2MiIgeDI9IjEzMCIgeTI9IjE3OCI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iIzY0NzQ4YiIvPjxzdG9wIG9mZnNldD0iNDQlIiBzdG9wLWNvbG9yPSIjMzM0MTU1Ii8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMTQxYjI0Ii8+PC9saW5lYXJHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9InV3TGVnIiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSIgeDE9IjEzMCIgeTE9IjE0NSIgeDI9IjEzMCIgeTI9IjI0NiI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iIzFlMjkzYiIvPjxzdG9wIG9mZnNldD0iNjUlIiBzdG9wLWNvbG9yPSIjMjczMjQyIi8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjNDc1NTY5Ii8+PC9saW5lYXJHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9InV3SGluZCIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIHgxPSIxMzAiIHkxPSIxNTAiIHgyPSIxMzAiIHkyPSIyMjUiPjxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiMzMzQxNTUiIHN0b3Atb3BhY2l0eT0iMC43MiIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzk0YTNiOCIgc3RvcC1vcGFjaXR5PSIwLjE2Ii8+PC9saW5lYXJHcmFkaWVudD48cmFkaWFsR3JhZGllbnQgaWQ9InV3UmVkTCIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIGN4PSIxMDEiIGN5PSIxMTgiIHI9IjI0Ij48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmYyZTJlIiBzdG9wLW9wYWNpdHk9IjAuOTYiLz48c3RvcCBvZmZzZXQ9IjQwJSIgc3RvcC1jb2xvcj0iI2RjMjYyNiIgc3RvcC1vcGFjaXR5PSIwLjU0Ii8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjN2YxZDFkIiBzdG9wLW9wYWNpdHk9IjAiLz48L3JhZGlhbEdyYWRpZW50PjxyYWRpYWxHcmFkaWVudCBpZD0idXdSZWRSIiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSIgY3g9IjE1NSIgY3k9IjExOCIgcj0iMjQiPjxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZjJlMmUiIHN0b3Atb3BhY2l0eT0iMC45NiIvPjxzdG9wIG9mZnNldD0iNDAlIiBzdG9wLWNvbG9yPSIjZGMyNjI2IiBzdG9wLW9wYWNpdHk9IjAuNTQiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiM3ZjFkMWQiIHN0b3Atb3BhY2l0eT0iMCIvPjwvcmFkaWFsR3JhZGllbnQ+PGxpbmVhckdyYWRpZW50IGlkPSJ1d0dyb3VuZEZvZyIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIHgxPSIxMzAiIHkxPSIyMDgiIHgyPSIxMzAiIHkyPSIyNTYiPjxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiM5NGEzYjgiIHN0b3Atb3BhY2l0eT0iMC4zOCIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2NiZDVlMSIgc3RvcC1vcGFjaXR5PSIwIi8+PC9saW5lYXJHcmFkaWVudD48L2RlZnM+PCEtLSBDb2xkIEZvcmVzdCBNaXN0IEhhbG8gLS0+PGVsbGlwc2UgY3g9IjEzMCIgY3k9IjE1NSIgcng9IjExOCIgcnk9IjEwMiIgZmlsbD0idXJsKCN1d0ZvZykiLz48IS0tIEdob3N0bHkgSGluZCBMZWdzIEZhZGluZyBpbnRvIE1pc3QgLS0+PHBhdGggZD0iTTEwOCAxNjggTDk4IDIyMCBDOTcgMjI0IDEwOCAyMjUgMTEyIDIyMCBMMTI0IDE3NCBaIiBmaWxsPSJ1cmwoI3V3SGluZCkiLz48cGF0aCBkPSJNMTc0IDE1NiBMMTk2IDIyMCBDMTk4IDIyNSAyMTIgMjI1IDIxMCAyMTggTDE5NCAxNTIgWiIgZmlsbD0idXJsKCN1d0hpbmQpIi8+PCEtLSBIdW5jaGVkIE1hc3NpdmUgUmFnZ2VkIFdvbGYgTWFuZSAmIFNob3VsZGVycyAoT3JnYW5pYyBBc3ltbWV0cmljYWwgRnVyIFR1ZnRzKSAtLT48cGF0aCBkPSJNNzIgODYgQzc0IDU2IDk0IDM4IDExNCAzMCBDMTE4IDM2IDEyMiA0MCAxMjQgNDQgQzEyOCAzNiAxMzQgMjggMTQwIDI4IEMxNDQgMzQgMTQ2IDQwIDE0OCA0NCBDMTY4IDQ0IDE4OCA2NCAxOTggOTIgTDIxMiAxMDQgTDE5OCAxMTYgTDIwOCAxMzQgTDE5MiAxNDYgQzE5OCAxNjggMTg4IDE4OCAxNzIgMTk2IEwxNTQgMTg0IEwxMzAgMTk4IEwxMDYgMTg0IEw4NiAxOTYgQzY4IDE4OCA1NiAxNjggNjAgMTQ0IEw0NiAxMjggTDU4IDExNCBMNDggOTggWiIgZmlsbD0idXJsKCN1d0Z1cikiIHN0cm9rZT0iIzA5MGQxNCIgc3Ryb2tlLXdpZHRoPSIyLjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48IS0tIENvbGQgTW9vbmxpZ2h0IFJpbSBIaWdobGlnaHRzIG9uIEh1bmNoZWQgQmFjayAmIFJ1ZmYgLS0+PHBhdGggZD0iTTk2IDQyIEMxMTQgMzQgMTQwIDM0IDE1OCA0NiBNNjIgOTYgQzc0IDg0IDg2IDc2IDk2IDcyIE0xOTYgOTYgQzE4NCA4NCAxNzIgNzYgMTYyIDcyIiBmaWxsPSJub25lIiBzdHJva2U9IiNjYmQ1ZTEiIHN0cm9rZS13aWR0aD0iMi4yIiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9IjAuNTUiLz48IS0tIEdhdW50IERhcmsgRm9yZWxlZ3MgUGxhbnRlZCBGb3J3YXJkIC0tPjxnIHN0cm9rZT0iIzA5MGQxNCIgc3Ryb2tlLXdpZHRoPSIyLjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCI+PHBhdGggZD0iTTY2IDE0NiBDNjQgMTc2IDY4IDIwNiA2MiAyMzIgQzU2IDI0MCA2MCAyNDggNzYgMjQ4IEM5MCAyNDggOTQgMjQwIDg4IDIzMiBDODYgMjA4IDkyIDE4MiA5NiAxNTggWiIgZmlsbD0idXJsKCN1d0xlZykiLz48cGF0aCBkPSJNMTg4IDE0NiBDMTg4IDE3NiAxODQgMjA2IDE5MCAyMzAgQzE5NiAyMzggMTkyIDI0NiAxNzYgMjQ2IEMxNjIgMjQ2IDE1OCAyMzggMTY0IDIzMCBDMTY2IDIwNiAxNjAgMTgwIDE1NiAxNTggWiIgZmlsbD0idXJsKCN1d0xlZykiLz48cGF0aCBkPSJNNjggMjQ2IEw2OCAyMzggTTc2IDI0NyBMNzYgMjM5IE04MyAyNDYgTDgyIDIzOCIgc3Ryb2tlPSIjNjQ3NDhiIiBzdHJva2Utd2lkdGg9IjEuNSIvPjxwYXRoIGQ9Ik0xNjggMjQ1IEwxNjkgMjM3IE0xNzYgMjQ2IEwxNzYgMjM4IE0xODMgMjQ1IEwxODIgMjM3IiBzdHJva2U9IiM2NDc0OGIiIHN0cm9rZS13aWR0aD0iMS41Ii8+PC9nPjwhLS0gUG9pbnRlZCBXb2xmIEVhcnMgd2l0aCBHaG9zdGx5IFBhbGUgSW5uZXIgUmltIC0tPjxnIHN0cm9rZT0iIzA5MGQxNCIgc3Ryb2tlLXdpZHRoPSIyLjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPjxwYXRoIGQ9Ik04NCA5MCBDNzYgNjYgNzggNDQgODYgMzggQzk4IDQ0IDEwOCA2MiAxMTAgODIgWiIgZmlsbD0iIzI3MzI0MiIvPjxwYXRoIGQ9Ik04NyA4MiBDODMgNjYgODQgNTIgODggNDcgQzk2IDUyIDEwMiA2NCAxMDQgNzggWiIgZmlsbD0iIzY0NzQ4YiIgc3Ryb2tlPSJub25lIiBvcGFjaXR5PSIwLjcyIi8+PHBhdGggZD0iTTE3MiA5MCBDMTgwIDY2IDE3OCA0NCAxNzAgMzggQzE1OCA0NCAxNDggNjIgMTQ2IDgyIFoiIGZpbGw9IiMyNzMyNDIiLz48cGF0aCBkPSJNMTY5IDgyIEMxNzMgNjYgMTcyIDUyIDE2OCA0NyBDMTYwIDUyIDE1NCA2NCAxNTIgNzggWiIgZmlsbD0iIzY0NzQ4YiIgc3Ryb2tlPSJub25lIiBvcGFjaXR5PSIwLjcyIi8+PC9nPjwhLS0gT3JnYW5pYyBNZW5hY2luZyBXb2xmIEhlYWQgJiBSYWdnZWQgQ2hlZWsgRnVyIC0tPjxwYXRoIGQ9Ik04MCA4NiBDOTQgNjggMTE0IDY0IDEyOCA2NCBDMTQyIDY0IDE2MiA2OCAxNzYgODYgTDE5NCA5OCBMMTc4IDExMCBMMTkwIDEyNCBMMTcyIDEzNCBDMTY4IDE1MiAxNTYgMTY4IDE0NCAxNzYgTDEzOCAxNjggTDEyOCAxODIgTDExOCAxNjggTDExMiAxNzYgQzEwMCAxNjggODggMTUyIDg0IDEzNCBMNjYgMTI0IEw3OCAxMTAgTDYyIDk4IFoiIGZpbGw9InVybCgjdXdGYWNlKSIgc3Ryb2tlPSIjMDkwZDE0IiBzdHJva2Utd2lkdGg9IjIuOCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjwhLS0gRGVlcCBTaGFkb3dlZCBFeWUgU29ja2V0cyAmIEZ1cnJvd2VkIEJyb3cgLS0+PHBhdGggZD0iTTg0IDExNCBDOTYgMTA2IDExMiAxMTAgMTIyIDEyMiBDMTEwIDEyOCA5NCAxMjggODQgMTE0IFoiIGZpbGw9IiMwOTBkMTQiLz48cGF0aCBkPSJNMTcyIDExNCBDMTYwIDEwNiAxNDQgMTEwIDEzNCAxMjIgQzE0NiAxMjggMTYyIDEyOCAxNzIgMTE0IFoiIGZpbGw9IiMwOTBkMTQiLz48cGF0aCBkPSJNOTggOTggTDEyMiAxMTYgTTE1OCA5OCBMMTM0IDExNiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjMGYxNzJhIiBzdHJva2Utd2lkdGg9IjMuMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+PCEtLSBQaWVyY2luZyBDcmltc29uIEdsb3dpbmcgRXllcyAtLT48Y2lyY2xlIGN4PSIxMDEiIGN5PSIxMTgiIHI9IjIzIiBmaWxsPSJ1cmwoI3V3UmVkTCkiLz48Y2lyY2xlIGN4PSIxNTUiIGN5PSIxMTgiIHI9IjIzIiBmaWxsPSJ1cmwoI3V3UmVkUikiLz48ZWxsaXBzZSBjeD0iMTAxIiBjeT0iMTE4IiByeD0iNi42IiByeT0iNC42IiBmaWxsPSIjZmYxZTFlIi8+PGVsbGlwc2UgY3g9IjEwMSIgY3k9IjExOCIgcng9IjMuMiIgcnk9IjIuMiIgZmlsbD0iI2ZlY2FjYSIvPjxlbGxpcHNlIGN4PSIxNTUiIGN5PSIxMTgiIHJ4PSI2LjYiIHJ5PSI0LjYiIGZpbGw9IiNmZjFlMWUiLz48ZWxsaXBzZSBjeD0iMTU1IiBjeT0iMTE4IiByeD0iMy4yIiByeT0iMi4yIiBmaWxsPSIjZmVjYWNhIi8+PCEtLSBTbmFybGluZyBTbm91dCAmIERhcmsgTm9zZSAtLT48cGF0aCBkPSJNMTA4IDEzNCBDMTEyIDEyMiAxNDQgMTIyIDE0OCAxMzQgQzE1MCAxNDQgMTQyIDE1MiAxMjggMTUyIEMxMTQgMTUyIDEwNiAxNDQgMTA4IDEzNCBaIiBmaWxsPSIjNDc1NTY5IiBzdHJva2U9IiMwZjE3MmEiIHN0cm9rZS13aWR0aD0iMi4yIi8+PHBhdGggZD0iTTExNiAxMzggUTEyOCAxMzMgMTQwIDEzOCBRMTM4IDE0NyAxMjggMTQ5IFExMTggMTQ3IDExNiAxMzggWiIgZmlsbD0iIzA5MGQxNCIvPjxlbGxpcHNlIGN4PSIxMjYiIGN5PSIxMzkiIHJ4PSI0IiByeT0iMS40IiBmaWxsPSIjNjQ3NDhiIiBvcGFjaXR5PSIwLjU1Ii8+PCEtLSBTbmFybGluZyBGYW5nZWQgTWF3IC0tPjxwYXRoIGQ9Ik0xMTAgMTUwIEMxMTggMTU0IDEzOCAxNTQgMTQ2IDE1MCBDMTQ1IDE2OCAxMzkgMTc4IDEyOCAxODAgQzExNyAxNzggMTExIDE2OCAxMTAgMTUwIFoiIGZpbGw9IiMzYjBhMTIiIHN0cm9rZT0iIzA5MGQxNCIgc3Ryb2tlLXdpZHRoPSIyLjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48cGF0aCBkPSJNMTE4IDE2OCBRMTI4IDE2MCAxMzggMTY4IFExMzMgMTc2IDEyOCAxNzYgUTEyMyAxNzYgMTE4IDE2OCBaIiBmaWxsPSIjODgxMzM3Ii8+PGcgZmlsbD0iI2UyZThmMCIgc3Ryb2tlPSIjMGYxNzJhIiBzdHJva2Utd2lkdGg9IjEuMiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+PHBvbHlnb24gcG9pbnRzPSIxMTQsMTUyIDExNywxNjQgMTIxLDE1MyIvPjxwb2x5Z29uIHBvaW50cz0iMTQyLDE1MiAxMzksMTY0IDEzNSwxNTMiLz48cG9seWdvbiBwb2ludHM9IjExNiwxNzQgMTE5LDE2NCAxMjIsMTc0Ii8+PHBvbHlnb24gcG9pbnRzPSIxNDAsMTc0IDEzNywxNjQgMTM0LDE3NCIvPjwvZz48IS0tIENvbGQgU3dpcmxpbmcgR3JvdW5kIEZvZyAmIEZhaW50IEhhbGYtQnVyaWVkIFNrdWxscyAoNTIuanBnKSAtLT48ZWxsaXBzZSBjeD0iMTMwIiBjeT0iMjQwIiByeD0iMTEyIiByeT0iMTgiIGZpbGw9InVybCgjdXdHcm91bmRGb2cpIi8+PGcgb3BhY2l0eT0iMC4zNCI+PGVsbGlwc2UgY3g9IjIxMiIgY3k9IjI0MiIgcng9IjkiIHJ5PSI3IiBmaWxsPSIjOTRhM2I4Ii8+PGNpcmNsZSBjeD0iMjA5IiBjeT0iMjQyIiByPSIyIiBmaWxsPSIjMGYxNzJhIi8+PGNpcmNsZSBjeD0iMjE1IiBjeT0iMjQyIiByPSIyIiBmaWxsPSIjMGYxNzJhIi8+PGVsbGlwc2UgY3g9IjQyIiBjeT0iMjQwIiByeD0iNyIgcnk9IjUuNSIgZmlsbD0iIzk0YTNiOCIvPjxjaXJjbGUgY3g9IjQwIiBjeT0iMjQwIiByPSIxLjUiIGZpbGw9IiMwZjE3MmEiLz48Y2lyY2xlIGN4PSI0NCIgY3k9IjI0MCIgcj0iMS41IiBmaWxsPSIjMGYxNzJhIi8+PC9nPjwhLS0gRWVyaWUgR3JlZW4gJiBFbWJlciBXaWxsLW8nLXRoZS1XaXNwIFNwYXJrcyAtLT48Zz48Y2lyY2xlIGN4PSIzOCIgY3k9IjE5OCIgcj0iNSIgZmlsbD0iIzRhZGU4MCIgb3BhY2l0eT0iMC4zMCIvPjxjaXJjbGUgY3g9IjM4IiBjeT0iMTk4IiByPSIyLjIiIGZpbGw9IiM4NmVmYWMiLz48Y2lyY2xlIGN4PSIyMjIiIGN5PSIyMDIiIHI9IjUuNSIgZmlsbD0iIzRhZGU4MCIgb3BhY2l0eT0iMC4zMiIvPjxjaXJjbGUgY3g9IjIyMiIgY3k9IjIwMiIgcj0iMi40IiBmaWxsPSIjODZlZmFjIi8+PGNpcmNsZSBjeD0iMjM0IiBjeT0iMTkyIiByPSIxLjUiIGZpbGw9IiM0YWRlODAiIG9wYWNpdHk9IjAuOCIvPjxjaXJjbGUgY3g9IjMwIiBjeT0iMjI0IiByPSIxLjgiIGZpbGw9IiNmYjkyM2MiIG9wYWNpdHk9IjAuODIiLz48L2c+PC9zdmc+","ghosaxe":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj48ZGVmcz48cmFkaWFsR3JhZGllbnQgaWQ9ImdhTWlzdCIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIGN4PSIxMzYiIGN5PSIxMjYiIHI9IjEyNCI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iIzVlZWFkNCIgc3RvcC1vcGFjaXR5PSIwLjMyIi8+PHN0b3Agb2Zmc2V0PSI1NiUiIHN0b3AtY29sb3I9IiMwZjc2NmUiIHN0b3Atb3BhY2l0eT0iMC4xOCIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzA0MmYyZSIgc3RvcC1vcGFjaXR5PSIwIi8+PC9yYWRpYWxHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9ImdhU21va2VPdXRlciIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIHgxPSIxMzAiIHkxPSIxNiIgeDI9IjEzMCIgeTI9IjIzNiI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iIzk5ZjZlNCIgc3RvcC1vcGFjaXR5PSIwLjY4Ii8+PHN0b3Agb2Zmc2V0PSIzOCUiIHN0b3AtY29sb3I9IiM1ZWVhZDQiIHN0b3Atb3BhY2l0eT0iMC40OCIvPjxzdG9wIG9mZnNldD0iNzYlIiBzdG9wLWNvbG9yPSIjMTE1ZTU5IiBzdG9wLW9wYWNpdHk9IjAuMzYiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiMwNDJmMmUiIHN0b3Atb3BhY2l0eT0iMC4wNiIvPjwvbGluZWFyR3JhZGllbnQ+PGxpbmVhckdyYWRpZW50IGlkPSJnYVRvcnNvIiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSIgeDE9IjEzMCIgeTE9IjY4IiB4Mj0iMTMwIiB5Mj0iMjI2Ij48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjNDc1NTY5Ii8+PHN0b3Agb2Zmc2V0PSIzNCUiIHN0b3AtY29sb3I9IiMxZTI5M2IiLz48c3RvcCBvZmZzZXQ9IjcwJSIgc3RvcC1jb2xvcj0iIzBmMTcyYSIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzExNWU1OSIgc3RvcC1vcGFjaXR5PSIwLjE4Ii8+PC9saW5lYXJHcmFkaWVudD48cmFkaWFsR3JhZGllbnQgaWQ9ImdhSGVhZCIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIGN4PSIxMzIiIGN5PSI2NCIgcj0iMzYiPjxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiM0NzU1NjkiLz48c3RvcCBvZmZzZXQ9IjM4JSIgc3RvcC1jb2xvcj0iIzExMTgyNyIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzAzMDcxMiIvPjwvcmFkaWFsR3JhZGllbnQ+PHJhZGlhbEdyYWRpZW50IGlkPSJnYUV5ZUwiIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIiBjeD0iMTIyIiBjeT0iODQiIHI9IjE3Ij48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmVmMDhhIiBzdG9wLW9wYWNpdHk9IjAuOTYiLz48c3RvcCBvZmZzZXQ9IjQ1JSIgc3RvcC1jb2xvcj0iI2ZhY2MxNSIgc3RvcC1vcGFjaXR5PSIwLjU0Ii8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjY2E4YTA0IiBzdG9wLW9wYWNpdHk9IjAiLz48L3JhZGlhbEdyYWRpZW50PjxyYWRpYWxHcmFkaWVudCBpZD0iZ2FFeWVSIiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSIgY3g9IjE0NCIgY3k9Ijg0IiByPSIxNyI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2ZlZjA4YSIgc3RvcC1vcGFjaXR5PSIwLjk2Ii8+PHN0b3Agb2Zmc2V0PSI0NSUiIHN0b3AtY29sb3I9IiNmYWNjMTUiIHN0b3Atb3BhY2l0eT0iMC41NCIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2NhOGEwNCIgc3RvcC1vcGFjaXR5PSIwIi8+PC9yYWRpYWxHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9ImdhQmxhZGUiIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIiB4MT0iMTQiIHkxPSIyMDIiIHgyPSI2NiIgeTI9IjI1MCI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2UyZThmMCIvPjxzdG9wIG9mZnNldD0iNDUlIiBzdG9wLWNvbG9yPSIjNjQ3NDhiIi8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMWUyOTNiIi8+PC9saW5lYXJHcmFkaWVudD48L2RlZnM+PCEtLSBFZXJpZSBUZWFsIEVjdG9wbGFzbSBBdXJhIC0tPjxlbGxpcHNlIGN4PSIxMzYiIGN5PSIxMjYiIHJ4PSIxMTgiIHJ5PSIxMTQiIGZpbGw9InVybCgjZ2FNaXN0KSIvPjwhLS0gQmlsbG93aW5nIFBhbGUtVGVhbCBTbW9rZSBQbHVtZXMgUmlzaW5nICYgVHJhaWxpbmcgLS0+PHBhdGggZD0iTTk4IDYyIEMxMTIgMzQgMTQ2IDE4IDE4OCAxNiBDMTY4IDMyIDE2MiA0NiAxNzYgNTIgQzE5OCA0OCAyMTYgNjIgMjE4IDg4IEMyMzYgMTA2IDIzOCAxNDQgMjI2IDE3OCBDMjE4IDIwMiAyMDQgMjIwIDE4MiAyMjYgQzE1OCAyMzQgMTI2IDIzNCAxMDIgMjE4IEM3NiAyMTggNTQgMTk4IDUyIDE2NiBDNDggMTM0IDU0IDk2IDc2IDc2IEM4NCA2OCA5MiA2NCA5OCA2MiBaIiBmaWxsPSJ1cmwoI2dhU21va2VPdXRlcikiLz48cGF0aCBkPSJNMTM4IDQwIEMxNTggMjQgMTg2IDE4IDIwOCAyMiBDMTg4IDMwIDE3MiAzOCAxNTggNDggWiIgZmlsbD0iIzk5ZjZlNCIgb3BhY2l0eT0iMC41MiIvPjxwYXRoIGQ9Ik0xNzQgNjIgQzE5NiA1MiAyMTYgNTYgMjMwIDY4IEMyMTIgNjggMTk2IDc0IDE4NCA4MiBaIiBmaWxsPSIjNWVlYWQ0IiBvcGFjaXR5PSIwLjM4Ii8+PCEtLSBIdWxraW5nIE11c2N1bGFyIERhcmstU2xhdGUgUGhhbnRvbSBUb3JzbyAmIEFybXMgRGlzc29sdmluZyBCZWxvdyAtLT48cGF0aCBkPSJNMTA0IDgyIEM4MiA4OCA2NCAxMDYgNjQgMTM0IEM2NCAxNjIgNzIgMTg4IDgwIDIwNiBDODYgMjE2IDEwMCAyMTIgMTAyIDE5OCBDMTA0IDE4MCAxMDAgMTYwIDEwMiAxNDQgQzExMiAxNjYgMTIyIDE5NCAxMjQgMjE4IEMxMzggMjI2IDE2NCAyMjYgMTc4IDIxMiBDMTg2IDE5NiAxODYgMTcwIDE4NCAxNDggQzE5MiAxNjggMTk4IDE5MiAyMDggMjEwIEMyMTYgMjE2IDIyNiAyMDggMjI0IDE5MiBDMjIyIDE2NCAyMTggMTI0IDIwMiA5OCBDMTkwIDgyIDE3MiA3NiAxNTQgNzggWiIgZmlsbD0idXJsKCNnYVRvcnNvKSIgc3Ryb2tlPSIjMGYxNzJhIiBzdHJva2Utd2lkdGg9IjIuMiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjwhLS0gTXVzY3VsYXIgQ2hlc3QgJiBTaG91bGRlciBDb250b3VycyAtLT48cGF0aCBkPSJNODggMTE4IEMxMDQgMTM0IDEzMCAxNDAgMTU2IDEzNCBDMTcwIDEzMCAxODIgMTIyIDE5MCAxMTIiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzA5MGQxNCIgc3Ryb2tlLXdpZHRoPSI0IiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9IjAuNzIiLz48cGF0aCBkPSJNODIgMTA4IEM5NiA5OCAxMTQgOTYgMTI2IDEwNCBNMTg2IDEwNiBDMTc0IDk2IDE1OCA5NiAxNDYgMTA0IiBmaWxsPSJub25lIiBzdHJva2U9IiM2NDc0OGIiIHN0cm9rZS13aWR0aD0iMi40IiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9IjAuNDgiLz48IS0tIExheWVyZWQgU3dpcmxpbmcgRWN0b3BsYXNtaWMgU21va2UgUmliYm9ucyBXcmFwcGluZyBUb3JzbyAtLT48cGF0aCBkPSJNNjQgMTMyIEM4NCAxNDggMTEyIDE1OCAxNDggMTU2IEMxMjIgMTY2IDkwIDE2NCA2NiAxNDggWiIgZmlsbD0iIzVlZWFkNCIgb3BhY2l0eT0iMC4yNCIvPjxwYXRoIGQ9Ik05OCAxNzYgQzEyNiAxNjYgMTU4IDE3MCAxODggMTg2IEMxNjYgMjAwIDEyOCAyMDQgMTAyIDE5NCBaIiBmaWxsPSIjOTlmNmU0IiBvcGFjaXR5PSIwLjI2Ii8+PHBhdGggZD0iTTE4OCAxMzYgQzIwNCAxNDggMjE0IDE2NiAyMjAgMTg2IEMyMDYgMTc2IDE5NiAxNjAgMTg4IDEzNiBaIiBmaWxsPSIjNWVlYWQ0IiBvcGFjaXR5PSIwLjI0Ii8+PCEtLSBTbW9vdGggUGl0Y2gtQmxhY2sgRmFjZWxlc3MgT3ZhbCBIZWFkIC0tPjxwYXRoIGQ9Ik0xMDggNzggQzEwOCA1NCAxMjAgNDIgMTM0IDQyIEMxNDggNDIgMTYwIDU0IDE2MCA3OCBDMTYwIDEwMCAxNDggMTE0IDEzNCAxMTQgQzEyMCAxMTQgMTA4IDEwMCAxMDggNzggWiIgZmlsbD0idXJsKCNnYUhlYWQpIiBzdHJva2U9IiM5OWY2ZTQiIHN0cm9rZS13aWR0aD0iMS4yIiBzdHJva2Utb3BhY2l0eT0iMC40MCIvPjwhLS0gVHdvIEludGVuc2VseSBHbG93aW5nIEdvbGRlbi1ZZWxsb3cgRXllcyBTdGFyaW5nIGZyb20gdGhlIFZvaWQgLS0+PGNpcmNsZSBjeD0iMTIyIiBjeT0iODQiIHI9IjE2IiBmaWxsPSJ1cmwoI2dhRXllTCkiLz48Y2lyY2xlIGN4PSIxNDQiIGN5PSI4NCIgcj0iMTYiIGZpbGw9InVybCgjZ2FFeWVSKSIvPjxjaXJjbGUgY3g9IjEyMiIgY3k9Ijg0IiByPSI1IiBmaWxsPSIjZmVmMDhhIi8+PGNpcmNsZSBjeD0iMTIyIiBjeT0iODQiIHI9IjIuNiIgZmlsbD0iI2ZmZmZmZiIvPjxjaXJjbGUgY3g9IjE0NCIgY3k9Ijg0IiByPSI1IiBmaWxsPSIjZmVmMDhhIi8+PGNpcmNsZSBjeD0iMTQ0IiBjeT0iODQiIHI9IjIuNiIgZmlsbD0iI2ZmZmZmZiIvPjwhLS0gSGVhdnkgQ2hpcHBlZCBXb29kY3V0dGVyJ3MgRXhlY3V0aW9uZXIgQXhlIChVbm1pc3Rha2FibGUgQ3VydmVkIEJsYWRlKSAtLT48ZyBzdHJva2U9IiMwOTBkMTQiIHN0cm9rZS13aWR0aD0iMi40IiBzdHJva2UtbGluZWpvaW49InJvdW5kIiBzdHJva2UtbGluZWNhcD0icm91bmQiPjwhLS0gQ3VydmVkIERhcmsgV29vZGVuIEhhZnQgLS0+PHBhdGggZD0iTTEwNiAxODQgQzg0IDE5NiA2MCAyMDggMzIgMjE4IEwzNiAyMjggQzY0IDIxNiA4OCAyMDQgMTEyIDE5NCBaIiBmaWxsPSIjNWMzNjI0Ii8+PCEtLSBGbGF0IEJhY2sgUG9sbCBvZiBBeGUgSGVhZCAtLT48cG9seWdvbiBwb2ludHM9IjM0LDIwNiA1MCwyMTQgNDQsMjI0IDI4LDIxNiIgZmlsbD0iIzMzNDE1NSIvPjwhLS0gU3dlZXBpbmcgQnJvYWQgQ3VydmVkIFN0ZWVsIEF4ZSBCbGFkZSB3aXRoIEJhdHRsZSBOb3RjaCAtLT48cGF0aCBkPSJNNDQgMjE4IEw2NiAyMjggQzU4IDI0MiA0MCAyNTAgMTggMjQ4IEMxNiAyNDAgMjAgMjMyIDI2IDIyNiBMMzIgMjMyIEwzNiAyMjIgWiIgZmlsbD0idXJsKCNnYUJsYWRlKSIvPjwhLS0gR2xlYW1pbmcgTW9vbmxpZ2h0IEN1dHRpbmcgRWRnZSAtLT48cGF0aCBkPSJNMjAgMjQ2IEMzOCAyNDcgNTQgMjQwIDYzIDIyOSIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZjhmYWZjIiBzdHJva2Utd2lkdGg9IjIuMiIvPjwvZz48IS0tIFNwZWN0cmFsIEdyaXBwaW5nIEhhbmQgT3ZlciBBeGUgSGFuZGxlIC0tPjxwYXRoIGQ9Ik04NCAxODYgQzk0IDE4MCAxMDYgMTgyIDExMCAxOTIgQzExMiAyMDIgMTAyIDIxMCA5MiAyMDggQzg0IDIwNiA4MCAxOTQgODQgMTg2IFoiIGZpbGw9IiMxZTI5M2IiIHN0cm9rZT0iIzA5MGQxNCIgc3Ryb2tlLXdpZHRoPSIyLjIiLz48IS0tIEVlcmllIE1pbnQtR3JlZW4gV2lzcHMgJiBGYWludCBFbWJlciBTcGVja3MgLS0+PGc+PGNpcmNsZSBjeD0iODgiIGN5PSIyMzgiIHI9IjcuNSIgZmlsbD0iIzRhZGU4MCIgb3BhY2l0eT0iMC4zMCIvPjxjaXJjbGUgY3g9Ijg4IiBjeT0iMjM4IiByPSIzLjIiIGZpbGw9IiNhN2YzZDAiLz48Y2lyY2xlIGN4PSIyMjIiIGN5PSIyMTgiIHI9IjguNSIgZmlsbD0iIzVlZWFkNCIgb3BhY2l0eT0iMC4zMiIvPjxjaXJjbGUgY3g9IjIyMiIgY3k9IjIxOCIgcj0iMy40IiBmaWxsPSIjY2NmYmYxIi8+PGNpcmNsZSBjeD0iMTgyIiBjeT0iMTkyIiByPSIyLjYiIGZpbGw9IiNmYjkyM2MiIG9wYWNpdHk9IjAuNjUiLz48L2c+PC9zdmc+","petarn":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj48ZGVmcz48cmFkaWFsR3JhZGllbnQgaWQ9InB0SGFsbyIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIGN4PSIxMzAiIGN5PSI5NCIgcj0iOTgiPjxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmZmZmYiIHN0b3Atb3BhY2l0eT0iMC41OCIvPjxzdG9wIG9mZnNldD0iNDYlIiBzdG9wLWNvbG9yPSIjYmFlNmZkIiBzdG9wLW9wYWNpdHk9IjAuMjQiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiMwZjE3MmEiIHN0b3Atb3BhY2l0eT0iMCIvPjwvcmFkaWFsR3JhZGllbnQ+PGxpbmVhckdyYWRpZW50IGlkPSJwdFZlaWwiIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIiB4MT0iMTMwIiB5MT0iMjIiIHgyPSIxMzAiIHkyPSIyMTUiPjxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmZmZmYiIHN0b3Atb3BhY2l0eT0iMC44NiIvPjxzdG9wIG9mZnNldD0iNTUlIiBzdG9wLWNvbG9yPSIjZTJlOGYwIiBzdG9wLW9wYWNpdHk9IjAuNDgiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNjYmQ1ZTEiIHN0b3Atb3BhY2l0eT0iMC4wNiIvPjwvbGluZWFyR3JhZGllbnQ+PGxpbmVhckdyYWRpZW50IGlkPSJwdEdvd24iIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIiB4MT0iMTMwIiB5MT0iODYiIHgyPSIxMzAiIHkyPSIyMzQiPjxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmZmZmYiLz48c3RvcCBvZmZzZXQ9IjQ4JSIgc3RvcC1jb2xvcj0iI2YxZjVmOSIvPjxzdG9wIG9mZnNldD0iODIlIiBzdG9wLWNvbG9yPSIjY2JkNWUxIiBzdG9wLW9wYWNpdHk9IjAuODgiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiM5NGEzYjgiIHN0b3Atb3BhY2l0eT0iMC4xNiIvPjwvbGluZWFyR3JhZGllbnQ+PHJhZGlhbEdyYWRpZW50IGlkPSJwdEZhY2UiIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIiBjeD0iMTMwIiBjeT0iNjQiIHI9IjI2Ij48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmZmZmIi8+PHN0b3Agb2Zmc2V0PSI2NiUiIHN0b3AtY29sb3I9IiNlMmU4ZjAiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNjYmQ1ZTEiLz48L3JhZGlhbEdyYWRpZW50PjxsaW5lYXJHcmFkaWVudCBpZD0icHRXYXRlciIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIHgxPSIxMzAiIHkxPSIyMTQiIHgyPSIxMzAiIHkyPSIyNTQiPjxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiMzMzQxNTUiIHN0b3Atb3BhY2l0eT0iMC41OCIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzBmMTcyYSIgc3RvcC1vcGFjaXR5PSIwLjEwIi8+PC9saW5lYXJHcmFkaWVudD48L2RlZnM+PCEtLSBTb2Z0IEVlcmllIE1vb25saWdodCBIYWxvIC0tPjxlbGxpcHNlIGN4PSIxMzAiIGN5PSI5NCIgcng9Ijk0IiByeT0iOTIiIGZpbGw9InVybCgjcHRIYWxvKSIvPjwhLS0gRGFyayBNaXN0eSBXYXRlciBTdXJmYWNlIGF0IEJhc2UgLS0+PGVsbGlwc2UgY3g9IjEzMCIgY3k9IjIzNiIgcng9IjExMCIgcnk9IjE4IiBmaWxsPSJ1cmwoI3B0V2F0ZXIpIi8+PHBhdGggZD0iTTU2IDIzNiBRMTMwIDI0MiAyMDQgMjM2IE04MiAyNDQgUTEzMCAyNDggMTc4IDI0NCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjOTRhM2I4IiBzdHJva2Utd2lkdGg9IjEuMiIgb3BhY2l0eT0iMC40MiIvPjwhLS0gRmFpbnQgQ3JpbXNvbiBSb3NlIFJlZmxlY3Rpb25zIG9uIFdhdGVyIC0tPjxlbGxpcHNlIGN4PSI1OCIgY3k9IjI0MCIgcng9IjgiIHJ5PSIyLjIiIGZpbGw9IiNiZTEyM2MiIG9wYWNpdHk9IjAuMzUiLz48ZWxsaXBzZSBjeD0iMjA2IiBjeT0iMjM4IiByeD0iOSIgcnk9IjIuMiIgZmlsbD0iI2JlMTIzYyIgb3BhY2l0eT0iMC4zNSIvPjwhLS0gT3V0ZXIgU2hlZXIgVGF0dGVyZWQgQnJpZGFsIFZlaWwgLS0+PHBhdGggZD0iTTEzMCAyNCBDMTAwIDI0IDg0IDQ4IDc2IDg2IEM2NCAxMjggNDggMTY0IDM4IDE5OCBDNTIgMTkyIDYwIDE4MiA2OCAxNzIgTDY0IDIwNCBDNzYgMTkyIDg0IDE4MCA5MiAxNjggTDE2OCAxNjggQzE3NiAxODAgMTg0IDE5MiAxOTYgMjA0IEwxOTIgMTcyIEMyMDAgMTgyIDIwOCAxOTIgMjIyIDE5OCBDMjEyIDE2NCAxOTYgMTI4IDE4NCA4NiBDMTc2IDQ4IDE2MCAyNCAxMzAgMjQgWiIgZmlsbD0idXJsKCNwdFZlaWwpIiBzdHJva2U9IiNlMmU4ZjAiIHN0cm9rZS13aWR0aD0iMS4yIiBzdHJva2Utb3BhY2l0eT0iMC41OCIvPjwhLS0gRmxvd2luZyBUYXR0ZXJlZCBXaGl0ZSBHaG9zdCBHb3duIC0tPjxwYXRoIGQ9Ik0xMDggOTQgQzExOCA5MCAxNDIgOTAgMTUyIDk0IEwxNjYgMTMwIEMxODAgMTYyIDE5MiAxOTQgMTk4IDIyMCBDMTg0IDIwOCAxNzYgMTk2IDE2OCAxODQgQzE2NiAyMDIgMTYwIDIxOCAxNTIgMjMyIEMxNDYgMjE2IDE0MiAyMDIgMTM2IDE5MiBDMTMyIDIxMCAxMjYgMjI2IDExOCAyMzggQzExNCAyMjAgMTEwIDIwNiAxMDYgMTk0IEM5OCAyMDggOTAgMjIwIDc4IDIyOCBDODIgMjA2IDg2IDE4OCA4OCAxNzQgQzc4IDE5MCA2OCAyMDQgNTggMjE0IEM2OCAxODQgODAgMTU2IDk0IDEzMCBaIiBmaWxsPSJ1cmwoI3B0R293bikiIHN0cm9rZT0iIzk0YTNiOCIgc3Ryb2tlLXdpZHRoPSIxLjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48cGF0aCBkPSJNMTA4IDEyNCBRMTMwIDEzMCAxNTIgMTI0IiBmaWxsPSJub25lIiBzdHJva2U9IiM5NGEzYjgiIHN0cm9rZS13aWR0aD0iMiIgb3BhY2l0eT0iMC42OCIvPjxwYXRoIGQ9Ik0xMTQgMTI4IEMxMDggMTU2IDEwMiAxODQgOTYgMjA0IE0xMzAgMTMwIEMxMzAgMTYyIDEyOCAxOTIgMTI0IDIxOCBNMTQ2IDEyOCBDMTUyIDE1NiAxNTggMTgyIDE2NCAyMDAiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2NiZDVlMSIgc3Ryb2tlLXdpZHRoPSIxLjgiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC44MCIvPjwhLS0gVHJhbnNsdWNlbnQgUmVhY2hpbmcgU3BlY3RyYWwgQXJtcyAmIERlbGljYXRlIEhhbmRzIC0tPjxnIGZpbGw9IiNmOGZhZmMiIHN0cm9rZT0iIzk0YTNiOCIgc3Ryb2tlLXdpZHRoPSIxLjUiIHN0cm9rZS1saW5lam9pbj0icm91bmQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCI+PHBhdGggZD0iTTEwMiAxMDQgQzkwIDExNiA4MCAxMjYgNzAgMTMwIEw1OCAxMjIgTDY2IDEzMiBMNTQgMTMyIEw2NiAxMzYgTDU4IDE0NCBMNzAgMTQwIEw2OCAxNTAgTDc4IDE0MCBDODggMTM2IDk4IDEyOCAxMDYgMTIyIFoiIG9wYWNpdHk9IjAuOTQiLz48cGF0aCBkPSJNMTU4IDEwNCBDMTcwIDExNiAxODAgMTI4IDE5MCAxMzYgTDE5OCAxNDggTDE4NiAxNDQgTDE5MCAxNTQgTDE4MCAxNDggTDE3NCAxNTYgTDE3MiAxNDIgQzE2NCAxMzQgMTU2IDEyNiAxNTIgMTE4IFoiIG9wYWNpdHk9IjAuOTQiLz48L2c+PCEtLSBOZWNrICYgUGFsZSBQb3JjZWxhaW4gR2hvc3QgSGVhZCAoQmxhbmssIE1vdXRobGVzcyAmIE5vc2VsZXNzKSAtLT48cGF0aCBkPSJNMTIzIDg0IEwxMzcgODQgTDEzNiA5NiBMMTI0IDk2IFoiIGZpbGw9IiNjYmQ1ZTEiLz48ZWxsaXBzZSBjeD0iMTMwIiBjeT0iNjQiIHJ4PSIyMiIgcnk9IjIzIiBmaWxsPSJ1cmwoI3B0RmFjZSkiIHN0cm9rZT0iI2NiZDVlMSIgc3Ryb2tlLXdpZHRoPSIxLjQiLz48IS0tIEhvbGxvdyBHbG93aW5nIEljeS1XaGl0ZSBUZWFyZHJvcCBFeWVzIChObyBOb3NlLCBObyBNb3V0aCkgLS0+PGVsbGlwc2UgY3g9IjExOSIgY3k9IjY0IiByeD0iNS4yIiByeT0iOC40IiBmaWxsPSIjY2JkNWUxIiB0cmFuc2Zvcm09InJvdGF0ZSgxMCAxMTkgNjQpIi8+PGVsbGlwc2UgY3g9IjExOSIgY3k9IjY0IiByeD0iMy40IiByeT0iNi4yIiBmaWxsPSIjZmZmZmZmIiB0cmFuc2Zvcm09InJvdGF0ZSgxMCAxMTkgNjQpIi8+PGVsbGlwc2UgY3g9IjE0MSIgY3k9IjY0IiByeD0iNS4yIiByeT0iOC40IiBmaWxsPSIjY2JkNWUxIiB0cmFuc2Zvcm09InJvdGF0ZSgtMTAgMTQxIDY0KSIvPjxlbGxpcHNlIGN4PSIxNDEiIGN5PSI2NCIgcng9IjMuNCIgcnk9IjYuMiIgZmlsbD0iI2ZmZmZmZiIgdHJhbnNmb3JtPSJyb3RhdGUoLTEwIDE0MSA2NCkiLz48IS0tIFBhcnRlZCBGbG93aW5nIFdoaXRlIEhhaXIgJiBEZWxpY2F0ZSBFdGhlcmVhbCBTdHJhbmRzIC0tPjxwYXRoIGQ9Ik0xMzAgMjggQzExMCAyOCA5NiA0NCA5MCA3NCBDODYgOTggODQgMTI2IDc4IDE1NCBDODggMTM0IDk0IDEwOCAxMDAgODQgQzEwNCA2NiAxMTQgNTIgMTMwIDQ2IEMxNDYgNTIgMTU2IDY2IDE2MCA4NCBDMTY2IDEwOCAxNzIgMTM0IDE4MiAxNTQgQzE3NiAxMjYgMTc0IDk4IDE3MCA3NCBDMTY0IDQ0IDE1MCAyOCAxMzAgMjggWiIgZmlsbD0iI2ZmZmZmZiIgb3BhY2l0eT0iMC45MCIgc3Ryb2tlPSIjY2JkNWUxIiBzdHJva2Utd2lkdGg9IjEuMiIvPjxwYXRoIGQ9Ik0xMzAgNDIgQzEyNCA1MiAxMTggNjAgMTEyIDY0IEMxMTggNTQgMTI0IDQ2IDEzMCA0MiBaIE0xMzAgNDIgQzEzNiA1MiAxNDIgNjAgMTQ4IDY0IEMxNDIgNTQgMTM2IDQ2IDEzMCA0MiBaIiBmaWxsPSIjZjFmNWY5Ii8+PHBhdGggZD0iTTEwNCA3MiBDMTAyIDkyIDk4IDExMiA5NCAxMzAgTTE1NiA3MiBDMTU4IDkyIDE2MiAxMTIgMTY2IDEzMCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmZmZmZmIiBzdHJva2Utd2lkdGg9IjEuNCIgb3BhY2l0eT0iMC43MiIvPjwhLS0gTHVzaCBEYXJrIENyaW1zb24gUm9zZXMgd2l0aCBTcGlyYWwgUGV0YWwgRGV0YWlscyAmIERyaWZ0aW5nIFBldGFscyAtLT48Zz48ZWxsaXBzZSBjeD0iNDgiIGN5PSIyMzIiIHJ4PSIxMCIgcnk9IjQuNSIgZmlsbD0iIzE0NTMyZCIgdHJhbnNmb3JtPSJyb3RhdGUoLTI0IDQ4IDIzMikiLz48ZWxsaXBzZSBjeD0iNzYiIGN5PSIyMzYiIHJ4PSI5IiByeT0iNCIgZmlsbD0iIzE2NjUzNCIgdHJhbnNmb3JtPSJyb3RhdGUoMTggNzYgMjM2KSIvPjxlbGxpcHNlIGN4PSIxODYiIGN5PSIyMzYiIHJ4PSI5IiByeT0iNCIgZmlsbD0iIzE2NjUzNCIgdHJhbnNmb3JtPSJyb3RhdGUoLTE4IDE4NiAyMzYpIi8+PGVsbGlwc2UgY3g9IjIxMiIgY3k9IjIzMCIgcng9IjEwIiByeT0iNC41IiBmaWxsPSIjMTQ1MzJkIiB0cmFuc2Zvcm09InJvdGF0ZSgyNCAyMTIgMjMwKSIvPjwhLS0gUm9zZSAxIChMZWZ0IExhcmdlKSAtLT48Y2lyY2xlIGN4PSI1OCIgY3k9IjIyNiIgcj0iMTAuNSIgZmlsbD0iIzg4MTMzNyIgc3Ryb2tlPSIjNGMwNTE5IiBzdHJva2Utd2lkdGg9IjEuNCIvPjxjaXJjbGUgY3g9IjU3IiBjeT0iMjI1IiByPSI2LjgiIGZpbGw9IiNiZTEyM2MiLz48cGF0aCBkPSJNNTQgMjI1IFE1NyAyMjEgNjAgMjI1IFE1NyAyMjggNTUgMjI1IiBmaWxsPSJub25lIiBzdHJva2U9IiNmZGE0YWYiIHN0cm9rZS13aWR0aD0iMS4yIiBzdHJva2UtbGluZWNhcD0icm91bmQiLz48IS0tIFJvc2UgMiAoTGVmdCBTbWFsbCkgLS0+PGNpcmNsZSBjeD0iNzYiIGN5PSIyMzQiIHI9IjcuMiIgZmlsbD0iIzlmMTIzOSIgc3Ryb2tlPSIjNGMwNTE5IiBzdHJva2Utd2lkdGg9IjEuMiIvPjxjaXJjbGUgY3g9Ijc1LjUiIGN5PSIyMzMuNSIgcj0iNCIgZmlsbD0iI2UxMWQ0OCIvPjxjaXJjbGUgY3g9Ijc1IiBjeT0iMjMzIiByPSIxLjYiIGZpbGw9IiNmZGE0YWYiLz48IS0tIFJvc2UgMyAoQ2VudGVyIEZsb2F0aW5nIG9uIFdhdGVyKSAtLT48Y2lyY2xlIGN4PSIxMDYiIGN5PSIyNDAiIHI9IjYuOCIgZmlsbD0iIzg4MTMzNyIgc3Ryb2tlPSIjNGMwNTE5IiBzdHJva2Utd2lkdGg9IjEuMiIvPjxjaXJjbGUgY3g9IjEwNiIgY3k9IjIzOSIgcj0iMy42IiBmaWxsPSIjZTExZDQ4Ii8+PCEtLSBSb3NlIDQgKFJpZ2h0IE1lZGl1bSkgLS0+PGNpcmNsZSBjeD0iMTg2IiBjeT0iMjM0IiByPSI4LjIiIGZpbGw9IiM5ZjEyMzkiIHN0cm9rZT0iIzRjMDUxOSIgc3Ryb2tlLXdpZHRoPSIxLjIiLz48Y2lyY2xlIGN4PSIxODUiIGN5PSIyMzMiIHI9IjQuOCIgZmlsbD0iI2UxMWQ0OCIvPjxwYXRoIGQ9Ik0xODMgMjMzIFExODUgMjMwIDE4NyAyMzMiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2ZkYTRhZiIgc3Ryb2tlLXdpZHRoPSIxLjEiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjwhLS0gUm9zZSA1IChGYXIgUmlnaHQgTGFyZ2UpIC0tPjxjaXJjbGUgY3g9IjIwNiIgY3k9IjIyNCIgcj0iMTEiIGZpbGw9IiM4ODEzMzciIHN0cm9rZT0iIzRjMDUxOSIgc3Ryb2tlLXdpZHRoPSIxLjQiLz48Y2lyY2xlIGN4PSIyMDUiIGN5PSIyMjMiIHI9IjciIGZpbGw9IiNiZTEyM2MiLz48cGF0aCBkPSJNMjAyIDIyMyBRMjA1IDIxOSAyMDggMjIzIFEyMDUgMjI2IDIwMyAyMjMiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2ZkYTRhZiIgc3Ryb2tlLXdpZHRoPSIxLjIiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjwhLS0gRHJpZnRpbmcgQ3JpbXNvbiBQZXRhbHMgLS0+PGVsbGlwc2UgY3g9IjE0NCIgY3k9IjI0NCIgcng9IjQuNSIgcnk9IjIuMiIgZmlsbD0iI2JlMTIzYyIgdHJhbnNmb3JtPSJyb3RhdGUoLTEyIDE0NCAyNDQpIi8+PGVsbGlwc2UgY3g9IjE2NCIgY3k9IjI0MCIgcng9IjMuNSIgcnk9IjEuOCIgZmlsbD0iI2UxMWQ0OCIgdHJhbnNmb3JtPSJyb3RhdGUoMjAgMTY0IDI0MCkiLz48ZWxsaXBzZSBjeD0iMzgiIGN5PSIyMTIiIHJ4PSIzLjUiIHJ5PSIyIiBmaWxsPSIjYmUxMjNjIiB0cmFuc2Zvcm09InJvdGF0ZSgtMzUgMzggMjEyKSIvPjwvZz48L3N2Zz4=","ruinedknight":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj48ZGVmcz48cmFkaWFsR3JhZGllbnQgaWQ9InJrU291bEF1cmEiIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIiBjeD0iMTQyIiBjeT0iMTEyIiByPSIxMTIiPjxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiMzOGJkZjgiIHN0b3Atb3BhY2l0eT0iMC41MiIvPjxzdG9wIG9mZnNldD0iNTAlIiBzdG9wLWNvbG9yPSIjMDI4NGM3IiBzdG9wLW9wYWNpdHk9IjAuMjIiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiMwZjE3MmEiIHN0b3Atb3BhY2l0eT0iMCIvPjwvcmFkaWFsR3JhZGllbnQ+PHJhZGlhbEdyYWRpZW50IGlkPSJya1RpcEZpcmUiIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIiBjeD0iNjIiIGN5PSIyMzYiIHI9IjM2Ij48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZTBmMmZlIiBzdG9wLW9wYWNpdHk9IjAuOTYiLz48c3RvcCBvZmZzZXQ9IjQyJSIgc3RvcC1jb2xvcj0iIzM4YmRmOCIgc3RvcC1vcGFjaXR5PSIwLjY4Ii8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMDI4NGM3IiBzdG9wLW9wYWNpdHk9IjAiLz48L3JhZGlhbEdyYWRpZW50PjxsaW5lYXJHcmFkaWVudCBpZD0icmtBcm1vciIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIHgxPSI5NiIgeTE9IjY4IiB4Mj0iMjEyIiB5Mj0iMjM2Ij48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjYTg2NDNlIi8+PHN0b3Agb2Zmc2V0PSIzMCUiIHN0b3AtY29sb3I9IiM3MzQxMjgiLz48c3RvcCBvZmZzZXQ9IjY4JSIgc3RvcC1jb2xvcj0iIzNmMjYxYiIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzFjMTkxNyIvPjwvbGluZWFyR3JhZGllbnQ+PGxpbmVhckdyYWRpZW50IGlkPSJya0FybW9yRGFyayIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIHgxPSIxMTUiIHkxPSIxMjAiIHgyPSIxOTUiIHkyPSIyNDYiPjxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiM1YzM4MjYiLz48c3RvcCBvZmZzZXQ9IjUwJSIgc3RvcC1jb2xvcj0iIzJlMWQxNiIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzE3MTQxMiIvPjwvbGluZWFyR3JhZGllbnQ+PGxpbmVhckdyYWRpZW50IGlkPSJya0hlbG0iIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIiB4MT0iMTQyIiB5MT0iNDAiIHgyPSIxNDIiIHkyPSI4NiI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2E4NjQzZSIvPjxzdG9wIG9mZnNldD0iNTUlIiBzdG9wLWNvbG9yPSIjNTczNTI0Ii8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMjkyNTI0Ii8+PC9saW5lYXJHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9InJrU3dvcmQiIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIiB4MT0iNjgiIHkxPSI5MiIgeDI9IjY4IiB5Mj0iMjQ0Ij48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjNTc1MzRlIi8+PHN0b3Agb2Zmc2V0PSI0MiUiIHN0b3AtY29sb3I9IiM3ODUxM2EiLz48c3RvcCBvZmZzZXQ9Ijc0JSIgc3RvcC1jb2xvcj0iIzM4YmRmOCIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2UwZjJmZSIvPjwvbGluZWFyR3JhZGllbnQ+PC9kZWZzPjwhLS0gQ3lhbiBTcGVjdHJhbCBCb3NzIEF1cmEgLS0+PGVsbGlwc2UgY3g9IjE0MiIgY3k9IjExMiIgcng9IjExMCIgcnk9IjEwNiIgZmlsbD0idXJsKCNya1NvdWxBdXJhKSIvPjwhLS0gR3JvdW5kIFNoYWRvdyAtLT48ZWxsaXBzZSBjeD0iMTM2IiBjeT0iMjQ4IiByeD0iOTgiIHJ5PSIxMSIgZmlsbD0iIzA5MGQxNCIgb3BhY2l0eT0iMC42MCIvPjwhLS0gQmxhemluZyBDeWFuIFNvdWwtRmlyZSBGbGFtZXMgRXJ1cHRpbmcgZnJvbSBIb2xsb3cgQ29sbGFyICYgQXJtb3IgU2VhbXMgLS0+PHBhdGggZD0iTTEwOCA5OCBDMTAyIDc2IDExNiA1OCAxMzAgNTYgQzEzNCA0OCAxNDIgNDQgMTUwIDU0IEMxNjYgNTQgMTgyIDcwIDE3OCA5NiBDMTkyIDExNCAxOTYgMTQ0IDE4MiAxNjQgTDEwNCAxNjQgQzkwIDE0NCA5NCAxMTQgMTA4IDk4IFoiIGZpbGw9IiMzOGJkZjgiIG9wYWNpdHk9IjAuNzIiLz48cGF0aCBkPSJNMTIyIDk2IEMxMjIgNzYgMTMwIDYyIDE0MiA2MCBDMTU2IDYyIDE2NCA3NiAxNjIgOTYgWiIgZmlsbD0iI2UwZjJmZSIgb3BhY2l0eT0iMC45NCIvPjwhLS0gV2lkZSBDb21tYW5kaW5nIEFybW9yZWQgTGVncyAmIEhlYXZ5IEdyZWF2ZXMgLS0+PGcgc3Ryb2tlPSIjMTQwZDBhIiBzdHJva2Utd2lkdGg9IjIuOCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+PHBhdGggZD0iTTEwOCAxNjQgTDgyIDIxNCBMNzQgMjQ2IEwxMDQgMjQ2IEwxMTggMjEyIEwxMzQgMTc2IFoiIGZpbGw9InVybCgjcmtBcm1vckRhcmspIi8+PHBvbHlnb24gcG9pbnRzPSI5NCwxOTYgMTE2LDE5MiAxMTQsMjEyIDkwLDIxNCIgZmlsbD0idXJsKCNya0FybW9yKSIvPjxwYXRoIGQ9Ik0xNzQgMTY0IEwyMDAgMjE0IEwyMDggMjQ2IEwxNzggMjQ2IEwxNjYgMjEyIEwxNTAgMTc2IFoiIGZpbGw9InVybCgjcmtBcm1vckRhcmspIi8+PHBvbHlnb24gcG9pbnRzPSIxNjgsMTkyIDE5MCwxOTYgMTk0LDIxNCAxNzAsMjEyIiBmaWxsPSJ1cmwoI3JrQXJtb3IpIi8+PC9nPjwhLS0gTWFzc2l2ZSBDcmFja2VkIFJ1c3RlZCBDaGVzdHBsYXRlICYgTGF5ZXJlZCBXYWlzdCBGYXVsZHMgLS0+PGcgc3Ryb2tlPSIjMTQwZDBhIiBzdHJva2Utd2lkdGg9IjIuOCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+PHBhdGggZD0iTTEwNCA5NCBDMTE4IDgyIDE2NiA4MiAxODAgOTQgTDE5MCAxMzIgTDE3NCAxNjggTDE0MiAxODIgTDExMCAxNjggTDk0IDEzMiBaIiBmaWxsPSJ1cmwoI3JrQXJtb3IpIi8+PCEtLSBTY3VscHRlZCBPcmdhbmljIENyYWNrZWQgQnJlYXN0cGxhdGUgUGxhdGVzIChyZXBsYWNpbmcgZmxhdCBkaWFtb25kKSAtLT48cGF0aCBkPSJNMTQyIDg2IEMxNTIgMTAyIDE1OCAxMTggMTU0IDE0MCBMMTQyIDE2OCBMMTMwIDE0MCBDMTI2IDExOCAxMzIgMTAyIDE0MiA4NiBaIiBmaWxsPSIjNWMzNjIyIi8+PCEtLSBNZXRhbGxpYyBPeGlkaXplZCBSaW0gSGlnaGxpZ2h0cyAtLT48cGF0aCBkPSJNMTEwIDk0IEMxMjQgODYgMTYwIDg2IDE3NCA5NCBNMTQyIDkwIEwxNDIgMTYyIiBmaWxsPSJub25lIiBzdHJva2U9IiNjMjdhNGQiIHN0cm9rZS13aWR0aD0iMS44IiBvcGFjaXR5PSIwLjY4Ii8+PCEtLSBXYWlzdCBCZWx0ICYgUG9pbnRlZCBUYXNzZXQgR3VhcmQgLS0+PHBhdGggZD0iTTEwNiAxNjQgTDE0MiAxNzQgTDE3OCAxNjQgTDE4MiAxNzggTDE0MiAxOTIgTDEwMiAxNzggWiIgZmlsbD0idXJsKCNya0FybW9yRGFyaykiLz48cG9seWdvbiBwb2ludHM9IjEyOCwxNzYgMTU2LDE3NiAxNDIsMjEyIiBmaWxsPSJ1cmwoI3JrQXJtb3IpIi8+PC9nPjwhLS0gT3JnYW5pYyBKYWdnZWQgR2xvd2luZyBDeWFuIFNvdWwtRmlyZSBGcmFjdHVyZXMgVGhyb3VnaCBDaGVzdCAmIFdhaXN0IC0tPjxnIGZpbGw9IiM3ZGQzZmMiIHN0cm9rZT0iIzAyODRjNyIgc3Ryb2tlLXdpZHRoPSIxIj48cGF0aCBkPSJNMTA4IDEyMiBMMTIyIDEyOCBMMTI4IDE0MiBMMTE4IDEzNiBMMTEyIDE0NCBaIi8+PHBhdGggZD0iTTE3NiAxMjIgTDE2MiAxMjggTDE1NiAxNDIgTDE2NiAxMzYgTDE3MiAxNDQgWiIvPjxwYXRoIGQ9Ik0xMTYgMTUyIEwxMjggMTU2IEwxMjQgMTY2IEwxMTQgMTU4IFoiLz48cGF0aCBkPSJNMTY4IDE1MiBMMTU2IDE1NiBMMTYwIDE2NiBMMTcwIDE1OCBaIi8+PHBhdGggZD0iTTEyNCAxNzQgTDEzMiAxNzggTDEyNiAxODIgWiIvPjxwYXRoIGQ9Ik0xNjAgMTc0IEwxNTIgMTc4IEwxNTggMTgyIFoiLz48L2c+PCEtLSBXaGl0ZS1Ib3QgQ29yZSBHbGludHMgSW5zaWRlIEZyYWN0dXJlcyAtLT48ZyBmaWxsPSIjZTBmMmZlIj48Y2lyY2xlIGN4PSIxMTgiIGN5PSIxMzIiIHI9IjIuMiIvPjxjaXJjbGUgY3g9IjE2NiIgY3k9IjEzMiIgcj0iMi4yIi8+PC9nPjwhLS0gSGVhdnkgV2VhdGhlcmVkIFBhdWxkcm9ucyAmIE1hc3NpdmUgQXJtb3JlZCBBcm1zIC0tPjxnIHN0cm9rZT0iIzE0MGQwYSIgc3Ryb2tlLXdpZHRoPSIyLjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPjxwYXRoIGQ9Ik0xNzggODggQzIwMiA4NiAyMTggMTA0IDIxOCAxMjggTDIwNiAxMzggTDE4MiAxMjYgWiIgZmlsbD0idXJsKCNya0FybW9yKSIvPjxwYXRoIGQ9Ik0xODQgOTIgQzE5OCA5MiAyMTAgMTA0IDIxMiAxMjAiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2MyN2E0ZCIgc3Ryb2tlLXdpZHRoPSIxLjgiIG9wYWNpdHk9IjAuNjUiLz48cGF0aCBkPSJNMTkyIDEyOCBMMjE2IDEzMCBMMjI0IDE2NiBMMjE2IDE5NiBMMTkyIDE5NCBMMTk2IDE2NCBaIiBmaWxsPSJ1cmwoI3JrQXJtb3JEYXJrKSIvPjxwYXRoIGQ9Ik0xOTAgMTk0IEwyMTYgMTk0IEwyMTQgMjE0IEwxOTYgMjE2IEwxODggMjA2IFoiIGZpbGw9InVybCgjcmtBcm1vcikiLz48cGF0aCBkPSJNMTA4IDg2IEM4NiA4MiA3MiA5NiA3MCAxMTYgTDk0IDEyNCBMMTEyIDExMiBaIiBmaWxsPSJ1cmwoI3JrQXJtb3IpIi8+PGVsbGlwc2UgY3g9Ijg2IiBjeT0iOTYiIHJ4PSI3IiByeT0iNCIgZmlsbD0iIzFjMTkxNyIgc3Ryb2tlPSJub25lIi8+PHBhdGggZD0iTTcyIDExMCBDNTQgMTA2IDQ4IDg2IDU2IDY4IEw3NCA2NiBMNzYgODYgTDkyIDk0IFoiIGZpbGw9InVybCgjcmtBcm1vckRhcmspIi8+PC9nPjwhLS0gSWNvbmljIEhvcm5lZCAvIFdpbmdlZCBWaXNvcmVkIEhlbG0gLS0+PGcgc3Ryb2tlPSIjMTQwZDBhIiBzdHJva2Utd2lkdGg9IjIuNiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+PHBhdGggZD0iTTEyNiA2MiBDMTEwIDYyIDk2IDU4IDg2IDQ2IEM5OCA1MCAxMTIgNTIgMTI4IDU0IFoiIGZpbGw9IiM0NDQwM2MiLz48cGF0aCBkPSJNMTU4IDYyIEMxNzQgNjIgMTg4IDU4IDE5OCA0NiBDMTg2IDUwIDE3MiA1MiAxNTYgNTQgWiIgZmlsbD0iIzQ0NDAzYyIvPjxwYXRoIGQ9Ik0xMjYgNjQgQzEyNiA0OCAxMzQgNDAgMTQyIDM4IEMxNTAgNDAgMTU4IDQ4IDE1OCA2NCBMMTU0IDc4IEwxNDIgODYgTDEzMCA3OCBaIiBmaWxsPSJ1cmwoI3JrSGVsbSkiLz48cGF0aCBkPSJNMTM0IDU4IEwxMzQgNzYgTTEzOSA1NiBMMTM5IDc4IE0xNDUgNTYgTDE0NSA3OCBNMTUwIDU4IEwxNTAgNzYiIHN0cm9rZT0iIzBjMGEwOSIgc3Ryb2tlLXdpZHRoPSIyIiBzdHJva2UtbGluZWNhcD0icm91bmQiLz48L2c+PGVsbGlwc2UgY3g9IjEzNi41IiBjeT0iNjQiIHJ4PSIyLjgiIHJ5PSIxLjkiIGZpbGw9IiM3ZGQzZmMiLz48ZWxsaXBzZSBjeD0iMTQ3LjUiIGN5PSI2NCIgcng9IjIuOCIgcnk9IjEuOSIgZmlsbD0iIzdkZDNmYyIvPjwhLS0gQmxhemluZyBDeWFuIEZsYW1lIEdsb3cgYXQgUGxhbnRlZCBHcmVhdHN3b3JkIFRpcCAtLT48Y2lyY2xlIGN4PSI2MiIgY3k9IjIzNiIgcj0iMzQiIGZpbGw9InVybCgjcmtUaXBGaXJlKSIvPjwhLS0gQ29sb3NzYWwgQ3JhY2tlZCBBbmNpZW50IEdyZWF0c3dvcmQgUGxhbnRlZCBWZXJ0aWNhbGx5IC0tPjxnIHN0cm9rZT0iIzE0MGQwYSIgc3Ryb2tlLXdpZHRoPSIyLjYiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPjxwb2x5Z29uIHBvaW50cz0iNzIsMTQgNzgsMjIgNzIsMzIgNjYsMjIiIGZpbGw9IiM3ODcxNmMiLz48cG9seWdvbiBwb2ludHM9IjYyLDI4IDgyLDI4IDcyLDQyIiBmaWxsPSIjNTc1MzRlIi8+PHJlY3QgeD0iNjgiIHk9IjM4IiB3aWR0aD0iOCIgaGVpZ2h0PSI0NiIgZmlsbD0iIzI5MjUyNCIvPjxwb2x5Z29uIHBvaW50cz0iMzIsODggMTA2LDk2IDEwMiwxMDQgMzYsOTYiIGZpbGw9IiM1NzUzNGUiLz48cGF0aCBkPSJNNTggOTYgTDg0IDk4IEw3NiAxOTAgTDcwIDI0NCBMNTQgMjQ0IEw1NCAxODggTDUwIDE1NiBaIiBmaWxsPSJ1cmwoI3JrU3dvcmQpIi8+PCEtLSBDaGlzZWxlZCBDZW50cmFsIEZ1bGxlciAmIEJhdHRsZSBDcmFja3MgLS0+PHBhdGggZD0iTTY4IDEwNiBMNjQgMjI2IiBmaWxsPSJub25lIiBzdHJva2U9IiMxYzE5MTciIHN0cm9rZS13aWR0aD0iMS42IiBvcGFjaXR5PSIwLjY1Ii8+PHBhdGggZD0iTTU1IDE3OCBMNjYgMTg2IEw2MiAxOTggTTc0IDE0MiBMNjYgMTUwIiBmaWxsPSJub25lIiBzdHJva2U9IiMxYzE5MTciIHN0cm9rZS13aWR0aD0iMS44Ii8+PC9nPjwhLS0gR2xvd2luZyBDeWFuIFJ1bmUgR2VtcyBpbiBDcm9zc2d1YXJkICYgQmxhZGUgRnVsbGVyIC0tPjxlbGxpcHNlIGN4PSI3MCIgY3k9Ijk2IiByeD0iMy40IiByeT0iNS42IiBmaWxsPSIjN2RkM2ZjIiBzdHJva2U9IiMwMjg0YzciIHN0cm9rZS13aWR0aD0iMSIvPjxlbGxpcHNlIGN4PSI2NiIgY3k9IjE0OCIgcng9IjIuOCIgcnk9IjYuMiIgZmlsbD0iIzdkZDNmYyIgc3Ryb2tlPSIjMDI4NGM3IiBzdHJva2Utd2lkdGg9IjEiLz48IS0tIFJhaXNlZCBBcm1vcmVkIEdhdW50bGV0IEdyaXBwaW5nIEhpbHQgLS0+PHBhdGggZD0iTTU4IDU4IEw4NCA2MCBMODIgODIgTDU4IDgwIFoiIGZpbGw9InVybCgjcmtBcm1vcikiIHN0cm9rZT0iIzE0MGQwYSIgc3Ryb2tlLXdpZHRoPSIyLjQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48cGF0aCBkPSJNNjAgNjYgTDgyIDY3IE02MCA3MyBMODIgNzQiIHN0cm9rZT0iIzE0MGQwYSIgc3Ryb2tlLXdpZHRoPSIxLjYiLz48IS0tIERyaWZ0aW5nIEZpZXJ5IFJlZC1PcmFuZ2UgRW1iZXJzIC0tPjxnPjxjaXJjbGUgY3g9IjI4IiBjeT0iMTQyIiByPSIyLjIiIGZpbGw9IiNmOTczMTYiLz48Y2lyY2xlIGN4PSIzOCIgY3k9IjE5NiIgcj0iMi42IiBmaWxsPSIjZWY0NDQ0Ii8+PGNpcmNsZSBjeD0iNDgiIGN5PSIyMjIiIHI9IjEuOCIgZmlsbD0iI2ZiOTIzYyIvPjxjaXJjbGUgY3g9IjIyNiIgY3k9Ijg0IiByPSIyLjIiIGZpbGw9IiNmOTczMTYiLz48Y2lyY2xlIGN4PSIyMzQiIGN5PSIxNTgiIHI9IjIuNiIgZmlsbD0iI2VmNDQ0NCIvPjxjaXJjbGUgY3g9IjIxOCIgY3k9IjIyMCIgcj0iMiIgZmlsbD0iI2ZiOTIzYyIvPjxjaXJjbGUgY3g9IjE1MiIgY3k9IjIzNiIgcj0iMS44IiBmaWxsPSIjZWY0NDQ0Ii8+PC9nPjwvc3ZnPg==","whiskeycoyote":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj48ZGVmcz48cmFkaWFsR3JhZGllbnQgaWQ9IndjQXVyYSIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIGN4PSIxMzAiIGN5PSIxNDIiIHI9IjEyMCI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2Y1OWUwYiIgc3RvcC1vcGFjaXR5PSIwLjM0Ii8+PHN0b3Agb2Zmc2V0PSI1NSUiIHN0b3AtY29sb3I9IiNiNDUzMDkiIHN0b3Atb3BhY2l0eT0iMC4xNiIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzQ1MWEwMyIgc3RvcC1vcGFjaXR5PSIwIi8+PC9yYWRpYWxHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9IndjQmFja0Z1ciIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIHgxPSIxMjAiIHkxPSIzNiIgeDI9IjEyMCIgeTI9IjIxMCI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iIzllNzE0NCIvPjxzdG9wIG9mZnNldD0iMzIlIiBzdG9wLWNvbG9yPSIjNzM0ZjJkIi8+PHN0b3Agb2Zmc2V0PSI3MiUiIHN0b3AtY29sb3I9IiM0YTMxMWMiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiMyYjFhMGUiLz48L2xpbmVhckdyYWRpZW50PjxsaW5lYXJHcmFkaWVudCBpZD0id2NSdWZmIiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSIgeDE9IjEzMCIgeTE9IjY4IiB4Mj0iMTMwIiB5Mj0iMTg4Ij48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjYTg3YzRmIi8+PHN0b3Agb2Zmc2V0PSIzNiUiIHN0b3AtY29sb3I9IiM2ZjRjMmIiLz48c3RvcCBvZmZzZXQ9Ijc4JSIgc3RvcC1jb2xvcj0iIzQzMmIxOCIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzI2MTYwYiIvPjwvbGluZWFyR3JhZGllbnQ+PGxpbmVhckdyYWRpZW50IGlkPSJ3Y0JlbGx5IiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSIgeDE9IjEzMCIgeTE9IjEyOCIgeDI9IjEzMCIgeTI9IjIzMiI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2U3YzY5NyIvPjxzdG9wIG9mZnNldD0iNDglIiBzdG9wLWNvbG9yPSIjYjk4ZDU5Ii8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjNmY0YjJiIi8+PC9saW5lYXJHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9IndjTGVnU2hhZGUiIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIiB4MT0iODAiIHkxPSIxNDIiIHgyPSIxMTgiIHkyPSIyMzYiPjxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNiNjhhNTciLz48c3RvcCBvZmZzZXQ9IjU1JSIgc3RvcC1jb2xvcj0iIzg3NWYzOSIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzRkMzMxZCIvPjwvbGluZWFyR3JhZGllbnQ+PGxpbmVhckdyYWRpZW50IGlkPSJ3Y01hdyIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIHgxPSIxMzIiIHkxPSI5NiIgeDI9IjEzMiIgeTI9IjEzMiI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iIzFmMDUwOSIvPjxzdG9wIG9mZnNldD0iNjAlIiBzdG9wLWNvbG9yPSIjNTgxMDFjIi8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjODgxMzM3Ii8+PC9saW5lYXJHcmFkaWVudD48cmFkaWFsR3JhZGllbnQgaWQ9IndjRXllIiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSIgY3g9IjExNiIgY3k9IjgyIiByPSIxNiI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2ZlZjljMyIvPjxzdG9wIG9mZnNldD0iNTIlIiBzdG9wLWNvbG9yPSIjZmFjYzE1Ii8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjY2E4YTA0Ii8+PC9yYWRpYWxHcmFkaWVudD48ZmlsdGVyIGlkPSJ3Y0dsb3ciIHg9Ii0zMCUiIHk9Ii0zMCUiIHdpZHRoPSIxNjAlIiBoZWlnaHQ9IjE2MCUiPjxmZUdhdXNzaWFuQmx1ciBzdGREZXZpYXRpb249IjIuNSIgcmVzdWx0PSJiIi8+PGZlTWVyZ2U+PGZlTWVyZ2VOb2RlIGluPSJiIi8+PGZlTWVyZ2VOb2RlIGluPSJTb3VyY2VHcmFwaGljIi8+PC9mZU1lcmdlPjwvZmlsdGVyPjwvZGVmcz48Y2lyY2xlIGN4PSIxMzAiIGN5PSIxNDIiIHI9IjExOCIgZmlsbD0idXJsKCN3Y0F1cmEpIi8+PGVsbGlwc2UgY3g9IjEyOCIgY3k9IjIzMiIgcng9IjkyIiByeT0iMTUiIGZpbGw9IiMxYjBlMDUiIG9wYWNpdHk9IjAuNDQiLz48cGF0aCBkPSJNMjIgMjE0IFE0MiAyMDQgNjAgMjE4IFE0NCAyMjYgMjIgMjI0IFoiIGZpbGw9IiNmNWQ1YTMiIG9wYWNpdHk9IjAuMjIiLz48cGF0aCBkPSJNMTk2IDIyMCBRMjE4IDIwOCAyMzggMjIwIFEyMTggMjMwIDE5NiAyMjggWiIgZmlsbD0iI2Y1ZDVhMyIgb3BhY2l0eT0iMC4yMiIvPjxwYXRoIGQ9Ik03NCAxNjYgUTQ0IDE1NiAyMCAxNzQgUTI2IDE4NCAzNiAxODQgUTI0IDE5NiAzNCAyMDIgUTUyIDIwNiA3MCAxOTIgUTg2IDE4OCA5NCAxNzIgWiIgZmlsbD0idXJsKCN3Y0JhY2tGdXIpIiBzdHJva2U9IiMyMzEzMDkiIHN0cm9rZS13aWR0aD0iNCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxwYXRoIGQ9Ik0yNiAxNzggUTQ2IDE2OCA2OCAxNzYgUTUwIDE4NiAzMCAxOTAgWiIgZmlsbD0iI2NmYTM2ZSIgb3BhY2l0eT0iMC43MiIvPjxwYXRoIGQ9Ik0zNiAxOTYgUTUwIDE5MiA2NiAxODQiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzIzMTMwOSIgc3Ryb2tlLXdpZHRoPSIyLjIiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC41NSIvPjxwYXRoIGQ9Ik02MiAxNTggTDQ2IDIxMiBRNDIgMjI0IDU2IDIyNiBMNzAgMjI2IFE3NCAyMTggNjggMjEwIEw4MiAxNzQgWiIgZmlsbD0iIzNhMjUxNCIgc3Ryb2tlPSIjMWUxMDA3IiBzdHJva2Utd2lkdGg9IjMuOCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxwYXRoIGQ9Ik0xMjYgMTcyIEwxMjAgMjE0IFExMTggMjIyIDEzMCAyMjIgTDE0MiAyMjAgUTE0NCAyMTIgMTM4IDIwNiBMMTQ2IDE3NiBaIiBmaWxsPSIjMmUxZDBmIiBzdHJva2U9IiMxZTEwMDciIHN0cm9rZS13aWR0aD0iMy41IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+PHBhdGggZD0iTTU2IDE1NCBRODQgMTI0IDEzMiAxMTggUTE3NCAxMTYgMTkyIDE1MCBRMTg2IDE4NCAxNDggMTg4IFExMDAgMTk0IDY0IDE3NCBaIiBmaWxsPSJ1cmwoI3djQmFja0Z1cikiIHN0cm9rZT0iIzIzMTMwOSIgc3Ryb2tlLXdpZHRoPSI0LjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48cGF0aCBkPSJNNjAgMTUwIFE4NiAxMjggMTI0IDEyNCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZjNkNDliIiBzdHJva2Utd2lkdGg9IjMuNCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjgiLz48cGF0aCBkPSJNNjggMTYyIEw4NCAxNTIgTTg2IDE1NiBMMTA0IDE0NCBNMTA2IDE0NiBMMTI0IDEzOCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjMzAxYzBkIiBzdHJva2Utd2lkdGg9IjIuMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjQ1Ii8+PHBhdGggZD0iTTk4IDkyIEw4MiAxMDggTDkyIDExNiBMNzQgMTMwIEw5MCAxMzggTDc4IDE1NiBMMTAwIDE1OCBMOTggMTc2IEwxMjAgMTY4IEwxMzQgMTg4IEwxNDggMTY4IEwxNjggMTgyIEwxNzAgMTYwIEwxOTIgMTYyIEwxODIgMTQyIEwxOTggMTMwIEwxODAgMTE4IEwxOTAgMTAwIEwxNjYgOTQgWiIgZmlsbD0idXJsKCN3Y1J1ZmYpIiBzdHJva2U9IiMyMzEzMDkiIHN0cm9rZS13aWR0aD0iNC4yIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+PHBhdGggZD0iTTExNCAxMzQgTDEwNiAxNTQgTDEyMiAxNTAgTDEzMiAxNzQgTDE0NCAxNTIgTDE2MCAxNjAgTDE1MiAxMzYgWiIgZmlsbD0idXJsKCN3Y0JlbGx5KSIgb3BhY2l0eT0iMC45MiIvPjxwYXRoIGQ9Ik0xMTYgMTQwIEwxMjQgMTU2IE0xNDggMTM4IEwxNDIgMTU0IiBmaWxsPSJub25lIiBzdHJva2U9IiM2ZjRiMmIiIHN0cm9rZS13aWR0aD0iMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjUiLz48cGF0aCBkPSJNODQgMTA4IEw5MiAxMTYgTTc2IDEzMCBMODggMTM2IE0xODQgMTQyIEwxOTUgMTMyIE0xODAgMTE2IEwxODggMTAyIiBzdHJva2U9IiNlOWM4OTMiIHN0cm9rZS13aWR0aD0iMi40IiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9IjAuNzIiLz48cGF0aCBkPSJNMTA0IDE0MiBROTAgMTc0IDc0IDIxNCBRNjQgMjMwIDgyIDIzNCBMMTEyIDIzNCBRMTI0IDIzMCAxMTggMjE0IFExMjYgMTg0IDEzNCAxNTAgWiIgZmlsbD0idXJsKCN3Y0xlZ1NoYWRlKSIgc3Ryb2tlPSIjMjMxMzA5IiBzdHJva2Utd2lkdGg9IjQuMiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxwYXRoIGQ9Ik05OCAxNTIgUTg2IDE3OCA3OCAyMDgiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2U3YzY5NyIgc3Ryb2tlLXdpZHRoPSIzIiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9IjAuNjUiLz48cGF0aCBkPSJNMTA4IDE2NCBRMTAyIDE4NCAxMDAgMjAyIiBmaWxsPSJub25lIiBzdHJva2U9IiMzYTIzMTIiIHN0cm9rZS13aWR0aD0iMi41IiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9IjAuNSIvPjxwYXRoIGQ9Ik03OCAyMzIgTDcyIDI0MSBNOTAgMjM0IEw4OCAyNDMgTTEwMiAyMzQgTDEwMyAyNDMgTTExNCAyMzIgTDExOCAyMzkiIHN0cm9rZT0iIzE4MTIwZSIgc3Ryb2tlLXdpZHRoPSIzLjIiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjxwYXRoIGQ9Ik04NiAyMjYgTDg4IDIxOCBNOTggMjI4IEw5OSAyMTggTTEwOSAyMjcgTDEwOCAyMTgiIHN0cm9rZT0iIzIzMTMwOSIgc3Ryb2tlLXdpZHRoPSIyLjYiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjxwYXRoIGQ9Ik0xNTggMTM4IFExODAgMTY2IDIwMiAxOTggUTIxNiAyMTggMTk2IDIyNiBMMTY2IDIyOCBRMTUyIDIyNCAxNTYgMjA4IFExNDggMTgwIDEzOCAxNTAgWiIgZmlsbD0idXJsKCN3Y0xlZ1NoYWRlKSIgc3Ryb2tlPSIjMjMxMzA5IiBzdHJva2Utd2lkdGg9IjQuMiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxwYXRoIGQ9Ik0xNjggMTQ4IFExODYgMTcyIDIwMCAxOTgiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2Y1ZDVhMyIgc3Ryb2tlLXdpZHRoPSIzLjIiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC43MiIvPjxwYXRoIGQ9Ik0xNjIgMTYyIFExNzAgMTg0IDE3NCAyMDIiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzNhMjMxMiIgc3Ryb2tlLXdpZHRoPSIyLjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC41Ii8+PHBhdGggZD0iTTE2NiAyMjcgTDE2MCAyMzYgTTE3OCAyMjggTDE3OCAyMzcgTTE5MSAyMjYgTDE5NSAyMzUgTTIwMiAyMjEgTDIxMCAyMjciIHN0cm9rZT0iIzE4MTIwZSIgc3Ryb2tlLXdpZHRoPSIzLjIiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjxwYXRoIGQ9Ik0xNzAgMjIyIEwxNzIgMjEzIE0xODIgMjIyIEwxODIgMjEzIE0xOTMgMjIwIEwxOTAgMjExIiBzdHJva2U9IiMyMzEzMDkiIHN0cm9rZS13aWR0aD0iMi42IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz48cGF0aCBkPSJNOTggNzIgTDg2IDI0IEwxMjQgNTQgWiIgZmlsbD0idXJsKCN3Y0JhY2tGdXIpIiBzdHJva2U9IiMyMzEzMDkiIHN0cm9rZS13aWR0aD0iNC4yIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+PHBhdGggZD0iTTEwMSA2NCBMOTQgMzYgTDExOCA1NiBaIiBmaWxsPSIjZDRhNjcyIi8+PHBhdGggZD0iTTEwMiA2NCBMOTcgNDYgTDExMCA1OCBaIiBmaWxsPSIjNmI0YjJlIiBvcGFjaXR5PSIwLjUiLz48cGF0aCBkPSJNMTU4IDY4IEwxNjggMjAgTDEzNCA1MiBaIiBmaWxsPSJ1cmwoI3djQmFja0Z1cikiIHN0cm9rZT0iIzIzMTMwOSIgc3Ryb2tlLXdpZHRoPSI0LjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48cGF0aCBkPSJNMTU0IDYwIEwxNjEgMzIgTDE0MCA1MyBaIiBmaWxsPSIjZDRhNjcyIi8+PHBhdGggZD0iTTE1MyA2MCBMMTU4IDQyIEwxNDYgNTUgWiIgZmlsbD0iIzZiNGIyZSIgb3BhY2l0eT0iMC41Ii8+PHBhdGggZD0iTTk2IDc0IFExMDQgNDggMTMyIDQ4IFExNjAgNDggMTY4IDc0IEwxODIgODQgTDE2OSA5MiBMMTc4IDEwNiBMMTYwIDExMiBRMTQ4IDEzNCAxMzIgMTM0IFExMTIgMTM0IDEwMCAxMTIgTDg0IDEwNiBMOTQgOTIgTDgyIDg0IFoiIGZpbGw9InVybCgjd2NCYWNrRnVyKSIgc3Ryb2tlPSIjMjMxMzA5IiBzdHJva2Utd2lkdGg9IjQuMiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxwYXRoIGQ9Ik0xMDggNjAgUTEzMiA1MiAxNTYgNjAgTDE1MCA3NCBRMTMyIDY4IDExNCA3NCBaIiBmaWxsPSIjOGI2MzNjIiBvcGFjaXR5PSIwLjgiLz48cGF0aCBkPSJNMTE0IDc0IFExMzIgNjggMTUwIDc0IEwxNDYgOTIgUTEzMiA5OCAxMTggOTIgWiIgZmlsbD0iI2I5OGQ1OSIgb3BhY2l0eT0iMC44NSIvPjxwYXRoIGQ9Ik05NCA5NiBMMTA4IDkyIEwxMDYgMTA4IEw5MiAxMDQgWiIgZmlsbD0iI2RmYjk4NyIgb3BhY2l0eT0iMC43MiIvPjxwYXRoIGQ9Ik0xNzAgOTYgTDE1NiA5MiBMMTU4IDEwOCBMMTcyIDEwNCBaIiBmaWxsPSIjZGZiOTg3IiBvcGFjaXR5PSIwLjcyIi8+PHBhdGggZD0iTTExNiA4NiBMMTIyIDg5IE0xNDggODYgTDE0MiA4OSBNMTE4IDkyIFExMzIgODYgMTQ2IDkyIiBmaWxsPSJub25lIiBzdHJva2U9IiMzYTIyMTAiIHN0cm9rZS13aWR0aD0iMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+PGcgZmlsdGVyPSJ1cmwoI3djR2xvdykiPjxwYXRoIGQ9Ik0xMDMgODAgUTExNCA3MiAxMjUgODEgUTExNCA4OCAxMDMgODAgWiIgZmlsbD0idXJsKCN3Y0V5ZSkiIHN0cm9rZT0iIzFhMGUwNiIgc3Ryb2tlLXdpZHRoPSIyLjYiLz48cGF0aCBkPSJNMTM5IDc5IFExNTAgNzEgMTYxIDc5IFExNTAgODcgMTM5IDc5IFoiIGZpbGw9InVybCgjd2NFeWUpIiBzdHJva2U9IiMxYTBlMDYiIHN0cm9rZS13aWR0aD0iMi42Ii8+PC9nPjxjaXJjbGUgY3g9IjExNSIgY3k9IjgwLjUiIHI9IjIuMiIgZmlsbD0iIzQyMjAwNiIvPjxjaXJjbGUgY3g9IjE0OSIgY3k9Ijc5LjUiIHI9IjIuMiIgZmlsbD0iIzQyMjAwNiIvPjxjaXJjbGUgY3g9IjExMyIgY3k9Ijc4LjUiIHI9IjEuMiIgZmlsbD0iI2ZmZiIvPjxjaXJjbGUgY3g9IjE0NyIgY3k9Ijc3LjUiIHI9IjEuMiIgZmlsbD0iI2ZmZiIvPjxwYXRoIGQ9Ik05OSA3MyBMMTI1IDgwIE0xNjUgNzIgTDEzOSA3OSIgc3Ryb2tlPSIjMWYxMTA4IiBzdHJva2Utd2lkdGg9IjQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjxwYXRoIGQ9Ik0xMjAgODggUTEzMiA4MiAxNDQgODggUTE0MSA5NyAxMzIgOTggUTEyMyA5NyAxMjAgODggWiIgZmlsbD0iIzE4MTIwZSIgc3Ryb2tlPSIjMGQwODA1IiBzdHJva2Utd2lkdGg9IjEuNSIvPjxlbGxpcHNlIGN4PSIxMjkiIGN5PSI4OC41IiByeD0iMy41IiByeT0iMS42IiBmaWxsPSIjYThhMjllIiBvcGFjaXR5PSIwLjcyIi8+PHBhdGggZD0iTTEwNSAxMDEgUTEzMiA5MiAxNTkgOTggUTE1OCAxMjggMTM0IDEzMCBRMTA4IDEyOCAxMDUgMTAxIFoiIGZpbGw9InVybCgjd2NNYXcpIiBzdHJva2U9IiMxZjExMDgiIHN0cm9rZS13aWR0aD0iMy42IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+PHBhdGggZD0iTTExOCAxMjIgUTEzMiAxMDggMTQ4IDEyMCBRMTM0IDEyOSAxMTggMTIyIFoiIGZpbGw9IiNlMTFkNDgiLz48cGF0aCBkPSJNMTMyIDExNCBMMTMyIDEyNCIgc3Ryb2tlPSIjODgxMzM3IiBzdHJva2Utd2lkdGg9IjIiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjxwb2x5Z29uIHBvaW50cz0iMTEwLDEwMSAxMTYsMTE2IDEyMSw5OSIgZmlsbD0iI2ZmZmJlYiIgc3Ryb2tlPSIjMWYxMTA4IiBzdHJva2Utd2lkdGg9IjEuNiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxwb2x5Z29uIHBvaW50cz0iMTQyLDk5IDE0NywxMTUgMTUzLDk5IiBmaWxsPSIjZmZmYmViIiBzdHJva2U9IiMxZjExMDgiIHN0cm9rZS13aWR0aD0iMS42IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+PHBvbHlnb24gcG9pbnRzPSIxMjIsOTggMTI1LDEwNiAxMjgsOTggMTMyLDEwNiAxMzUsOTggMTM4LDEwNiAxNDEsOTgiIGZpbGw9IiNmZWYzYzciIHN0cm9rZT0iIzFmMTEwOCIgc3Ryb2tlLXdpZHRoPSIwLjkiLz48cG9seWdvbiBwb2ludHM9IjExNSwxMjIgMTE5LDExMiAxMjMsMTIzIiBmaWxsPSIjZmZmYmViIiBzdHJva2U9IiMxZjExMDgiIHN0cm9rZS13aWR0aD0iMS40Ii8+PHBvbHlnb24gcG9pbnRzPSIxNDAsMTIyIDE0NSwxMTIgMTQ5LDEyMCIgZmlsbD0iI2ZmZmJlYiIgc3Ryb2tlPSIjMWYxMTA4IiBzdHJva2Utd2lkdGg9IjEuNCIvPjxwYXRoIGQ9Ik0xNTMgMTA4IFExNTYgMTIwIDE1MyAxMzAiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2ZlZjNjNyIgc3Ryb2tlLXdpZHRoPSIyIiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9IjAuODIiLz48Y2lyY2xlIGN4PSIxNTMiIGN5PSIxMzMiIHI9IjEuOCIgZmlsbD0iI2ZlZjNjNyIgb3BhY2l0eT0iMC44MiIvPjxjaXJjbGUgY3g9IjE3NiIgY3k9IjU0IiByPSIyLjIiIGZpbGw9IiNmZGU2OGEiIG9wYWNpdHk9IjAuODUiLz48Y2lyY2xlIGN4PSI3MiIgY3k9IjY4IiByPSIxLjgiIGZpbGw9IiNmY2QzNGQiIG9wYWNpdHk9IjAuNyIvPjwvc3ZnPg==","oakboar":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj48ZGVmcz48cmFkaWFsR3JhZGllbnQgaWQ9Im9iQXVyYSIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIGN4PSIxMzIiIGN5PSIxMzgiIHI9IjEyMiI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2Y5NzMxNiIgc3RvcC1vcGFjaXR5PSIwLjM4Ii8+PHN0b3Agb2Zmc2V0PSI1NSUiIHN0b3AtY29sb3I9IiM5YTM0MTIiIHN0b3Atb3BhY2l0eT0iMC4xOCIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzQzMTQwNyIgc3RvcC1vcGFjaXR5PSIwIi8+PC9yYWRpYWxHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9Im9iQm9keSIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIHgxPSIxMzAiIHkxPSI2OCIgeDI9IjEzMCIgeTI9IjIxNSI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iIzlhNGUyNiIvPjxzdG9wIG9mZnNldD0iNDAlIiBzdG9wLWNvbG9yPSIjNjEyYzE0Ii8+PHN0b3Agb2Zmc2V0PSI4MCUiIHN0b3AtY29sb3I9IiMzYTE4MGIiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiMxZTBjMDUiLz48L2xpbmVhckdyYWRpZW50PjxsaW5lYXJHcmFkaWVudCBpZD0ib2JNYW5lIiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSIgeDE9IjE0MiIgeTE9IjE2IiB4Mj0iMTI4IiB5Mj0iMTI4Ij48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmVmMDhhIi8+PHN0b3Agb2Zmc2V0PSIyMiUiIHN0b3AtY29sb3I9IiNmNTllMGIiLz48c3RvcCBvZmZzZXQ9IjU2JSIgc3RvcC1jb2xvcj0iIzhiM2IxOCIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzNhMTgwYiIvPjwvbGluZWFyR3JhZGllbnQ+PGxpbmVhckdyYWRpZW50IGlkPSJvYlR1c2siIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIiB4MT0iMTE0IiB5MT0iMTgwIiB4Mj0iMTE0IiB5Mj0iMTI2Ij48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjYThhMjllIi8+PHN0b3Agb2Zmc2V0PSIzNSUiIHN0b3AtY29sb3I9IiNlN2U1ZTQiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNmZmZiZWIiLz48L2xpbmVhckdyYWRpZW50PjxyYWRpYWxHcmFkaWVudCBpZD0ib2JSZWRFeWUiIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIiBjeD0iOTYiIGN5PSIxMzYiIHI9IjE2Ij48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmZmZmIi8+PHN0b3Agb2Zmc2V0PSIzMCUiIHN0b3AtY29sb3I9IiNmZjQ3NTciLz48c3RvcCBvZmZzZXQ9IjcyJSIgc3RvcC1jb2xvcj0iI2RjMjYyNiIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzdmMWQxZCIgc3RvcC1vcGFjaXR5PSIwIi8+PC9yYWRpYWxHcmFkaWVudD48cmFkaWFsR3JhZGllbnQgaWQ9Im9iUmVkRXllUiIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIGN4PSIxMzYiIGN5PSIxMzYiIHI9IjE2Ij48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmZmZmIi8+PHN0b3Agb2Zmc2V0PSIzMCUiIHN0b3AtY29sb3I9IiNmZjQ3NTciLz48c3RvcCBvZmZzZXQ9IjcyJSIgc3RvcC1jb2xvcj0iI2RjMjYyNiIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzdmMWQxZCIgc3RvcC1vcGFjaXR5PSIwIi8+PC9yYWRpYWxHcmFkaWVudD48L2RlZnM+PGNpcmNsZSBjeD0iMTMyIiBjeT0iMTM4IiByPSIxMjAiIGZpbGw9InVybCgjb2JBdXJhKSIvPjxlbGxpcHNlIGN4PSIxMzIiIGN5PSIyMzAiIHJ4PSI4OCIgcnk9IjE1IiBmaWxsPSIjMWIwOTAzIiBvcGFjaXR5PSIwLjQ1Ii8+PHBhdGggZD0iTTE2OCAyMDggUTE5NCAxODYgMjE4IDIwMCBRMjM4IDE5OCAyNDIgMjE4IFEyMTggMjMyIDE3OCAyMjggWiIgZmlsbD0iI2ZkZTY4YSIgb3BhY2l0eT0iMC4yOCIvPjxjaXJjbGUgY3g9IjE4MiIgY3k9IjIxNiIgcj0iMTQiIGZpbGw9IiNmZWQ3YWEiIG9wYWNpdHk9IjAuMjQiLz48Y2lyY2xlIGN4PSI2MiIgY3k9IjIxOCIgcj0iMTEiIGZpbGw9IiNmZGU2OGEiIG9wYWNpdHk9IjAuMiIvPjxwb2x5Z29uIHBvaW50cz0iMTUwLDIyNCAxNTYsMjIwIDE1OCwyMjYiIGZpbGw9IiM1NzUzNGUiLz48cG9seWdvbiBwb2ludHM9IjE2OCwyMzIgMTczLDIyOCAxNzYsMjMzIiBmaWxsPSIjNDQ0MDNjIi8+PHBvbHlnb24gcG9pbnRzPSIxMTYsMjI4IDEyMiwyMjYgMTIwLDIzMiIgZmlsbD0iIzI5MjUyNCIvPjxwYXRoIGQ9Ik0xODggMTU4IFEyMTQgMTc2IDIwNiAyMTYgTDE4OCAyMjAgUTE4NiAxOTIgMTcyIDE3MiBaIiBmaWxsPSIjMzIxNTA5IiBzdHJva2U9IiMxODBhMDQiIHN0cm9rZS13aWR0aD0iNCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxwYXRoIGQ9Ik0xODggMjIwIEwxODIgMjMyIEwxOTUgMjMwIEwxOTggMjIyIEwyMDMgMjMxIEwyMTIgMjI2IEwyMDYgMjE2IFoiIGZpbGw9IiMyOTI1MjQiIHN0cm9rZT0iIzBjMGEwOSIgc3Ryb2tlLXdpZHRoPSIzIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+PHBhdGggZD0iTTE2MiAxNTIgUTE4OCAxNjQgMTg0IDE5OCBMMTY2IDE5OCBRMTYyIDE3NiAxNDggMTY2IFoiIGZpbGw9IiM0ZjIzMGYiIHN0cm9rZT0iIzE4MGEwNCIgc3Ryb2tlLXdpZHRoPSI0IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+PHBhdGggZD0iTTE2NiAxOTggTDE2NCAyMTAgTDE3NCAyMDggTDE3NiAyMDAgTDE4MSAyMDkgTDE4OCAyMDUgTDE4NCAxOTcgWiIgZmlsbD0iIzI5MjUyNCIgc3Ryb2tlPSIjMGMwYTA5IiBzdHJva2Utd2lkdGg9IjMiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48cGF0aCBkPSJNODQgMTYyIEw3NiAyMTYgTDk2IDIyMCBMMTA4IDE3MCBaIiBmaWxsPSIjNDMxYzBiIiBzdHJva2U9IiMxODBhMDQiIHN0cm9rZS13aWR0aD0iNC4yIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+PHBhdGggZD0iTTc2IDIxNiBMNzIgMjI5IEw4NSAyMjggTDg4IDIyMCBMOTIgMjMwIEwxMDIgMjI2IEw5NiAyMTggWiIgZmlsbD0iIzI5MjUyNCIgc3Ryb2tlPSIjMGMwYTA5IiBzdHJva2Utd2lkdGg9IjMiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48cGF0aCBkPSJNNjggMTE4IEw1MiA5NCBMNzIgOTYgTDY0IDYyIEw4OCA3NiBMODggMzggTDEwOCA2MiBMMTIwIDIwIEwxMzIgNTIgTDE1MiAxNiBMMTU0IDUyIEwxODAgMjggTDE3MiA2MiBMMjAyIDQ0IEwxODYgNzggTDIxOCA2OCBMMTk2IDk4IEwyMjQgOTggTDIwMCAxMjQgTDIxOCAxMzQgTDE5NCAxNDggTDY4IDE0MiBaIiBmaWxsPSJ1cmwoI29iTWFuZSkiIHN0cm9rZT0iIzFlMGMwNSIgc3Ryb2tlLXdpZHRoPSI0LjIiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48cGF0aCBkPSJNOTIgNzggTDk4IDQ4IE0xMTIgNjggTDEyMiAzMCBNMTM4IDYyIEwxNTIgMjQgTTE2MCA2OCBMMTc2IDM4IE0xNzggODYgTDE5OCA1NCIgc3Ryb2tlPSIjZmVmMDhhIiBzdHJva2Utd2lkdGg9IjIuNiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjgyIi8+PHBhdGggZD0iTTgwIDEwNiBMODYgNzYgTTEwNCA5NCBMMTEyIDY0IE0xMzAgODggTDEzOCA1NiBNMTU2IDkwIEwxNjYgNjIgTTE3NiAxMDYgTDE5MCA4MCIgc3Ryb2tlPSIjM2ExODBiIiBzdHJva2Utd2lkdGg9IjIuNCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjU1Ii8+PGVsbGlwc2UgY3g9IjE0NiIgY3k9IjE0NCIgcng9IjcwIiByeT0iNTAiIGZpbGw9InVybCgjb2JCb2R5KSIgc3Ryb2tlPSIjMTgwYTA0IiBzdHJva2Utd2lkdGg9IjQuNSIvPjxwYXRoIGQ9Ik0xNjggMTA0IFExOTggMTE2IDIxMCAxNDQiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2Y1OWUwYiIgc3Ryb2tlLXdpZHRoPSIzLjYiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC43MiIvPjxwYXRoIGQ9Ik0xMzggMTE4IFExNjQgMTMyIDE2MiAxNjQiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzI0MGUwNSIgc3Ryb2tlLXdpZHRoPSIzIiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9IjAuNiIvPjxwYXRoIGQ9Ik03OCAxMTQgTDQyIDk0IEw4NCA5NiBaIiBmaWxsPSIjNmQzMTE1IiBzdHJva2U9IiMxODBhMDQiIHN0cm9rZS13aWR0aD0iNCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxwYXRoIGQ9Ik03NCAxMDggTDU0IDk5IEw3OCAxMDAgWiIgZmlsbD0iI2Q5NzcwNiIgb3BhY2l0eT0iMC42NSIvPjxwYXRoIGQ9Ik0xNDggMTEwIEwxNzYgODYgTDE0MCA5NCBaIiBmaWxsPSIjNmQzMTE1IiBzdHJva2U9IiMxODBhMDQiIHN0cm9rZS13aWR0aD0iNCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxwYXRoIGQ9Ik0xNDYgMTA0IEwxNjQgOTMgTDE0NCA5OCBaIiBmaWxsPSIjZDk3NzA2IiBvcGFjaXR5PSIwLjY1Ii8+PHBhdGggZD0iTTY4IDEzNCBRNjggOTQgMTE0IDkyIFExNTYgOTQgMTYyIDEzNCBMMTY4IDE0OCBMMTU0IDE1NiBMMTU4IDE3MCBMMTQyIDE3NCBRMTE2IDE5MCA4OCAxNzYgTDcyIDE3MiBMNzYgMTU2IEw2MiAxNDggWiIgZmlsbD0idXJsKCNvYkJvZHkpIiBzdHJva2U9IiMxODBhMDQiIHN0cm9rZS13aWR0aD0iNC41IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+PHBhdGggZD0iTTc4IDExOCBRMTAwIDEwNCAxMTQgMTI2IFExMjggMTA0IDE1MCAxMTgiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzI0MGUwNSIgc3Ryb2tlLXdpZHRoPSI0IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz48cGF0aCBkPSJNODQgMTE2IFE5OCAxMTAgMTA4IDEyMiBNMTQ0IDExNiBRMTMwIDExMCAxMjAgMTIyIiBmaWxsPSJub25lIiBzdHJva2U9IiNkOTc3MDYiIHN0cm9rZS13aWR0aD0iMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjU1Ii8+PGNpcmNsZSBjeD0iOTYiIGN5PSIxMzYiIHI9IjE0IiBmaWxsPSJ1cmwoI29iUmVkRXllKSIvPjxjaXJjbGUgY3g9IjEzNiIgY3k9IjEzNiIgcj0iMTQiIGZpbGw9InVybCgjb2JSZWRFeWVSKSIvPjxlbGxpcHNlIGN4PSI5NiIgY3k9IjEzNiIgcng9IjExIiByeT0iNi41IiBmaWxsPSIjZmYyZTQzIiBzdHJva2U9IiMxODBhMDQiIHN0cm9rZS13aWR0aD0iMiIgdHJhbnNmb3JtPSJyb3RhdGUoMTQgOTYgMTM2KSIvPjxlbGxpcHNlIGN4PSIxMzYiIGN5PSIxMzYiIHJ4PSIxMSIgcnk9IjYuNSIgZmlsbD0iI2ZmMmU0MyIgc3Ryb2tlPSIjMTgwYTA0IiBzdHJva2Utd2lkdGg9IjIiIHRyYW5zZm9ybT0icm90YXRlKC0xNCAxMzYgMTM2KSIvPjxlbGxpcHNlIGN4PSI5OCIgY3k9IjEzNiIgcng9IjQuNSIgcnk9IjIuOCIgZmlsbD0iI2ZmZjFmMiIvPjxlbGxpcHNlIGN4PSIxMzQiIGN5PSIxMzYiIHJ4PSI0LjUiIHJ5PSIyLjgiIGZpbGw9IiNmZmYxZjIiLz48cGF0aCBkPSJNNzggMTI2IEwxMTIgMTM1IE0xNTQgMTI2IEwxMjAgMTM1IiBzdHJva2U9IiMxODBhMDQiIHN0cm9rZS13aWR0aD0iNSIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+PHBhdGggZD0iTTE0NCAxMzIgTDE2NiAxMjQiIHN0cm9rZT0iI2ZmNDc1NyIgc3Ryb2tlLXdpZHRoPSIyLjIiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC44NSIvPjxwYXRoIGQ9Ik05NCAxNDYgUTExNCAxMzYgMTM0IDE0NiBMMTMwIDE3OCBRMTEyIDE4OCA5NCAxNzggWiIgZmlsbD0iIzdjM2ExZCIgc3Ryb2tlPSIjMTgwYTA0IiBzdHJva2Utd2lkdGg9IjMuOCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxwYXRoIGQ9Ik05OCAxNTYgUTExNCAxNTAgMTMwIDE1NiBNOTcgMTY0IFExMTQgMTU4IDEzMCAxNjQgTTk2IDE3MiBRMTE0IDE2NiAxMjkgMTcyIiBmaWxsPSJub25lIiBzdHJva2U9IiMzNjE2MDgiIHN0cm9rZS13aWR0aD0iMi40IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz48ZWxsaXBzZSBjeD0iMTEyIiBjeT0iMTgyIiByeD0iMjAiIHJ5PSIxMy41IiBmaWxsPSIjYTE2MjQ0IiBzdHJva2U9IiMxODBhMDQiIHN0cm9rZS13aWR0aD0iNCIvPjxlbGxpcHNlIGN4PSIxMTIiIGN5PSIxNzYiIHJ4PSIxMiIgcnk9IjMuNSIgZmlsbD0iI2Q2YTA4MiIgb3BhY2l0eT0iMC41NSIvPjxlbGxpcHNlIGN4PSIxMDQiIGN5PSIxODMiIHJ4PSI0LjQiIHJ5PSI1LjgiIGZpbGw9IiMxZTBiMDQiLz48ZWxsaXBzZSBjeD0iMTIwIiBjeT0iMTgzIiByeD0iNC40IiByeT0iNS44IiBmaWxsPSIjMWUwYjA0Ii8+PHBhdGggZD0iTTk1IDE3OCBRNzQgMTY2IDcyIDEzMCBRODQgMTU2IDk3IDE2NiBaIiBmaWxsPSJ1cmwoI29iVHVzaykiIHN0cm9rZT0iIzE4MGEwNCIgc3Ryb2tlLXdpZHRoPSIzLjQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48cGF0aCBkPSJNOTQgMTc0IFE3NCAxNzIgNjQgMTU0IFE4MCAxNjQgOTUgMTY4IFoiIGZpbGw9IiNmZGU2OGEiIHN0cm9rZT0iIzE4MGEwNCIgc3Ryb2tlLXdpZHRoPSIyLjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48cGF0aCBkPSJNMTI5IDE3OCBRMTUwIDE2NiAxNTggMTI4IFExNDQgMTU0IDEzMCAxNjYgWiIgZmlsbD0idXJsKCNvYlR1c2spIiBzdHJva2U9IiMxODBhMDQiIHN0cm9rZS13aWR0aD0iMy40IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+PHBhdGggZD0iTTEzMCAxNzQgUTE1MiAxNzIgMTY2IDE1MiBRMTQ4IDE2NCAxMzEgMTY4IFoiIGZpbGw9IiNmZGU2OGEiIHN0cm9rZT0iIzE4MGEwNCIgc3Ryb2tlLXdpZHRoPSIyLjgiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48L3N2Zz4=","toximadillo":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj48ZGVmcz48cmFkaWFsR3JhZGllbnQgaWQ9InR4QXVyYSIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIGN4PSIxMzAiIGN5PSIxNDgiIHI9IjEyMiI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2U4NzlmOSIgc3RvcC1vcGFjaXR5PSIwLjM4Ii8+PHN0b3Agb2Zmc2V0PSI1MCUiIHN0b3AtY29sb3I9IiM5MzMzZWEiIHN0b3Atb3BhY2l0eT0iMC4xOCIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzFlMWI0YiIgc3RvcC1vcGFjaXR5PSIwIi8+PC9yYWRpYWxHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9InR4QXJtb3IiIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIiB4MT0iMTMwIiB5MT0iNjgiIHgyPSIxMzAiIHkyPSIyMjIiPjxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiM1MjUyNWIiLz48c3RvcCBvZmZzZXQ9IjMwJSIgc3RvcC1jb2xvcj0iIzI3MjcyYSIvPjxzdG9wIG9mZnNldD0iNzIlIiBzdG9wLWNvbG9yPSIjMTgxODFiIi8+PHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMDkwOTBiIi8+PC9saW5lYXJHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9InR4UGxhdGUiIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIiB4MT0iMTMwIiB5MT0iNzQiIHgyPSIxMzAiIHkyPSIxNjQiPjxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiM3MTcxN2EiLz48c3RvcCBvZmZzZXQ9IjQ1JSIgc3RvcC1jb2xvcj0iIzNmM2Y0NiIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzE4MTgxYiIvPjwvbGluZWFyR3JhZGllbnQ+PGxpbmVhckdyYWRpZW50IGlkPSJ0eFNwaWtlIiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSIgeDE9IjEzMCIgeTE9IjMwIiB4Mj0iMTMwIiB5Mj0iMTE4Ij48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmZmYmViIi8+PHN0b3Agb2Zmc2V0PSI0MCUiIHN0b3AtY29sb3I9IiNlN2M2OGIiLz48c3RvcCBvZmZzZXQ9IjgyJSIgc3RvcC1jb2xvcj0iIzlhN2I0ZiIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzRhM2MyOSIvPjwvbGluZWFyR3JhZGllbnQ+PGxpbmVhckdyYWRpZW50IGlkPSJ0eE5lb24iIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIiB4MT0iNDAiIHkxPSIxMDAiIHgyPSIyMjAiIHkyPSIyMDUiPjxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmNWQwZmUiLz48c3RvcCBvZmZzZXQ9IjQ1JSIgc3RvcC1jb2xvcj0iI2U4NzlmOSIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2E4NTVmNyIvPjwvbGluZWFyR3JhZGllbnQ+PHJhZGlhbEdyYWRpZW50IGlkPSJ0eENoZXN0Q29yZSIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIGN4PSIxNDQiIGN5PSIxNjYiIHI9IjQ0Ij48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmRmNGZmIiBzdG9wLW9wYWNpdHk9IjAuOTUiLz48c3RvcCBvZmZzZXQ9IjM1JSIgc3RvcC1jb2xvcj0iI2U4NzlmOSIgc3RvcC1vcGFjaXR5PSIwLjcyIi8+PHN0b3Agb2Zmc2V0PSI3NSUiIHN0b3AtY29sb3I9IiM3ZTIyY2UiIHN0b3Atb3BhY2l0eT0iMC4yOCIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzU4MWM4NyIgc3RvcC1vcGFjaXR5PSIwIi8+PC9yYWRpYWxHcmFkaWVudD48ZmlsdGVyIGlkPSJ0eEdsb3ciIHg9Ii0zMCUiIHk9Ii0zMCUiIHdpZHRoPSIxNjAlIiBoZWlnaHQ9IjE2MCUiPjxmZUdhdXNzaWFuQmx1ciBzdGREZXZpYXRpb249IjIuNiIgcmVzdWx0PSJiIi8+PGZlTWVyZ2U+PGZlTWVyZ2VOb2RlIGluPSJiIi8+PGZlTWVyZ2VOb2RlIGluPSJTb3VyY2VHcmFwaGljIi8+PC9mZU1lcmdlPjwvZmlsdGVyPjwvZGVmcz48Y2lyY2xlIGN4PSIxMzAiIGN5PSIxNDgiIHI9IjEyMCIgZmlsbD0idXJsKCN0eEF1cmEpIi8+PGVsbGlwc2UgY3g9IjEzMCIgY3k9IjIyNiIgcng9IjEwMiIgcnk9IjE2IiBmaWxsPSIjMDkwOTBiIiBvcGFjaXR5PSIwLjUiLz48cGF0aCBkPSJNMTggMjA2IFE0MiAxOTIgNjQgMjE0IFEzNiAyMjYgMTYgMjE4IFoiIGZpbGw9IiNkOGI0ZmUiIG9wYWNpdHk9IjAuMiIvPjxwYXRoIGQ9Ik0xOTYgMjEwIFEyMjQgMTk2IDI0NCAyMTYgUTIyMCAyMjggMTk0IDIyMiBaIiBmaWxsPSIjZDhiNGZlIiBvcGFjaXR5PSIwLjIiLz48cGF0aCBkPSJNNzIgMTE0IFEzMCAxMDAgMTAgMTQ0IFE4IDE2NCAyNCAxNzYiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzE4MTgxYiIgc3Ryb2tlLXdpZHRoPSI4IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz48cGF0aCBkPSJNNzIgMTE0IFEzMCAxMDAgMTAgMTQ0IFE4IDE2NCAyNCAxNzYiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzNmM2Y0NiIgc3Ryb2tlLXdpZHRoPSI0IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz48cGF0aCBkPSJNMTQgMTQ4IFE5IDE2NCAyNCAxNzYiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2U4NzlmOSIgc3Ryb2tlLXdpZHRoPSI1LjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgZmlsdGVyPSJ1cmwoI3R4R2xvdykiLz48cGF0aCBkPSJNMTg4IDExNCBRMjMwIDEwMCAyNTAgMTQ0IFEyNTIgMTY0IDIzNiAxNzYiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzE4MTgxYiIgc3Ryb2tlLXdpZHRoPSI4IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz48cGF0aCBkPSJNMTg4IDExNCBRMjMwIDEwMCAyNTAgMTQ0IFEyNTIgMTY0IDIzNiAxNzYiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzNmM2Y0NiIgc3Ryb2tlLXdpZHRoPSI0IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz48cGF0aCBkPSJNMjQ2IDE0OCBRMjUxIDE2NCAyMzYgMTc2IiBmaWxsPSJub25lIiBzdHJva2U9IiNlODc5ZjkiIHN0cm9rZS13aWR0aD0iNS41IiBzdHJva2UtbGluZWNhcD0icm91bmQiIGZpbHRlcj0idXJsKCN0eEdsb3cpIi8+PGcgZmlsbD0idXJsKCN0eFNwaWtlKSIgc3Ryb2tlPSIjMTgxODFiIiBzdHJva2Utd2lkdGg9IjMuMiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCI+PHBvbHlnb24gcG9pbnRzPSI3NCwxMTAgNDIsNjYgODYsOTYiLz48cG9seWdvbiBwb2ludHM9Ijg4LDk4IDYyLDQ0IDEwMiw5MCIvPjxwb2x5Z29uIHBvaW50cz0iMTA0LDkwIDkyLDMwIDExOCw4NiIvPjxwb2x5Z29uIHBvaW50cz0iMTIyLDg2IDEyNCwyNCAxMzYsODYiLz48cG9seWdvbiBwb2ludHM9IjE0MCw4NiAxNTQsMjggMTU2LDkwIi8+PHBvbHlnb24gcG9pbnRzPSIxNTgsOTIgMTg0LDM4IDE3MiwxMDAiLz48cG9seWdvbiBwb2ludHM9IjE3MiwxMDAgMjA4LDU4IDE4NiwxMTIiLz48cG9seWdvbiBwb2ludHM9IjE4NCwxMTIgMjIyLDgyIDE5MiwxMjYiLz48L2c+PGcgc3Ryb2tlPSIjZmZmYmViIiBzdHJva2Utd2lkdGg9IjEuNiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjcyIj48bGluZSB4MT0iOTQiIHkxPSIzNiIgeDI9IjEwNCIgeTI9IjgyIi8+PGxpbmUgeDE9IjEyNSIgeTE9IjMwIiB4Mj0iMTI4IiB5Mj0iODAiLz48bGluZSB4MT0iMTUyIiB5MT0iMzQiIHgyPSIxNDgiIHkyPSI4MiIvPjxsaW5lIHgxPSIxODEiIHkxPSI0NCIgeDI9IjE2NyIgeTI9IjkyIi8+PC9nPjxwYXRoIGQ9Ik04NCAxNzYgTDcyIDIxNCBRNzQgMjI0IDk0IDIyMiBMMTA2IDIxOCBMMTA4IDE4NCBaIiBmaWxsPSIjMTgxODFiIiBzdHJva2U9IiMwOTA5MGIiIHN0cm9rZS13aWR0aD0iNCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxwYXRoIGQ9Ik0xNzYgMTc2IEwxODggMjE0IFExODYgMjI0IDE2NiAyMjIgTDE1NCAyMTggTDE1MiAxODQgWiIgZmlsbD0iIzE4MTgxYiIgc3Ryb2tlPSIjMDkwOTBiIiBzdHJva2Utd2lkdGg9IjQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48cGF0aCBkPSJNNzQgMjIwIEw3MCAyMjggTTg0IDIyMiBMODIgMjMwIE05NCAyMjEgTDk1IDIyOSBNMTg2IDIyMCBMMTkwIDIyOCBNMTc2IDIyMiBMMTc4IDIzMCBNMTY2IDIyMSBMMTY1IDIyOSIgc3Ryb2tlPSIjZDZiNDdjIiBzdHJva2Utd2lkdGg9IjMiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjxwYXRoIGQ9Ik01MiAxNTIgUTYyIDg4IDEzMCA4NCBRMTk4IDg4IDIwOCAxNTIgUTE5NiAyMDYgMTMwIDIxMCBRNjQgMjA2IDUyIDE1MiBaIiBmaWxsPSJ1cmwoI3R4QXJtb3IpIiBzdHJva2U9IiMwOTA5MGIiIHN0cm9rZS13aWR0aD0iNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxwYXRoIGQ9Ik04OCAxNjQgUTEzMCAxNTIgMTcyIDE2NCBNOTYgMTg0IFExMzAgMTc0IDE2NCAxODQiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzNmM2Y0NiIgc3Ryb2tlLXdpZHRoPSIzIiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9IjAuNjUiLz48ZWxsaXBzZSBjeD0iMTQ0IiBjeT0iMTY2IiByeD0iNDQiIHJ5PSIzNCIgZmlsbD0idXJsKCN0eENoZXN0Q29yZSkiLz48cGF0aCBkPSJNMTEwIDE5OCBRMTQ0IDE3NiAxNzIgMTQ2IE0xMjQgMjA0IFExNTIgMTg2IDE3NiAxNjQiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2Y1ZDBmZSIgc3Ryb2tlLXdpZHRoPSI0LjIiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgZmlsdGVyPSJ1cmwoI3R4R2xvdykiLz48Y2lyY2xlIGN4PSIxNDgiIGN5PSIxNjQiIHI9IjciIGZpbGw9IiNmZGY0ZmYiIGZpbHRlcj0idXJsKCN0eEdsb3cpIi8+PHBhdGggZD0iTTc4IDEyNCBRMzQgMTM4IDIwIDIwMCBRMjYgMjIwIDYyIDIyMCBRODggMjE4IDk2IDE4NCBMMTAwIDE0NCBaIiBmaWxsPSJ1cmwoI3R4QXJtb3IpIiBzdHJva2U9IiMwOTA5MGIiIHN0cm9rZS13aWR0aD0iNC44IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+PHBhdGggZD0iTTE4MiAxMjQgUTIyNiAxMzggMjQwIDIwMCBRMjM0IDIyMCAxOTggMjIwIFExNzIgMjE4IDE2NCAxODQgTDE2MCAxNDQgWiIgZmlsbD0idXJsKCN0eEFybW9yKSIgc3Ryb2tlPSIjMDkwOTBiIiBzdHJva2Utd2lkdGg9IjQuOCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxwYXRoIGQ9Ik0zNiAxNzYgUTU4IDE2NiA4NiAxNzQgTTIyNCAxNzYgUTIwMiAxNjYgMTc0IDE3NCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjNTI1MjViIiBzdHJva2Utd2lkdGg9IjMiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjxwb2x5Z29uIHBvaW50cz0iMjQsMjE0IDE0LDIyOCAzMiwyMjAiIGZpbGw9InVybCgjdHhTcGlrZSkiIHN0cm9rZT0iIzA5MDkwYiIgc3Ryb2tlLXdpZHRoPSIyLjQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48cG9seWdvbiBwb2ludHM9IjM4LDIxOCAzMiwyMzQgNDgsMjIwIiBmaWxsPSJ1cmwoI3R4U3Bpa2UpIiBzdHJva2U9IiMwOTA5MGIiIHN0cm9rZS13aWR0aD0iMi40IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+PHBvbHlnb24gcG9pbnRzPSI1NiwyMTkgNTYsMjM2IDY4LDIxOSIgZmlsbD0idXJsKCN0eFNwaWtlKSIgc3Ryb2tlPSIjMDkwOTBiIiBzdHJva2Utd2lkdGg9IjIuNCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxwb2x5Z29uIHBvaW50cz0iMjM2LDIxNCAyNDYsMjI4IDIyOCwyMjAiIGZpbGw9InVybCgjdHhTcGlrZSkiIHN0cm9rZT0iIzA5MDkwYiIgc3Ryb2tlLXdpZHRoPSIyLjQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48cG9seWdvbiBwb2ludHM9IjIyMiwyMTggMjI4LDIzNCAyMTIsMjIwIiBmaWxsPSJ1cmwoI3R4U3Bpa2UpIiBzdHJva2U9IiMwOTA5MGIiIHN0cm9rZS13aWR0aD0iMi40IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+PHBvbHlnb24gcG9pbnRzPSIyMDQsMjE5IDIwNCwyMzYgMTkyLDIxOSIgZmlsbD0idXJsKCN0eFNwaWtlKSIgc3Ryb2tlPSIjMDkwOTBiIiBzdHJva2Utd2lkdGg9IjIuNCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxnIGZpbGw9Im5vbmUiIHN0cm9rZT0idXJsKCN0eE5lb24pIiBzdHJva2UtbGluZWNhcD0icm91bmQiIGZpbHRlcj0idXJsKCN0eEdsb3cpIj48cGF0aCBkPSJNNzQgMTM2IEM2MCAxMjQgNzQgMTA4IDg4IDEyMCBDOTggMTMwIDgyIDE0OCA3MCAxMzgiIHN0cm9rZS13aWR0aD0iNC42Ii8+PHBhdGggZD0iTTE4MCAxMTYgUTIwMCAxMjggMTkwIDE0OCIgc3Ryb2tlLXdpZHRoPSI0LjYiLz48cGF0aCBkPSJNMTY4IDExOCBRMTc2IDExMiAxODQgMTE4IiBzdHJva2Utd2lkdGg9IjMuNiIvPjxwYXRoIGQ9Ik0zMiAxOTIgTDU0IDE4MiBMNzYgMTkwIE01NCAxODIgTDQ4IDIwNiBNNTQgMTgyIEw2NCAyMDIiIHN0cm9rZS13aWR0aD0iMy4yIi8+PHBhdGggZD0iTTIyOCAxOTIgTDIwNiAxODIgTDE4NCAxOTAgTTIwNiAxODIgTDIxMiAyMDYgTTIwNiAxODIgTDE5NiAyMDIiIHN0cm9rZS13aWR0aD0iMy4yIi8+PC9nPjxwYXRoIGQ9Ik0xMDAgMTAyIEwxMTAgNjggTDEyNCA5NCBMMTM2IDk0IEwxNTAgNjggTDE2MCAxMDIgTDE1OCAxNDQgTDEzMCAxNjIgTDEwMiAxNDQgWiIgZmlsbD0idXJsKCN0eFBsYXRlKSIgc3Ryb2tlPSIjMDkwOTBiIiBzdHJva2Utd2lkdGg9IjQuNSIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxwYXRoIGQ9Ik0xMTAgNjggTDExNCA4MiBNMTUwIDY4IEwxNDYgODIiIHN0cm9rZT0iI2U3YzY4YiIgc3Ryb2tlLXdpZHRoPSIzIiBzdHJva2UtbGluZWNhcD0icm91bmQiLz48cGF0aCBkPSJNMTEyIDEwMiBMMTMwIDk0IEwxNDggMTAyIEwxNDQgMTI4IEwxMzAgMTM2IEwxMTYgMTI4IFoiIGZpbGw9IiMyNzI3MmEiIHN0cm9rZT0iIzUyNTI1YiIgc3Ryb2tlLXdpZHRoPSIxLjYiLz48cGF0aCBkPSJNMTE0IDExMiBMMTMwIDEwNiBMMTQ2IDExMiBNMTE2IDEyMiBMMTMwIDExNyBMMTQ0IDEyMiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjMTgxODFiIiBzdHJva2Utd2lkdGg9IjIuMiIvPjxwb2x5Z29uIHBvaW50cz0iMTAyLDExOCA5MCwxMTQgMTAwLDEyOCIgZmlsbD0idXJsKCN0eFNwaWtlKSIgc3Ryb2tlPSIjMDkwOTBiIiBzdHJva2Utd2lkdGg9IjIiLz48cG9seWdvbiBwb2ludHM9IjE1OCwxMTggMTcwLDExNCAxNjAsMTI4IiBmaWxsPSJ1cmwoI3R4U3Bpa2UpIiBzdHJva2U9IiMwOTA5MGIiIHN0cm9rZS13aWR0aD0iMiIvPjxnIGZpbHRlcj0idXJsKCN0eEdsb3cpIj48cG9seWdvbiBwb2ludHM9IjExMSwxMjYgMTIyLDEzMCAxMTQsMTM0IiBmaWxsPSIjZjVkMGZlIi8+PHBvbHlnb24gcG9pbnRzPSIxNDksMTI2IDEzOCwxMzAgMTQ2LDEzNCIgZmlsbD0iI2Y1ZDBmZSIvPjwvZz48cGF0aCBkPSJNMTEyIDE0MCBRMTMwIDE1MiAxNDggMTQwIEwxNDQgMTU2IFExMzAgMTY2IDExNiAxNTYgWiIgZmlsbD0iIzNiMDc2NCIgc3Ryb2tlPSIjMDkwOTBiIiBzdHJva2Utd2lkdGg9IjIuOCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxwb2x5Z29uIHBvaW50cz0iMTE2LDE0MyAxMjAsMTUyIDEyMywxNDQgMTI3LDE1MyAxMzAsMTQ1IDEzMywxNTMgMTM3LDE0NCAxNDAsMTUyIDE0NCwxNDMiIGZpbGw9IiNmMGFiZmMiLz48Y2lyY2xlIGN4PSI1NiIgY3k9IjEwOCIgcj0iMi41IiBmaWxsPSIjZjBhYmZjIiBvcGFjaXR5PSIwLjgiLz48Y2lyY2xlIGN4PSIyMDQiIGN5PSI5NiIgcj0iMi4yIiBmaWxsPSIjZTg3OWY5IiBvcGFjaXR5PSIwLjc1Ii8+PC9zdmc+","bourbonta":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj48ZGVmcz48cmFkaWFsR3JhZGllbnQgaWQ9ImJ0QXVyYSIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIGN4PSIxMzAiIGN5PSIxNDIiIHI9IjEyMCI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2ZiYmYyNCIgc3RvcC1vcGFjaXR5PSIwLjM4Ii8+PHN0b3Agb2Zmc2V0PSI1NSUiIHN0b3AtY29sb3I9IiNkOTc3MDYiIHN0b3Atb3BhY2l0eT0iMC4xNiIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzQ1MWEwMyIgc3RvcC1vcGFjaXR5PSIwIi8+PC9yYWRpYWxHcmFkaWVudD48bGluZWFyR3JhZGllbnQgaWQ9ImJ0Q29hdCIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIHgxPSIxMzAiIHkxPSI2OCIgeDI9IjEzMCIgeTI9IjIyOCI+PHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2ZjZDM0ZCIvPjxzdG9wIG9mZnNldD0iMzIlIiBzdG9wLWNvbG9yPSIjZjU5ZTBiIi8+PHN0b3Agb2Zmc2V0PSI3MiUiIHN0b3AtY29sb3I9IiNiNDUzMDkiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiM2YjM0MGEiLz48L2xpbmVhckdyYWRpZW50PjxsaW5lYXJHcmFkaWVudCBpZD0iYnRCZWxseSIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIHgxPSIxMjAiIHkxPSIxMzgiIHgyPSIxMjAiIHkyPSIyMDYiPjxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZWYzYzciLz48c3RvcCBvZmZzZXQ9IjY1JSIgc3RvcC1jb2xvcj0iI2ZjZDM0ZCIvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2Q5NzcwNiIvPjwvbGluZWFyR3JhZGllbnQ+PHJhZGlhbEdyYWRpZW50IGlkPSJidEV5ZSIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiIGN4PSIxMTQiIGN5PSIxNDYiIHI9IjEyIj48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmVmOWMzIi8+PHN0b3Agb2Zmc2V0PSI0OCUiIHN0b3AtY29sb3I9IiNmOTczMTYiLz48c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiM5YTM0MTIiLz48L3JhZGlhbEdyYWRpZW50PjxmaWx0ZXIgaWQ9ImJ0R2xvdyIgeD0iLTMwJSIgeT0iLTMwJSIgd2lkdGg9IjE2MCUiIGhlaWdodD0iMTYwJSI+PGZlR2F1c3NpYW5CbHVyIHN0ZERldmlhdGlvbj0iMi4yIiByZXN1bHQ9ImIiLz48ZmVNZXJnZT48ZmVNZXJnZU5vZGUgaW49ImIiLz48ZmVNZXJnZU5vZGUgaW49IlNvdXJjZUdyYXBoaWMiLz48L2ZlTWVyZ2U+PC9maWx0ZXI+PC9kZWZzPjxjaXJjbGUgY3g9IjEzMCIgY3k9IjE0MiIgcj0iMTE4IiBmaWxsPSJ1cmwoI2J0QXVyYSkiLz48ZWxsaXBzZSBjeD0iMTI4IiBjeT0iMjMyIiByeD0iODgiIHJ5PSIxNCIgZmlsbD0iIzFiMGMwMyIgb3BhY2l0eT0iMC40MiIvPjxwYXRoIGQ9Ik0xOCAyMTQgUTQ4IDE5MiA4NCAyMTAgUTUyIDIyMiAxOCAyMjYgWiIgZmlsbD0iI2ZlZjNjNyIgb3BhY2l0eT0iMC4yOCIvPjxwYXRoIGQ9Ik0xNzQgMjE0IFEyMDggMTk0IDI0MiAyMTIgUTIxMiAyMjQgMTc0IDIyNiBaIiBmaWxsPSIjZmVmM2M3IiBvcGFjaXR5PSIwLjI4Ii8+PHBhdGggZD0iTTIyIDE4OCBMNDggMTk4IE0yMzggMTg0IEwyMDggMTk4IiBzdHJva2U9IiNmZGU2OGEiIHN0cm9rZS13aWR0aD0iMi4yIiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9IjAuNiIvPjxwYXRoIGQ9Ik0xMzggMTAyIFExMDggNTggMTM0IDI4IFExNDggMTYgMTY4IDI4IiBmaWxsPSJub25lIiBzdHJva2U9IiMzYjE5MDYiIHN0cm9rZS13aWR0aD0iMTgiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjxwYXRoIGQ9Ik0xMzggMTAyIFExMDggNTggMTM0IDI4IFExNDggMTYgMTY4IDI4IiBmaWxsPSJub25lIiBzdHJva2U9InVybCgjYnRDb2F0KSIgc3Ryb2tlLXdpZHRoPSIxMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+PHBhdGggZD0iTTEzNCAyOCBRMTQ4IDE2IDE2OCAyOCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmVmMDhhIiBzdHJva2Utd2lkdGg9IjQiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC44Ii8+PGcgZmlsbD0iIzFjMTkxNyI+PGVsbGlwc2UgY3g9IjEyNiIgY3k9Ijc2IiByeD0iNCIgcnk9IjMiLz48ZWxsaXBzZSBjeD0iMTIyIiBjeT0iNTgiIHJ4PSIzLjgiIHJ5PSIyLjgiLz48ZWxsaXBzZSBjeD0iMTI4IiBjeT0iNDAiIHJ4PSIzLjYiIHJ5PSIyLjgiLz48ZWxsaXBzZSBjeD0iMTQyIiBjeT0iMjUiIHJ4PSIzLjYiIHJ5PSIyLjYiLz48ZWxsaXBzZSBjeD0iMTU4IiBjeT0iMjQiIHJ4PSI0IiByeT0iMi44Ii8+PC9nPjxwYXRoIGQ9Ik0xMjYgMTY4IEwxMTIgMjA0IEwxMjYgMjA4IEwxNDIgMTc4IFoiIGZpbGw9IiM3ODM1MGYiIHN0cm9rZT0iIzNiMTkwNiIgc3Ryb2tlLXdpZHRoPSIzLjYiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48cGF0aCBkPSJNMTI0IDIwNiBMMTIwIDIxNSBNMTE2IDIwNCBMMTEyIDIxMiIgc3Ryb2tlPSIjMWMxOTE3IiBzdHJva2Utd2lkdGg9IjIuNCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+PHBhdGggZD0iTTgwIDE0NCBRODggODYgMTM0IDg0IFExNzYgODYgMTg0IDE0MiBRMTc4IDE3OCAxMzIgMTc4IFE4NiAxNzggODAgMTQ0IFoiIGZpbGw9InVybCgjYnRDb2F0KSIgc3Ryb2tlPSIjM2IxOTA2IiBzdHJva2Utd2lkdGg9IjQuNCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxwYXRoIGQ9Ik05OCA5NCBRMTM0IDgyIDE2OCA5NiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmVmM2M3IiBzdHJva2Utd2lkdGg9IjMuNiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjg1Ii8+PHBhdGggZD0iTTEwMCAxNTggUTEzMiAxNTIgMTYyIDE1OCBRMTU0IDE4MCAxMzAgMTgwIFExMDYgMTgwIDEwMCAxNTggWiIgZmlsbD0idXJsKCNidEJlbGx5KSIgb3BhY2l0eT0iMC44Ii8+PHBhdGggZD0iTTkyIDEzNCBRNjggMTY0IDU2IDIwMiBRNTggMjIwIDc4IDIxNiBROTYgMjA4IDEwNiAxNjQgWiIgZmlsbD0idXJsKCNidENvYXQpIiBzdHJva2U9IiMzYjE5MDYiIHN0cm9rZS13aWR0aD0iNC40IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+PHBhdGggZD0iTTYyIDIxMiBMNTYgMjIyIE03MCAyMTUgTDY3IDIyNSBNNzggMjE0IEw3OCAyMjQiIHN0cm9rZT0iIzFjMTkxNyIgc3Ryb2tlLXdpZHRoPSIzLjIiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjxwYXRoIGQ9Ik0xNjQgMTM0IFExODIgMTY4IDE2NiAyMTIgUTE1NCAyMzQgMTI2IDIzMCBRMTEyIDIyNCAxMjQgMjA2IFExNDIgMTg0IDE0OCAxNTIgWiIgZmlsbD0idXJsKCNidENvYXQpIiBzdHJva2U9IiMzYjE5MDYiIHN0cm9rZS13aWR0aD0iNC40IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+PHBhdGggZD0iTTE2MiAxNDYgUTE3MiAxNzQgMTU4IDIwNiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmVmM2M3IiBzdHJva2Utd2lkdGg9IjIuNiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjYyIi8+PHBhdGggZD0iTTEyMiAyMjYgTDExMiAyMzggTTEzMiAyMzAgTDEyNiAyNDIgTTE0NCAyMjkgTDE0MiAyNDIgTTE1NCAyMjUgTDE1NyAyMzYiIHN0cm9rZT0iIzE4MTgxYiIgc3Ryb2tlLXdpZHRoPSIzLjYiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjxnIGZpbGw9IiMxYzE5MTciIG9wYWNpdHk9IjAuOTIiPjxlbGxpcHNlIGN4PSIxMTIiIGN5PSIxMDAiIHJ4PSI0LjUiIHJ5PSIzLjQiLz48ZWxsaXBzZSBjeD0iMTMyIiBjeT0iOTMiIHJ4PSI1LjIiIHJ5PSIzLjUiLz48ZWxsaXBzZSBjeD0iMTUyIiBjeT0iOTkiIHJ4PSI0LjYiIHJ5PSIzLjQiLz48ZWxsaXBzZSBjeD0iOTgiIGN5PSIxMTYiIHJ4PSI0LjQiIHJ5PSIzLjIiLz48ZWxsaXBzZSBjeD0iMTE4IiBjeT0iMTEwIiByeD0iNC44IiByeT0iMy40Ii8+PGVsbGlwc2UgY3g9IjE0MiIgY3k9IjExMiIgcng9IjUiIHJ5PSIzLjUiLz48ZWxsaXBzZSBjeD0iMTY0IiBjeT0iMTE0IiByeD0iNC40IiByeT0iMy4yIi8+PGVsbGlwc2UgY3g9IjE3NCIgY3k9IjEyOCIgcng9IjQiIHJ5PSIzIi8+PGNpcmNsZSBjeD0iODgiIGN5PSIxNTIiIHI9IjMuNiIvPjxjaXJjbGUgY3g9Ijc4IiBjeT0iMTY4IiByPSIzLjQiLz48Y2lyY2xlIGN4PSI3MCIgY3k9IjE4NiIgcj0iMy4yIi8+PGNpcmNsZSBjeD0iMTY4IiBjeT0iMTU2IiByPSIzLjgiLz48Y2lyY2xlIGN4PSIxNjQiIGN5PSIxNzYiIHI9IjMuNSIvPjxjaXJjbGUgY3g9IjE1NCIgY3k9IjE5NiIgcj0iMy4zIi8+PGNpcmNsZSBjeD0iMTQyIiBjeT0iMjEwIiByPSIyLjgiLz48L2c+PHBhdGggZD0iTTk4IDEzNCBRODggMTA4IDExNCAxMjAgWiIgZmlsbD0idXJsKCNidENvYXQpIiBzdHJva2U9IiMzYjE5MDYiIHN0cm9rZS13aWR0aD0iNCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxwYXRoIGQ9Ik0xMDAgMTI4IFE5NiAxMTggMTA4IDEyMiBaIiBmaWxsPSIjZmVmM2M3IiBvcGFjaXR5PSIwLjcyIi8+PHBhdGggZD0iTTE2MiAxMzQgUTE3MiAxMDggMTQ2IDEyMCBaIiBmaWxsPSJ1cmwoI2J0Q29hdCkiIHN0cm9rZT0iIzNiMTkwNiIgc3Ryb2tlLXdpZHRoPSI0IiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+PHBhdGggZD0iTTE2MCAxMjggUTE2NCAxMTggMTUyIDEyMiBaIiBmaWxsPSIjZmVmM2M3IiBvcGFjaXR5PSIwLjcyIi8+PHBhdGggZD0iTTk0IDE0NiBROTggMTE2IDEzMCAxMTYgUTE2MiAxMTYgMTY2IDE0NiBRMTY0IDE3OCAxMzAgMTg4IFE5NiAxNzggOTQgMTQ2IFoiIGZpbGw9InVybCgjYnRDb2F0KSIgc3Ryb2tlPSIjM2IxOTA2IiBzdHJva2Utd2lkdGg9IjQuNCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPjxlbGxpcHNlIGN4PSIxMTAiIGN5PSIxNjQiIHJ4PSIxMCIgcnk9IjciIGZpbGw9IiNmZWYzYzciIG9wYWNpdHk9IjAuNjUiLz48ZWxsaXBzZSBjeD0iMTUwIiBjeT0iMTY0IiByeD0iMTAiIHJ5PSI3IiBmaWxsPSIjZmVmM2M3IiBvcGFjaXR5PSIwLjY1Ii8+PHBhdGggZD0iTTExMyAxNTEgUTExMCAxNjMgMTE3IDE3MiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjMTgxODFiIiBzdHJva2Utd2lkdGg9IjMuOCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+PHBhdGggZD0iTTE0NyAxNTEgUTE1MCAxNjMgMTQzIDE3MiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjMTgxODFiIiBzdHJva2Utd2lkdGg9IjMuOCIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+PGcgZmlsbD0iIzE4MTgxYiI+PGNpcmNsZSBjeD0iMTE2IiBjeT0iMTM0IiByPSIyIi8+PGNpcmNsZSBjeD0iMTIzIiBjeT0iMTI4IiByPSIyLjIiLz48Y2lyY2xlIGN4PSIxMzAiIGN5PSIxMzEiIHI9IjIuMiIvPjxjaXJjbGUgY3g9IjEzNyIgY3k9IjEyOCIgcj0iMi4yIi8+PGNpcmNsZSBjeD0iMTQ0IiBjeT0iMTM0IiByPSIyIi8+PGNpcmNsZSBjeD0iMTIwIiBjeT0iMTQwIiByPSIxLjgiLz48Y2lyY2xlIGN4PSIxNDAiIGN5PSIxNDAiIHI9IjEuOCIvPjwvZz48ZyBmaWx0ZXI9InVybCgjYnRHbG93KSI+PHBhdGggZD0iTTEwMyAxNDQgUTExNCAxMzYgMTI1IDE0NiBRMTE0IDE1MyAxMDMgMTQ0IFoiIGZpbGw9InVybCgjYnRFeWUpIiBzdHJva2U9IiMxODE4MWIiIHN0cm9rZS13aWR0aD0iMi41Ii8+PHBhdGggZD0iTTE1NyAxNDQgUTE0NiAxMzYgMTM1IDE0NiBRMTQ2IDE1MyAxNTcgMTQ0IFoiIGZpbGw9InVybCgjYnRFeWUpIiBzdHJva2U9IiMxODE4MWIiIHN0cm9rZS13aWR0aD0iMi41Ii8+PC9nPjxjaXJjbGUgY3g9IjExNSIgY3k9IjE0NSIgcj0iMi4yIiBmaWxsPSIjZmVmOWMzIi8+PGNpcmNsZSBjeD0iMTQ1IiBjeT0iMTQ1IiByPSIyLjIiIGZpbGw9IiNmZWY5YzMiLz48cGF0aCBkPSJNMTAwIDEzNyBMMTI0IDE0NCBNMTYwIDEzNyBMMTM2IDE0NCIgc3Ryb2tlPSIjMWMxOTE3IiBzdHJva2Utd2lkdGg9IjMuMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIi8+PHBvbHlnb24gcG9pbnRzPSIxMjIsMTU1IDEzOCwxNTUgMTMwLDE2MyIgZmlsbD0iIzE4MTgxYiIvPjxwYXRoIGQ9Ik0xMTMgMTY2IFExMzAgMTYwIDE0NyAxNjYgUTE0MyAxODQgMTMwIDE4NSBRMTE3IDE4NCAxMTMgMTY2IFoiIGZpbGw9IiM0NTBhMGEiIHN0cm9rZT0iIzE4MTgxYiIgc3Ryb2tlLXdpZHRoPSIzIi8+PHBhdGggZD0iTTEyMSAxNzkgUTEzMCAxNzEgMTM5IDE3OSBaIiBmaWxsPSIjZTExZDQ4Ii8+PHBvbHlnb24gcG9pbnRzPSIxMTYsMTY2IDEyMCwxNzYgMTI0LDE2NiIgZmlsbD0iI2ZmZmJlYiIvPjxwb2x5Z29uIHBvaW50cz0iMTM2LDE2NiAxNDAsMTc2IDE0NCwxNjYiIGZpbGw9IiNmZmZiZWIiLz48cG9seWdvbiBwb2ludHM9IjEyNSwxNjUgMTI3LjUsMTcwIDEzMCwxNjUgMTMyLjUsMTcwIDEzNSwxNjUiIGZpbGw9IiNmZWYzYzciLz48Y2lyY2xlIGN4PSI0OCIgY3k9IjE2NiIgcj0iMi4yIiBmaWxsPSIjZmI5MjNjIiBvcGFjaXR5PSIwLjgiLz48Y2lyY2xlIGN4PSIyMTIiIGN5PSIxNTgiIHI9IjIiIGZpbGw9IiNmZGUwNDciIG9wYWNpdHk9IjAuOCIvPjwvc3ZnPg==","roaringflame":"data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNjAgMjYwIj4KICA8ZGVmcz4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0icmZfYXVyYSIgY3g9IjEzMCIgY3k9IjExMiIgcj0iMTI2IiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZWYwOGEiIHN0b3Atb3BhY2l0eT0iMC43MiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjMwJSIgc3RvcC1jb2xvcj0iI2Y5NzMxNiIgc3RvcC1vcGFjaXR5PSIwLjQ1Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iNjUlIiBzdG9wLWNvbG9yPSIjZGMyNjI2IiBzdG9wLW9wYWNpdHk9IjAuMTgiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjNDUwYTBhIiBzdG9wLW9wYWNpdHk9IjAiLz4KICAgIDwvcmFkaWFsR3JhZGllbnQ+CiAgICA8bGluZWFyR3JhZGllbnQgaWQ9InJmX2ZsYW1lX291dGVyIiB4MT0iMTMwIiB5MT0iOCIgeDI9IjEzMCIgeTI9IjE0MCIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjN2YxZDFkIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMzUlIiBzdG9wLWNvbG9yPSIjZGMyNjI2Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iNzIlIiBzdG9wLWNvbG9yPSIjZWE1ODBjIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2Y1OWUwYiIvPgogICAgPC9saW5lYXJHcmFkaWVudD4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0icmZfZmxhbWVfbWlkIiB4MT0iMTMwIiB5MT0iMjIiIHgyPSIxMzAiIHkyPSIxMzAiIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIj4KICAgICAgPHN0b3Agb2Zmc2V0PSIwJSIgc3RvcC1jb2xvcj0iI2VhNTgwYyIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjQ1JSIgc3RvcC1jb2xvcj0iI2Y5NzMxNiIvPgogICAgICA8c3RvcCBvZmZzZXQ9Ijg1JSIgc3RvcC1jb2xvcj0iI2ZiYmYyNCIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEwMCUiIHN0b3AtY29sb3I9IiNmZWYwOGEiLz4KICAgIDwvbGluZWFyR3JhZGllbnQ+CiAgICA8bGluZWFyR3JhZGllbnQgaWQ9InJmX2ZsYW1lX2NvcmUiIHgxPSIxMzAiIHkxPSI0MiIgeDI9IjEzMCIgeTI9IjEyMiIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmFjYzE1Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iNTUlIiBzdG9wLWNvbG9yPSIjZmVmMDhhIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2ZmZmZmZiIvPgogICAgPC9saW5lYXJHcmFkaWVudD4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0icmZfc2tpbiIgeDE9IjEzMCIgeTE9Ijc4IiB4Mj0iMTMwIiB5Mj0iMjMyIiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiM3YzJkMTIiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIzMiUiIHN0b3AtY29sb3I9IiM1YTFlMTAiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI3MCUiIHN0b3AtY29sb3I9IiMzYzEzMGEiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjMWYwYTA2Ii8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogICAgPGxpbmVhckdyYWRpZW50IGlkPSJyZl9za2luX2hpIiB4MT0iNzAiIHkxPSI5MCIgeDI9IjE5MCIgeTI9IjIwMCIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjOWEzNDEyIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNTAlIiBzdG9wLWNvbG9yPSIjNWMxZjExIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzJiMGQwNyIvPgogICAgPC9saW5lYXJHcmFkaWVudD4KICAgIDxyYWRpYWxHcmFkaWVudCBpZD0icmZfYmVsbHkiIGN4PSIxMzAiIGN5PSIxODYiIHI9IjU2IiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZmZmZmYiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxOCUiIHN0b3AtY29sb3I9IiNmZWYwOGEiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI0OCUiIHN0b3AtY29sb3I9IiNmOTczMTYiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI4MCUiIHN0b3AtY29sb3I9IiM5YTM0MTIiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjNDMxNDA3Ii8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPGxpbmVhckdyYWRpZW50IGlkPSJyZl9ob3JuIiB4MT0iOTAiIHkxPSI1NCIgeDI9IjE3MCIgeTI9IjExMiIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjNDUxYTAzIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNDUlIiBzdG9wLWNvbG9yPSIjMWMwZjBhIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iODUlIiBzdG9wLWNvbG9yPSIjNTcyNjEyIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzBkMDYwNCIvPgogICAgPC9saW5lYXJHcmFkaWVudD4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0icmZfaGVhZCIgeDE9IjEzMCIgeTE9IjU2IiB4Mj0iMTMwIiB5Mj0iMTMyIiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNlZjQ0NDQiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI0NSUiIHN0b3AtY29sb3I9IiNiOTFjMWMiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjNTgxMDEwIi8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogICAgPGxpbmVhckdyYWRpZW50IGlkPSJyZl9tYXciIHgxPSIxMzAiIHkxPSI5MCIgeDI9IjEzMCIgeTI9IjE0NCIgZ3JhZGllbnRVbml0cz0idXNlclNwYWNlT25Vc2UiPgogICAgICA8c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjZmVmMDhhIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iNDUlIiBzdG9wLWNvbG9yPSIjZjk3MzE2Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iODUlIiBzdG9wLWNvbG9yPSIjOTkxYjFiIi8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzQ1MGEwYSIvPgogICAgPC9saW5lYXJHcmFkaWVudD4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0icmZfbGF2YV9wb29sIiB4MT0iMTMwIiB5MT0iMjEyIiB4Mj0iMTMwIiB5Mj0iMjQ2IiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiNmZWYwOGEiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIzNSUiIHN0b3AtY29sb3I9IiNmOTczMTYiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSI3NSUiIHN0b3AtY29sb3I9IiNiOTFjMWMiLz4KICAgICAgPHN0b3Agb2Zmc2V0PSIxMDAlIiBzdG9wLWNvbG9yPSIjNDUwYTBhIi8+CiAgICA8L2xpbmVhckdyYWRpZW50PgogICAgPHJhZGlhbEdyYWRpZW50IGlkPSJyZl9zaGFkb3ciIGN4PSIxMzAiIGN5PSIyMzIiIHI9Ijk2IiBncmFkaWVudFVuaXRzPSJ1c2VyU3BhY2VPblVzZSI+CiAgICAgIDxzdG9wIG9mZnNldD0iMCUiIHN0b3AtY29sb3I9IiMxYzA1MDIiIHN0b3Atb3BhY2l0eT0iMC45MiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjY1JSIgc3RvcC1jb2xvcj0iIzFjMDUwMiIgc3RvcC1vcGFjaXR5PSIwLjQ1Ii8+CiAgICAgIDxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iIzFjMDUwMiIgc3RvcC1vcGFjaXR5PSIwIi8+CiAgICA8L3JhZGlhbEdyYWRpZW50PgogICAgPGZpbHRlciBpZD0icmZfZ2xvdyIgeD0iLTMwJSIgeT0iLTMwJSIgd2lkdGg9IjE2MCUiIGhlaWdodD0iMTYwJSI+CiAgICAgIDxmZUdhdXNzaWFuQmx1ciBzdGREZXZpYXRpb249IjIuNiIgcmVzdWx0PSJiIi8+CiAgICAgIDxmZU1lcmdlPgogICAgICAgIDxmZU1lcmdlTm9kZSBpbj0iYiIvPgogICAgICAgIDxmZU1lcmdlTm9kZSBpbj0iU291cmNlR3JhcGhpYyIvPgogICAgICA8L2ZlTWVyZ2U+CiAgICA8L2ZpbHRlcj4KICAgIDxmaWx0ZXIgaWQ9InJmX2NyYWNrX2dsb3ciIHg9Ii0yMCUiIHk9Ii0yMCUiIHdpZHRoPSIxNDAlIiBoZWlnaHQ9IjE0MCUiPgogICAgICA8ZmVHYXVzc2lhbkJsdXIgc3RkRGV2aWF0aW9uPSIxLjQiIHJlc3VsdD0iYiIvPgogICAgICA8ZmVNZXJnZT4KICAgICAgICA8ZmVNZXJnZU5vZGUgaW49ImIiLz4KICAgICAgICA8ZmVNZXJnZU5vZGUgaW49IlNvdXJjZUdyYXBoaWMiLz4KICAgICAgPC9mZU1lcmdlPgogICAgPC9maWx0ZXI+CiAgPC9kZWZzPgoKICA8IS0tIEFtYmllbnQgYm9zcyBoZWF0IGF1cmEgLS0+CiAgPGNpcmNsZSBjeD0iMTMwIiBjeT0iMTEyIiByPSIxMjQiIGZpbGw9InVybCgjcmZfYXVyYSkiLz4KCiAgPCEtLSBHcm91bmQgc2hhZG93ICYgbW9sdGVuIHBvb2wgLS0+CiAgPGVsbGlwc2UgY3g9IjEzMCIgY3k9IjIzMyIgcng9Ijk0IiByeT0iMTgiIGZpbGw9InVybCgjcmZfc2hhZG93KSIvPgogIDxlbGxpcHNlIGN4PSIxMzAiIGN5PSIyMjkiIHJ4PSI3NiIgcnk9IjExIiBmaWxsPSJ1cmwoI3JmX2xhdmFfcG9vbCkiIG9wYWNpdHk9IjAuOSIvPgoKICA8IS0tIFJvYXJpbmcgamFnZ2VkIGZsYW1lIG1hbmUgKG91dGVyIGNyaW1zb24tb3JhbmdlIGxheWVyKSAtLT4KICA8cGF0aCBkPSJNNTggMTM0IEMzOCAxMTggMjggOTYgNDIgNzggQzM2IDkyIDQ4IDk2IDUwIDg2IEM0MiA2NCA1NiA0NCA3NCAzNiBDNjggNTAgNzQgNTggODAgNDggQzc4IDI4IDk2IDE0IDExNCAyMiBDMTEwIDM0IDExOCA0MiAxMjQgMjggQzEyNiAxMCAxNDQgNiAxNDggMjYgQzE1NCAzOCAxNjIgMjggMTY2IDE2IEMxODIgMjAgMTkyIDM4IDE4NCA1NiBDMTkyIDUwIDE5OCA0MiAyMDAgMzIgQzIxNCA0NCAyMTggNjggMjA2IDg2IEMyMTQgODIgMjIyIDc2IDIyNiA2OCBDMjMwIDkwIDIxOCAxMTYgMTk2IDEzNiBaIgogICAgICAgIGZpbGw9InVybCgjcmZfZmxhbWVfb3V0ZXIpIiBzdHJva2U9IiM0NTBhMGEiIHN0cm9rZS13aWR0aD0iMS4yIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CgogIDwhLS0gTWlkIGJsYXppbmcgZmxhbWUgdG9uZ3VlcyAtLT4KICA8cGF0aCBkPSJNNjggMTMyIEM1NCAxMTQgNDggOTQgNjAgNzYgQzYwIDg4IDY2IDkwIDcwIDgwIEM2NiA1OCA4MCAzOCA5OCAzMCBDOTQgNDYgMTAwIDUyIDEwNiA0MiBDMTA4IDI0IDEyNCAxNiAxMzIgMzAgQzEzOCAxNiAxNTYgMTggMTU4IDM2IEMxNjQgNDYgMTcyIDQwIDE3NCAyOCBDMTg4IDQwIDE5NCA2MiAxODQgODIgQzE5MiA3OCAxOTggNzIgMjAwIDYyIEMyMDYgODIgMTk4IDExMiAxODQgMTMyIFoiCiAgICAgICAgZmlsbD0idXJsKCNyZl9mbGFtZV9taWQpIi8+CgogIDwhLS0gSW5uZXIgd2hpdGUtaG90IGZsYW1lIGNyb3duIC0tPgogIDxwYXRoIGQ9Ik04NCAxMjQgQzc0IDEwNiA3NiA4NCA4OCA2OCBDODggODAgOTQgODIgOTggNzIgQzEwMCA1MiAxMTQgNDAgMTI0IDUyIEMxMjggMzYgMTQyIDM2IDE0NiA1MiBDMTU0IDQ0IDE2NiA1MCAxNjYgNjggQzE3MiA3OCAxNzggNzIgMTgyIDY0IEMxODYgODIgMTgyIDEwOCAxNzAgMTI0IFoiCiAgICAgICAgZmlsbD0idXJsKCNyZl9mbGFtZV9jb3JlKSIgb3BhY2l0eT0iMC45MiIvPgoKICA8IS0tIFZvbGNhbmljIHNob3VsZGVyIHNwaWtlcyAoYmVoaW5kIG1hc3NpdmUgc2hvdWxkZXJzKSAtLT4KICA8cG9seWdvbiBwb2ludHM9IjU2LDE0NCAzOCwxMTIgNjgsMTI4IiBmaWxsPSIjMmMwZjA4IiBzdHJva2U9IiNmOTczMTYiIHN0cm9rZS13aWR0aD0iMS4yIi8+CiAgPHBvbHlnb24gcG9pbnRzPSIyMDQsMTQ0IDIyMiwxMTIgMTkyLDEyOCIgZmlsbD0iIzJjMGYwOCIgc3Ryb2tlPSIjZjk3MzE2IiBzdHJva2Utd2lkdGg9IjEuMiIvPgogIDxwb2x5Z29uIHBvaW50cz0iNjYsMTMwIDUyLDEwMiA3OCwxMTgiIGZpbGw9IiMzYzE1MGEiIHN0cm9rZT0iI2ZiOTIzYyIgc3Ryb2tlLXdpZHRoPSIxIi8+CiAgPHBvbHlnb24gcG9pbnRzPSIxOTQsMTMwIDIwOCwxMDIgMTgyLDExOCIgZmlsbD0iIzNjMTUwYSIgc3Ryb2tlPSIjZmI5MjNjIiBzdHJva2Utd2lkdGg9IjEiLz4KCiAgPCEtLSBIaW5kIGxlZ3MgcGxhbnRlZCBpbiBjYW55b24gLS0+CiAgPHBhdGggZD0iTTkwIDE5OCBMNzYgMjMyIEw5OCAyMzIgTDExMCAyMDQgWiIgZmlsbD0iIzIzMGIwNiIgc3Ryb2tlPSIjMTIwNDAyIiBzdHJva2Utd2lkdGg9IjEuOCIvPgogIDxwYXRoIGQ9Ik0xNzAgMTk4IEwxODQgMjMyIEwxNjIgMjMyIEwxNTAgMjA0IFoiIGZpbGw9IiMyMzBiMDYiIHN0cm9rZT0iIzEyMDQwMiIgc3Ryb2tlLXdpZHRoPSIxLjgiLz4KCiAgPCEtLSBNYXNzaXZlIG11c2N1bGFyIHRvcnNvIC0tPgogIDxwYXRoIGQ9Ik03MiAxMjYgUTEzMCAxMDAgMTg4IDEyNiBMMTk2IDE3NiBRMTc4IDIxNCAxMzAgMjIwIFE4MiAyMTQgNjQgMTc2IFoiCiAgICAgICAgZmlsbD0idXJsKCNyZl9za2luKSIgc3Ryb2tlPSIjMWEwNjAzIiBzdHJva2Utd2lkdGg9IjIuNiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgoKICA8IS0tIEdsb3dpbmcgbW9sdGVuIGNoZXN0ICYgYmVsbHkgY29yZSAtLT4KICA8cGF0aCBkPSJNOTIgMTQyIFExMzAgMTI4IDE2OCAxNDIgTDE2NCAxOTAgUTEzMCAyMTIgOTYgMTkwIFoiCiAgICAgICAgZmlsbD0idXJsKCNyZl9iZWxseSkiIG9wYWNpdHk9IjAuOTQiLz4KICA8IS0tIERhcmsgb2JzaWRpYW4gcGVjdG9yYWwgcGxhdGVzIGZsYW5raW5nIHRoZSBtb2x0ZW4gY29yZSAtLT4KICA8cGF0aCBkPSJNNzQgMTMyIFExMDQgMTI4IDEyNiAxNDQgUTExMiAxNjQgODAgMTU2IFoiIGZpbGw9IiM0NTE1MGMiIHN0cm9rZT0iIzFhMDYwMyIgc3Ryb2tlLXdpZHRoPSIxLjgiIG9wYWNpdHk9IjAuODgiLz4KICA8cGF0aCBkPSJNMTg2IDEzMiBRMTU2IDEyOCAxMzQgMTQ0IFExNDggMTY0IDE4MCAxNTYgWiIgZmlsbD0iIzQ1MTUwYyIgc3Ryb2tlPSIjMWEwNjAzIiBzdHJva2Utd2lkdGg9IjEuOCIgb3BhY2l0eT0iMC44OCIvPgogIDwhLS0gTW9sdGVuIGhlYXJ0IGNvcmUgc2xpdCAtLT4KICA8cGF0aCBkPSJNMTE2IDE1NCBMMTMwIDE0OCBMMTQ0IDE1NCBMMTMwIDE2NCBaIiBmaWxsPSIjZmVmMDhhIiBmaWx0ZXI9InVybCgjcmZfZ2xvdykiIG9wYWNpdHk9IjAuOTUiLz4KCiAgPCEtLSBMZWZ0IG1hc3NpdmUgYXJtICYgcm9jay1maXN0IC0tPgogIDxwYXRoIGQ9Ik03NiAxMjYgQzQ2IDEzMiAzMCAxNTggMjYgMTk0IEwyMCAyMjQgTDYwIDIyNiBMNjggMTkyIEM3MiAxNzQgODIgMTYwIDkyIDE1MCBaIgogICAgICAgIGZpbGw9InVybCgjcmZfc2tpbl9oaSkiIHN0cm9rZT0iIzFhMDYwMyIgc3Ryb2tlLXdpZHRoPSIyLjYiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8IS0tIExlZnQgc2hvdWxkZXIgcmltIGhpZ2hsaWdodCAtLT4KICA8cGF0aCBkPSJNNDAgMTU2IEM0NiAxMzggNjIgMTMwIDc4IDEyOCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZmI5MjNjIiBzdHJva2Utd2lkdGg9IjIiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgb3BhY2l0eT0iMC43Ii8+CiAgPCEtLSBMZWZ0IGtudWNrbGVzIC8gY2xhd3MgLS0+CiAgPHBhdGggZD0iTTE4IDIyMCBMMjYgMjMyIEwzNCAyMjIgTDQyIDIzMyBMNTAgMjIyIEw1OCAyMzEgTDYyIDIxOCBaIiBmaWxsPSIjMWMwODA0IiBzdHJva2U9IiNmOTczMTYiIHN0cm9rZS13aWR0aD0iMS4xIi8+CgogIDwhLS0gUmlnaHQgbWFzc2l2ZSBhcm0gJiByb2NrLWZpc3QgLS0+CiAgPHBhdGggZD0iTTE4NCAxMjYgQzIxNCAxMzIgMjMwIDE1OCAyMzQgMTk0IEwyNDAgMjI0IEwyMDAgMjI2IEwxOTIgMTkyIEMxODggMTc0IDE3OCAxNjAgMTY4IDE1MCBaIgogICAgICAgIGZpbGw9InVybCgjcmZfc2tpbl9oaSkiIHN0cm9rZT0iIzFhMDYwMyIgc3Ryb2tlLXdpZHRoPSIyLjYiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz4KICA8IS0tIFJpZ2h0IHNob3VsZGVyIHJpbSBoaWdobGlnaHQgLS0+CiAgPHBhdGggZD0iTTIyMCAxNTYgQzIxNCAxMzggMTk4IDEzMCAxODIgMTI4IiBmaWxsPSJub25lIiBzdHJva2U9IiNmYjkyM2MiIHN0cm9rZS13aWR0aD0iMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBvcGFjaXR5PSIwLjciLz4KICA8IS0tIFJpZ2h0IGtudWNrbGVzIC8gY2xhd3MgLS0+CiAgPHBhdGggZD0iTTI0MiAyMjAgTDIzNCAyMzIgTDIyNiAyMjIgTDIxOCAyMzMgTDIxMCAyMjIgTDIwMiAyMzEgTDE5OCAyMTggWiIgZmlsbD0iIzFjMDgwNCIgc3Ryb2tlPSIjZjk3MzE2IiBzdHJva2Utd2lkdGg9IjEuMSIvPgoKICA8IS0tIEdsb3dpbmcgbWFnbWEgY3JhY2tzIGFjcm9zcyB0b3JzbyBhbmQgYXJtcyAtLT4KICA8ZyBzdHJva2U9IiNmZGUwNDciIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIgZmlsbD0ibm9uZSIgZmlsdGVyPSJ1cmwoI3JmX2NyYWNrX2dsb3cpIj4KICAgIDxwYXRoIGQ9Ik03NiAxNDAgTDYwIDE1OCBMNDYgMTY4IEw1MCAxOTIgTDM2IDIxMiIgc3Ryb2tlLXdpZHRoPSIyLjIiLz4KICAgIDxwYXRoIGQ9Ik02MCAxNTggTDcwIDE3NCIgc3Ryb2tlLXdpZHRoPSIxLjQiLz4KICAgIDxwYXRoIGQ9Ik00NiAxNjggTDM0IDE4NCIgc3Ryb2tlLXdpZHRoPSIxLjMiLz4KICAgIDxwYXRoIGQ9Ik0xODQgMTQwIEwyMDAgMTU4IEwyMTQgMTY4IEwyMTAgMTkyIEwyMjQgMjEyIiBzdHJva2Utd2lkdGg9IjIuMiIvPgogICAgPHBhdGggZD0iTTIwMCAxNTggTDE5MCAxNzQiIHN0cm9rZS13aWR0aD0iMS40Ii8+CiAgICA8cGF0aCBkPSJNMjE0IDE2OCBMMjI2IDE4NCIgc3Ryb2tlLXdpZHRoPSIxLjMiLz4KICAgIDxwYXRoIGQ9Ik05MCAxNjAgTDEwOCAxNjggTDEzMCAxNjQgTDE1MiAxNjggTDE3MCAxNjAiIHN0cm9rZS13aWR0aD0iMiIvPgogICAgPHBhdGggZD0iTTExMCAxNjggTDEwNCAxOTAgTDExNCAyMDYiIHN0cm9rZS13aWR0aD0iMS42Ii8+CiAgICA8cGF0aCBkPSJNMTUwIDE2OCBMMTU2IDE5MCBMMTQ2IDIwNiIgc3Ryb2tlLXdpZHRoPSIxLjYiLz4KICAgIDxwYXRoIGQ9Ik0xMzAgMTY0IEwxMzAgMjAyIiBzdHJva2Utd2lkdGg9IjEuOCIvPgogICAgPHBhdGggZD0iTTg0IDE4MiBMOTggMTg2IiBzdHJva2Utd2lkdGg9IjEuNCIvPgogICAgPHBhdGggZD0iTTE3NiAxODIgTDE2MiAxODYiIHN0cm9rZS13aWR0aD0iMS40Ii8+CiAgPC9nPgogIDwhLS0gQ3Jpc3AgaG90IHdoaXRlIGNlbnRlcnMgb24gcHJpbWFyeSBhcm0gY3JhY2tzIC0tPgogIDxnIHN0cm9rZT0iI2ZlZjljMyIgc3Ryb2tlLXdpZHRoPSIwLjkiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgZmlsbD0ibm9uZSIgb3BhY2l0eT0iMC45Ij4KICAgIDxwYXRoIGQ9Ik03NCAxNDIgTDYwIDE1OCBMNDggMTY4IEw1MCAxOTAiLz4KICAgIDxwYXRoIGQ9Ik0xODYgMTQyIEwyMDAgMTU4IEwyMTIgMTY4IEwyMTAgMTkwIi8+CiAgICA8cGF0aCBkPSJNMTA4IDE2OCBMMTMwIDE2NCBMMTUyIDE2OCIvPgogIDwvZz4KCiAgPCEtLSBTd2VwdCBkZW1vbmljIHJhbSBob3JucyAobGF5ZXJlZCBiZWhpbmQgJiBiZXNpZGUgc2t1bGwpIC0tPgogIDxwYXRoIGQ9Ik0xMDIgODIgQzc2IDU4IDU0IDY4IDU4IDk4IEM2MCAxMTIgNzIgMTE4IDgyIDExMiBDNzQgMTA2IDcyIDkyIDgwIDg2IEM4OCA4MCA5NiA4NiAxMDIgOTIgWiIKICAgICAgICBmaWxsPSJ1cmwoI3JmX2hvcm4pIiBzdHJva2U9IiMwZDA0MDIiIHN0cm9rZS13aWR0aD0iMi4yIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPHBhdGggZD0iTTY4IDc4IFE3OCA3MiA5MCA4MCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjOWEzNDEyIiBzdHJva2Utd2lkdGg9IjEuMyIgb3BhY2l0eT0iMC44Ii8+CiAgPHBhdGggZD0iTTYzIDkyIFE3MSA4OCA3OCA5MiIgZmlsbD0ibm9uZSIgc3Ryb2tlPSIjZjk3MzE2IiBzdHJva2Utd2lkdGg9IjEiIG9wYWNpdHk9IjAuNjUiLz4KCiAgPHBhdGggZD0iTTE1OCA4MiBDMTg0IDU4IDIwNiA2OCAyMDIgOTggQzIwMCAxMTIgMTg4IDExOCAxNzggMTEyIEMxODYgMTA2IDE4OCA5MiAxODAgODYgQzE3MiA4MCAxNjQgODYgMTU4IDkyIFoiCiAgICAgICAgZmlsbD0idXJsKCNyZl9ob3JuKSIgc3Ryb2tlPSIjMGQwNDAyIiBzdHJva2Utd2lkdGg9IjIuMiIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDxwYXRoIGQ9Ik0xOTIgNzggUTE4MiA3MiAxNzAgODAiIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzlhMzQxMiIgc3Ryb2tlLXdpZHRoPSIxLjMiIG9wYWNpdHk9IjAuOCIvPgogIDxwYXRoIGQ9Ik0xOTcgOTIgUTE4OSA4OCAxODIgOTIiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2Y5NzMxNiIgc3Ryb2tlLXdpZHRoPSIxIiBvcGFjaXR5PSIwLjY1Ii8+CgogIDwhLS0gRmllcmNlIGNyaW1zb24gZHJhZ29uLWRlbW9uIGhlYWQgJiBicm93IGNyZXN0IC0tPgogIDxwYXRoIGQ9Ik05OCA5MiBMOTIgNzYgTDEwOCA3NCBMMTE0IDU4IEwxMzAgNjggTDE0NiA1OCBMMTUyIDc0IEwxNjggNzYgTDE2MiA5MiBMMTcwIDExMiBMMTU0IDEzOCBMMTMwIDE0OCBMMTA2IDEzOCBMOTAgMTEyIFoiCiAgICAgICAgZmlsbD0idXJsKCNyZl9oZWFkKSIgc3Ryb2tlPSIjMWEwNTAzIiBzdHJva2Utd2lkdGg9IjIuNCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgogIDwhLS0gQnJvdyByaWRnZXMgZm9yIG1lbmFjaW5nIGV4cHJlc3Npb24gLS0+CiAgPHBhdGggZD0iTTEwMCA4NCBMMTI0IDk0IEwxMTggOTggTDk4IDkwIFoiIGZpbGw9IiM0NTBhMGEiLz4KICA8cGF0aCBkPSJNMTYwIDg0IEwxMzYgOTQgTDE0MiA5OCBMMTYyIDkwIFoiIGZpbGw9IiM0NTBhMGEiLz4KCiAgPCEtLSBHbG93aW5nIGZpZXJjZSBleWVzIC0tPgogIDxwb2x5Z29uIHBvaW50cz0iMTAzLDg4IDEyMiw5MyAxMTMsOTgiIGZpbGw9IiNmZWYwOGEiIGZpbHRlcj0idXJsKCNyZl9nbG93KSIvPgogIDxwb2x5Z29uIHBvaW50cz0iMTU3LDg4IDEzOCw5MyAxNDcsOTgiIGZpbGw9IiNmZWYwOGEiIGZpbHRlcj0idXJsKCNyZl9nbG93KSIvPgogIDxwb2x5Z29uIHBvaW50cz0iMTA4LDkxIDExOCw5NCAxMTIsOTYiIGZpbGw9IiNmZmZmZmYiLz4KICA8cG9seWdvbiBwb2ludHM9IjE1Miw5MSAxNDIsOTQgMTQ4LDk2IiBmaWxsPSIjZmZmZmZmIi8+CgogIDwhLS0gTm9zdHJpbHMgLS0+CiAgPHBhdGggZD0iTTEyMyAxMDIgTDEyNyAxMDYgTTEzNyAxMDIgTDEzMyAxMDYiIHN0cm9rZT0iIzJjMDcwNSIgc3Ryb2tlLXdpZHRoPSIyIiBzdHJva2UtbGluZWNhcD0icm91bmQiLz4KCiAgPCEtLSBXaWRlIHJvYXJpbmcgZmllcnkgbWF3IC0tPgogIDxwYXRoIGQ9Ik0xMDQgMTEyIFExMzAgOTggMTU2IDExMiBMMTUwIDEzOCBRMTMwIDE1MCAxMTAgMTM4IFoiCiAgICAgICAgZmlsbD0idXJsKCNyZl9tYXcpIiBzdHJva2U9IiMyYzA3MDUiIHN0cm9rZS13aWR0aD0iMi4yIiBzdHJva2UtbGluZWpvaW49InJvdW5kIi8+CiAgPCEtLSBJbm5lciBpbmNhbmRlc2NlbnQgdGhyb2F0IGdsb3cgLS0+CiAgPGVsbGlwc2UgY3g9IjEzMCIgY3k9IjEyNiIgcng9IjE0IiByeT0iMTIiIGZpbGw9IiNmZWYwOGEiIG9wYWNpdHk9IjAuODgiIGZpbHRlcj0idXJsKCNyZl9nbG93KSIvPgogIDwhLS0gRmllcnkgdG9uZ3VlIC0tPgogIDxwYXRoIGQ9Ik0xMTggMTM2IFExMzAgMTI0IDE0MiAxMzYgUTEzMCAxNDYgMTE4IDEzNiBaIiBmaWxsPSIjZWE1ODBjIiBzdHJva2U9IiM5YTM0MTIiIHN0cm9rZS13aWR0aD0iMC45Ii8+CgogIDwhLS0gVXBwZXIgZmFuZ3MgKHNoYXJwLCBwcm9taW5lbnQgb3V0ZXIgY2FuaW5lcykgLS0+CiAgPHBvbHlnb24gcG9pbnRzPSIxMDYsMTEyIDExMSwxMjYgMTE1LDExMCIgZmlsbD0iI2ZmZmZmZiIgc3Ryb2tlPSIjN2MyZDEyIiBzdHJva2Utd2lkdGg9IjAuOCIvPgogIDxwb2x5Z29uIHBvaW50cz0iMTE2LDEwOSAxMTksMTE3IDEyMywxMDciIGZpbGw9IiNmZWYzYzciLz4KICA8cG9seWdvbiBwb2ludHM9IjEyNCwxMDcgMTI3LDExNCAxMzAsMTA2IiBmaWxsPSIjZmVmM2M3Ii8+CiAgPHBvbHlnb24gcG9pbnRzPSIxMzAsMTA2IDEzMywxMTQgMTM2LDEwNyIgZmlsbD0iI2ZlZjNjNyIvPgogIDxwb2x5Z29uIHBvaW50cz0iMTM3LDEwNyAxNDEsMTE3IDE0NCwxMDkiIGZpbGw9IiNmZWYzYzciLz4KICA8cG9seWdvbiBwb2ludHM9IjE0NSwxMTAgMTQ5LDEyNiAxNTQsMTEyIiBmaWxsPSIjZmZmZmZmIiBzdHJva2U9IiM3YzJkMTIiIHN0cm9rZS13aWR0aD0iMC44Ii8+CgogIDwhLS0gTG93ZXIgZmFuZ3MgLS0+CiAgPHBvbHlnb24gcG9pbnRzPSIxMTIsMTM4IDExNiwxMjUgMTIwLDE0MSIgZmlsbD0iI2ZmZmZmZiIgc3Ryb2tlPSIjN2MyZDEyIiBzdHJva2Utd2lkdGg9IjAuOCIvPgogIDxwb2x5Z29uIHBvaW50cz0iMTIyLDE0MSAxMjUsMTM0IDEyOCwxNDMiIGZpbGw9IiNmZWYzYzciLz4KICA8cG9seWdvbiBwb2ludHM9IjEzMiwxNDMgMTM1LDEzNCAxMzgsMTQxIiBmaWxsPSIjZmVmM2M3Ii8+CiAgPHBvbHlnb24gcG9pbnRzPSIxNDAsMTQxIDE0NCwxMjUgMTQ4LDEzOCIgZmlsbD0iI2ZmZmZmZiIgc3Ryb2tlPSIjN2MyZDEyIiBzdHJva2Utd2lkdGg9IjAuOCIvPgoKICA8IS0tIExhdmEgc3BsYXNoICYgc3RlYW0gYXJvdW5kIGZpc3RzIC0tPgogIDxwYXRoIGQ9Ik0xMiAyMjQgUTI0IDIwMiAzNiAyMTggUTQ4IDIwNiA2MCAyMjIgUTY4IDIxNCA3OCAyMjggUTQyIDIzNCAxMiAyMjQgWiIgZmlsbD0iI2ZlZjNjNyIgb3BhY2l0eT0iMC41OCIvPgogIDxwYXRoIGQ9Ik0yNDggMjI0IFEyMzYgMjAyIDIyNCAyMTggUTIxMiAyMDYgMjAwIDIyMiBRMTkyIDIxNCAxODIgMjI4IFEyMTggMjM0IDI0OCAyMjQgWiIgZmlsbD0iI2ZlZjNjNyIgb3BhY2l0eT0iMC41OCIvPgogIDxwYXRoIGQ9Ik0xNiAyMjYgUTMyIDIxNiA0OCAyMjYgUTY0IDIxOCA4MiAyMzAiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2Y5NzMxNiIgc3Ryb2tlLXdpZHRoPSIyIiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9IjAuODUiLz4KICA8cGF0aCBkPSJNMjQ0IDIyNiBRMjI4IDIxNiAyMTIgMjI2IFExOTYgMjE4IDE3OCAyMzAiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2Y5NzMxNiIgc3Ryb2tlLXdpZHRoPSIyIiBzdHJva2UtbGluZWNhcD0icm91bmQiIG9wYWNpdHk9IjAuODUiLz4KCiAgPCEtLSBSaXNpbmcgZW1iZXJzICYgc3BhcmtzIC0tPgogIDxnIGZpbHRlcj0idXJsKCNyZl9nbG93KSI+CiAgICA8cG9seWdvbiBwb2ludHM9IjQ0LDU4IDQ3LDY0IDQxLDY0IiBmaWxsPSIjZmVmMDhhIiBvcGFjaXR5PSIwLjkiLz4KICAgIDxjaXJjbGUgY3g9IjI4IiBjeT0iMTA4IiByPSIyLjYiIGZpbGw9IiNmZGUwNDciIG9wYWNpdHk9IjAuODUiLz4KICAgIDxjaXJjbGUgY3g9IjIxNiIgY3k9IjU0IiByPSIzIiBmaWxsPSIjZmRlMDQ3IiBvcGFjaXR5PSIwLjkiLz4KICAgIDxwb2x5Z29uIHBvaW50cz0iMjMyLDEwMiAyMzUsMTA4IDIyOSwxMDgiIGZpbGw9IiNmYjkyM2MiIG9wYWNpdHk9IjAuODUiLz4KICAgIDxjaXJjbGUgY3g9IjcyIiBjeT0iMjQiIHI9IjIuMiIgZmlsbD0iI2ZlZjA4YSIgb3BhY2l0eT0iMC44NSIvPgogICAgPGNpcmNsZSBjeD0iMTkyIiBjeT0iMjQiIHI9IjIuNCIgZmlsbD0iI2ZiYmYyNCIgb3BhY2l0eT0iMC44NSIvPgogICAgPGNpcmNsZSBjeD0iMTMwIiBjeT0iMTQiIHI9IjIuOCIgZmlsbD0iI2ZlZjljMyIgb3BhY2l0eT0iMC45NSIvPgogICAgPGNpcmNsZSBjeD0iMzgiIGN5PSIxNTIiIHI9IjIiIGZpbGw9IiNmZGUwNDciIG9wYWNpdHk9IjAuNzUiLz4KICAgIDxjaXJjbGUgY3g9IjIyMiIgY3k9IjE1MiIgcj0iMiIgZmlsbD0iI2ZkZTA0NyIgb3BhY2l0eT0iMC43NSIvPgogIDwvZz4KPC9zdmc+"};

  // All 26 Normal Monsters with v0.9.0 Wave Progression
  const NORMAL_MONSTERS = [
    // W.1+ (8)
    { key: 'salamander', name: '파이어 살라멘더', art: 'salamander', accent: '#ff6b4a', weakness: 3, minWave: 1, atkTurns: 5, atkDmg: 8 },
    { key: 'currycat', name: '커리캣', art: 'currycat', accent: '#f29b38', weakness: 3, minWave: 1, atkTurns: 5, atkDmg: 10 },
    { key: 'orangerat', name: '오렌지레트', art: 'orangerat', accent: '#ffa534', weakness: 4, minWave: 1, atkTurns: 5, atkDmg: 8 },
    { key: 'limesalter', name: '라임솔터', art: 'limesalter', accent: '#b8cf36', weakness: 4, minWave: 1, atkTurns: 5, atkDmg: 9 },
    { key: 'squitling', name: '스퀴틀링', art: 'squitling', accent: '#7cd92c', weakness: 0, minWave: 1, atkTurns: 5, atkDmg: 8 },
    { key: 'almondeagle', name: '아몬드이글', art: 'almondeagle', accent: '#c9885b', weakness: 0, minWave: 1, atkTurns: 4, atkDmg: 10 },
    { key: 'crewcrab', name: '크루크랩', art: 'crewcrab', accent: '#2ea8e6', weakness: 2, minWave: 1, atkTurns: 5, atkDmg: 9 },
    { key: 'blumonkey', name: '블몽키', art: 'blumonkey', accent: '#2894f0', weakness: 2, minWave: 1, atkTurns: 5, atkDmg: 9 },
    // 초반 4지역 공용 몬스터 (4)
    { key: 'pycorpion', name: '파이콜피온', art: 'pycorpion', accent: '#d62818', weakness: 3, minWave: 6, atkTurns: 4, atkDmg: 11 },
    { key: 'thunderpion', name: '썬더피온', art: 'thunderpion', accent: '#f5b324', weakness: 4, minWave: 6, atkTurns: 4, atkDmg: 11 },
    { key: 'namonkey', name: '나몽키', art: 'namonkey', accent: '#2ec44d', weakness: 0, minWave: 6, atkTurns: 5, atkDmg: 9 },
    { key: 'sodawhale', name: '소다웨일', art: 'sodawhale', accent: '#6cc4db', weakness: 2, minWave: 6, atkTurns: 4, atkDmg: 11 },
    // 후르츠 아일랜드 몬스터 (3)
    { key: 'ollime', name: '올라임', art: 'ollime', accent: '#e39436', weakness: 4, minWave: 11, atkTurns: 5, atkDmg: 8 },
    { key: 'applepenguin', name: '애플펭귄', art: 'applepenguin', accent: '#d63b22', weakness: 4, minWave: 11, atkTurns: 5, atkDmg: 10 },
    { key: 'mangobird', name: '망고버드', art: 'mangobird', accent: '#f7a428', weakness: 4, minWave: 11, atkTurns: 4, atkDmg: 9 },
    // 망자의 카타콤 몬스터 (2)
    { key: 'catadskeleton', name: '카타드 스켈레톤', art: 'catadskeleton', accent: '#dfb87a', weakness: 1, minWave: 21, atkTurns: 4, atkDmg: 12 },
    { key: 'catadslime', name: '카타드 슬라임', art: 'catadslime', accent: '#df8636', weakness: 1, minWave: 21, atkTurns: 5, atkDmg: 11 },
    // 블랙페퍼 피라미드 몬스터 (2)
    { key: 'mummy', name: '미이라', art: 'mummy', accent: '#ddb67f', weakness: 0, minWave: 31, atkTurns: 4, atkDmg: 13 },
    { key: 'mummycat', name: '미이라캣', art: 'mummycat', accent: '#e3c28e', weakness: 0, minWave: 31, atkTurns: 4, atkDmg: 12 },
    // 샤인베리 정원 몬스터 (3)
    { key: 'brilly', name: '브릴리', art: 'brilly', accent: '#e5a08c', weakness: 0, minWave: 41, atkTurns: 4, atkDmg: 13 },
    { key: 'rosevine', name: '로즈바인', art: 'rosevine', accent: '#d68256', weakness: 3, minWave: 41, atkTurns: 4, atkDmg: 14 },
    { key: 'sundead', name: '선데드', art: 'sundead', accent: '#e5b368', weakness: 1, minWave: 41, atkTurns: 4, atkDmg: 14 },
    // 시나몬 광산 몬스터 (4)
    { key: 'rubyrock', name: '루비록', art: 'rubyrock', accent: '#ff4757', weakness: 3, minWave: 51, atkTurns: 4, atkDmg: 15 },
    { key: 'sapphirock', name: '사피록', art: 'sapphirock', accent: '#38bdf8', weakness: 2, minWave: 51, atkTurns: 4, atkDmg: 15 },
    { key: 'emerock', name: '에메록', art: 'emerock', accent: '#22c55e', weakness: 0, minWave: 51, atkTurns: 4, atkDmg: 15 },
    { key: 'diarock', name: '디아록', art: 'diarock', accent: '#7dd3fc', weakness: 1, minWave: 51, atkTurns: 4, atkDmg: 16 },
    // 소다 해협 몬스터 (1) — 일반 등장 및 5-3 보스 겸용
    { key: 'jetbird', name: '제트버드', art: 'jetbird', accent: '#38bdf8', weakness: 2, minWave: 61, atkTurns: 4, atkDmg: 16, bossAtkDmg: 26 },
    // W.71+ Honey Forest (3)
    { key: 'fluffyfox', name: '복슬여우', art: 'fluffyfox', accent: '#f97316', weakness: 1, minWave: 71, atkTurns: 4, atkDmg: 16 },
    { key: 'furwolf', name: '퍼울프', art: 'furwolf', accent: '#94a3b8', weakness: 3, minWave: 71, atkTurns: 4, atkDmg: 17 },
    { key: 'vbear', name: '브이베어', art: 'vbear', accent: '#c2703a', weakness: 2, minWave: 71, atkTurns: 4, atkDmg: 17 },
    // W.81+ Yogurt Mountain (3)
    { key: 'cookingbear', name: '쿠킹베어', art: 'cookingbear', accent: '#f8fafc', weakness: 4, minWave: 81, atkTurns: 4, atkDmg: 17 },
    { key: 'snowpangolin', name: '설산갑', art: 'snowpangolin', accent: '#93c5fd', weakness: 0, minWave: 81, atkTurns: 4, atkDmg: 18 },
    { key: 'snowfox', name: '설미호', art: 'snowfox', accent: '#e0f2fe', weakness: 1, minWave: 81, atkTurns: 4, atkDmg: 17 },
    // 증기의 숲 몬스터 (3) — 울루프는 5-3 보스 겸용
    { key: 'repanfu', name: '레판푸', art: 'repanfu', accent: '#dc2626', weakness: 3, minWave: 91, atkTurns: 4, atkDmg: 17 },
    { key: 'ulroof', name: '울루프', art: 'ulroof', accent: '#38bdf8', weakness: 2, minWave: 91, atkTurns: 4, atkDmg: 18, bossAtkDmg: 28 },
    { key: 'pigilpi', name: '피길피', art: 'pigilpi', accent: '#34d399', weakness: 0, minWave: 91, atkTurns: 4, atkDmg: 17 },
    // 고스트 포레스트 몬스터 (3)
    { key: 'undeadwolf', name: '언데드 울프', art: 'undeadwolf', accent: '#64748b', weakness: 1, minWave: 101, atkTurns: 4, atkDmg: 18 },
    { key: 'ghosaxe', name: '고스엑스', art: 'ghosaxe', accent: '#38bdf8', weakness: 1, minWave: 101, atkTurns: 4, atkDmg: 19 },
    { key: 'petarn', name: '페타른', art: 'petarn', accent: '#cbd5e1', weakness: 1, minWave: 101, atkTurns: 4, atkDmg: 18 },
    // 버번 협곡 몬스터 (4)
    { key: 'whiskeycoyote', name: '위스키 코요테', art: 'whiskeycoyote', accent: '#d97706', weakness: 3, minWave: 111, atkTurns: 4, atkDmg: 19 },
    { key: 'oakboar', name: '오크 보어', art: 'oakboar', accent: '#92400e', weakness: 4, minWave: 111, atkTurns: 4, atkDmg: 20 },
    { key: 'toximadillo', name: '톡시마딜로', art: 'toximadillo', accent: '#c026d3', weakness: 0, minWave: 111, atkTurns: 4, atkDmg: 19 },
    { key: 'bourbonta', name: '버번타', art: 'bourbonta', accent: '#f59e0b', weakness: 2, minWave: 111, atkTurns: 4, atkDmg: 20 },
  ];

  // 12 Dedicated Boss Monsters (소다 해협 보스 제트버드 · 증기의 숲 보스 울루프는 NORMAL_MONSTERS에서 보스 형태로 소환):
  // - 초반 4지역: 4원소 골렘 | 후르츠: 스위트 후르츠 골렘 | 카타콤: 카타드 나이트 | 피라미드: 자이언트 미이라
  // - 샤인베리: 나이트메어 펌킨 | 시나몬: 스톤 이터 | 꿀떡 숲: 자이언트 베어 | 요거트 설산: 태백호 | 고스트 포레스트: 루인드 나이트
  const BOSS_MONSTERS = [
    { key: 'peppergolem', name: '핫 페퍼 골렘', art: 'peppergolem', accent: '#e35d35', weakness: 3, minWave: 10, w10Golem: true, normalAtkDmg: 10, atkTurns: 4, atkDmg: 18 },
    { key: 'sourzestgolem', name: '사워 제스트 골렘', art: 'sourzestgolem', accent: '#f5b324', weakness: 4, minWave: 10, w10Golem: true, normalAtkDmg: 10, atkTurns: 4, atkDmg: 18 },
    { key: 'savorynutsgolem', name: '세이버리 너츠 골렘', art: 'savorynutsgolem', accent: '#8ec42e', weakness: 0, minWave: 10, w10Golem: true, normalAtkDmg: 10, atkTurns: 4, atkDmg: 18 },
    { key: 'chillingsodagolem', name: '칠링 소다 골렘', art: 'chillingsodagolem', accent: '#5cc4db', weakness: 2, minWave: 10, w10Golem: true, normalAtkDmg: 10, atkTurns: 4, atkDmg: 18 },
    { key: 'sweetfruitsgolem', name: '스위트 후르츠 골렘', art: 'sweetfruitsgolem', accent: '#cf447c', weakness: 4, minWave: 20, bossWave: 20, atkTurns: 4, atkDmg: 18 },
    { key: 'catadknight', name: '카타드 나이트', art: 'catadknight', accent: '#94a3b8', weakness: 1, minWave: 30, bossWave: 30, atkTurns: 4, atkDmg: 20 },
    { key: 'giantmummy', name: '자이언트 미이라', art: 'giantmummy', accent: '#b58350', weakness: 3, minWave: 40, bossWave: 40, atkTurns: 4, atkDmg: 21 },
    { key: 'nightmarepumpkin', name: '나이트메어 펌킨', art: 'nightmarepumpkin', accent: '#f26b1d', weakness: 1, minWave: 50, bossWave: 50, atkTurns: 4, atkDmg: 22 },
    { key: 'stoneeater', name: '스톤 이터', art: 'stoneeater', accent: '#f97316', weakness: 2, minWave: 60, bossWave: 60, atkTurns: 4, atkDmg: 24 },
    { key: 'giantbear', name: '자이언트 베어', art: 'giantbear', accent: '#b45309', weakness: 0, minWave: 80, bossWave: 80, atkTurns: 4, atkDmg: 27 },
    { key: 'taebaekho', name: '태백호', art: 'taebaekho', accent: '#e2e8f0', weakness: 0, minWave: 90, bossWave: 90, atkTurns: 4, atkDmg: 28 },
    { key: 'ruinedknight', name: '루인드 나이트', art: 'ruinedknight', accent: '#38bdf8', weakness: 1, minWave: 110, bossWave: 110, atkTurns: 4, atkDmg: 29 },
    { key: 'roaringflame', name: '포효하는 불꽃', art: 'roaringflame', accent: '#f97316', weakness: 3, minWave: 120, bossWave: 120, atkTurns: 4, atkDmg: 30 },
  ];

  function findMonsterBase(key) {
    return NORMAL_MONSTERS.find((m) => m.key === key) || BOSS_MONSTERS.find((m) => m.key === key) || NORMAL_MONSTERS[0];
  }

  // 구간별 필수 등장 몬스터 (해당 구간 웨이브마다 이 중 최소 1종 반드시 등장)
  const ZONE_GUARANTEED_MONSTERS = [
    { minWave: 11, maxWave: 20, keys: ['ollime', 'applepenguin', 'mangobird'] },
    { minWave: 21, maxWave: 30, keys: ['catadskeleton', 'catadslime'] },
    { minWave: 31, maxWave: 40, keys: ['mummy', 'mummycat'] },
    { minWave: 41, maxWave: 50, keys: ['brilly', 'rosevine', 'sundead'] },
    { minWave: 51, maxWave: 60, keys: ['rubyrock', 'sapphirock', 'emerock', 'diarock'] },
    { minWave: 61, maxWave: 70, keys: ['crewcrab', 'sodawhale', 'mangobird', 'jetbird'] },
    { minWave: 71, maxWave: 80, keys: ['fluffyfox', 'furwolf', 'vbear'] },
    { minWave: 81, maxWave: 90, keys: ['cookingbear', 'snowpangolin', 'snowfox'] },
    { minWave: 91, maxWave: 100, keys: ['repanfu', 'ulroof', 'pigilpi'] },
    { minWave: 101, maxWave: 110, keys: ['undeadwolf', 'ghosaxe', 'petarn'] },
    { minWave: 111, maxWave: 120, keys: ['whiskeycoyote', 'oakboar', 'toximadillo', 'bourbonta'] },
  ];

  // 각 랜드 5스테이지 3웨이브(5-3) 고정 보스 몬스터 배치
  const FIXED_BOSS_WAVES = {
    10: [
      { key: 'peppergolem', boss: false },
      { key: 'sourzestgolem', boss: false },
      { key: 'savorynutsgolem', boss: false },
      { key: 'chillingsodagolem', boss: false },
    ],
    20: [
      { key: 'ollime', boss: false },
      { key: 'sweetfruitsgolem', boss: true },
      { key: 'applepenguin', boss: false },
      { key: 'mangobird', boss: false },
    ],
    30: [
      { key: 'catadskeleton', boss: false },
      { key: 'catadknight', boss: true },
      { key: 'catadslime', boss: false },
      { key: 'catadskeleton', boss: false },
    ],
    40: [
      { key: 'mummy', boss: false },
      { key: 'giantmummy', boss: true },
      { key: 'mummycat', boss: false },
      { key: 'mummy', boss: false },
    ],
    50: [
      { key: 'brilly', boss: false },
      { key: 'nightmarepumpkin', boss: true },
      { key: 'rosevine', boss: false },
      { key: 'sundead', boss: false },
    ],
    60: [
      { key: 'rubyrock', boss: false },
      { key: 'stoneeater', boss: true },
      { key: 'sapphirock', boss: false },
      { key: 'emerock', boss: false },
    ],
    70: [
      { key: 'crewcrab', boss: false },
      { key: 'jetbird', boss: true },
      { key: 'sodawhale', boss: false },
      { key: 'mangobird', boss: false },
    ],
    80: [
      { key: 'fluffyfox', boss: false },
      { key: 'giantbear', boss: true },
      { key: 'vbear', boss: false },
      { key: 'furwolf', boss: false },
    ],
    90: [
      { key: 'cookingbear', boss: false },
      { key: 'taebaekho', boss: true },
      { key: 'snowpangolin', boss: false },
      { key: 'snowfox', boss: false },
    ],
    100: [
      { key: 'repanfu', boss: false },
      { key: 'ulroof', boss: true },
      { key: 'pigilpi', boss: false },
      { key: 'ulroof', boss: false },
    ],
    110: [
      { key: 'undeadwolf', boss: false },
      { key: 'ruinedknight', boss: true },
      { key: 'ghosaxe', boss: false },
      { key: 'petarn', boss: false },
    ],
    120: [
      { key: 'oakboar', boss: false },
      { key: 'roaringflame', boss: true },
      { key: 'toximadillo', boss: false },
      { key: 'bourbonta', boss: false },
    ],
  };

  let nextMonsterId = 1;

  // v0.24.0 15랜드·5서브스테이지 점진적 난이도 상승 공식 (공격력 10 고정 · ❤️ 3회 피격 · 15~20턴 마지노선 · 클리어률 ~40% 목표)
  const STAGE_DIFF_CFG = {
    waveBaseHp: [29, 33, 38], // 1랜드 1S 기준 W1: 290, W2: 330, W3: 270×2 (총 1,160)
    bossBaseHp: 52,           // 1랜드 보스 단독 520 → 15랜드 보스 단독 1,280 (3턴 고속 공격)
    landHpStep: 0.085,        // 랜드별 기본 성장폭
    lateLandHpAccel: 0.025,   // 5랜드(20칸급 동료 해금) 이후 가속 성장 (1랜드 1.00× → 5랜드 1.365× → 10랜드 1.915× → 15랜드 2.465×)
    subHpStep: 0.075,         // 서브 스테이지(1~5)별 점진 상승 (1S 1.00× → 5S 1.30×)
    nightmarePumpkinHpMult: 0.45,
    stoneEaterHpMult: 0.60,
    jetbirdHpMult: 0.12,
    giantBearHpMult: 0.60,
    ulroofHpMult: 0.78,
  };

  function createStageMonsterInstance(base, stage, waveInStage, isBoss, countInWave, slotIndex, subStage = 1) {
    const landIdx = Math.max(0, STAGES.findIndex((st) => st.id === stage?.id));
    const sub = Math.max(1, Math.min(LAND_SUBSTAGE_COUNT, Math.floor(Number(subStage) || 1)));
    const wIdx = Math.max(0, Math.min(STAGE_WAVE_COUNT - 1, Math.floor(Number(waveInStage) || 1) - 1));
    const landFactor = 1 + landIdx * STAGE_DIFF_CFG.landHpStep + Math.max(0, landIdx - 3) * STAGE_DIFF_CFG.lateLandHpAccel;
    const subFactor = 1 + (sub - 1) * STAGE_DIFF_CFG.subHpStep;
    const countScale = countInWave >= 3 ? 0.56 : countInWave === 2 ? 0.72 : 1.0;

    const bossGimmickMult = !isBoss
      ? 1.0
      : base.key === 'nightmarepumpkin'
        ? STAGE_DIFF_CFG.nightmarePumpkinHpMult
        : base.key === 'stoneeater'
          ? STAGE_DIFF_CFG.stoneEaterHpMult
          : base.key === 'jetbird'
            ? STAGE_DIFF_CFG.jetbirdHpMult
            : base.key === 'giantbear'
              ? STAGE_DIFF_CFG.giantBearHpMult
              : base.key === 'ulroof'
                ? STAGE_DIFF_CFG.ulroofHpMult
                : 1.0;

    const baseNormHp = STAGE_DIFF_CFG.waveBaseHp[wIdx] || 33;
    const rawMaxHp = isBoss
      ? Math.max(24, Math.round(STAGE_DIFF_CFG.bossBaseHp * landFactor * bossGimmickMult))
      : Math.max(18, Math.round(baseNormHp * landFactor * subFactor * countScale));
    const maxHp = rawMaxHp * STAT_SCALE;

    // 랜드 진행에 따른 점진적 공격 템포 가속:
    // 1~4랜드 5~6턴 → 5~9랜드 5턴 중심(5~6턴) → 10~15랜드 4~5턴 (보스 단독은 전 구간 3턴 고속 압박!)
    const baseTurns = base.atkTurns || 5;
    let atkTurns;
    if (isBoss) {
      atkTurns = 3;
    } else if (landIdx >= 9) {
      atkTurns = countInWave >= 2
        ? (((baseTurns + slotIndex + sub) % 2 === 0) ? 5 : 4)
        : (sub >= 3 ? 4 : 5);
    } else if (landIdx >= 4) {
      atkTurns = countInWave >= 2
        ? (((baseTurns + slotIndex) % 3 === 0) ? 6 : 5)
        : (sub >= 3 ? 5 : (baseTurns <= 4 ? 5 : 6));
    } else {
      atkTurns = countInWave >= 2
        ? (((baseTurns + slotIndex) % 2 === 0) ? 6 : 5)
        : (sub <= 2 ? 6 : (baseTurns <= 4 ? 5 : 6));
    }

    const atkDmg = 1; // 피격 횟수 단위 체력: 1회 공격당 ❤️ -1

    const normalCoins = 18; // 일반 18 / 보스 100 고정 (+ 스테이지 첫 클리어 보너스)
    const rewardCoins = isBoss ? 100 : normalCoins;

    return {
      id: nextMonsterId++,
      slotIndex,
      isBoss,
      key: base.key,
      name: isBoss ? `👑 ${base.name}` : base.name,
      art: base.art,
      accent: base.accent,
      weakness: base.weakness,
      atkTurns,
      turnsLeft: atkTurns,
      baseAtkDmg: atkDmg,
      atkDmg,
      maxHp,
      hp: maxHp,
      alive: true,
      healOnKill: 0,
      rewardCoins,
      rewardExp: 0,
      rewardScore: isBoss ? 800 + landIdx * 200 : 230 + landIdx * 60,
    };
  }

  function generateStageWave(stageOrId, waveInStage, subStage = 1) {
    const stage = typeof stageOrId === 'string' ? getStageById(stageOrId) : (stageOrId || STAGES[0]);
    const s = Math.max(1, Math.min(LAND_SUBSTAGE_COUNT, Math.floor(Number(subStage) || 1)));
    const w = Math.max(1, Math.min(STAGE_WAVE_COUNT, Math.floor(Number(waveInStage) || 1)));
    const isBossStage = s === LAND_SUBSTAGE_COUNT;
    let picks = [];
    if (isBossStage && w === STAGE_WAVE_COUNT) {
      // 보스 스테이지 3웨이브: 보스 단독 1마리 (빠른 3턴 공격!)
      const bossKey = stage.bossKey || stage.bossWave?.find((e) => e.boss)?.key || stage.monsters[0];
      picks = [{ base: findMonsterBase(bossKey), boss: true }];
    } else {
      // 일반 스테이지: W1=1, W2=1, W3=2 / 보스 스테이지: W1=2, W2=3
      const count = isBossStage
        ? (w === 1 ? 2 : 3)
        : (w === STAGE_WAVE_COUNT ? 2 : 1);
      const pool = stage.monsters.map((k) => findMonsterBase(k));
      const shuffled = [...pool].sort(() => Math.random() - 0.5);
      picks = Array.from({ length: count }, (_, idx) => ({
        base: shuffled[idx % shuffled.length],
        boss: false,
      }));
    }
    return picks.map((p, idx) => createStageMonsterInstance(p.base, stage, w, p.boss, picks.length, idx, s));
  }

  function generateWave(waveNum, stageId = 'chili_desert', subStage = 1) {
    return generateStageWave(stageId, waveNum, subStage);
  }

  // =========================================================================
  // 4. Overlay Attack Orb & Impact Particle FX Engine (#mp-fx-canvas)
  // =========================================================================

  class OverlayFxEngine {
    constructor(canvas, shellEl) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.shellEl = shellEl;
      this.width = 420;
      this.height = 680;
      this.dpr = 1;
      this.orbs = [];
      this.sparks = [];
      this.rings = [];
      this.floats = [];
    }

    resize() {
      if (!this.shellEl || !this.canvas) return;
      const rect = this.shellEl.getBoundingClientRect();
      const w = Math.max(260, Math.round(rect.width || 420));
      const h = Math.max(420, Math.round(rect.height || 680));
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const tw = Math.round(w * dpr), th = Math.round(h * dpr);
      this.width = w;
      this.height = h;
      this.dpr = dpr;
      this.canvas.style.width = w + 'px';
      this.canvas.style.height = h + 'px';
      if (this.canvas.width !== tw || this.canvas.height !== th) {
        this.canvas.width = tw;
        this.canvas.height = th;
      }
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    addOrb({ sx, sy, ex, ey, color, light, isWeak, delayMs, durationMs }) {
      const now = performance.now();
      const dx = ex - sx;
      const midX = (sx + ex) * 0.5 + (Math.random() - 0.5) * 95 + (dx > 0 ? -24 : 24);
      const midY = Math.min(sy, ey) - (30 + Math.random() * 55);
      this.orbs.push({
        sx, sy, cx: midX, cy: midY, ex, ey,
        color, light, isWeak,
        startAt: now + delayMs,
        duration: durationMs,
        trail: [],
      });
    }

    spawnImpact(x, y, color, light, text, isWeak) {
      this.rings.push({
        x, y, color: isWeak ? '#fff28c' : light,
        maxR: isWeak ? 36 : 26,
        life: 0.28, maxLife: 0.28,
      });
      const count = isWeak ? 12 : 8;
      for (let i = 0; i < count; i++) {
        const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
        const spd = 75 + Math.random() * 130;
        this.sparks.push({
          x, y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 20,
          size: isWeak ? 4.5 + Math.random() * 3.5 : 3.2 + Math.random() * 2.8,
          color: i % 2 === 0 ? '#ffffff' : isWeak ? '#fff28c' : color,
          life: 0.38 + Math.random() * 0.18,
          maxLife: 0.56,
        });
      }
      if (text) {
        this.floats.push({
          x: x + (Math.random() - 0.5) * 24,
          y: y - 14,
          text,
          color: isWeak ? '#fff28c' : '#ffffff',
          scale: isWeak ? 1.24 : 1.04,
          life: 0.72,
          maxLife: 0.72,
        });
      }
    }

    spawnFloat(x, y, text, color = '#93f5b4', scale = 1.15) {
      this.floats.push({ x, y, text, color, scale, life: 0.85, maxLife: 0.85 });
    }

    updateAndRender(dt) {
      const ctx = this.ctx;
      if (!ctx) return;
      const dpr = this.dpr || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, this.width, this.height);
      const now = performance.now();

      for (let i = this.orbs.length - 1; i >= 0; i--) {
        const o = this.orbs[i];
        if (now < o.startAt) continue;
        const t = (now - o.startAt) / o.duration;
        if (t >= 1) { this.orbs.splice(i, 1); continue; }
        const u = t < 0.2 ? t * 0.8 : 0.16 + Math.pow((t - 0.2) / 0.8, 1.35) * 0.84;
        const inv = 1 - u;
        const x = inv * inv * o.sx + 2 * inv * u * o.cx + u * u * o.ex;
        const y = inv * inv * o.sy + 2 * inv * u * o.cy + u * u * o.ey;

        o.trail.push({ x, y });
        if (o.trail.length > 9) o.trail.shift();

        for (let ti = 0; ti < o.trail.length; ti++) {
          const pt = o.trail[ti];
          const frac = (ti + 1) / o.trail.length;
          ctx.save();
          ctx.globalAlpha = frac * 0.55;
          ctx.fillStyle = o.isWeak ? '#fff28c' : o.color;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, (o.isWeak ? 10 : 8) * frac, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        const r = o.isWeak ? 11.5 : 9;
        ctx.save();
        ctx.shadowColor = o.isWeak ? '#ffe066' : o.color;
        ctx.shadowBlur = o.isWeak ? 16 : 11;
        const grad = ctx.createRadialGradient(x - 2, y - 2, 1.5, x, y, r);
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.45, o.light);
        grad.addColorStop(1, o.color);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        if (o.isWeak) { ctx.lineWidth = 2.2; ctx.strokeStyle = '#fff28c'; ctx.stroke(); }
        ctx.restore();
      }

      for (let i = this.rings.length - 1; i >= 0; i--) {
        const rg = this.rings[i];
        rg.life -= dt;
        if (rg.life <= 0) { this.rings.splice(i, 1); continue; }
        const p = 1 - rg.life / rg.maxLife;
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - p);
        ctx.strokeStyle = rg.color;
        ctx.lineWidth = 4.5 * (1 - p) + 1.2;
        ctx.beginPath();
        ctx.arc(rg.x, rg.y, Math.max(2, rg.maxR * p), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      for (let i = this.sparks.length - 1; i >= 0; i--) {
        const sp = this.sparks[i];
        sp.life -= dt;
        if (sp.life <= 0) { this.sparks.splice(i, 1); continue; }
        sp.vy += 260 * dt;
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        const a = Math.max(0, sp.life / sp.maxLife);
        ctx.save();
        ctx.globalAlpha = a;
        ctx.fillStyle = sp.color;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sp.size * a, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      for (let i = this.floats.length - 1; i >= 0; i--) {
        const fl = this.floats[i];
        fl.life -= dt;
        fl.y -= 42 * dt;
        if (fl.life <= 0) { this.floats.splice(i, 1); continue; }
        const a = Math.min(1, (fl.life / fl.maxLife) * 1.6);
        ctx.save();
        ctx.globalAlpha = a;
        ctx.font = `900 ${Math.round(15 * fl.scale)}px system-ui, -apple-system, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 4.5;
        ctx.strokeStyle = 'rgba(42, 18, 10, 0.94)';
        ctx.strokeText(fl.text, fl.x, fl.y);
        ctx.fillStyle = fl.color;
        ctx.fillText(fl.text, fl.x, fl.y);
        ctx.restore();
      }
    }
  }

  // =========================================================================
  // 5. Core Tap-to-Blast Puzzle Engine + HP/Heal + Board Skill Blocks
  // =========================================================================

  const GRAPE_BOMB_MONSTERS = new Set(['ollime', 'mangobird', 'applepenguin']);
  const SOUL_MONSTERS = new Set(['catadslime', 'catadskeleton', 'catadknight']);
  const MUMMY_MONSTERS = new Set(['mummy', 'mummycat', 'giantmummy']);
  const LIGHT_PRISON_MONSTERS = new Set(['brilly', 'rosevine', 'sundead', 'nightmarepumpkin']);
  const HARD_ICE_MONSTERS = new Set(['cookingbear', 'snowpangolin', 'snowfox', 'taebaekho']);

  const STAGE_GIMMICKS = [
    {
      id: 'grape_bomb',
      stageId: 'fruit_island',
      waveRange: '후르츠 아일랜드',
      minWave: 11,
      maxWave: 20,
      icon: '🍇',
      name: '포도 폭탄',
      isHelpful: true,
      accent: '#c084fc',
      summary: '주변 블록이 터지면 3×3 범위로 함께 대폭발하는 도우미 폭탄!',
      spawnRule: '매 웨이브 시작 시 1개 임시 생성(⏳) · 올라임·망고버드·애플펭귄 처치 시 1개 영구 생성',
      effectRule: '인접 블록이 터지면 폭탄과 동일하게 주변 3×3 범위를 모두 파괴합니다.',
      tip: '인접 블록 매칭이나 부스터·스킬 타격으로 즉시 기폭하세요! 모래시계(⏳) 표식 폭탄은 웨이브 종료 시 정리됩니다.',
    },
    {
      id: 'soul',
      stageId: 'catad_catacombs',
      waveRange: '망자의 카타콤',
      minWave: 21,
      maxWave: 30,
      icon: '👻',
      name: '영혼 블록',
      isHelpful: false,
      accent: '#94a3b8',
      summary: '직접 터치할 수 없고 보드를 채워 매칭 공간을 방해하는 유령 방해 블록!',
      spawnRule: '매 웨이브 시작 시 3개 임시 생성(⏳) · 카타드 계열 몬스터에게 공격당할 시 1개 영구 생성 (최대 16칸)',
      effectRule: '직접 터치 불가. 인접 블록 파괴 또는 부스터·스킬 타격 시 1회로 즉시 파괴됩니다.',
      tip: '웨이브마다 3개씩 깔리니 초반에 광역 스킬이나 큰 묶음으로 빠르게 정리하고 카타드 몬스터를 우선 처치하세요!',
    },
    {
      id: 'mummy',
      stageId: 'blackpepper_pyramid',
      waveRange: '블랙페퍼 피라미드',
      minWave: 31,
      maxWave: 40,
      icon: '🧻',
      name: '미라 블록',
      isHelpful: false,
      accent: '#eab308',
      summary: '2턴마다 주변 일반 블록 2칸을 미라로 감염시키는 전염성 방해 블록!',
      spawnRule: '매 웨이브 시작 시 1개 생성(유지) · 미이라 계열에게 공격당할 시 2개(보스 3개) 변환 (최대 16칸)',
      effectRule: '카운터가 0에 도달할 때마다(2턴 주기) 인접한 일반 블록 2칸을 미라 블록으로 감염시킵니다.',
      tip: '인접 블록 파괴나 부스터·스킬 타격으로 1회 만에 제거됩니다. 빨간 카운터(1)가 뜬 미라 블록을 우선 제거하세요!',
    },
    {
      id: 'light_prison',
      stageId: 'shineberry_garden',
      waveRange: '샤인베리 정원',
      minWave: 41,
      maxWave: 50,
      icon: '✨',
      name: '빛의 감옥',
      isHelpful: false,
      accent: '#fde047',
      summary: '블록을 감싸 직접 터치를 막고 1회 파괴를 무효화하는 황금빛 방해 감옥!',
      spawnRule: '매 웨이브 시작 시 3개 임시 생성(⏳) · 브릴리·로즈바인·선데드·나이트메어 펌킨에게 공격당할 시 2개 영구 생성 (최대 16칸)',
      effectRule: '직접 터치 불가, 블록을 감싸 1회 파괴를 무효화합니다. 첫 타격 시 감옥만 부서지며 피해나 스킬 충전은 발생하지 않습니다.',
      tip: '주변 블록을 1회 터트리거나 부스터·스킬로 타격해 감옥을 먼저 부순 뒤 안쪽 블록을 활용하세요!',
    },
    {
      id: 'dynamite',
      stageId: 'cinnamon_mine',
      waveRange: '시나몬 광산',
      minWave: 51,
      maxWave: 60,
      icon: '🧨',
      name: '다이너마이트',
      isHelpful: true,
      accent: '#f97316',
      summary: '인접 블록이 두 번 터지면 주위 14칸을 한꺼번에 날려버리는 강력한 도우미 기믹!',
      spawnRule: '매 웨이브 시작 시 1개 임시 생성(⏳) · 블록 35개를 터트릴 때마다 1개 임시 생성(⏳)',
      effectRule: '인접 블록이 두 번 터지면(카운트다운 2→0) 주변 14칸을 모두 파괴합니다. 보스 스톤 이터는 다이너마이트 외 공격에는 1/3 피해만 받으며, 다이너마이트 폭발은 100% 피해를 입힙니다.',
      tip: '인접 블록 매칭이나 부스터·스킬 타격으로 카운트다운을 줄여 기폭하세요! 블록 35개를 파괴할 때마다 추가 생성되는 다이너마이트로 스톤 이터에게 폭딜을 넣는 것이 핵심입니다.',
    },
    {
      id: 'soda_fountain',
      stageId: 'soda_strait',
      waveRange: '소다 해협',
      minWave: 61,
      maxWave: 70,
      icon: '⛲',
      name: '소다 분수',
      isHelpful: true,
      accent: '#38bdf8',
      summary: '인접 블록이 총 10개 터지면 해당 세로줄 전체를 시원하게 분출 파괴하는 도우미 기믹!',
      spawnRule: '소다 해협 매 웨이브 시작 시 맨 아래 끝(8번째 칸) 2곳 임시 생성(⏳ · 웨이브 종료 시 정리)',
      effectRule: '인접 블록이 총 10개 터지거나 부스터·스킬 타격으로 카운트다운이 0이 되면 해당 세로줄에 분수를 분출하여 전부 터트립니다. 보스 제트버드는 소다 분수로 인한 데미지로만 공격할 수 있습니다!',
      tip: '소다 분수는 파괴되지 않고 10개마다 반복 분출됩니다. 제트버드 보스전에서는 분수 주변 블록을 집중 매칭해 카운트다운을 빠르게 줄이세요!',
    },
    {
      id: 'honey_pot',
      stageId: 'honeydduk_forest',
      waveRange: '꿀떡 숲',
      minWave: 71,
      maxWave: 80,
      icon: '🍯',
      name: '꿀통',
      isHelpful: true,
      accent: '#f59e0b',
      summary: '주변 블록이 터지면 무작위 3곳에 달콤한 꿀을 뿌려 공격력을 강화해 주는 고정 도우미!',
      spawnRule: '꿀떡 숲 매 웨이브 시작 시 2개(5스테이지 보스전 자이언트 베어는 3개) 임시 생성(⏳)',
      effectRule: '꿀통 인접 블록 파괴 시 무작위 블록 3곳에 꿀이 발리며(공격력 +2), 보스 자이언트 베어는 꿀 블록이 포함된 블록을 터트려야 공격할 수 있습니다.',
      tip: '파괴되지 않는 고정 도우미입니다. 주변 블록이나 스킬로 꿀통을 자극해 꿀을 도포한 뒤 꿀 블록을 포함해 공격하세요!',
    },
    {
      id: 'hard_ice',
      stageId: 'yogurt_mountain',
      waveRange: '요거트 설산',
      minWave: 81,
      maxWave: 90,
      icon: '🧊',
      name: '단단한 얼음',
      isHelpful: false,
      accent: '#bae6fd',
      summary: '직접 터치 불가, 2회에 걸쳐 깨뜨려야 완전히 파괴되는 빙결 방해 블록!',
      spawnRule: '매 웨이브 시작 시 3개 임시 생성(⏳) · 쿠킹베어·설산갑·설미호·태백호에게 공격당할 시 2개씩 영구 생성 (최대 16칸)',
      effectRule: '직접 터치할 수 없으며, 인접 블록 파괴나 부스터·스킬 타격 시 1회차에 금이 간 얼음으로 변하고 2회차에 완전히 파괴됩니다.',
      tip: '광역 스킬이나 부스터 연쇄 폭발로 여러 번 타격하면 단단한 얼음을 빠르게 정리할 수 있어요!',
    },
    {
      id: 'bamboo',
      stageId: 'steam_forest',
      waveRange: '증기의 숲',
      minWave: 91,
      maxWave: 100,
      icon: '🎋',
      name: '대나무',
      isHelpful: true,
      accent: '#10b981',
      summary: '맨 아래에서 위로 자라 맨 위칸을 돌파하면 적 하나에게 블록 10칸 피해를 입히는 도우미 기믹!',
      spawnRule: '증기의 숲 매 웨이브 시작 시 맨 아래 끝(8번째 칸) 2곳 임시 생성(⏳ · 웨이브 종료 시 정리)',
      effectRule: '인접 블록이 터지거나 부스터·스킬에 맞으면 대나무가 위로 1칸 자랍니다. 맨 위칸을 뚫으면 부서지며 적 하나에게 블록 10칸 만큼의 데미지를 입히고 다시 1칸부터 자랍니다. 보스 울루프는 대나무 공격이 아닌 공격에는 2/3 피해만 받으며, 대나무 공격은 100% 피해를 입힙니다!',
      tip: '대나무 옆 블록을 매칭하거나 광역 스킬로 대나무를 빠르게 키워 맨 위칸까지 돌파시키세요!',
    },
    {
      id: 'ghost_lamp',
      stageId: 'ghost_forest',
      waveRange: '고스트 포레스트',
      minWave: 101,
      maxWave: 110,
      icon: '🏮',
      name: '유령 램프',
      isHelpful: false,
      accent: '#6366f1',
      summary: '모든 램프가 켜지기 전까지 적에게 가하는 모든 데미지가 2/3로 줄어드는 어둠의 등불!',
      spawnRule: '고스트 포레스트 매 웨이브 시작 시 꺼진 유령 램프 4개 임시 생성(⏳ · 웨이브 종료 시 정리)',
      effectRule: '꺼진 유령 램프가 하나라도 남아 있으면 적에게 들어가는 모든 데미지가 2/3로 감소합니다. 인접 블록 파괴나 부스터·스킬 타격 시 불이 켜집니다.',
      tip: '웨이브가 시작되면 가장 먼저 4개의 유령 램프에 모두 불을 켜 피해 감소를 해제하세요!',
    },
    {
      id: 'rockfall',
      stageId: 'bourbon_canyon',
      waveRange: '버번 협곡',
      minWave: 111,
      maxWave: 120,
      icon: '🪨',
      name: '낙석',
      isHelpful: true,
      accent: '#d97706',
      summary: '맨 위 가로줄의 바위를 2회 타격해 깨뜨리면 아래로 낙석이 떨어져 세로줄 전체를 파괴하는 도우미 기믹!',
      spawnRule: '매 웨이브 시작 시 맨 위 가로줄에 2개 임시 생성(⏳) · 블록 35개를 터트릴 때마다 1개 임시 생성(⏳)',
      effectRule: '주변 블록 파괴나 부스터·스킬로 1회 타격 시 금 간 바위 블록이 되며, 한 번 더 타격하면 그 자리에 낙석이 생성되어 아래 세로줄을 모두 파괴합니다.',
      tip: '맨 위줄 바위 주변을 두 번 터트리거나 광역 스킬로 깨뜨려 세로줄 전체를 시원하게 쓸어버리세요!',
    },
  ];

  const SPECIAL_GIMMICK_BOSSES = {
    stoneeater: {
      key: 'stoneeater',
      art: 'stoneeater',
      name: '스톤 이터',
      icon: '🧨',
      shortBadge: '🧨특효',
      badgeLabel: '🧨 다이너마이트 특효 보스',
      title: '🧨 스톤 이터 등장!',
      summary: '다이너마이트 폭발이 아닌 일반 블록·스킬 공격에는 1/3 피해만 받습니다! 다이너마이트 폭발 데미지는 100% 피해를 입힙니다.',
      spawnRule: '시나몬 광산 매 웨이브 시작 시 다이너마이트 1개가 임시 생성(⏳)되며, 블록 35개를 부술 때마다 1개씩 추가 임시 생성(⏳)됩니다.',
      damageRule: '일반 블록·스킬 공격은 1/3 피해만 적용됩니다. 다이너마이트는 인접 블록이 2번 터지면(카운트다운) 주변 14칸을 폭발시키며, 이 폭발 피해는 100% 스톤 이터에게 들어갑니다!',
      tip: '블록을 활발히 파괴해 35블록마다 다이너마이트를 생성하고, 인접 매칭이나 스킬로 카운트다운을 줄여 스톤 이터에게 집중 폭딜을 넣으세요!',
    },
    jetbird: {
      key: 'jetbird',
      art: 'jetbird',
      name: '제트버드',
      icon: '⛲',
      shortBadge: '⛲전용',
      badgeLabel: '⛲ 소다 분수 전용 보스',
      title: '⛲ 제트버드(보스) 등장!',
      summary: '일반 블록·스킬 공격에는 완전 면역! 소다 분수로 인한 데미지로만 피해를 입힐 수 있습니다.',
      spawnRule: '소다 해협 보스전 시작 시 보드 맨 아래 끝(8번째 칸) 2곳에 ⛲ 소다 분수가 배치됩니다.',
      damageRule: '소다 분수 인접 블록이 총 10개 터지면(카운트다운 10→0) 해당 세로줄 전체가 분출 파괴되며, 그 공격 구체가 제트버드에게 피해를 입힙니다!',
      tip: '소다 분수는 파괴되지 않고 계속 분출할 수 있으니, 분수 주변 매칭과 광역 스킬로 세로줄을 자주 터트리세요!',
    },
    giantbear: {
      key: 'giantbear',
      art: 'giantbear',
      name: '자이언트 베어',
      icon: '🐻',
      shortBadge: '🍯전용',
      badgeLabel: '🍯 꿀 블록 전용 보스',
      title: '🐻 자이언트 베어 등장!',
      summary: '일반 공격에는 완전 면역! 꿀이 묻은 블록이 포함된 턴의 공격으로만 피해를 입습니다.',
      spawnRule: '보스전에는 🍯 꿀통 3개가 배치되며, 꿀통 주변 블록을 터트릴 때마다 무작위 3칸에 꿀이 도포됩니다.',
      damageRule: '꿀이 발라진 블록이 1개 이상 함께 터진 턴에는 같이 터진 모든 블록(불 약점 ×2 포함)이 자이언트 베어에게 피해를 입힙니다!',
      tip: '꿀통 주변을 터트려 꿀을 퍼뜨린 뒤, 꿀 블록과 함께 큰 덩어리나 스킬·부스터를 터트리면 폭딜이 들어갑니다!',
    },
    ulroof: {
      key: 'ulroof',
      art: 'ulroof',
      name: '울루프',
      icon: '🎋',
      shortBadge: '🎋특효',
      badgeLabel: '🎋 대나무 특효 보스',
      title: '🎋 울루프(보스) 등장!',
      summary: '대나무 공격이 아닌 일반 블록·스킬 공격에는 2/3 피해만 받습니다! 대나무가 맨 위칸을 뚫고 가하는 공격은 100% 피해를 입힙니다.',
      spawnRule: '증기의 숲 보스전 시작 시 보드 맨 아래 끝(8번째 칸) 2곳에 🎋 대나무가 배치됩니다.',
      damageRule: '일반 블록·스킬 공격은 2/3 피해만 적용됩니다. 대나무 옆 블록을 터트리거나 부스터·스킬로 타격할 때마다 위로 1칸씩 자라며, 맨 위칸을 돌파하면 부서지며 블록 10칸 만큼의 100% 피해를 울루프에게 입힙니다!',
      tip: '일반 공격으로도 2/3 피해를 줄 수 있지만, 두 줄의 대나무 옆을 번갈아 매칭하거나 광역 스킬로 빠르게 성장시켜 맨 위칸까지 돌파시키면 큰 피해를 입힐 수 있습니다!',
    },
  };

  function getStageGimmickById(id) {
    return STAGE_GIMMICKS.find((g) => g.id === id) || null;
  }

  function getStageGimmickInfo(stageOrWave) {
    if (stageOrWave && typeof stageOrWave === 'object') {
      return stageOrWave.gimmick ? getStageGimmickById(stageOrWave.gimmick) : null;
    }
    if (typeof stageOrWave === 'string') {
      const st = getStageById(stageOrWave);
      return st && st.gimmick ? getStageGimmickById(st.gimmick) : null;
    }
    return STAGE_GIMMICKS.find((g) => stageOrWave >= g.minWave && stageOrWave <= g.maxWave) || null;
  }

  let nextUid = 1;

  function makeCell(color, extras = {}) {
    return {
      uid: nextUid++,
      kind: 'block', // 'block' | 'grape_bomb' | 'soul' | 'mummy' | 'dynamite' | 'soda_fountain' | 'honey_pot' | 'hard_ice' | 'bamboo' | 'ghost_lamp' | 'rockfall'
      color,
      booster: null, // null | 'rocket_h' | 'rocket_v' | 'bomb' | 'rainbow' | 'skill'
      skillId: null,
      hp: 1,
      lightPrison: 0,
      lightPrisonTemp: false,
      honey: 0,
      waveTemp: false,
      ownerMonsterId: null,
      obstacleOrder: 0,
      spreadTurns: 0,
      hitsLeft: 0,
      vx: extras.vx ?? 0,
      vy: extras.vy ?? 0,
      scale: extras.scale ?? 1,
      shake: 0,
      hintBadge: null,
      ...extras,
    };
  }

  class MonsterPuzzleGame {
    constructor(canvas, fxEngine, callbacks, saveData, sound) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.fx = fxEngine;
      this.cb = callbacks;
      this.saveData = saveData;
      this.sound = sound;

      this.numColors = BOARD_COLOR_COUNT;
      this.activeColors = [0, 1, 2, 3];
      this.grid = [];

      this.currentStageId = this.saveData.lastStageId || 'chili_desert';
      this.heroLv = Math.max(1, Math.floor(Number(this.saveData.heroLv) || 1));
      this.heroExpMax = calcHeroExpMax(this.heroLv);
      this.heroExp = Math.max(0, Math.min(this.heroExpMax - 1, Math.floor(Number(this.saveData.heroExp) || 0)));
      this.heroHp = this.maxHeroHp;
      this.shieldBuffs = [];
      this.heroShields = 0;
      this.atkBuffs = [];
      this._pendingSkillEffects = [];
      this.runRecorded = false;
      this.waveNum = 1;
      this.turnCount = 0;
      this.kills = 0;
      this.score = 0;
      this.combo = 0;
      this.maxCombo = 0;

      this.monsters = [];
      this.enemyTurnQueue = [];
      this.enemyAttackTurnsLeft = 0;
      this.enemyAttackTurnsMax = 1;
      this._turnQueueJustPromoted = false;
      this.lockedTargetId = null;
      this.rrCursor = 0;
      this.obstacleSeq = 0;
      this.bambooCols = [];
      this.rockfallPopCount = 0;
      this.dynamitePopCount = 0;

      this.equippedSkills = Array.isArray(saveData.equippedSkills)
        ? [...new Set(saveData.equippedSkills.filter((id) => Boolean(HERO_SKILLS[id])))].slice(0, MAX_EQUIPPED_SKILLS)
        : [];
      this.skillCharges = {};
      for (const sid of this.equippedSkills) this.skillCharges[sid] = 0;

      this.status = 'menu';
      this.debugGodMode = false;
      this.skillElementOverride = null;
      this.queuedTap = null;
      this._orbGen = 0;
      this.tutorialHighlight = null;
      this.dpr = 1;
      this.paused = false;
      this.rafId = null;
      this.lastTime = 0;
      this.time = 0;

      this.particles = [];
      this.beams = [];
      this.popups = [];
      this.shockwaves = [];
      this.screenShake = 0;
      this.hitstopTimer = 0;
      this.hoverCell = null;
      this.hoverGroup = new Set();

      this.boardPx = 360;
      this.cellPx = 45;
      this.padPx = 8;

      this.turnOrbHits = [];
      this._turnHoneyTriggered = new Set();
      this.bindInput();
    }

    get currentStage() {
      return getStageById(this.currentStageId);
    }

    get maxHeroHp() {
      return BASE_MAX_HERO_HP;
    }

    get baseHeroAtk() {
      return BASE_HERO_ATK;
    }

    getAtkBuffTotal() {
      if (!Array.isArray(this.atkBuffs) || this.atkBuffs.length === 0) return 0;
      let sum = 0;
      for (const b of this.atkBuffs) {
        if (b && b.turns > 0 && b.amount > 0) sum += b.amount;
      }
      return +sum.toFixed(1);
    }

    getMaxAtkBuffTurns() {
      if (!Array.isArray(this.atkBuffs) || this.atkBuffs.length === 0) return 0;
      let mx = 0;
      for (const b of this.atkBuffs) {
        if (b && b.turns > mx) mx = b.turns;
      }
      return mx;
    }

    get heroAtk() {
      return +(this.baseHeroAtk + this.getAtkBuffTotal()).toFixed(1);
    }

    triggerHitstop(durationSec = 0.09, shake = 0.34, arenaKick = false) {
      this.hitstopTimer = Math.max(this.hitstopTimer || 0, durationSec);
      this.screenShake = Math.max(this.screenShake || 0, shake);
      if (arenaKick && this.cb && typeof this.cb.onArenaKick === 'function') {
        this.cb.onArenaKick();
      }
    }

    addAtkBuff(amount, turns = 2) {
      if (amount <= 0 || turns <= 0) return;
      if (!Array.isArray(this.atkBuffs)) this.atkBuffs = [];
      this.atkBuffs.push({ amount: +Number(amount).toFixed(1), turns: Math.floor(turns), justAdded: Boolean(this._pendingSkillTurnWillAdvance) });
      if (this.fx) {
        this.fx.spawnFloat(this.fx.width * 0.36, 74, `⚔️ ATK +${formatAtkDisplay(amount)} (${turns}T)`, '#fde047', 1.15);
      }
    }

    addAtkBuffPercent(ratio = 0.5, turns = 2) {
      if (ratio <= 0 || turns <= 0) return;
      const bonus = +(this.baseHeroAtk * ratio).toFixed(1);
      if (!Array.isArray(this.atkBuffs)) this.atkBuffs = [];
      this.atkBuffs.push({ amount: bonus, turns: Math.floor(turns), justAdded: Boolean(this._pendingSkillTurnWillAdvance) });
      if (this.fx) {
        this.fx.spawnFloat(this.fx.width * 0.36, 74, `🌟 주는 데미지 +${Math.round(ratio * 100)}% (${turns}T)`, '#fde047', 1.18);
      }
    }

    convertDestroyedCellsToColor(coords, count = 5, targetColor = 4) {
      const list = Array.isArray(coords) ? coords : [];
      const shuffle = (arr) => {
        for (let i = arr.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        return arr;
      };
      const isConvertible = (cell) =>
        Boolean(cell && cell.kind === 'block' && !cell.booster && (cell.lightPrison || 0) <= 0);

      const seen = new Set();
      const diffInDestroyed = [];
      const sameInDestroyed = [];
      for (const p of list) {
        const rr = p?.rr;
        const cc = p?.cc;
        if (rr == null || cc == null || rr < 0 || rr >= GRID_SIZE || cc < 0 || cc >= GRID_SIZE) continue;
        const key = `${rr},${cc}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const cell = this.grid[rr]?.[cc];
        if (!isConvertible(cell)) continue;
        if (cell.color !== targetColor) diffInDestroyed.push({ rr, cc });
        else sameInDestroyed.push({ rr, cc });
      }
      shuffle(diffInDestroyed);
      shuffle(sameInDestroyed);

      const picked = [...diffInDestroyed.slice(0, count)];
      if (picked.length < count) {
        const extraBoard = [];
        for (let rr = 0; rr < GRID_SIZE; rr++) {
          for (let cc = 0; cc < GRID_SIZE; cc++) {
            const key = `${rr},${cc}`;
            if (seen.has(key)) continue;
            const cell = this.grid[rr]?.[cc];
            if (isConvertible(cell) && cell.color !== targetColor) extraBoard.push({ rr, cc });
          }
        }
        shuffle(extraBoard);
        for (const p of extraBoard) {
          if (picked.length >= count) break;
          picked.push(p);
        }
      }
      if (picked.length < count) {
        for (const p of sameInDestroyed) {
          if (picked.length >= count) break;
          picked.push(p);
        }
      }

      const blk = BLOCKS[targetColor] || BLOCKS[4];
      let converted = 0;
      for (const p of picked) {
        const cell = this.grid[p.rr]?.[p.cc];
        if (!isConvertible(cell)) continue;
        cell.color = targetColor;
        cell.scale = 1.32;
        this.spawnBurst(p.cc, p.rr, blk.light, 7);
        converted++;
      }
      if (converted > 0) {
        this.ensurePlayableBoard(false);
        this.computeClusterHints();
        this.cb.onHudUpdate();
      }
      return converted;
    }

    tickAtkBuffs() {
      if (!Array.isArray(this.atkBuffs) || this.atkBuffs.length === 0) return;
      for (const b of this.atkBuffs) {
        if (b.justAdded) {
          b.justAdded = false;
        } else {
          b.turns -= 1;
        }
      }
      this.atkBuffs = this.atkBuffs.filter((b) => b.turns > 0);
    }

    getShieldTotal() {
      if (!Array.isArray(this.shieldBuffs) || this.shieldBuffs.length === 0) return 0;
      let sum = 0;
      for (const s of this.shieldBuffs) {
        if (s && s.count > 0 && s.turns > 0) sum += s.count;
      }
      return sum;
    }

    getMaxShieldTurns() {
      if (!Array.isArray(this.shieldBuffs) || this.shieldBuffs.length === 0) return 0;
      let mx = 0;
      for (const s of this.shieldBuffs) {
        if (s && s.count > 0 && s.turns > mx) mx = s.turns;
      }
      return mx;
    }

    addTimedShield(count = 1, turns = 2) {
      if (count <= 0 || turns <= 0) return;
      if (!Array.isArray(this.shieldBuffs)) this.shieldBuffs = [];
      this.shieldBuffs.push({ count: Math.floor(count), turns: Math.floor(turns) });
      this.heroShields = this.getShieldTotal();
      if (this.fx) {
        this.fx.spawnFloat(this.fx.width * 0.36, 74, `🛡️ 실드 +${count} (${turns}T)`, '#7dd3fc', 1.18);
      }
      this.cb.onHeroFlash('shield');
    }

    addShield(count = 1, turns = 2) {
      this.addTimedShield(count, turns);
    }

    tickShieldBuffs() {
      if (!Array.isArray(this.shieldBuffs) || this.shieldBuffs.length === 0) {
        this.heroShields = 0;
        return;
      }
      for (const s of this.shieldBuffs) s.turns -= 1;
      this.shieldBuffs = this.shieldBuffs.filter((s) => s && s.count > 0 && s.turns > 0);
      this.heroShields = this.getShieldTotal();
    }

    consumeShield() {
      if (!Array.isArray(this.shieldBuffs) || this.shieldBuffs.length === 0) {
        this.heroShields = 0;
        return false;
      }
      this.shieldBuffs.sort((a, b) => a.turns - b.turns);
      for (const s of this.shieldBuffs) {
        if (s && s.count > 0 && s.turns > 0) {
          s.count -= 1;
          this.shieldBuffs = this.shieldBuffs.filter((x) => x && x.count > 0 && x.turns > 0);
          this.heroShields = this.getShieldTotal();
          return true;
        }
      }
      this.heroShields = 0;
      return false;
    }

    getEffectiveMonsterAtk(m) {
      if (!m) return 0;
      let atk = Number(m.atkDmg) || 0;
      if (Array.isArray(m.tempAtkDebuffs) && m.tempAtkDebuffs.length > 0) {
        let dec = 0;
        for (const d of m.tempAtkDebuffs) {
          if (d && d.turns > 0 && d.amount > 0) dec += d.amount;
        }
        const baseAtk = Number(m.baseAtkDmg) || atk;
        const minAtk = Math.max(STAT_SCALE, Math.round(baseAtk * 0.1));
        atk = Math.max(minAtk, Math.round(atk - dec));
      }
      return atk;
    }

    tickMonsterDebuffs() {
      for (const m of this.getAliveMonsters()) {
        if (Array.isArray(m.tempAtkDebuffs) && m.tempAtkDebuffs.length > 0) {
          for (const d of m.tempAtkDebuffs) d.turns -= 1;
          m.tempAtkDebuffs = m.tempAtkDebuffs.filter((d) => d && d.turns > 0 && d.amount > 0);
        }
      }
    }

    pickTargetMonsters(maxCount = 1) {
      const alive = this.getAliveMonsters();
      if (alive.length === 0 || maxCount <= 0) return [];
      const picked = [];
      if (this.lockedTargetId != null) {
        const focused = alive.find((m) => m.id === this.lockedTargetId);
        if (focused) picked.push(focused);
      }
      const rest = alive
        .filter((m) => !picked.includes(m))
        .sort((a, b) => (a.turnsLeft - b.turnsLeft) || (this.getEffectiveMonsterAtk(b) - this.getEffectiveMonsterAtk(a)));
      for (const m of rest) {
        if (picked.length >= maxCount) break;
        picked.push(m);
      }
      return picked;
    }

    initEnemyTurnQueue() {
      const alive = this.getAliveMonsters();
      this.enemyTurnQueue = alive.map((m) => m.id);
      this._turnQueueJustPromoted = false;
      if (alive.length > 0) {
        const front = alive[0];
        const turns = Math.max(2, Math.floor(Number(front.atkTurns) || 4));
        this.enemyAttackTurnsLeft = turns;
        this.enemyAttackTurnsMax = turns;
      } else {
        this.enemyAttackTurnsLeft = 0;
        this.enemyAttackTurnsMax = 1;
      }
      this._mirrorTurnsLeftOnMonsters();
    }

    _mirrorTurnsLeftOnMonsters() {
      const frontId = this.enemyTurnQueue[0] ?? null;
      for (const m of this.monsters) {
        if (!m || !m.alive) continue;
        m.turnsLeft = m.id === frontId
          ? Math.max(0, Math.floor(Number(this.enemyAttackTurnsLeft) || 0))
          : Math.max(2, Math.floor(Number(m.atkTurns) || 4));
      }
    }

    syncEnemyTurnQueue(showInterceptNotice = false) {
      const alive = this.getAliveMonsters();
      const aliveById = new Map(alive.map((m) => [m.id, m]));
      const prevFrontId = this.enemyTurnQueue[0] ?? null;
      const filtered = [];
      for (const id of (Array.isArray(this.enemyTurnQueue) ? this.enemyTurnQueue : [])) {
        if (aliveById.has(id) && !filtered.includes(id)) filtered.push(id);
      }
      for (const m of alive) {
        if (!filtered.includes(m.id)) filtered.push(m.id);
      }
      this.enemyTurnQueue = filtered;
      if (filtered.length === 0) {
        this.enemyAttackTurnsLeft = 0;
        this.enemyAttackTurnsMax = 1;
        this._turnQueueJustPromoted = false;
        return null;
      }
      const front = aliveById.get(filtered[0]);
      if (prevFrontId !== null && prevFrontId !== front.id) {
        const nextTurns = Math.max(2, Math.floor(Number(front.atkTurns) || 4));
        this.enemyAttackTurnsLeft = nextTurns;
        this.enemyAttackTurnsMax = nextTurns;
        this._turnQueueJustPromoted = true;
        if (showInterceptNotice) {
          this.spawnPopup(GRID_SIZE / 2, 1.35, `⚡ 공격 저지! 다음: ${front.name} (${nextTurns}턴)`, '#fde047', 1.12);
        }
      } else if (this.enemyAttackTurnsLeft <= 0) {
        const nextTurns = Math.max(2, Math.floor(Number(front.atkTurns) || 4));
        this.enemyAttackTurnsLeft = nextTurns;
        this.enemyAttackTurnsMax = nextTurns;
      }
      this._mirrorTurnsLeftOnMonsters();
      return front;
    }

    rotateEnemyTurnQueueAfterAttack(attackerId) {
      const alive = this.getAliveMonsters();
      const aliveById = new Map(alive.map((m) => [m.id, m]));
      const filtered = (Array.isArray(this.enemyTurnQueue) ? this.enemyTurnQueue : [])
        .filter((id) => aliveById.has(id) && id !== attackerId);
      for (const m of alive) {
        if (m.id !== attackerId && !filtered.includes(m.id)) filtered.push(m.id);
      }
      if (aliveById.has(attackerId)) filtered.push(attackerId);
      this.enemyTurnQueue = filtered;
      this._turnQueueJustPromoted = false;
      if (filtered.length > 0) {
        const nextFront = aliveById.get(filtered[0]);
        const nextTurns = Math.max(2, Math.floor(Number(nextFront.atkTurns) || 4));
        this.enemyAttackTurnsLeft = nextTurns;
        this.enemyAttackTurnsMax = nextTurns;
      } else {
        this.enemyAttackTurnsLeft = 0;
        this.enemyAttackTurnsMax = 1;
      }
      this._mirrorTurnsLeftOnMonsters();
    }

    getNextAttackingMonster() {
      const alive = this.getAliveMonsters();
      if (alive.length === 0) return null;
      const aliveById = new Map(alive.map((m) => [m.id, m]));
      for (const id of (Array.isArray(this.enemyTurnQueue) ? this.enemyTurnQueue : [])) {
        if (aliveById.has(id)) return aliveById.get(id);
      }
      return alive[0];
    }

    getUpcomingAttackers() {
      const alive = this.getAliveMonsters();
      const aliveById = new Map(alive.map((m) => [m.id, m]));
      const out = [];
      for (const id of (Array.isArray(this.enemyTurnQueue) ? this.enemyTurnQueue : [])) {
        const m = aliveById.get(id);
        if (m && !out.includes(m)) out.push(m);
      }
      for (const m of alive) {
        if (!out.includes(m)) out.push(m);
      }
      return out;
    }

    delayTargetMonstersTurns(delta = 2) {
      const front = this.syncEnemyTurnQueue(false);
      if (!front || delta <= 0) return;
      this.enemyAttackTurnsLeft += delta;
      this.enemyAttackTurnsMax = Math.max(this.enemyAttackTurnsMax || 1, this.enemyAttackTurnsLeft);
      this._mirrorTurnsLeftOnMonsters();
      if (this.fx) {
        const pt = this.cb.getMonsterCenter(front.id);
        this.fx.spawnFloat(pt.x, pt.y - 24, `⏱️ 공격 +${delta}턴 지연`, '#fef08a', 1.15);
      }
    }

    reduceTargetMonstersAtk(amount, maxCount = 1, tempTurns = 0) {
      const targets = this.pickTargetMonsters(maxCount);
      if (targets.length === 0 || amount <= 0) return;
      for (const m of targets) {
        const before = this.getEffectiveMonsterAtk(m);
        if (tempTurns > 0) {
          if (!Array.isArray(m.tempAtkDebuffs)) m.tempAtkDebuffs = [];
          m.tempAtkDebuffs.push({ amount: Math.round(amount), turns: Math.floor(tempTurns) });
        } else {
          const baseAtk = m.baseAtkDmg || m.atkDmg;
          const minAtk = Math.max(STAT_SCALE, Math.round(baseAtk * 0.1));
          m.atkDmg = Math.max(minAtk, Math.round(m.atkDmg - amount));
        }
        const after = this.getEffectiveMonsterAtk(m);
        const diff = before - after;
        if (diff > 0 && this.fx) {
          const pt = this.cb.getMonsterCenter(m.id);
          const tag = tempTurns > 0 ? `⬇️ ATK -${diff} (${tempTurns}T)` : `⬇️ ATK -${diff}`;
          this.fx.spawnFloat(pt.x, pt.y - 24, tag, '#86efac', 1.12);
        }
      }
    }

    reduceTargetMonstersAtkPercent(ratio = 0.5, maxCount = 1, tempTurns = 2) {
      const targets = this.pickTargetMonsters(maxCount);
      if (targets.length === 0 || ratio <= 0) return;
      for (const m of targets) {
        const before = this.getEffectiveMonsterAtk(m);
        const amount = Math.max(STAT_SCALE, Math.round((m.baseAtkDmg || m.atkDmg) * ratio));
        if (tempTurns > 0) {
          if (!Array.isArray(m.tempAtkDebuffs)) m.tempAtkDebuffs = [];
          m.tempAtkDebuffs.push({ amount, turns: Math.floor(tempTurns) });
        } else {
          const baseAtk = m.baseAtkDmg || m.atkDmg;
          const minAtk = Math.max(STAT_SCALE, Math.round(baseAtk * 0.1));
          m.atkDmg = Math.max(minAtk, Math.round(m.atkDmg - amount));
        }
        const after = this.getEffectiveMonsterAtk(m);
        const diff = before - after;
        if (diff > 0 && this.fx) {
          const pt = this.cb.getMonsterCenter(m.id);
          const tag = tempTurns > 0 ? `⬇️ ATK -${Math.round(ratio * 100)}% (${tempTurns}T)` : `⬇️ ATK -${diff}`;
          this.fx.spawnFloat(pt.x, pt.y - 24, tag, '#86efac', 1.12);
        }
      }
    }

    chargeOtherEquippedSkills(excludeSkillId, amount = 2) {
      if (amount <= 0) return;
      const eq = this.getEquippedSkills();
      if (MAX_EQUIPPED_SKILLS <= 1 || eq.length <= 1) {
        // 1스킬 체계에서는 장착 스킬(자신) 게이지 즉시 충전!
        const selfBonus = Math.max(amount, 6);
        for (const sid of eq) {
          this.skillCharges[sid] = (this.skillCharges[sid] || 0) + selfBonus;
        }
      } else {
        for (const sid of eq) {
          if (sid === excludeSkillId) continue;
          this.skillCharges[sid] = (this.skillCharges[sid] || 0) + amount;
        }
      }
      this.trySpawnSkillBlocksFromCharge();
    }

    queuePendingSkillEffect(fn) {
      if (!Array.isArray(this._pendingSkillEffects)) this._pendingSkillEffects = [];
      this._pendingSkillEffects.push(fn);
    }

    flushPendingSkillEffects(willAdvanceTurn = false) {
      if (!Array.isArray(this._pendingSkillEffects) || this._pendingSkillEffects.length === 0) return;
      const list = this._pendingSkillEffects.splice(0, this._pendingSkillEffects.length);
      this._pendingSkillTurnWillAdvance = Boolean(willAdvanceTurn);
      try {
        for (const fn of list) {
          try { fn(); } catch (_) {}
        }
      } finally {
        this._pendingSkillTurnWillAdvance = false;
      }
      this.cb.onHudUpdate();
    }

    bindInput() {
      const getPos = (clientX, clientY) => {
        const rect = this.canvas.getBoundingClientRect();
        if (!rect || rect.width < 1 || rect.height < 1 || !this.cellPx) return null;
        const scaleX = this.boardPx / rect.width;
        const scaleY = this.boardPx / rect.height;
        const bx = (clientX - rect.left) * scaleX;
        const by = (clientY - rect.top) * scaleY;
        const c = Math.floor((bx - this.padPx) / this.cellPx);
        const r = Math.floor((by - this.padPx) / this.cellPx);
        if (r < 0 || r >= GRID_SIZE || c < 0 || c >= GRID_SIZE) return null;
        return { r, c };
      };

      this._onPointerDown = (e) => {
        e.preventDefault();
        if (this.status === 'gameover') {
          this.cb?.onDeadBoardTap?.();
          return;
        }
        const pos = getPos(e.clientX, e.clientY);
        if (pos) this.handleTap(pos.r, pos.c);
      };
      this._onPointerMove = (e) => this.updateHover(getPos(e.clientX, e.clientY));
      this._onPointerLeave = () => {
        this.hoverCell = null;
        this.hoverGroup.clear();
      };

      this.canvas.addEventListener('pointerdown', this._onPointerDown);
      this.canvas.addEventListener('pointermove', this._onPointerMove);
      this.canvas.addEventListener('pointerleave', this._onPointerLeave);
    }

    destroy() {
      this.stopLoop();
      this.canvas.removeEventListener('pointerdown', this._onPointerDown);
      this.canvas.removeEventListener('pointermove', this._onPointerMove);
      this.canvas.removeEventListener('pointerleave', this._onPointerLeave);
    }

    getEquippedSkills() {
      return (Array.isArray(this.equippedSkills) ? this.equippedSkills : [])
        .filter((id) => Boolean(HERO_SKILLS[id]))
        .slice(0, MAX_EQUIPPED_SKILLS);
    }

    syncEquippedSkills(list) {
      const prevSet = new Set(this.activeColors || []);
      const next = [...new Set((Array.isArray(list) ? list : []).filter((id) => Boolean(HERO_SKILLS[id])))].slice(0, MAX_EQUIPPED_SKILLS);
      this.equippedSkills = next;
      for (const sid of this.equippedSkills) {
        if (typeof this.skillCharges[sid] !== 'number') this.skillCharges[sid] = 0;
      }
      for (const sid of Object.keys(this.skillCharges)) {
        if (!this.equippedSkills.includes(sid)) delete this.skillCharges[sid];
      }
      if (Array.isArray(this.monsters) && this.monsters.length > 0) {
        this.activeColors = this.computeActiveColors(this.monsters);
        if (Array.isArray(this.grid) && this.grid.length === GRID_SIZE) {
          this.reconcileBoardToActiveColors(prevSet);
          this.ensurePlayableBoard(true);
          this.computeClusterHints();
        }
      }
    }

    computeActiveColors(monsters = this.monsters) {
      const chosen = [];
      const addColor = (cid) => {
        if (typeof cid === 'number' && cid >= 0 && cid < BLOCKS.length && !chosen.includes(cid) && chosen.length < BOARD_COLOR_COUNT) {
          chosen.push(cid);
        }
      };
      // 1순위: 현재 동행 중인 동료(1명)의 요구 속성 최우선 포함
      for (const sid of this.getEquippedSkills()) {
        const sk = HERO_SKILLS[sid];
        if (sk && typeof sk.reqColor === 'number' && sk.reqColor >= 0) addColor(sk.reqColor);
      }
      // 2순위: 현재 필드에 있는 적들의 약점 (보스 약점 우선, 이후 일반 적 약점)
      const list = Array.isArray(monsters) ? monsters : [];
      for (const m of list) {
        if (m && m.isBoss) addColor(m.weakness);
      }
      for (const m of list) {
        if (m && !m.isBoss) addColor(m.weakness);
      }
      // 3순위: 남은 칸은 기타 속성 중 랜덤 선택 (총 4색 유지)
      const rest = [];
      for (let i = 0; i < BLOCKS.length; i++) {
        if (!chosen.includes(i)) rest.push(i);
      }
      for (let i = rest.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [rest[i], rest[j]] = [rest[j], rest[i]];
      }
      for (const cid of rest) addColor(cid);
      return chosen.slice(0, BOARD_COLOR_COUNT);
    }

    reconcileBoardToActiveColors(prevColorSet = null) {
      if (!Array.isArray(this.grid) || this.grid.length !== GRID_SIZE) return;
      const activeSet = new Set(this.activeColors || [0, 1, 2, 3]);
      if (activeSet.size === 0) return;
      const newlyAdded = prevColorSet
        ? [...activeSet].filter((c) => !prevColorSet.has(c))
        : [];
      const pickPool = newlyAdded.length > 0 ? newlyAdded : [...activeSet];
      let idx = 0;
      for (let r = 0; r < GRID_SIZE; r++) {
        for (let c = 0; c < GRID_SIZE; c++) {
          const cell = this.grid[r]?.[c];
          if (!cell || cell.kind !== 'block') continue;
          if (cell.booster === 'rainbow' || cell.booster === 'skill') continue;
          if (!activeSet.has(cell.color)) {
            cell.color = pickPool[idx % pickPool.length];
            cell.scale = Math.max(cell.scale || 1, 1.16);
            idx++;
          }
        }
      }
    }

    spawnTicketBoosterOnBoard(ticketId) {
      const info = BOOSTER_TICKET_MAP[ticketId];
      if (!info || !Array.isArray(this.grid) || this.grid.length !== GRID_SIZE) return false;
      const cands = [];
      const center = (GRID_SIZE - 1) / 2;
      for (let r = 0; r < GRID_SIZE; r++) {
        for (let c = 0; c < GRID_SIZE; c++) {
          const cell = this.grid[r]?.[c];
          if (!cell || cell.kind !== 'block' || cell.booster || cell.lightPrison > 0) continue;
          const dist = Math.hypot(r - center, c - center);
          cands.push({ r, c, score: dist + Math.random() * 1.4 });
        }
      }
      if (cands.length === 0) return false;
      cands.sort((a, b) => a.score - b.score);
      const pick = cands[0];
      const cell = this.grid[pick.r][pick.c];
      const bType = info.booster === 'rocket'
        ? (Math.random() < 0.5 ? 'rocket_h' : 'rocket_v')
        : info.booster;
      if (bType === 'rainbow') cell.color = -1;
      cell.booster = bType;
      cell.scale = 1.48;
      this.spawnBurst(pick.c, pick.r, '#ffe066', 10);
      this.spawnShockwave(pick.c + 0.5, pick.r + 0.5, 2.2, '#fde047');
      return true;
    }

    applySelectedTicketsForStageStart() {
      this.saveData.boosterTickets = normalizeBoosterTickets(this.saveData.boosterTickets);
      const selected = normalizeSelectedTickets(this.saveData.selectedTickets, this.saveData.boosterTickets);
      if (selected.length === 0) return [];
      const used = [];
      for (const tid of selected) {
        if ((this.saveData.boosterTickets[tid] || 0) <= 0) continue;
        if (this.spawnTicketBoosterOnBoard(tid)) {
          this.saveData.boosterTickets[tid] -= 1;
          used.push(tid);
        }
      }
      this.saveData.selectedTickets = normalizeSelectedTickets(selected, this.saveData.boosterTickets);
      if (used.length > 0) {
        this.sound.playBoosterCreate();
        const icons = used.map((id) => BOOSTER_TICKET_MAP[id]?.icon || '🎟️').join(' ');
        this.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2 - 0.3, `🎟️ 시작 부스터 배치! ${icons}`, '#ffe066', 1.24);
        saveGameData(this.saveData);
      }
      return used;
    }

    useTicketBeforeFirstMove(ticketId) {
      if (this.status !== 'playing' || this.waveNum !== 1 || this.turnCount > 0) return false;
      this.saveData.boosterTickets = normalizeBoosterTickets(this.saveData.boosterTickets);
      if ((this.saveData.boosterTickets[ticketId] || 0) <= 0) return false;
      if (!this.spawnTicketBoosterOnBoard(ticketId)) return false;
      this.saveData.boosterTickets[ticketId] -= 1;
      this.saveData.selectedTickets = normalizeSelectedTickets(this.saveData.selectedTickets, this.saveData.boosterTickets);
      const info = BOOSTER_TICKET_MAP[ticketId];
      this.sound.playBoosterCreate();
      this.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2 - 0.2, `🎟️ ${info.icon} ${info.shortName} 배치!`, '#ffe066', 1.22);
      this.computeClusterHints();
      this.persistActiveRun();
      this.cb.onHudUpdate();
      return true;
    }

    pickRandomActiveColor() {
      const pool = Array.isArray(this.activeColors) && this.activeColors.length > 0 ? this.activeColors : [0, 1, 2, 3];
      return pool[Math.floor(Math.random() * pool.length)];
    }

    resize(cssSize) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const nextBoard = Math.max(240, Math.floor(cssSize));
      const targetPx = Math.round(nextBoard * dpr);
      this.boardPx = nextBoard;
      this.dpr = dpr;
      this.padPx = Math.max(6, Math.floor(this.boardPx * 0.022));
      this.cellPx = (this.boardPx - this.padPx * 2) / GRID_SIZE;
      this.canvas.style.width = this.boardPx + 'px';
      this.canvas.style.height = this.boardPx + 'px';
      if (this.canvas.width !== targetPx || this.canvas.height !== targetPx) {
        this.canvas.width = targetPx;
        this.canvas.height = targetPx;
      }
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (this.fx) this.fx.resize();
    }

    startLoop() {
      if (this.rafId) return;
      this.paused = false;
      this.lastTime = null;
      const tick = (now) => {
        this.rafId = null;
        if (this.paused) return;
        const dt = this.lastTime == null ? 0.016 : Math.max(0, Math.min(0.05, (now - this.lastTime) / 1000));
        this.lastTime = now;
        try {
          this.update(dt);
          this.render();
          if (this.fx) this.fx.updateAndRender(dt);
        } catch (err) {
          console.error('[MonsterPuzzle] render loop error:', err);
        } finally {
          if (!this.paused) this.rafId = requestAnimationFrame(tick);
        }
      };
      this.rafId = requestAnimationFrame(tick);
    }

    stopLoop() {
      this.paused = true;
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    }

    startStage(stageId, recordPrevious = false, subStage = null) {
      this._runGen = (this._runGen || 0) + 1;
      this._animStartMs = 0;
      const targetStage = getStageById(stageId || this.currentStageId || this.saveData.lastStageId || 'chili_desert');
      const maxUnlockedSub = Math.min(LAND_SUBSTAGE_COUNT, getSubStageClearedCount(this.saveData, targetStage.id) + 1);
      const chosenSub = subStage != null
        ? Math.max(1, Math.min(LAND_SUBSTAGE_COUNT, Math.floor(Number(subStage) || 1)))
        : Math.max(1, Math.min(maxUnlockedSub, this.saveData.lastStageId === targetStage.id ? (this.saveData.lastSubStage || 1) : maxUnlockedSub));
      if (recordPrevious && !this.runRecorded && (this.kills > 0 || this.waveNum > 1)) {
        this.runRecorded = true;
        updateBestRecords(this.saveData, {
          stageId: this.currentStageId,
          wave: toGlobalWave(this.subStage || 1, this.waveNum),
          level: this.heroLv,
          kills: this.kills,
          score: this.score,
        });
        saveGameData(this.saveData);
      }
      this.currentStageId = targetStage.id;
      this.subStage = chosenSub;
      this.saveData.lastStageId = targetStage.id;
      this.saveData.lastSubStage = chosenSub;
      this.numColors = BOARD_COLOR_COUNT;
      this.activeColors = [0, 1, 2, 3];
      // 영구 누적 레벨·경험치 유지 (판마다 초기화되지 않음!)
      this.heroLv = Math.max(1, Math.floor(Number(this.saveData.heroLv) || 1));
      this.heroExpMax = calcHeroExpMax(this.heroLv);
      this.heroExp = Math.max(0, Math.min(this.heroExpMax - 1, Math.floor(Number(this.saveData.heroExp) || 0)));
      this.heroHp = this.maxHeroHp;
      this.shieldBuffs = [];
      this.heroShields = 0;
      this.atkBuffs = [];
      this._pendingSkillEffects = [];
      this.hitstopTimer = 0;
      this.runRecorded = false;
      this.waveNum = 1;
      this.turnCount = 0;
      this.queuedTap = null;
      this._orbGen = (this._orbGen || 0) + 1;
      if (!this.saveData.stageBestWaves) this.saveData.stageBestWaves = {};
      const initGw = toGlobalWave(this.subStage, 1);
      if ((this.saveData.stageBestWaves[targetStage.id] || 0) < initGw) this.saveData.stageBestWaves[targetStage.id] = initGw;
      this.kills = 0;
      this.score = 0;
      this.combo = 0;
      this.maxCombo = 0;
      this.skillCharges = {};
      for (const sid of this.getEquippedSkills()) this.skillCharges[sid] = 0;
      this.lockedTargetId = null;
      this.obstacleSeq = 0;
      this.bambooCols = [];
      this.rockfallPopCount = 0;
      this.dynamitePopCount = 0;
      this.status = 'playing';

      this.particles = [];
      this.beams = [];
      this.popups = [];
      this.shockwaves = [];

      this.spawnWave(true);
      this.applySelectedTicketsForStageStart();
      this.ensurePlayableBoard(true);
      this.computeClusterHints();
      this.persistActiveRun();
      this.cb.onHudUpdate();
    }

    startExpedition(recordPrevious = false) {
      this.startStage(this.currentStageId || this.saveData.lastStageId || 'chili_desert', recordPrevious);
    }

    serializeRun() {
      if (this.status !== 'playing' && this.status !== 'animating') return null;
      if (!Array.isArray(this.grid) || this.grid.length !== GRID_SIZE) return null;
      const gridData = this.grid.map((row) =>
        row.map((cell) =>
          cell
            ? {
                k: cell.kind,
                c: cell.color,
                b: cell.booster || null,
                s: cell.skillId || null,
                p: cell.lightPrison || 0,
                pt: cell.lightPrisonTemp ? 1 : 0,
                y: cell.honey || 0,
                h: cell.hp || 1,
                t: cell.waveTemp ? 1 : 0,
                o: cell.ownerMonsterId ?? null,
                q: cell.obstacleOrder || 0,
                m: cell.spreadTurns || 0,
                g: cell.hitsLeft || 0,
                f: cell.fuse != null ? cell.fuse : null,
                sr: cell.sodaRemain != null ? cell.sodaRemain : null,
                ll: cell.lampLit ? 1 : 0,
              }
            : null
        )
      );
      return {
        statScale: STAT_SCALE,
        hpMode: 'hearts',
        stageId: this.currentStageId,
        subStage: this.subStage || 1,
        waveNum: this.waveNum,
        turnCount: Math.max(0, Math.floor(Number(this.turnCount) || 0)),
        heroLv: this.heroLv,
        heroHp: this.heroHp,
        heroShields: this.getShieldTotal(),
        shieldBuffs: Array.isArray(this.shieldBuffs) ? this.shieldBuffs.map((s) => ({ ...s })) : [],
        atkBuffs: Array.isArray(this.atkBuffs) ? this.atkBuffs.map((b) => ({ ...b })) : [],
        heroExp: this.heroExp,
        heroExpMax: this.heroExpMax,
        kills: this.kills,
        score: this.score,
        combo: this.combo,
        maxCombo: this.maxCombo,
        lockedTargetId: this.lockedTargetId,
        enemyTurnQueue: Array.isArray(this.enemyTurnQueue) ? [...this.enemyTurnQueue] : [],
        enemyAttackTurnsLeft: Math.max(0, Math.floor(Number(this.enemyAttackTurnsLeft) || 0)),
        enemyAttackTurnsMax: Math.max(1, Math.floor(Number(this.enemyAttackTurnsMax) || 1)),
        obstacleSeq: this.obstacleSeq || 0,
        bambooCols: Array.isArray(this.bambooCols) ? [...this.bambooCols] : [],
        rockfallPopCount: Math.max(0, Math.floor(Number(this.rockfallPopCount) || 0)),
        dynamitePopCount: Math.max(0, Math.floor(Number(this.dynamitePopCount) || 0)),
        activeColors: [...(this.activeColors || [0, 1, 2, 3])],
        skillCharges: { ...this.skillCharges },
        monsters: this.monsters.map((m) => ({ ...m })),
        grid: gridData,
      };
    }

    restoreRun(run) {
      if (!run || !Array.isArray(run.grid) || run.grid.length !== GRID_SIZE || !Array.isArray(run.monsters) || run.monsters.length === 0) {
        return false;
      }
      this.currentStageId = getStageById(run.stageId).id;
      this.subStage = Math.max(1, Math.min(LAND_SUBSTAGE_COUNT, Math.floor(Number(run.subStage) || 1)));
      this.saveData.lastStageId = this.currentStageId;
      this.saveData.lastSubStage = this.subStage;
      this.waveNum = Math.max(1, Math.min(STAGE_WAVE_COUNT, run.waveNum || 1));
      this.turnCount = Math.max(0, Math.floor(Number(run.turnCount) || (this.waveNum > 1 || (run.kills || 0) > 0 || (run.score || 0) > 0 ? 1 : 0)));
      this.queuedTap = null;
      this._orbGen = (this._orbGen || 0) + 1;
      this.numColors = BOARD_COLOR_COUNT;
      const migrateMult = run.statScale === STAT_SCALE ? 1 : STAT_SCALE;
      this.heroLv = Math.max(1, Math.floor(Number(this.saveData.heroLv) || Number(run.heroLv) || 1));
      this.heroExpMax = calcHeroExpMax(this.heroLv);
      this.heroExp = Math.max(0, Math.min(this.heroExpMax - 1, Math.floor(Number(this.saveData.heroExp) || Number(run.heroExp) || 0)));
      if (run.hpMode === 'hearts') {
        const restoredHp = Math.round(Number(run.heroHp) || this.maxHeroHp);
        this.heroHp = Math.max(1, Math.min(this.maxHeroHp, restoredHp));
      } else {
        const legacyMax = Math.max(100, (100 + (this.heroLv - 1) * 20) * (run.statScale === STAT_SCALE ? STAT_SCALE : 1));
        const legacyRatio = Math.max(0.1, Math.min(1, (Number(run.heroHp) || legacyMax) / legacyMax));
        this.heroHp = Math.max(1, Math.min(this.maxHeroHp, Math.ceil(legacyRatio * this.maxHeroHp)));
      }
      if (Array.isArray(run.shieldBuffs)) {
        this.shieldBuffs = run.shieldBuffs
          .filter((s) => s && Number(s.count) > 0 && Number(s.turns) > 0)
          .map((s) => ({ count: Math.floor(Number(s.count)), turns: Math.floor(Number(s.turns)) }));
      } else {
        const legacySh = Math.max(0, Math.floor(Number(run.heroShields) || 0));
        this.shieldBuffs = legacySh > 0 ? [{ count: legacySh, turns: 2 }] : [];
      }
      this.heroShields = this.getShieldTotal();
      this._pendingSkillEffects = [];
      this.atkBuffs = Array.isArray(run.atkBuffs)
        ? run.atkBuffs
            .filter((b) => b && Number(b.amount) > 0 && Number(b.turns) > 0)
            .map((b) => ({ amount: +(Number(b.amount) * migrateMult).toFixed(1), turns: Math.floor(Number(b.turns)), justAdded: Boolean(b.justAdded) }))
        : [];
      this.hitstopTimer = 0;
      this.kills = Math.max(0, run.kills || 0);
      this.score = Math.max(0, run.score || 0);
      this.combo = Math.max(0, run.combo || 0);
      this.maxCombo = Math.max(0, run.maxCombo || 0);
      this.runRecorded = false;
      this.lockedTargetId = run.lockedTargetId ?? null;
      this.obstacleSeq = Math.max(0, Math.floor(Number(run.obstacleSeq) || 0));
      this.bambooCols = Array.isArray(run.bambooCols) ? run.bambooCols.filter((c) => Number.isInteger(c) && c >= 0 && c < GRID_SIZE) : [];
      this.rockfallPopCount = Math.max(0, Math.floor(Number(run.rockfallPopCount) || 0));
      this.dynamitePopCount = Math.max(0, Math.floor(Number(run.dynamitePopCount) || 0));
      this.skillCharges = {};
      for (const sid of this.getEquippedSkills()) {
        this.skillCharges[sid] = Math.max(0, Number(run.skillCharges?.[sid]) || 0);
      }
      this.monsters = run.monsters.map((m) => {
        const maxHp = Math.round((Number(m.maxHp) || 20) * migrateMult);
        const hp = +(Math.min(maxHp, (Number(m.hp) || 0) * migrateMult)).toFixed(1);
        const baseMon = findMonsterBase(m.key);
        const weakness = (typeof m.weakness === 'number' && m.weakness >= 0 && m.weakness < BLOCKS.length)
          ? m.weakness
          : (baseMon ? baseMon.weakness : 0);
        const atkTurns = Math.max(3, Math.floor(Number(m.atkTurns) || (baseMon?.atkTurns || 4)));
        return { ...m, weakness, atkTurns, atkDmg: 1, baseAtkDmg: 1, maxHp, hp, displayHp: hp, healOnKill: 0, tempAtkDebuffs: [] };
      });
      let maxId = nextMonsterId;
      for (const m of this.monsters) if (m.id >= maxId) maxId = m.id + 1;
      nextMonsterId = maxId;
      if (Array.isArray(run.enemyTurnQueue) && run.enemyTurnQueue.length > 0) {
        this.enemyTurnQueue = run.enemyTurnQueue.map((id) => Number(id));
        this.enemyAttackTurnsLeft = Math.max(1, Math.floor(Number(run.enemyAttackTurnsLeft) || 4));
        this.enemyAttackTurnsMax = Math.max(this.enemyAttackTurnsLeft, Math.floor(Number(run.enemyAttackTurnsMax) || this.enemyAttackTurnsLeft));
        this._turnQueueJustPromoted = false;
        this.syncEnemyTurnQueue(false);
      } else {
        this.initEnemyTurnQueue();
      }
      const savedColors = Array.isArray(run.activeColors) && run.activeColors.length === BOARD_COLOR_COUNT
        ? [...new Set(run.activeColors.filter((x) => typeof x === 'number' && x >= 0 && x < BLOCKS.length))]
        : [];
      this.activeColors = savedColors.length === BOARD_COLOR_COUNT ? savedColors : this.computeActiveColors(this.monsters);

      this.grid = Array.from({ length: GRID_SIZE }, (_, r) =>
        Array.from({ length: GRID_SIZE }, (_, c) => {
          const d = run.grid[r]?.[c];
          if (!d) {
            return makeCell(this.pickRandomActiveColor(), { vx: c, vy: r });
          }
          const legacyRemoved = d.k === 'stone' || d.k === 'light_shard' || d.k === 'boulder';
          const restoredKind = legacyRemoved ? 'block' : (d.k || 'block');
          const invalidSkillBooster = d.b === 'skill' && (!d.s || !HERO_SKILLS[d.s]);
          const restoredBooster = invalidSkillBooster ? null : (d.b || null);
          const restoredSkillId = invalidSkillBooster ? null : (d.s || null);
          const restoredColor = restoredKind === 'block' && !restoredBooster && (typeof d.c !== 'number' || d.c < 0 || d.c >= BLOCKS.length)
            ? this.pickRandomActiveColor()
            : d.c;
          const extras = {
            kind: restoredKind,
            booster: restoredBooster,
            skillId: restoredSkillId,
            lightPrison: d.p || 0,
            lightPrisonTemp: Boolean(d.pt),
            honey: d.y || 0,
            hp: d.h || 1,
            waveTemp: Boolean(d.t),
            ownerMonsterId: d.o ?? null,
            obstacleOrder: d.q || 0,
            spreadTurns: d.m || 0,
            hitsLeft: d.g || 0,
            vx: c,
            vy: r,
            scale: 1,
          };
          if (d.f != null) extras.fuse = Math.max(1, Math.floor(Number(d.f) || DYNAMITE_FUSE_MAX));
          if (d.sr != null) extras.sodaRemain = Math.max(1, Math.floor(Number(d.sr) || SODA_FOUNTAIN_CHARGE_MAX));
          if (restoredKind === 'ghost_lamp') extras.lampLit = Boolean(d.ll);
          return makeCell(restoredColor, extras);
        })
      );
      this.reconcileBoardToActiveColors();
      this.particles = [];
      this.beams = [];
      this.popups = [];
      this.shockwaves = [];
      this._runGen = (this._runGen || 0) + 1;
      this._animStartMs = 0;
      this.status = 'playing';
      this.markMonstersSeen(this.monsters);
      this.ensurePlayableBoard(true);
      this.computeClusterHints();
      this.cb.onWaveSpawn(this.monsters, this.waveNum);
      this.cb.onHudUpdate();
      return true;
    }

    persistActiveRun() {
      this.saveData.activeRun = this.serializeRun();
      saveGameData(this.saveData);
    }

    markMonstersSeen(list) {
      if (!Array.isArray(this.saveData.seenMonsters)) this.saveData.seenMonsters = [];
      let added = false;
      for (const m of list || []) {
        if (m && m.key && !this.saveData.seenMonsters.includes(m.key)) {
          this.saveData.seenMonsters.push(m.key);
          added = true;
        }
      }
      if (added) saveGameData(this.saveData);
    }

    buildFreshBoard(preserveEarned = false) {
      const preserved = [];
      if (preserveEarned && Array.isArray(this.grid) && this.grid.length === GRID_SIZE) {
        for (let r = 0; r < GRID_SIZE; r++) {
          for (let c = 0; c < GRID_SIZE; c++) {
            const cell = this.grid[r]?.[c];
            if (!cell) continue;
            if (cell.booster || ((cell.kind === 'grape_bomb' || cell.kind === 'dynamite') && !cell.waveTemp)) {
              cell.lightPrison = 0;
              cell.lightPrisonTemp = false;
              preserved.push({ r, c, cell });
            }
          }
        }
      }
      this.grid = Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(null));
      for (let r = 0; r < GRID_SIZE; r++) {
        for (let c = 0; c < GRID_SIZE; c++) {
          this.grid[r][c] = makeCell(this.pickRandomActiveColor(), {
            vx: c,
            vy: -2 - (GRID_SIZE - r) * 0.3,
          });
        }
      }
      for (const { r, c, cell } of preserved) {
        cell.vx = c;
        cell.vy = -2 - (GRID_SIZE - r) * 0.3;
        cell.scale = 1.25;
        this.grid[r][c] = cell;
      }
    }

    spawnWave(initial = false) {
      const prevColorSet = new Set(this.activeColors || []);
      this.numColors = BOARD_COLOR_COUNT;
      this.monsters = generateStageWave(this.currentStage, this.waveNum, this.subStage || 1).map((m) => ({
        ...m,
        displayHp: m.hp,
      }));
      this.initEnemyTurnQueue();
      this.activeColors = this.computeActiveColors(this.monsters);
      this.markMonstersSeen(this.monsters);
      this.lockedTargetId = null;
      this.rrCursor = 0;
      // v0.21.0: 동적 4색 보드(장착 스킬 1종 우선 → 약점 우선 → 기타) · 웨이브 전환 시 보드 유지 + 임시 기믹 정리 + 4색 정렬
      if (initial) {
        this.buildFreshBoard(false);
      } else {
        this.clearWaveTempGimmicks();
        this.reconcileBoardToActiveColors(prevColorSet);
      }
      this.applyWaveStartGimmicks(this.waveNum);
      this.ensurePlayableBoard(true);
      this.computeClusterHints();
      this.cb.onWaveSpawn(this.monsters, this.waveNum);
      const spBossMon = this.monsters.find((m) => m.isBoss && SPECIAL_GIMMICK_BOSSES[m.key]);
      if (spBossMon && typeof this.cb.onSpecialBossWave === 'function') {
        this.cb.onSpecialBossWave(SPECIAL_GIMMICK_BOSSES[spBossMon.key], spBossMon);
      }

      if (!initial) {
        const st = this.currentStage;
        const isBossWave = (this.subStage === LAND_SUBSTAGE_COUNT && this.waveNum === STAGE_WAVE_COUNT) || this.monsters.some((m) => m.isBoss);
        const gm = getStageGimmickInfo(st);
        const gmTag = gm ? ` · ${gm.icon}${gm.name}` : '';
        this.spawnPopup(
          GRID_SIZE / 2,
          GRID_SIZE / 2 - 0.4,
          isBossWave
            ? `👑 ${st.name} 보스 등장!${gmTag}`
            : `${st.icon} ${st.name} ${this.subStage || 1}-${this.waveNum} (${this.monsters.length}마리)${gmTag}`,
          isBossWave ? '#ffe066' : '#ffd29d',
          1.18
        );
      }
    }

    getAliveMonsters() {
      return this.monsters.filter((m) => m.alive && m.hp > 0);
    }

    toggleTargetMonster(monsterId) {
      const m = this.monsters.find((x) => x.id === monsterId);
      if (!m || !m.alive) return;
      this.lockedTargetId = this.lockedTargetId === monsterId ? null : monsterId;
      this.cb.onHudUpdate();
      this.cb.onPlayerAction?.({ type: 'target', monsterId });
    }

    findBestTutorialCluster() {
      if (!Array.isArray(this.grid) || this.grid.length !== GRID_SIZE) return null;
      const weakSet = this.getActiveWeaknessSet();
      const vis = Array.from({ length: GRID_SIZE }, () => Array(GRID_SIZE).fill(false));
      let best = null;
      for (let r = 0; r < GRID_SIZE; r++) {
        for (let c = 0; c < GRID_SIZE; c++) {
          if (vis[r][c]) continue;
          const cell = this.grid[r]?.[c];
          if (!cell || cell.kind !== 'block' || cell.booster || cell.lightPrison > 0) continue;
          const grp = this.findBlockGroup(r, c);
          for (const p of grp) vis[p.r][p.c] = true;
          if (grp.length < 2) continue;
          const isWeak = weakSet.has(cell.color);
          const score = grp.length * 2 + (isWeak ? 7 : 0) + (grp.length >= 5 ? 8 : 0);
          if (!best || score > best.score) {
            const avgR = grp.reduce((s, p) => s + p.r, 0) / grp.length;
            const avgC = grp.reduce((s, p) => s + p.c, 0) / grp.length;
            let anchor = grp[0];
            let bestDist = Infinity;
            for (const p of grp) {
              const d = Math.hypot(p.r - avgR, p.c - avgC);
              if (d < bestDist) { bestDist = d; anchor = p; }
            }
            best = { cells: grp, anchor, colorId: cell.color, isWeak, score };
          }
        }
      }
      return best;
    }

    getActiveWeaknessSet() {
      const alive = this.getAliveMonsters();
      const set = new Set();
      if (this.lockedTargetId != null) {
        const focused = alive.find((m) => m.id === this.lockedTargetId);
        if (focused) { set.add(focused.weakness); return set; }
      }
      for (const m of alive) set.add(m.weakness);
      return set;
    }

    countObstacleCells() {
      let count = 0;
      for (let r = 0; r < GRID_SIZE; r++)
        for (let c = 0; c < GRID_SIZE; c++) {
          const cell = this.grid[r][c];
          if (cell && (cell.kind === 'soul' || cell.kind === 'mummy' || cell.kind === 'hard_ice' || cell.lightPrison > 0)) count++;
        }
      return count;
    }

    countSealedCells() {
      return this.countObstacleCells();
    }

    countSkillBlocksOnBoard(skillId = null) {
      let count = 0;
      for (let r = 0; r < GRID_SIZE; r++)
        for (let c = 0; c < GRID_SIZE; c++) {
          const cell = this.grid[r][c];
          if (cell?.booster === 'skill' && (!skillId || cell.skillId === skillId)) count++;
        }
      return count;
    }

    getSkillChargeMax(sid) {
      return getEffectiveSkillChargeMax(sid, this.saveData);
    }

    trySpawnSkillBlocksFromCharge() {
      let spawned = 0;
      for (const sid of this.getEquippedSkills()) {
        const sk = HERO_SKILLS[sid];
        if (!sk) continue;
        const chargeMax = this.getSkillChargeMax(sid);
        while ((this.skillCharges[sid] || 0) >= chargeMax) {
          const cands = [];
          for (let r = 0; r < GRID_SIZE; r++) {
            for (let c = 0; c < GRID_SIZE; c++) {
              const cell = this.grid[r][c];
              if (cell && cell.kind === 'block' && !cell.booster && cell.lightPrison === 0) {
                cands.push({ r, c });
              }
            }
          }
          if (cands.length === 0) {
            this.skillCharges[sid] = chargeMax;
            break;
          }
          const pick = cands[Math.floor(Math.random() * cands.length)];
          this.skillCharges[sid] -= chargeMax;
          this.grid[pick.r][pick.c] = makeCell(-1, {
            kind: 'block',
            booster: 'skill',
            skillId: sk.id,
            vx: pick.c,
            vy: pick.r,
            scale: 1.55,
          });
          spawned++;
          this.sound.playSkillSpawn();
          this.spawnShockwave(pick.c + 0.5, pick.r + 0.5, 1.9, sk.color || '#fff28c');
          this.spawnBurst(pick.c, pick.r, sk.color || '#fff28c', 12);
          const spawnTitle = sk.skillName && sk.skillName !== sk.name ? `${sk.name} · ${sk.skillName}` : getSkillDisplayName(sk, this.saveData);
          this.spawnPopup(pick.c + 0.5, Math.max(0.7, pick.r - 0.55), `${sk.icon} ${spawnTitle}!`, '#fff28c', 1.15);
        }
      }
      return spawned;
    }

    healHero(amount) {
      const amt = Math.floor(Number(amount) || 0);
      if (amt <= 0 || this.heroHp <= 0) return 0;
      const before = this.heroHp;
      this.heroHp = Math.min(this.maxHeroHp, this.heroHp + amt);
      const gained = this.heroHp - before;
      if (gained > 0 && this.fx) {
        this.fx.spawnFloat(this.fx.width * 0.22, 240, `❤️ +${gained}`, '#8ef55b', 1.18);
      }
      this.cb.onHeroFlash('heal');
      return gained;
    }

    damageHero(amount = 1) {
      const dmg = Math.max(1, Math.floor(Number(amount) || 1));
      if (dmg <= 0) return false;
      if (this.debugGodMode) {
        if (this.fx) {
          this.fx.spawnFloat(this.fx.width * 0.22, 240, '🛠️ 무적!', '#a7f3d0', 1.15);
        }
        return true;
      }
      if (this.consumeShield()) {
        this.sound.playUnlock();
        if (this.fx) {
          this.fx.spawnFloat(this.fx.width * 0.22, 240, '🛡️ 실드 방어!', '#7dd3fc', 1.25);
        }
        this.cb.onHeroFlash('shield');
        return true;
      }
      this.heroHp = Math.max(0, this.heroHp - dmg);
      if (this.fx) {
        this.fx.spawnFloat(this.fx.width * 0.22, 240, `💔 -${dmg} (❤️ ${this.heroHp})`, '#ff7675', 1.25);
      }
      this.cb.onHeroFlash('hit');
      return false;
    }

    purifyBoard(maxCount) {
      const affected = [];
      for (let r = 0; r < GRID_SIZE; r++)
        for (let c = 0; c < GRID_SIZE; c++) {
          const cell = this.grid[r][c];
          if (cell && (cell.lightPrison > 0 || cell.kind === 'soul' || cell.kind === 'mummy' || cell.kind === 'hard_ice')) {
            affected.push({ r, c });
          }
        }
      for (let i = affected.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [affected[i], affected[j]] = [affected[j], affected[i]];
      }
      const picks = maxCount === Infinity ? affected : affected.slice(0, maxCount);
      for (const { r, c } of picks) {
        const cell = this.grid[r][c];
        if (!cell) continue;
        if (cell.kind === 'soul' || cell.kind === 'mummy' || cell.kind === 'hard_ice') {
          this.grid[r][c] = makeCell(this.pickRandomActiveColor(), { vx: c, vy: r, scale: 1.25 });
        } else {
          cell.lightPrison = 0;
          cell.lightPrisonTemp = false;
          cell.obstacleOrder = 0;
          cell.scale = 1.2;
        }
        this.spawnBurst(c, r, '#fff28c', 6);
      }
      return picks.length;
    }

    isObstacleCell(cell) {
      return Boolean(cell && (cell.kind === 'soul' || cell.kind === 'mummy' || cell.kind === 'hard_ice' || cell.lightPrison > 0));
    }

    evictOldestObstacles(incomingCount, excludeKeys = null) {
      if (incomingCount <= 0) return new Set();
      const cur = this.countObstacleCells();
      const excess = cur + incomingCount - MAX_OBSTACLE_ON_BOARD;
      const evicted = new Set();
      if (excess <= 0) return evicted;
      const obs = [];
      for (let r = 0; r < GRID_SIZE; r++) {
        for (let c = 0; c < GRID_SIZE; c++) {
          const cell = this.grid[r][c];
          if (!this.isObstacleCell(cell)) continue;
          const key = `${r},${c}`;
          if (excludeKeys && excludeKeys.has(key)) continue;
          obs.push({ r, c, cell, order: cell.obstacleOrder || cell.uid || 0 });
        }
      }
      obs.sort((a, b) => a.order - b.order);
      for (const item of obs.slice(0, excess)) {
        const { r, c, cell } = item;
        if (cell.kind === 'soul' || cell.kind === 'mummy' || cell.kind === 'hard_ice') {
          this.grid[r][c] = makeCell(this.pickRandomActiveColor(), { vx: c, vy: r, scale: 1.18 });
          this.spawnBurst(c, r, '#e2e8f0', 5);
        } else if (cell.lightPrison > 0) {
          cell.lightPrison = 0;
          cell.lightPrisonTemp = false;
          cell.obstacleOrder = 0;
          cell.scale = 1.18;
          this.spawnBurst(c, r, '#fde047', 5);
        }
        evicted.add(`${r},${c}`);
      }
      return evicted;
    }

    spawnLightPrisonGimmick(count = 3, waveTemp = false) {
      count = Math.min(count, MAX_OBSTACLE_ON_BOARD);
      if (count <= 0) {
        this.markGimmickSeen('light_prison');
        return 0;
      }
      const evicted = this.evictOldestObstacles(count);
      const freshCands = [];
      const fallbackCands = [];
      for (let r = 0; r < GRID_SIZE; r++) {
        for (let c = 0; c < GRID_SIZE; c++) {
          const cell = this.grid[r][c];
          if (cell && cell.kind === 'block' && !cell.booster && cell.lightPrison === 0) {
            if (evicted.has(`${r},${c}`)) fallbackCands.push({ r, c });
            else freshCands.push({ r, c });
          }
        }
      }
      const shuffle = (arr) => {
        for (let i = arr.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        return arr;
      };
      const picks = [...shuffle(freshCands), ...shuffle(fallbackCands)].slice(0, count);
      for (const { r, c } of picks) {
        this.grid[r][c].lightPrison = 1;
        this.grid[r][c].lightPrisonTemp = Boolean(waveTemp);
        this.grid[r][c].obstacleOrder = ++this.obstacleSeq;
        this.grid[r][c].scale = 1.3;
        this.spawnBurst(c, r, '#fde047', 8);
      }
      if (picks.length > 0) this.markGimmickSeen('light_prison');
      return picks.length;
    }

    // -----------------------------------------------------------------------
    // Stage Gimmicks (10종: 포도 폭탄, 영혼, 미라, 빛의 감옥, 다이너마이트, 소다 분수, 꿀통, 단단한 얼음, 대나무, 유령 램프)
    // -----------------------------------------------------------------------

    splashHoneyFromPot(pr, pc, count = 3) {
      const cands = [];
      for (let r = 0; r < GRID_SIZE; r++) {
        for (let c = 0; c < GRID_SIZE; c++) {
          const cell = this.grid[r][c];
          if (cell && cell.kind === 'block' && !cell.booster && !cell.honey) {
            cands.push({ r, c });
          }
        }
      }
      for (let i = cands.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [cands[i], cands[j]] = [cands[j], cands[i]];
      }
      const picks = cands.slice(0, count);
      for (const p of picks) {
        this.grid[p.r][p.c].honey = 1;
        this.grid[p.r][p.c].scale = 1.28;
        this.spawnBeam(pc, pr, p.c, p.r, '#fbbf24');
        this.spawnBurst(p.c, p.r, '#f59e0b', 7);
      }
      if (picks.length > 0) {
        this.spawnBurst(pc, pr, '#fde047', 8);
      }
      return picks.length;
    }

    spawnGimmickBlocks(kind, count, opts = {}) {
      const isObstacle = kind === 'soul' || kind === 'mummy' || kind === 'hard_ice';
      let evicted = new Set();
      if (isObstacle) {
        count = Math.min(count, MAX_OBSTACLE_ON_BOARD);
        if (count <= 0) {
          this.markGimmickSeen(kind);
          return 0;
        }
        evicted = this.evictOldestObstacles(count);
      }
      if (count <= 0) return 0;
      const freshCands = [];
      const fallbackCands = [];
      for (let r = 0; r < GRID_SIZE; r++) {
        for (let c = 0; c < GRID_SIZE; c++) {
          const cell = this.grid[r][c];
          if (cell && cell.kind === 'block' && !cell.booster && cell.lightPrison === 0) {
            if (evicted.has(`${r},${c}`)) fallbackCands.push({ r, c });
            else freshCands.push({ r, c });
          }
        }
      }
      const shuffle = (arr) => {
        for (let i = arr.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        return arr;
      };
      const picks = [...shuffle(freshCands), ...shuffle(fallbackCands)].slice(0, count);
      const burstColor =
        kind === 'grape_bomb' ? '#a855f7'
          : kind === 'soul' ? '#94a3b8'
            : kind === 'mummy' ? '#e3c28e'
              : kind === 'dynamite' ? '#f97316'
                : kind === 'soda_fountain' ? '#38bdf8'
                  : kind === 'honey_pot' ? '#f59e0b'
                    : kind === 'ghost_lamp' ? '#818cf8'
        : kind === 'rockfall' ? '#d97706'
                      : '#7dd3fc';
      for (const { r, c } of picks) {
        this.grid[r][c] = makeCell(-1, {
          kind,
          vx: c,
          vy: r,
          scale: 1.35,
          ...(isObstacle ? { obstacleOrder: ++this.obstacleSeq } : {}),
          ...opts,
        });
        this.spawnBurst(c, r, burstColor, 7);
      }
      if (picks.length > 0) this.markGimmickSeen(kind);
      return picks.length;
    }

    countKind(kind) {
      let n = 0;
      for (let r = 0; r < GRID_SIZE; r++) {
        for (let c = 0; c < GRID_SIZE; c++) {
          if (this.grid[r][c]?.kind === kind) n++;
        }
      }
      return n;
    }

    markGimmickSeen(gimmickId) {
      const info = getStageGimmickById(gimmickId);
      if (!info) return false;
      if (!Array.isArray(this.saveData.seenGimmicks)) this.saveData.seenGimmicks = [];
      if (this.saveData.seenGimmicks.includes(info.id)) return false;
      this.saveData.seenGimmicks.push(info.id);
      saveGameData(this.saveData);
      if (this.cb && typeof this.cb.onGimmickDiscover === 'function') {
        this.cb.onGimmickDiscover(info);
      }
      return true;
    }

    clearWaveTempGimmicks() {
      const aliveIds = new Set(this.getAliveMonsters().map((m) => m.id));
      let cleared = 0;
      let hasEmpty = false;
      for (let r = 0; r < GRID_SIZE; r++) {
        for (let c = 0; c < GRID_SIZE; c++) {
          const cell = this.grid[r][c];
          if (!cell) {
            hasEmpty = true;
            continue;
          }
          const orphanedSoul = cell.kind === 'soul' && cell.ownerMonsterId != null && !aliveIds.has(cell.ownerMonsterId);
          if (cell.waveTemp || orphanedSoul) {
            this.grid[r][c] = makeCell(this.pickRandomActiveColor(), { vx: c, vy: r, scale: 1.2 });
            this.spawnBurst(c, r, '#e2e8f0', 5);
            cleared++;
          } else if (cell.lightPrison > 0 && cell.lightPrisonTemp) {
            cell.lightPrison = 0;
            cell.lightPrisonTemp = false;
            cell.obstacleOrder = 0;
            cell.scale = 1.18;
            this.spawnBurst(c, r, '#fde047', 5);
            cleared++;
          }
        }
      }
      this.bambooCols = [];
      if (hasEmpty) {
        this.applyGravityAndRefill();
      }
      return cleared;
    }

    relocateCellSafely(cell, excludeR = -1, excludeC = -1) {
      if (!cell) return false;
      const shouldPreserve = Boolean(cell.booster || ((cell.kind === 'grape_bomb' || cell.kind === 'dynamite') && !cell.waveTemp));
      if (!shouldPreserve) return false;
      const cands = [];
      for (let r = 0; r < GRID_SIZE; r++) {
        for (let c = 0; c < GRID_SIZE; c++) {
          if (r === excludeR && c === excludeC) continue;
          const target = this.grid[r]?.[c];
          if (target && target.kind === 'block' && !target.booster && target.lightPrison === 0) {
            cands.push({ r, c });
          }
        }
      }
      if (cands.length === 0) return false;
      const pick = cands[Math.floor(Math.random() * cands.length)];
      cell.vx = pick.c;
      cell.vy = pick.r;
      cell.scale = 1.25;
      this.grid[pick.r][pick.c] = cell;
      return true;
    }

    initWaveSodaFountains() {
      const bottomRow = GRID_SIZE - 1;
      const preferred = [];
      const fallback = [];
      for (let i = 0; i < GRID_SIZE; i++) {
        const cur = this.grid[bottomRow]?.[i];
        if (!cur || (cur.kind === 'block' && !cur.booster)) preferred.push(i);
        else fallback.push(i);
      }
      const shuffle = (arr) => {
        for (let i = arr.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        return arr;
      };
      const cols = [...shuffle(preferred), ...shuffle(fallback)].slice(0, 2).sort((a, b) => a - b);
      for (const c of cols) {
        const displaced = this.grid[bottomRow]?.[c];
        this.grid[bottomRow][c] = makeCell(-1, {
          kind: 'soda_fountain',
          waveTemp: true,
          sodaRemain: SODA_FOUNTAIN_CHARGE_MAX,
          vx: c,
          vy: bottomRow,
          scale: 1.3,
        });
        if (displaced) this.relocateCellSafely(displaced, bottomRow, c);
        this.spawnBurst(c, bottomRow, '#38bdf8', 8);
      }
      this.markGimmickSeen('soda_fountain');
    }

    applyWaveStartGimmicks(waveNum) {
      const gm = this.currentStage?.gimmick || null;
      this.bambooCols = [];
      if (gm === 'grape_bomb') {
        this.spawnGimmickBlocks('grape_bomb', 1, { waveTemp: true });
      } else if (gm === 'soul') {
        this.spawnGimmickBlocks('soul', 3, { waveTemp: true, ownerMonsterId: null });
      } else if (gm === 'mummy') {
        this.spawnGimmickBlocks('mummy', 1, { spreadTurns: 2, waveTemp: false });
      } else if (gm === 'light_prison') {
        this.spawnLightPrisonGimmick(3, true);
      } else if (gm === 'dynamite') {
        this.spawnGimmickBlocks('dynamite', 1, { waveTemp: true, fuse: DYNAMITE_FUSE_MAX });
      } else if (gm === 'soda_fountain') {
        this.initWaveSodaFountains();
      } else if (gm === 'honey_pot') {
        const potCount = (this.subStage === LAND_SUBSTAGE_COUNT && waveNum === STAGE_WAVE_COUNT) ? 3 : 2;
        this.spawnGimmickBlocks('honey_pot', potCount, { waveTemp: true });
      } else if (gm === 'hard_ice') {
        this.spawnGimmickBlocks('hard_ice', 3, { hp: 2, waveTemp: true });
      } else if (gm === 'bamboo') {
        this.initWaveBambooStalks();
      } else if (gm === 'ghost_lamp') {
        this.spawnGimmickBlocks('ghost_lamp', 4, { waveTemp: true, lampLit: false });
      } else if (gm === 'rockfall') {
        this.spawnTopRowRockfalls(2, true);
      }
    }

    spawnTopRowRockfalls(count = 1, waveTemp = true) {
      const preferred = [];
      const fallback = [];
      for (let c = 0; c < GRID_SIZE; c++) {
        const cell = this.grid[0]?.[c];
        if (!cell) {
          preferred.push(c);
        } else if (cell.kind === 'block' && !cell.booster) {
          preferred.push(c);
        } else if (cell.kind !== 'rockfall' && cell.booster !== 'skill') {
          fallback.push(c);
        }
      }
      const shuffle = (arr) => {
        for (let i = arr.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        return arr;
      };
      const cols = [...shuffle(preferred), ...shuffle(fallback)].slice(0, count);
      for (const c of cols) {
        const displaced = this.grid[0]?.[c];
        this.grid[0][c] = makeCell(-1, {
          kind: 'rockfall',
          hp: 2,
          waveTemp: Boolean(waveTemp),
          vx: c,
          vy: -0.75,
          scale: 1.28,
        });
        if (displaced) this.relocateCellSafely(displaced, 0, c);
        this.spawnBurst(c, 0, '#d97706', 8);
      }
      if (cols.length > 0) this.markGimmickSeen('rockfall');
      return cols.length;
    }

    addRockfallPopProgress(amount = 1) {
      if (this.currentStage?.gimmick !== 'rockfall' || amount <= 0) return;
      this.rockfallPopCount = (this.rockfallPopCount || 0) + amount;
    }

    checkRockfallPopSpawn() {
      if (this.currentStage?.gimmick !== 'rockfall') return;
      let totalSpawned = 0;
      while ((this.rockfallPopCount || 0) >= ROCKFALL_POP_THRESHOLD) {
        this.rockfallPopCount -= ROCKFALL_POP_THRESHOLD;
        const n = this.spawnTopRowRockfalls(1, true);
        totalSpawned += n;
        if (n === 0) break;
      }
      if (totalSpawned > 0) {
        this.spawnPopup(GRID_SIZE / 2, 0.85, `🪨 ${ROCKFALL_POP_THRESHOLD}블록 달성! 낙석 +${totalSpawned}`, '#fde047', 1.18);
      }
    }

    addDynamitePopProgress(amount = 1) {
      if (this.currentStage?.gimmick !== 'dynamite' || amount <= 0) return;
      this.dynamitePopCount = (this.dynamitePopCount || 0) + amount;
    }

    checkDynamitePopSpawn() {
      if (this.currentStage?.gimmick !== 'dynamite') return;
      let totalSpawned = 0;
      while ((this.dynamitePopCount || 0) >= DYNAMITE_POP_THRESHOLD) {
        this.dynamitePopCount -= DYNAMITE_POP_THRESHOLD;
        const n = this.spawnGimmickBlocks('dynamite', 1, { waveTemp: true, fuse: DYNAMITE_FUSE_MAX });
        totalSpawned += n;
        if (n === 0) break;
      }
      if (totalSpawned > 0) {
        this.spawnPopup(GRID_SIZE / 2, 0.85, `🧨 ${DYNAMITE_POP_THRESHOLD}블록 달성! 다이너마이트 +${totalSpawned}`, '#fdba74', 1.18);
      }
    }

    triggerDynamiteHit(r, c, chainQueue) {
      const cell = this.grid[r]?.[c];
      if (!cell || cell.kind !== 'dynamite') return;
      const nextFuse = (cell.fuse == null ? DYNAMITE_FUSE_MAX : cell.fuse) - 1;
      if (nextFuse > 0) {
        cell.fuse = nextFuse;
        cell.scale = 1.2;
        cell.shake = 0.24;
        this.spawnBurst(c, r, '#fb923c', 7);
        this.spawnPopup(c + 0.5, Math.max(0.65, r - 0.3), `🧨 점화! (${nextFuse})`, '#fdba74', 1.02);
        this.addScore(50);
      } else {
        this.grid[r][c] = null;
        chainQueue.push({ r, c, type: 'dynamite' });
      }
    }

    chargeSodaFountain(r, c, amount, chainQueue) {
      const cell = this.grid[r]?.[c];
      if (!cell || cell.kind !== 'soda_fountain' || amount <= 0) return;
      const cur = cell.sodaRemain == null ? SODA_FOUNTAIN_CHARGE_MAX : cell.sodaRemain;
      const next = cur - amount;
      if (next > 0) {
        cell.sodaRemain = next;
        cell.scale = 1.15;
        cell.shake = 0.16;
        this.spawnBurst(c, r, '#7dd3fc', 5);
      } else {
        cell.sodaRemain = SODA_FOUNTAIN_CHARGE_MAX;
        if (!this._turnSodaTriggered) this._turnSodaTriggered = new Set();
        const sk = `${r},${c}`;
        if (!this._turnSodaTriggered.has(sk)) {
          this._turnSodaTriggered.add(sk);
          chainQueue.push({ r, c, type: 'soda_fountain' });
        }
      }
    }

    damageRockfall(r, c, chainQueue) {
      const cell = this.grid[r]?.[c];
      if (!cell || cell.kind !== 'rockfall') return;
      cell.hp = Math.max(0, (cell.hp || 2) - 1);
      if (cell.hp > 0) {
        cell.scale = 1.18;
        cell.shake = 0.22;
        this.spawnBurst(c, r, '#d6d3d1', 8);
        this.addScore(60);
      } else {
        this.spawnBurst(c, r, '#f59e0b', 14);
        this.grid[r][c] = null;
        this.addScore(140);
        if (Array.isArray(chainQueue)) {
          chainQueue.push({ r, c, type: 'rockfall' });
        }
      }
    }

    hasUnlitGhostLamp() {
      for (let r = 0; r < GRID_SIZE; r++) {
        for (let c = 0; c < GRID_SIZE; c++) {
          const cell = this.grid[r]?.[c];
          if (cell && cell.kind === 'ghost_lamp' && !cell.lampLit) return true;
        }
      }
      return false;
    }

    lightGhostLamp(r, c) {
      const cell = this.grid[r]?.[c];
      if (!cell || cell.kind !== 'ghost_lamp' || cell.lampLit) return false;
      cell.lampLit = true;
      cell.scale = 1.28;
      cell.shake = 0.16;
      this.spawnBurst(c, r, '#fde047', 11);
      this.addScore(100);
      if (!this.hasUnlitGhostLamp()) {
        this.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2 - 0.5, '🏮 모든 유령 램프 점등! (피해 정상화)', '#fde047', 1.24);
      }
      return true;
    }

    initWaveBambooStalks() {
      const bottomRow = GRID_SIZE - 1;
      const preferred = [];
      const fallback = [];
      for (let i = 0; i < GRID_SIZE; i++) {
        const cur = this.grid[bottomRow]?.[i];
        if (!cur || (cur.kind === 'block' && !cur.booster)) preferred.push(i);
        else fallback.push(i);
      }
      const shuffle = (arr) => {
        for (let i = arr.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        return arr;
      };
      this.bambooCols = [...shuffle(preferred), ...shuffle(fallback)].slice(0, 2).sort((a, b) => a - b);
      for (const c of this.bambooCols) {
        const displaced = this.grid[bottomRow]?.[c];
        this.grid[bottomRow][c] = makeCell(-1, {
          kind: 'bamboo',
          waveTemp: true,
          vx: c,
          vy: bottomRow + 0.3,
          scale: 1.28,
        });
        if (displaced) this.relocateCellSafely(displaced, bottomRow, c);
        this.spawnBurst(c, bottomRow, '#22c55e', 7);
      }
      this.markGimmickSeen('bamboo');
    }

    growBambooColumn(c) {
      if (c < 0 || c >= GRID_SIZE) return false;
      if (!this._turnBambooGrown) this._turnBambooGrown = new Set();
      if (this._turnBambooGrown.has(c)) return false;
      this._turnBambooGrown.add(c);

      // 맨 아래(row 7)부터 연속된 대나무 기둥의 최상단 탐색
      let topRow = GRID_SIZE;
      for (let r = GRID_SIZE - 1; r >= 0; r--) {
        if (this.grid[r]?.[c]?.kind === 'bamboo') {
          topRow = r;
        } else {
          break;
        }
      }

      if (topRow > 0) {
        const growRow = topRow - 1;
        const displaced = this.grid[growRow]?.[c];
        this.grid[growRow][c] = makeCell(-1, {
          kind: 'bamboo',
          waveTemp: true,
          vx: c,
          vy: Math.min(GRID_SIZE - 1, growRow + 0.45),
          scale: 1.28,
        });
        if (displaced) this.relocateCellSafely(displaced, growRow, c);
        this.spawnBurst(c, growRow, '#4ade80', 8);
        this.addScore(50);
        return true;
      }

      // 이미 맨 위칸(row 0)까지 자란 상태에서 한 번 더 성장 -> 맨 위칸 돌파!
      // 대나무가 부서지며 적 하나에게 블록 10칸 만큼의 데미지를 입히고, 다시 1칸(row 7)부터 성장!
      for (let r = 0; r < GRID_SIZE - 1; r++) {
        if (this.grid[r]?.[c]?.kind === 'bamboo') {
          this.grid[r][c] = null;
          this.spawnBurst(c, r, '#86efac', 9);
        }
      }
      // 맨 아래(row 7)는 다시 1칸부터 자라도록 새싹 유지
      this.grid[GRID_SIZE - 1][c] = makeCell(-1, {
        kind: 'bamboo',
        waveTemp: true,
        vx: c,
        vy: GRID_SIZE - 1,
        scale: 1.32,
      });
      this.sound.playSlash();
      this.screenShake = Math.max(this.screenShake, 0.25);
      this.spawnLineBeam(0, c, false);
      this.spawnShockwave(c + 0.5, 0.5, 2.8, '#4ade80');
      this.spawnPopup(c + 0.5, 1.0, '🎋 대나무 돌파! (×10 피해)', '#86efac', 1.28);
      if (Array.isArray(this.turnOrbHits)) {
        this.turnOrbHits.push({
          r: 0,
          c,
          colorId: 2, // 🍃 풀 속성 구체 (블록 10칸 만큼의 데미지)
          mult: 10,
          hasHoney: false,
          fromBamboo: true,
        });
      }
      this.addScore(400);
      return true;
    }

    releaseMonsterSouls(monsterId) {
      let released = 0;
      for (let r = 0; r < GRID_SIZE; r++) {
        for (let c = 0; c < GRID_SIZE; c++) {
          const cell = this.grid[r][c];
          if (cell && cell.kind === 'soul' && cell.ownerMonsterId === monsterId) {
            this.spawnBurst(c, r, '#cbd5e1', 10);
            this.grid[r][c] = null;
            released++;
          }
        }
      }
      if (released > 0) {
        this.applyGravityAndRefill();
        this.computeClusterHints();
        this.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2 + 0.5, `👻 영혼 블록 ${released}개 해방!`, '#cbd5e1', 1.12);
      }
      return released;
    }

    tickMummyBlocks() {
      const mummies = [];
      for (let r = 0; r < GRID_SIZE; r++) {
        for (let c = 0; c < GRID_SIZE; c++) {
          const cell = this.grid[r][c];
          if (cell && cell.kind === 'mummy') mummies.push({ r, c, cell });
        }
      }
      if (mummies.length === 0) return 0;

      let spreadTotal = 0;
      for (const { r, c, cell } of mummies) {
        if (this.grid[r][c] !== cell) continue;
        cell.spreadTurns = (cell.spreadTurns || 2) - 1;
        if (cell.spreadTurns <= 0) {
          cell.spreadTurns = 2;
          const cardinal = [];
          const diag = [];
          for (let dr = -1; dr <= 1; dr++) {
            for (let dc = -1; dc <= 1; dc++) {
              if (dr === 0 && dc === 0) continue;
              const nr = r + dr, nc = c + dc;
              const nb = this.grid[nr]?.[nc];
              if (nb && nb.kind === 'block' && !nb.booster && nb.lightPrison === 0) {
                if (Math.abs(dr) + Math.abs(dc) === 1) cardinal.push({ nr, nc });
                else diag.push({ nr, nc });
              }
            }
          }
          const shuffle = (arr) => {
            for (let i = arr.length - 1; i > 0; i--) {
              const j = Math.floor(Math.random() * (i + 1));
              [arr[i], arr[j]] = [arr[j], arr[i]];
            }
            return arr;
          };
          const targets = [...shuffle(cardinal), ...shuffle(diag)].slice(0, 2);
          if (targets.length > 0) {
            this.evictOldestObstacles(targets.length, new Set([`${r},${c}`]));
            for (const { nr, nc } of targets) {
              this.grid[nr][nc] = makeCell(-1, { kind: 'mummy', spreadTurns: 2, waveTemp: false, obstacleOrder: ++this.obstacleSeq, vx: nc, vy: nr, scale: 1.3 });
              this.spawnBurst(nc, nr, '#e3c28e', 6);
              spreadTotal++;
            }
          }
        }
      }
      if (spreadTotal > 0) {
        this.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2 + 0.65, `🧻 미라 블록 ${spreadTotal}칸 확산!`, '#f5d9a6', 1.06);
      }
      return spreadTotal;
    }

    damageHardIce(r, c) {
      const cell = this.grid[r]?.[c];
      if (!cell || cell.kind !== 'hard_ice') return;
      cell.hp = Math.max(0, (cell.hp || 2) - 1);
      if (cell.hp > 0) {
        this.spawnBurst(c, r, '#bae6fd', 8);
        this.addScore(60);
      } else {
        this.spawnBurst(c, r, '#7dd3fc', 14);
        this.grid[r][c] = null;
        this.addScore(140);
      }
    }

    // -----------------------------------------------------------------------
    // Cluster Detection & Board Utilities
    // -----------------------------------------------------------------------

    findBlockGroup(sr, sc) {
      const start = this.grid[sr]?.[sc];
      if (!start || start.kind !== 'block' || start.booster || start.lightPrison > 0) return [];
      const targetColor = start.color;
      const visited = new Set([`${sr},${sc}`]);
      const queue = [{ r: sr, c: sc }];
      const group = [];

      for (let qi = 0; qi < queue.length; qi++) {
        const cur = queue[qi];
        group.push(cur);
        for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const nr = cur.r + dr;
          const nc = cur.c + dc;
          if (nr < 0 || nr >= GRID_SIZE || nc < 0 || nc >= GRID_SIZE) continue;
          const key = `${nr},${nc}`;
          if (visited.has(key)) continue;
          const cell = this.grid[nr][nc];
          if (cell && cell.kind === 'block' && !cell.booster && cell.lightPrison === 0 && cell.color === targetColor) {
            visited.add(key);
            queue.push({ r: nr, c: nc });
          }
        }
      }
      return group;
    }

    findAdjacentBoosters(sr, sc) {
      const start = this.grid[sr]?.[sc];
      if (!start || !start.booster || start.booster === 'skill') return [];
      const visited = new Set([`${sr},${sc}`]);
      const queue = [{ r: sr, c: sc }];
      const group = [];
      for (let qi = 0; qi < queue.length; qi++) {
        const cur = queue[qi];
        group.push(cur);
        for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const nr = cur.r + dr;
          const nc = cur.c + dc;
          if (nr < 0 || nr >= GRID_SIZE || nc < 0 || nc >= GRID_SIZE) continue;
          const key = `${nr},${nc}`;
          if (visited.has(key)) continue;
          const cell = this.grid[nr][nc];
          if (cell && cell.booster && cell.booster !== 'skill') {
            visited.add(key);
            queue.push({ r: nr, c: nc });
          }
        }
      }
      return group;
    }

    computeClusterHints() {
      const seen = new Set();
      for (let r = 0; r < GRID_SIZE; r++)
        for (let c = 0; c < GRID_SIZE; c++)
          if (this.grid[r][c]) this.grid[r][c].hintBadge = null;

      for (let r = 0; r < GRID_SIZE; r++) {
        for (let c = 0; c < GRID_SIZE; c++) {
          const k = `${r},${c}`;
          if (seen.has(k)) continue;
          const cell = this.grid[r][c];
          if (!cell || cell.kind !== 'block' || cell.booster || cell.lightPrison > 0) continue;
          const grp = this.findBlockGroup(r, c);
          grp.forEach((p) => seen.add(`${p.r},${p.c}`));
          const badge = grp.length >= 9 ? 'rainbow' : grp.length >= 7 ? 'bomb' : grp.length >= 5 ? 'rocket' : null;
          if (badge) grp.forEach((p) => { this.grid[p.r][p.c].hintBadge = badge; });
        }
      }
    }

    updateHover(pos) {
      this.hoverCell = pos;
      this.hoverGroup.clear();
      if (!pos || this.status !== 'playing') return;
      const cell = this.grid[pos.r]?.[pos.c];
      if (!cell) return;
      if (cell.booster === 'skill') {
        this.hoverGroup.add(`${pos.r},${pos.c}`);
      } else if (cell.booster) {
        this.findAdjacentBoosters(pos.r, pos.c).forEach((p) => this.hoverGroup.add(`${p.r},${p.c}`));
      } else if (cell.kind === 'block') {
        const grp = this.findBlockGroup(pos.r, pos.c);
        if (grp.length >= 2) grp.forEach((p) => this.hoverGroup.add(`${p.r},${p.c}`));
      }
    }

    hasValidMove() {
      for (let r = 0; r < GRID_SIZE; r++)
        for (let c = 0; c < GRID_SIZE; c++) {
          const cell = this.grid[r][c];
          if (!cell) continue;
          if (cell.booster && cell.lightPrison === 0) return true;
          if (cell.kind === 'block' && !cell.booster && cell.lightPrison === 0) {
            const right = c + 1 < GRID_SIZE ? this.grid[r][c + 1] : null;
            if (right && right.kind === 'block' && !right.booster && right.lightPrison === 0 && right.color === cell.color) return true;
            const down = r + 1 < GRID_SIZE ? this.grid[r + 1][c] : null;
            if (down && down.kind === 'block' && !down.booster && down.lightPrison === 0 && down.color === cell.color) return true;
          }
        }
      return false;
    }

    ensurePlayableBoard(silent = false) {
      if (this.hasValidMove()) return true;
      const blocks = [];
      for (let r = 0; r < GRID_SIZE; r++)
        for (let c = 0; c < GRID_SIZE; c++) {
          const cell = this.grid[r][c];
          if (cell && cell.kind === 'block' && !cell.booster && cell.lightPrison === 0) blocks.push({ r, c, cell });
        }
      if (blocks.length < 2) return false;
      for (let a = 0; a < 8; a++) {
        for (let i = blocks.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          const tmp = blocks[i].cell.color;
          blocks[i].cell.color = blocks[j].cell.color;
          blocks[j].cell.color = tmp;
        }
        if (this.hasValidMove()) break;
      }
      if (!this.hasValidMove()) {
        for (const item of blocks) {
          const cands = [this.grid[item.r]?.[item.c + 1], this.grid[item.r + 1]?.[item.c]];
          const nb = cands.find((x) => x && x.kind === 'block' && !x.booster && x.lightPrison === 0);
          if (nb) {
            nb.color = item.cell.color;
            break;
          }
        }
      }
      if (this.hasValidMove()) {
        if (!silent) this.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2, '✨ 블록 셔플!', '#fff28c', 1.2);
        return true;
      }
      return false;
    }

    // -----------------------------------------------------------------------
    // Attack Orb Barrage
    // -----------------------------------------------------------------------

    getCellShellCoords(r, c) {
      const shellRect = this.fx?.shellEl?.getBoundingClientRect?.() || { left: 0, top: 0 };
      const canvasRect = this.canvas.getBoundingClientRect();
      return {
        x: canvasRect.left - shellRect.left + this.padPx + (c + 0.5) * this.cellPx,
        y: canvasRect.top - shellRect.top + this.padPx + (r + 0.5) * this.cellPx,
      };
    }

    async fireAttackOrbs(orbHits) {
      if (!orbHits || orbHits.length === 0) return;
      const aliveStart = this.getAliveMonsters();
      if (aliveStart.length === 0) return;

      const turnHasHoney = orbHits.some((h) => Boolean(h.hasHoney));
      const specialHits = orbHits
        .filter((h) => Boolean(h.fromDynamite || h.fromSodaFountain || h.fromBamboo))
        .map((h) => ({
          ...h,
          mult: h.mult || 1,
          honeyCount: h.hasHoney ? 1 : 0,
        }));
      const normalHits = orbHits.filter((h) => !h.fromDynamite && !h.fromSodaFountain && !h.fromBamboo);
      let normalLaunch = normalHits.map((h) => ({ ...h, mult: h.mult || 1, honeyCount: h.hasHoney ? 1 : 0 }));
      if (normalHits.length > 24) {
        const byColor = new Map();
        for (const h of normalHits) {
          if (!byColor.has(h.colorId)) byColor.set(h.colorId, []);
          byColor.get(h.colorId).push(h);
        }
        const condensed = [];
        const colorGroups = [...byColor.values()];
        const totalCnt = normalHits.length;
        for (const grp of colorGroups) {
          const slots = Math.max(1, Math.min(grp.length, Math.round((grp.length / totalCnt) * 24)));
          const step = grp.length / slots;
          for (let i = 0; i < slots; i++) {
            const startIdx = Math.floor(i * step);
            const endIdx = Math.floor((i + 1) * step);
            if (endIdx <= startIdx) continue;
            const sample = grp[startIdx];
            let hCnt = 0;
            for (let k = startIdx; k < endIdx; k++) if (grp[k].hasHoney) hCnt++;
            condensed.push({ r: sample.r, c: sample.c, colorId: sample.colorId, mult: endIdx - startIdx, honeyCount: hCnt });
          }
        }
        normalLaunch = condensed;
      }
      const hitsToLaunch = [...normalLaunch, ...specialHits];

      const simHp = new Map();
      for (const m of aliveStart) simHp.set(m.id, m.hp);

      const plan = [];
      for (let i = 0; i < hitsToLaunch.length; i++) {
        const h = hitsToLaunch[i];
        const mult = h.mult || 1;
        const honeyCount = h.honeyCount || 0;
        const isVuln = (m) => {
          if (m.key === 'jetbird' && m.isBoss) return Boolean(h.fromSodaFountain);
          if (m.key === 'giantbear' && m.isBoss) return turnHasHoney;
          return true;
        };
        const stillUpAll = aliveStart.filter((m) => (simHp.get(m.id) || 0) > 0);
        const stillUpVuln = stillUpAll.filter(isVuln);
        const stillUp = stillUpVuln.length > 0 ? stillUpVuln : stillUpAll;
        let target = null;

        if (stillUp.length > 0) {
          // 기믹 전용 구체는 해당 기믹 보스를 우선 조준!
          if (h.fromDynamite) {
            const se = stillUpVuln.find((m) => m.key === 'stoneeater' && m.isBoss);
            if (se) target = se;
          } else if (h.fromSodaFountain) {
            const jb = stillUpVuln.find((m) => m.key === 'jetbird' && m.isBoss);
            if (jb) target = jb;
          } else if (h.fromBamboo) {
            const ul = stillUpVuln.find((m) => m.key === 'ulroof' && m.isBoss);
            if (ul) target = ul;
          }
          if (!target && this.lockedTargetId != null) {
            const locked = stillUpAll.find((m) => m.id === this.lockedTargetId);
            if (locked && isVuln(locked)) target = locked;
            else if (locked && stillUpVuln.length === 0) target = locked;
          }
          if (!target) {
            const weakOnes = stillUp.filter((m) => m.weakness === h.colorId);
            if (weakOnes.length > 0) {
              target = weakOnes.reduce((lowest, m) => ((simHp.get(m.id) || 0) < (simHp.get(lowest.id) || 0) ? m : lowest), weakOnes[0]);
            }
          }
          if (!target) {
            target = stillUp.reduce((lowest, m) => ((simHp.get(m.id) || 0) < (simHp.get(lowest.id) || 0) ? m : lowest), stillUp[0]);
          }
        } else {
          target = plan.length > 0 ? plan[plan.length - 1].target : aliveStart[0];
        }

        const isImmune = !isVuln(target);
        const isWeak = !isImmune && target.weakness === h.colorId;
        const baseSum = this.heroAtk * mult + HONEY_ATK_BONUS * honeyCount;
        const ghostLampMult = this.hasUnlitGhostLamp() ? (2 / 3) : 1;
        const ulroofMult = (target.key === 'ulroof' && target.isBoss && !h.fromBamboo) ? (2 / 3) : 1;
        const stoneEaterMult = (target.key === 'stoneeater' && target.isBoss && !h.fromDynamite) ? (1 / 3) : 1;
        const dmg = isImmune ? 0 : +(baseSum * (isWeak ? 2 : 1) * ghostLampMult * ulroofMult * stoneEaterMult).toFixed(1);
        simHp.set(target.id, Math.max(0, +((simHp.get(target.id) || 0) - dmg).toFixed(1)));
        plan.push({ r: h.r, c: h.c, colorId: h.colorId, target, dmg, isWeak, isImmune });
      }

      const gen = this._orbGen;
      const staggerMs = plan.length > 10 ? 14 : 20;
      const flightMs = 205;

      // 논리 HP·처치 보상은 즉시 반영해 다음 연타가 정확한 잔여 체력/약점을 계산할 수 있게 함
      const slainCoinMap = new Map();
      for (let i = 0; i < plan.length; i++) {
        const item = plan[i];
        const m = item.target;
        if (!m) continue;
        if (typeof m.displayHp !== 'number') m.displayHp = m.hp;
        const wasAlive = m.alive && m.hp > 0;
        if (wasAlive && !item.isImmune) {
          m.hp = Math.max(0, +(m.hp - item.dmg).toFixed(2));
          if (m.hp <= 0) {
            const coins = this.handleSingleMonsterSlain(m, { deferVisualDefeat: true });
            if (coins > 0) slainCoinMap.set(m.id, coins);
          }
        }
      }

      const lastOrbIdxByMon = new Map();
      for (let i = 0; i < plan.length; i++) {
        if (plan[i].target) lastOrbIdxByMon.set(plan[i].target.id, i);
      }

      let maxArriveMs = 0;
      for (let i = 0; i < plan.length; i++) {
        const item = plan[i];
        const delayMs = i * staggerMs;
        const arriveMs = delayMs + flightMs;
        if (arriveMs > maxArriveMs) maxArriveMs = arriveMs;
        const blk = BLOCKS[item.colorId] || BLOCKS[0];
        const startPt = this.getCellShellCoords(item.r, item.c);
        const endPt = this.cb.getMonsterCenter(item.target.id);

        if (this.fx) {
          this.fx.addOrb({
            sx: startPt.x, sy: startPt.y, ex: endPt.x, ey: endPt.y,
            color: blk.fill, light: blk.light, isWeak: item.isWeak, delayMs, durationMs: flightMs,
          });
        }

        setTimeout(() => {
          if (this._orbGen !== gen) return;
          const m = item.target;
          if (!m) return;
          const hitPt = this.cb.getMonsterCenter(m.id);
          if (!item.isImmune) {
            const curDisp = typeof m.displayHp === 'number' ? m.displayHp : m.hp;
            m.displayHp = Math.max(m.hp, +(curDisp - item.dmg).toFixed(2));
          }
          if (lastOrbIdxByMon.get(m.id) === i) {
            m.displayHp = Math.min(typeof m.displayHp === 'number' ? m.displayHp : m.hp, m.hp);
          }
          this.sound.playOrbHit(item.isWeak, i);
          if (this.fx) {
            if (item.isImmune) {
              const immTxt = m.key === 'jetbird' ? '⛲ 소다 분수 필요!' : '🍯 꿀 필요!';
              this.fx.spawnImpact(hitPt.x, hitPt.y, '#fbbf24', '#fef08a', i === 0 ? immTxt : '면역', false);
            } else {
              const dispVal = +(item.dmg.toFixed(1));
              const dmgTxt = Number.isInteger(dispVal) ? String(dispVal) : dispVal.toFixed(1);
              this.fx.spawnImpact(
                hitPt.x, hitPt.y, blk.fill, blk.light,
                item.isWeak ? `⚡-${dmgTxt}` : `-${dmgTxt}`,
                item.isWeak
              );
            }
          }
          this.cb.onMonsterVisual(m.id, 'hit');
          if (!m.alive && m.displayHp <= 0 && !m._defeatVisualShown) {
            m._defeatVisualShown = true;
            this.sound.playMonsterDefeat();
            this.cb.onMonsterVisual(m.id, 'defeat');
            const cGain = slainCoinMap.get(m.id) || m.rewardCoins || (m.isBoss ? 100 : 18);
            if (this.fx) {
              this.fx.spawnFloat(hitPt.x, hitPt.y - 26, `🪙 +${cGain}`, '#ffe066', m.isBoss ? 1.32 : 1.08);
            }
          }
          this.cb.onHudUpdate();
        }, arriveMs);
      }

      // 웨이브 전멸 시에만 막타 구체가 꽂힐 때까지 잠깐 대기, 평상시엔 80ms 후 즉시 연타 허용!
      const waveClearedNow = this.getAliveMonsters().length === 0;
      if (waveClearedNow) {
        await this.delay(Math.min(260, Math.max(150, maxArriveMs)));
        for (const m of this.monsters) {
          m.displayHp = m.hp;
          if (!m.alive && !m._defeatVisualShown) {
            m._defeatVisualShown = true;
            this.sound.playMonsterDefeat();
            this.cb.onMonsterVisual(m.id, 'defeat');
          }
        }
        this.cb.onHudUpdate();
      } else {
        await this.delay(80);
      }
    }

    handleSingleMonsterSlain(m, opts = {}) {
      if (!m.alive) return 0;
      m.alive = false;
      if (this.lockedTargetId === m.id) this.lockedTargetId = null;

      this.kills += 1;
      this.saveData.totalKills = (this.saveData.totalKills || 0) + 1;
      if (this.kills > this.saveData.bestKills) this.saveData.bestKills = this.kills;
      this.addScore(m.rewardScore);

      // Award Coins (Boss = 100, Normal = 18)
      const gainedCoins = m.rewardCoins || (m.isBoss ? 100 : 18);
      this.saveData.coins = (this.saveData.coins || 0) + gainedCoins;
      if (!opts.deferVisualDefeat && this.fx) {
        const pt = this.cb.getMonsterCenter(m.id);
        this.fx.spawnFloat(pt.x, pt.y - 26, `🪙 +${gainedCoins}`, '#ffe066', m.isBoss ? 1.32 : 1.08);
      }

      // v0.23.0: 레벨/EXP 폐지 (공격력 10 고정 · 3하트 단판 긴장감 유지)
      this.purifyBoard(m.isBoss ? Infinity : 1);
      this.releaseMonsterSouls(m.id);
      this.syncEnemyTurnQueue(true);

      // Stage gimmick kill triggers (scoped cleanly to stage gimmick):
      if (this.currentStage?.gimmick === 'grape_bomb' && GRAPE_BOMB_MONSTERS.has(m.key)) {
        if (this.spawnGimmickBlocks('grape_bomb', 1, { waveTemp: false }) > 0) {
          this.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2 + 0.72, '🍇 포도 폭탄 생성!', '#d8b4fe', 1.12);
        }
      }

      if (!opts.deferVisualDefeat) {
        m.displayHp = 0;
        m._defeatVisualShown = true;
        this.sound.playMonsterDefeat();
        this.cb.onMonsterVisual(m.id, 'defeat');
      }

      if (m.isBoss) {
        this.triggerHitstop(0.08, 0.42, true);
        this.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2, `👑 ${m.name} 토벌!`, '#8ef55b', 1.26);
        const rr = 2 + Math.floor(Math.random() * 4);
        const cc = 2 + Math.floor(Math.random() * 4);
        if (this.grid[rr][cc] && this.grid[rr][cc].kind === 'block' && !this.grid[rr][cc].booster) {
          this.grid[rr][cc].booster = 'bomb';
          this.grid[rr][cc].scale = 1.45;
        }
      }
      this.cb.onHudUpdate();
      return gainedCoins;
    }

    // -----------------------------------------------------------------------
    // Tap Handling (Normal Blocks, Boosters & Board Skill Blocks!)
    // -----------------------------------------------------------------------

    async handleTap(r, c) {
      if (this.status === 'animating') {
        if (this._animStartMs && (Date.now() - this._animStartMs) > 3500) {
          // Safety watchdog: recover immediately if a prior turn animation ever stalled
          console.warn('[MonsterPuzzle] Recovering stalled animating state');
          this.status = 'playing';
          this._animStartMs = 0;
          this.queuedTap = null;
        } else {
          // 1회 입력 버퍼링: 애니메이션 직후 바로 다음 탭 이어서 실행!
          this.queuedTap = { r, c };
          return;
        }
      }
      if (this.status !== 'playing') return;
      const cell = this.grid[r]?.[c];
      if (!cell) return;
      const runGen = this._runGen || 0;
      try {
        await this._executeTapInner(r, c, cell, runGen);
      } catch (err) {
        console.error('[MonsterPuzzle] handleTap error:', err);
        this.queuedTap = null;
        if ((this._runGen || 0) === runGen && this.status === 'animating') {
          this.status = 'playing';
          this._animStartMs = 0;
          this.ensurePlayableBoard(true);
          this.computeClusterHints();
          this.cb?.onHudUpdate?.();
        }
      }
    }

    async _executeTapInner(r, c, cell, runGen = this._runGen || 0) {

      if (cell.kind !== 'block' || cell.lightPrison > 0) {
        cell.shake = 0.25;
        this.sound.playInvalid();
        return;
      }

      // Tapping a Skill Block spawned on the board activates it (free turn!)
      if (cell.booster === 'skill') {
        const sId = cell.skillId || this.getEquippedSkills()[0];
        this.status = 'animating';
        this._animStartMs = Date.now();
        this.turnCount = (this.turnCount || 0) + 1;
        this.cb.onPlayerAction?.({ type: 'tap', kind: 'skill', turnCount: this.turnCount });
        this.grid[r][c] = null;
        this.turnOrbHits = [];
        this._turnHoneyTriggered = new Set();
        this._turnSodaTriggered = new Set();
        this._turnBambooGrown = new Set();
        this._pendingSkillEffects = [];
        const chainQueue = [];
        await this.executeSkillAt(r, c, sId, chainQueue);
        if ((this._runGen || 0) !== runGen) return;
        await this.processChainQueue(chainQueue);
        if ((this._runGen || 0) !== runGen) return;
        this.applyGravityAndRefill();
        this.trySpawnSkillBlocksFromCharge();
        this.ensurePlayableBoard(false);
        this.computeClusterHints();
        this.cb.onHudUpdate();
        await this.fireAttackOrbs(this.turnOrbHits);
        if ((this._runGen || 0) !== runGen) return;
        this.flushPendingSkillEffects(false);
        await this.finishTurn(false, runGen);
        return;
      }

      if (cell.booster) {
        this.status = 'animating';
        this._animStartMs = Date.now();
        this.turnCount = (this.turnCount || 0) + 1;
        this.cb.onPlayerAction?.({ type: 'tap', kind: 'booster', turnCount: this.turnCount });
        this.combo++;
        this.maxCombo = Math.max(this.maxCombo, this.combo);
        this.turnOrbHits = [];
        this._turnHoneyTriggered = new Set();
        this._turnSodaTriggered = new Set();
        this._turnBambooGrown = new Set();
        this._pendingSkillEffects = [];
        await this.activateBoosterAt(r, c);
        if ((this._runGen || 0) !== runGen) return;
        this.applyGravityAndRefill();
        this.trySpawnSkillBlocksFromCharge();
        this.ensurePlayableBoard(false);
        this.computeClusterHints();
        this.cb.onHudUpdate();
        await this.fireAttackOrbs(this.turnOrbHits);
        if ((this._runGen || 0) !== runGen) return;
        this.flushPendingSkillEffects(true);
        await this.finishTurn(true, runGen);
        return;
      }

      const group = this.findBlockGroup(r, c);
      if (group.length < 2) {
        cell.shake = 0.25;
        this.sound.playInvalid();
        return;
      }

      this.status = 'animating';
      this._animStartMs = Date.now();
      this.turnCount = (this.turnCount || 0) + 1;
      this.cb.onPlayerAction?.({ type: 'tap', kind: 'block', count: group.length, turnCount: this.turnCount });
      this.combo++;
      this.maxCombo = Math.max(this.maxCombo, this.combo);

      const colorId = cell.color;
      const isWeakAny = this.getActiveWeaknessSet().has(colorId);

      let spawnBooster = null;
      if (group.length >= 9) spawnBooster = 'rainbow';
      else if (group.length >= 7) spawnBooster = 'bomb';
      else if (group.length >= 5) spawnBooster = Math.random() < 0.5 ? 'rocket_h' : 'rocket_v';

      const adjacentCounts = new Map();
      const orbHits = [];
      this.turnOrbHits = orbHits;
      this._turnHoneyTriggered = new Set();
      this._turnSodaTriggered = new Set();
      this._turnBambooGrown = new Set();
      this._pendingSkillEffects = [];

      for (const pos of group) {
        const gCell = this.grid[pos.r][pos.c];
        if (!gCell) continue;
        for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const nr = pos.r + dr, nc = pos.c + dc;
          const nb = this.grid[nr]?.[nc];
          if (!nb) continue;
          if (
            nb.lightPrison > 0 ||
            nb.kind === 'grape_bomb' ||
            nb.kind === 'soul' ||
            nb.kind === 'mummy' ||
            nb.kind === 'dynamite' ||
            nb.kind === 'soda_fountain' ||
            nb.kind === 'hard_ice' ||
            nb.kind === 'honey_pot' ||
            nb.kind === 'bamboo' ||
            nb.kind === 'ghost_lamp' ||
            nb.kind === 'rockfall'
          ) {
            const k = `${nr},${nc}`;
            adjacentCounts.set(k, (adjacentCounts.get(k) || 0) + 1);
          }
        }
        orbHits.push({ r: pos.r, c: pos.c, colorId, hasHoney: Boolean(gCell.honey) });
        this.spawnBurst(pos.c, pos.r, BLOCKS[colorId].fill, 6);
        this.grid[pos.r][pos.c] = null;
      }

      const chainQueue = [];
      for (const [key, touchCount] of adjacentCounts.entries()) {
        const [hr, hc] = key.split(',').map(Number);
        const hCell = this.grid[hr]?.[hc];
        if (!hCell || touchCount <= 0) continue;
        if (hCell.lightPrison > 0) {
          hCell.lightPrison = 0;
          hCell.lightPrisonTemp = false;
          hCell.obstacleOrder = 0;
          hCell.scale = 1.22;
          this.spawnBurst(hc, hr, '#fde047', 9);
        } else if (hCell.kind === 'hard_ice') {
          this.damageHardIce(hr, hc);
        } else if (hCell.kind === 'rockfall') {
          this.damageRockfall(hr, hc, chainQueue);
        } else if (hCell.kind === 'soul') {
          this.grid[hr][hc] = null;
          this.spawnBurst(hc, hr, '#cbd5e1', 9);
          this.addScore(60);
        } else if (hCell.kind === 'mummy') {
          this.grid[hr][hc] = null;
          this.spawnBurst(hc, hr, '#e3c28e', 9);
          this.addScore(60);
        } else if (hCell.kind === 'bamboo') {
          this.growBambooColumn(hc);
        } else if (hCell.kind === 'ghost_lamp') {
          this.lightGhostLamp(hr, hc);
        } else if (hCell.kind === 'grape_bomb') {
          this.grid[hr][hc] = null;
          chainQueue.push({ r: hr, c: hc, type: 'grape_bomb' });
        } else if (hCell.kind === 'dynamite') {
          this.triggerDynamiteHit(hr, hc, chainQueue);
        } else if (hCell.kind === 'soda_fountain') {
          this.chargeSodaFountain(hr, hc, touchCount, chainQueue);
        } else if (hCell.kind === 'honey_pot') {
          hCell.shake = 0.24;
          const pk = `${hr},${hc}`;
          if (!this._turnHoneyTriggered.has(pk)) {
            this._turnHoneyTriggered.add(pk);
            const applied = this.splashHoneyFromPot(hr, hc, 3);
            if (applied > 0) this.spawnPopup(hc + 0.5, Math.max(0.65, hr - 0.35), `🍯 꿀 도포 +${applied}!`, '#fde047', 1.08);
          }
        }
      }

      this.addScore(group.length * 25 + Math.max(0, group.length - 3) * 35 + (isWeakAny ? orbHits.length * 20 : 0));
      this.addSkillCharge(colorId, orbHits.length);
      this.addRockfallPopProgress(orbHits.length);
      this.addDynamitePopProgress(orbHits.length);

      if (chainQueue.length > 0) {
        await this.processChainQueue(chainQueue);
        if ((this._runGen || 0) !== runGen) return;
      }

      if (group.length >= 9) {
        this.triggerHitstop(0.11, 0.42, true);
      } else if (group.length >= 7) {
        this.triggerHitstop(0.085, 0.30, true);
      }

      if (spawnBooster && !this.grid[r][c]) {
        this.grid[r][c] = makeCell(spawnBooster === 'rainbow' ? -1 : colorId, {
          kind: 'block',
          booster: spawnBooster,
          vx: c,
          vy: r,
          scale: 1.45,
        });
        this.sound.playBoosterCreate();
        const lbl = spawnBooster === 'rainbow' ? '🌈 무지개 오브!' : spawnBooster === 'bomb' ? '💣 폭탄 생성!' : '🚀 로켓 생성!';
        this.spawnPopup(c + 0.5, Math.max(0.6, r - 0.55), lbl, '#fff28c', 1.1);
      } else {
        this.sound.playPop(this.combo, group.length, isWeakAny);
      }

      this.applyGravityAndRefill();
      this.trySpawnSkillBlocksFromCharge();
      this.ensurePlayableBoard(false);
      this.computeClusterHints();
      this.cb.onHudUpdate();

      await this.fireAttackOrbs(orbHits);
      if ((this._runGen || 0) !== runGen) return;
      this.flushPendingSkillEffects(true);
      await this.finishTurn(true, runGen);
    }

    async executeSkillAt(r, c, skillId, chainQueue) {
      if (!HERO_SKILLS[skillId]) return;
      const sid = skillId;
      // 원소 동료 스킬: 스킬로 파괴된 블록은 '동료 스킬 속성' 구체로 공격
      const prevOverride = this.skillElementOverride;
      const el = HERO_SKILLS[sid].element;
      this.skillElementOverride = typeof el === 'number' ? el : null;
      try {
        this.runSkillPattern(r, c, sid, chainQueue);
      } finally {
        this.skillElementOverride = prevOverride ?? null;
      }
    }

    runSkillPattern(r, c, sid, chainQueue) {
      this.triggerHitstop(0.095, 0.38, true);

      const pickRandomCells = (count) => {
        const cands = [];
        for (let rr = 0; rr < GRID_SIZE; rr++) {
          for (let cc = 0; cc < GRID_SIZE; cc++) {
            if (rr === r && cc === c) continue;
            if (this.grid[rr][cc] && this.grid[rr][cc].kind !== 'honey_pot') cands.push({ rr, cc });
          }
        }
        for (let i = cands.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [cands[i], cands[j]] = [cands[j], cands[i]];
        }
        return cands.slice(0, count);
      };

      const pickNearestCells = (count, centerR = r, centerC = c) => {
        const cands = [];
        for (let rr = 0; rr < GRID_SIZE; rr++) {
          for (let cc = 0; cc < GRID_SIZE; cc++) {
            if (rr === r && cc === c) continue;
            const d2 = (rr - centerR) * (rr - centerR) + (cc - centerC) * (cc - centerC);
            cands.push({ rr, cc, d2 });
          }
        }
        cands.sort((a, b) => a.d2 - b.d2);
        return cands.slice(0, count);
      };

      const runMultiExplosions = (epicenterCount, totalCount, mainColor, subColor) => {
        const pool = [];
        for (let rr = 1; rr < GRID_SIZE - 1; rr++) {
          for (let cc = 1; cc < GRID_SIZE - 1; cc++) {
            pool.push({ rr, cc });
          }
        }
        for (let i = pool.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [pool[i], pool[j]] = [pool[j], pool[i]];
        }
        const centers = [];
        for (const pt of pool) {
          if (centers.every((o) => Math.abs(o.rr - pt.rr) + Math.abs(o.cc - pt.cc) >= 3)) {
            centers.push(pt);
            if (centers.length >= epicenterCount) break;
          }
        }
        while (centers.length < epicenterCount && pool.length > 0) {
          const pt = pool.pop();
          if (!centers.some((o) => o.rr === pt.rr && o.cc === pt.cc)) centers.push(pt);
        }
        for (const ctr of centers) {
          this.spawnBeam(c, r, ctr.cc, ctr.rr, subColor);
          this.spawnShockwave(ctr.cc + 0.5, ctr.rr + 0.5, 2.5, mainColor);
        }
        const cands = [];
        for (let rr = 0; rr < GRID_SIZE; rr++) {
          for (let cc = 0; cc < GRID_SIZE; cc++) {
            if (rr === r && cc === c) continue;
            let bestD2 = 1e9;
            for (const ctr of centers) {
              const d2 = (rr - ctr.rr) * (rr - ctr.rr) + (cc - ctr.cc) * (cc - ctr.cc);
              if (d2 < bestD2) bestD2 = d2;
            }
            cands.push({ rr, cc, d2: bestD2 + Math.random() * 0.01 });
          }
        }
        cands.sort((a, b) => a.d2 - b.d2);
        return cands.slice(0, totalCount);
      };

      const runDiagonalBounce = (count, mainColor, bounceColor) => {
        const dirs = [[-1, -1], [-1, 1], [1, 1], [1, -1]];
        const rays = dirs.map(([dr, dc]) => ({ cr: r, cc: c, dr, dc }));
        const visited = new Set([`${r},${c}`]);
        const targets = [];
        let safety = 0;
        while (targets.length < count && safety < 480) {
          safety++;
          let progressed = false;
          for (const ray of rays) {
            if (targets.length >= count) break;
            const prevR = ray.cr, prevC = ray.cc;
            let nr = ray.cr + ray.dr;
            let nc = ray.cc + ray.dc;
            let bouncedR = false, bouncedC = false;
            if (nr < 0 || nr >= GRID_SIZE) { ray.dr = -ray.dr; nr = ray.cr + ray.dr; bouncedR = true; }
            if (nc < 0 || nc >= GRID_SIZE) { ray.dc = -ray.dc; nc = ray.cc + ray.dc; bouncedC = true; }
            if ((bouncedR && bouncedC) || visited.has(`${nr},${nc}`)) {
              const alts = [
                [ray.cr + ray.dr, ray.cc],
                [ray.cr, ray.cc + ray.dc],
                [ray.cr - ray.dr, ray.cc],
                [ray.cr, ray.cc - ray.dc],
              ];
              let found = false;
              for (const [ar, ac] of alts) {
                if (ar >= 0 && ar < GRID_SIZE && ac >= 0 && ac < GRID_SIZE && !visited.has(`${ar},${ac}`)) {
                  nr = ar; nc = ac; found = true; break;
                }
              }
              if (!found) {
                let bestDist = 1e9, bestPt = null;
                for (let rr = 0; rr < GRID_SIZE; rr++) {
                  for (let cc = 0; cc < GRID_SIZE; cc++) {
                    if (!visited.has(`${rr},${cc}`)) {
                      const d = Math.abs(rr - ray.cr) + Math.abs(cc - ray.cc);
                      if (d < bestDist) { bestDist = d; bestPt = [rr, cc]; }
                    }
                  }
                }
                if (bestPt) { nr = bestPt[0]; nc = bestPt[1]; }
              }
            }
            ray.cr = nr;
            ray.cc = nc;
            this.spawnBeam(prevC, prevR, nc, nr, (bouncedR || bouncedC) ? bounceColor : mainColor);
            const k = `${nr},${nc}`;
            if (!visited.has(k)) {
              visited.add(k);
              targets.push({ rr: nr, cc: nc });
              progressed = true;
            }
          }
          if (!progressed && safety > 64) break;
        }
        return targets;
      };

      const runVerticalCols = (count, mainColor, subColor) => {
        const others = [];
        for (let i = 0; i < GRID_SIZE; i++) if (i !== c) others.push(i);
        for (let i = others.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [others[i], others[j]] = [others[j], others[i]];
        }
        const cols = [c, ...others];
        const targets = [];
        const beamedCols = new Set();
        for (const col of cols) {
          for (let row = 0; row < GRID_SIZE; row++) {
            if (row === r && col === c) continue;
            targets.push({ rr: row, cc: col });
            beamedCols.add(col);
            if (targets.length >= count) break;
          }
          if (targets.length >= count) break;
        }
        for (const col of beamedCols) {
          this.spawnLineBeam(r, col, false, col === c ? mainColor : subColor);
        }
        return targets;
      };

      const runHorizontalRows = (count, mainColor, subColor) => {
        const others = [];
        for (let i = 0; i < GRID_SIZE; i++) if (i !== r) others.push(i);
        for (let i = others.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [others[i], others[j]] = [others[j], others[i]];
        }
        const rows = [r, ...others];
        const targets = [];
        const beamedRows = new Set();
        for (const row of rows) {
          for (let col = 0; col < GRID_SIZE; col++) {
            if (row === r && col === c) continue;
            targets.push({ rr: row, cc: col });
            beamedRows.add(row);
            if (targets.length >= count) break;
          }
          if (targets.length >= count) break;
        }
        for (const row of beamedRows) {
          this.spawnLineBeam(row, c, true, row === r ? mainColor : subColor);
        }
        return targets;
      };

      if (sid === 'burning_crash') {
        // 블레인 - 버닝 크래쉬: 십자 14칸 파괴 -> 불 속성 피해
        this.sound.playFireball();
        this.spawnPopup(c + 0.5, r + 0.5, '🔥 버닝 크래쉬!!', '#ff9aa2', 1.32);
        this.spawnLineBeam(r, c, true, '#ff4757');
        this.spawnLineBeam(r, c, false, '#ff4757');
        for (let col = 0; col < GRID_SIZE; col++) if (col !== c) this.blastCell(r, col, chainQueue);
        for (let row = 0; row < GRID_SIZE; row++) if (row !== r) this.blastCell(row, c, chainQueue);
        this.addScore(420);
      } else if (sid === 'plasma_dash') {
        // 일레스 - 플라즈마 대쉬: 대각선 4방향 14칸 반사 파괴 -> 빛 속성 피해
        this.sound.playArcane();
        this.spawnPopup(c + 0.5, r + 0.5, '⚡ 플라즈마 대쉬!!', '#fff28c', 1.32);
        for (const p of runDiagonalBounce(14, '#ffc312', '#fef08a')) {
          this.blastCell(p.rr, p.cc, chainQueue);
        }
        this.addScore(420);
      } else if (sid === 'grass_arrow') {
        // 리플론 - 그래스 애로우: 십자 14칸 파괴 -> 풀 속성 피해
        this.sound.playSlash();
        this.spawnPopup(c + 0.5, r + 0.5, '🍀 그래스 애로우!!', '#93f5b4', 1.32);
        this.spawnLineBeam(r, c, true, '#26c963');
        this.spawnLineBeam(r, c, false, '#26c963');
        for (let col = 0; col < GRID_SIZE; col++) if (col !== c) this.blastCell(r, col, chainQueue);
        for (let row = 0; row < GRID_SIZE; row++) if (row !== r) this.blastCell(row, c, chainQueue);
        this.addScore(400);
      } else if (sid === 'aqua_ball') {
        // 아클란 - 아쿠아볼: 주변 14칸 파괴 -> 물 속성 피해
        this.sound.playSplash();
        this.spawnPopup(c + 0.5, r + 0.5, '💧 아쿠아볼!!', '#96d4ff', 1.32);
        this.spawnShockwave(c + 0.5, r + 0.5, 3.1, '#258fff');
        for (const p of pickNearestCells(14)) {
          this.blastCell(p.rr, p.cc, chainQueue);
        }
        this.addScore(420);
      } else if (sid === 'block_convert') {
        // 그레트 - 어둠의 연금술: 무작위 20칸 파괴 -> 어둠 속성 피해
        this.sound.playArcane();
        this.spawnPopup(c + 0.5, r + 0.5, '🧬 어둠의 연금술!!', '#ddb8ff', 1.32);
        for (const p of pickRandomCells(20)) {
          this.spawnBeam(c, r, p.cc, p.rr, '#ddb8ff');
          this.blastCell(p.rr, p.cc, chainQueue, true);
        }
        this.addScore(520);
      } else if (sid === 'coconut_chakram') {
        // 루뱃 - 코코넛 차크람: 대각선 4방향 20칸 반사 파괴 -> 풀 속성 피해
        this.sound.playSlash();
        this.sound.playArcane();
        this.triggerHitstop(0.105, 0.44, true);
        this.spawnPopup(c + 0.5, r + 0.5, '🥥 코코넛 차크람!!', '#86efac', 1.36);
        this.spawnShockwave(c + 0.5, r + 0.5, 4.2, '#26c963');
        for (const p of runDiagonalBounce(20, '#26c963', '#86efac')) {
          this.blastCell(p.rr, p.cc, chainQueue, true);
        }
        this.addScore(560);
      } else if (sid === 'healing_light') {
        // 세빌트 - 치유의 빛: 무작위 20칸 파괴 -> 빛 속성 피해 -> 용사 체력 ❤️ +1 회복 (최대 체력 초과 불가)
        this.sound.playArcane();
        this.spawnPopup(c + 0.5, r + 0.5, '⚜️ 치유의 빛!! (❤️ +1 회복)', '#fef08a', 1.34);
        this.spawnShockwave(c + 0.5, r + 0.5, 3.4, '#fde047');
        for (const p of pickRandomCells(20)) {
          this.spawnBeam(c, r, p.cc, p.rr, '#fde047');
          this.blastCell(p.rr, p.cc, chainQueue, true);
        }
        this.queuePendingSkillEffect(() => this.healHero(1));
        this.addScore(580);
      } else if (sid === 'treasure_hunting') {
        // 지롬 - 트레져헌팅: 무작위 20칸 파괴 -> 불 속성 피해 -> 블록 5개 만큼의 추가 피해
        this.sound.playArcane();
        this.sound.playFireball();
        this.triggerHitstop(0.105, 0.44, true);
        this.spawnPopup(c + 0.5, r + 0.5, '💎 트레져헌팅!! (+5블록 추가 피해)', '#ff9aa2', 1.36);
        this.spawnShockwave(c + 0.5, r + 0.5, 4.4, '#ff4757');
        for (const p of pickRandomCells(20)) {
          this.spawnBeam(c, r, p.cc, p.rr, '#ff9aa2');
          this.blastCell(p.rr, p.cc, chainQueue, true);
        }
        if (Array.isArray(this.turnOrbHits)) {
          for (let k = 0; k < 5; k++) {
            this.turnOrbHits.push({ r, c, colorId: 0, mult: 1, hasHoney: false });
          }
        }
        this.addScore(620);
      } else if (sid === 'shining_road') {
        // 베롯 - 샤이닝 로드: 세로 20칸 파괴 -> 빛 속성 피해 -> 2턴간 주는 데미지 50% 증가
        this.sound.playSlash();
        this.triggerHitstop(0.105, 0.42, true);
        this.spawnPopup(c + 0.5, r + 0.5, '🌟 샤이닝 로드!! (2T 피해 +50%)', '#fef08a', 1.38);
        for (const p of runVerticalCols(20, '#ffc312', '#fef08a')) {
          this.blastCell(p.rr, p.cc, chainQueue, true);
        }
        this.queuePendingSkillEffect(() => this.addAtkBuffPercent(0.5, 2));
        this.addScore(620);
      } else if (sid === 'heavy_dynamite') {
        // 마기오 - 헤비 픽스액스: 대각선 4방향 20칸 반사 파괴 -> 불 속성 피해
        this.sound.playFireball();
        this.triggerHitstop(0.105, 0.44, true);
        this.spawnPopup(c + 0.5, r + 0.5, '⛏️ 헤비 픽스액스!!', '#fca5a5', 1.36);
        this.spawnShockwave(c + 0.5, r + 0.5, 3.6, '#ff4757');
        for (const p of runDiagonalBounce(20, '#ff4757', '#fca5a5')) {
          this.blastCell(p.rr, p.cc, chainQueue, true);
        }
        this.addScore(580);
      } else if (sid === 'marine_screw') {
        // 마론 - 마린 스크류: 이 위치와 무작위 구간들 세로 25칸 파괴 -> 물 속성 피해
        this.sound.playSplash();
        this.sound.playSlash();
        this.triggerHitstop(0.105, 0.44, true);
        this.spawnPopup(c + 0.5, r + 0.5, '⚓️ 마린 스크류!!', '#96d4ff', 1.38);
        this.spawnShockwave(c + 0.5, r + 0.5, 4.4, '#0ea5e9');
        for (const p of runVerticalCols(25, '#0ea5e9', '#7dd3fc')) {
          this.blastCell(p.rr, p.cc, chainQueue, true);
        }
        this.addScore(680);
      } else if (sid === 'pirate_sword') {
        // 피오립 - 파이럿 소드: 가로 25칸 파괴 -> 어둠 속성 피해
        this.sound.playSlash();
        this.sound.playArcane();
        this.triggerHitstop(0.105, 0.44, true);
        this.spawnPopup(c + 0.5, r + 0.5, '🦞 파이럿 소드!!', '#ddb8ff', 1.38);
        for (const p of runHorizontalRows(25, '#a855f7', '#ddb8ff')) {
          this.blastCell(p.rr, p.cc, chainQueue, true);
        }
        this.addScore(680);
      } else if (sid === 'engineering') {
        // 에이엘 - 엔지니어링: 무작위 25칸 파괴 -> 풀 속성 피해
        this.sound.playArcane();
        this.sound.playSlash();
        this.triggerHitstop(0.105, 0.45, true);
        this.spawnPopup(c + 0.5, r + 0.5, '🔧 엔지니어링!!', '#93f5b4', 1.38);
        this.spawnShockwave(c + 0.5, r + 0.5, 4.8, '#26c963');
        for (const p of pickRandomCells(25)) {
          this.spawnBeam(c, r, p.cc, p.rr, '#93f5b4');
          this.blastCell(p.rr, p.cc, chainQueue, true);
        }
        this.addScore(680);
      } else if (sid === 'hammer_smash') {
        // 니엘 - 해머 내려찍기: 주변 25칸 파괴 -> 불 속성 피해
        this.sound.playFireball();
        this.sound.playSlash();
        this.triggerHitstop(0.11, 0.48, true);
        this.spawnPopup(c + 0.5, r + 0.5, '🔨 해머 내려찍기!!', '#fca5a5', 1.40);
        this.spawnShockwave(c + 0.5, r + 0.5, 4.8, '#ef4444');
        for (const p of pickNearestCells(25)) {
          this.blastCell(p.rr, p.cc, chainQueue, true);
        }
        this.addScore(680);
      } else if (sid === 'bind_whip') {
        // 메루올 - 바인드 휩: 대각선 4방향 25칸 반사 파괴 -> 빛 속성 피해 -> 다음 공격 적 턴 2턴 지연
        this.sound.playArcane();
        this.sound.playSlash();
        this.triggerHitstop(0.115, 0.5, true);
        this.spawnPopup(c + 0.5, r + 0.5, '❄️ 바인드 휩!! (공격 턴 +2)', '#fef08a', 1.42);
        this.spawnShockwave(c + 0.5, r + 0.5, 5.0, '#ffc312');
        for (const p of runDiagonalBounce(25, '#ffc312', '#fef08a')) {
          this.blastCell(p.rr, p.cc, chainQueue, true);
        }
        this.queuePendingSkillEffect(() => this.delayTargetMonstersTurns(2, 1));
        this.addScore(750);
      } else if (sid === 'blue_qi_fist') {
        // 치룬 - 청기혈권: 무작위 세 곳에 폭발점을 두어 총 30칸 파괴 -> 물 속성 피해
        this.sound.playSplash();
        this.sound.playSlash();
        this.triggerHitstop(0.115, 0.5, true);
        this.spawnPopup(c + 0.5, r + 0.5, '🤜 청기혈권!!', '#7dd3fc', 1.42);
        for (const p of runMultiExplosions(3, 30, '#0ea5e9', '#7dd3fc')) {
          this.blastCell(p.rr, p.cc, chainQueue, true);
        }
        this.addScore(780);
      } else if (sid === 'sling_spear') {
        // 린오 - 슬링 스피어: 이 위치와 무작위 구간들 세로 30칸 파괴 -> 불 속성 피해
        this.sound.playFireball();
        this.sound.playSlash();
        this.triggerHitstop(0.115, 0.5, true);
        this.spawnPopup(c + 0.5, r + 0.5, '📍 슬링 스피어!!', '#fdba74', 1.42);
        this.spawnShockwave(c + 0.5, r + 0.5, 5.0, '#f97316');
        for (const p of runVerticalCols(30, '#f97316', '#fed7aa')) {
          this.blastCell(p.rr, p.cc, chainQueue, true);
        }
        this.addScore(780);
      } else if (sid === 'soul_ascension') {
        // 세이루스 - 혼의 성불: 무작위 30칸 파괴 -> 어둠 속성 피해 -> 파괴한 블록 중 5개 어둠 블록으로 변환
        this.sound.playArcane();
        this.sound.playSlash();
        this.triggerHitstop(0.085, 0.45, true);
        this.spawnPopup(c + 0.5, r + 0.5, '☁️ 혼의 성불!! (어둠 변환 5칸)', '#c4b5fd', 1.42);
        this.spawnShockwave(c + 0.5, r + 0.5, 5.2, '#7c3aed');
        const destroyedPts = pickRandomCells(30);
        for (const p of destroyedPts) {
          this.spawnBeam(c, r, p.cc, p.rr, '#c4b5fd');
          this.blastCell(p.rr, p.cc, chainQueue, true);
        }
        this.queuePendingSkillEffect(() => this.convertDestroyedCellsToColor(destroyedPts, 5, 4));
        this.addScore(820);
      } else if (sid === 'crossbow_shot') {
        // 비로쉬 - 크로스보우 샷: 이 위치와 무작위 구간들 세로 30칸 파괴 -> 어둠 속성 피해
        this.sound.playArcane();
        this.sound.playSlash();
        this.triggerHitstop(0.115, 0.5, true);
        this.spawnPopup(c + 0.5, r + 0.5, '🎯 크로스보우 샷!!', '#ddb8ff', 1.42);
        this.spawnShockwave(c + 0.5, r + 0.5, 5.0, '#7c3aed');
        for (const p of runVerticalCols(30, '#9b4dff', '#ddb8ff')) {
          this.blastCell(p.rr, p.cc, chainQueue, true);
        }
        this.addScore(780);
      } else if (sid === 'axe_bite') {
        // 바크 - 액스바이트: 정중앙을 타격해 주변 30칸 파괴 -> 빛 속성 피해
        this.sound.playSlash();
        this.sound.playFireball();
        this.triggerHitstop(0.115, 0.52, true);
        const centerCoord = (GRID_SIZE - 1) / 2;
        this.spawnBeam(c, r, centerCoord, centerCoord, '#fef08a');
        this.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2, '🪓 액스바이트!!', '#fef08a', 1.44);
        this.spawnShockwave(GRID_SIZE / 2, GRID_SIZE / 2, 5.4, '#fbbf24');
        for (const p of pickNearestCells(30, centerCoord, centerCoord)) {
          this.blastCell(p.rr, p.cc, chainQueue, true);
        }
        this.addScore(780);
      }
    }

    addScore(points) {
      this.score += points;
      if (this.score > this.saveData.bestScore) this.saveData.bestScore = this.score;
      if (this.maxCombo > this.saveData.bestCombo) this.saveData.bestCombo = this.maxCombo;
    }

    addSkillCharge(colorId, amount = 1) {
      if (amount <= 0) return;
      for (const sid of this.getEquippedSkills()) {
        const sk = HERO_SKILLS[sid];
        if (!sk) continue;
        if (sk.reqColor === -1 || colorId === sk.reqColor) {
          this.skillCharges[sid] = (this.skillCharges[sid] || 0) + amount;
        }
      }
    }


    // -----------------------------------------------------------------------
    // Boosters & Combos
    // -----------------------------------------------------------------------

    async activateBoosterAt(r, c) {
      const cluster = this.findAdjacentBoosters(r, c);
      if (cluster.length >= 2) await this.executeBoosterCombo(r, c, cluster);
      else {
        const cell = this.grid[r]?.[c];
        if (!cell || !cell.booster) return;
        const type = cell.booster;
        const sid = cell.skillId;
        this.grid[r][c] = null;
        await this.detonateSingleBooster(r, c, type, new Set(), sid);
      }
    }

    async executeBoosterCombo(tr, tc, cluster) {
      const types = cluster.map((p) => this.grid[p.r][p.c].booster);
      const countRainbow = types.filter((t) => t === 'rainbow').length;
      const countBomb = types.filter((t) => t === 'bomb').length;
      const countRocket = types.filter((t) => t === 'rocket_h' || t === 'rocket_v').length;

      for (const p of cluster) this.grid[p.r][p.c] = null;
      const chainQueue = [];
      this.triggerHitstop(0.095, 0.42, true);

      if (countRainbow >= 2) {
        this.sound.playArcane();
        this.sound.playFireball();
        this.spawnShockwave(tc + 0.5, tr + 0.5, GRID_SIZE * 1.15, '#fff28c');
        this.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2, '🌈 무지개 대폭발!!', '#fff28c', 1.42);
        for (let r = 0; r < GRID_SIZE; r++)
          for (let c = 0; c < GRID_SIZE; c++) this.blastCell(r, c, chainQueue, true);
        this.addScore(1200);
      } else if (countRainbow >= 1) {
        const targetColor = this.getPriorityBlockColor();
        const convertTo = countBomb >= 1 ? 'bomb' : 'rocket';
        this.sound.playArcane();
        this.spawnPopup(tc + 0.5, tr, convertTo === 'bomb' ? '🌈+💣 폭탄 파티!' : '🌈+🚀 로켓 폭풍!', '#f9a8d4', 1.35);
        const targets = [];
        for (let r = 0; r < GRID_SIZE; r++)
          for (let c = 0; c < GRID_SIZE; c++) {
            const cell = this.grid[r][c];
            if (cell && cell.kind === 'block' && !cell.booster && cell.color === targetColor) {
              const nt = convertTo === 'bomb' ? 'bomb' : Math.random() < 0.5 ? 'rocket_h' : 'rocket_v';
              cell.lightPrison = 0; cell.lightPrisonTemp = false; cell.booster = nt; cell.scale = 1.35;
              this.spawnBeam(tc, tr, c, r, BLOCKS[targetColor].light);
              targets.push({ r, c, type: nt });
            }
          }
        await this.delay(135);
        for (const t of targets) {
          if (this.grid[t.r][t.c]) {
            this.grid[t.r][t.c] = null;
            await this.detonateSingleBooster(t.r, t.c, t.type, new Set());
            await this.delay(26);
          }
        }
        return;
      } else if (countBomb >= 2 && countRocket === 0) {
        this.sound.playFireball();
        this.spawnShockwave(tc + 0.5, tr + 0.5, 3.6, '#ff6b81');
        this.spawnPopup(tc + 0.5, tr, '💣+💣 메가 폭발!', '#ff9aa2', 1.35);
        for (let dr = -2; dr <= 2; dr++)
          for (let dc = -2; dc <= 2; dc++) this.blastCell(tr + dr, tc + dc, chainQueue);
        this.addScore(650);
      } else if (countBomb >= 1 && countRocket >= 1) {
        this.sound.playSlash();
        this.sound.playFireball();
        this.spawnPopup(tc + 0.5, tr, '🚀+💣 자이언트 십자!', '#fff28c', 1.35);
        for (let d = -1; d <= 1; d++) {
          if (tr + d >= 0 && tr + d < GRID_SIZE) {
            this.spawnLineBeam(tr + d, tc, true);
            for (let c = 0; c < GRID_SIZE; c++) this.blastCell(tr + d, c, chainQueue);
          }
          if (tc + d >= 0 && tc + d < GRID_SIZE) {
            this.spawnLineBeam(tr, tc + d, false);
            for (let r = 0; r < GRID_SIZE; r++) this.blastCell(r, tc + d, chainQueue);
          }
        }
        this.addScore(750);
      } else {
        this.sound.playSlash();
        this.spawnPopup(tc + 0.5, tr, '🚀+🚀 십자 로켓!', '#93f5b4', 1.3);
        this.spawnLineBeam(tr, tc, true);
        this.spawnLineBeam(tr, tc, false);
        for (let c = 0; c < GRID_SIZE; c++) this.blastCell(tr, c, chainQueue);
        for (let r = 0; r < GRID_SIZE; r++) this.blastCell(r, tc, chainQueue);
        this.addScore(420);
      }
      await this.processChainQueue(chainQueue);
    }

    async detonateSingleBooster(r, c, type, visitedSet, skillId = null) {
      const key = `${r},${c}`;
      if (visitedSet.has(key)) return;
      visitedSet.add(key);
      const chainQueue = [];

      if (type === 'skill') {
        await this.executeSkillAt(r, c, skillId || this.getEquippedSkills()[0], chainQueue);
      } else if (type === 'grape_bomb') {
        // 포도 폭탄: 폭탄과 동일한 3×3 범위 파괴!
        this.sound.playFireball();
        this.screenShake = Math.max(this.screenShake, 0.25);
        this.spawnShockwave(c + 0.5, r + 0.5, 2.3, '#c084fc');
        this.spawnPopup(c + 0.5, Math.max(0.7, r - 0.35), '🍇 포도 폭탄!!', '#e9d5ff', 1.24);
        for (let dr = -1; dr <= 1; dr++)
          for (let dc = -1; dc <= 1; dc++) this.blastCell(r + dr, c + dc, chainQueue);
        this.addScore(280);
      } else if (type === 'dynamite') {
        // 🧨 다이너마이트: 주변 14칸 모두 파괴 (스톤 이터 특효 타격!)
        this.sound.playFireball();
        this.screenShake = Math.max(this.screenShake, 0.32);
        this.spawnShockwave(c + 0.5, r + 0.5, 3.1, '#f97316');
        this.spawnPopup(c + 0.5, Math.max(0.7, r - 0.35), '🧨 다이너마이트!!', '#fdba74', 1.28);
        const cands = [];
        for (let rr = 0; rr < GRID_SIZE; rr++) {
          for (let cc = 0; cc < GRID_SIZE; cc++) {
            if (rr === r && cc === c) continue;
            const d2 = (rr - r) * (rr - r) + (cc - c) * (cc - c);
            cands.push({ rr, cc, d2, rnd: Math.random() });
          }
        }
        cands.sort((a, b) => a.d2 - b.d2 || a.rnd - b.rnd);
        const prevFromDynamite = this._fromDynamite;
        this._fromDynamite = true;
        try {
          for (const p of cands.slice(0, 14)) {
            this.blastCell(p.rr, p.cc, chainQueue, true);
          }
        } finally {
          this._fromDynamite = prevFromDynamite || false;
        }
        this.addScore(360);
      } else if (type === 'soda_fountain') {
        // ⛲ 소다 분수: 해당 세로줄 전체에 분수를 분출하여 전부 파괴 (제트버드 보스 전용 타격!)
        this.sound.playSplash();
        this.screenShake = Math.max(this.screenShake, 0.24);
        this.spawnLineBeam(r, c, false);
        this.spawnShockwave(c + 0.5, r + 0.5, 2.4, '#38bdf8');
        this.spawnPopup(c + 0.5, Math.max(0.7, r - 0.55), '⛲ 소다 분수 분출!!', '#7dd3fc', 1.26);
        const fCell = this.grid[r]?.[c];
        if (fCell && fCell.kind === 'soda_fountain') {
          fCell.scale = 1.32;
          fCell.shake = 0.22;
        }
        const prevFromSoda = this._fromSodaFountain;
        this._fromSodaFountain = true;
        try {
          for (let rr = 0; rr < GRID_SIZE; rr++) {
            if (rr === r && this.grid[rr]?.[c]?.kind === 'soda_fountain') continue;
            this.blastCell(rr, c, chainQueue, true);
          }
        } finally {
          this._fromSodaFountain = prevFromSoda || false;
        }
        this.addScore(320);
      } else if (type === 'rockfall') {
        // 🪨 낙석: 금 간 바위 파괴 시 낙석이 아래로 떨어지며 해당 세로줄 전체를 파괴!
        this.sound.playFireball();
        this.sound.playSlash();
        this.screenShake = Math.max(this.screenShake, 0.28);
        this.spawnLineBeam(r, c, false, '#f59e0b');
        this.spawnShockwave(c + 0.5, r + 0.5, 2.3, '#d97706');
        this.spawnPopup(c + 0.5, Math.min(GRID_SIZE - 0.6, r + 1.2), '🪨 낙석 낙하!!', '#fde047', 1.26);
        for (let rr = r; rr < GRID_SIZE; rr++) {
          this.blastCell(rr, c, chainQueue, true);
        }
        this.addScore(320);
      } else if (type === 'rocket_h' || type === 'rocket_v') {
        this.sound.playSlash();
        this.screenShake = Math.max(this.screenShake, 0.16);
        const horiz = type === 'rocket_h';
        this.spawnLineBeam(r, c, horiz);
        if (horiz) for (let col = 0; col < GRID_SIZE; col++) this.blastCell(r, col, chainQueue);
        else for (let row = 0; row < GRID_SIZE; row++) this.blastCell(row, c, chainQueue);
        this.addScore(220);
      } else if (type === 'bomb') {
        this.sound.playFireball();
        this.screenShake = Math.max(this.screenShake, 0.25);
        this.spawnShockwave(c + 0.5, r + 0.5, 2.2, '#ffc312');
        for (let dr = -1; dr <= 1; dr++)
          for (let dc = -1; dc <= 1; dc++) this.blastCell(r + dr, c + dc, chainQueue);
        this.addScore(320);
      } else if (type === 'rainbow') {
        this.sound.playArcane();
        this.screenShake = Math.max(this.screenShake, 0.24);
        const targetColor = this.getPriorityBlockColor();
        this.spawnShockwave(c + 0.5, r + 0.5, 2.6, BLOCKS[targetColor].light);
        let hit = 0;
        for (let rr = 0; rr < GRID_SIZE; rr++)
          for (let cc = 0; cc < GRID_SIZE; cc++) {
            const cell = this.grid[rr][cc];
            if (cell && cell.kind === 'block' && !cell.booster && cell.color === targetColor) {
              this.spawnBeam(c, r, cc, rr, BLOCKS[targetColor].light);
              this.blastCell(rr, cc, chainQueue, true);
              hit++;
            }
          }
        this.addScore(Math.max(300, hit * 45));
      }
      if (chainQueue.length > 0) {
        await this.delay(55);
        await this.processChainQueue(chainQueue, visitedSet);
      }
    }

    async processChainQueue(chainQueue, visitedSet = new Set()) {
      for (const item of chainQueue) {
        await this.detonateSingleBooster(item.r, item.c, item.type, visitedSet, item.skillId);
        await this.delay(32);
      }
    }

    blastCell(r, c, chainQueue, hardClear = false) {
      if (r < 0 || r >= GRID_SIZE || c < 0 || c >= GRID_SIZE) return;
      const cell = this.grid[r][c];
      if (!cell) return;
      // 영혼 블록: 주변 폭발·부스터·스킬에 맞으면 함께 파괴!
      if (cell.kind === 'soul') {
        this.grid[r][c] = null;
        this.spawnBurst(c, r, '#cbd5e1', 9);
        this.addScore(60);
        return;
      }
      if (cell.kind === 'honey_pot') {
        cell.shake = 0.22;
        if (!this._turnHoneyTriggered) this._turnHoneyTriggered = new Set();
        const pk = `${r},${c}`;
        if (!this._turnHoneyTriggered.has(pk)) {
          this._turnHoneyTriggered.add(pk);
          this.splashHoneyFromPot(r, c, 3);
        }
        return;
      }
      if (cell.kind === 'hard_ice') {
        this.damageHardIce(r, c);
        return;
      }
      if (cell.kind === 'rockfall') {
        this.damageRockfall(r, c, chainQueue);
        return;
      }
      if (cell.kind === 'mummy') {
        this.grid[r][c] = null;
        this.spawnBurst(c, r, '#e3c28e', 8);
        this.addScore(60);
        return;
      }
      if (cell.kind === 'bamboo') {
        this.growBambooColumn(c);
        return;
      }
      if (cell.kind === 'ghost_lamp') {
        this.lightGhostLamp(r, c);
        return;
      }
      if (cell.kind === 'grape_bomb') {
        this.grid[r][c] = null;
        chainQueue.push({ r, c, type: 'grape_bomb' });
        return;
      }
      if (cell.kind === 'dynamite') {
        this.triggerDynamiteHit(r, c, chainQueue);
        return;
      }
      if (cell.kind === 'soda_fountain') {
        this.chargeSodaFountain(r, c, 1, chainQueue);
        return;
      }
      if (cell.lightPrison > 0) {
        cell.lightPrison = 0;
        cell.lightPrisonTemp = false;
        cell.obstacleOrder = 0;
        cell.scale = 1.22;
        this.spawnBurst(c, r, '#fde047', 8);
        return;
      }
      if (cell.booster) {
        const bt = cell.booster;
        const sid = cell.skillId;
        this.grid[r][c] = null;
        chainQueue.push({ r, c, type: bt, skillId: sid });
        return;
      }
      const colorId = cell.color;
      const orbColor = this.skillElementOverride != null ? this.skillElementOverride : colorId;
      this.turnOrbHits.push({
        r,
        c,
        colorId: orbColor,
        hasHoney: Boolean(cell.honey),
        fromDynamite: Boolean(this._fromDynamite),
        fromSodaFountain: Boolean(this._fromSodaFountain),
      });
      if (!this._turnHoneyTriggered) this._turnHoneyTriggered = new Set();
      for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const nr = r + dr;
        const nc = c + dc;
        const nb = this.grid[nr]?.[nc];
        if (nb && nb.kind === 'honey_pot') {
          const pk = `${nr},${nc}`;
          if (!this._turnHoneyTriggered.has(pk)) {
            this._turnHoneyTriggered.add(pk);
            this.splashHoneyFromPot(nr, nc, 3);
          }
        } else if (nb && nb.kind === 'ghost_lamp' && !nb.lampLit) {
          this.lightGhostLamp(nr, nc);
        } else if (nb && nb.kind === 'soda_fountain') {
          this.chargeSodaFountain(nr, nc, 1, chainQueue);
        }
      }
      this.grid[r][c] = null;
      this.addSkillCharge(colorId, 1);
      this.addRockfallPopProgress(1);
      this.addDynamitePopProgress(1);
      this.spawnBurst(c, r, BLOCKS[colorId]?.fill || '#fff', 5);
    }

    getPriorityBlockColor() {
      const counts = Array(BLOCKS.length).fill(0);
      for (let r = 0; r < GRID_SIZE; r++)
        for (let c = 0; c < GRID_SIZE; c++) {
          const cell = this.grid[r][c];
          if (cell && cell.kind === 'block' && !cell.booster && cell.color >= 0) counts[cell.color]++;
        }
      const weakSet = this.getActiveWeaknessSet();
      let bestWeak = -1;
      for (const w of weakSet) if (counts[w] > 0 && (bestWeak === -1 || counts[w] > counts[bestWeak])) bestWeak = w;
      if (bestWeak !== -1) return bestWeak;
      let best = 0;
      for (let i = 1; i < counts.length; i++) if (counts[i] > counts[best]) best = i;
      return best;
    }

    // -----------------------------------------------------------------------
    // Gravity, Wave Progression & Monster Dual Counterattacks (HP + Penalty)
    // -----------------------------------------------------------------------

    applyGravityAndRefill() {
      const isFixedAnchor = (cell) => Boolean(cell && (cell.kind === 'bamboo' || cell.kind === 'soda_fountain'));
      const isTopRockAnchor = (cell) => Boolean(cell && cell.kind === 'rockfall');
      for (let c = 0; c < GRID_SIZE; c++) {
        // 맨 위 낙석 바위(0행)와 맨 아래 고정 도우미(대나무·소다 분수)는 제자리에 유지!
        const minRow = isTopRockAnchor(this.grid[0]?.[c]) ? 1 : 0;
        let writeRow = GRID_SIZE - 1;
        while (writeRow >= minRow && isFixedAnchor(this.grid[writeRow][c])) {
          writeRow--;
        }
        for (let r = writeRow; r >= minRow; r--) {
          const cell = this.grid[r][c];
          if (cell && !isFixedAnchor(cell) && !isTopRockAnchor(cell)) {
            if (r !== writeRow) {
              this.grid[writeRow][c] = cell;
              this.grid[r][c] = null;
            }
            writeRow--;
          }
        }
        let spawnOffset = 1;
        for (let r = writeRow; r >= minRow; r--) {
          if (!this.grid[r][c]) {
            this.grid[r][c] = makeCell(this.pickRandomActiveColor(), { vx: c, vy: -spawnOffset * 1.15 });
            spawnOffset++;
          }
        }
      }
      this.checkRockfallPopSpawn();
      this.checkDynamitePopSpawn();
    }

    async finishTurn(advanceMonsterTurn, runGen = this._runGen || 0) {
      if ((this._runGen || 0) !== runGen) return;
      const alive = this.getAliveMonsters();

      if (alive.length === 0) {
        const st = this.currentStage;
        const curSub = Math.max(1, Math.min(LAND_SUBSTAGE_COUNT, this.subStage || 1));
        const clearedWave = this.waveNum;
        const clearedGw = toGlobalWave(curSub, clearedWave);
        if (!this.saveData.stageBestWaves) this.saveData.stageBestWaves = {};
        if (!this.saveData.stageSubCleared) this.saveData.stageSubCleared = {};
        if (!Array.isArray(this.saveData.clearedStages)) this.saveData.clearedStages = [];
        const prevShopSet = getUnlockedShopSkillSet(this.saveData);
        const prevOpenStages = new Set(getUnlockedStages(this.saveData).map((x) => x.id));

        if (clearedGw > (this.saveData.stageBestWaves[st.id] || 0)) {
          this.saveData.stageBestWaves[st.id] = clearedGw;
        }

        if (clearedWave >= STAGE_WAVE_COUNT) {
          this.waveNum = STAGE_WAVE_COUNT;
          const prevSubCleared = getSubStageClearedCount(this.saveData, st.id);
          const isFirstSubClear = curSub > prevSubCleared;
          if (isFirstSubClear) {
            this.saveData.stageSubCleared[st.id] = curSub;
          }
          const isLandClear = curSub >= LAND_SUBSTAGE_COUNT;
          let firstClearBonus = 0;
          if (isFirstSubClear) {
            firstClearBonus = calcStageFirstClearBonus(st.tier || 0, curSub);
            if (firstClearBonus > 0) {
              this.saveData.coins = (this.saveData.coins || 0) + firstClearBonus;
            }
          }
          if (isLandClear && !this.saveData.clearedStages.includes(st.id)) {
            this.saveData.clearedStages.push(st.id);
            this.saveData.stageSubCleared[st.id] = LAND_SUBSTAGE_COUNT;
            this.saveData.stageBestWaves[st.id] = TOTAL_LAND_WAVES;
          }

          const autoRecruitedSkills = autoRecruitUnlockedCompanions(this.saveData);
          if (!Array.isArray(this.saveData.equippedSkills)) this.saveData.equippedSkills = [];
          const autoRecruitedEntries = autoRecruitedSkills.map((sk) => ({ skill: sk }));
          const newlyOpenedStages = getUnlockedStages(this.saveData).filter((x) => !prevOpenStages.has(x.id));
          const newlyUnlockedSkills = getNewlyUnlockedSkillsFromSet(prevShopSet, this.saveData);

          this.status = 'gameover';
          this._animStartMs = 0;
          this.queuedTap = null;
          this.saveData.activeRun = null;
          this.sound.playUnlock();
          const clearTitle = isLandClear ? `🏆 ${st.name} 완주!!` : `✨ ${st.name} ${curSub}스테이지 클리어!`;
          this.spawnPopup(
            GRID_SIZE / 2,
            GRID_SIZE / 2,
            firstClearBonus > 0 ? `${clearTitle} (+🪙${firstClearBonus.toLocaleString()})` : clearTitle,
            '#fde047',
            1.38
          );
          if (!this.runRecorded) {
            this.runRecorded = true;
            updateBestRecords(this.saveData, {
              stageId: st.id,
              wave: clearedGw,
              kills: this.kills,
              score: this.score,
              cleared: isLandClear,
            });
          }
          await saveGameData(this.saveData);
          if ((this._runGen || 0) !== runGen) return;
          this.cb.onHudUpdate();
          await this.delay(280);
          if ((this._runGen || 0) !== runGen) return;
          if (newlyUnlockedSkills.length > 0 && autoRecruitedEntries.length === 0) this.sound.playSkillSpawn();
          this.cb.onGameOver({
            reason: 'victory',
            stageId: st.id,
            stageName: st.name,
            stageIcon: st.icon,
            subStage: curSub,
            isLandClear,
            nextSubStage: curSub < LAND_SUBSTAGE_COUNT ? curSub + 1 : null,
            allStagesCleared: this.saveData.clearedStages.length >= STAGES.length,
            firstClearBonus,
            newlyOpenedStages,
            newlyUnlockedSkills,
            autoRecruited: autoRecruitedEntries,
            kills: this.kills,
            wave: STAGE_WAVE_COUNT,
            score: this.score,
            turnsUsed: this.turnCount,
          });
          return;
        }

        this.queuedTap = null;
        this.waveNum += 1;
        const nextGw = toGlobalWave(curSub, this.waveNum);
        if (nextGw > (this.saveData.stageBestWaves[st.id] || 0)) {
          this.saveData.stageBestWaves[st.id] = nextGw;
        }
        const newlyUnlocked = getNewlyUnlockedSkillsFromSet(prevShopSet, this.saveData);

        await saveGameData(this.saveData);
        if ((this._runGen || 0) !== runGen) return;
        this.cb.onHudUpdate();
        // 필드 중앙에 WAVE CLEAR 문구 표시 후 보드 유지 상태로 다음 웨이브 진입!
        this.spawnShockwave(GRID_SIZE / 2, GRID_SIZE / 2, 4.4, '#ffe066');
        this.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2, '✨ WAVE CLEAR ✨', '#ffe066', 1.52);
        await this.delay(310);
        if ((this._runGen || 0) !== runGen) return;
        this.spawnWave(false);
        this.status = 'playing';
        this._animStartMs = 0;
        this.persistActiveRun();
        this.cb.onHudUpdate();
        this.updateHover(this.hoverCell);
        if (newlyUnlocked.length > 0 && typeof this.cb.onSkillsUnlocked === 'function') {
          this.sound.playSkillSpawn();
          this.cb.onSkillsUnlocked(newlyUnlocked, `${st.name} ${curSub}-${this.waveNum} 도달`);
        }
        return;
      }

      if (advanceMonsterTurn) {
        this.tickAtkBuffs();
        this.tickMummyBlocks();
        const attacker = this.syncEnemyTurnQueue(false);
        if (attacker && this.heroHp > 0) {
          if (this._turnQueueJustPromoted) {
            this._turnQueueJustPromoted = false;
            this._mirrorTurnsLeftOnMonsters();
          } else {
            this.enemyAttackTurnsLeft = Math.max(0, this.enemyAttackTurnsLeft - 1);
            this._mirrorTurnsLeftOnMonsters();
            if (this.enemyAttackTurnsLeft <= 0) {
              await this.handleMonsterAttack(attacker);
              if ((this._runGen || 0) !== runGen) return;
              this.rotateEnemyTurnQueueAfterAttack(attacker.id);
              this.cb.onHudUpdate();
            }
          }
        } else {
          this._turnQueueJustPromoted = false;
        }
        this.tickShieldBuffs();
        this.tickMonsterDebuffs();
      }

      const stillPlayable = this.ensurePlayableBoard(true);
      if (this.heroHp <= 0 || !stillPlayable) {
        this.status = 'gameover';
        this._animStartMs = 0;
        this.queuedTap = null;
        this.saveData.activeRun = null;
        this.sound.playGameOver();
        if (!this.runRecorded) {
          this.runRecorded = true;
          updateBestRecords(this.saveData, {
            stageId: this.currentStageId,
            wave: toGlobalWave(this.subStage || 1, this.waveNum),
            level: this.heroLv,
            kills: this.kills,
            score: this.score,
          });
        }
        await saveGameData(this.saveData);
        if ((this._runGen || 0) !== runGen) return;
        this.cb.onHudUpdate();
        this.cb.onGameOver({
          reason: this.heroHp <= 0 ? 'hp' : 'stuck',
          stageId: this.currentStageId,
          stageName: this.currentStage.name,
          subStage: this.subStage || 1,
          kills: this.kills,
          wave: this.waveNum,
          score: this.score,
          level: this.heroLv,
        });
        return;
      }

      this.computeClusterHints();
      this.status = 'playing';
      this._animStartMs = 0;
      this.persistActiveRun();
      this.cb.onHudUpdate();
      this.updateHover(this.hoverCell);
      if (this.queuedTap) {
        const nextTap = this.queuedTap;
        this.queuedTap = null;
        setTimeout(() => {
          if ((this._runGen || 0) === runGen && this.status === 'playing') this.handleTap(nextTap.r, nextTap.c);
        }, 0);
      }
    }

    async handleMonsterAttack(m) {
      this.sound.playPenaltyCast();
      this.screenShake = 0.28;

      // Attack: deals 1 Heart damage (or absorbed by shield) + zone gimmick ONLY for official gimmick monsters
      const blockedByShield = this.damageHero(1);
      const penaltyParts = [];
      if (SOUL_MONSTERS.has(m.key)) {
        const cnt = this.spawnGimmickBlocks('soul', 1, { ownerMonsterId: null, waveTemp: false });
        if (cnt > 0) penaltyParts.push(`👻영혼${cnt}`);
      } else if (MUMMY_MONSTERS.has(m.key)) {
        const cnt = this.spawnGimmickBlocks('mummy', m.isBoss ? 3 : 2, { spreadTurns: 2, waveTemp: false });
        if (cnt > 0) penaltyParts.push(`🧻미라${cnt}`);
      } else if (LIGHT_PRISON_MONSTERS.has(m.key)) {
        const cnt = this.spawnLightPrisonGimmick(2, false);
        if (cnt > 0) penaltyParts.push(`✨감옥${cnt}`);
      } else if (HARD_ICE_MONSTERS.has(m.key)) {
        const cnt = this.spawnGimmickBlocks('hard_ice', 2, { hp: 2, waveTemp: false });
        if (cnt > 0) penaltyParts.push(`🧊얼음${cnt}`);
      }
      const penaltyText = penaltyParts.length > 0 ? ` · ${penaltyParts.join(' ')}` : '';

      this.cb.onMonsterVisual(m.id, 'attack');
      this.spawnPopup(
        GRID_SIZE / 2,
        GRID_SIZE / 2,
        blockedByShield
          ? `🛡️ ${m.name} 공격 방어!${penaltyText}`
          : `⚔️ ${m.name} 공격! 💔 -1${penaltyText}`,
        blockedByShield ? '#7dd3fc' : '#ffd6e0',
        1.16
      );
      this.cb.onHudUpdate();
      await this.delay(150);
    }

    delay(ms) {
      return new Promise((r) => setTimeout(r, ms));
    }

    // -----------------------------------------------------------------------
    // Board Canvas Renderer (Blocks, Boosters & Glowing Skill Block!)
    // -----------------------------------------------------------------------

    spawnBurst(gx, gy, color, count = 8) {
      const cx = this.padPx + (gx + 0.5) * this.cellPx;
      const cy = this.padPx + (gy + 0.5) * this.cellPx;
      for (let i = 0; i < count; i++) {
        const a = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
        const sp = 75 + Math.random() * 145;
        this.particles.push({
          x: cx, y: cy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 35,
          size: 3.5 + Math.random() * 4.2, color, life: 0.42 + Math.random() * 0.22, maxLife: 0.64,
        });
      }
    }

    spawnLineBeam(row, col, horizontal, color = '#93f5b4') {
      const cx = this.padPx + (col + 0.5) * this.cellPx;
      const cy = this.padPx + (row + 0.5) * this.cellPx;
      this.beams.push({
        x1: horizontal ? this.padPx : cx, y1: horizontal ? cy : this.padPx,
        x2: horizontal ? this.boardPx - this.padPx : cx, y2: horizontal ? cy : this.boardPx - this.padPx,
        color, width: this.cellPx * 0.52, life: 0.28, maxLife: 0.28,
      });
    }

    spawnBeam(c1, r1, c2, r2, color) {
      this.beams.push({
        x1: this.padPx + (c1 + 0.5) * this.cellPx, y1: this.padPx + (r1 + 0.5) * this.cellPx,
        x2: this.padPx + (c2 + 0.5) * this.cellPx, y2: this.padPx + (r2 + 0.5) * this.cellPx,
        color, width: 7, life: 0.3, maxLife: 0.3,
      });
    }

    spawnShockwave(gx, gy, maxR, color) {
      this.shockwaves.push({
        x: this.padPx + gx * this.cellPx, y: this.padPx + gy * this.cellPx,
        maxR: maxR * this.cellPx, color, life: 0.34, maxLife: 0.34,
      });
    }

    spawnPopup(gx, gy, text, color = '#fff', scale = 1) {
      const rawX = this.padPx + gx * this.cellPx;
      const clampedX = Math.max(82, Math.min(this.boardPx - 82, rawX));
      this.popups.push({
        x: clampedX, y: this.padPx + gy * this.cellPx,
        text, color, scale, life: 0.9, maxLife: 0.9,
      });
    }

    update(dt) {
      if (this.hitstopTimer > 0) {
        this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
        return;
      }
      this.time += dt;
      if (this.screenShake > 0) this.screenShake = Math.max(0, this.screenShake - dt);
      const lerp = Math.min(1, dt * 22);
      for (let r = 0; r < GRID_SIZE; r++)
        for (let c = 0; c < GRID_SIZE; c++) {
          const cell = this.grid[r][c];
          if (!cell) continue;
          cell.vx += (c - cell.vx) * lerp;
          cell.vy += (r - cell.vy) * lerp;
          if (Math.abs(c - cell.vx) < 0.005) cell.vx = c;
          if (Math.abs(r - cell.vy) < 0.005) cell.vy = r;
          cell.scale += (1 - cell.scale) * Math.min(1, dt * 12);
          if (!Number.isFinite(cell.scale) || cell.scale < 0.75) cell.scale = 1;
          if (cell.shake > 0) cell.shake = Math.max(0, cell.shake - dt);
        }
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.life -= dt;
        if (p.life <= 0) { this.particles.splice(i, 1); continue; }
        p.vy += 380 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      }
      for (let i = this.beams.length - 1; i >= 0; i--) {
        this.beams[i].life -= dt;
        if (this.beams[i].life <= 0) this.beams.splice(i, 1);
      }
      for (let i = this.shockwaves.length - 1; i >= 0; i--) {
        this.shockwaves[i].life -= dt;
        if (this.shockwaves[i].life <= 0) this.shockwaves.splice(i, 1);
      }
      for (let i = this.popups.length - 1; i >= 0; i--) {
        const pop = this.popups[i];
        pop.life -= dt; pop.y -= 36 * dt;
        if (pop.life <= 0) this.popups.splice(i, 1);
      }
    }

    render() {
      const ctx = this.ctx;
      const size = this.boardPx;
      const dpr = this.dpr || 1;
      const targetPx = Math.round(size * dpr);
      if (this.canvas.width !== targetPx || this.canvas.height !== targetPx) {
        this.canvas.width = targetPx;
        this.canvas.height = targetPx;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.save();
      ctx.clearRect(0, 0, size, size);

      if (this.screenShake > 0) {
        const mag = this.screenShake * 16;
        ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
      }

      this.roundRect(ctx, 0, 0, size, size, 16);
      const bg = ctx.createLinearGradient(0, 0, 0, size);
      bg.addColorStop(0, '#3a4a78');
      bg.addColorStop(1, '#273054');
      ctx.fillStyle = bg;
      ctx.fill();

      const weakSet = this.getActiveWeaknessSet();

      for (let r = 0; r < GRID_SIZE; r++)
        for (let c = 0; c < GRID_SIZE; c++) {
          const x = this.padPx + c * this.cellPx;
          const y = this.padPx + r * this.cellPx;
          const hovered = this.hoverGroup.has(`${r},${c}`);
          this.roundRect(ctx, x + 2, y + 2, this.cellPx - 4, this.cellPx - 4, 9);
          ctx.fillStyle = hovered
            ? 'rgba(255, 242, 140, 0.3)'
            : (r + c) % 2 === 0
              ? 'rgba(255, 255, 255, 0.08)'
              : 'rgba(15, 23, 52, 0.24)';
          ctx.fill();
        }

      for (let r = 0; r < GRID_SIZE; r++)
        for (let c = 0; c < GRID_SIZE; c++) {
          const cell = this.grid[r][c];
          if (!cell) continue;
          const hovered = this.hoverGroup.has(`${r},${c}`);
          const isWeak = cell.kind === 'block' && !cell.booster && weakSet.has(cell.color);
          this.drawCell(ctx, cell, hovered, isWeak);
        }

      if (this.currentStage?.gimmick === 'bamboo' && Array.isArray(this.bambooCols) && this.bambooCols.length > 0) {
        this.drawBambooColIndicators(ctx);
      }

      if (this.tutorialHighlight && Array.isArray(this.tutorialHighlight.cells) && this.tutorialHighlight.cells.length > 0) {
        const pulse = 0.55 + 0.45 * Math.sin(this.time * 7.2);
        const cells = this.tutorialHighlight.cells;
        ctx.save();

        // 1) Dark spotlight dimming veil over the entire board with crisp rounded cutouts for target cells
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, this.boardPx, this.boardPx);
        for (const p of cells) {
          const cx = this.padPx + p.c * this.cellPx + 1.5;
          const cy = this.padPx + p.r * this.cellPx + 1.5;
          const cs = this.cellPx - 3;
          const r = 10;
          ctx.moveTo(cx + r, cy);
          ctx.lineTo(cx + cs - r, cy);
          ctx.quadraticCurveTo(cx + cs, cy, cx + cs, cy + r);
          ctx.lineTo(cx + cs, cy + cs - r);
          ctx.quadraticCurveTo(cx + cs, cy + cs, cx + cs - r, cy + cs);
          ctx.lineTo(cx + r, cy + cs);
          ctx.quadraticCurveTo(cx, cy + cs, cx, cy + cs - r);
          ctx.lineTo(cx, cy + r);
          ctx.quadraticCurveTo(cx, cy, cx + r, cy);
          ctx.closePath();
        }
        ctx.fillStyle = 'rgba(4, 8, 24, 0.72)';
        ctx.fill('evenodd');
        ctx.restore();

        // 2) Vivid golden spotlight ring around each highlighted cell
        let minR = GRID_SIZE, maxR = -1, minC = GRID_SIZE, maxC = -1;
        for (const p of cells) {
          if (p.r < minR) minR = p.r;
          if (p.r > maxR) maxR = p.r;
          if (p.c < minC) minC = p.c;
          if (p.c > maxC) maxC = p.c;
          const hx = this.padPx + p.c * this.cellPx + 2;
          const hy = this.padPx + p.r * this.cellPx + 2;
          const hs = this.cellPx - 4;
          this.roundRect(ctx, hx, hy, hs, hs, 10);
          ctx.fillStyle = `rgba(254, 240, 138, ${0.14 + pulse * 0.16})`;
          ctx.fill();
          ctx.lineWidth = 3 + pulse * 1.4;
          ctx.strokeStyle = `rgba(255, 232, 92, ${0.84 + pulse * 0.16})`;
          ctx.shadowColor = '#fde047';
          ctx.shadowBlur = 14 + pulse * 8;
          ctx.stroke();
          // Inner crisp white highlight
          this.roundRect(ctx, hx + 2, hy + 2, hs - 4, hs - 4, 8);
          ctx.shadowBlur = 0;
          ctx.lineWidth = 1.4;
          ctx.strokeStyle = `rgba(255, 255, 255, ${0.55 + pulse * 0.35})`;
          ctx.stroke();
        }

        // 3) Dual expanding tap ripples + bouncing finger + high-contrast "여기 터치하세요!" speech bubble
        const anc = this.tutorialHighlight.anchor || cells[0];
        if (anc) {
          const ax = this.padPx + (anc.c + 0.5) * this.cellPx;
          const ay = this.padPx + (anc.r + 0.5) * this.cellPx;
          const bob = Math.sin(this.time * 8.5) * 5;

          for (let ri = 0; ri < 2; ri++) {
            const prog = (((this.time * 1.35 + ri * 0.5) % 1) + 1) % 1;
            const rad = Math.max(1, this.cellPx * (0.24 + prog * 0.58));
            ctx.beginPath();
            ctx.arc(ax, ay, rad, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(255, 248, 175, ${(1 - prog) * 0.9})`;
            ctx.lineWidth = 3 * (1 - prog) + 1;
            ctx.shadowColor = '#fde047';
            ctx.shadowBlur = 8;
            ctx.stroke();
          }

          ctx.shadowBlur = 10;
          ctx.shadowColor = 'rgba(0,0,0,0.85)';
          ctx.font = `${Math.round(this.cellPx * 0.68)}px sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('👆', ax + 4, ay + this.cellPx * 0.34 + bob);

          // Speech bubble callout above (or below if top rows) the highlighted cluster
          const placeBelow = minR <= 1;
          const labelText = this.tutorialHighlight.isWeak
            ? (placeBelow ? '👆 여기 터치하세요! (약점×2)' : '👇 여기 터치하세요! (약점×2)')
            : (placeBelow ? '👆 여기 터치하세요!' : '👇 여기 터치하세요!');
          const fontSize = Math.max(11, Math.min(13, Math.round(this.cellPx * 0.31)));
          ctx.font = `900 ${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
          const textW = ctx.measureText(labelText).width;
          const bw = Math.min(this.boardPx - 14, textW + 22);
          const bh = fontSize + 14;
          const clusterCx = this.padPx + ((minC + maxC + 1) * 0.5) * this.cellPx;
          const bx = Math.max(7, Math.min(this.boardPx - bw - 7, clusterCx - bw / 2));
          const floatY = Math.sin(this.time * 6.5) * 3.5;
          const rawBy = placeBelow
            ? this.padPx + (maxR + 1) * this.cellPx + 10 + floatY
            : this.padPx + minR * this.cellPx - bh - 10 - floatY;
          const by = Math.max(6, Math.min(this.boardPx - bh - 6, rawBy));
          const tipX = Math.max(bx + 14, Math.min(bx + bw - 14, clusterCx));

          ctx.save();
          ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
          ctx.shadowBlur = 12;
          ctx.shadowOffsetY = 4;
          const grad = ctx.createLinearGradient(0, by, 0, by + bh);
          grad.addColorStop(0, '#fff7ae');
          grad.addColorStop(0.55, '#facc15');
          grad.addColorStop(1, '#f59e0b');
          this.roundRect(ctx, bx, by, bw, bh, bh / 2);
          ctx.fillStyle = grad;
          ctx.fill();

          // Pointer triangle
          ctx.beginPath();
          if (placeBelow) {
            ctx.moveTo(tipX - 7, by + 1);
            ctx.lineTo(tipX + 7, by + 1);
            ctx.lineTo(tipX, by - 7);
          } else {
            ctx.moveTo(tipX - 7, by + bh - 1);
            ctx.lineTo(tipX + 7, by + bh - 1);
            ctx.lineTo(tipX, by + bh + 7);
          }
          ctx.closePath();
          ctx.fillStyle = placeBelow ? '#fff7ae' : '#f59e0b';
          ctx.fill();

          // Crisp white outline
          ctx.shadowBlur = 0;
          ctx.shadowOffsetY = 0;
          this.roundRect(ctx, bx, by, bw, bh, bh / 2);
          ctx.lineWidth = 2;
          ctx.strokeStyle = '#ffffff';
          ctx.stroke();

          ctx.fillStyle = '#2d1103';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(labelText, bx + bw / 2, by + bh / 2 + 0.5, bw - 12);
          ctx.restore();
        }
        ctx.restore();
      }

      for (const sw of this.shockwaves) {
        const t = 1 - sw.life / sw.maxLife;
        ctx.save();
        ctx.beginPath();
        ctx.arc(sw.x, sw.y, Math.max(2, sw.maxR * t), 0, Math.PI * 2);
        ctx.strokeStyle = sw.color;
        ctx.globalAlpha = Math.max(0, 1 - t);
        ctx.lineWidth = 6 * (1 - t) + 1.5;
        ctx.stroke();
        ctx.restore();
      }

      for (const b of this.beams) {
        const a = Math.max(0, b.life / b.maxLife);
        ctx.save();
        ctx.lineCap = 'round';
        ctx.globalAlpha = a;
        ctx.strokeStyle = b.color;
        ctx.lineWidth = b.width * a;
        ctx.beginPath();
        ctx.moveTo(b.x1, b.y1);
        ctx.lineTo(b.x2, b.y2);
        ctx.stroke();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = Math.max(2, b.width * 0.38 * a);
        ctx.beginPath();
        ctx.moveTo(b.x1, b.y1);
        ctx.lineTo(b.x2, b.y2);
        ctx.stroke();
        ctx.restore();
      }

      for (const p of this.particles) {
        const a = Math.max(0, p.life / p.maxLife);
        ctx.save();
        ctx.globalAlpha = a;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * a, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      for (const pop of this.popups) {
        const a = Math.min(1, (pop.life / pop.maxLife) * 1.4);
        ctx.save();
        ctx.globalAlpha = a;
        ctx.font = `900 ${Math.round(14 * pop.scale)}px system-ui, -apple-system, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 4.5;
        ctx.strokeStyle = 'rgba(42, 18, 10, 0.92)';
        ctx.strokeText(pop.text, pop.x, pop.y);
        ctx.fillStyle = pop.color;
        ctx.fillText(pop.text, pop.x, pop.y);
        ctx.restore();
      }

      ctx.restore();
    }

    drawCell(ctx, cell, hovered, isWeak) {
      const cx = this.padPx + (cell.vx + 0.5) * this.cellPx;
      const cy = this.padPx + (cell.vy + 0.5) * this.cellPx;
      const shakeX = cell.shake > 0 ? Math.sin(cell.shake * 55) * 4.5 : 0;
      const pulse =
        cell.booster === 'skill'
          ? 1 + Math.sin(this.time * 8.5) * 0.06
          : cell.booster || hovered || cell.kind === 'grape_bomb' || cell.kind === 'dynamite' || cell.kind === 'soda_fountain' || cell.kind === 'honey_pot' || (cell.kind === 'ghost_lamp' && !cell.lampLit)
            ? 1 + Math.sin(this.time * 7) * 0.035
            : 1;
      const s = (this.cellPx - 4.5) * cell.scale * pulse * (hovered ? 1.05 : 1);
      const x = cx - s / 2 + shakeX;
      const y = cy - s / 2;
      const rad = Math.max(7, s * 0.27);

      ctx.save();
      if (cell.kind === 'grape_bomb') {
        this.drawGrapeBomb(ctx, x, y, s, rad, cell);
        ctx.restore();
        return;
      }
      if (cell.kind === 'soul') {
        this.drawSoulBlock(ctx, x, y, s, rad, cell);
        ctx.restore();
        return;
      }
      if (cell.kind === 'mummy') {
        this.drawMummyBlock(ctx, x, y, s, rad, cell);
        ctx.restore();
        return;
      }
      if (cell.kind === 'dynamite') {
        this.drawDynamiteBlock(ctx, x, y, s, rad, cell);
        ctx.restore();
        return;
      }
      if (cell.kind === 'soda_fountain') {
        this.drawSodaFountain(ctx, x, y, s, rad, cell);
        ctx.restore();
        return;
      }
      if (cell.kind === 'hard_ice') {
        this.drawHardIceBlock(ctx, x, y, s, rad, cell);
        ctx.restore();
        return;
      }
      if (cell.kind === 'honey_pot') {
        this.drawHoneyPot(ctx, x, y, s, rad, cell);
        ctx.restore();
        return;
      }
      if (cell.kind === 'bamboo') {
        this.drawBambooBlock(ctx, x, y, s, rad, cell);
        ctx.restore();
        return;
      }
      if (cell.kind === 'ghost_lamp') {
        this.drawGhostLamp(ctx, x, y, s, rad, cell);
        ctx.restore();
        return;
      }
      if (cell.kind === 'rockfall') {
        this.drawRockfallBlock(ctx, x, y, s, rad, cell);
        ctx.restore();
        return;
      }

      if (cell.booster === 'skill') {
        this.drawSkillBlock(ctx, x, y, s, rad, cell.skillId || this.skillKey);
      } else if (cell.booster) {
        this.drawBooster(ctx, x, y, s, rad, cell);
      } else {
        const blk = BLOCKS[cell.color] || BLOCKS[0];
        this.roundRect(ctx, x, y + 2.5, s, s, rad);
        ctx.fillStyle = blk.dark;
        ctx.fill();

        this.roundRect(ctx, x, y, s, s - 2, rad);
        const grad = ctx.createLinearGradient(x, y, x, y + s);
        grad.addColorStop(0, blk.light);
        grad.addColorStop(0.28, blk.fill);
        grad.addColorStop(1, blk.dark);
        ctx.fillStyle = grad;
        ctx.fill();

        this.roundRect(ctx, x + s * 0.16, y + s * 0.08, s * 0.68, s * 0.2, rad * 0.5);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
        ctx.fill();

        this.roundRect(ctx, x + 1, y + 1, s - 2, s - 4, rad - 1);
        ctx.strokeStyle = isWeak ? '#fff28c' : 'rgba(255, 255, 255, 0.35)';
        ctx.lineWidth = isWeak ? 2.3 : 1.2;
        ctx.stroke();

        this.drawClearIcon(ctx, cx + shakeX, cy + 0.5, s * 0.3, blk.shape, blk.dark);

        if (isWeak && cell.lightPrison === 0) {
          ctx.fillStyle = '#4a210c';
          this.roundRect(ctx, x + 2, y + s - 13.5, 17, 11.5, 4);
          ctx.fill();
          ctx.fillStyle = '#fff28c';
          ctx.font = '900 8.5px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('×2', x + 10.5, y + s - 7.5);
        }

        if (cell.hintBadge) this.drawHintBadge(ctx, x + s - 8.5, y + 8.5, cell.hintBadge);
      }

      if (cell.honey > 0 && !cell.booster) {
        this.drawHoneyOverlay(ctx, x, y, s, rad);
      }
      if (cell.lightPrison > 0) {
        this.drawLightPrisonOverlay(ctx, x, y, s, rad, cell);
      }
      ctx.restore();
    }

    drawSkillBlock(ctx, x, y, s, rad, skillId) {
      const sk = HERO_SKILLS[skillId];
      if (!sk) return;
      const cx = x + s / 2;
      const cy = y + s / 2;

      // Glowing golden-royal aura halo
      ctx.save();
      ctx.shadowColor = sk.color || '#ffe066';
      ctx.shadowBlur = 14;
      this.roundRect(ctx, x, y, s, s, rad);
      const grad = ctx.createLinearGradient(x, y, x + s, y + s);
      grad.addColorStop(0, '#fff8c4');
      grad.addColorStop(0.5, sk.color || '#ff9f1c');
      grad.addColorStop(1, '#3b1c6e');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.lineWidth = 2.8;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.restore();

      // Inner medallion disc
      ctx.beginPath();
      ctx.arc(cx, cy, s * 0.35, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(38, 16, 62, 0.78)';
      ctx.fill();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = '#fff28c';
      ctx.stroke();

      // Skill Icon + mini SKILL label
      ctx.font = `900 ${Math.round(s * 0.42)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(sk.icon, cx, cy + 1);

      // Orbiting sparkle dot
      const ang = this.time * 4;
      const ox = cx + Math.cos(ang) * s * 0.42;
      const oy = cy + Math.sin(ang) * s * 0.42;
      ctx.beginPath();
      ctx.arc(ox, oy, 2.8, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    }

    drawClearIcon(ctx, cx, cy, r, shape, shadowColor) {
      const renderShape = (ox, oy, fill, isShadow) => {
        ctx.save();
        ctx.translate(cx + ox, cy + oy);
        ctx.fillStyle = fill;
        ctx.strokeStyle = shadowColor;
        ctx.lineWidth = 1.4;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';

        if (shape === 'flame') {
          ctx.beginPath();
          ctx.moveTo(0, -r * 1.08);
          ctx.bezierCurveTo(r * 0.52, -r * 0.45, r * 0.92, 0.05 * r, r * 0.72, r * 0.62);
          ctx.quadraticCurveTo(r * 0.48, r * 1.05, 0, r * 1.02);
          ctx.quadraticCurveTo(-r * 0.55, r * 1.05, -r * 0.76, r * 0.56);
          ctx.bezierCurveTo(-r * 0.94, 0.05 * r, -r * 0.48, -r * 0.35, -r * 0.25, -r * 0.65);
          ctx.quadraticCurveTo(-r * 0.12, -r * 0.35, 0, -r * 1.08);
          ctx.closePath();
          ctx.fill();
          if (!isShadow) {
            ctx.fillStyle = '#ffe066';
            ctx.beginPath();
            ctx.moveTo(0, -r * 0.18);
            ctx.quadraticCurveTo(r * 0.34, r * 0.25, 0, r * 0.72);
            ctx.quadraticCurveTo(-r * 0.34, r * 0.25, 0, -r * 0.18);
            ctx.fill();
          }
        } else if (shape === 'light') {
          ctx.beginPath();
          const outer = r * 1.08, inner = r * 0.36;
          for (let i = 0; i < 8; i++) {
            const ang = (i * Math.PI) / 4 - Math.PI / 2;
            const rad = i % 2 === 0 ? outer : inner;
            if (i === 0) ctx.moveTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
            else ctx.lineTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
          }
          ctx.closePath();
          ctx.fill();
          if (!isShadow) {
            ctx.beginPath();
            ctx.arc(0, 0, r * 0.26, 0, Math.PI * 2);
            ctx.fillStyle = '#fff9c4';
            ctx.fill();
          }
        } else if (shape === 'leaf') {
          ctx.beginPath();
          ctx.moveTo(r * 0.85, -r * 0.82);
          ctx.bezierCurveTo(r * 0.92, r * 0.32, r * 0.15, r * 0.95, -r * 0.65, r * 0.65);
          ctx.bezierCurveTo(-r * 0.95, -r * 0.15, -r * 0.28, -r * 0.92, r * 0.85, -r * 0.82);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = fill;
          ctx.lineWidth = Math.max(2.2, r * 0.22);
          ctx.beginPath();
          ctx.moveTo(-r * 0.55, r * 0.55);
          ctx.lineTo(-r * 0.92, r * 0.92);
          ctx.stroke();
          if (!isShadow) {
            ctx.strokeStyle = '#18a84e';
            ctx.lineWidth = Math.max(1.6, r * 0.15);
            ctx.beginPath();
            ctx.moveTo(-r * 0.45, r * 0.45);
            ctx.lineTo(r * 0.48, -r * 0.48);
            ctx.stroke();
          }
        } else if (shape === 'drop') {
          ctx.beginPath();
          ctx.moveTo(0, -r * 1.06);
          ctx.bezierCurveTo(r * 0.78, -r * 0.12, r * 0.88, r * 0.82, 0, r * 0.98);
          ctx.bezierCurveTo(-r * 0.88, r * 0.82, -r * 0.78, -r * 0.12, 0, -r * 1.06);
          ctx.closePath();
          ctx.fill();
          if (!isShadow) {
            ctx.strokeStyle = '#258fff';
            ctx.lineWidth = Math.max(1.8, r * 0.16);
            ctx.beginPath();
            ctx.arc(0, r * 0.28, r * 0.42, Math.PI * 0.68, Math.PI * 1.05);
            ctx.stroke();
          }
        } else if (shape === 'earth') {
          // 갈색 흙 마크: 봉긋한 대지 흙더미 + 날리는 작은 흙덩이 3알
          ctx.beginPath();
          ctx.moveTo(-r * 1.0, r * 0.78);
          ctx.quadraticCurveTo(-r * 0.86, -r * 0.12, -r * 0.34, -r * 0.16);
          ctx.quadraticCurveTo(0, -r * 0.88, r * 0.42, -r * 0.18);
          ctx.quadraticCurveTo(r * 0.88, -r * 0.08, r * 1.0, r * 0.78);
          ctx.closePath();
          ctx.fill();
          ctx.beginPath();
          ctx.arc(-r * 0.56, -r * 0.58, r * 0.18, 0, Math.PI * 2);
          ctx.arc(r * 0.58, -r * 0.62, r * 0.16, 0, Math.PI * 2);
          ctx.arc(0, -r * 0.92, r * 0.14, 0, Math.PI * 2);
          ctx.fill();
          if (!isShadow) {
            ctx.strokeStyle = '#9c5a28';
            ctx.lineWidth = Math.max(1.5, r * 0.15);
            ctx.beginPath();
            ctx.moveTo(-r * 0.52, r * 0.38);
            ctx.quadraticCurveTo(0, r * 0.12, r * 0.52, r * 0.38);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(-r * 0.2, r * 0.54, r * 0.09, 0, Math.PI * 2);
            ctx.arc(r * 0.24, r * 0.52, r * 0.08, 0, Math.PI * 2);
            ctx.fillStyle = '#9c5a28';
            ctx.fill();
          }
        } else {
          ctx.beginPath();
          ctx.arc(r * 0.08, 0, r * 0.96, 0.42 * Math.PI, 1.58 * Math.PI, false);
          ctx.arc(r * 0.48, -r * 0.06, r * 0.78, 1.44 * Math.PI, 0.56 * Math.PI, true);
          ctx.closePath();
          ctx.fill();
          if (!isShadow) {
            ctx.beginPath();
            ctx.arc(r * 0.52, -r * 0.08, r * 0.18, 0, Math.PI * 2);
            ctx.fillStyle = '#fff28c';
            ctx.fill();
          }
        }
        ctx.restore();
      };
      renderShape(0, 1.8, shadowColor, true);
      renderShape(0, 0, '#ffffff', false);
    }

    drawStone(ctx, x, y, s, rad, hp) {
      const isStrong = hp >= 2;
      this.roundRect(ctx, x, y + 2, s, s, rad * 0.85);
      ctx.fillStyle = '#475569';
      ctx.fill();
      this.roundRect(ctx, x, y, s, s - 2, rad * 0.85);
      const g = ctx.createLinearGradient(x, y, x, y + s);
      if (isStrong) { g.addColorStop(0, '#94a3b8'); g.addColorStop(1, '#475569'); }
      else { g.addColorStop(0, '#cbd5e1'); g.addColorStop(1, '#64748b'); }
      ctx.fillStyle = g;
      ctx.fill();
      ctx.strokeStyle = isStrong ? '#ffc312' : '#f1f5f9';
      ctx.lineWidth = isStrong ? 2.2 : 1.6;
      this.roundRect(ctx, x + 2.5, y + 2.5, s - 5, s - 7, rad * 0.6);
      ctx.stroke();
      const cx = x + s / 2, cy = y + s / 2 - 1;
      ctx.strokeStyle = isStrong ? '#fff28c' : '#334155';
      ctx.lineWidth = 2;
      ctx.beginPath();
      if (isStrong) {
        ctx.moveTo(cx, cy - s * 0.2); ctx.lineTo(cx + s * 0.18, cy);
        ctx.lineTo(cx, cy + s * 0.22); ctx.lineTo(cx - s * 0.18, cy); ctx.closePath();
      } else {
        ctx.moveTo(cx - s * 0.18, cy - s * 0.12); ctx.lineTo(cx, cy);
        ctx.lineTo(cx + s * 0.16, cy - s * 0.06); ctx.moveTo(cx, cy); ctx.lineTo(cx - s * 0.08, cy + s * 0.18);
      }
      ctx.stroke();
    }

    drawHourglassTag(ctx, x, y, s) {
      // 웨이브 종료 시 사라지는 기믹 블록 구석 모래시계 표식 (⏳)
      const bw = Math.max(12, s * 0.3);
      const bh = bw;
      const bx = x + s - bw - 1.5;
      const by = y + 1.5;
      ctx.save();
      this.roundRect(ctx, bx, by, bw, bh, 4);
      ctx.fillStyle = 'rgba(24, 14, 42, 0.88)';
      ctx.fill();
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 1.25;
      ctx.stroke();

      const cx = bx + bw / 2;
      const cy = by + bh / 2;
      const hw = bw * 0.25;
      const hh = bh * 0.28;
      // 상/하단 캡
      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(cx - hw - 0.8, cy - hh);
      ctx.lineTo(cx + hw + 0.8, cy - hh);
      ctx.moveTo(cx - hw - 0.8, cy + hh);
      ctx.lineTo(cx + hw + 0.8, cy + hh);
      ctx.stroke();
      // 모래시계 유리 몸통 (위/아래 삼각형)
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.moveTo(cx - hw, cy - hh);
      ctx.lineTo(cx + hw, cy - hh);
      ctx.lineTo(cx, cy);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + hw, cy + hh);
      ctx.lineTo(cx - hw, cy + hh);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    drawGrapeBomb(ctx, x, y, s, rad, cell) {
      // 🍇 포도 폭탄 (후르츠 아일랜드): 주변 팝 시 3×3 폭발
      const cx = x + s / 2;
      const cy = y + s / 2;

      ctx.save();
      ctx.shadowColor = '#c084fc';
      ctx.shadowBlur = 9;
      this.roundRect(ctx, x, y + 2, s, s, rad);
      ctx.fillStyle = '#3b0764';
      ctx.fill();

      this.roundRect(ctx, x, y, s, s - 2, rad);
      const grad = ctx.createLinearGradient(x, y, x, y + s);
      grad.addColorStop(0, '#a855f7');
      grad.addColorStop(0.55, '#6b21a8');
      grad.addColorStop(1, '#3b0764');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = '#f5d0fe';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();

      // 도화선 & 불꽃
      ctx.save();
      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx + s * 0.02, cy - s * 0.2);
      ctx.quadraticCurveTo(cx + s * 0.14, cy - s * 0.36, cx + s * 0.24, cy - s * 0.3);
      ctx.stroke();
      const sparkR = s * (0.075 + 0.025 * Math.sin(this.time * 16));
      this.drawStar(ctx, cx + s * 0.25, cy - s * 0.31, 4, sparkR * 1.45, sparkR * 0.6, '#fde047');

      // 초록 잎사귀
      ctx.fillStyle = '#4ade80';
      ctx.strokeStyle = '#14532d';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.ellipse(cx - s * 0.11, cy - s * 0.22, s * 0.11, s * 0.06, -0.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // 포도알 송이 (6알)
      const gr = s * 0.115;
      const grapes = [
        [-0.14, -0.05], [0, -0.07], [0.14, -0.05],
        [-0.08, 0.09], [0.08, 0.09],
        [0, 0.22],
      ];
      for (const [gx, gy] of grapes) {
        const px = cx + gx * s;
        const py = cy + gy * s;
        ctx.beginPath();
        ctx.arc(px, py, gr, 0, Math.PI * 2);
        const gg = ctx.createRadialGradient(px - gr * 0.3, py - gr * 0.3, gr * 0.1, px, py, gr);
        gg.addColorStop(0, '#f3e8ff');
        gg.addColorStop(0.45, '#c084fc');
        gg.addColorStop(1, '#581c87');
        ctx.fillStyle = gg;
        ctx.fill();
        ctx.strokeStyle = '#3b0764';
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
      ctx.restore();

      if (cell.waveTemp) this.drawHourglassTag(ctx, x, y, s);
    }

    drawSoulBlock(ctx, x, y, s, rad, cell) {
      // 👻 영혼 블록 (망자의 카타콤): 회색 블록 + 유령 아이콘 (주변 블록 파괴 시 함께 파괴)
      const cx = x + s / 2;
      const cy = y + s / 2;

      this.roundRect(ctx, x, y + 2, s, s, rad * 0.9);
      ctx.fillStyle = '#1e293b';
      ctx.fill();

      this.roundRect(ctx, x, y, s, s - 2, rad * 0.9);
      const grad = ctx.createLinearGradient(x, y, x, y + s);
      grad.addColorStop(0, '#94a3b8');
      grad.addColorStop(0.45, '#64748b');
      grad.addColorStop(1, '#334155');
      ctx.fillStyle = grad;
      ctx.fill();

      this.roundRect(ctx, x + 1.5, y + 1.5, s - 3, s - 5, rad * 0.8);
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // 유령 실루엣
      const floatY = Math.sin(this.time * 4.5 + x * 0.05) * 1.4;
      const gy = cy + floatY;
      const rw = s * 0.24;
      const rh = s * 0.26;
      ctx.save();
      ctx.fillStyle = '#f8fafc';
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, gy - rh * 0.16, rw, Math.PI, 0, false);
      ctx.lineTo(cx + rw, gy + rh * 0.78);
      ctx.quadraticCurveTo(cx + rw * 0.55, gy + rh * 0.5, cx + rw * 0.25, gy + rh * 0.78);
      ctx.quadraticCurveTo(cx, gy + rh * 0.52, cx - rw * 0.25, gy + rh * 0.78);
      ctx.quadraticCurveTo(cx - rw * 0.55, gy + rh * 0.5, cx - rw, gy + rh * 0.78);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // 유령 눈 & 입
      ctx.fillStyle = '#1e293b';
      ctx.beginPath();
      ctx.ellipse(cx - rw * 0.34, gy - rh * 0.12, s * 0.036, s * 0.048, 0, 0, Math.PI * 2);
      ctx.ellipse(cx + rw * 0.34, gy - rh * 0.12, s * 0.036, s * 0.048, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(cx, gy + rh * 0.15, s * 0.04, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      if (cell.waveTemp) this.drawHourglassTag(ctx, x, y, s);
    }

    drawMummyBlock(ctx, x, y, s, rad, cell) {
      // 🧻 미라 블록 (블랙페퍼 피라미드): 붕대 감긴 블록 + 2턴마다 주변 2칸 확산 카운터
      const cx = x + s / 2;
      const cy = y + s / 2;

      this.roundRect(ctx, x, y + 2, s, s, rad * 0.9);
      ctx.fillStyle = '#785a32';
      ctx.fill();

      ctx.save();
      this.roundRect(ctx, x, y, s, s - 2, rad * 0.9);
      ctx.clip();

      const grad = ctx.createLinearGradient(x, y, x, y + s);
      grad.addColorStop(0, '#fef3c7');
      grad.addColorStop(0.55, '#e6cfa3');
      grad.addColorStop(1, '#bfa06a');
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, s, s);

      // 붕대 스트립
      ctx.strokeStyle = '#9a7b4f';
      ctx.lineWidth = 1.6;
      const bands = [0.22, 0.42, 0.64, 0.82];
      bands.forEach((ratio, idx) => {
        const y1 = y + s * ratio;
        const tilt = idx % 2 === 0 ? -s * 0.07 : s * 0.07;
        ctx.beginPath();
        ctx.moveTo(x - 2, y1 + tilt);
        ctx.lineTo(x + s + 2, y1 - tilt);
        ctx.stroke();
      });

      // 눈 틈새 (어두운 그림자 밴드)
      ctx.fillStyle = '#291c0e';
      this.roundRect(ctx, x + s * 0.14, cy - s * 0.13, s * 0.72, s * 0.22, 4);
      ctx.fill();

      // 빛나는 미라 눈
      ctx.fillStyle = '#fde047';
      ctx.beginPath();
      ctx.arc(cx - s * 0.15, cy - s * 0.02, s * 0.065, 0, Math.PI * 2);
      ctx.arc(cx + s * 0.15, cy - s * 0.02, s * 0.065, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#b45309';
      ctx.beginPath();
      ctx.arc(cx - s * 0.15, cy - s * 0.02, s * 0.026, 0, Math.PI * 2);
      ctx.arc(cx + s * 0.15, cy - s * 0.02, s * 0.026, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 외곽 테두리
      this.roundRect(ctx, x + 1, y + 1, s - 2, s - 4, rad * 0.88);
      ctx.strokeStyle = '#92400e';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // 확산 카운터 배지 (2 또는 1)
      const turns = Math.max(1, cell.spreadTurns || 2);
      const bw = Math.max(13, s * 0.3);
      const bx = x + s - bw - 1.5;
      const by = y + s - bw - 2;
      this.roundRect(ctx, bx, by, bw, bw, 4.5);
      ctx.fillStyle = turns <= 1 ? '#dc2626' : '#78350f';
      ctx.fill();
      ctx.strokeStyle = '#fef3c7';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = `900 ${Math.max(8, Math.round(bw * 0.72))}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(turns), bx + bw / 2, by + bw / 2 + 0.5);
    }

    drawDynamiteBlock(ctx, x, y, s, rad, cell) {
      // 🧨 다이너마이트 (시나몬 광산): 주변 팝 2회 시 주위 14칸 대폭발
      const cx = x + s / 2;
      const cy = y + s / 2;
      const fuse = Math.max(1, cell.fuse == null ? DYNAMITE_FUSE_MAX : cell.fuse);
      const hot = fuse <= 1;
      const t = this.time || 0;

      // 대비감이 또렷한 광산 화로 톤 타일 배경 + 은은한 잔불 후광
      ctx.save();
      ctx.shadowColor = hot ? '#ef4444' : '#f97316';
      ctx.shadowBlur = hot ? 12 : 9;
      this.roundRect(ctx, x, y + 2.2, s, s, rad);
      ctx.fillStyle = '#2b120a';
      ctx.fill();

      this.roundRect(ctx, x, y, s, s - 2, rad);
      const bg = ctx.createLinearGradient(x, y, x, y + s);
      bg.addColorStop(0, hot ? '#7c2d12' : '#573021');
      bg.addColorStop(0.55, hot ? '#451a03' : '#351c14');
      bg.addColorStop(1, '#1e0f0a');
      ctx.fillStyle = bg;
      ctx.fill();

      const ember = ctx.createRadialGradient(cx, cy, s * 0.05, cx, cy, s * 0.52);
      ember.addColorStop(0, hot ? 'rgba(251, 146, 60, 0.52)' : 'rgba(249, 115, 22, 0.34)');
      ember.addColorStop(1, 'rgba(249, 115, 22, 0)');
      ctx.fillStyle = ember;
      ctx.fill();

      ctx.strokeStyle = hot ? '#fde047' : '#fdba74';
      ctx.lineWidth = 1.9;
      ctx.stroke();
      ctx.restore();

      // 경쾌하게 기울어진 3연발 원통형 TNT 묶음
      ctx.save();
      ctx.translate(cx - s * 0.03, cy + s * 0.06);
      ctx.rotate(-0.22);

      const stickW = s * 0.165;
      const stickH = s * 0.52;
      const stickY = -stickH * 0.5;
      const offsets = [-stickW * 0.98, 0, stickW * 0.98];

      // 3개 원통 막대 (입체 좌→우 원통 그라데이션 + 진한 외곽선 + 광택)
      for (let i = 0; i < offsets.length; i++) {
        const ox = offsets[i];
        const sx = ox - stickW / 2;
        const sy = stickY + (i === 1 ? -s * 0.025 : 0);
        this.roundRect(ctx, sx, sy, stickW, stickH, stickW * 0.42);
        const sg = ctx.createLinearGradient(sx, sy, sx + stickW, sy);
        sg.addColorStop(0, '#fca5a5');
        sg.addColorStop(0.28, '#ef4444');
        sg.addColorStop(0.75, '#b91c1c');
        sg.addColorStop(1, '#7f1d1d');
        ctx.fillStyle = sg;
        ctx.fill();
        ctx.strokeStyle = '#3b0a0a';
        ctx.lineWidth = 1.45;
        ctx.stroke();

        // 상단 원통 뚜껑 하이라이트
        ctx.beginPath();
        ctx.ellipse(ox, sy + stickW * 0.28, stickW * 0.34, stickW * 0.14, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#fecaca';
        ctx.fill();

        // 세로 광택선
        ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
        ctx.fillRect(sx + stickW * 0.18, sy + stickH * 0.16, stickW * 0.18, stickH * 0.68);
      }

      // 가죽/철제 결속 밴드 2줄 + 중앙 금속 리벳
      const bandW = stickW * 3.12;
      const bandH = Math.max(3.5, stickH * 0.15);
      for (const frac of [0.22, 0.65]) {
        const byBand = stickY + stickH * frac;
        this.roundRect(ctx, -bandW / 2, byBand, bandW, bandH, 2.2);
        const bgBand = ctx.createLinearGradient(0, byBand, 0, byBand + bandH);
        bgBand.addColorStop(0, '#475569');
        bgBand.addColorStop(0.5, '#1e293b');
        bgBand.addColorStop(1, '#0f172a');
        ctx.fillStyle = bgBand;
        ctx.fill();
        ctx.strokeStyle = '#020617';
        ctx.lineWidth = 1.1;
        ctx.stroke();

        // 황금 리벳 2개
        ctx.fillStyle = '#fde047';
        ctx.beginPath();
        ctx.arc(-bandW * 0.32, byBand + bandH * 0.5, Math.max(1.1, s * 0.026), 0, Math.PI * 2);
        ctx.arc(bandW * 0.32, byBand + bandH * 0.5, Math.max(1.1, s * 0.026), 0, Math.PI * 2);
        ctx.fill();
      }

      // 중앙 작은 경고 다이아 라벨
      ctx.fillStyle = '#fef08a';
      ctx.strokeStyle = '#78350f';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, stickY + stickH * 0.41);
      ctx.lineTo(s * 0.075, stickY + stickH * 0.5);
      ctx.lineTo(0, stickY + stickH * 0.59);
      ctx.lineTo(-s * 0.075, stickY + stickH * 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // 꼬인 밧줄 도화선 (모래시계 ⏳와 겹치지 않도록 위-중앙 쪽으로 호를 그림)
      const fuseBaseY = stickY - s * 0.025;
      const tipX = -s * 0.02;
      const tipY = fuseBaseY - s * 0.16;
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#451a03';
      ctx.lineWidth = Math.max(3.2, s * 0.085);
      ctx.beginPath();
      ctx.moveTo(0, fuseBaseY);
      ctx.bezierCurveTo(-s * 0.06, fuseBaseY - s * 0.11, s * 0.05, fuseBaseY - s * 0.18, tipX, tipY);
      ctx.stroke();
      ctx.strokeStyle = '#fde68a';
      ctx.lineWidth = Math.max(1.7, s * 0.045);
      ctx.stroke();

      // 타오르는 2중 스파크 불꽃 (점화 직전엔 더 크게 깜빡임)
      const pulse = 1 + Math.sin(t * (hot ? 22 : 13)) * (hot ? 0.22 : 0.12);
      const spR = s * (hot ? 0.165 : 0.135) * pulse;
      const glow = ctx.createRadialGradient(tipX, tipY, 0.5, tipX, tipY, spR * 1.45);
      glow.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
      glow.addColorStop(0.45, 'rgba(253, 224, 71, 0.85)');
      glow.addColorStop(1, 'rgba(239, 68, 68, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(tipX, tipY, spR * 1.45, 0, Math.PI * 2);
      ctx.fill();

      this.drawStar(ctx, tipX, tipY, 6, spR, spR * 0.44, hot ? '#fb923c' : '#facc15');
      this.drawStar(ctx, tipX, tipY, 4, spR * 0.65, spR * 0.26, '#ffffff');
      ctx.restore();

      // 폭발 카운트다운 배지 (2 -> 1)
      const bw = Math.max(13, s * 0.3);
      const bx = x + s - bw - 1.5;
      const by = y + s - bw - 2;
      this.roundRect(ctx, bx, by, bw, bw, 4.5);
      ctx.fillStyle = hot ? '#dc2626' : '#9a3412';
      ctx.fill();
      ctx.strokeStyle = '#fef3c7';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = `900 ${Math.max(8, Math.round(bw * 0.72))}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(fuse), bx + bw / 2, by + bw / 2 + 0.5);

      if (cell.waveTemp) this.drawHourglassTag(ctx, x, y, s);
    }

    drawSodaFountain(ctx, x, y, s, rad, cell) {
      // ⛲ 소다 분수 (소다 해협): 인접 블록 10개 파괴 시 세로줄 전체 시원하게 분출 파괴
      const cx = x + s / 2;
      const cy = y + s / 2;
      const remain = Math.max(1, cell.sodaRemain == null ? SODA_FOUNTAIN_CHARGE_MAX : cell.sodaRemain);
      const nearReady = remain <= 3;
      const t = this.time || 0;

      // 청량한 깊은 소다-민트 타일 배경
      ctx.save();
      ctx.shadowColor = nearReady ? '#67e8f9' : '#0ea5e9';
      ctx.shadowBlur = nearReady ? 12 : 9;
      this.roundRect(ctx, x, y + 2.2, s, s, rad);
      ctx.fillStyle = '#082f49';
      ctx.fill();

      this.roundRect(ctx, x, y, s, s - 2, rad);
      const bg = ctx.createLinearGradient(x, y, x, y + s);
      bg.addColorStop(0, '#0c4a6e');
      bg.addColorStop(0.5, '#0284c7');
      bg.addColorStop(1, '#0369a1');
      ctx.fillStyle = bg;
      ctx.fill();

      // 배경 탄산 기포 (은은하게 떠다님)
      ctx.fillStyle = 'rgba(224, 242, 254, 0.25)';
      const bgBubbles = [[-0.31, -0.26, 0.055], [0.3, -0.18, 0.045], [-0.28, 0.06, 0.038], [0.26, -0.32, 0.035]];
      for (const [bxr, byr, brr] of bgBubbles) {
        ctx.beginPath();
        ctx.arc(cx + bxr * s, cy + byr * s, s * brr, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.strokeStyle = nearReady ? '#fef08a' : '#bae6fd';
      ctx.lineWidth = 1.9;
      ctx.stroke();
      ctx.restore();

      ctx.save();
      // 우측 배지(⏳ / 카운트)와의 시각 균형을 위해 살짝 좌측 배치
      const fxC = cx - s * 0.045;
      const jetBob = Math.sin(t * (nearReady ? 12 : 7)) * s * 0.025;

      // 1) 뒤쪽 양옆 아치형 소다 물줄기 (좌/우 둥글게 포물선 분출)
      const nozzleY = cy + s * 0.05;
      const drawArcStream = (dir) => {
        ctx.strokeStyle = '#075985';
        ctx.lineWidth = Math.max(4.2, s * 0.125);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(fxC + dir * s * 0.02, nozzleY - s * 0.16);
        ctx.bezierCurveTo(
          fxC + dir * s * 0.15, cy - s * 0.35 + jetBob,
          fxC + dir * s * 0.31, cy - s * 0.23,
          fxC + dir * s * 0.27, cy + s * 0.1
        );
        ctx.stroke();

        ctx.strokeStyle = '#7dd3fc';
        ctx.lineWidth = Math.max(2.6, s * 0.08);
        ctx.stroke();

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(1.15, s * 0.036);
        ctx.stroke();
      };
      drawArcStream(-1);
      drawArcStream(1);

      // 2) 중앙 솟구치는 풍성한 소다 물기둥
      const colW = s * 0.165;
      const colTop = cy - s * 0.3 + jetBob;
      const colBot = nozzleY + s * 0.02;
      ctx.beginPath();
      ctx.moveTo(fxC - colW * 0.55, colBot);
      ctx.quadraticCurveTo(fxC - colW * 0.45, (colTop + colBot) * 0.5, fxC - colW * 0.72, colTop + s * 0.06);
      ctx.quadraticCurveTo(fxC, colTop - s * 0.08, fxC + colW * 0.72, colTop + s * 0.06);
      ctx.quadraticCurveTo(fxC + colW * 0.45, (colTop + colBot) * 0.5, fxC + colW * 0.55, colBot);
      ctx.closePath();
      const colGrad = ctx.createLinearGradient(fxC - colW, colTop, fxC + colW, colTop);
      colGrad.addColorStop(0, '#bae6fd');
      colGrad.addColorStop(0.5, '#ffffff');
      colGrad.addColorStop(1, '#7dd3fc');
      ctx.fillStyle = colGrad;
      ctx.fill();
      ctx.strokeStyle = '#075985';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // 꼭대기 부글거리는 탄산 거품 왕관 (3알)
      const foamPts = [[-0.085, 0.02, 0.072], [0.085, 0.02, 0.072], [0, -0.04, 0.09]];
      for (const [fx, fy, fr] of foamPts) {
        const px = fxC + fx * s;
        const py = colTop + fy * s;
        ctx.beginPath();
        ctx.arc(px, py, s * fr, 0, Math.PI * 2);
        const fg = ctx.createRadialGradient(px - s * 0.02, py - s * 0.02, 0.5, px, py, s * fr);
        fg.addColorStop(0, '#ffffff');
        fg.addColorStop(0.7, '#e0f2fe');
        fg.addColorStop(1, '#38bdf8');
        ctx.fillStyle = fg;
        ctx.fill();
        ctx.strokeStyle = '#0369a1';
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }

      // 3) 2단 조각 대리석·아쿠아 분수대 수반 (하단 고정)
      // 받침 기둥
      this.roundRect(ctx, fxC - s * 0.13, cy + s * 0.21, s * 0.26, s * 0.15, 3);
      const pedG = ctx.createLinearGradient(fxC - s * 0.13, 0, fxC + s * 0.13, 0);
      pedG.addColorStop(0, '#e0f2fe');
      pedG.addColorStop(0.5, '#93c5fd');
      pedG.addColorStop(1, '#3b82f6');
      ctx.fillStyle = pedG;
      ctx.fill();
      ctx.strokeStyle = '#082f49';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // 둥근 수반 그릇 본체
      ctx.beginPath();
      ctx.moveTo(fxC - s * 0.33, cy + s * 0.1);
      ctx.quadraticCurveTo(fxC - s * 0.28, cy + s * 0.29, fxC, cy + s * 0.29);
      ctx.quadraticCurveTo(fxC + s * 0.28, cy + s * 0.29, fxC + s * 0.33, cy + s * 0.1);
      ctx.closePath();
      const bowlG = ctx.createLinearGradient(fxC - s * 0.33, cy + s * 0.1, fxC + s * 0.33, cy + s * 0.29);
      bowlG.addColorStop(0, '#f0f9ff');
      bowlG.addColorStop(0.45, '#bae6fd');
      bowlG.addColorStop(1, '#0284c7');
      ctx.fillStyle = bowlG;
      ctx.fill();
      ctx.strokeStyle = '#082f49';
      ctx.lineWidth = 1.7;
      ctx.stroke();

      // 수반 위쪽 물결 테두리 (청량한 소다 수면)
      ctx.beginPath();
      ctx.ellipse(fxC, cy + s * 0.1, s * 0.33, s * 0.075, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#38bdf8';
      ctx.fill();
      ctx.strokeStyle = '#082f49';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // 수반 광택 + 작은 거품 방울
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(fxC - s * 0.13, cy + s * 0.09, s * 0.085, s * 0.026, -0.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(fxC - s * 0.2, cy - s * 0.05 + jetBob * 0.7, s * 0.034, 0, Math.PI * 2);
      ctx.arc(fxC + s * 0.21, cy - s * 0.06 - jetBob * 0.7, s * 0.03, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 분출 카운트다운 배지 (10 -> 1)
      const bw = Math.max(15, s * 0.34);
      const bx = x + s - bw - 1.5;
      const by = y + s - bw - 2;
      this.roundRect(ctx, bx, by, bw, bw * 0.9, 4.5);
      ctx.fillStyle = nearReady ? '#ea580c' : '#082f49';
      ctx.fill();
      ctx.strokeStyle = nearReady ? '#fef08a' : '#e0f2fe';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = `900 ${Math.max(8, Math.round(bw * 0.62))}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(remain), bx + bw / 2, by + (bw * 0.9) / 2 + 0.5);

      if (cell.waveTemp) this.drawHourglassTag(ctx, x, y, s);
    }

    drawLightPrisonOverlay(ctx, x, y, s, rad, cell) {
      // ✨ 빛의 감옥 (샤인베리 정원): 블록을 감싸 터치를 막고 1회 파괴 무효화하는 성스러운 황금 창살 감옥
      const cx = x + s / 2;
      const cy = y + s / 2;
      const t = this.time || 0;

      ctx.save();
      // 1) 은은한 황금빛 마법 결계 베일 (안쪽 블록 색/아이콘이 잘 보이도록 투명도 조절)
      this.roundRect(ctx, x + 0.5, y + 0.5, s - 1, s - 2.5, rad);
      const veil = ctx.createRadialGradient(cx, cy, s * 0.1, cx, cy, s * 0.65);
      veil.addColorStop(0, 'rgba(255, 251, 235, 0.08)');
      veil.addColorStop(0.68, 'rgba(253, 224, 71, 0.2)');
      veil.addColorStop(1, 'rgba(217, 119, 6, 0.38)');
      ctx.fillStyle = veil;
      ctx.fill();

      // 2) 입체 황금 세로 창살 3줄 (진한 브론즈 외곽선 + 3D 금빛 원통 + 백색 광택)
      const barW = Math.max(2.3, s * 0.068);
      for (const f of [0.24, 0.5, 0.76]) {
        const bx = x + s * f - barW / 2;
        const by = y + s * 0.1;
        const bh = s * 0.78;
        this.roundRect(ctx, bx, by, barW, bh, barW * 0.45);
        const bgBar = ctx.createLinearGradient(bx, 0, bx + barW, 0);
        bgBar.addColorStop(0, '#fef9c3');
        bgBar.addColorStop(0.45, '#facc15');
        bgBar.addColorStop(1, '#b45309');
        ctx.fillStyle = bgBar;
        ctx.fill();
        ctx.strokeStyle = '#78350f';
        ctx.lineWidth = 1.05;
        ctx.stroke();
      }

      // 3) 상·하단 장식 황금 가로 빗장 + 리벳
      const railH = Math.max(3.0, s * 0.082);
      for (const ry of [y + s * 0.13, y + s * 0.77]) {
        this.roundRect(ctx, x + s * 0.08, ry, s * 0.84, railH, railH * 0.45);
        const rg = ctx.createLinearGradient(0, ry, 0, ry + railH);
        rg.addColorStop(0, '#fef9c3');
        rg.addColorStop(0.5, '#f59e0b');
        rg.addColorStop(1, '#92400e');
        ctx.fillStyle = rg;
        ctx.fill();
        ctx.strokeStyle = '#78350f';
        ctx.lineWidth = 1.1;
        ctx.stroke();

        // 빗장 위 작은 빛 리벳 3개
        ctx.fillStyle = '#fffbeb';
        for (const f of [0.24, 0.5, 0.76]) {
          ctx.beginPath();
          ctx.arc(x + s * f, ry + railH * 0.5, Math.max(0.95, s * 0.023), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 4) 이중 황금 외곽 프레임 (노랑 빛 블록 위에서도 또렷하게 구별)
      this.roundRect(ctx, x + 0.8, y + 0.8, s - 1.6, s - 3, rad);
      ctx.strokeStyle = '#78350f';
      ctx.lineWidth = 3.1;
      ctx.stroke();
      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = 1.65;
      ctx.stroke();

      // 5) 중앙 마름모 황금 봉인 메달 + 빛나는 4각 성흔
      const pulse = 1 + Math.sin(t * 6) * 0.08;
      const sealR = s * 0.17 * pulse;
      ctx.shadowColor = '#fde047';
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.moveTo(cx, cy - sealR);
      ctx.lineTo(cx + sealR * 0.86, cy);
      ctx.lineTo(cx, cy + sealR);
      ctx.lineTo(cx - sealR * 0.86, cy);
      ctx.closePath();
      const sg = ctx.createRadialGradient(cx, cy - sealR * 0.25, 1, cx, cy, sealR);
      sg.addColorStop(0, '#ffffff');
      sg.addColorStop(0.5, '#fde047');
      sg.addColorStop(1, '#d97706');
      ctx.fillStyle = sg;
      ctx.fill();
      ctx.strokeStyle = '#78350f';
      ctx.lineWidth = 1.35;
      ctx.stroke();

      this.drawStar(ctx, cx, cy, 4, sealR * 0.64, sealR * 0.22, '#ffffff');
      ctx.restore();

      if (cell.lightPrisonTemp) this.drawHourglassTag(ctx, x, y, s);
    }

    drawHardIceBlock(ctx, x, y, s, rad, cell) {
      // 🧊 단단한 얼음 (요거트 설산): 2회 타격으로 파괴되는 입체 빙정 블록
      const hp = cell?.hp ?? 2;
      const cracked = hp <= 1;
      const cx = x + s / 2;
      const cy = y + s / 2;

      // 1) 깊은 빙하 하단 두께 & 본체 그라데이션
      this.roundRect(ctx, x, y + 2.5, s, s, rad * 0.85);
      ctx.fillStyle = cracked ? '#0c4a6e' : '#075985';
      ctx.fill();

      ctx.save();
      this.roundRect(ctx, x, y, s, s - 2, rad * 0.85);
      ctx.clip();

      const grad = ctx.createLinearGradient(x, y, x + s, y + s);
      if (cracked) {
        grad.addColorStop(0, '#e0f2fe');
        grad.addColorStop(0.42, '#7dd3fc');
        grad.addColorStop(0.82, '#0284c7');
        grad.addColorStop(1, '#075985');
      } else {
        grad.addColorStop(0, '#f8fafc');
        grad.addColorStop(0.28, '#bae6fd');
        grad.addColorStop(0.68, '#38bdf8');
        grad.addColorStop(1, '#0284c7');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, s, s);

      // 2) 다면체 프리즘 빙정 컷(사선 빛 반사면 + 내부 냉기 코어)
      ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + s * 0.72, y);
      ctx.lineTo(x + s * 0.34, y + s * 0.42);
      ctx.lineTo(x, y + s * 0.56);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = 'rgba(224, 242, 254, 0.28)';
      ctx.beginPath();
      ctx.moveTo(x + s * 0.86, y + s * 0.08);
      ctx.lineTo(x + s, y + s * 0.34);
      ctx.lineTo(x + s * 0.46, y + s);
      ctx.lineTo(x + s * 0.22, y + s);
      ctx.closePath();
      ctx.fill();

      // 어두운 우하단 크리스탈 음영면
      ctx.fillStyle = 'rgba(7, 89, 133, 0.28)';
      ctx.beginPath();
      ctx.moveTo(x + s, y + s * 0.48);
      ctx.lineTo(x + s, y + s);
      ctx.lineTo(x + s * 0.42, y + s);
      ctx.closePath();
      ctx.fill();

      // 내부 베벨 빙정 테두리
      this.roundRect(ctx, x + s * 0.1, y + s * 0.1, s * 0.8, s * 0.78, rad * 0.55);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.52)';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // 3) 6각 눈꽃 결정 문양 (금 간 상태에선 희미하게 비쳐 같은 블록의 파손 상태임을 표현)
      ctx.save();
      ctx.translate(cx, cy - s * 0.01);
      if (cracked) ctx.globalAlpha = 0.42;
      const arm = s * 0.26;
      ctx.lineCap = 'round';
      for (let pass = 0; pass < 2; pass++) {
        ctx.strokeStyle = pass === 0 ? 'rgba(12, 74, 110, 0.45)' : '#ffffff';
        ctx.lineWidth = pass === 0 ? Math.max(3.0, s * 0.085) : Math.max(1.5, s * 0.045);
        for (let i = 0; i < 6; i++) {
          const ang = (i * Math.PI) / 3 - Math.PI / 2;
          const ex = Math.cos(ang) * arm;
          const ey = Math.sin(ang) * arm;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.lineTo(ex, ey);
          const bx1 = Math.cos(ang) * (arm * 0.62);
          const by1 = Math.sin(ang) * (arm * 0.62);
          const twig = arm * 0.34;
          ctx.moveTo(bx1 + Math.cos(ang + 0.72) * twig, by1 + Math.sin(ang + 0.72) * twig);
          ctx.lineTo(bx1, by1);
          ctx.lineTo(bx1 + Math.cos(ang - 0.72) * twig, by1 + Math.sin(ang - 0.72) * twig);
          ctx.stroke();
        }
      }
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.065, 0, Math.PI * 2);
      ctx.fillStyle = '#e0f2fe';
      ctx.fill();
      ctx.strokeStyle = '#0284c7';
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.restore();

      if (cracked) {
        // 금 간 얼음: 3D 이중 균열 (밝은 얼음 단면 + 짙은 남색 균열선)
        const drawCrackPaths = () => {
          ctx.beginPath();
          ctx.moveTo(x + s * 0.18, y + s * 0.12);
          ctx.lineTo(cx - s * 0.04, cy - s * 0.06);
          ctx.lineTo(cx + s * 0.14, cy + s * 0.04);
          ctx.lineTo(cx - s * 0.08, cy + s * 0.22);
          ctx.lineTo(x + s * 0.62, y + s * 0.88);
          ctx.moveTo(cx - s * 0.04, cy - s * 0.06);
          ctx.lineTo(x + s * 0.8, y + s * 0.28);
          ctx.moveTo(cx + s * 0.14, cy + s * 0.04);
          ctx.lineTo(x + s * 0.84, y + s * 0.62);
          ctx.moveTo(cx - s * 0.08, cy + s * 0.22);
          ctx.lineTo(x + s * 0.15, y + s * 0.74);
        };
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.save();
        ctx.translate(1.1, 1.1);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
        ctx.lineWidth = 2.6;
        drawCrackPaths();
        ctx.stroke();
        ctx.restore();

        ctx.strokeStyle = '#0c4a6e';
        ctx.lineWidth = 2.0;
        drawCrackPaths();
        ctx.stroke();

        // 충격 중심점 성에 링
        ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
        ctx.beginPath();
        ctx.arc(cx - s * 0.03, cy - s * 0.05, s * 0.06, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // 좌상단 반짝이 다이아
        this.drawStar(ctx, x + s * 0.22, y + s * 0.22, 4, s * 0.1, s * 0.035, '#ffffff');
      }
      ctx.restore();

      // 외곽 크리스탈 테두리 (진한 빙하 윤곽 + 밝은 서리 림)
      this.roundRect(ctx, x + 0.8, y + 0.8, s - 1.6, s - 3.2, rad * 0.84);
      ctx.strokeStyle = cracked ? '#bae6fd' : '#ffffff';
      ctx.lineWidth = 1.9;
      ctx.stroke();

      // 내구도 배지 (2 -> 1)
      ctx.save();
      const bw = Math.max(13, s * 0.3);
      const bx = x + s - bw - 1.5;
      const by = y + s - bw - 2;
      this.roundRect(ctx, bx, by, bw, bw, 4.5);
      ctx.fillStyle = cracked ? '#dc2626' : '#0369a1';
      ctx.fill();
      ctx.strokeStyle = '#e0f2fe';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = `900 ${Math.max(8, Math.round(bw * 0.72))}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(hp), bx + bw / 2, by + bw / 2 + 0.5);
      ctx.restore();

      if (cell?.waveTemp) this.drawHourglassTag(ctx, x, y, s);
    }

    drawHoneyPot(ctx, x, y, s, rad, cell) {
      // 🍯 꿀통 (W.71~80): 주변 블록이 터질 때마다 무작위 3곳에 꿀을 뿌리는 도우미 기믹
      const cx = x + s / 2;
      const cy = y + s / 2;

      // 따뜻한 황금빛 배경 타일
      this.roundRect(ctx, x, y + 2.5, s, s, rad);
      ctx.fillStyle = '#78350f';
      ctx.fill();

      this.roundRect(ctx, x, y, s, s - 2, rad);
      const bg = ctx.createLinearGradient(x, y, x, y + s);
      bg.addColorStop(0, '#fef08a');
      bg.addColorStop(0.45, '#f59e0b');
      bg.addColorStop(1, '#92400e');
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.strokeStyle = '#fffbeb';
      ctx.lineWidth = 2;
      ctx.stroke();

      // 항아리 본체
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(cx, cy + s * 0.08, s * 0.32, s * 0.28, 0, 0, Math.PI * 2);
      const jarGrad = ctx.createRadialGradient(cx - s * 0.08, cy, 2, cx, cy + s * 0.08, s * 0.34);
      jarGrad.addColorStop(0, '#fde68a');
      jarGrad.addColorStop(0.55, '#d97706');
      jarGrad.addColorStop(1, '#7c2d12');
      ctx.fillStyle = jarGrad;
      ctx.fill();
      ctx.strokeStyle = '#451a03';
      ctx.lineWidth = 2;
      ctx.stroke();

      // 항아리 입구 & 넘치는 꿀 방울
      this.roundRect(ctx, cx - s * 0.24, cy - s * 0.24, s * 0.48, s * 0.14, 4);
      ctx.fillStyle = '#b45309';
      ctx.fill();
      ctx.strokeStyle = '#451a03';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // 황금 꿀 흘러내림
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.22, cy - s * 0.15);
      ctx.quadraticCurveTo(cx - s * 0.12, cy + s * 0.02, cx - s * 0.05, cy - s * 0.07);
      ctx.quadraticCurveTo(cx + s * 0.06, cy + s * 0.08, cx + s * 0.14, cy - s * 0.08);
      ctx.quadraticCurveTo(cx + s * 0.2, cy - s * 0.02, cx + s * 0.22, cy - s * 0.15);
      ctx.closePath();
      ctx.fillStyle = '#fde047';
      ctx.fill();

      // 하이라이트
      ctx.beginPath();
      ctx.ellipse(cx - s * 0.13, cy + s * 0.08, s * 0.06, s * 0.11, -0.25, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.fill();
      ctx.restore();

      if (cell.waveTemp) this.drawHourglassTag(ctx, x, y, s);
    }

    drawHoneyOverlay(ctx, x, y, s, rad) {
      // 🍯 꿀 도포 오버레이 (공격력 +0.2 · 자이언트 베어 타격 트리거)
      ctx.save();
      this.roundRect(ctx, x + 0.5, y + 0.5, s - 1, s - 3, rad);
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 2.6;
      ctx.stroke();

      // 상단 황금 꿀 글레이즈 흘러내림
      ctx.beginPath();
      ctx.moveTo(x + rad * 0.55, y + 1.5);
      ctx.lineTo(x + s - rad * 0.55, y + 1.5);
      ctx.quadraticCurveTo(x + s - 2, y + 2, x + s - 2, y + s * 0.22);
      ctx.quadraticCurveTo(x + s * 0.82, y + s * 0.34, x + s * 0.72, y + s * 0.18);
      ctx.quadraticCurveTo(x + s * 0.55, y + s * 0.42, x + s * 0.42, y + s * 0.2);
      ctx.quadraticCurveTo(x + s * 0.24, y + s * 0.32, x + 2, y + s * 0.22);
      ctx.quadraticCurveTo(x + 2, y + 2, x + rad * 0.55, y + 1.5);
      ctx.closePath();
      const hg = ctx.createLinearGradient(x, y, x, y + s * 0.4);
      hg.addColorStop(0, 'rgba(254, 240, 138, 0.92)');
      hg.addColorStop(1, 'rgba(245, 158, 11, 0.85)');
      ctx.fillStyle = hg;
      ctx.fill();
      ctx.strokeStyle = 'rgba(120, 53, 15, 0.55)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // 우하단 🍯 미니 배지
      ctx.fillStyle = 'rgba(69, 26, 3, 0.82)';
      this.roundRect(ctx, x + s - 15.5, y + s - 13.5, 13.5, 11.5, 4);
      ctx.fill();
      ctx.font = '8.5px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🍯', x + s - 8.7, y + s - 7.5);
      ctx.restore();
    }

    drawBambooBlock(ctx, x, y, s, rad, cell) {
      // 🎋 세로 대나무 (증기의 숲): 맨 아래에서 위로 자라는 도우미 대나무 기둥
      const cx = x + s * 0.5;
      const w = s * 0.66;
      const left = cx - w * 0.5;
      const top = y - s * 0.03;
      const h = s * 1.06;

      // 세로 대나무 원통 본체 (좌→우 입체 그라데이션)
      this.roundRect(ctx, left, top, w, h, rad * 0.42);
      const grad = ctx.createLinearGradient(left, top, left + w, top);
      grad.addColorStop(0, '#86efac');
      grad.addColorStop(0.28, '#22c55e');
      grad.addColorStop(0.75, '#15803d');
      grad.addColorStop(1, '#14532d');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#dcfce7';
      ctx.stroke();

      // 왼쪽 세로 하이라이트 광택
      this.roundRect(ctx, left + w * 0.14, top + s * 0.1, w * 0.2, h - s * 0.2, rad * 0.22);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
      ctx.fill();

      // 가로 마디(관절 띠) — 세로로 쌓일 때 마디가 자연스럽게 구분됨
      const nodeY = y + s * 0.16;
      const nodeH = Math.max(2.2, s * 0.09);
      ctx.fillStyle = '#bbf7d0';
      ctx.fillRect(left - 1.5, nodeY, w + 3, nodeH);
      ctx.fillStyle = '#14532d';
      ctx.fillRect(left - 0.5, nodeY + nodeH, w + 1, Math.max(1.2, s * 0.04));

      // 오른쪽 위로 뻗는 대나무 잎사귀
      ctx.save();
      ctx.translate(left + w + s * 0.04, y + s * 0.34);
      ctx.rotate(-0.62);
      ctx.beginPath();
      ctx.ellipse(0, 0, s * 0.16, s * 0.062, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#bef264';
      ctx.fill();
      ctx.strokeStyle = '#15803d';
      ctx.lineWidth = 0.9;
      ctx.stroke();
      ctx.restore();

      // 왼쪽 아래 작은 잎사귀
      ctx.save();
      ctx.translate(left - s * 0.03, y + s * 0.68);
      ctx.rotate(0.58);
      ctx.beginPath();
      ctx.ellipse(0, 0, s * 0.13, s * 0.052, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#86efac';
      ctx.fill();
      ctx.restore();

      if (cell?.showHourglass) this.drawHourglassTag(ctx, x, y, s);
    }

    drawBambooColIndicators(ctx) {
      const s = this.cellPx;
      for (const c of this.bambooCols) {
        if (c < 0 || c >= GRID_SIZE) continue;
        let height = 0;
        let topRow = GRID_SIZE;
        for (let r = GRID_SIZE - 1; r >= 0; r--) {
          if (this.grid[r]?.[c]?.kind === 'bamboo') {
            height++;
            topRow = r;
          } else {
            break;
          }
        }
        if (height <= 0) continue;
        const cx = this.padPx + (c + 0.5) * s;
        const tipY = this.padPx + Math.max(0.18, topRow) * s;
        const ready = height >= GRID_SIZE;
        const badgeText = ready ? '⚡돌파!' : `${height}/${GRID_SIZE}`;
        ctx.save();
        ctx.font = `900 ${Math.max(9.5, Math.round(s * 0.25))}px "Nunito", "Pretendard", sans-serif`;
        const tw = ctx.measureText(badgeText).width;
        const bw = tw + 10;
        const bh = Math.max(15, Math.round(s * 0.34));
        const bx = Math.max(this.padPx + 2, Math.min(this.padPx + GRID_SIZE * s - bw - 2, cx - bw / 2));
        const by = Math.max(this.padPx + 2, tipY - bh * 0.4);
        this.roundRect(ctx, bx, by, bw, bh, 6);
        ctx.fillStyle = ready ? 'rgba(22, 163, 74, 0.95)' : 'rgba(15, 23, 42, 0.84)';
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = ready ? '#fde047' : '#86efac';
        ctx.stroke();
        ctx.fillStyle = ready ? '#fef08a' : '#dcfce7';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(badgeText, bx + bw / 2, by + bh / 2 + 0.5);
        ctx.restore();
      }
    }

    renderGimmickPreview(canvasEl, gimmickId, opts = {}) {
      if (!canvasEl) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const size = opts.size || 52;
      canvasEl.width = Math.round(size * dpr);
      canvasEl.height = Math.round(size * dpr);
      canvasEl.style.width = `${size}px`;
      canvasEl.style.height = `${size}px`;
      const ctx = canvasEl.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, size, size);
      const pad = 4;
      const s = size - pad * 2;
      const rad = Math.max(7, s * 0.27);
      if (gimmickId === 'grape_bomb') {
        this.drawGrapeBomb(ctx, pad, pad, s, rad, { waveTemp: Boolean(opts.waveTemp) });
      } else if (gimmickId === 'soul') {
        this.drawSoulBlock(ctx, pad, pad, s, rad, { waveTemp: Boolean(opts.waveTemp) });
      } else if (gimmickId === 'mummy') {
        this.drawMummyBlock(ctx, pad, pad, s, rad, { spreadTurns: opts.spreadTurns ?? 2 });
      } else if (gimmickId === 'light_prison') {
        const blk = BLOCKS[opts.color ?? 1] || BLOCKS[1];
        this.roundRect(ctx, pad, pad + 2, s, s, rad);
        ctx.fillStyle = blk.dark;
        ctx.fill();
        this.roundRect(ctx, pad, pad, s, s - 2, rad);
        const bg = ctx.createLinearGradient(pad, pad, pad, pad + s);
        bg.addColorStop(0, blk.light);
        bg.addColorStop(0.3, blk.fill);
        bg.addColorStop(1, blk.dark);
        ctx.fillStyle = bg;
        ctx.fill();
        this.drawClearIcon(ctx, pad + s / 2, pad + s / 2 + 0.5, s * 0.3, blk.shape, blk.dark);
        this.drawLightPrisonOverlay(ctx, pad, pad, s, rad, { lightPrisonTemp: Boolean(opts.waveTemp) });
      } else if (gimmickId === 'dynamite') {
        this.drawDynamiteBlock(ctx, pad, pad, s, rad, { waveTemp: Boolean(opts.waveTemp), fuse: opts.fuse != null ? opts.fuse : DYNAMITE_FUSE_MAX });
      } else if (gimmickId === 'soda_fountain') {
        this.drawSodaFountain(ctx, pad, pad, s, rad, { waveTemp: opts.waveTemp !== false, sodaRemain: opts.sodaRemain != null ? opts.sodaRemain : SODA_FOUNTAIN_CHARGE_MAX });
      } else if (gimmickId === 'hard_ice') {
        this.drawHardIceBlock(ctx, pad, pad, s, rad, { hp: opts.hp ?? 2, waveTemp: Boolean(opts.waveTemp) });
      } else if (gimmickId === 'honey_pot') {
        if (opts.honeyBlock) {
          const blk = BLOCKS[opts.color ?? 0] || BLOCKS[0];
          this.roundRect(ctx, pad, pad + 2, s, s, rad);
          ctx.fillStyle = blk.dark;
          ctx.fill();
          this.roundRect(ctx, pad, pad, s, s - 2, rad);
          const bg = ctx.createLinearGradient(pad, pad, pad, pad + s);
          bg.addColorStop(0, blk.light);
          bg.addColorStop(0.3, blk.fill);
          bg.addColorStop(1, blk.dark);
          ctx.fillStyle = bg;
          ctx.fill();
          this.drawClearIcon(ctx, pad + s / 2, pad + s / 2 + 0.5, s * 0.3, blk.shape, blk.dark);
          this.drawHoneyOverlay(ctx, pad, pad, s, rad);
        } else {
          this.drawHoneyPot(ctx, pad, pad, s, rad, { waveTemp: Boolean(opts.waveTemp) });
        }
      } else if (gimmickId === 'bamboo') {
        this.drawBambooBlock(ctx, pad, pad, s, rad, { waveTemp: true, showHourglass: opts.waveTemp !== false });
      } else if (gimmickId === 'ghost_lamp') {
        this.drawGhostLamp(ctx, pad, pad, s, rad, { waveTemp: opts.waveTemp !== false, lampLit: Boolean(opts.lampLit) });
      } else if (gimmickId === 'rockfall') {
        this.drawRockfallBlock(ctx, pad, pad, s, rad, { hp: opts.hp ?? 2, waveTemp: opts.waveTemp !== false });
      }
      ctx.restore();
    }

    drawRockfallBlock(ctx, x, y, s, rad, cell) {
      const cracked = (cell.hp || 2) <= 1;
      const cx = x + s / 2;
      const cy = y + s / 2;
      this.roundRect(ctx, x, y + 2.5, s, s, rad);
      ctx.fillStyle = '#451a03';
      ctx.fill();

      this.roundRect(ctx, x, y, s, s - 2, rad);
      const grad = ctx.createLinearGradient(x, y, x, y + s);
      if (cracked) {
        grad.addColorStop(0, '#d6d3d1');
        grad.addColorStop(0.45, '#b45309');
        grad.addColorStop(1, '#57534e');
      } else {
        grad.addColorStop(0, '#a8a29e');
        grad.addColorStop(0.5, '#78716c');
        grad.addColorStop(1, '#44403c');
      }
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = cracked ? 'rgba(253, 224, 71, 0.95)' : 'rgba(214, 211, 209, 0.78)';
      ctx.lineWidth = cracked ? 2.1 : 1.6;
      ctx.stroke();

      // Boulder polygon facet
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.28, cy - s * 0.18);
      ctx.lineTo(cx - s * 0.06, cy - s * 0.30);
      ctx.lineTo(cx + s * 0.26, cy - s * 0.20);
      ctx.lineTo(cx + s * 0.32, cy + s * 0.08);
      ctx.lineTo(cx + s * 0.12, cy + s * 0.28);
      ctx.lineTo(cx - s * 0.24, cy + s * 0.24);
      ctx.lineTo(cx - s * 0.32, cy + s * 0.02);
      ctx.closePath();
      ctx.fillStyle = cracked ? '#92400e' : '#57534e';
      ctx.fill();
      ctx.strokeStyle = cracked ? '#fde047' : '#d6d3d1';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      if (cracked) {
        // Glowing amber cracks + downward fall chevron
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx - s * 0.16, cy - s * 0.22);
        ctx.lineTo(cx - s * 0.02, cy - s * 0.02);
        ctx.lineTo(cx + s * 0.18, cy - s * 0.10);
        ctx.moveTo(cx - s * 0.02, cy - s * 0.02);
        ctx.lineTo(cx - s * 0.14, cy + s * 0.18);
        ctx.moveTo(cx + s * 0.02, cy + s * 0.04);
        ctx.lineTo(cx + s * 0.16, cy + s * 0.20);
        ctx.stroke();
      } else {
        // Subtle rock highlight
        ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
        ctx.beginPath();
        ctx.moveTo(cx - s * 0.18, cy - s * 0.14);
        ctx.lineTo(cx - s * 0.04, cy - s * 0.24);
        ctx.lineTo(cx + s * 0.14, cy - s * 0.16);
        ctx.lineTo(cx - s * 0.06, cy - s * 0.08);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      if (cell.waveTemp) {
        this.drawHourglassTag(ctx, x, y, s);
      }
    }

    drawGhostLamp(ctx, x, y, s, rad, cell) {
      // 🏮 유령 램프 (고스트 포레스트): 꺼진 고딕 등불(남보라) -> 점등 시 따스한 황금 등불
      const lit = Boolean(cell.lampLit);
      const cx = x + s / 2;
      const cy = y + s / 2;
      const t = this.time || 0;

      // 1) 타일 배경 (꺼짐: 심야 유령숲 남보라 / 켜짐: 온기 넘치는 황금빛 후광)
      ctx.save();
      ctx.shadowColor = lit ? '#fbbf24' : '#6366f1';
      ctx.shadowBlur = lit ? 11 : 8;
      this.roundRect(ctx, x, y + 2.4, s, s, rad);
      ctx.fillStyle = lit ? '#78350f' : '#131136';
      ctx.fill();

      this.roundRect(ctx, x, y, s, s - 2, rad);
      const bg = ctx.createLinearGradient(x, y, x, y + s);
      if (lit) {
        bg.addColorStop(0, '#fef08a');
        bg.addColorStop(0.45, '#f59e0b');
        bg.addColorStop(1, '#9a3412');
      } else {
        bg.addColorStop(0, '#3730a3');
        bg.addColorStop(0.55, '#1e1b4b');
        bg.addColorStop(1, '#0f172a');
      }
      ctx.fillStyle = bg;
      ctx.fill();

      // 배경 후광 (점등 시 빛 번짐 / 꺼짐 시 유령 안개)
      const aura = ctx.createRadialGradient(cx, cy + s * 0.04, s * 0.04, cx, cy + s * 0.04, s * 0.52);
      if (lit) {
        aura.addColorStop(0, 'rgba(255, 251, 235, 0.72)');
        aura.addColorStop(0.55, 'rgba(253, 224, 71, 0.34)');
        aura.addColorStop(1, 'rgba(245, 158, 11, 0)');
      } else {
        aura.addColorStop(0, 'rgba(129, 140, 248, 0.28)');
        aura.addColorStop(1, 'rgba(30, 27, 75, 0)');
      }
      ctx.fillStyle = aura;
      ctx.fill();

      ctx.strokeStyle = lit ? '#fef9c3' : '#818cf8';
      ctx.lineWidth = 1.9;
      ctx.stroke();
      ctx.restore();

      // 2) 고딕 랜턴 실루엣 (상단 고리 + 곡선 지붕 갓 + 사다리꼴 유리창 + 하단 받침)
      ctx.save();
      const topW = s * 0.44;
      const botW = s * 0.34;
      const glassTop = cy - s * 0.14;
      const glassBot = cy + s * 0.25;
      const outlineCol = lit ? '#451a03' : '#090d1e';
      const metalLight = lit ? '#b45309' : '#64748b';
      const metalDark = lit ? '#5c2407' : '#1e293b';

      // 상단 매달기 고리
      ctx.strokeStyle = outlineCol;
      ctx.lineWidth = Math.max(3.2, s * 0.085);
      ctx.beginPath();
      ctx.arc(cx, glassTop - s * 0.17, s * 0.068, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = lit ? '#fde68a' : '#cbd5e1';
      ctx.lineWidth = Math.max(1.5, s * 0.04);
      ctx.stroke();

      // 사다리꼴 유리 본체 (위쪽이 넓고 아래가 좁은 전통 랜턴 형태)
      ctx.beginPath();
      ctx.moveTo(cx - topW * 0.5, glassTop);
      ctx.lineTo(cx + topW * 0.5, glassTop);
      ctx.lineTo(cx + botW * 0.5, glassBot);
      ctx.lineTo(cx - botW * 0.5, glassBot);
      ctx.closePath();

      const glassGrad = ctx.createRadialGradient(cx, cy + s * 0.05, s * 0.02, cx, cy + s * 0.06, s * 0.3);
      if (lit) {
        glassGrad.addColorStop(0, '#ffffff');
        glassGrad.addColorStop(0.45, '#fef08a');
        glassGrad.addColorStop(1, '#fb923c');
      } else {
        glassGrad.addColorStop(0, '#334155');
        glassGrad.addColorStop(0.65, '#1e293b');
        glassGrad.addColorStop(1, '#0f172a');
      }
      ctx.fillStyle = glassGrad;
      ctx.fill();

      // 유리 내부 콘텐츠 (클립)
      ctx.save();
      ctx.clip();
      if (lit) {
        // 일렁이는 2중 랜턴 불꽃 + 코어 광채
        const flickX = Math.sin(t * 11) * s * 0.015;
        const flickH = Math.cos(t * 14) * s * 0.018;
        ctx.fillStyle = '#f97316';
        ctx.beginPath();
        ctx.moveTo(cx + flickX, glassTop + s * 0.05 + flickH);
        ctx.bezierCurveTo(cx + s * 0.14, cy + s * 0.04, cx + s * 0.11, glassBot - s * 0.03, cx, glassBot - s * 0.02);
        ctx.bezierCurveTo(cx - s * 0.11, glassBot - s * 0.03, cx - s * 0.14, cy + s * 0.04, cx + flickX, glassTop + s * 0.05 + flickH);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = '#fffbeb';
        ctx.beginPath();
        ctx.moveTo(cx + flickX * 0.6, cy - s * 0.02 + flickH * 0.5);
        ctx.quadraticCurveTo(cx + s * 0.065, cy + s * 0.08, cx, glassBot - s * 0.04);
        ctx.quadraticCurveTo(cx - s * 0.065, cy + s * 0.08, cx + flickX * 0.6, cy - s * 0.02 + flickH * 0.5);
        ctx.closePath();
        ctx.fill();
      } else {
        // 꺼진 초 본체 + 가는 심지 + 희미한 보랏빛 연기/불씨
        ctx.fillStyle = '#475569';
        this.roundRect(ctx, cx - s * 0.055, glassBot - s * 0.13, s * 0.11, s * 0.13, 2);
        ctx.fill();
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(cx, glassBot - s * 0.13);
        ctx.lineTo(cx, glassBot - s * 0.19);
        ctx.stroke();

        // 어두운 유리 대각 반사광
        ctx.fillStyle = 'rgba(148, 163, 184, 0.22)';
        ctx.beginPath();
        ctx.moveTo(cx - topW * 0.38, glassTop);
        ctx.lineTo(cx - topW * 0.12, glassTop);
        ctx.lineTo(cx - botW * 0.34, glassBot);
        ctx.lineTo(cx - botW * 0.5, glassBot);
        ctx.closePath();
        ctx.fill();

        // 꺼짐 상태 희미한 유령 불씨 + 은은한 남보라 후광
        const wispY = glassBot - s * 0.21;
        const wispHalo = ctx.createRadialGradient(cx, wispY, 0.5, cx, wispY, s * 0.13);
        wispHalo.addColorStop(0, 'rgba(199, 210, 254, 0.95)');
        wispHalo.addColorStop(0.5, 'rgba(129, 140, 248, 0.45)');
        wispHalo.addColorStop(1, 'rgba(99, 102, 241, 0)');
        ctx.fillStyle = wispHalo;
        ctx.beginPath();
        ctx.arc(cx, wispY, s * 0.13, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#c7d2fe';
        ctx.beginPath();
        ctx.arc(cx, wispY, s * 0.038, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // 유리 외곽 단철 프레임 + 중앙 세로 창살 2줄
      ctx.strokeStyle = outlineCol;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(cx - topW * 0.5, glassTop);
      ctx.lineTo(cx + topW * 0.5, glassTop);
      ctx.lineTo(cx + botW * 0.5, glassBot);
      ctx.lineTo(cx - botW * 0.5, glassBot);
      ctx.closePath();
      ctx.stroke();

      ctx.strokeStyle = lit ? 'rgba(120, 53, 15, 0.72)' : 'rgba(15, 23, 42, 0.85)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(cx - topW * 0.18, glassTop);
      ctx.lineTo(cx - botW * 0.18, glassBot);
      ctx.moveTo(cx + topW * 0.18, glassTop);
      ctx.lineTo(cx + botW * 0.18, glassBot);
      ctx.stroke();

      // 곡선형 고딕 지붕 갓 (위로 뾰족하게 모이는 처마 형태)
      const roofGrad = ctx.createLinearGradient(cx - topW * 0.65, glassTop - s * 0.16, cx + topW * 0.65, glassTop);
      roofGrad.addColorStop(0, metalLight);
      roofGrad.addColorStop(0.55, metalDark);
      roofGrad.addColorStop(1, outlineCol);
      ctx.beginPath();
      ctx.moveTo(cx, glassTop - s * 0.15);
      ctx.quadraticCurveTo(cx + topW * 0.42, glassTop - s * 0.1, cx + topW * 0.68, glassTop + s * 0.01);
      ctx.lineTo(cx - topW * 0.68, glassTop + s * 0.01);
      ctx.quadraticCurveTo(cx - topW * 0.42, glassTop - s * 0.1, cx, glassTop - s * 0.15);
      ctx.closePath();
      ctx.fillStyle = roofGrad;
      ctx.fill();
      ctx.strokeStyle = outlineCol;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // 지붕 광택 엣지
      ctx.strokeStyle = lit ? 'rgba(254, 240, 138, 0.75)' : 'rgba(148, 163, 184, 0.5)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(cx - topW * 0.48, glassTop - s * 0.02);
      ctx.quadraticCurveTo(cx - topW * 0.18, glassTop - s * 0.09, cx - s * 0.02, glassTop - s * 0.12);
      ctx.stroke();

      // 하단 단철 받침대
      const baseW = botW * 1.32;
      const baseH = s * 0.105;
      this.roundRect(ctx, cx - baseW / 2, glassBot - s * 0.01, baseW, baseH, 3);
      ctx.fillStyle = roofGrad;
      ctx.fill();
      ctx.strokeStyle = outlineCol;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // 점등 시 랜턴 주변 반짝이 불똥 2개
      if (lit) {
        const sp1 = s * (0.07 + 0.02 * Math.sin(t * 9));
        this.drawStar(ctx, cx - s * 0.3, cy - s * 0.08, 4, sp1, sp1 * 0.36, '#fffbeb');
        this.drawStar(ctx, cx + s * 0.31, cy + s * 0.06, 4, sp1 * 0.85, sp1 * 0.32, '#fef08a');
      }
      ctx.restore();

      if (cell.waveTemp) this.drawHourglassTag(ctx, x, y, s);
    }

    drawBooster(ctx, x, y, s, rad, cell) {
      const cx = x + s / 2, cy = y + s / 2;
      if (cell.booster === 'rainbow') {
        let grad;
        if (typeof ctx.createConicGradient === 'function') {
          grad = ctx.createConicGradient(this.time * 2.5, cx, cy);
          grad.addColorStop(0, '#ff4757'); grad.addColorStop(0.2, '#ffc312'); grad.addColorStop(0.4, '#26c963');
          grad.addColorStop(0.6, '#258fff'); grad.addColorStop(0.8, '#9b4dff'); grad.addColorStop(1, '#ff4757');
        } else {
          grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, s * 0.47);
          grad.addColorStop(0, '#fff28c'); grad.addColorStop(0.5, '#ff4757'); grad.addColorStop(1, '#9b4dff');
        }
        ctx.beginPath(); ctx.arc(cx, cy, s * 0.46, 0, Math.PI * 2); ctx.fillStyle = grad; ctx.fill();
        ctx.lineWidth = 2.6; ctx.strokeStyle = '#ffffff'; ctx.stroke();
        this.drawStar(ctx, cx, cy, 4, s * 0.25, s * 0.1, '#ffffff');
        return;
      }
      if (cell.booster === 'bomb') {
        ctx.beginPath(); ctx.arc(cx, cy + 1, s * 0.44, 0, Math.PI * 2);
        const bg = ctx.createRadialGradient(cx - s * 0.12, cy - s * 0.12, 2, cx, cy, s * 0.46);
        bg.addColorStop(0, '#6c5ce7'); bg.addColorStop(0.55, '#2d1e4a'); bg.addColorStop(1, '#160d29');
        ctx.fillStyle = bg; ctx.fill(); ctx.lineWidth = 2.2; ctx.strokeStyle = '#ffc312'; ctx.stroke();
        this.drawStar(ctx, cx, cy + 1, 6, s * 0.22, s * 0.11, '#ff6b81');
        return;
      }
      const horiz = cell.booster === 'rocket_h';
      const blk = BLOCKS[cell.color] || BLOCKS[2];
      this.roundRect(ctx, x, y, s, s, rad);
      const grad = ctx.createLinearGradient(x, y, x + s, y + s);
      grad.addColorStop(0, '#ffffff'); grad.addColorStop(0.3, blk.light); grad.addColorStop(1, blk.dark);
      ctx.fillStyle = grad; ctx.fill(); ctx.lineWidth = 2.2; ctx.strokeStyle = '#fff28c'; ctx.stroke();
      ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#4a210c'; ctx.lineWidth = 1.5;
      if (horiz) {
        this.drawTri(ctx, cx - s * 0.36, cy, cx - s * 0.08, cy - s * 0.19, cx - s * 0.08, cy + s * 0.19);
        this.drawTri(ctx, cx + s * 0.36, cy, cx + s * 0.08, cy - s * 0.19, cx + s * 0.08, cy + s * 0.19);
      } else {
        this.drawTri(ctx, cx, cy - s * 0.36, cx - s * 0.19, cy - s * 0.08, cx + s * 0.19, cy - s * 0.08);
        this.drawTri(ctx, cx, cy + s * 0.36, cx - s * 0.19, cy + s * 0.08, cx + s * 0.19, cy + s * 0.08);
      }
    }

    drawHintBadge(ctx, bx, by, badge) {
      ctx.save();
      ctx.beginPath(); ctx.arc(bx, by, 7.5, 0, Math.PI * 2);
      ctx.fillStyle = badge === 'rainbow' ? '#9b4dff' : badge === 'bomb' ? '#ff4757' : '#0ea5e9';
      ctx.fill(); ctx.lineWidth = 1.6; ctx.strokeStyle = '#fff28c'; ctx.stroke();
      ctx.fillStyle = '#ffffff'; ctx.font = 'bold 9px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(badge === 'rainbow' ? '★' : badge === 'bomb' ? '●' : '↔', bx, by + 0.5);
      ctx.restore();
    }

    drawStar(ctx, cx, cy, spikes, oR, iR, color) {
      let rot = (Math.PI / 2) * 3;
      const step = Math.PI / spikes;
      ctx.beginPath(); ctx.moveTo(cx, cy - oR);
      for (let i = 0; i < spikes; i++) {
        ctx.lineTo(cx + Math.cos(rot) * oR, cy + Math.sin(rot) * oR); rot += step;
        ctx.lineTo(cx + Math.cos(rot) * iR, cy + Math.sin(rot) * iR); rot += step;
      }
      ctx.closePath(); ctx.fillStyle = color; ctx.fill();
    }

    drawTri(ctx, x1, y1, x2, y2, x3, y3) {
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.closePath(); ctx.fill(); ctx.stroke();
    }

    roundRect(ctx, x, y, w, h, r) {
      const rr = Math.min(r, w / 2, h / 2);
      ctx.beginPath();
      ctx.moveTo(x + rr, y);
      ctx.arcTo(x + w, y, x + w, y + h, rr);
      ctx.arcTo(x + w, y + h, x, y + h, rr);
      ctx.arcTo(x, y + h, x, y, rr);
      ctx.arcTo(x, y, x + w, y, rr);
      ctx.closePath();
    }
  }

  // =========================================================================
  // 6. Chili Desert Theme + Region Picker + Hero HP Bar + Skill Block Footer
  // =========================================================================

  let uiInitialized = false;
  let game = null;
  let pendingNextClearTarget = null;
  let fxEngine = null;
  let saveData = null;
  let sound = null;
  let isOpen = false;
  let fitBoardFn = null;
  let scheduleFitFn = null;
  let resizeObs = null;
  let onKeyDownFn = null;
  const registeredUiIds = [];
  let replyStatus = 'idle'; // 'idle' | 'generating' | 'streaming' | 'arrived'
  let replyCharName = null;
  let replyLastTicket = null;
  let lastTicketAwardAt = 0;
  let lastAwardedSig = '';
  let chatPollTimer = null;
  let chatBaseline = null;
  let inputScriptHandler = null;
  let outputScriptHandler = null;
  let coachStep = 0; // 0 = off, 1 = tap blocks, 2 = target/booster/skill, 3 = reply alert & tickets
  let coachWelcomeTicket = null;

  function injectStyles() {
    if (document.getElementById('mp-styles')) return;
    const style = document.createElement('style');
    style.id = 'mp-styles';
    style.textContent = `
      * { box-sizing: border-box; user-select: none; -webkit-tap-highlight-color: transparent; }
      html, body {
        margin: 0; padding: 0; width: 100%; height: 100%;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans KR", sans-serif;
        background: transparent; color: #fffaf0; overflow: hidden;
      }
      .mp-backdrop {
        position: fixed; inset: 0;
        background: radial-gradient(circle at 50% 18%, rgba(44, 72, 128, 0.88), rgba(18, 22, 46, 0.94));
        backdrop-filter: blur(8px);
        display: flex; align-items: center; justify-content: center;
        padding: 10px;
      }
      .mp-shell {
        width: 100%; max-width: 448px; max-height: 100%;
        background: linear-gradient(180deg, #324f9c 0%, #243866 48%, #202848 100%);
        border: 3px solid #f5b942;
        border-radius: 24px;
        box-shadow: 0 24px 60px rgba(0,0,0,0.62), inset 0 2px 0 rgba(255,244,196,0.4);
        display: flex; flex-direction: column; overflow: hidden;
        position: relative;
      }
      #mp-fx-canvas {
        position: absolute; inset: 0; z-index: 21;
        pointer-events: none;
      }
      .mp-header {
        display: flex; align-items: center; justify-content: space-between;
        padding: 8px 12px;
        background: linear-gradient(180deg, #3d5bb5 0%, #2b428a 100%);
        border-bottom: 2px solid rgba(245, 185, 66, 0.45);
        gap: 6px;
      }
      .mp-title { font-size: 12.5px; font-weight: 900; color: #ffe78a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-shadow: 0 1px 2px rgba(42,14,8,0.8); }
      .mp-sub { font-size: 9.5px; color: #cfe2ff; margin-top: 1px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .mp-head-btns { display: flex; gap: 3px; flex-shrink: 0; }
      .mp-head-btns .mp-btn { padding: 4px 6px; font-size: 10px; white-space: nowrap; }
      .mp-btn {
        border: 1.5px solid rgba(255, 224, 130, 0.48);
        background: rgba(255,255,255,0.12);
        color: #fffaf0; border-radius: 10px; padding: 4px 8px;
        font-size: 11px; font-weight: 800; cursor: pointer;
      }
      .mp-btn:hover { background: rgba(255,255,255,0.22); }
      .mp-btn:active { transform: scale(0.95); }
      .mp-btn-gold {
        background: linear-gradient(180deg, #ffd859 0%, #f09c1a 100%);
        color: #421c07; border-color: #fff3b0;
        box-shadow: 0 2px 0 #a35a08;
      }

      /* Hero HP + Board Seal Status Bar */
      .mp-hero-bar {
        display: flex; align-items: center; gap: 8px;
        padding: 6px 12px; background: rgba(15, 22, 54, 0.46);
        border-bottom: 1px solid rgba(255,216,156,0.16);
        font-size: 11px;
        transition: background 0.18s ease;
      }
      .mp-hero-bar.flash-hit { background: rgba(230, 42, 42, 0.45); }
      .mp-hero-bar.flash-heal { background: rgba(46, 204, 113, 0.32); }
      .mp-hero-bar.flash-shield { background: rgba(56, 189, 248, 0.38); }
      .mp-exp-row { display: flex; align-items: center; gap: 6px; }
      .mp-exp-label { font-size: 9.5px; font-weight: 900; color: #fde68a; min-width: 78px; font-variant-numeric: tabular-nums; }
      .mp-exp-track { flex: 1; height: 6px; border-radius: 999px; background: rgba(0,0,0,0.48); overflow: hidden; border: 1px solid rgba(253,224,71,0.22); }
      .mp-hero-exp-fill { height: 100%; border-radius: 999px; background: linear-gradient(90deg, #f59e0b, #fde047, #fef08a); transition: width 0.28s ease; }
      .mp-shield-pill {
        display: inline-flex; align-items: center; gap: 2px;
        background: rgba(56, 189, 248, 0.28); border: 1px solid #7dd3fc;
        border-radius: 999px; padding: 0 5px; color: #e0f2fe; font-weight: 900; font-size: 9.5px;
      }
      .mp-atk-buffed { color: #fde047 !important; text-shadow: 0 0 8px rgba(253, 224, 71, 0.55); }
      .mp-lv-badge {
        background: linear-gradient(180deg, #ffb703, #e07a00);
        border: 1.5px solid #fff3b0; border-radius: 9px;
        padding: 3px 7px; font-weight: 900; color: #3b1905; flex-shrink: 0;
      }
      .mp-bars-col { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
      .mp-hp-row { display: flex; align-items: center; gap: 6px; }
      .mp-hp-label { font-size: 10.5px; font-weight: 900; color: #ffd6d6; min-width: 78px; font-variant-numeric: tabular-nums; }
      .mp-bar-track { flex: 1; height: 9px; border-radius: 999px; background: rgba(0,0,0,0.48); overflow: hidden; border: 1px solid rgba(255,255,255,0.14); }
      .mp-hero-hp-fill { height: 100%; border-radius: 999px; background: linear-gradient(90deg, #ff4757, #ff6b81); transition: width 0.22s ease; }
      .mp-hero-hp-fill.safe { background: linear-gradient(90deg, #26c963, #8ef55b); }
      .mp-hero-hp-fill.warn { background: linear-gradient(90deg, #f59e0b, #fde047); }
      .mp-sub-stats { display: flex; align-items: center; justify-content: space-between; gap: 4px; font-size: 10px; font-weight: 800; color: #cfe2ff; min-width: 0; }
      .mp-sub-stats > span { white-space: nowrap; }
      #mp-seal-label { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
      .mp-kill-box { text-align: right; flex-shrink: 0; font-weight: 900; color: #ffe78a; font-size: 11px; }
      .mp-kill-sub { font-size: 9.5px; color: #b9d4ff; font-weight: 700; white-space: nowrap; }

      /* Chili Desert Multi-Monster Arena */
      .mp-meadow {
        position: relative;
        margin: 6px 10px 6px;
        height: 164px;
        border-radius: 18px;
        border: 2px solid rgba(255, 224, 130, 0.65);
        overflow: hidden;
        box-shadow: inset 0 -14px 24px rgba(84, 28, 12, 0.35), 0 4px 14px rgba(0,0,0,0.28);
        background:
          radial-gradient(ellipse 90% 45% at 50% 88%, rgba(122, 240, 198, 0.42), transparent 72%),
          linear-gradient(180deg, #3a60c4 0%, #5a91db 30%, #83c4e2 52%, #4eb3ad 74%, #2d958e 100%);
        transition: background 0.35s ease, border-color 0.35s ease;
      }
      /* 15개 스테이지별 전용 배경 테마 */
      .mp-meadow.stage-chili_desert {
        background:
          radial-gradient(ellipse 85% 42% at 50% 92%, rgba(255, 196, 102, 0.48), transparent 70%),
          radial-gradient(circle at 82% 20%, rgba(255, 238, 153, 0.45), transparent 34%),
          linear-gradient(180deg, #9a241c 0%, #d95226 36%, #f09543 66%, #b85b2c 100%);
        border-color: rgba(255, 168, 92, 0.78);
      }
      .mp-meadow.stage-lemon_cave {
        background:
          radial-gradient(ellipse 88% 45% at 50% 90%, rgba(254, 240, 138, 0.44), transparent 72%),
          radial-gradient(circle at 22% 26%, rgba(253, 224, 71, 0.36), transparent 32%),
          linear-gradient(180deg, #3d2c12 0%, #6b4e16 34%, #a8821d 65%, #5c4314 100%);
        border-color: rgba(253, 224, 71, 0.75);
      }
      .mp-meadow.stage-pistachio_forest {
        background:
          radial-gradient(ellipse 90% 46% at 50% 90%, rgba(163, 230, 53, 0.42), transparent 72%),
          radial-gradient(circle at 75% 18%, rgba(236, 252, 203, 0.42), transparent 36%),
          linear-gradient(180deg, #1d5c3a 0%, #2f854d 34%, #65b856 64%, #2d6a36 100%);
        border-color: rgba(163, 230, 53, 0.72);
      }
      .mp-meadow.stage-mint_beach {
        background:
          radial-gradient(ellipse 92% 46% at 50% 90%, rgba(153, 246, 228, 0.5), transparent 72%),
          radial-gradient(circle at 80% 18%, rgba(255, 251, 235, 0.45), transparent 32%),
          linear-gradient(180deg, #0284c7 0%, #38bdf8 34%, #5eead4 64%, #0f766e 100%);
        border-color: rgba(103, 232, 249, 0.78);
      }
      .mp-meadow.stage-fruit_island {
        background:
          radial-gradient(ellipse 90% 46% at 50% 90%, rgba(244, 114, 182, 0.45), transparent 72%),
          radial-gradient(circle at 24% 22%, rgba(253, 224, 71, 0.36), transparent 34%),
          linear-gradient(180deg, #6b21a8 0%, #be185d 36%, #f472b6 66%, #7e22ce 100%);
        border-color: rgba(232, 121, 249, 0.76);
      }
      .mp-meadow.stage-catad_catacombs {
        background:
          radial-gradient(ellipse 88% 45% at 50% 90%, rgba(148, 163, 184, 0.34), transparent 72%),
          radial-gradient(circle at 50% 24%, rgba(167, 139, 250, 0.34), transparent 42%),
          linear-gradient(180deg, #1e1b4b 0%, #312e61 38%, #475569 72%, #1e293b 100%);
        border-color: rgba(167, 139, 250, 0.68);
      }
      .mp-meadow.stage-blackpepper_pyramid {
        background:
          radial-gradient(ellipse 88% 44% at 50% 92%, rgba(251, 191, 36, 0.46), transparent 72%),
          radial-gradient(circle at 78% 22%, rgba(254, 243, 199, 0.4), transparent 30%),
          linear-gradient(180deg, #291836 0%, #5c332c 34%, #c28538 68%, #78481d 100%);
        border-color: rgba(251, 191, 36, 0.78);
      }
      .mp-meadow.stage-shineberry_garden {
        background:
          radial-gradient(ellipse 90% 45% at 50% 90%, rgba(253, 224, 71, 0.42), transparent 72%),
          radial-gradient(circle at 26% 24%, rgba(254, 240, 138, 0.44), transparent 30%),
          radial-gradient(circle at 76% 30%, rgba(232, 121, 249, 0.34), transparent 30%),
          linear-gradient(180deg, #1e1b4b 0%, #4c1d95 36%, #6d28d9 66%, #312e81 100%);
        border-color: rgba(253, 224, 71, 0.8);
      }
      .mp-meadow.stage-cinnamon_mine {
        background:
          radial-gradient(ellipse 88% 45% at 50% 90%, rgba(245, 158, 11, 0.36), transparent 72%),
          radial-gradient(circle at 24% 26%, rgba(56, 189, 248, 0.34), transparent 28%),
          radial-gradient(circle at 76% 26%, rgba(244, 63, 94, 0.32), transparent 28%),
          linear-gradient(180deg, #291a14 0%, #573626 38%, #7c4d34 68%, #3b2419 100%);
        border-color: rgba(217, 119, 6, 0.74);
      }
      .mp-meadow.stage-soda_strait {
        background:
          radial-gradient(ellipse 92% 46% at 50% 90%, rgba(103, 232, 249, 0.44), transparent 72%),
          radial-gradient(circle at 50% 16%, rgba(186, 230, 253, 0.36), transparent 40%),
          linear-gradient(180deg, #0c2d57 0%, #0369a1 36%, #0ea5e9 66%, #0f4c75 100%);
        border-color: rgba(103, 232, 249, 0.8);
      }
      .mp-meadow.stage-honeydduk_forest {
        background:
          radial-gradient(ellipse 90% 46% at 50% 90%, rgba(253, 224, 71, 0.52), transparent 72%),
          radial-gradient(circle at 78% 20%, rgba(254, 240, 138, 0.48), transparent 34%),
          linear-gradient(180deg, #78350f 0%, #b45309 34%, #f59e0b 66%, #92400e 100%);
        border-color: rgba(253, 224, 71, 0.84);
      }
      .mp-meadow.stage-yogurt_mountain {
        background:
          radial-gradient(ellipse 95% 48% at 50% 92%, rgba(240, 249, 255, 0.65), transparent 72%),
          radial-gradient(circle at 26% 20%, rgba(186, 230, 253, 0.45), transparent 38%),
          linear-gradient(180deg, #0c4a6e 0%, #0284c7 36%, #7dd3fc 70%, #e0f2fe 100%);
        border-color: rgba(186, 230, 253, 0.9);
      }
      .mp-meadow.stage-steam_forest {
        background:
          radial-gradient(ellipse 95% 48% at 50% 92%, rgba(209, 250, 229, 0.46), transparent 72%),
          radial-gradient(circle at 24% 22%, rgba(167, 243, 208, 0.36), transparent 38%),
          linear-gradient(180deg, #064e3b 0%, #047857 38%, #10b981 70%, #065f46 100%);
        border-color: rgba(110, 231, 183, 0.85);
      }
      .mp-meadow.stage-ghost_forest {
        background:
          radial-gradient(ellipse 90% 45% at 50% 90%, rgba(129, 140, 248, 0.34), transparent 72%),
          radial-gradient(circle at 76% 24%, rgba(56, 189, 248, 0.28), transparent 40%),
          linear-gradient(180deg, #0f172a 0%, #1e1b4b 42%, #312e81 74%, #1e293b 100%);
        border-color: rgba(129, 140, 248, 0.85);
      }
      .mp-meadow.stage-bourbon_canyon {
        background:
          radial-gradient(ellipse 95% 48% at 50% 92%, rgba(245, 158, 11, 0.42), transparent 72%),
          radial-gradient(circle at 74% 22%, rgba(251, 146, 60, 0.36), transparent 42%),
          linear-gradient(180deg, #431407 0%, #9a3412 38%, #d97706 72%, #78350f 100%);
        border-color: rgba(251, 191, 36, 0.85);
      }
      .mp-meadow.boss-bg {
        border-color: #fde047;
        box-shadow: inset 0 0 28px rgba(220, 38, 38, 0.55), inset 0 -14px 24px rgba(84, 18, 12, 0.45), 0 0 18px rgba(251, 146, 60, 0.42);
      }
      .mp-meadow.arena-kick {
        animation: mpArenaKick 0.22s ease-out;
      }
      @keyframes mpArenaKick {
        0% { transform: translate(0, 0) scale(1); }
        25% { transform: translate(-4px, 2px) scale(1.015); }
        55% { transform: translate(4px, -2px) scale(0.992); }
        80% { transform: translate(-2px, 1px) scale(1.005); }
        100% { transform: translate(0, 0) scale(1); }
      }
      .mp-meadow::before {
        content: "";
        position: absolute; left: -10%; right: -10%; top: 20%; height: 42%;
        background:
          radial-gradient(ellipse at 22% 100%, rgba(44, 74, 158, 0.42) 0%, transparent 58%),
          radial-gradient(ellipse at 76% 100%, rgba(56, 92, 178, 0.38) 0%, transparent 56%);
        pointer-events: none;
      }
      .mp-wave-stack {
        position: absolute; top: 6px; left: 8px; z-index: 3;
        max-width: calc(60% - 10px);
        display: flex; flex-direction: column; align-items: flex-start; gap: 2.5px;
        pointer-events: none;
      }
      .mp-wave-badge {
        max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        background: rgba(18, 28, 66, 0.78); border: 1.5px solid rgba(255, 230, 130, 0.7);
        border-radius: 999px; padding: 2px 8px;
        font-size: 9.5px; font-weight: 900; color: #ffe78a;
        line-height: 1.2;
        pointer-events: auto;
      }
      .mp-wave-sub-badge {
        padding: 1.5px 8px;
        font-size: 9px;
        color: #fff6d6;
        border-color: rgba(255, 230, 130, 0.55);
      }
      .mp-wave-sub-badge.is-boss {
        background: rgba(127, 29, 29, 0.84);
        border-color: rgba(253, 224, 71, 0.88);
        color: #fde047;
      }
      .mp-target-tip {
        position: absolute; top: 6px; right: 8px; z-index: 3;
        max-width: calc(40% - 10px); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        background: rgba(18, 28, 66, 0.7); border-radius: 999px; padding: 2px 7px;
        font-size: 9px; font-weight: 800; color: #ffeed6;
      }
      .mp-mon-row {
        position: relative; z-index: 2;
        width: 100%; height: 100%;
        display: flex; align-items: flex-end; justify-content: space-evenly;
        padding: 24px 8px 8px;
        gap: 4px;
      }
      .mp-mon-slot {
        flex: 1; max-width: 132px;
        display: flex; flex-direction: column; align-items: center;
        cursor: pointer; position: relative;
        transition: opacity 0.25s ease, transform 0.22s ease;
      }
      .mp-mon-row.count-3 .mp-mon-slot[data-slot="1"] { transform: translateY(-13px); }
      .mp-mon-row.count-4 { padding: 23px 5px 7px; gap: 3px; }
      .mp-mon-row.count-4 .mp-mon-slot { max-width: 100px; min-width: 0; }
      .mp-mon-row.count-4 .mp-mon-slot[data-slot="1"],
      .mp-mon-row.count-4 .mp-mon-slot[data-slot="2"] { transform: translateY(-9px); }
      .mp-mon-row.count-4 .mp-mon-slot.is-boss { transform: translateY(-12px); }
      .mp-mon-row.count-4 .mp-sprite-box { width: 56px; height: 56px; }
      .mp-mon-row.count-4 .mp-mon-slot.is-boss .mp-sprite-box { width: 64px; height: 64px; }
      .mp-mon-row.count-4 .mp-mon-hud { max-width: 98px; }
      .mp-mon-row.count-4 .mp-mon-title { font-size: 8.5px; }
      .mp-mon-row.count-4 .mp-mon-bar-row { gap: 2px; }
      .mp-mon-row.count-4 .mp-turn-circle { width: 17px; height: 17px; font-size: 9px; border-width: 1.5px; }
      .mp-mon-row.count-4 .mp-badge-row { gap: 1.5px; flex-wrap: wrap; justify-content: flex-start; }
      .mp-mon-row.count-4 .mp-wk-chip,
      .mp-mon-row.count-4 .mp-atk-chip,
      .mp-mon-row.count-4 .mp-boss-gimmick-chip { font-size: 7.2px; padding: 1px 2.5px; white-space: nowrap; }
      .mp-mon-row.count-4 .mp-hp-track { height: 12px; }
      .mp-mon-row.count-4 .mp-hp-txt { font-size: 8.5px; }
      .mp-mon-row.count-1 .mp-mon-slot { max-width: 168px; }
      .mp-mon-slot.dead { opacity: 0; pointer-events: none; transform: scale(0.45) translateY(-12px) !important; }
      .mp-mon-slot.focused .mp-mon-pad {
        box-shadow: 0 0 0 2.5px #ffe066, 0 0 16px rgba(255, 224, 102, 0.9);
        background: rgba(255, 240, 130, 0.56);
      }
      .mp-focus-pin {
        position: absolute; top: -11px; left: 50%; transform: translateX(-50%);
        font-size: 10px; font-weight: 900; padding: 1px 6px; border-radius: 999px;
        background: #ff4757; color: #fff6b3; border: 1.5px solid #fff28c;
        box-shadow: 0 2px 6px rgba(0,0,0,0.35); display: none; white-space: nowrap; z-index: 4;
      }
      .mp-mon-slot.focused .mp-focus-pin { display: block; }
      .mp-sprite-box {
        position: relative; width: 74px; height: 74px;
        display: flex; align-items: center; justify-content: center;
      }
      .mp-mon-row.count-2 .mp-sprite-box { width: 84px; height: 84px; }
      .mp-mon-row.count-1 .mp-sprite-box { width: 96px; height: 96px; }
      .mp-mon-pad {
        position: absolute; bottom: 2px; left: 50%; transform: translateX(-50%);
        width: 68%; height: 13px; border-radius: 50%;
        background: rgba(255, 238, 176, 0.42);
        box-shadow: 0 0 12px rgba(255, 210, 110, 0.5);
        pointer-events: none;
      }
      .mp-portrait {
        width: 100%; height: 100%; position: relative; z-index: 1;
        display: flex; align-items: center; justify-content: center;
        animation: mpBounce 2.1s ease-in-out infinite;
        transition: transform 0.12s ease, filter 0.12s ease;
      }
      .mp-mon-slot[data-slot="1"] .mp-portrait { animation-delay: 0.35s; }
      .mp-mon-slot[data-slot="2"] .mp-portrait { animation-delay: 0.7s; }
      .mp-mon-slot[data-slot="3"] .mp-portrait { animation-delay: 1.05s; }
      .mp-portrait img {
        width: 100%; height: 100%; object-fit: contain;
        filter: drop-shadow(0 4px 5px rgba(56, 18, 10, 0.42));
        pointer-events: none;
      }
      @keyframes mpBounce {
        0%, 100% { transform: translateY(0px) scale(1, 1); }
        50% { transform: translateY(-4px) scale(1.03, 0.98); }
      }
      .mp-portrait.hit { animation: none; transform: scale(0.86, 1.1) rotate(-6deg); filter: brightness(1.55) saturate(1.3); }
      .mp-portrait.attack { animation: none; transform: scale(1.16) translateY(8px); }
      .mp-portrait.defeat { animation: none; transform: scale(0.35) rotate(16deg); opacity: 0.1; }

      .mp-mon-hud {
        width: 100%; max-width: 124px; margin-top: 2px;
        display: flex; flex-direction: column; align-items: center; gap: 2px;
      }
      .mp-mon-title {
        font-size: 9.5px; font-weight: 900; color: #ffffff;
        text-shadow: 0 1px 3px rgba(48, 14, 8, 0.95);
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%;
      }
      .mp-mon-bar-row { width: 100%; display: flex; align-items: center; gap: 4px; }
      .mp-turn-circle {
        width: 22px; height: 22px; flex-shrink: 0; border-radius: 50%;
        background: #2e1510; border: 2px solid #ffe4a3;
        box-shadow: 0 2px 4px rgba(0,0,0,0.4);
        color: #ffffff; font-size: 11px; font-weight: 900;
        display: flex; align-items: center; justify-content: center;
      }
      .mp-turn-circle.danger { background: #d62839; border-color: #fff28c; animation: mpBlink 0.7s infinite; }
      @keyframes mpBlink { 0%,100%{transform:scale(1);} 50%{transform:scale(1.12);} }
      .mp-hp-col { flex: 1; min-width: 0; }
      .mp-badge-row {
        display: flex; align-items: center; justify-content: space-between;
        margin-bottom: 1px; padding: 0 1px; gap: 2px;
      }
      .mp-wk-chip {
        font-size: 8.5px; font-weight: 900; line-height: 1;
        padding: 1.5px 4px; border-radius: 6px;
        background: rgba(34, 14, 10, 0.86); border: 1px solid #ffe066; color: #fff6b3;
        display: inline-flex; align-items: center; gap: 1px;
      }
      .mp-atk-chip {
        font-size: 8.5px; font-weight: 900; line-height: 1;
        padding: 1.5px 4px; border-radius: 6px;
        background: rgba(130, 22, 22, 0.88); border: 1px solid #ff9aa2; color: #ffe4e6;
      }
      .mp-atk-chip.debuffed {
        background: rgba(20, 83, 45, 0.9); border-color: #86efac; color: #dcfce7;
      }
      .mp-hp-track {
        width: 100%; height: 14px; border-radius: 999px;
        background: #2b130e; border: 1.8px solid #1f0c08;
        box-shadow: inset 0 2px 3px rgba(0,0,0,0.5), 0 1px 0 rgba(255,255,255,0.28);
        overflow: hidden; position: relative;
      }
      .mp-hp-fill {
        height: 100%; border-radius: 999px;
        background: linear-gradient(180deg, #8ef55b 0%, #44c93c 65%, #2c9e28 100%);
        transition: width 0.18s ease;
      }
      .mp-hp-fill.mid { background: linear-gradient(180deg, #ffe066 0%, #f5a623 100%); }
      .mp-hp-fill.low { background: linear-gradient(180deg, #ff7675 0%, #d63031 100%); }
      .mp-hp-txt {
        position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
        font-size: 9.5px; font-weight: 900; color: #ffffff;
        text-shadow: 0 1px 2px rgba(0,0,0,0.95); font-variant-numeric: tabular-nums;
      }

      .mp-mon-slot.is-next-attacker .mp-mon-pad {
        box-shadow: 0 0 0 2.5px #ff6b6b, 0 0 18px rgba(255, 71, 87, 0.92);
        background: rgba(255, 99, 72, 0.56);
      }
      .mp-mon-slot.is-next-attacker.focused .mp-mon-pad {
        box-shadow: 0 0 0 2.5px #ffe066, 0 0 18px rgba(255, 140, 66, 0.95);
      }
      .mp-order-chip {
        font-size: 8.5px; font-weight: 900; line-height: 1;
        padding: 1.5px 4.5px; border-radius: 6px;
        background: rgba(15, 23, 42, 0.85); border: 1px solid rgba(148, 163, 184, 0.55); color: #e2e8f0;
        white-space: nowrap;
      }
      .mp-order-chip.next {
        background: linear-gradient(180deg, #ff6b6b, #dc2626);
        border-color: #fef08a; color: #ffffff;
        box-shadow: 0 0 8px rgba(239, 68, 68, 0.55);
      }
      .mp-order-chip.next.urgent {
        animation: mpBlink 0.65s infinite;
      }

      /* v0.22.0 Center Battle Tension Strip: Heart-with-Number + Center Enemy Attack Countdown */
      .mp-battle-strip {
        display: flex; align-items: stretch; gap: 7px;
        margin: 0 10px 5px; flex-shrink: 0;
      }
      .mp-heart-box {
        position: relative; width: 58px; flex-shrink: 0;
        display: flex; flex-direction: column; align-items: center; justify-content: center;
        padding: 3px 4px; border-radius: 14px;
        background: linear-gradient(180deg, rgba(44, 15, 34, 0.92), rgba(20, 12, 36, 0.94));
        border: 1.8px solid rgba(255, 118, 138, 0.52);
        box-shadow: 0 4px 12px rgba(0,0,0,0.36), inset 0 1px 0 rgba(255,255,255,0.16);
        transition: transform 0.16s ease, border-color 0.2s ease, box-shadow 0.2s ease;
      }
      .mp-heart-box.warn {
        border-color: rgba(251, 191, 36, 0.85);
        box-shadow: 0 0 12px rgba(245, 158, 11, 0.45);
      }
      .mp-heart-box.critical {
        border-color: #ff4757;
        box-shadow: 0 0 16px rgba(239, 68, 68, 0.78), inset 0 0 12px rgba(239, 68, 68, 0.35);
      }
      .mp-heart-box.critical .mp-heart-svg-wrap {
        animation: mpHeartBeat 0.8s ease-in-out infinite;
      }
      .mp-heart-box.has-shield {
        border-color: #7dd3fc;
        box-shadow: 0 0 14px rgba(56, 189, 248, 0.52);
      }
      .mp-heart-box.flash-hit {
        background: rgba(220, 38, 38, 0.65); border-color: #fecaca;
        animation: mpHeartHit 0.28s ease;
      }
      .mp-heart-box.flash-heal {
        background: rgba(22, 163, 74, 0.52); border-color: #86efac;
        transform: scale(1.08);
      }
      .mp-heart-box.flash-shield {
        background: rgba(14, 165, 233, 0.48); border-color: #bae6fd;
      }
      .mp-heart-svg-wrap {
        position: relative; width: 42px; height: 38px;
        display: flex; align-items: center; justify-content: center;
      }
      .mp-heart-svg {
        width: 42px; height: 38px; display: block;
        filter: drop-shadow(0 3px 5px rgba(0, 0, 0, 0.55));
      }
      .mp-heart-num {
        position: absolute; inset: 0; padding-bottom: 3px;
        display: flex; align-items: center; justify-content: center;
        font-size: 17px; font-weight: 900; color: #ffffff;
        text-shadow: 0 1.5px 3px rgba(70, 5, 18, 0.96), 0 0 6px rgba(0, 0, 0, 0.65);
        font-variant-numeric: tabular-nums; pointer-events: none; line-height: 1;
      }
      .mp-heart-sub {
        font-size: 8.5px; font-weight: 900; color: #fda4af; line-height: 1;
        letter-spacing: 0.2px; margin-top: -1px; font-variant-numeric: tabular-nums;
      }
      .mp-heart-shield-tag {
        position: absolute; top: -5px; right: -5px;
        display: none; align-items: center; justify-content: center;
        padding: 1px 4.5px; border-radius: 999px;
        background: linear-gradient(180deg, #38bdf8, #0284c7);
        border: 1.5px solid #e0f2fe; color: #ffffff;
        font-size: 8.5px; font-weight: 900; line-height: 1.1;
        box-shadow: 0 2px 6px rgba(2, 132, 199, 0.6);
      }
      .mp-heart-box.has-shield .mp-heart-shield-tag { display: inline-flex; }

      .mp-turn-banner {
        flex: 1; min-width: 0;
        display: flex; flex-direction: column; justify-content: center; gap: 4px;
        padding: 5px 9px 5px 7px; border-radius: 14px;
        background: linear-gradient(135deg, rgba(24, 28, 66, 0.94), rgba(44, 18, 42, 0.94));
        border: 1.8px solid rgba(255, 208, 128, 0.42);
        box-shadow: 0 4px 14px rgba(0,0,0,0.34), inset 0 1px 0 rgba(255,255,255,0.12);
        transition: border-color 0.2s ease, box-shadow 0.2s ease, background 0.2s ease;
      }
      .mp-turn-banner.warn {
        border-color: rgba(251, 146, 60, 0.86);
        background: linear-gradient(135deg, rgba(58, 28, 22, 0.96), rgba(78, 24, 24, 0.96));
        box-shadow: 0 0 14px rgba(249, 115, 22, 0.35);
      }
      .mp-turn-banner.danger {
        border-color: #ff4757;
        background: linear-gradient(135deg, rgba(94, 15, 26, 0.97), rgba(136, 19, 55, 0.97));
        box-shadow: 0 0 18px rgba(239, 68, 68, 0.62);
        animation: mpBannerPulse 0.82s ease-in-out infinite;
      }
      .mp-tb-main {
        display: flex; align-items: center; gap: 7px; min-width: 0;
      }
      .mp-tb-avatar {
        width: 30px; height: 30px; flex-shrink: 0; border-radius: 10px;
        background: rgba(10, 14, 34, 0.72); border: 1.6px solid rgba(255, 224, 130, 0.65);
        display: flex; align-items: center; justify-content: center; overflow: hidden;
      }
      .mp-tb-avatar img { width: 92%; height: 92%; object-fit: contain; pointer-events: none; }
      .mp-tb-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
      .mp-tb-headline {
        display: flex; align-items: center; gap: 4px; min-width: 0;
        font-size: 11px; font-weight: 900; color: #fff8e7; line-height: 1.15;
      }
      .mp-tb-name {
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #fde047;
      }
      .mp-tb-verb { flex-shrink: 0; color: #e2e8f0; font-weight: 800; font-size: 10.2px; }
      .mp-tb-gm { flex-shrink: 0; font-size: 10.5px; }
      .mp-tb-queue {
        font-size: 9.2px; font-weight: 800; color: #cbd5e1;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 1.15;
      }
      .mp-tb-count {
        flex-shrink: 0; min-width: 48px; padding: 4px 8px; border-radius: 11px;
        background: linear-gradient(180deg, #3b4b8a, #242f63);
        border: 1.6px solid rgba(255, 224, 130, 0.72);
        color: #ffffff; font-size: 13.5px; font-weight: 900; text-align: center;
        font-variant-numeric: tabular-nums; line-height: 1;
        box-shadow: 0 2px 6px rgba(0,0,0,0.35);
      }
      .mp-turn-banner.warn .mp-tb-count {
        background: linear-gradient(180deg, #f97316, #c2410c);
        border-color: #fef08a;
      }
      .mp-turn-banner.danger .mp-tb-count {
        background: linear-gradient(180deg, #ff4757, #b91c1c);
        border-color: #fff28c; color: #fffbeb;
        box-shadow: 0 0 12px rgba(255, 71, 87, 0.8);
      }
      .mp-tb-track {
        height: 4px; border-radius: 999px; background: rgba(8, 12, 30, 0.78);
        overflow: hidden;
      }
      .mp-tb-fill {
        height: 100%; border-radius: 999px; width: 100%;
        background: linear-gradient(90deg, #fde047, #f59e0b);
        transition: width 0.2s ease, background 0.2s ease;
      }
      .mp-turn-banner.warn .mp-tb-fill { background: linear-gradient(90deg, #fb923c, #ea580c); }
      .mp-turn-banner.danger .mp-tb-fill { background: linear-gradient(90deg, #ff7675, #dc2626); }

      @keyframes mpHeartBeat {
        0%, 100% { transform: scale(1); }
        30% { transform: scale(1.14); }
        55% { transform: scale(0.96); }
        75% { transform: scale(1.08); }
      }
      @keyframes mpHeartHit {
        0% { transform: scale(1) translateX(0); }
        25% { transform: scale(0.88) translateX(-4px); }
        55% { transform: scale(1.06) translateX(4px); }
        100% { transform: scale(1) translateX(0); }
      }
      @keyframes mpBannerPulse {
        0%, 100% { box-shadow: 0 0 10px rgba(239, 68, 68, 0.48); }
        50% { box-shadow: 0 0 22px rgba(255, 71, 87, 0.92); }
      }

      .mp-board-wrap {
        display: flex; align-items: center; justify-content: center; gap: 0;
        padding: 2px 10px 6px; flex-shrink: 0;
      }
      .mp-board-stage {
        position: relative; flex-shrink: 0; border-radius: 16px;
        display: inline-flex; align-items: center; justify-content: center;
      }
      .mp-board-danger {
        position: absolute; inset: 0; border-radius: 16px;
        pointer-events: none; z-index: 4; opacity: 0;
        background: radial-gradient(ellipse at center, transparent 54%, rgba(220, 38, 38, 0.56) 100%);
        box-shadow: inset 0 0 28px 8px rgba(239, 68, 68, 0.85), 0 0 18px 4px rgba(239, 68, 68, 0.55);
        transition: opacity 0.25s ease;
      }
      .mp-board-danger.active {
        animation: mpBoardDangerPulse 1.05s ease-in-out infinite;
      }
      @keyframes mpVhpPulse {
        0%, 100% { filter: brightness(0.95); }
        50% { filter: brightness(1.35); }
      }
      @keyframes mpBoardDangerPulse {
        0%, 100% {
          opacity: 0.34;
          box-shadow: inset 0 0 22px 6px rgba(239, 68, 68, 0.72), 0 0 14px 2px rgba(239, 68, 68, 0.42);
        }
        50% {
          opacity: 0.96;
          box-shadow: inset 0 0 42px 14px rgba(220, 38, 38, 0.95), 0 0 26px 6px rgba(239, 68, 68, 0.82);
        }
      }
      #mp-canvas {
        display: block; flex-shrink: 0; max-width: 100%; aspect-ratio: 1 / 1;
        border-radius: 16px; cursor: pointer; touch-action: none;
        box-shadow: 0 8px 24px rgba(0,0,0,0.45), 0 0 0 2px rgba(245,185,66,0.55);
      }
      .mp-footer { padding: 3px 12px 9px; }
      .mp-skill-row { display: flex; align-items: center; gap: 7px; }
      .mp-skill-bar {
        flex: 1; position: relative; overflow: hidden;
        background: rgba(16, 22, 52, 0.64); border: 1.5px solid rgba(255,216,156,0.3);
        border-radius: 12px; padding: 7px 11px; color: #fffaf0; cursor: pointer; text-align: left;
      }
      .mp-skill-bar.has-block {
        border-color: #ffe066; box-shadow: 0 0 14px rgba(255,224,102,0.42);
      }
      .mp-skill-fill {
        position: absolute; left: 0; top: 0; bottom: 0;
        background: linear-gradient(90deg, rgba(255,159,28,0.52), rgba(155,77,255,0.62));
        transition: width 0.2s ease; pointer-events: none;
      }
      .mp-skill-content {
        position: relative; z-index: 1; display: flex; align-items: center;
        justify-content: space-between; font-size: 11.5px; font-weight: 900; gap: 6px;
      }

      /* Modals & 4-Region Selection Overlay */
      .mp-modal {
        position: absolute; inset: 0; z-index: 25;
        background: rgba(16, 22, 48, 0.86); backdrop-filter: blur(6px);
        display: none; align-items: center; justify-content: center; padding: 14px;
      }
      .mp-modal.show { display: flex; }
      #mp-unlock-modal { z-index: 35; }
      #mp-basic-tut-modal { z-index: 38; }
      .mp-card.victory {
        border-color: #fde047;
        box-shadow: 0 0 34px rgba(253, 224, 71, 0.48), 0 18px 40px rgba(0,0,0,0.65);
      }
      #mp-clear-modal { z-index: 36; }
      .mp-boss-gimmick-chip {
        display: inline-flex; align-items: center; gap: 1px;
        padding: 1px 4px; border-radius: 6px;
        background: linear-gradient(135deg, rgba(250, 204, 21, 0.28), rgba(249, 115, 22, 0.34));
        border: 1px solid rgba(253, 224, 71, 0.85);
        color: #fef08a; font-size: 9px; font-weight: 900; line-height: 1.15;
        white-space: nowrap; text-shadow: 0 1px 2px rgba(0,0,0,0.65);
      }
      #mp-boss-warn-modal { z-index: 37; }
      .mp-boss-warn-card {
        border-color: #fb923c !important;
        background: linear-gradient(180deg, #3b1728 0%, #1c0c19 100%) !important;
        box-shadow: 0 0 38px rgba(251, 146, 60, 0.5), 0 18px 42px rgba(0,0,0,0.72) !important;
      }
      .mp-boss-warn-portrait {
        width: 84px; height: 84px; margin: 4px auto 6px;
        border-radius: 16px; padding: 6px;
        background: radial-gradient(circle, rgba(251,146,60,0.28) 0%, rgba(0,0,0,0.35) 100%);
        border: 2px solid rgba(253, 224, 71, 0.72);
        display: flex; align-items: center; justify-content: center;
      }
      .mp-boss-warn-portrait img { width: 100%; height: 100%; object-fit: contain; }
      .mp-clear-card {
        border-color: #fde047 !important;
        background: linear-gradient(180deg, #4b2d10 0%, #2c1808 100%) !important;
        box-shadow: 0 0 42px rgba(253, 224, 71, 0.55), 0 18px 42px rgba(0,0,0,0.68) !important;
      }
      .mp-clear-trophy {
        font-size: 42px; line-height: 1; margin-bottom: 6px;
        filter: drop-shadow(0 4px 10px rgba(253, 224, 71, 0.55));
      }
      .mp-clear-badge {
        display: inline-block; padding: 3px 10px; border-radius: 999px;
        font-size: 11px; font-weight: 900; letter-spacing: 0.4px;
        background: rgba(253, 224, 71, 0.22); border: 1.5px solid rgba(253, 224, 71, 0.68);
        color: #fef08a; margin-bottom: 6px;
      }
      .mp-clear-stats {
        margin: 8px 0 6px; padding: 8px 10px; border-radius: 11px;
        background: rgba(0, 0, 0, 0.28); border: 1px solid rgba(255, 224, 102, 0.28);
        font-size: 11.5px; color: #fff6d6; font-weight: 800; line-height: 1.55;
      }
      .mp-clear-unlock-box {
        margin-top: 8px; padding: 7px 9px; border-radius: 10px;
        background: rgba(16, 185, 129, 0.16); border: 1.5px solid rgba(52, 211, 153, 0.5);
        font-size: 11px; color: #d1fae5; font-weight: 800; line-height: 1.5;
      }
      .mp-start {
        position: absolute; inset: 0; z-index: 22;
        background: radial-gradient(circle at 50% 22%, #4f74d6 0%, #2b3f86 52%, #1b2350 100%);
        display: none; align-items: center; justify-content: center; padding: 16px;
        overflow-y: auto;
      }
      .mp-start.show { display: flex; }
      .mp-start-inner { width: 100%; max-width: 330px; text-align: center; }
      .mp-start-mons { display: flex; justify-content: center; align-items: flex-end; gap: 4px; height: 82px; margin-bottom: 6px; }
      .mp-start-mons img { width: 62px; height: 62px; object-fit: contain; filter: drop-shadow(0 4px 4px rgba(0,0,0,0.4)); animation: mpStartBob 1.8s ease-in-out infinite; }
      .mp-start-mons img:nth-child(2) { animation-delay: .22s; }
      .mp-start-mons img:nth-child(3) { animation-delay: .44s; }
      .mp-start-mons img:nth-child(4) { animation-delay: .66s; }
      @keyframes mpStartBob { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-6px); } }
      .mp-start-logo {
        font-size: 30px; font-weight: 900; line-height: 1.05; color: #fff6c2; letter-spacing: -0.5px;
        text-shadow: 0 3px 0 #c2410c, 0 6px 0 rgba(66,20,6,0.55), 0 0 18px rgba(255,214,90,0.6);
      }
      .mp-start-logo span { font-size: 38px; color: #ffd84d; }
      .mp-start-sub { font-size: 11px; color: #dce9ff; margin: 10px 0 8px; }
      .mp-start-best {
        font-size: 10.5px; font-weight: 800; color: #ffe78a; background: rgba(0,0,0,0.28);
        border: 1.5px solid rgba(255,224,130,0.35); border-radius: 999px; padding: 4px 10px;
        display: inline-block; margin-bottom: 12px;
      }
      .mp-start-btns { display: flex; flex-direction: column; gap: 8px; }
      .mp-start-row { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
      .mp-start-btn {
        border: 2px solid rgba(255,224,130,0.55); background: rgba(255,255,255,0.13);
        color: #fffaf0; border-radius: 14px; padding: 10px 6px; font-size: 13px; font-weight: 900;
        cursor: pointer; box-shadow: 0 3px 0 rgba(0,0,0,0.3);
      }
      .mp-start-btn:active { transform: translateY(2px); box-shadow: 0 1px 0 rgba(0,0,0,0.3); }
      .mp-start-btn.main {
        background: linear-gradient(180deg, #ffd859 0%, #f09c1a 100%); color: #421c07;
        border-color: #fff3b0; font-size: 18px; padding: 13px; box-shadow: 0 4px 0 #a35a08;
      }
      .mp-start-btn.quit { background: rgba(0,0,0,0.3); color: #ffd1d1; border-color: rgba(255,160,160,0.45); }
      .mp-codex-unseen img { filter: brightness(0) opacity(0.55); }
      .mp-card {
        width: 100%; max-width: 368px; max-height: 90%; overflow-y: auto;
        background: linear-gradient(180deg, #354c96 0%, #202d5c 100%);
        border: 2.5px solid #f5b942; border-radius: 22px;
        padding: 16px; text-align: center;
        box-shadow: 0 18px 42px rgba(0,0,0,0.65);
      }
      .mp-card h3 { margin: 0 0 5px; font-size: 17px; color: #ffe78a; }
      .mp-card p { margin: 0 0 12px; font-size: 11.5px; color: #dce9ff; line-height: 1.45; }
      .mp-region-grid {
        display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; margin-bottom: 12px;
      }
      .mp-region-card {
        position: relative; text-align: left;
        background: rgba(0,0,0,0.3); border: 2px solid rgba(255,255,255,0.16);
        border-radius: 14px; padding: 10px; color: #fffaf0; cursor: pointer;
        transition: transform 0.14s ease, border-color 0.14s ease;
      }
      .mp-region-card.open {
        background: linear-gradient(135deg, rgba(232,107,53,0.42), rgba(140,42,22,0.52));
        border-color: #ffe066;
        box-shadow: 0 4px 14px rgba(255,140,50,0.28);
      }
      .mp-region-card.open:hover { transform: translateY(-2px); }
      .mp-region-card.locked { opacity: 0.56; cursor: not-allowed; }
      .mp-region-top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 4px; }
      .mp-region-ico { font-size: 22px; }
      .mp-region-pill {
        font-size: 9.5px; font-weight: 900; padding: 2px 6px; border-radius: 999px;
        background: rgba(0,0,0,0.42); color: #dce9ff;
      }
      .mp-region-card.open .mp-region-pill { background: #ffe066; color: #4a1c0b; }
      .mp-region-name { font-size: 13px; font-weight: 900; color: #fffaf0; }
      .mp-region-desc { font-size: 10px; color: #cfe2ff; margin-top: 2px; line-height: 1.3; }
      .mp-opt-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin-bottom: 12px; }
      .mp-opt {
        background: rgba(0,0,0,0.28); border: 1.5px solid rgba(255,255,255,0.18);
        border-radius: 12px; padding: 8px 4px; color: #fff0e6; cursor: pointer;
        font-size: 11px; font-weight: 800;
      }
      .mp-opt.active { border-color: #ffe066; background: rgba(255,224,102,0.22); color: #fff6b3; }
      .mp-modal-actions { display: flex; gap: 8px; justify-content: center; }
      .mp-best-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin-bottom: 9px; }
      .mp-best-card {
        background: rgba(14, 22, 54, 0.56); border: 1.5px solid rgba(255, 224, 130, 0.42);
        border-radius: 12px; padding: 7px 4px; text-align: center;
      }
      .mp-best-lbl { font-size: 9.5px; color: #b9d4ff; font-weight: 800; }
      .mp-best-num { font-size: 14px; font-weight: 900; color: #ffe78a; margin-top: 2px; font-variant-numeric: tabular-nums; }
      .mp-cur-strip {
        font-size: 10.5px; font-weight: 800; color: #dff5ff;
        background: rgba(255, 255, 255, 0.09); border-radius: 10px;
        padding: 5px 8px; margin-bottom: 8px;
      }
      .mp-lb-tabs { display: flex; gap: 5px; margin-bottom: 8px; }
      .mp-lb-tab {
        flex: 1; border: 1.5px solid rgba(255,255,255,0.18); background: rgba(0,0,0,0.24);
        color: #cfe2ff; border-radius: 9px; padding: 5px 4px; font-size: 10.5px; font-weight: 800; cursor: pointer;
      }
      .mp-lb-tab.active { border-color: #ffe066; background: rgba(255,224,102,0.22); color: #fff6b3; }
      .mp-coin-pill {
        display: inline-flex; align-items: center; gap: 3px;
        background: rgba(255, 215, 70, 0.2); border: 1px solid rgba(255, 224, 102, 0.6);
        border-radius: 999px; padding: 1px 7px; color: #ffe78a; font-weight: 900; font-size: 10.5px;
      }
      #mp-shop-modal .mp-card { padding: 12px 14px 12px; }
      #mp-shop-modal h3 { margin-bottom: 4px; }
      #mp-shop-modal .mp-cur-strip { margin-bottom: 6px; padding: 4px 8px; }
      .mp-shop-list {
        margin-bottom: 7px; text-align: center;
      }
      .mp-shop-carousel {
        display: flex; flex-direction: column; align-items: stretch; gap: 5px;
        padding: 8px 10px 9px; border-radius: 16px;
        background: linear-gradient(180deg, rgba(16, 26, 62, 0.86) 0%, rgba(10, 16, 40, 0.92) 100%);
        border: 1.8px solid rgba(255, 224, 130, 0.34);
        box-shadow: inset 0 1px 14px rgba(255, 255, 255, 0.08), 0 8px 20px rgba(0, 0, 0, 0.35);
      }
      .mp-shop-carousel.equipped {
        border-color: #ffe066;
        box-shadow: inset 0 0 20px rgba(255, 224, 102, 0.14), 0 0 18px rgba(255, 224, 102, 0.22);
      }
      .mp-shop-nav {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
      }
      .mp-shop-nav-btn {
        width: 32px; height: 26px; border-radius: 9px; flex-shrink: 0;
        border: 1.5px solid rgba(255, 224, 130, 0.55);
        background: rgba(255, 255, 255, 0.12); color: #fff8dc;
        font-size: 14px; font-weight: 900; cursor: pointer;
        display: flex; align-items: center; justify-content: center;
        transition: background 0.14s ease, transform 0.1s ease;
      }
      .mp-shop-nav-btn:hover:not(:disabled) { background: rgba(255, 224, 102, 0.28); }
      .mp-shop-nav-btn:active:not(:disabled) { transform: scale(0.92); }
      .mp-shop-nav-btn:disabled { opacity: 0.32; cursor: not-allowed; }
      .mp-shop-nav-mid {
        flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: center; gap: 3px;
      }
      .mp-shop-nav-line {
        width: 100%; display: flex; align-items: center; justify-content: center; gap: 6px;
        font-size: 10.5px; font-weight: 900; color: #fde68a;
      }
      .mp-shop-nav-line::before,
      .mp-shop-nav-line::after {
        content: ''; flex: 1; height: 1.5px;
        background: linear-gradient(90deg, transparent, rgba(253, 224, 71, 0.55), transparent);
      }
      .mp-shop-dots {
        display: flex; align-items: center; justify-content: center; gap: 4px; flex-wrap: wrap; max-width: 100%;
      }
      .mp-shop-dot {
        width: 6.5px; height: 6.5px; border-radius: 999px; border: none; padding: 0; cursor: pointer;
        background: rgba(203, 213, 225, 0.34); transition: width 0.16s ease, background 0.16s ease;
      }
      .mp-shop-dot.active { width: 16px; background: #fde047; box-shadow: 0 0 8px rgba(253, 224, 71, 0.7); }
      .mp-shop-dot.eq:not(.active) { background: #8ef55b; }

      .mp-shop-stage {
        position: relative; height: 158px; width: 100%;
        display: flex; align-items: center; justify-content: center;
        overflow: hidden; border-radius: 14px;
        touch-action: pan-y; user-select: none; cursor: grab;
        background: radial-gradient(ellipse 72% 48% at 50% 82%, var(--mp-shop-glow, rgba(253, 224, 71, 0.26)), transparent 74%),
                    radial-gradient(circle at 50% 42%, rgba(255, 255, 255, 0.08), rgba(8, 12, 30, 0.35) 75%);
      }
      .mp-shop-stage:active { cursor: grabbing; }
      .mp-shop-peek {
        position: absolute; top: 50%; width: 96px; height: 110px;
        transform: translateY(-50%) scale(0.84);
        display: flex; align-items: center; justify-content: center;
        opacity: 0.46; filter: brightness(0.74) saturate(0.85);
        background: transparent; border: none; padding: 0; cursor: pointer;
        transition: opacity 0.16s ease, transform 0.16s ease, filter 0.16s ease;
        z-index: 1;
      }
      .mp-shop-peek.left { left: -16px; }
      .mp-shop-peek.right { right: -16px; }
      .mp-shop-peek:hover { opacity: 0.82; filter: brightness(0.95); transform: translateY(-50%) scale(0.92); }
      .mp-shop-peek-img {
        width: 100%; height: 100%; object-fit: contain; pointer-events: none;
        filter: drop-shadow(0 4px 8px rgba(0, 0, 0, 0.55));
      }
      .mp-shop-peek-orb {
        width: 60px; height: 60px; border-radius: 50%;
        display: flex; align-items: center; justify-content: center; font-size: 28px;
        border: 2px solid rgba(255, 255, 255, 0.45);
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.45);
      }
      .mp-shop-hero {
        position: relative; z-index: 2;
        width: 152px; height: 152px;
        display: flex; align-items: center; justify-content: center;
        animation: mpShopSlideIn 0.22s ease-out;
      }
      @keyframes mpShopSlideIn {
        from { opacity: 0.35; transform: scale(0.90); }
        to { opacity: 1; transform: scale(1); }
      }
      .mp-shop-hero-img {
        width: 148px; height: 148px; object-fit: contain; display: block; pointer-events: none;
        filter: drop-shadow(0 10px 16px rgba(0, 0, 0, 0.68));
        animation: mpRecruitSdFloat 2.4s ease-in-out infinite;
      }
      .mp-shop-hero-orb {
        width: 104px; height: 104px; border-radius: 50%;
        display: flex; align-items: center; justify-content: center; font-size: 48px;
        border: 3px solid rgba(255, 251, 235, 0.88);
        box-shadow: 0 0 28px var(--mp-shop-glow, rgba(253, 224, 71, 0.65)), inset 0 2px 10px rgba(255, 255, 255, 0.4);
        animation: mpRecruitPulse 2.2s ease-in-out infinite;
      }
      .mp-shop-hero-badge {
        position: absolute; top: 6px; right: 6px; z-index: 3;
        padding: 2px 8px; border-radius: 999px; font-size: 10px; font-weight: 900;
        background: rgba(46, 204, 113, 0.28); border: 1.5px solid #8ef55b; color: #d9f99d;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
      }
      .mp-shop-hero-el {
        position: absolute; bottom: 6px; left: 8px; z-index: 3;
        padding: 2px 8px; border-radius: 999px; font-size: 10px; font-weight: 900;
        background: rgba(10, 16, 40, 0.78); border: 1px solid rgba(255, 255, 255, 0.25); color: #fff8dc;
      }
      .mp-shop-name-wrap {
        display: flex; flex-direction: column; align-items: center; gap: 4px;
        padding: 2px 4px 2px;
      }
      .mp-shop-name {
        font-size: 19px; font-weight: 900; color: #fffef5; line-height: 1.15;
        display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 6px;
        text-shadow: 0 2px 8px rgba(0, 0, 0, 0.65);
      }
      .mp-shop-submeta {
        display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 5px;
      }
      .mp-shop-skname {
        font-size: 11px; font-weight: 900; color: #fef08a;
        padding: 2px 8px; border-radius: 999px;
        background: rgba(250, 204, 21, 0.16); border: 1px solid rgba(253, 224, 71, 0.48);
      }
      .mp-shop-lv { font-size: 10.5px; font-weight: 900; color: #421c07; background: linear-gradient(180deg, #ffe066, #f59e0b); padding: 2px 7px; border-radius: 999px; }
      .mp-shop-req { font-size: 10.5px; font-weight: 800; color: #ffe78a; background: rgba(0,0,0,0.38); padding: 2px 8px; border-radius: 999px; border: 1px solid rgba(255, 255, 255, 0.14); }
      .mp-shop-req.boosted { color: #a7f3d0; background: rgba(16, 185, 129, 0.24); border: 1px solid rgba(52, 211, 153, 0.5); }

      .mp-shop-divider {
        height: 1.5px; width: 100%; margin: 2px 0 3px;
        background: linear-gradient(90deg, transparent 0%, rgba(255, 224, 130, 0.52) 18%, rgba(255, 224, 130, 0.52) 82%, transparent 100%);
      }
      .mp-shop-desc-box {
        padding: 7px 10px; border-radius: 11px;
        background: rgba(6, 11, 28, 0.52); border: 1px solid rgba(255, 255, 255, 0.1);
        display: flex; flex-direction: column; gap: 4px; align-items: center;
      }
      .mp-shop-desc { font-size: 11.5px; color: #e2eeff; line-height: 1.42; font-weight: 700; }
      .mp-shop-upg-info { font-size: 10.5px; font-weight: 800; color: #7dd3fc; }
      .mp-shop-upg-info.max { color: #fde047; }
      .mp-shop-unlock { font-size: 10px; font-weight: 800; color: #fca5a5; }
      .mp-shop-act {
        display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
        gap: 7px; margin-top: 3px;
      }
      .mp-shop-act button {
        border-radius: 10px; padding: 8px 10px; font-size: 12px; font-weight: 900; cursor: pointer;
        border: 1.5px solid rgba(255,224,130,0.55); background: rgba(255,255,255,0.12); color: #fffaf0;
        white-space: nowrap; text-align: center;
      }
      .mp-shop-act button.buy { background: linear-gradient(180deg, #ffd859, #f09c1a); color: #421c07; border-color: #fff3b0; }
      .mp-shop-act button.buy:disabled { opacity: 0.45; cursor: not-allowed; }
      .mp-shop-act button.eq { background: rgba(46, 204, 113, 0.25); border-color: #8ef55b; color: #b7ff9e; }
      .mp-shop-act button.eq:hover { background: rgba(239, 68, 68, 0.28); border-color: #fca5a5; color: #fecaca; }
      .mp-shop-act button.upg {
        background: linear-gradient(180deg, #38bdf8, #0284c7); color: #ffffff; border-color: #bae6fd;
        font-size: 11.5px; padding: 8px 9px;
      }
      .mp-shop-act button.upg:disabled { opacity: 0.42; cursor: not-allowed; }
      .mp-shop-act button.upg-max {
        background: rgba(253, 224, 71, 0.14); border-color: rgba(253, 224, 71, 0.55); color: #fde047;
        font-size: 11px; padding: 8px 9px; cursor: default;
      }
      .mp-shop-hidden-hint {
        margin-top: 7px; text-align: center; padding: 6px 8px; border-radius: 9px;
        border: 1px dashed rgba(255,255,255,0.18); background: rgba(0,0,0,0.2);
        font-size: 10px; color: #a5bee6; font-weight: 700;
      }
      .mp-skill-grid { flex: 1; display: grid; gap: 4px; grid-template-columns: 1fr; }
      .mp-skill-grid.cols-2 { grid-template-columns: repeat(2, 1fr); }
      .mp-skill-mini {
        position: relative; height: 29px; border-radius: 10px; overflow: hidden;
        background: rgba(14, 22, 54, 0.72); border: 1.5px solid rgba(255, 224, 130, 0.45);
        cursor: pointer; padding: 0; color: #fffaf0; text-align: left;
      }
      .mp-skill-grid.cols-2 .mp-skill-mini { height: 24px; border-radius: 8px; }
      .mp-skill-mini.mp-skill-empty {
        border-style: dashed; border-color: rgba(255, 224, 130, 0.45);
        background: rgba(14, 22, 54, 0.48); color: #fde68a;
      }
      .mp-skill-mini.has-block { border-color: #ffe066; box-shadow: 0 0 10px rgba(255, 224, 102, 0.55); }
      .mp-skill-mini-fill { position: absolute; inset: 0 auto 0 0; opacity: 0.72; transition: width 0.2s ease; }
      .mp-skill-mini-txt {
        position: relative; z-index: 1; height: 100%; padding: 0 7px;
        display: flex; align-items: center; justify-content: space-between; gap: 4px;
        font-size: 10.5px; font-weight: 900; text-shadow: 0 1px 2px rgba(0,0,0,0.75);
      }
      .mp-skill-grid.cols-2 .mp-skill-mini-txt { font-size: 9.8px; padding: 0 6px; }
      .mp-skill-mini-name {
        display: inline-flex; align-items: center; gap: 5px; min-width: 0;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .mp-skill-mini-sd {
        width: 22px; height: 22px; object-fit: contain; flex-shrink: 0;
        filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.8));
      }

      /* Companion Recruitment Celebration Modal (v0.25.0 / SD portraits v0.26.0) */
      #mp-recruit-modal { z-index: 75; }
      .mp-recruit-card {
        position: relative; overflow: hidden; max-width: 348px !important;
        border: 2.5px solid #fde047 !important;
        background: radial-gradient(circle at 50% 24%, rgba(255, 232, 128, 0.28), rgba(24, 34, 78, 0.96) 58%, rgba(12, 18, 44, 0.98) 100%) !important;
        box-shadow: 0 0 38px rgba(253, 224, 71, 0.42), 0 18px 40px rgba(0, 0, 0, 0.65) !important;
        animation: mpRecruitPop 0.34s cubic-bezier(0.22, 1.28, 0.36, 1) both;
      }
      @keyframes mpRecruitPop {
        0% { transform: scale(0.76) translateY(18px); opacity: 0; }
        100% { transform: scale(1) translateY(0); opacity: 1; }
      }
      @keyframes mpRecruitSpin {
        0% { transform: translate(-50%, -50%) rotate(0deg); }
        100% { transform: translate(-50%, -50%) rotate(360deg); }
      }
      @keyframes mpRecruitPulse {
        0%, 100% { transform: scale(1); }
        50% { transform: scale(1.07); }
      }
      @keyframes mpRecruitSdFloat {
        0%, 100% { transform: translateY(0) scale(1); }
        50% { transform: translateY(-5px) scale(1.03); }
      }
      .mp-recruit-sunburst {
        position: absolute; left: 50%; top: 112px; width: 300px; height: 300px; pointer-events: none;
        background: repeating-conic-gradient(from 0deg, rgba(255, 238, 140, 0.16) 0deg 14deg, transparent 14deg 30deg);
        border-radius: 50%; animation: mpRecruitSpin 18s linear infinite; z-index: 0;
        mask-image: radial-gradient(circle, rgba(0,0,0,0.95) 0%, transparent 70%);
        -webkit-mask-image: radial-gradient(circle, rgba(0,0,0,0.95) 0%, transparent 70%);
      }
      .mp-recruit-body { position: relative; z-index: 1; display: flex; flex-direction: column; align-items: center; gap: 7px; }
      .mp-recruit-ribbon {
        display: inline-flex; align-items: center; gap: 5px;
        padding: 4px 12px; border-radius: 999px; font-size: 11px; font-weight: 900; letter-spacing: 0.4px;
        background: linear-gradient(180deg, #fef08a, #f59e0b); color: #451a03;
        box-shadow: 0 3px 12px rgba(245, 158, 11, 0.45);
      }
      .mp-recruit-medallion {
        width: 78px; height: 78px; border-radius: 50%; margin: 4px 0 2px;
        display: flex; align-items: center; justify-content: center; font-size: 38px;
        border: 3px solid #fffbeb; position: relative;
        box-shadow: 0 0 26px var(--mp-rec-glow, rgba(253, 224, 71, 0.72)), inset 0 2px 10px rgba(255,255,255,0.45);
        animation: mpRecruitPulse 2.1s ease-in-out infinite;
      }
      .mp-recruit-medallion.has-sd {
        width: 132px; height: 132px; margin: 6px 0 2px;
        overflow: visible; animation: none;
        border: 3px solid rgba(255, 251, 235, 0.92);
        box-shadow: 0 0 32px var(--mp-rec-glow, rgba(253, 224, 71, 0.75)), inset 0 0 22px rgba(255, 255, 255, 0.25);
      }
      .mp-recruit-sd-img {
        width: 144px; height: 144px; object-fit: contain; display: block;
        transform-origin: center bottom;
        filter: drop-shadow(0 8px 14px rgba(0, 0, 0, 0.65));
        animation: mpRecruitSdFloat 2.1s ease-in-out infinite;
        pointer-events: none;
      }
      .mp-recruit-sd-badge {
        position: absolute; right: 2px; bottom: 2px;
        width: 30px; height: 30px; border-radius: 50%;
        display: flex; align-items: center; justify-content: center; font-size: 16px;
        background: linear-gradient(180deg, rgba(30, 41, 82, 0.96), rgba(15, 23, 52, 0.98));
        border: 2px solid #fffbeb;
        box-shadow: 0 3px 10px rgba(0, 0, 0, 0.6);
      }
      .mp-recruit-el {
        font-size: 10.5px; font-weight: 900; padding: 2px 9px; border-radius: 999px;
        background: rgba(10, 16, 40, 0.72); border: 1px solid rgba(255, 255, 255, 0.25); color: #fff8dc;
      }
      .mp-recruit-name {
        font-size: 22px; font-weight: 900; color: #fffef5; line-height: 1.15;
        text-shadow: 0 2px 10px rgba(250, 204, 21, 0.48), 0 2px 4px rgba(0, 0, 0, 0.75);
      }
      .mp-recruit-skill {
        font-size: 12.5px; font-weight: 900; color: #fef08a;
        padding: 4px 12px; border-radius: 10px;
        background: rgba(250, 204, 21, 0.16); border: 1px solid rgba(253, 224, 71, 0.55);
      }
      .mp-recruit-desc {
        width: 100%; text-align: center; font-size: 11.5px; line-height: 1.45; color: #e2eeff;
        padding: 8px 10px; border-radius: 11px;
        background: rgba(11, 18, 46, 0.68); border: 1px solid rgba(255, 255, 255, 0.14);
      }
      .mp-recruit-status {
        font-size: 11px; font-weight: 800; color: #a7f3d0;
        padding: 5px 10px; border-radius: 9px; width: 100%; text-align: center;
        background: rgba(16, 185, 129, 0.18); border: 1px solid rgba(52, 211, 153, 0.45);
      }
      .mp-recruit-status.roster { color: #fde68a; background: rgba(245, 158, 11, 0.16); border-color: rgba(251, 191, 36, 0.45); }
      .mp-set-row {
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
        padding: 10px 12px; border-radius: 12px; background: rgba(14, 22, 54, 0.56);
        border: 1.5px solid rgba(255, 255, 255, 0.14); margin-bottom: 8px; text-align: left;
      }
      .mp-set-row strong { display: block; font-size: 12px; color: #fffaf0; }
      .mp-dbg-fab {
        background: linear-gradient(180deg, #10b981, #047857) !important;
        border-color: #6ee7b7 !important;
        color: #ecfdf5 !important;
      }
      .mp-dbg-sec {
        background: rgba(15, 23, 42, 0.55);
        border: 1px solid rgba(148, 163, 184, 0.25);
        border-radius: 10px;
        padding: 8px 9px;
        margin-bottom: 8px;
        text-align: left;
      }
      .mp-dbg-sec-title {
        font-size: 11px;
        font-weight: 900;
        color: #6ee7b7;
        margin-bottom: 6px;
        letter-spacing: 0.2px;
      }
      .mp-dbg-row {
        display: flex;
        gap: 5px;
        flex-wrap: wrap;
        align-items: center;
        margin-bottom: 5px;
      }
      .mp-dbg-row:last-child { margin-bottom: 0; }
      .mp-dbg-sel {
        flex: 1;
        min-width: 100px;
        background: rgba(15, 23, 42, 0.9);
        color: #f8fafc;
        border: 1px solid rgba(148, 163, 184, 0.45);
        border-radius: 8px;
        padding: 5px 7px;
        font-size: 11px;
        font-weight: 700;
      }
      .mp-dbg-btn {
        padding: 5px 8px !important;
        font-size: 11px !important;
        line-height: 1.2 !important;
        flex-shrink: 0;
      }
      .mp-set-row small { display: block; font-size: 10px; color: #b9d4ff; margin-top: 1px; }
      .mp-btn-danger {
        background: linear-gradient(180deg, #ff6b6b, #c92a2a);
        color: #fff; border-color: #ffc9c9;
      }
      .mp-unlock-chips {
        display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; margin: 10px 0 12px;
      }
      .mp-unlock-chip {
        display: inline-flex; align-items: center; gap: 4px;
        padding: 4px 9px; border-radius: 999px; font-size: 11px; font-weight: 900;
        background: rgba(255, 224, 102, 0.16); border: 1.5px solid #ffe066; color: #fff6b3;
      }
      .mp-gimmick-list {
        display: flex; flex-direction: column; gap: 7px; overflow-y: auto; max-height: 345px; padding: 2px 2px 8px; text-align: left;
      }
      .mp-gimmick-card {
        display: flex; gap: 9px; align-items: flex-start;
        background: rgba(0, 0, 0, 0.3); border: 1.5px solid rgba(255, 255, 255, 0.16);
        border-radius: 12px; padding: 8px 9px;
      }
      .mp-gimmick-card.helpful { border-color: rgba(253, 224, 71, 0.45); background: rgba(253, 224, 71, 0.08); }
      .mp-gimmick-card.locked { border-style: dashed; opacity: 0.72; align-items: center; }
      .mp-gimmick-preview {
        flex: 0 0 auto; display: flex; flex-direction: column; align-items: center; gap: 3px;
      }
      .mp-gimmick-preview canvas { display: block; border-radius: 8px; }
      .mp-gimmick-body { flex: 1; min-width: 0; }
      .mp-gimmick-head {
        display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-bottom: 3px;
      }
      .mp-gimmick-name { font-size: 12px; font-weight: 900; color: #fffaf0; }
      .mp-gimmick-wave {
        font-size: 9.5px; font-weight: 900; padding: 2px 6px; border-radius: 999px;
        background: rgba(255, 255, 255, 0.14); color: #ffe78a; white-space: nowrap;
      }
      .mp-gimmick-desc { font-size: 10.5px; line-height: 1.42; color: #dbe9ff; }
      .mp-gimmick-tip { font-size: 10px; line-height: 1.38; color: #fef08a; margin-top: 3px; font-weight: 700; }
      .mp-tut-preview-row {
        display: flex; justify-content: center; align-items: center; gap: 14px; margin: 8px 0 10px;
      }
      .mp-tut-preview-item {
        display: flex; flex-direction: column; align-items: center; gap: 3px;
        background: rgba(0, 0, 0, 0.28); border: 1.5px solid rgba(255, 255, 255, 0.16);
        border-radius: 12px; padding: 7px 10px;
      }
      .mp-tut-preview-item span { font-size: 9.5px; font-weight: 800; color: #cfe2ff; }
      .mp-tut-box {
        text-align: left; background: rgba(0, 0, 0, 0.28); border: 1.5px solid rgba(255, 255, 255, 0.14);
        border-radius: 11px; padding: 9px 11px; margin-bottom: 10px; display: flex; flex-direction: column; gap: 5px;
      }
      .mp-tut-row { font-size: 11px; line-height: 1.44; color: #e2eeff; }
      .mp-tut-row strong { color: #ffe78a; }
      .mp-stage-list {
        display: flex; flex-direction: column; gap: 7px; overflow-y: auto; max-height: 360px; padding: 2px 2px 6px; text-align: left;
      }
      .mp-stage-card {
        display: flex; align-items: center; gap: 10px;
        background: linear-gradient(180deg, rgba(24, 38, 78, 0.85), rgba(14, 24, 54, 0.92));
        border: 1.8px solid rgba(255, 255, 255, 0.2); border-radius: 13px;
        padding: 8px 10px; cursor: pointer; text-align: left; color: #fffaf0;
        transition: transform 0.12s ease, border-color 0.15s ease, box-shadow 0.15s ease;
      }
      .mp-stage-card:hover { transform: translateY(-1px); border-color: #ffe066; box-shadow: 0 4px 14px rgba(255, 214, 70, 0.22); }
      .mp-stage-card.cleared { border-color: rgba(134, 239, 172, 0.55); }
      .mp-stage-card.active-run { border-color: #fde047; box-shadow: 0 0 12px rgba(253, 224, 71, 0.35); }
.mp-stage-card.expanded { border-color: #fde047; border-bottom-left-radius: 4px; border-bottom-right-radius: 4px; }
.mp-substage-row {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 5px;
  padding: 7px 6px 8px;
  margin: -3px 0 6px;
  background: rgba(15, 23, 42, 0.72);
  border: 1.5px solid rgba(253, 224, 71, 0.45);
  border-top: none;
  border-radius: 0 0 11px 11px;
}
.mp-sub-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding: 7px 2px;
  border-radius: 8px;
  border: 1.5px solid rgba(148, 163, 184, 0.35);
  background: rgba(30, 41, 59, 0.9);
  color: #f8fafc;
  font-size: 11.5px;
  font-weight: 800;
  cursor: pointer;
  transition: transform 0.1s, border-color 0.12s, background 0.12s;
}
.mp-sub-btn:hover:not(:disabled) { transform: translateY(-1px); border-color: #fde047; background: rgba(51, 65, 85, 0.95); }
.mp-sub-btn.cleared { border-color: rgba(134, 239, 172, 0.7); background: rgba(20, 83, 45, 0.55); color: #dcfce7; }
.mp-sub-btn.boss { border-color: rgba(251, 191, 36, 0.65); }
.mp-sub-btn.locked { opacity: 0.42; cursor: not-allowed; }
.mp-sub-tag { font-size: 9px; font-weight: 700; color: #fde68a; line-height: 1; }
      .mp-stage-thumb {
        width: 46px; height: 46px; border-radius: 11px; flex: 0 0 auto;
        background: radial-gradient(circle at 50% 42%, rgba(255, 255, 255, 0.18), rgba(0, 0, 0, 0.38));
        border: 1.5px solid rgba(255, 255, 255, 0.18); display: flex; align-items: center; justify-content: center; overflow: hidden;
      }
      .mp-stage-thumb img { width: 42px; height: 42px; object-fit: contain; }
      .mp-stage-info { flex: 1; min-width: 0; }
      .mp-stage-name { font-size: 13px; font-weight: 900; color: #fffaf0; display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
      .mp-stage-sub { font-size: 10.5px; color: #b9d4ff; margin-top: 2px; line-height: 1.35; }
      .mp-stage-pill {
        font-size: 9.5px; font-weight: 900; padding: 2px 6px; border-radius: 999px;
        background: rgba(255, 255, 255, 0.14); color: #ffe78a;
      }
      .mp-stage-pill.clear { background: rgba(34, 197, 94, 0.25); color: #86efac; border: 1px solid rgba(134, 239, 172, 0.45); }
      .mp-stage-pill.playing { background: rgba(250, 204, 21, 0.25); color: #fef08a; border: 1px solid rgba(253, 224, 71, 0.55); }
      .mp-stage-go {
        flex: 0 0 auto; padding: 6px 10px; border-radius: 9px; font-size: 11px; font-weight: 900;
        background: linear-gradient(180deg, #ffe066, #f59e0b); color: #3b1904; border: 1.5px solid #fff6c2;
      }
      .mp-stage-hint {
        text-align: center; padding: 8px 10px; border-radius: 10px;
        border: 1px dashed rgba(255, 255, 255, 0.2); background: rgba(0, 0, 0, 0.22);
        font-size: 10.5px; color: #b9d4ff; font-weight: 700; margin-top: 2px;
      }

      /* v0.21.0: RisuAI Reply Arrival Banner, Pre-start Ticket Picker & 4-Color Strip */
      .mp-reply-banner {
        display: none; align-items: center; justify-content: space-between; gap: 8px;
        width: 100%; border: none; border-bottom: 1.5px solid rgba(255,255,255,0.16);
        padding: 6px 12px; font-size: 11px; font-weight: 900; text-align: left;
        cursor: pointer; transition: filter 0.15s ease, transform 0.1s ease;
      }
      .mp-reply-banner.show { display: flex; }
      .mp-reply-banner.generating {
        background: linear-gradient(90deg, rgba(14, 116, 144, 0.92), rgba(30, 64, 175, 0.92));
        color: #e0f2fe; border-bottom-color: rgba(125, 211, 252, 0.45);
      }
      .mp-reply-banner.arrived {
        background: linear-gradient(90deg, #10b981 0%, #059669 55%, #f59e0b 100%);
        color: #fffef5; border-bottom-color: #fef08a;
        box-shadow: 0 3px 14px rgba(16, 185, 129, 0.48);
        animation: mpReplyPulse 1.35s ease-in-out infinite;
      }
      .mp-reply-banner.arrived:hover { filter: brightness(1.08); }
      .mp-reply-banner.arrived:active { transform: scale(0.99); }
      .mp-reply-dot {
        width: 8px; height: 8px; border-radius: 999px; flex-shrink: 0;
        background: #7dd3fc; box-shadow: 0 0 8px #7dd3fc;
        animation: mpDotBlink 1s ease-in-out infinite;
      }
      .mp-reply-banner.arrived .mp-reply-dot {
        background: #fef08a; box-shadow: 0 0 10px #fef08a;
      }
      .mp-reply-text { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .mp-reply-cta {
        flex-shrink: 0; font-size: 10px; font-weight: 900; padding: 2px 7px; border-radius: 999px;
        background: rgba(0, 0, 0, 0.28); color: #fef9c3; border: 1px solid rgba(255,255,255,0.3);
      }
      @keyframes mpReplyPulse {
        0%, 100% { filter: brightness(1); }
        50% { filter: brightness(1.12); }
      }
      @keyframes mpDotBlink {
        0%, 100% { opacity: 1; transform: scale(1); }
        50% { opacity: 0.42; transform: scale(0.8); }
      }

      .mp-turn0-bar {
        display: none; align-items: center; justify-content: space-between; gap: 5px;
        margin: 0 10px 5px; padding: 5px 8px; border-radius: 12px;
        background: linear-gradient(90deg, rgba(30, 41, 82, 0.88), rgba(49, 46, 129, 0.78));
        border: 1.5px solid rgba(253, 224, 71, 0.48);
      }
      .mp-turn0-bar.show { display: flex; }
      .mp-turn0-lbl {
        font-size: 10px; font-weight: 900; color: #fde68a; white-space: nowrap; flex-shrink: 0;
      }
      .mp-turn0-btns { display: flex; gap: 4px; flex: 1; justify-content: flex-end; min-width: 0; }
      .mp-t0-btn {
        display: inline-flex; align-items: center; gap: 3px;
        border: 1.5px solid rgba(253, 224, 71, 0.55); border-radius: 9px;
        background: rgba(255, 224, 102, 0.16); color: #fffaf0;
        padding: 3px 7px; font-size: 10.5px; font-weight: 900; cursor: pointer; white-space: nowrap;
      }
      .mp-t0-btn:hover:not(:disabled) { background: rgba(255, 224, 102, 0.3); transform: translateY(-1px); }
      .mp-t0-btn:disabled { opacity: 0.36; cursor: not-allowed; }

      .mp-ticket-picker {
        background: rgba(15, 23, 54, 0.62); border: 1.5px solid rgba(253, 224, 71, 0.36);
        border-radius: 12px; padding: 7px 8px; margin-bottom: 8px; text-align: left;
      }
      .mp-ticket-head {
        display: flex; align-items: center; justify-content: space-between; gap: 6px;
        font-size: 10px; font-weight: 900; color: #fde68a; margin-bottom: 5px;
      }
      .mp-ticket-sub { font-size: 9px; font-weight: 700; color: #b9d4ff; }
      .mp-ticket-row { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 5px; }
      .mp-ticket-chip {
        display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px;
        padding: 5px 4px; border-radius: 9px; cursor: pointer;
        border: 1.5px solid rgba(255, 255, 255, 0.2); background: rgba(255, 255, 255, 0.08);
        color: #f8fafc; font-size: 10.5px; font-weight: 900; transition: all 0.12s ease;
      }
      .mp-ticket-chip:hover:not(:disabled) { border-color: #fde047; background: rgba(253, 224, 71, 0.16); }
      .mp-ticket-chip.active {
        border-color: #ffe066; background: linear-gradient(180deg, rgba(253, 224, 71, 0.34), rgba(245, 158, 11, 0.28));
        box-shadow: 0 0 10px rgba(253, 224, 71, 0.38); color: #fffef0;
      }
      .mp-ticket-chip:disabled { opacity: 0.38; cursor: not-allowed; }
      .mp-ticket-cnt { font-size: 9px; font-weight: 800; color: #fde68a; }
      .mp-color-strip {
        display: inline-flex; align-items: center; gap: 2px; flex-shrink: 0;
        padding: 0 6px; height: 29px; border-radius: 10px;
        background: rgba(14, 22, 54, 0.72); border: 1.5px solid rgba(255, 255, 255, 0.2);
        font-size: 11px; letter-spacing: 0.5px;
      }

      /* Interactive 3-step live onboarding coach bar & spotlight dimming */
      .mp-coach-dim {
        position: absolute; inset: 0; z-index: 17;
        background: radial-gradient(circle at 50% 45%, rgba(4, 8, 22, 0.60) 0%, rgba(3, 6, 18, 0.80) 100%);
        pointer-events: none;
        opacity: 0;
        transition: opacity 0.24s ease;
      }
      .mp-coach-dim.show { opacity: 1; }
      .mp-coach-pins {
        position: absolute; inset: 0; z-index: 20;
        pointer-events: none; overflow: visible;
      }
      .mp-coach-pin {
        position: absolute;
        transform: translate(-50%, 0);
        display: inline-flex; align-items: center; gap: 4px;
        padding: 5px 11px; border-radius: 999px;
        background: linear-gradient(180deg, #fff7ae 0%, #facc15 55%, #f59e0b 100%);
        border: 2px solid #ffffff;
        color: #2d1103; font-size: 11px; font-weight: 900; line-height: 1.15;
        white-space: nowrap;
        box-shadow: 0 6px 18px rgba(0, 0, 0, 0.65), 0 0 20px rgba(253, 224, 71, 0.85);
        animation: mpCoachPinBob 0.95s ease-in-out infinite;
      }
      .mp-coach-pin.look {
        background: linear-gradient(180deg, #e0f2fe 0%, #38bdf8 55%, #0284c7 100%);
        color: #062138;
        box-shadow: 0 6px 18px rgba(0, 0, 0, 0.65), 0 0 20px rgba(56, 189, 248, 0.85);
      }
      .mp-coach-pin.arrow-up::before,
      .mp-coach-pin.arrow-down::after {
        content: '';
        position: absolute; left: var(--mp-tip-x, 50%);
        transform: translateX(-50%);
        width: 0; height: 0;
        border-left: 7px solid transparent;
        border-right: 7px solid transparent;
      }
      .mp-coach-pin.arrow-up::before {
        top: -8px;
        border-bottom: 8px solid #fff7ae;
      }
      .mp-coach-pin.look.arrow-up::before {
        border-bottom-color: #e0f2fe;
      }
      .mp-coach-pin.arrow-down::after {
        bottom: -8px;
        border-top: 8px solid #f59e0b;
      }
      .mp-coach-pin.look.arrow-down::after {
        border-top-color: #0284c7;
      }
      @keyframes mpCoachPinBob {
        0%, 100% { transform: translate(-50%, 0); }
        50% { transform: translate(-50%, -5px); }
      }
      @keyframes mpCoachSpotPulse {
        0%, 100% {
          box-shadow: 0 0 0 3px #fde047, 0 0 20px 3px rgba(253, 224, 71, 0.72);
        }
        50% {
          box-shadow: 0 0 0 4.5px #fffbeb, 0 0 32px 7px rgba(250, 204, 21, 0.96);
        }
      }
      .mp-coach-bar {
        display: none; flex-direction: column; gap: 5px;
        position: relative; z-index: 19;
        margin: 0 10px 5px; padding: 8px 10px; border-radius: 14px;
        background: linear-gradient(135deg, rgba(24, 48, 122, 0.98), rgba(45, 38, 118, 0.98));
        border: 2.2px solid #fde047;
        box-shadow: 0 8px 26px rgba(0, 0, 0, 0.62), 0 0 22px rgba(253, 224, 71, 0.36);
        animation: mpCoachIn 0.22s ease-out;
      }
      .mp-coach-bar.show { display: flex; }
      @keyframes mpCoachIn {
        from { opacity: 0; transform: translateY(-4px); }
        to { opacity: 1; transform: translateY(0); }
      }
      .mp-coach-top {
        display: flex; align-items: flex-start; gap: 6px;
      }
      .mp-coach-step {
        flex-shrink: 0; font-size: 9.5px; font-weight: 900; padding: 2px 7px; border-radius: 999px;
        background: linear-gradient(180deg, #ffe066, #f59e0b); color: #3b1905; margin-top: 1px;
        box-shadow: 0 2px 6px rgba(0,0,0,0.3);
      }
      .mp-coach-msg {
        flex: 1; min-width: 0; font-size: 10.8px; font-weight: 800; line-height: 1.4; color: #fffef5;
      }
      .mp-coach-msg b { color: #fef08a; }
      .mp-coach-actions {
        display: flex; align-items: center; justify-content: flex-end; gap: 5px;
      }
      .mp-coach-actions .mp-btn {
        padding: 3px 8px; font-size: 10px; border-radius: 8px;
      }
      .mp-coach-link {
        margin-right: auto; background: transparent !important; border: none !important;
        color: #bae6fd !important; text-decoration: underline; padding: 2px 4px !important;
        font-size: 9.8px !important; cursor: pointer;
      }
      .mp-coach-focus {
        position: relative !important;
        z-index: 18 !important;
        border-color: #fde047 !important;
        animation: mpCoachSpotPulse 1.25s ease-in-out infinite !important;
      }
      #mp-char-pill.mp-coach-focus {
        display: inline-block; max-width: 100%;
        padding: 3px 8px; border-radius: 999px;
        background: linear-gradient(135deg, #1e3a8a, #312e81);
        border: 2px solid #fde047 !important;
        color: #fffef5 !important; font-weight: 900;
      }
    `;
    document.head.appendChild(style);
  }

  function buildUI() {
    if (uiInitialized) return;
    uiInitialized = true;
    injectStyles();

    document.body.innerHTML = `
      <div class="mp-backdrop" id="mp-backdrop">
        <div class="mp-shell" id="mp-shell">
          <canvas id="mp-fx-canvas"></canvas>
          <div class="mp-coach-dim" id="mp-coach-dim"></div>
          <div class="mp-coach-pins" id="mp-coach-pins"></div>

          <div class="mp-header">
            <div style="min-width:0;">
              <div class="mp-title" id="mp-header-title">✨ 퍼즐온리 블라스트</div>
              <div class="mp-sub" id="mp-char-pill">💬 채팅 대기 중 · 답장 완료 시 🎟️ 이용권 +1</div>
            </div>
            <div class="mp-head-btns">
              <button class="mp-btn" id="mp-stage-quick-btn" title="스테이지 선택">🗺️</button>
              <button class="mp-btn" id="mp-home-btn" title="시작 화면으로">🏠</button>
              <button class="mp-btn" id="mp-shop-btn" title="동료 영입 & 강화">🤝</button>
              <button class="mp-btn" id="mp-codex-btn" title="몬스터 도감">📖</button>
              <button class="mp-btn mp-dbg-fab" id="mp-debug-btn" title="디버그 패널" style="display:none;">🛠️</button>
              <button class="mp-btn" id="mp-settings-btn" title="설정 (소리 · 초기화)">⚙️</button>
              <button class="mp-btn mp-btn-gold" id="mp-close-btn">채팅으로</button>
            </div>
          </div>

          <button class="mp-reply-banner" id="mp-reply-banner" type="button" title="클릭해서 채팅으로 바로 돌아가기">
            <span class="mp-reply-dot"></span>
            <span class="mp-reply-text" id="mp-reply-text">⏳ 답장 생성 중...</span>
            <span class="mp-reply-cta" id="mp-reply-cta">채팅으로 →</span>
          </button>

          <div class="mp-hero-bar" id="mp-hero-bar">
            <div class="mp-sub-stats" style="flex:1;justify-content:flex-start;gap:8px;flex-wrap:wrap;">
              <span class="mp-coin-pill" id="mp-coin-label">🪙 0</span>
              <span id="mp-score-label">0 pts</span>
              <span class="mp-shield-pill" id="mp-shield-pill" style="display:none;">🛡️×0</span>
              <span class="mp-shield-pill" id="mp-buff-pill" style="display:none;background:rgba(250,204,21,0.24);border-color:#fde047;color:#fef08a;">🌟 강화</span>
            </div>
            <div class="mp-kill-box" style="display:flex;align-items:center;gap:6px;">
              <span id="mp-kill-val">🏆 0마리</span>
              <span class="mp-kill-sub" id="mp-best-val">S.0/5 · 🗺️0/15</span>
            </div>
          </div>

          <div class="mp-meadow" id="mp-meadow">
            <div class="mp-wave-stack" id="mp-wave-stack">
              <div class="mp-wave-badge" id="mp-wave-badge">🌶️ 칠리 사막 1</div>
              <div class="mp-wave-badge mp-wave-sub-badge" id="mp-wave-sub-badge">Wave 1/3</div>
            </div>
            <div class="mp-target-tip" id="mp-target-tip">🎯 자동 (터치 집중)</div>
            <div class="mp-mon-row count-3" id="mp-mon-row"></div>
          </div>

          <div class="mp-battle-strip" id="mp-battle-strip">
            <div class="mp-heart-box" id="mp-hero-heart" title="남은 피격 횟수 (적 공격 1회당 -1)">
              <span class="mp-heart-shield-tag" id="mp-heart-shield">🛡️×0</span>
              <div class="mp-heart-svg-wrap">
                <svg class="mp-heart-svg" viewBox="0 0 44 40" aria-hidden="true">
                  <defs>
                    <linearGradient id="mpHeartGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stop-color="#ff6b8b"/>
                      <stop offset="52%" stop-color="#ef233c"/>
                      <stop offset="100%" stop-color="#9b0d24"/>
                    </linearGradient>
                  </defs>
                  <path d="M22 37.5C22 37.5 4.5 26.2 4.5 13.6C4.5 7.7 9.1 3.2 14.8 3.2C18.1 3.2 20.8 4.8 22 7.2C23.2 4.8 25.9 3.2 29.2 3.2C34.9 3.2 39.5 7.7 39.5 13.6C39.5 26.2 22 37.5 22 37.5Z" fill="url(#mpHeartGrad)" stroke="#ffd6de" stroke-width="2"/>
                  <ellipse cx="14.5" cy="11.2" rx="4.2" ry="2.3" transform="rotate(-24 14.5 11.2)" fill="rgba(255,255,255,0.34)"/>
                </svg>
                <span class="mp-heart-num" id="mp-hp-cur">3</span>
              </div>
              <span class="mp-heart-sub" id="mp-hp-max">HP 3/3</span>
            </div>

            <div class="mp-turn-banner" id="mp-turn-banner" title="클릭하면 다음 공격 몬스터를 집중 타격합니다!">
              <div class="mp-tb-main">
                <div class="mp-tb-avatar" id="mp-tb-avatar">⚔️</div>
                <div class="mp-tb-info">
                  <div class="mp-tb-headline">
                    <span class="mp-tb-name" id="mp-tb-name">몬스터</span>
                    <span class="mp-tb-verb">공격까지</span>
                    <span class="mp-tb-gm" id="mp-tb-gm"></span>
                  </div>
                  <div class="mp-tb-queue" id="mp-tb-queue">교대 공격 대기 중</div>
                </div>
                <div class="mp-tb-count" id="mp-tb-count">5턴</div>
              </div>
              <div class="mp-tb-track">
                <div class="mp-tb-fill" id="mp-tb-fill" style="width:100%"></div>
              </div>
            </div>
          </div>

          <div class="mp-coach-bar" id="mp-coach-bar">
            <div class="mp-coach-top">
              <span class="mp-coach-step" id="mp-coach-step">1/3</span>
              <div class="mp-coach-msg" id="mp-coach-msg"></div>
            </div>
            <div class="mp-coach-actions">
              <button class="mp-btn mp-coach-link" id="mp-coach-guide" type="button">📄 전체 규칙</button>
              <button class="mp-btn" id="mp-coach-skip" type="button">건너뛰기</button>
              <button class="mp-btn mp-btn-gold" id="mp-coach-next" type="button">다음 →</button>
            </div>
          </div>

          <div class="mp-turn0-bar" id="mp-turn0-bar">
            <span class="mp-turn0-lbl">🎟️ 시작 이용권</span>
            <div class="mp-turn0-btns" id="mp-turn0-btns"></div>
          </div>

          <div class="mp-board-wrap">
            <div class="mp-board-stage" id="mp-board-stage">
              <canvas id="mp-canvas"></canvas>
              <div class="mp-board-danger" id="mp-board-danger"></div>
            </div>
          </div>

          <div class="mp-footer">
            <div class="mp-skill-row">
              <div class="mp-skill-grid" id="mp-skill-grid" title="클릭해 동료 영입 & 강화 · 동행 편성"></div>
              <div class="mp-color-strip" id="mp-color-strip" title="현재 4색 보드 구성 (동행 동료 → 약점 → 기타)"></div>
              <button class="mp-btn" id="mp-restart-btn" title="다시 시작">↻</button>
            </div>
          </div>

          <!-- Monster & Gimmick Codex Modal -->
          <div class="mp-modal" id="mp-codex-modal">
            <div class="mp-card" style="max-width:396px;max-height:86%;display:flex;flex-direction:column;">
              <h3>📖 도감 <span id="mp-codex-count" style="font-size:12px;color:#cfe2ff;"></span></h3>
              <div class="mp-lb-tabs" id="mp-codex-tabs" style="margin-bottom:8px;">
                <button class="mp-lb-tab active" data-tab="monsters">🐾 몬스터</button>
                <button class="mp-lb-tab" data-tab="gimmicks">✨ 기믹</button>
              </div>
              <p id="mp-codex-sub" style="margin-bottom:8px;">만난 적 있는 몬스터만 기록돼요. 5대 약점(💧물 · 🌙어둠 · 🔥불 · 🍃풀 · ✨빛)을 노려보세요!</p>
              <div id="mp-codex-grid" style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;overflow-y:auto;padding:2px 2px 10px;max-height:345px;"></div>
              <div class="mp-gimmick-list" id="mp-codex-gimmick-list" style="display:none;"></div>
              <div class="mp-modal-actions">
                <button class="mp-btn mp-btn-gold" id="mp-codex-close">닫기</button>
              </div>
            </div>
          </div>

          <!-- Companion Recruit & Upgrade Modal -->
          <div class="mp-modal" id="mp-shop-modal">
            <div class="mp-card" style="max-width:396px;">
              <h3>🤝 동료 영입 & 강화</h3>
              <p style="margin-bottom:8px;">동료는 1명까지 동행 가능하며 영입한 동료는 코인을 이용하여 강화할 수 있습니다.</p>
              <div class="mp-cur-strip" id="mp-shop-coins">🪙 보유 코인: 0 · 동행 중인 동료 없음</div>
              <div class="mp-shop-list" id="mp-shop-list"></div>
              <div class="mp-modal-actions">
                <button class="mp-btn mp-btn-gold" id="mp-shop-close">닫기</button>
              </div>
            </div>
          </div>

          <!-- Settings Modal -->
          <div class="mp-modal" id="mp-settings-modal">
            <div class="mp-card" style="max-width:360px;">
              <h3>⚙️ 설정</h3>
              <p style="margin-bottom:10px;">효과음 및 저장된 게임 진행 상황을 관리할 수 있습니다.</p>
              <div class="mp-set-row">
                <div>
                  <strong>🔊 효과음</strong>
                  <small>블록 파괴·동료·몬스터·답장 알림 사운드 켜기/끄기</small>
                </div>
                <button class="mp-btn" id="mp-set-sound-btn">🔊 켜짐</button>
              </div>
              <div class="mp-set-row">
                <div>
                  <strong>📖 기본 튜토리얼</strong>
                  <small>게임의 기본 규칙과 조작법을 다시 확인</small>
                </div>
                <button class="mp-btn" id="mp-set-tut-btn">보기</button>
              </div>
              <div class="mp-set-row">
                <div>
                  <strong>🛠️ 디버그 모드</strong>
                  <small>팝업·기믹·보스·스테이지·재화·답장 알림을 자유롭게 테스트</small>
                </div>
                <button class="mp-btn" id="mp-set-debug-btn">꺼짐</button>
              </div>
              <div class="mp-set-row">
                <div>
                  <strong>🗑️ 진행 상황 초기화</strong>
                  <small>코인·이용권·동료·강화·도감·진행 중인 판을 모두 초기화</small>
                </div>
                <button class="mp-btn mp-btn-danger" id="mp-set-reset-btn">초기화</button>
              </div>
              <div class="mp-modal-actions" style="margin-top:10px;">
                <button class="mp-btn mp-btn-gold" id="mp-settings-close">닫기</button>
              </div>
            </div>
          </div>

          <!-- Skill Unlock Popup Modal -->
          <div class="mp-modal" id="mp-unlock-modal">
            <div class="mp-card" style="max-width:356px;">
              <h3 id="mp-unlock-title">🎉 새 동료 합류/해금!</h3>
              <p id="mp-unlock-desc" style="font-size:12.5px;color:#fff6b3;font-weight:800;margin-bottom:4px;"></p>
              <div class="mp-unlock-chips" id="mp-unlock-chips"></div>
              <div class="mp-modal-actions">
                <button class="mp-btn" id="mp-unlock-shop">🤝 동료 영입 & 강화</button>
                <button class="mp-btn mp-btn-gold" id="mp-unlock-close">확인</button>
              </div>
            </div>
          </div>

          <!-- Companion Recruitment Celebration Modal (v0.25.1) -->
          <div class="mp-modal" id="mp-recruit-modal">
            <div class="mp-card mp-recruit-card">
              <div class="mp-recruit-sunburst"></div>
              <div class="mp-recruit-body">
                <div class="mp-recruit-ribbon" id="mp-recruit-ribbon">✨ NEW COMPANION · 동료 영입! ✨</div>
                <div class="mp-recruit-medallion" id="mp-recruit-medallion">🔥</div>
                <div class="mp-recruit-el" id="mp-recruit-el">🔥 불 속성 · 25개</div>
                <div class="mp-recruit-name" id="mp-recruit-name">블레인</div>
                <div class="mp-recruit-skill" id="mp-recruit-skill">⚡ 고유 스킬: 버닝 크래쉬</div>
                <div class="mp-recruit-desc" id="mp-recruit-desc"></div>
                <div class="mp-recruit-status" id="mp-recruit-status">🤝 새로운 동료가 합류했습니다! 바로 동행할까요?</div>
                <div class="mp-modal-actions" style="margin-top:6px;width:100%;display:grid;grid-template-columns:1fr 1fr;gap:8px;">
                  <button class="mp-btn mp-btn-gold" id="mp-recruit-equip" style="padding:9px 10px;font-size:12.5px;">🤝 동행하기</button>
                  <button class="mp-btn" id="mp-recruit-wait" style="padding:9px 10px;font-size:12.5px;">📋 대기시키기</button>
                </div>
              </div>
            </div>
          </div>

          <!-- Basic Game Tutorial Popup Modal -->
          <div class="mp-modal" id="mp-basic-tut-modal">
            <div class="mp-card" style="max-width:372px;max-height:86%;overflow-y:auto;">
              <div style="display:flex;justify-content:center;margin-bottom:4px;">
                <span class="mp-gimmick-wave" style="background:rgba(255,216,77,0.2);border-color:rgba(255,216,77,0.55);color:#ffe78a;">🎮 기본 튜토리얼</span>
              </div>
              <h3>퍼즐온리 블라스트 가이드</h3>
              <p style="font-size:11.5px;color:#fff6b3;font-weight:800;margin-bottom:6px;">리수 답장을 기다리는 틈새 시간에 톡톡 즐기는 4색 퍼즐 RPG!</p>
              <div class="mp-tut-box">
                <div class="mp-tut-row"><strong>❤️ 3하트 체력 &amp; 교대 공격:</strong> 체력은 <b>피격 가능 횟수(3회)</b>로 하트 안에 표시되며 1회 피격마다 <b>1씩 감소</b>합니다! 몬스터들은 중앙 배너 순서대로 <b>5~6턴(후반 4~5턴)마다 교대 공격</b>(보스 단독전은 <b>3턴 고속 공격</b>)하며, 0턴 전 처치 시 <b>공격을 저지</b>할 수 있어요!</div>
                <div class="mp-tut-row"><strong>💬 답장 알림 &amp; 부스터 이용권:</strong> 리수에서 AI 답장이 도착하면 상단 알림 배지가 반짝이며, <b>💣 폭탄 · 🚀 폭죽 · 🌈 무지개 이용권 중 랜덤 1장</b>이 지급됩니다! 스테이지 시작 전(또는 첫 터치 전) 원하는 이용권을 선택해 바로 배치하세요!</div>
                <div class="mp-tut-row"><strong>🤝 동료 1명 동행 &amp; 동적 4색 보드:</strong> <b>동료 영입 &amp; 강화</b>에서 원하는 <b>동료 1명</b>과 동행할 수 있으며, 보드가 <b>동행 동료 속성 → 적 약점 → 기타</b> 순의 <b>4색</b>으로 자동 구성됩니다!</div>
                <div class="mp-tut-row"><strong>🧩 연타 퍼즐 &amp; 특수 아이템:</strong> 같은 색 블록 <b>2개 이상</b>을 연타해 터트리세요! <b>5개(폭죽) · 7개(폭탄) · 9개(무지개)</b> 이상 묶으면 아이템이 생성되며 웨이브가 넘어가도 유지됩니다!</div>
                <div class="mp-tut-row"><strong>⚡ 동료 스킬 블록 &amp; 코인 강화:</strong> 게이지가 가득 차면 보드 위에 <b>동료 스킬 블록</b>이 등장하며 <b>턴 소모 없이 고유 스킬을 외치며 발동</b>됩니다. 1~4랜드 1스테이지 클리어 시 초반 동료가 자동 영입되며, 이후 코인으로 새 동료 영입·강화를 할 수 있어요!</div>
              </div>
              <div class="mp-modal-actions" style="margin-top:10px;">
                <button class="mp-btn mp-btn-gold" id="mp-basic-tut-close">확인 · 바로 플레이!</button>
              </div>
            </div>
          </div>

          <!-- New Gimmick Tutorial Popup Modal -->
          <div class="mp-modal" id="mp-gimmick-modal">
            <div class="mp-card" style="max-width:368px;">
              <div style="display:flex;justify-content:center;margin-bottom:4px;">
                <span class="mp-gimmick-wave" id="mp-gimmick-tut-wave">스테이지 신규 기믹</span>
              </div>
              <h3 id="mp-gimmick-tut-title">✨ 새 기믹 등장!</h3>
              <p id="mp-gimmick-tut-summary" style="font-size:11.5px;color:#fff6b3;font-weight:800;margin-bottom:4px;"></p>
              <div class="mp-tut-preview-row" id="mp-gimmick-tut-previews"></div>
              <div class="mp-tut-box" id="mp-gimmick-tut-body"></div>
              <div class="mp-modal-actions">
                <button class="mp-btn" id="mp-gimmick-tut-codex">📖 기믹 도감</button>
                <button class="mp-btn mp-btn-gold" id="mp-gimmick-tut-close">확인</button>
              </div>
            </div>
          </div>

          <!-- Stage Select Modal -->
          <div class="mp-modal" id="mp-stage-modal">
            <div class="mp-card" style="max-width:392px;">
              <h3>🗺️ 스테이지 선택</h3>
              <p id="mp-stage-sub" style="font-size:11px;color:#fff6b3;font-weight:800;margin-bottom:6px;"></p>
              <div class="mp-ticket-picker" id="mp-stage-tickets"></div>
              <div class="mp-stage-list" id="mp-stage-list"></div>
              <div class="mp-modal-actions" style="margin-top:8px;">
                <button class="mp-btn mp-btn-gold" id="mp-stage-close">닫기</button>
              </div>
            </div>
          </div>

          <!-- Special Gimmick Boss Warning Modal (v0.12.0) -->
          <div class="mp-modal" id="mp-boss-warn-modal">
            <div class="mp-card mp-boss-warn-card" style="max-width:368px;">
              <div style="display:flex;justify-content:center;margin-bottom:4px;">
                <span class="mp-gimmick-wave" id="mp-boss-warn-badge" style="background:rgba(251,146,60,0.24);border-color:rgba(253,224,71,0.7);color:#fef08a;">⚠️ 특수 기믹 보스</span>
              </div>
              <div class="mp-boss-warn-portrait"><img id="mp-boss-warn-img" src="" alt="" draggable="false" /></div>
              <h3 id="mp-boss-warn-title">⚠️ 특수 기믹 보스 등장!</h3>
              <p id="mp-boss-warn-summary" style="font-size:11.5px;color:#fde68a;font-weight:800;margin-bottom:6px;"></p>
              <div class="mp-tut-box" id="mp-boss-warn-body"></div>
              <div class="mp-modal-actions" style="margin-top:10px;">
                <button class="mp-btn mp-btn-gold" id="mp-boss-warn-close">확인 · 보스전 시작!</button>
              </div>
            </div>
          </div>

          <!-- Stage Clear Celebration Modal (v0.11.1) -->
          <div class="mp-modal" id="mp-clear-modal">
            <div class="mp-card mp-clear-card">
              <div class="mp-clear-trophy" id="mp-clear-trophy">🏆</div>
              <div class="mp-clear-badge" id="mp-clear-badge">✨ STAGE CLEAR ✨</div>
              <h3 id="mp-clear-title">🎉 스테이지 클리어 축하합니다!</h3>
              <div class="mp-clear-stats" id="mp-clear-desc"></div>
              <div class="mp-clear-unlock-box" id="mp-clear-unlocks" style="display:none;"></div>
              <div class="mp-unlock-chips" id="mp-clear-skill-chips" style="display:none;margin-top:8px;"></div>
              <div class="mp-ticket-picker" id="mp-clear-tickets" style="margin-top:8px;"></div>
              <div class="mp-modal-actions" style="margin-top:10px;flex-wrap:wrap;">
                <button class="mp-btn" id="mp-clear-shop" style="display:none;">🤝 동료 영입 & 강화</button>
                <button class="mp-btn" id="mp-clear-confirm">🗺️ 스테이지 선택</button>
                <button class="mp-btn mp-btn-gold" id="mp-clear-next" style="display:none;">▶ 다음 스테이지</button>
              </div>
            </div>
          </div>

          <!-- Game Over Modal -->
          <div class="mp-modal" id="mp-over-modal">
            <div class="mp-card">
              <h3 id="mp-over-title">💔 탐험 실패!</h3>
              <p id="mp-over-desc"></p>
              <div class="mp-ticket-picker" id="mp-over-tickets" style="margin-top:8px;"></div>
              <div class="mp-modal-actions" style="flex-wrap:wrap;">
                <button class="mp-btn" id="mp-over-stages">🗺️ 스테이지</button>
                <button class="mp-btn" id="mp-over-home">🏠 메인</button>
                <button class="mp-btn mp-btn-gold" id="mp-over-retry">다시 도전</button>
              </div>
            </div>
          </div>

          <!-- Debug Control Modal -->
          <div class="mp-modal" id="mp-debug-modal">
            <div class="mp-card" style="max-width:404px;max-height:88%;overflow-y:auto;">
              <h3 style="color:#6ee7b7;">🛠️ 디버그 컨트롤 패널</h3>
              <p style="margin-bottom:8px;font-size:11px;color:#cbd5e1;">부스터·기믹·보스·전투·동료·리수 답장까지 원클릭으로 테스트할 수 있습니다.</p>

              <div class="mp-dbg-sec">
                <div class="mp-dbg-sec-title">💬 리수 채팅 · 부스터 이용권 테스트</div>
                <div class="mp-dbg-row">
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-sim-gen">⏳ 답장 생성중</button>
                  <button class="mp-btn mp-dbg-btn mp-btn-gold" id="mp-dbg-sim-reply">💬 답장 도착+이용권</button>
                </div>
                <div class="mp-dbg-row">
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-add-tickets">🎟️ 이용권 각 +3</button>
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-clear-tickets">🗑️ 이용권 초기화</button>
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-reset-turn0">↩️ 첫 턴(T0) 복구</button>
                </div>
              </div>

              <div class="mp-dbg-sec">
                <div class="mp-dbg-sec-title">✨ 보드 · 부스터 · 전투 조작</div>
                <div class="mp-dbg-row">
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-drop-bomb">💣 폭탄</button>
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-drop-rocket">🚀 폭죽</button>
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-drop-rainbow">🌈 무지개</button>
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-charge-skills">⚡ 스킬블록</button>
                </div>
                <div class="mp-dbg-row">
                  <select class="mp-dbg-sel" id="mp-dbg-sel-spawn-gm"></select>
                  <button class="mp-btn mp-dbg-btn mp-btn-gold" id="mp-dbg-spawn-gm">기믹 소환</button>
                </div>
                <div class="mp-dbg-row">
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-enemy-hp1">🎯 적 HP=1</button>
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-add-shield">🛡️ 실드 +3</button>
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-atk-buff">🌟 피해+50%</button>
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-reset-board">🔄 보드 리셋</button>
                </div>
                <div class="mp-dbg-row">
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-heal-full">❤️ 풀회복(3)</button>
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-hp1">💔 HP=1</button>
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-turn1">⏱️ 공격 1턴</button>
                </div>
                <div class="mp-dbg-row">
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-god-btn">🛡️ 무적: 꺼짐</button>
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-kill-wave">⚡ 웨이브 즉사</button>
                </div>
              </div>

              <div class="mp-dbg-sec">
                <div class="mp-dbg-sec-title">🗺️ 스테이지 · 웨이브 이동</div>
                <div class="mp-dbg-row">
                  <select class="mp-dbg-sel" id="mp-dbg-sel-stage"></select>
                  <select class="mp-dbg-sel" id="mp-dbg-sel-sub" style="flex:0 0 68px;min-width:64px;"></select>
                  <select class="mp-dbg-sel" id="mp-dbg-sel-wave" style="flex:0 0 82px;min-width:74px;"></select>
                  <button class="mp-btn mp-dbg-btn mp-btn-gold" id="mp-dbg-warp">이동</button>
                </div>
                <div class="mp-dbg-row">
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-clear-land">🏆 현재 랜드 완주</button>
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-unlock-stages">🔓 전체 스테이지 해금</button>
                </div>
              </div>

              <div class="mp-dbg-sec">
                <div class="mp-dbg-sec-title">🪙 재화 · 동료 · 도감</div>
                <div class="mp-dbg-row">
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-add-coins">+5,000 코인</button>
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-max-skill">⬆️ 동행 동료 MAX</button>
                </div>
                <div class="mp-dbg-row">
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-unlock-skills">🤝 전체 동료 영입</button>
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-unlock-codex">📖 도감 개방</button>
                </div>
              </div>

              <div class="mp-dbg-sec">
                <div class="mp-dbg-sec-title">📢 튜토리얼 · 팝업 미리보기</div>
                <div class="mp-dbg-row">
                  <button class="mp-btn mp-dbg-btn mp-btn-gold" id="mp-dbg-live-tut">🎓 라이브 튜토리얼</button>
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-pop-tut">📄 규칙 요약</button>
                  <button class="mp-btn mp-dbg-btn mp-btn-gold" id="mp-dbg-pop-recruit">🎉 동료 영입</button>
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-pop-unlock">동료 해금</button>
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-pop-clear">완주(+400)</button>
                  <button class="mp-btn mp-dbg-btn" id="mp-dbg-pop-over">탐험 실패</button>
                </div>
                <div class="mp-dbg-row">
                  <select class="mp-dbg-sel" id="mp-dbg-sel-gimmick"></select>
                  <button class="mp-btn mp-dbg-btn mp-btn-gold" id="mp-dbg-pop-gimmick">기믹 팝업</button>
                </div>
                <div class="mp-dbg-row">
                  <select class="mp-dbg-sel" id="mp-dbg-sel-boss"></select>
                  <button class="mp-btn mp-dbg-btn mp-btn-gold" id="mp-dbg-pop-boss">보스 경고</button>
                </div>
              </div>

              <div class="mp-modal-actions" style="margin-top:8px;">
                <button class="mp-btn mp-btn-gold" id="mp-debug-close">닫기</button>
              </div>
            </div>
          </div>

          <!-- Start Screen -->
          <div class="mp-start" id="mp-start-screen">
            <div class="mp-start-inner">
              <div class="mp-start-mons" id="mp-start-mons"></div>
              <div class="mp-start-logo">퍼즐온리<br><span>블라스트</span></div>
              <div class="mp-start-sub">리수 답장 대기 중 톡톡 즐기는 4색 퍼즐 RPG!</div>
              <div class="mp-start-best" id="mp-start-best"></div>
              <div class="mp-start-btns">
                <button class="mp-start-btn main" id="mp-start-play">▶ 시작</button>
                <button class="mp-start-btn" id="mp-start-new" style="display:none;">↻ 새로 시작</button>
                <button class="mp-start-btn mp-dbg-fab" id="mp-start-debug" style="display:none;">🛠️ 디버그 패널</button>
                <div class="mp-start-row" style="grid-template-columns:1fr 1fr;">
                  <button class="mp-start-btn" id="mp-start-shop">🤝 동료 영입&강화</button>
                  <button class="mp-start-btn" id="mp-start-codex">📖 도감</button>
                </div>
                <div class="mp-start-row" style="grid-template-columns:1fr 1fr;">
                  <button class="mp-start-btn" id="mp-start-settings">⚙️ 설정</button>
                  <button class="mp-start-btn quit" id="mp-start-quit">✖ 종료</button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    const shell = document.getElementById('mp-shell');
    const fxCanvas = document.getElementById('mp-fx-canvas');
    const canvas = document.getElementById('mp-canvas');

    fxEngine = new OverlayFxEngine(fxCanvas, shell);
    game = new MonsterPuzzleGame(
      canvas,
      fxEngine,
      {
        onWaveSpawn: (...args) => {
          renderWaveArena(...args);
          if (coachStep === 1 && game && (game.status === 'playing' || game.status === 'animating')) {
            game.tutorialHighlight = game.findBestTutorialCluster();
          }
        },
        onHudUpdate: renderHud,
        onMonsterVisual: triggerMonsterVisual,
        onHeroFlash: triggerHeroBarFlash,
        onArenaKick: triggerArenaKick,
        getMonsterCenter: getMonsterCenterInShell,
        onGameOver: showGameOverModal,
        onSkillsUnlocked: showSkillUnlockModal,
        onGimmickDiscover: queueGimmickTutorial,
        onSpecialBossWave: showSpecialBossModal,
        onPlayerAction: handleTutorialPlayerAction,
        onDeadBoardTap: () => {
          if (game && game.status === 'gameover') {
            openStageSelectModalSafe();
          }
        },
      },
      saveData,
      sound
    );

    // 모바일 대응: 컨테이너가 숨겨져 있거나 애니메이션 중이면 clientWidth가 0/극소값이 되어
    // 보드가 매우 작아지던 버그 수정 → 뷰포트 기반 폴백 + 최소 크기 보장 + 지연 재계산
    fitBoardFn = () => {
      if (!shell || !game) return;
      const rect = shell.getBoundingClientRect();
      const vw = Math.max(document.documentElement.clientWidth || 0, window.innerWidth || 0);
      const vh = Math.max(window.innerHeight || 0, document.documentElement.clientHeight || 0);
      let shellW = Math.round(rect.width || shell.clientWidth || 0);
      if (shellW < 220) {
        if (vw >= 260) shellW = Math.min(vw - 16, 448);
        else {
          if (!game.boardPx || game.boardPx < 260) game.resize(300);
          return;
        }
      }
      const sideReserve = 0; // Heart HP moved to Center Battle Tension Strip
      const maxW = Math.min(Math.max(248, shellW - 20 - sideReserve), 376);
      const minSide = Math.min(maxW, 240);
      const replyShown = document.getElementById('mp-reply-banner')?.classList.contains('show');
      const coachShown = document.getElementById('mp-coach-bar')?.classList.contains('show');
      const turn0Shown = document.getElementById('mp-turn0-bar')?.classList.contains('show');
      const chromeReserve = 378 + (replyShown ? 32 : 0) + (coachShown ? 74 : 0) + (turn0Shown ? 36 : 0);
      const maxH = vh > 520 ? vh - chromeReserve : maxW;
      const size = Math.max(minSide, Math.min(maxW, maxH));
      game.resize(size);
      if (fxEngine) fxEngine.resize();
      if (coachStep > 0) positionCoachPins();
    };
    scheduleFitFn = () => {
      if (!fitBoardFn) return;
      fitBoardFn();
      requestAnimationFrame(() => { if (fitBoardFn) fitBoardFn(); });
      for (const t of [100, 300, 700]) setTimeout(() => { if (fitBoardFn) fitBoardFn(); }, t);
    };
    fitBoardFn();
    window.addEventListener('resize', scheduleFitFn);
    window.addEventListener('orientationchange', scheduleFitFn);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', scheduleFitFn);
    if (typeof ResizeObserver !== 'undefined') {
      resizeObs = new ResizeObserver(() => { if (fitBoardFn) fitBoardFn(); });
      resizeObs.observe(document.getElementById('mp-backdrop'));
    }

    document.getElementById('mp-turn-banner')?.addEventListener('click', () => {
      const nextMon = game?.getNextAttackingMonster?.();
      if (nextMon) game.toggleTargetMonster(nextMon.id);
    });
    document.getElementById('mp-close-btn').addEventListener('click', closeGame);
    document.getElementById('mp-reply-banner')?.addEventListener('click', closeGame);
    document.getElementById('mp-backdrop').addEventListener('click', (e) => {
      if (e.target.id === 'mp-backdrop') closeGame();
    });
    document.getElementById('mp-codex-btn').addEventListener('click', () => {
      renderCodexModal();
      document.getElementById('mp-codex-modal').classList.add('show');
    });
    document.getElementById('mp-codex-tabs').querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => {
        codexTab = btn.dataset.tab === 'gimmicks' ? 'gimmicks' : 'monsters';
        renderCodexModal();
      });
    });
    document.getElementById('mp-codex-close').addEventListener('click', () => {
      document.getElementById('mp-codex-modal').classList.remove('show');
    });
    let settingsResetArmed = false;
    const syncDebugUiVisibility = () => {
      const on = Boolean(saveData.debugMode);
      const hudBtn = document.getElementById('mp-debug-btn');
      const startBtn = document.getElementById('mp-start-debug');
      if (hudBtn) hudBtn.style.display = on ? '' : 'none';
      if (startBtn) startBtn.style.display = on ? '' : 'none';
      const godBtn = document.getElementById('mp-dbg-god-btn');
      if (godBtn && game) {
        godBtn.textContent = game.debugGodMode ? '🛡️ 무적: 켜짐' : '🛡️ 무적: 꺼짐';
        godBtn.classList.toggle('mp-btn-gold', Boolean(game.debugGodMode));
      }
    };
    const renderSettingsModal = () => {
      const sb = document.getElementById('mp-set-sound-btn');
      if (sb) sb.textContent = sound.enabled ? '🔊 켜짐' : '🔇 꺼짐';
      const db = document.getElementById('mp-set-debug-btn');
      if (db) {
        db.textContent = saveData.debugMode ? '🛠️ 켜짐' : '꺼짐';
        db.classList.toggle('mp-btn-gold', Boolean(saveData.debugMode));
      }
      const rb = document.getElementById('mp-set-reset-btn');
      if (rb && !settingsResetArmed) rb.textContent = '초기화';
      syncDebugUiVisibility();
    };
    const openSettings = () => {
      settingsResetArmed = false;
      renderSettingsModal();
      document.getElementById('mp-settings-modal').classList.add('show');
    };
    document.getElementById('mp-settings-btn').addEventListener('click', openSettings);
    document.getElementById('mp-start-settings').addEventListener('click', openSettings);
    document.getElementById('mp-settings-close').addEventListener('click', () => {
      settingsResetArmed = false;
      document.getElementById('mp-settings-modal').classList.remove('show');
    });
    document.getElementById('mp-set-sound-btn').addEventListener('click', async () => {
      sound.enabled = !sound.enabled;
      saveData.soundOn = sound.enabled;
      await saveGameData(saveData);
      renderSettingsModal();
    });
    document.getElementById('mp-set-debug-btn').addEventListener('click', async () => {
      saveData.debugMode = !saveData.debugMode;
      if (!saveData.debugMode && game) game.debugGodMode = false;
      await saveGameData(saveData);
      renderSettingsModal();
    });

    // --- Debug Panel Wiring ---
    const initDebugSelectors = () => {
      const gmSel = document.getElementById('mp-dbg-sel-gimmick');
      const spGmSel = document.getElementById('mp-dbg-sel-spawn-gm');
      if (gmSel && gmSel.options.length === 0) {
        const optsHtml = STAGE_GIMMICKS.map((g) => `<option value="${g.id}">${g.icon} ${g.name} (${g.waveRange})</option>`).join('');
        gmSel.innerHTML = optsHtml;
        if (spGmSel) spGmSel.innerHTML = optsHtml;
      }
      const bossSel = document.getElementById('mp-dbg-sel-boss');
      if (bossSel && bossSel.options.length === 0) {
        bossSel.innerHTML = Object.values(SPECIAL_GIMMICK_BOSSES)
          .map((b) => `<option value="${b.key}">${b.icon} ${b.name} (${b.shortBadge})</option>`)
          .join('');
      }
      const stSel = document.getElementById('mp-dbg-sel-stage');
      if (stSel && stSel.options.length === 0) {
        stSel.innerHTML = STAGES.map((st, idx) => `<option value="${st.id}">${idx + 1}. ${st.icon} ${st.name}</option>`).join('');
      }
      const subSel = document.getElementById('mp-dbg-sel-sub');
      if (subSel && subSel.options.length === 0) {
        subSel.innerHTML = Array.from({ length: LAND_SUBSTAGE_COUNT }, (_, i) => {
          const s = i + 1;
          return `<option value="${s}">${s === LAND_SUBSTAGE_COUNT ? `S.${s}👑` : `S.${s}`}</option>`;
        }).join('');
      }
      const wSel = document.getElementById('mp-dbg-sel-wave');
      if (wSel && wSel.options.length === 0) {
        wSel.innerHTML = Array.from({ length: STAGE_WAVE_COUNT }, (_, i) => {
          const w = i + 1;
          return `<option value="${w}">${w === STAGE_WAVE_COUNT ? `W.${w} (막웨이브)` : `W.${w}`}</option>`;
        }).join('');
      }
    };
    const openDebugModal = () => {
      initDebugSelectors();
      syncDebugUiVisibility();
      const stSel = document.getElementById('mp-dbg-sel-stage');
      const subSel = document.getElementById('mp-dbg-sel-sub');
      const wSel = document.getElementById('mp-dbg-sel-wave');
      if (stSel && game?.currentStageId) stSel.value = game.currentStageId;
      if (subSel && game?.subStage) subSel.value = String(game.subStage);
      if (wSel && game?.waveNum) wSel.value = String(game.waveNum);
      document.getElementById('mp-debug-modal')?.classList.add('show');
    };
    const closeDebugModal = () => {
      document.getElementById('mp-debug-modal')?.classList.remove('show');
    };
    document.getElementById('mp-debug-btn')?.addEventListener('click', openDebugModal);
    document.getElementById('mp-start-debug')?.addEventListener('click', openDebugModal);
    document.getElementById('mp-debug-close')?.addEventListener('click', closeDebugModal);

    // Popups
    document.getElementById('mp-dbg-pop-tut')?.addEventListener('click', () => {
      closeDebugModal();
      document.getElementById('mp-basic-tut-modal')?.classList.add('show');
    });
    document.getElementById('mp-dbg-pop-gimmick')?.addEventListener('click', () => {
      const id = document.getElementById('mp-dbg-sel-gimmick')?.value;
      const info = getStageGimmickById(id);
      if (!info) return;
      closeDebugModal();
      showGimmickTutorialModal(info);
    });
    document.getElementById('mp-dbg-pop-boss')?.addEventListener('click', () => {
      const key = document.getElementById('mp-dbg-sel-boss')?.value;
      const bInfo = SPECIAL_GIMMICK_BOSSES[key];
      if (!bInfo) return;
      closeDebugModal();
      showSpecialBossModal(bInfo, null);
    });
    let dbgRecruitPreviewIdx = 0;
    document.getElementById('mp-dbg-pop-recruit')?.addEventListener('click', () => {
      closeDebugModal();
      const sdIds = Object.keys(COMPANION_PORTRAITS).filter((id) => HERO_SKILLS[id]);
      const pool = sdIds.length > 0 ? sdIds : Object.keys(HERO_SKILLS);
      const sampleId = pool[dbgRecruitPreviewIdx % pool.length];
      dbgRecruitPreviewIdx += 1;
      const sample = HERO_SKILLS[sampleId] || Object.values(HERO_SKILLS)[0];
      if (sample) showCompanionRecruitModal([{ skill: sample, isPreview: true }]);
    });
    document.getElementById('mp-dbg-pop-unlock')?.addEventListener('click', () => {
      closeDebugModal();
      const sample = [HERO_SKILLS.burning_crash, HERO_SKILLS.soul_ascension].filter(Boolean);
      showSkillUnlockModal(sample, '디버그 테스트');
    });
    document.getElementById('mp-dbg-pop-clear')?.addEventListener('click', () => {
      closeDebugModal();
      const st = (game?.currentStage && (game.currentStage.tier || 0) >= 1) ? game.currentStage : (STAGES[4] || STAGES[0]);
      showGameOverModal({
        reason: 'victory',
        stageId: st.id,
        stageName: st.name,
        stageIcon: st.icon,
        subStage: LAND_SUBSTAGE_COUNT,
        isLandClear: true,
        nextSubStage: null,
        clearExpBonus: calcSubStageClearExp(st.tier || 0, LAND_SUBSTAGE_COUNT),
        allStagesCleared: false,
        firstClearBonus: calcStageFirstClearBonus(st.tier || 0, LAND_SUBSTAGE_COUNT),
        newlyOpenedStages: STAGES.slice(5, 6),
        newlyUnlockedSkills: [HERO_SKILLS.block_convert].filter(Boolean),
        kills: game?.kills || 34,
        wave: STAGE_WAVE_COUNT,
        score: game?.score || 12500,
        level: game?.heroLv || saveData.heroLv || 1,
      });
    });
    document.getElementById('mp-dbg-pop-over')?.addEventListener('click', () => {
      closeDebugModal();
      const st = game?.currentStage || STAGES[0];
      showGameOverModal({
        reason: 'hp',
        stageId: st.id,
        stageName: st.name,
        kills: game?.kills || 12,
        wave: game?.waveNum || 5,
        score: game?.score || 4320,
        level: game?.heroLv || saveData.heroLv || 1,
      });
    });

    // Stage & Wave Warp
    document.getElementById('mp-dbg-warp')?.addEventListener('click', () => {
      const stId = document.getElementById('mp-dbg-sel-stage')?.value || 'chili_desert';
      const sNum = Math.max(1, Math.min(LAND_SUBSTAGE_COUNT, parseInt(document.getElementById('mp-dbg-sel-sub')?.value || '1', 10)));
      const wNum = Math.max(1, Math.min(STAGE_WAVE_COUNT, parseInt(document.getElementById('mp-dbg-sel-wave')?.value || '1', 10)));
      closeDebugModal();
      document.getElementById('mp-start-screen')?.classList.remove('show');
      document.getElementById('mp-clear-modal')?.classList.remove('show');
      document.getElementById('mp-over-modal')?.classList.remove('show');
      if (game) {
        game.startStage(stId, false, sNum);
        if (wNum > 1) {
          game.waveNum = wNum;
          game.spawnWave(false);
          game.ensurePlayableBoard(true);
          game.computeClusterHints();
          game.persistActiveRun();
        }
        renderHud();
      }
    });
    document.getElementById('mp-dbg-kill-wave')?.addEventListener('click', async () => {
      if (!game || game.status !== 'playing') return;
      closeDebugModal();
      const alive = game.getAliveMonsters();
      for (const m of alive) {
        m.hp = 0;
        m.displayHp = 0;
        game.handleSingleMonsterSlain(m);
      }
      await game.finishTurn(false);
      renderHud();
    });
    document.getElementById('mp-dbg-clear-land')?.addEventListener('click', async () => {
      if (!game) return;
      closeDebugModal();
      const stId = game.currentStageId || saveData.lastStageId || 'chili_desert';
      game.startStage(stId, false, LAND_SUBSTAGE_COUNT);
      game.waveNum = STAGE_WAVE_COUNT;
      game.spawnWave(false);
      for (const m of game.getAliveMonsters()) {
        m.hp = 0;
        m.displayHp = 0;
        game.handleSingleMonsterSlain(m);
      }
      await game.finishTurn(false);
      renderHud();
    });
    document.getElementById('mp-dbg-unlock-stages')?.addEventListener('click', async () => {
      saveData.clearedStages = STAGES.map((s) => s.id);
      if (!saveData.stageBestWaves) saveData.stageBestWaves = {};
      if (!saveData.stageSubCleared) saveData.stageSubCleared = {};
      for (const s of STAGES) {
        saveData.stageBestWaves[s.id] = TOTAL_LAND_WAVES;
        saveData.stageSubCleared[s.id] = LAND_SUBSTAGE_COUNT;
      }
      await saveGameData(saveData);
      renderHud();
      if (game) game.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2, '🔓 전체 스테이지 해금!', '#6ee7b7', 1.25);
    });

    // Board & Combat Spawners
    const debugDropBooster = (ticketId) => {
      if (!game || game.status !== 'playing') return;
      if (game.spawnTicketBoosterOnBoard(ticketId)) {
        const info = BOOSTER_TICKET_MAP[ticketId];
        sound.playBoosterCreate();
        game.computeClusterHints();
        game.persistActiveRun();
        renderHud();
        game.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2, `${info.icon} ${info.shortName} 소환!`, '#ffe066', 1.18);
      }
    };
    document.getElementById('mp-dbg-drop-bomb')?.addEventListener('click', () => debugDropBooster('bomb'));
    document.getElementById('mp-dbg-drop-rocket')?.addEventListener('click', () => debugDropBooster('rocket'));
    document.getElementById('mp-dbg-drop-rainbow')?.addEventListener('click', () => debugDropBooster('rainbow'));
    document.getElementById('mp-dbg-enemy-hp1')?.addEventListener('click', () => {
      if (!game || game.status !== 'playing') return;
      for (const m of game.getAliveMonsters()) {
        m.hp = 1;
        m.displayHp = 1;
      }
      game.persistActiveRun();
      renderHud();
      closeDebugModal();
      game.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2, '🎯 적 체력 1 설정!', '#fca5a5', 1.2);
    });
    document.getElementById('mp-dbg-add-shield')?.addEventListener('click', () => {
      if (!game || game.status !== 'playing') return;
      game.addShield(3, 5);
      game.persistActiveRun();
      renderHud();
      game.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2, '🛡️ 실드 +3 (5턴)!', '#7dd3fc', 1.18);
    });
    document.getElementById('mp-dbg-atk-buff')?.addEventListener('click', () => {
      if (!game || game.status !== 'playing') return;
      game.addAtkBuffPercent(0.5, 5);
      game.persistActiveRun();
      renderHud();
      game.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2, '⚔️ 공격력 +50% (5턴)!', '#fde047', 1.18);
    });
    document.getElementById('mp-dbg-reset-board')?.addEventListener('click', () => {
      if (!game || game.status !== 'playing') return;
      game.buildFreshBoard(true);
      game.ensurePlayableBoard(true);
      game.computeClusterHints();
      game.persistActiveRun();
      renderHud();
      closeDebugModal();
      game.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2, '🔄 4색 보드 재배치!', '#93c5fd', 1.18);
    });
    document.getElementById('mp-dbg-spawn-gm')?.addEventListener('click', () => {
      if (!game || game.status !== 'playing') return;
      const gmId = document.getElementById('mp-dbg-sel-spawn-gm')?.value;
      closeDebugModal();
      if (gmId === 'light_prison') game.spawnLightPrisonGimmick(3, false);
      else if (gmId === 'soda_fountain') game.initWaveSodaFountains();
      else if (gmId === 'bamboo') game.initWaveBambooStalks();
      else if (gmId === 'mummy') game.spawnGimmickBlocks('mummy', 2, { spreadTurns: 2, waveTemp: false });
      else if (gmId === 'hard_ice') game.spawnGimmickBlocks('hard_ice', 3, { hp: 2, waveTemp: false });
      else if (gmId === 'ghost_lamp') game.spawnGimmickBlocks('ghost_lamp', 4, { waveTemp: true, lampLit: false });
      else if (gmId === 'rockfall') game.spawnTopRowRockfalls(2, true);
      else if (gmId) game.spawnGimmickBlocks(gmId, 2, { waveTemp: false });
      game.computeClusterHints();
      renderHud();
    });
    document.getElementById('mp-dbg-charge-skills')?.addEventListener('click', () => {
      if (!game || game.status !== 'playing') return;
      for (const sid of game.getEquippedSkills()) {
        game.skillCharges[sid] = game.getSkillChargeMax(sid);
      }
      game.trySpawnSkillBlocksFromCharge();
      game.computeClusterHints();
      renderHud();
      closeDebugModal();
    });
    document.getElementById('mp-dbg-heal-full')?.addEventListener('click', () => {
      if (!game) return;
      game.heroHp = game.maxHeroHp;
      renderHud();
      game.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2, `❤️ 하트 완전 회복 (${game.maxHeroHp})!`, '#86efac', 1.2);
    });
    document.getElementById('mp-dbg-hp1')?.addEventListener('click', () => {
      if (!game) return;
      game.heroHp = 1;
      renderHud();
      closeDebugModal();
      game.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2, '💔 체력 1 (위험 상태!)', '#ff7675', 1.2);
    });
    document.getElementById('mp-dbg-turn1')?.addEventListener('click', () => {
      if (!game || game.status !== 'playing') return;
      const front = game.syncEnemyTurnQueue(false);
      if (!front) return;
      game.enemyAttackTurnsLeft = 1;
      game._turnQueueJustPromoted = false;
      game._mirrorTurnsLeftOnMonsters();
      renderHud();
      closeDebugModal();
      game.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2, `⚠️ ${front.name} 공격 1턴 남음!`, '#fca5a5', 1.2);
    });
    document.getElementById('mp-dbg-god-btn')?.addEventListener('click', () => {
      if (!game) return;
      game.debugGodMode = !game.debugGodMode;
      syncDebugUiVisibility();
    });

    // Resources & Codex
    document.getElementById('mp-dbg-add-coins')?.addEventListener('click', async () => {
      saveData.coins = (saveData.coins || 0) + 5000;
      await saveGameData(saveData);
      renderHud();
      if (game && game.status === 'playing') game.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2, '🪙 +5,000 코인!', '#ffe066', 1.2);
    });
    document.getElementById('mp-dbg-max-skill')?.addEventListener('click', async () => {
      const eq = game ? game.getEquippedSkills() : (Array.isArray(saveData.equippedSkills) ? saveData.equippedSkills : []);
      if (eq.length === 0) {
        if (game && game.status === 'playing') game.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2, '🤝 동행 중인 동료가 없습니다!', '#fde68a', 1.15);
        return;
      }
      if (!saveData.skillLevels || typeof saveData.skillLevels !== 'object') saveData.skillLevels = {};
      for (const sid of eq) {
        const maxLv = getSkillMaxLevel(sid);
        if (maxLv > 0) saveData.skillLevels[sid] = maxLv;
      }
      sound.playSkillSpawn();
      await saveGameData(saveData);
      renderHud();
      if (game && game.status === 'playing') {
        game.trySpawnSkillBlocksFromCharge();
        game.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2, `⬆️ 동행 동료 ${eq.length}명 MAX 강화!`, '#7dd3fc', 1.2);
      }
    });
    document.getElementById('mp-dbg-sim-gen')?.addEventListener('click', () => {
      closeDebugModal();
      replyStatus = 'generating';
      replyLastTicket = null;
      renderReplyBanner();
    });
    document.getElementById('mp-dbg-sim-reply')?.addEventListener('click', async () => {
      closeDebugModal();
      await awardReplyTicket(`debug:${Date.now()}`, true, true);
    });
    document.getElementById('mp-dbg-add-tickets')?.addEventListener('click', async () => {
      saveData.boosterTickets = normalizeBoosterTickets(saveData.boosterTickets);
      for (const t of BOOSTER_TICKET_TYPES) saveData.boosterTickets[t.id] += 3;
      await saveGameData(saveData);
      renderHud();
      renderAllTicketPickers();
      if (game && game.status === 'playing') game.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2, '🎟️ 이용권 각 +3 지급!', '#fde047', 1.2);
    });
    document.getElementById('mp-dbg-clear-tickets')?.addEventListener('click', async () => {
      saveData.boosterTickets = { bomb: 0, rocket: 0, rainbow: 0 };
      saveData.selectedTickets = [];
      await saveGameData(saveData);
      renderHud();
      renderAllTicketPickers();
      if (game && game.status === 'playing') game.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2, '🗑️ 이용권 초기화!', '#cbd5e1', 1.15);
    });
    document.getElementById('mp-dbg-reset-turn0')?.addEventListener('click', () => {
      if (!game || game.status !== 'playing') return;
      game.waveNum = 1;
      game.turnCount = 0;
      game.persistActiveRun();
      renderHud();
      renderAllTicketPickers();
      closeDebugModal();
      game.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2, '↩️ Turn 0 복구 (이용권 바 활성)', '#fde047', 1.15);
    });
    document.getElementById('mp-dbg-unlock-skills')?.addEventListener('click', async () => {
      saveData.unlockedSkills = Object.keys(HERO_SKILLS);
      if (!Array.isArray(saveData.equippedSkills) || saveData.equippedSkills.length === 0) {
        saveData.equippedSkills = Object.keys(HERO_SKILLS).slice(0, MAX_EQUIPPED_SKILLS);
        saveData.selectedSkill = saveData.equippedSkills[0] || null;
        if (game) game.syncEquippedSkills(saveData.equippedSkills);
      }
      await saveGameData(saveData);
      renderHud();
      if (scheduleFitFn) scheduleFitFn();
      if (game && game.status === 'playing') game.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2, '🤝 전체 동료 20명 영입 완료!', '#93c5fd', 1.2);
    });
    document.getElementById('mp-dbg-unlock-codex')?.addEventListener('click', async () => {
      saveData.seenMonsters = [...NORMAL_MONSTERS.map((m) => m.key), ...BOSS_MONSTERS.map((m) => m.key)];
      saveData.seenGimmicks = STAGE_GIMMICKS.map((g) => g.id);
      await saveGameData(saveData);
      renderHud();
      if (game && game.status === 'playing') game.spawnPopup(GRID_SIZE / 2, GRID_SIZE / 2, '📖 도감 전체 개방!', '#fde047', 1.2);
    });
    document.getElementById('mp-dbg-live-tut')?.addEventListener('click', () => {
      closeDebugModal();
      startInteractiveTutorial();
    });
    try { window.__MP_OPEN_DEBUG__ = openDebugModal; } catch (_) {}
    try { window.__MP_START_TUTORIAL__ = startInteractiveTutorial; } catch (_) {}
    syncDebugUiVisibility();
    document.getElementById('mp-set-reset-btn').addEventListener('click', async () => {
      const rb = document.getElementById('mp-set-reset-btn');
      if (!settingsResetArmed) {
        settingsResetArmed = true;
        if (rb) rb.textContent = '⚠️ 정말 초기화?';
        return;
      }
      settingsResetArmed = false;
      const fresh = createDefaultSaveData();
      fresh.soundOn = sound.enabled;
      fresh.debugMode = Boolean(saveData.debugMode);
      for (const k of Object.keys(saveData)) delete saveData[k];
      Object.assign(saveData, fresh);
      await saveGameData(saveData);
      pendingGimmickTutorials.length = 0;
      coachStep = 0;
      coachWelcomeTicket = null;
      game.tutorialHighlight = null;
      renderCoachBar();
      game.syncEquippedSkills(saveData.equippedSkills);
      game.buildFreshBoard();
      game.monsters = [];
      game.currentStageId = 'chili_desert';
      game.waveNum = 1;
      game.turnCount = 0;
      game.heroLv = 1;
      game.heroExp = 0;
      game.heroExpMax = BASE_EXP_MAX;
      game.heroHp = game.maxHeroHp;
      game.shieldBuffs = [];
      game.heroShields = 0;
      game.atkBuffs = [];
      game._pendingSkillEffects = [];
      game.skillCharges = {};
      game.kills = 0;
      game.score = 0;
      game.status = 'menu';
      game.cb.onWaveSpawn([], 1);
      renderHud();
      renderAllTicketPickers();
      document.getElementById('mp-settings-modal').classList.remove('show');
      showStartScreen();
    });

    let returnModalAfterShop = null;
    let returnModalAfterStage = null;
    const openShop = (returnModalId = null) => {
      returnModalAfterShop = returnModalId;
      const curEq = game ? game.getEquippedSkills() : (Array.isArray(saveData?.equippedSkills) ? saveData.equippedSkills : []);
      if (curEq[0]) shopCarouselSelectedId = curEq[0];
      renderShopModal();
      document.getElementById('mp-shop-modal').classList.add('show');
    };
    const openStageSelectModalSafe = (returnModalId = null) => {
      returnModalAfterStage = returnModalId;
      expandedLandId = undefined;
      renderStageSelectModal();
      document.getElementById('mp-stage-modal').classList.add('show');
    };
    document.getElementById('mp-shop-btn').addEventListener('click', () => openShop(null));
    document.getElementById('mp-skill-grid').addEventListener('click', () => openShop(null));
    document.getElementById('mp-restart-btn').addEventListener('click', () => game.startExpedition(true));
    document.getElementById('mp-shop-close').addEventListener('click', () => {
      document.getElementById('mp-shop-modal').classList.remove('show');
      const retId = returnModalAfterShop;
      returnModalAfterShop = null;
      if (retId && game && game.status === 'gameover') {
        document.getElementById(retId)?.classList.add('show');
      } else if (game && game.status === 'gameover') {
        openStageSelectModalSafe(null);
      }
      if (scheduleFitFn) scheduleFitFn();
      flushPendingGimmickTutorial();
    });
    document.getElementById('mp-unlock-close').addEventListener('click', () => {
      document.getElementById('mp-unlock-modal').classList.remove('show');
      flushPendingGimmickTutorial();
    });
    document.getElementById('mp-unlock-shop').addEventListener('click', () => {
      document.getElementById('mp-unlock-modal').classList.remove('show');
      openShop(null);
    });
    document.getElementById('mp-recruit-equip')?.addEventListener('click', async () => {
      await handleRecruitModalChoice(true);
    });
    document.getElementById('mp-recruit-wait')?.addEventListener('click', async () => {
      await handleRecruitModalChoice(false);
    });
    const openBasicTutorial = () => {
      const m = document.getElementById('mp-basic-tut-modal');
      if (m) m.classList.add('show');
    };
    document.getElementById('mp-coach-next')?.addEventListener('click', () => {
      advanceInteractiveTutorial();
    });
    document.getElementById('mp-coach-skip')?.addEventListener('click', () => {
      finishInteractiveTutorial();
    });
    document.getElementById('mp-coach-guide')?.addEventListener('click', () => {
      openBasicTutorial();
    });
    document.getElementById('mp-set-tut-btn').addEventListener('click', () => {
      settingsResetArmed = false;
      document.getElementById('mp-settings-modal').classList.remove('show');
      startInteractiveTutorial();
    });
    document.getElementById('mp-basic-tut-close').addEventListener('click', async () => {
      document.getElementById('mp-basic-tut-modal').classList.remove('show');
      if (!saveData.basicTutorialSeen && coachStep === 0) {
        saveData.basicTutorialSeen = true;
        await saveGameData(saveData);
      }
      flushPendingGimmickTutorial();
    });
    document.getElementById('mp-gimmick-tut-close').addEventListener('click', () => {
      document.getElementById('mp-gimmick-modal').classList.remove('show');
      flushPendingGimmickTutorial();
    });
    document.getElementById('mp-gimmick-tut-codex').addEventListener('click', () => {
      document.getElementById('mp-gimmick-modal').classList.remove('show');
      codexTab = 'gimmicks';
      renderCodexModal();
      document.getElementById('mp-codex-modal').classList.add('show');
    });
    document.getElementById('mp-over-retry').addEventListener('click', () => {
      document.getElementById('mp-over-modal').classList.remove('show');
      hideStartScreen();
      game.startExpedition();
      if (scheduleFitFn) scheduleFitFn();
    });
    const openStageSelect = (returnModalId = null) => {
      openStageSelectModalSafe(returnModalId);
    };
    document.getElementById('mp-stage-quick-btn')?.addEventListener('click', () => openStageSelect(null));
    document.getElementById('mp-stage-close').addEventListener('click', () => {
      document.getElementById('mp-stage-modal').classList.remove('show');
      const retId = returnModalAfterStage;
      returnModalAfterStage = null;
      if (retId && game && game.status === 'gameover') {
        document.getElementById(retId)?.classList.add('show');
      } else if (game && game.status === 'gameover') {
        showStartScreen();
      }
    });
    document.getElementById('mp-over-stages').addEventListener('click', () => {
      document.getElementById('mp-over-modal').classList.remove('show');
      openStageSelect('mp-over-modal');
    });
    const returnToStageSelectFromClear = () => {
      const cm = document.getElementById('mp-clear-modal');
      if (cm) cm.classList.remove('show');
      openStageSelect('mp-clear-modal');
    };
    const openShopFromClear = (e) => {
      if (e) e.stopPropagation();
      const cm = document.getElementById('mp-clear-modal');
      if (cm) cm.classList.remove('show');
      openShop('mp-clear-modal');
    };
    document.getElementById('mp-clear-next')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const target = pendingNextClearTarget;
      pendingNextClearTarget = null;
      const cm = document.getElementById('mp-clear-modal');
      if (cm) cm.classList.remove('show');
      hideStartScreen();
      if (target && game) {
        game.startStage(target.stageId, false, target.subStage);
        if (scheduleFitFn) scheduleFitFn();
      } else {
        openStageSelect();
      }
    });
    document.getElementById('mp-clear-shop').addEventListener('click', openShopFromClear);
    document.getElementById('mp-clear-confirm').addEventListener('click', (e) => {
      e.stopPropagation();
      pendingNextClearTarget = null;
      returnToStageSelectFromClear();
    });
    document.getElementById('mp-boss-warn-close').addEventListener('click', () => {
      document.getElementById('mp-boss-warn-modal').classList.remove('show');
    });
    document.getElementById('mp-over-home').addEventListener('click', () => {
      document.getElementById('mp-over-modal').classList.remove('show');
      showStartScreen();
    });
    document.getElementById('mp-home-btn').addEventListener('click', () => showStartScreen());

    // ---- Start screen buttons ----
    const openCodex = () => {
      renderCodexModal();
      document.getElementById('mp-codex-modal').classList.add('show');
    };
    document.getElementById('mp-start-play').addEventListener('click', () => {
      const resumable = game.status === 'playing' || game.status === 'animating';
      if (resumable) {
        hideStartScreen();
        if (scheduleFitFn) scheduleFitFn();
      } else {
        openStageSelect();
      }
    });
    document.getElementById('mp-start-new').addEventListener('click', () => {
      openStageSelect();
    });
    document.getElementById('mp-start-shop').addEventListener('click', () => openShop(null));
    document.getElementById('mp-start-codex').addEventListener('click', openCodex);
    document.getElementById('mp-start-quit').addEventListener('click', () => closeGame());


    onKeyDownFn = (e) => {
      if (e.key === 'Escape' && isOpen) {
        closeGame();
        return;
      }
      if (isOpen && document.getElementById('mp-shop-modal')?.classList.contains('show')) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          stepShopCarousel(-1);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          stepShopCarousel(1);
        }
      }
    };
    window.addEventListener('keydown', onKeyDownFn);

    const saveOnLeave = () => {
      if (game && (game.status === 'playing' || game.status === 'animating')) {
        game.persistActiveRun();
      }
    };
    window.addEventListener('beforeunload', saveOnLeave);
    window.addEventListener('pagehide', saveOnLeave);

    // v0.21.0 즉시 진입: 시작 화면/장문 팝업 없이 바로 진행 중이던 판 복구 또는 최근 스테이지 보드 진입!
    if (saveData.activeRun && game.restoreRun(saveData.activeRun)) {
      hideStartScreen();
    } else {
      const target = pickQuickResumeStage(saveData);
      game.startStage(target.stageId, false, target.subStage);
      hideStartScreen();
    }
    renderReplyBanner();
  }

  let activeCoachPinSpecs = [];

  function clearCoachFocus() {
    for (const id of ['mp-meadow', 'mp-battle-strip', 'mp-board-stage', 'mp-skill-grid', 'mp-color-strip', 'mp-char-pill', 'mp-reply-banner', 'mp-turn0-bar']) {
      document.getElementById(id)?.classList.remove('mp-coach-focus');
    }
    document.getElementById('mp-coach-dim')?.classList.remove('show');
    const pinsEl = document.getElementById('mp-coach-pins');
    if (pinsEl) pinsEl.innerHTML = '';
    activeCoachPinSpecs = [];
    if (game) game.tutorialHighlight = null;
  }

  function positionCoachPins() {
    const shell = document.getElementById('mp-shell');
    const pinsEl = document.getElementById('mp-coach-pins');
    if (!shell || !pinsEl) return;
    if (coachStep <= 0 || activeCoachPinSpecs.length === 0) {
      pinsEl.innerHTML = '';
      return;
    }
    const sr = shell.getBoundingClientRect();
    if (!sr || sr.width < 10 || sr.height < 10) return;

    pinsEl.innerHTML = '';
    for (const spec of activeCoachPinSpecs) {
      const target = document.getElementById(spec.targetId);
      if (!target) continue;
      const tr = target.getBoundingClientRect();
      if (!tr || tr.width < 2 || tr.height < 2) continue;

      const pin = document.createElement('div');
      pin.className = `mp-coach-pin ${spec.variant === 'look' ? 'look' : ''} ${spec.place === 'below' ? 'arrow-up' : 'arrow-down'}`;
      pin.textContent = spec.text;
      pinsEl.appendChild(pin);

      const pr = pin.getBoundingClientRect();
      const pinW = pr.width || 168;
      const pinH = pr.height || 26;
      const relCenterX = (tr.left + tr.width * (spec.anchorX ?? 0.5)) - sr.left;
      const halfW = pinW / 2;
      const clampedX = Math.max(halfW + 8, Math.min(sr.width - halfW - 8, relCenterX));
      const tipPct = Math.max(14, Math.min(86, ((relCenterX - (clampedX - halfW)) / Math.max(1, pinW)) * 100));

      let topPx;
      if (spec.place === 'below') {
        topPx = (tr.bottom - sr.top) + (spec.offsetY ?? 10);
      } else {
        topPx = (tr.top - sr.top) - pinH - (spec.offsetY ?? 10);
      }
      topPx = Math.max(6, Math.min(sr.height - pinH - 6, topPx));

      pin.style.left = `${Math.round(clampedX)}px`;
      pin.style.top = `${Math.round(topPx)}px`;
      pin.style.setProperty('--mp-tip-x', `${tipPct.toFixed(1)}%`);
    }
  }

  function renderCoachBar() {
    const bar = document.getElementById('mp-coach-bar');
    const stepEl = document.getElementById('mp-coach-step');
    const msgEl = document.getElementById('mp-coach-msg');
    const nextBtn = document.getElementById('mp-coach-next');
    const dimEl = document.getElementById('mp-coach-dim');
    if (!bar) return;
    const wasShown = bar.classList.contains('show');
    clearCoachFocus();

    if (coachStep <= 0) {
      bar.classList.remove('show');
      if (wasShown && scheduleFitFn) scheduleFitFn();
      return;
    }

    bar.classList.add('show');
    if (dimEl) dimEl.classList.add('show');

    if (coachStep === 1) {
      if (stepEl) stepEl.textContent = '1/3 · 터치!';
      if (msgEl) {
        msgEl.innerHTML = '밝게 빛나는 <b>같은 색 블록 2개↑</b>을 톡! 눌러 공격해보세요. (약점 색은 <b>×2 피해</b> · 연타 가능!)';
      }
      if (nextBtn) nextBtn.textContent = '다음 →';
      document.getElementById('mp-board-stage')?.classList.add('mp-coach-focus');
      if (game && (game.status === 'playing' || game.status === 'animating')) {
        game.tutorialHighlight = game.findBestTutorialCluster();
      }
    } else if (coachStep === 2) {
      if (stepEl) stepEl.textContent = '2/3 · 주목!';
      if (msgEl) {
        msgEl.innerHTML = '중앙 배너가 <b>0턴</b>이 되면 표시된 적이 공격해 <b>❤️가 1 감소</b>해요! 그 전에 몬스터(또는 배너)를 눌러 <b>집중 처치하면 공격 저지!</b>';
      }
      if (nextBtn) nextBtn.textContent = '다음 →';
      document.getElementById('mp-battle-strip')?.classList.add('mp-coach-focus');
      document.getElementById('mp-meadow')?.classList.add('mp-coach-focus');
      activeCoachPinSpecs = [
        { targetId: 'mp-meadow', text: '👇 여기 보세요! 몬스터 터치 시 집중 타격', place: 'above', offsetY: 6, anchorX: 0.5, variant: 'look' },
        { targetId: 'mp-battle-strip', text: '👇 ❤️3하트 & 적 공격 카운트다운!', place: 'above', offsetY: 8, anchorX: 0.56, variant: 'touch' },
      ];
    } else {
      if (stepEl) stepEl.textContent = '3/3 · 꿀팁!';
      const welcomeTag = coachWelcomeTicket
        ? `<br/>🎁 <b>체험 선물 지급!</b> ${coachWelcomeTicket.icon} <b>${coachWelcomeTicket.shortName} 이용권 +1</b> (시작 전·첫 터치 전 자유 배치)`
        : ' (스테이지 시작 전·첫 터치 전 자유 배치)';
      if (msgEl) {
        msgEl.innerHTML = `리수에서 AI 답장이 오면 상단 배지로 알려주고 <b>🎟️ 부스터 이용권</b>을 랜덤 지급해요!${welcomeTag}`;
      }
      if (nextBtn) nextBtn.textContent = '완료 · 시작!';
      document.getElementById('mp-char-pill')?.classList.add('mp-coach-focus');
      activeCoachPinSpecs = [
        { targetId: 'mp-char-pill', text: '👆 여기 보세요! AI 답장 알림 표시', place: 'below', offsetY: 10, anchorX: 0.42, variant: 'look' },
      ];
      const replyBanner = document.getElementById('mp-reply-banner');
      if (replyBanner && replyBanner.classList.contains('show')) {
        replyBanner.classList.add('mp-coach-focus');
      }
      const turn0Bar = document.getElementById('mp-turn0-bar');
      if (turn0Bar && turn0Bar.classList.contains('show')) {
        turn0Bar.classList.add('mp-coach-focus');
        activeCoachPinSpecs.push({
          targetId: 'mp-turn0-bar',
          text: '👆 여기 터치! 체험 이용권 바로 배치',
          place: 'below',
          offsetY: 10,
          anchorX: 0.55,
          variant: 'touch',
        });
      }
    }

    if (!wasShown && scheduleFitFn) scheduleFitFn();
    positionCoachPins();
    requestAnimationFrame(() => { if (coachStep > 0) positionCoachPins(); });
  }

  function startInteractiveTutorial() {
    for (const id of [
      'mp-stage-modal', 'mp-clear-modal', 'mp-boss-warn-modal', 'mp-codex-modal',
      'mp-shop-modal', 'mp-over-modal', 'mp-settings-modal', 'mp-unlock-modal',
      'mp-gimmick-modal', 'mp-basic-tut-modal', 'mp-recruit-modal', 'mp-debug-modal',
    ]) {
      document.getElementById(id)?.classList.remove('show');
    }
    hideStartScreen();
    if (game && game.status !== 'playing' && game.status !== 'animating') {
      const target = pickQuickResumeStage(saveData);
      game.startStage(target.stageId, false, target.subStage);
    }
    coachStep = 1;
    coachWelcomeTicket = null;
    renderCoachBar();
    if (scheduleFitFn) scheduleFitFn();
  }

  function advanceInteractiveTutorial() {
    if (coachStep === 1) {
      coachStep = 2;
      renderCoachBar();
    } else if (coachStep === 2) {
      coachStep = 3;
      if (saveData && !saveData.welcomeTicketGranted) {
        const picked = grantRandomBoosterTicket(saveData);
        saveData.welcomeTicketGranted = true;
        coachWelcomeTicket = picked;
        saveGameData(saveData);
        sound?.playSkillSpawn?.();
        renderAllTicketPickers();
        renderReplyBanner();
        if (picked && game && (game.status === 'playing' || game.status === 'animating')) {
          game.spawnPopup(GRID_SIZE / 2, 1.5, `🎁 첫 체험 선물! ${picked.icon} ${picked.shortName} +1`, '#fde047', 1.2);
        }
      }
      renderCoachBar();
    } else if (coachStep >= 3) {
      finishInteractiveTutorial();
    }
  }

  function finishInteractiveTutorial() {
    coachStep = 0;
    coachWelcomeTicket = null;
    renderCoachBar();
    if (saveData && !saveData.basicTutorialSeen) {
      saveData.basicTutorialSeen = true;
      saveGameData(saveData);
    }
    flushPendingGimmickTutorial();
  }

  function handleTutorialPlayerAction(action) {
    if (!action || coachStep <= 0) return;
    if (coachStep === 1 && action.type === 'tap') {
      advanceInteractiveTutorial();
    } else if (coachStep === 2 && (action.type === 'tap' || action.type === 'target')) {
      advanceInteractiveTutorial();
    }
  }

  function pickQuickResumeStage(data) {
    const unlocked = getUnlockedStages(data);
    if (unlocked.length === 0) return { stageId: 'chili_desert', subStage: 1 };
    const lastId = data?.lastStageId && unlocked.some((s) => s.id === data.lastStageId)
      ? data.lastStageId
      : unlocked[unlocked.length - 1].id;
    const lastCleared = getSubStageClearedCount(data, lastId);
    if (lastCleared < LAND_SUBSTAGE_COUNT) {
      return { stageId: lastId, subStage: Math.min(LAND_SUBSTAGE_COUNT, lastCleared + 1) };
    }
    const nextUncleared = unlocked.find((s) => getSubStageClearedCount(data, s.id) < LAND_SUBSTAGE_COUNT);
    if (nextUncleared) {
      return { stageId: nextUncleared.id, subStage: getSubStageClearedCount(data, nextUncleared.id) + 1 };
    }
    return { stageId: lastId, subStage: Math.max(1, Math.min(LAND_SUBSTAGE_COUNT, data?.lastSubStage || 1)) };
  }

  function renderTicketPicker(containerId) {
    const el = document.getElementById(containerId);
    if (!el || !saveData) return;
    saveData.boosterTickets = normalizeBoosterTickets(saveData.boosterTickets);
    saveData.selectedTickets = normalizeSelectedTickets(saveData.selectedTickets, saveData.boosterTickets);
    const tk = saveData.boosterTickets;
    const sel = new Set(saveData.selectedTickets);
    const total = tk.bomb + tk.rocket + tk.rainbow;

    el.innerHTML = `
      <div class="mp-ticket-head">
        <span>🎟️ 시작 전 부스터 이용권 (${total}장)</span>
        <span class="mp-ticket-sub">답장 완료 시 랜덤 +1 · 클릭해 장착</span>
      </div>
      <div class="mp-ticket-row">
        ${BOOSTER_TICKET_TYPES.map((t) => {
          const cnt = tk[t.id] || 0;
          const active = sel.has(t.id) && cnt > 0;
          return `
            <button class="mp-ticket-chip ${active ? 'active' : ''}" type="button" data-tid="${t.id}" ${cnt <= 0 ? 'disabled' : ''} title="${t.desc}">
              <span>${t.icon} ${t.shortName}</span>
              <span class="mp-ticket-cnt">${active ? `✓ 사용 (보유 ${cnt})` : `보유 ${cnt}장`}</span>
            </button>`;
        }).join('')}
      </div>
    `;
    el.onclick = (e) => e.stopPropagation();
    el.querySelectorAll('button[data-tid]').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const tid = btn.dataset.tid;
        if (!BOOSTER_TICKET_MAP[tid]) return;
        const ownedCnt = saveData.boosterTickets[tid] || 0;
        if (ownedCnt <= 0) return;
        const curSel = new Set(normalizeSelectedTickets(saveData.selectedTickets, saveData.boosterTickets));
        if (curSel.has(tid)) curSel.delete(tid);
        else curSel.add(tid);
        saveData.selectedTickets = [...curSel];
        sound?.playPop?.(1, 3, false);
        await saveGameData(saveData);
        renderAllTicketPickers();
      });
    });
  }

  function renderAllTicketPickers() {
    for (const id of ['mp-stage-tickets', 'mp-clear-tickets', 'mp-over-tickets']) {
      renderTicketPicker(id);
    }
    renderTurn0TicketBar();
  }

  function renderTurn0TicketBar() {
    const bar = document.getElementById('mp-turn0-bar');
    const btns = document.getElementById('mp-turn0-btns');
    if (!bar || !btns || !saveData) return;
    const tk = normalizeBoosterTickets(saveData.boosterTickets);
    const total = tk.bomb + tk.rocket + tk.rainbow;
    const canShow = Boolean(game && game.status === 'playing' && game.waveNum === 1 && (game.turnCount || 0) === 0 && total > 0);
    const wasShown = bar.classList.contains('show');
    bar.classList.toggle('show', canShow);
    if (canShow) {
      btns.innerHTML = BOOSTER_TICKET_TYPES.map((t) => {
        const cnt = tk[t.id] || 0;
        return `<button class="mp-t0-btn" type="button" data-t0="${t.id}" ${cnt <= 0 ? 'disabled' : ''} title="${t.desc}">${t.icon} ${t.shortName} ×${cnt}</button>`;
      }).join('');
      btns.querySelectorAll('button[data-t0]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const tid = btn.dataset.t0;
          if (game && game.useTicketBeforeFirstMove(tid)) {
            renderAllTicketPickers();
          }
        });
      });
    }
    if (wasShown !== canShow && scheduleFitFn) scheduleFitFn();
  }

  function pickKoreanWaGwa(text) {
    const cleaned = String(text || '').trim().replace(/[^가-힣A-Za-z0-9]+$/g, '');
    if (!cleaned) return '와';
    const last = cleaned[cleaned.length - 1];
    const code = last.charCodeAt(0);
    // 한글 음절: 종성(받침) 유무로 과/와 판별
    if (code >= 0xac00 && code <= 0xd7a3) {
      return (code - 0xac00) % 28 !== 0 ? '과' : '와';
    }
    // 숫자: 영(0)·일(1)·삼(3)·육(6)·칠(7)·팔(8)은 받침 있음
    if (last >= '0' && last <= '9') {
      return '013678'.includes(last) ? '과' : '와';
    }
    // 영문 이름: l/m/n 및 -ng 끝소리는 받침 발음으로 '과'
    const lower = cleaned.toLowerCase();
    if (lower.endsWith('ng') || /[lmn]$/.test(lower)) return '과';
    return '와';
  }

  function renderReplyBanner() {
    const banner = document.getElementById('mp-reply-banner');
    const textEl = document.getElementById('mp-reply-text');
    const ctaEl = document.getElementById('mp-reply-cta');
    const pill = document.getElementById('mp-char-pill');
    const who = replyCharName ? `${replyCharName}` : 'AI';
    const totalTk = saveData ? getTotalTicketCount(saveData) : 0;

    if (pill) {
      if (replyStatus === 'arrived') {
        pill.textContent = `✨ ${who} 답장 도착! · 🎟️ 이용권 ${totalTk}장 보유`;
      } else if (replyStatus === 'generating' || replyStatus === 'streaming') {
        pill.textContent = `⏳ ${who} 답장 작성 중... · 🎟️ 이용권 ${totalTk}장`;
      } else {
        pill.textContent = replyCharName
          ? `💬 ${replyCharName}${pickKoreanWaGwa(replyCharName)} 채팅 중 · 🎟️ 이용권 ${totalTk}장`
          : `💬 채팅 대기 중 · 🎟️ 이용권 ${totalTk}장`;
      }
    }

    if (!banner || !textEl || !ctaEl) return;
    const wasShown = banner.classList.contains('show');
    banner.classList.remove('show', 'generating', 'arrived');
    if (replyStatus === 'arrived') {
      const tkTag = replyLastTicket ? ` · 🎟️ ${replyLastTicket.icon} ${replyLastTicket.shortName} +1` : '';
      textEl.textContent = `💬 ${who} 답장 도착!${tkTag}`;
      ctaEl.textContent = '채팅으로 →';
      banner.classList.add('show', 'arrived');
    } else if (replyStatus === 'generating' || replyStatus === 'streaming') {
      textEl.textContent = replyStatus === 'streaming'
        ? `✍️ ${who} 답장 작성 중... (완료 시 🎟️ 이용권 +1)`
        : `⏳ ${who} 답장 생성 대기 중...`;
      ctaEl.textContent = '채팅 보기';
      banner.classList.add('show', 'generating');
    }
    const isShown = banner.classList.contains('show');
    if (wasShown !== isShown && scheduleFitFn) scheduleFitFn();
  }

  function showStartScreen() {
    const el = document.getElementById('mp-start-screen');
    if (!el) return;
    if (game && (game.status === 'playing' || game.status === 'animating')) {
      game.persistActiveRun();
    }
    for (const id of ['mp-stage-modal', 'mp-clear-modal', 'mp-boss-warn-modal', 'mp-codex-modal', 'mp-shop-modal', 'mp-over-modal', 'mp-settings-modal', 'mp-unlock-modal', 'mp-recruit-modal', 'mp-gimmick-modal', 'mp-basic-tut-modal']) {
      const m = document.getElementById(id);
      if (m) m.classList.remove('show');
    }
    const resumable = game && (game.status === 'playing' || game.status === 'animating');
    const playBtn = document.getElementById('mp-start-play');
    const newBtn = document.getElementById('mp-start-new');
    const curStage = game ? game.currentStage : getStageById(saveData.lastStageId);
    if (playBtn) playBtn.textContent = resumable ? `▶ 이어하기 (${curStage.name} ${game.subStage || 1} · Wave ${game.waveNum}/${STAGE_WAVE_COUNT})` : '🗺️ 스테이지 선택';
    if (newBtn) {
      newBtn.style.display = resumable ? '' : 'none';
      newBtn.textContent = '🗺️ 다른 스테이지 선택';
    }
    const clearedCnt = Array.isArray(saveData.clearedStages) ? saveData.clearedStages.length : 0;
    const totalTk = getTotalTicketCount(saveData);
    const best = document.getElementById('mp-start-best');
    if (best) {
      best.textContent = `🗺️ ${clearedCnt}/${STAGES.length} 랜드 클리어 · 🪙 ${(saveData.coins || 0).toLocaleString()} · 🎟️ 이용권 ${totalTk}장`;
    }
    const mons = document.getElementById('mp-start-mons');
    if (mons && !mons.dataset.ready) {
      mons.dataset.ready = '1';
      const picks = ['salamander', 'orangerat', 'squitling', 'crewcrab'];
      const arts = picks.map((k) => {
        const m = [...NORMAL_MONSTERS, ...BOSS_MONSTERS].find((x) => x.key === k);
        return m ? { src: MONSTER_SPRITES[m.art], name: m.name } : null;
      }).filter(Boolean);
      mons.innerHTML = arts.map((item) => `<img src="${item.src}" draggable="false" alt="${item.name}" title="${item.name}" />`).join('');
    }
    el.classList.add('show');
  }

  function hideStartScreen() {
    const el = document.getElementById('mp-start-screen');
    if (el) el.classList.remove('show');
  }

  let expandedLandId = undefined;

  function renderStageSelectModal() {
    renderTicketPicker('mp-stage-tickets');
    const listEl = document.getElementById('mp-stage-list');
    const subEl = document.getElementById('mp-stage-sub');
    if (!listEl) return;
    const prevScrollTop = listEl.scrollTop;
    const unlockedStages = getUnlockedStages(saveData);
    const clearedSet = new Set(Array.isArray(saveData.clearedStages) ? saveData.clearedStages : []);
    const totalSubCleared = STAGES.reduce((acc, st) => acc + getSubStageClearedCount(saveData, st.id), 0);
    if (subEl) {
      subEl.textContent = `🗺️ 해금 ${unlockedStages.length}/${STAGES.length} · 진행 ${totalSubCleared}/${STAGES.length * LAND_SUBSTAGE_COUNT} · 🪙 ${(saveData.coins || 0).toLocaleString()}`;
    }
    const activeStageId = game && (game.status === 'playing' || game.status === 'animating') ? game.currentStageId : null;
    if (expandedLandId === undefined) {
      expandedLandId = activeStageId || saveData.lastStageId || (unlockedStages[0]?.id ?? null);
    }
    const cardsHtml = unlockedStages.map((st) => {
      const isCleared = clearedSet.has(st.id);
      const subCleared = getSubStageClearedCount(saveData, st.id);
      const isRunning = activeStageId === st.id;
      const isExpanded = expandedLandId === st.id;
      const gm = st.gimmick ? getStageGimmickById(st.gimmick) : null;
      const bossBase = findMonsterBase(st.bossKey);
      const thumbSrc = MONSTER_SPRITES[bossBase.art] || '';
      const statusBadge = isRunning
        ? `<span class="mp-stage-pill playing">▶ ${game.subStage || 1}-${game.waveNum}/${STAGE_WAVE_COUNT}</span>`
        : isCleared
          ? '<span class="mp-stage-pill clear">👑 CLEAR (5/5)</span>'
          : subCleared > 0
            ? `<span class="mp-stage-pill">${subCleared}/${LAND_SUBSTAGE_COUNT} 클리어</span>`
            : '<span class="mp-stage-pill">NEW</span>';
      const gmLine = gm ? `${gm.icon} 기믹: ${gm.name}` : '기믹 없음 (입문)';
      const subBtnsHtml = isExpanded ? `
        <div class="mp-substage-row">
          ${Array.from({ length: LAND_SUBSTAGE_COUNT }, (_, idx) => {
            const sNum = idx + 1;
            const sCleared = sNum <= subCleared;
            const sUnlocked = sNum <= subCleared + 1;
            const sBoss = sNum === LAND_SUBSTAGE_COUNT;
            const sRunning = isRunning && (game.subStage || 1) === sNum;
            const topLbl = sRunning ? `▶ ${sNum}` : sCleared ? `${sNum} ✓` : sBoss ? `${sNum}👑` : `${sNum}`;
            const subLbl = sRunning ? `W.${game.waveNum}/${STAGE_WAVE_COUNT}` : sCleared ? '완료' : !sUnlocked ? '🔒' : (sBoss ? 'BOSS' : '3W');
            return `<button class="mp-sub-btn ${sCleared ? 'cleared' : ''} ${sBoss ? 'boss' : ''} ${!sUnlocked ? 'locked' : ''}" data-land="${st.id}" data-sub="${sNum}" ${!sUnlocked ? 'disabled' : ''} type="button"><span>${topLbl}</span><span class="mp-sub-tag">${subLbl}</span></button>`;
          }).join('')}
        </div>` : '';
      return `
        <button class="mp-stage-card ${isCleared ? 'cleared' : ''} ${isRunning ? 'active-run' : ''} ${isExpanded ? 'expanded' : ''}" data-stage="${st.id}" type="button">
          <div class="mp-stage-thumb">${thumbSrc ? `<img src="${thumbSrc}" alt="${bossBase.name}" draggable="false" />` : `<div style="width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;font-size:18px;font-weight:900;color:#e0f2fe;background:rgba(15,23,42,0.45);border-radius:8px;line-height:1.1;"><span>${st.icon}</span><span style="font-size:8px;margin-top:2px;">${bossBase.name}</span></div>`}</div>
          <div class="mp-stage-info">
            <div class="mp-stage-name">${st.icon} ${st.name} ${statusBadge}</div>
            <div class="mp-stage-sub">${gmLine} · 보스: ${bossBase.name}</div>
          </div>
          <div class="mp-stage-go">${isExpanded ? '닫기 ▲' : '선택 ▼'}</div>
        </button>${subBtnsHtml}`;
    }).join('');

    const remaining = STAGES.length - unlockedStages.length;
    let hintHtml = '';
    if (remaining > 0) {
      hintHtml = `<div class="mp-stage-hint">🔒 최신 해금 랜드를 완주하면 미공개 랜드가 차례로 열립니다! (${unlockedStages.length}/${STAGES.length})</div>`;
    } else {
      hintHtml = '<div class="mp-stage-hint" style="color:#86efac;border-color:rgba(134,239,172,0.4);">✨ 모든 랜드가 해금되었습니다!</div>';
    }
    listEl.innerHTML = cardsHtml + hintHtml;
    listEl.scrollTop = prevScrollTop;

    listEl.querySelectorAll('button[data-stage]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sid = btn.dataset.stage;
        expandedLandId = expandedLandId === sid ? null : sid;
        renderStageSelectModal();
      });
    });

    listEl.querySelectorAll('button[data-sub]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sid = btn.dataset.land;
        const sNum = Math.max(1, Math.min(LAND_SUBSTAGE_COUNT, parseInt(btn.dataset.sub || '1', 10) || 1));
        document.getElementById('mp-stage-modal').classList.remove('show');
        hideStartScreen();
        if (game && (game.status === 'playing' || game.status === 'animating') && game.currentStageId === sid && (game.subStage || 1) === sNum) {
          if (scheduleFitFn) scheduleFitFn();
        } else {
          game.startStage(sid, true, sNum);
          if (scheduleFitFn) scheduleFitFn();
        }
      });
    });
  }

  let codexTab = 'monsters';
  const pendingGimmickTutorials = [];

  function queueGimmickTutorial(info) {
    if (!info) return;
    if (pendingGimmickTutorials.some((x) => x.id === info.id)) return;
    pendingGimmickTutorials.push(info);
    flushPendingGimmickTutorial();
  }

  function flushPendingGimmickTutorial() {
    if (pendingGimmickTutorials.length === 0) return;
    if (coachStep > 0) return;
    const unlockOpen = document.getElementById('mp-unlock-modal')?.classList.contains('show');
    const shopOpen = document.getElementById('mp-shop-modal')?.classList.contains('show');
    const gimOpen = document.getElementById('mp-gimmick-modal')?.classList.contains('show');
    const basicOpen = document.getElementById('mp-basic-tut-modal')?.classList.contains('show');
    if (unlockOpen || shopOpen || gimOpen || basicOpen) return;
    const next = pendingGimmickTutorials.shift();
    if (next) showGimmickTutorialModal(next);
  }

  function showGimmickTutorialModal(info) {
    const modal = document.getElementById('mp-gimmick-modal');
    if (!modal || !info) return;
    const waveEl = document.getElementById('mp-gimmick-tut-wave');
    const titleEl = document.getElementById('mp-gimmick-tut-title');
    const sumEl = document.getElementById('mp-gimmick-tut-summary');
    const prevRow = document.getElementById('mp-gimmick-tut-previews');
    const bodyEl = document.getElementById('mp-gimmick-tut-body');
    if (waveEl) waveEl.textContent = `${info.waveRange} 신규 기믹`;
    if (titleEl) titleEl.textContent = `${info.icon} ${info.name} 등장!`;
    if (sumEl) sumEl.textContent = info.summary;
    if (bodyEl) {
      bodyEl.innerHTML = `
        <div class="mp-tut-row"><strong>📍 등장 조건:</strong> ${info.spawnRule}</div>
        <div class="mp-tut-row"><strong>⚙️ 기믹 효과:</strong> ${info.effectRule}</div>
        <div class="mp-tut-row"><strong>💡 공략 팁:</strong> ${info.tip}</div>
      `;
    }
    if (prevRow) {
      const variants =
        info.id === 'grape_bomb' ? [{ label: '영구 포도 폭탄', opts: { waveTemp: false } }, { label: '웨이브 임시(⏳)', opts: { waveTemp: true } }]
          : info.id === 'soul' ? [{ label: '몬스터 영혼', opts: { waveTemp: false } }, { label: '웨이브 임시(⏳)', opts: { waveTemp: true } }]
            : info.id === 'mummy' ? [{ label: '확산 대기(2턴)', opts: { spreadTurns: 2 } }, { label: '확산 직전(1턴)', opts: { spreadTurns: 1 } }]
              : info.id === 'light_prison' ? [{ label: '영구 빛의 감옥', opts: { color: 1, waveTemp: false } }, { label: '웨이브 임시(⏳)', opts: { color: 1, waveTemp: true } }]
                : info.id === 'dynamite' ? [{ label: '다이너마이트(2회·⏳)', opts: { waveTemp: true, fuse: 2 } }, { label: '점화 직전(1회·⏳)', opts: { waveTemp: true, fuse: 1 } }]
                  : info.id === 'soda_fountain' ? [{ label: '소다 분수(⏳)', opts: { waveTemp: true } }]
                    : info.id === 'honey_pot' ? [{ label: '꿀통(⏳)', opts: { waveTemp: true } }, { label: '꿀 블록(+2)', opts: { honeyBlock: true, color: 0 } }]
                      : info.id === 'hard_ice' ? [{ label: '단단한 얼음(2회)', opts: { hp: 2, waveTemp: false } }, { label: '금 간 얼음(1회)', opts: { hp: 1, waveTemp: true } }]
                        : info.id === 'bamboo' ? [{ label: '대나무(⏳)', opts: { waveTemp: true } }]
                          : info.id === 'ghost_lamp' ? [{ label: '꺼진 램프(⏳)', opts: { waveTemp: true, lampLit: false } }, { label: '켜진 램프(⏳)', opts: { waveTemp: true, lampLit: true } }]
                            : [{ label: '바위 블록(2회)', opts: { hp: 2, waveTemp: true } }, { label: '금 간 바위(1회)', opts: { hp: 1, waveTemp: true } }];
      prevRow.innerHTML = variants
        .map((v, idx) => `<div class="mp-tut-preview-item"><canvas id="mp-tut-cv-${idx}"></canvas><span>${v.label}</span></div>`)
        .join('');
      if (game) {
        variants.forEach((v, idx) => {
          const cv = document.getElementById(`mp-tut-cv-${idx}`);
          game.renderGimmickPreview(cv, info.id, { size: 54, ...v.opts });
        });
      }
    }
    modal.classList.add('show');
  }

  function renderCodexModal() {
    const grid = document.getElementById('mp-codex-grid');
    const gList = document.getElementById('mp-codex-gimmick-list');
    const cnt = document.getElementById('mp-codex-count');
    const sub = document.getElementById('mp-codex-sub');
    const tabs = document.getElementById('mp-codex-tabs');
    if (tabs) {
      tabs.querySelectorAll('button').forEach((b) => {
        b.classList.toggle('active', b.dataset.tab === codexTab);
      });
    }

    if (codexTab === 'gimmicks') {
      if (grid) grid.style.display = 'none';
      if (gList) gList.style.display = 'flex';
      const seenG = new Set(Array.isArray(saveData.seenGimmicks) ? saveData.seenGimmicks : []);
      if (cnt) cnt.textContent = `(발견 ${STAGE_GIMMICKS.filter((g) => seenG.has(g.id)).length} / ${STAGE_GIMMICKS.length})`;
      if (sub) sub.textContent = '탐험 중 마주친 구간별 특수 기믹이 기록돼요. 언제든 규칙과 공략 팁을 다시 확인하세요!';
      if (!gList) return;
      const discoveredGimmicks = STAGE_GIMMICKS.filter((g) => seenG.has(g.id));
      if (discoveredGimmicks.length === 0) {
        gList.innerHTML = `<div style="text-align:center;padding:22px 10px;font-size:11.5px;color:#b9d4ff;font-weight:800;line-height:1.6;">아직 발견한 특수 기믹이 없어요.<br/>새 스테이지를 탐험하면 기믹이 자동으로 기록됩니다!</div>`;
      } else {
        gList.innerHTML = discoveredGimmicks.map((g) => `
          <div class="mp-gimmick-card ${g.isHelpful ? 'helpful' : ''}">
            <div class="mp-gimmick-preview">
              <canvas id="mp-cdx-gm-${g.id}"></canvas>
              <span style="font-size:9px;font-weight:900;color:${g.isHelpful ? '#fde047' : '#fda4af'};">${g.isHelpful ? '✨ 도우미' : '⚠️ 방해'}</span>
            </div>
            <div class="mp-gimmick-body">
              <div class="mp-gimmick-head">
                <span class="mp-gimmick-name">${g.icon} ${g.name}</span>
                <span class="mp-gimmick-wave">${g.waveRange}</span>
              </div>
              <div class="mp-gimmick-desc"><strong>등장:</strong> ${g.spawnRule}</div>
              <div class="mp-gimmick-desc" style="margin-top:2px;"><strong>효과:</strong> ${g.effectRule}</div>
              <div class="mp-gimmick-tip">💡 ${g.tip}</div>
            </div>
          </div>`).join('');
      }
      if (game) {
        for (const g of STAGE_GIMMICKS) {
          if (!seenG.has(g.id)) continue;
          const cv = document.getElementById(`mp-cdx-gm-${g.id}`);
          game.renderGimmickPreview(cv, g.id, { size: 46, waveTemp: g.id === 'grape_bomb' || g.id === 'dynamite' || g.id === 'soda_fountain' || g.id === 'honey_pot' || g.id === 'bamboo' || g.id === 'ghost_lamp' || g.id === 'rockfall' });
        }
      }
      return;
    }

    if (grid) grid.style.display = 'grid';
    if (gList) gList.style.display = 'none';
    if (sub) sub.textContent = '만난 적 있는 몬스터만 기록돼요. 5대 약점(💧물 · 🌙어둠 · 🔥불 · 🍃풀 · ✨빛)을 노려보세요!';
    if (!grid) return;
    const all = [
      ...NORMAL_MONSTERS.map((m) => ({ ...m, isBoss: false })),
      ...BOSS_MONSTERS.map((m) => ({ ...m, isBoss: true })),
    ];
    const seen = new Set(Array.isArray(saveData.seenMonsters) ? saveData.seenMonsters : []);
    const discoveredMonsters = all.filter((m) => seen.has(m.key));
    if (cnt) cnt.textContent = `(발견 ${discoveredMonsters.length} / ${all.length})`;
    if (discoveredMonsters.length === 0) {
      grid.style.display = 'block';
      grid.innerHTML = `<div style="text-align:center;padding:22px 10px;font-size:11.5px;color:#b9d4ff;font-weight:800;line-height:1.6;">아직 발견한 몬스터가 없어요.<br/>스테이지에 도전하면 만난 몬스터가 자동으로 기록됩니다!</div>`;
    } else {
      grid.style.display = 'grid';
      grid.innerHTML = discoveredMonsters.map((m) => {
        const wk = BLOCKS[m.weakness];
        const src = MONSTER_SPRITES[m.art] || '';
        return `
          <div style="background:rgba(0,0,0,0.28);border:1.5px solid ${m.isBoss ? '#ffe066' : 'rgba(255,255,255,0.16)'};border-radius:10px;padding:5px 3px;text-align:center;">
            ${src ? `<img src="${src}" alt="${m.name}" style="width:48px;height:48px;object-fit:contain;margin:0 auto;display:block;" draggable="false" />` : `<div style="width:48px;height:48px;margin:0 auto;display:flex;align-items:center;justify-content:center;border-radius:10px;background:rgba(148,163,184,0.22);border:1px dashed rgba(255,255,255,0.35);font-size:18px;font-weight:900;color:#e0f2fe;">🧊</div>`}
            <div style="font-size:9px;font-weight:900;color:#fffaf0;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${m.isBoss ? '👑' : ''}${m.name}</div>
            <div style="font-size:8.5px;font-weight:800;color:#ffe78a;">${wk.emoji}${wk.name}×2</div>
          </div>`;
      }).join('');
    }
  }

  function renderWaveArena(monsters, waveNum) {
    const isBossWave = (game?.subStage === LAND_SUBSTAGE_COUNT && waveNum >= STAGE_WAVE_COUNT) || monsters.some((m) => m.isBoss);
    const meadow = document.getElementById('mp-meadow');
    if (meadow) {
      const stageId = game ? game.currentStageId : 'chili_desert';
      meadow.className = `mp-meadow stage-${stageId}${isBossWave ? ' boss-bg' : ''}`;
    }

    const row = document.getElementById('mp-mon-row');
    if (!row) return;
    row.className = `mp-mon-row count-${monsters.length}`;
    row.innerHTML = monsters
      .map((m, idx) => {
        const src = MONSTER_SPRITES[m.art] || '';
        const wk = BLOCKS[m.weakness];
        const baseGmIcon = SOUL_MONSTERS.has(m.key) ? '👻' : MUMMY_MONSTERS.has(m.key) ? '🧻' : LIGHT_PRISON_MONSTERS.has(m.key) ? '✨' : HARD_ICE_MONSTERS.has(m.key) ? '🧊' : '';
        const baseGmName = SOUL_MONSTERS.has(m.key) ? ' + 영혼 블록' : MUMMY_MONSTERS.has(m.key) ? ' + 미라 블록' : LIGHT_PRISON_MONSTERS.has(m.key) ? ' + 빛의 감옥' : HARD_ICE_MONSTERS.has(m.key) ? ' + 단단한 얼음' : '';
        const spBoss = m.isBoss ? (SPECIAL_GIMMICK_BOSSES[m.key] || null) : null;
        const gmIcon = baseGmIcon;
        const gmName = baseGmName + (spBoss ? ` · ${spBoss.badgeLabel}` : '');
        const spChipHtml = spBoss ? `<span class="mp-boss-gimmick-chip" title="${spBoss.summary}">${spBoss.shortBadge}</span>` : '';
        return `
          <div class="mp-mon-slot ${m.isBoss ? 'is-boss' : ''}" id="mp-slot-${m.id}" data-mid="${m.id}" data-slot="${idx}">
            <div class="mp-focus-pin">🎯 집중</div>
            <div class="mp-sprite-box">
              <div class="mp-mon-pad"></div>
              <div class="mp-portrait" id="mp-port-${m.id}">
                ${src ? `<img src="${src}" alt="${m.name}" draggable="false" />` : `<div style="width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;border-radius:12px;background:rgba(15,23,42,0.52);border:1.5px dashed rgba(186,230,253,0.75);color:#f0f9ff;font-weight:900;text-align:center;padding:4px;"><span style="font-size:20px;line-height:1;">${m.isBoss ? '👑' : '🧊'}</span><span style="font-size:9.5px;margin-top:3px;word-break:keep-all;">${m.name}</span></div>`}
              </div>
            </div>
            <div class="mp-mon-hud">
              <div class="mp-mon-title">${m.name}</div>
              <div class="mp-mon-bar-row">
                <div class="mp-hp-col">
                  <div class="mp-badge-row">
                    <span class="mp-wk-chip">${wk.emoji}×2</span>
                    <span class="mp-order-chip" id="mp-turn-${m.id}" data-gmicon="${gmIcon}" data-gmname="${gmName}" title="공격 주기: ${m.atkTurns}턴 (피격 시 ❤️ -1${gmName})">#${idx + 1} · ${m.atkTurns}T${gmIcon}</span>${spChipHtml}
                  </div>
                  <div class="mp-hp-track">
                    <div class="mp-hp-fill" id="mp-hpfill-${m.id}" style="width:100%"></div>
                    <div class="mp-hp-txt" id="mp-hptxt-${m.id}">${m.hp}/${m.maxHp}</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    row.querySelectorAll('.mp-mon-slot').forEach((slotEl) => {
      slotEl.addEventListener('click', () => {
        const mid = Number(slotEl.dataset.mid);
        if (game) game.toggleTargetMonster(mid);
      });
    });

    const badge = document.getElementById('mp-wave-badge');
    const subBadge = document.getElementById('mp-wave-sub-badge');
    const st = game ? game.currentStage : STAGES[0];
    const subStageNum = game?.subStage || 1;
    const gimmick = getStageGimmickInfo(st);
    if (badge) {
      const baseTxt = `${st.icon} ${st.name} ${subStageNum}`;
      badge.textContent = gimmick ? `${baseTxt} · ${gimmick.icon}${gimmick.name}` : baseTxt;
      badge.title = gimmick ? `${gimmick.name}: ${gimmick.summary}` : `${st.name} ${subStageNum}`;
    }
    if (subBadge) {
      subBadge.textContent = isBossWave
        ? `👑 BOSS · Wave ${waveNum}/${STAGE_WAVE_COUNT}`
        : `Wave ${waveNum}/${STAGE_WAVE_COUNT}`;
      subBadge.classList.toggle('is-boss', Boolean(isBossWave));
      subBadge.title = isBossWave
        ? `보스 웨이브 (${waveNum}/${STAGE_WAVE_COUNT})`
        : `웨이브 ${waveNum}/${STAGE_WAVE_COUNT}`;
    }
    if (fxEngine) fxEngine.resize();
  }

  function getMonsterCenterInShell(monsterId) {
    const shell = document.getElementById('mp-shell');
    const port = document.getElementById(`mp-port-${monsterId}`);
    if (!shell || !port) return { x: 210, y: 150 };
    const sRect = shell.getBoundingClientRect();
    const pRect = port.getBoundingClientRect();
    return {
      x: pRect.left - sRect.left + pRect.width * 0.5,
      y: pRect.top - sRect.top + pRect.height * 0.48,
    };
  }

  function triggerMonsterVisual(monsterId, evt) {
    const port = document.getElementById(`mp-port-${monsterId}`);
    if (!port) return;
    port.classList.remove('hit', 'attack', 'defeat');
    void port.offsetWidth;
    port.classList.add(evt);
    if (evt !== 'defeat') setTimeout(() => port.classList.remove(evt), 200);
  }

  function triggerHeroBarFlash(type) {
    const cls = type === 'heal' ? 'flash-heal' : type === 'shield' ? 'flash-shield' : 'flash-hit';
    for (const id of ['mp-hero-bar', 'mp-hero-heart']) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.classList.remove('flash-hit', 'flash-heal', 'flash-shield');
      void el.offsetWidth;
      el.classList.add(cls);
      setTimeout(() => el.classList.remove(cls), 280);
    }
  }

  function triggerArenaKick() {
    const meadow = document.getElementById('mp-meadow');
    if (!meadow) return;
    meadow.classList.remove('arena-kick');
    void meadow.offsetWidth;
    meadow.classList.add('arena-kick');
    setTimeout(() => meadow.classList.remove('arena-kick'), 240);
  }

  function renderHud() {
    if (!game) return;
    const maxHp = Math.max(1, Math.round(game.maxHeroHp));
    const curHp = Math.max(0, Math.round(game.heroHp));
    const isWarn = curHp === 2;
    const isCritical = curHp > 0 && curHp <= 1;
    const sh = typeof game.getShieldTotal === 'function' ? game.getShieldTotal() : (game.heroShields || 0);
    const shT = typeof game.getMaxShieldTurns === 'function' ? game.getMaxShieldTurns() : 0;

    const curEl = document.getElementById('mp-hp-cur');
    const maxEl = document.getElementById('mp-hp-max');
    const heartBox = document.getElementById('mp-hero-heart');
    const heartShield = document.getElementById('mp-heart-shield');
    if (curEl) curEl.textContent = String(curHp);
    if (maxEl) maxEl.textContent = `HP ${curHp}/${maxHp}`;
    if (heartBox) {
      heartBox.classList.toggle('warn', isWarn);
      heartBox.classList.toggle('critical', isCritical);
      heartBox.classList.toggle('has-shield', sh > 0);
      heartBox.title = `남은 피격 횟수 ${curHp}/${maxHp}회 (공격 1회당 -1${sh > 0 ? ` · 🛡️ 실드×${sh}` : ''})`;
    }
    if (heartShield) heartShield.textContent = `🛡️×${sh}`;
    const dangerEl = document.getElementById('mp-board-danger');
    if (dangerEl) dangerEl.classList.toggle('active', isCritical);

    // Center Rotating Enemy Attack Countdown Banner
    const upcoming = typeof game.getUpcomingAttackers === 'function' ? game.getUpcomingAttackers() : game.getAliveMonsters();
    const nextMon = upcoming[0] || null;
    const turnBanner = document.getElementById('mp-turn-banner');
    const tbAvatar = document.getElementById('mp-tb-avatar');
    const tbName = document.getElementById('mp-tb-name');
    const tbGm = document.getElementById('mp-tb-gm');
    const tbQueue = document.getElementById('mp-tb-queue');
    const tbCount = document.getElementById('mp-tb-count');
    const tbFill = document.getElementById('mp-tb-fill');
    const turnsLeft = Math.max(0, Math.floor(Number(game.enemyAttackTurnsLeft) || 0));
    const turnsMax = Math.max(1, Math.floor(Number(game.enemyAttackTurnsMax) || (nextMon?.atkTurns || 5)));

    if (turnBanner) {
      if (nextMon) {
        const isTurnDanger = turnsLeft <= 1;
        const isTurnWarn = turnsLeft === 2;
        turnBanner.classList.toggle('danger', isTurnDanger);
        turnBanner.classList.toggle('warn', isTurnWarn);
        const src = MONSTER_SPRITES[nextMon.art] || '';
        if (tbAvatar) {
          tbAvatar.style.borderColor = isTurnDanger ? '#ff4757' : (nextMon.accent || 'rgba(255,224,130,0.65)');
          tbAvatar.innerHTML = src
            ? `<img src="${src}" alt="${nextMon.name}" draggable="false" />`
            : (nextMon.isBoss ? '👑' : '⚔️');
        }
        const gmIcon = SOUL_MONSTERS.has(nextMon.key) ? '👻' : MUMMY_MONSTERS.has(nextMon.key) ? '🧻' : LIGHT_PRISON_MONSTERS.has(nextMon.key) ? '✨' : HARD_ICE_MONSTERS.has(nextMon.key) ? '🧊' : '';
        if (tbName) tbName.textContent = nextMon.name;
        if (tbGm) tbGm.textContent = gmIcon;
        if (tbCount) tbCount.textContent = turnsLeft <= 1 ? '⚠️ 1턴!' : `${turnsLeft}턴`;
        if (tbFill) {
          const pct = Math.max(6, Math.min(100, Math.round((turnsLeft / turnsMax) * 100)));
          tbFill.style.width = `${pct}%`;
        }
        if (tbQueue) {
          const rest = upcoming.slice(1);
          tbQueue.textContent = rest.length > 0
            ? `다음: ${rest.map((m) => `${m.name}(${m.atkTurns}턴)`).join(' → ')}`
            : (nextMon.isBoss
                ? `👑 보스 단독전 · 빠른 ${nextMon.atkTurns}턴 주기`
                : `단독 교전 · ${nextMon.atkTurns}턴 주기 (클릭 시 집중)`);
        }
      } else {
        turnBanner.classList.remove('danger', 'warn');
        if (tbAvatar) tbAvatar.innerHTML = '✨';
        if (tbName) tbName.textContent = '웨이브 정리';
        if (tbGm) tbGm.textContent = '';
        if (tbCount) tbCount.textContent = 'CLEAR';
        if (tbFill) tbFill.style.width = '0%';
        if (tbQueue) tbQueue.textContent = '다음 웨이브 준비 중...';
      }
    }

    const shieldPill = document.getElementById('mp-shield-pill');
    if (shieldPill) {
      shieldPill.style.display = sh > 0 ? 'inline-flex' : 'none';
      shieldPill.textContent = shT > 0 ? `🛡️×${sh} (${shT}T)` : `🛡️×${sh}`;
    }

    const buffPill = document.getElementById('mp-buff-pill');
    if (buffPill) {
      const buffAmt = game.getAtkBuffTotal();
      const buffTurns = game.getMaxAtkBuffTurns();
      buffPill.style.display = buffAmt > 0 ? 'inline-flex' : 'none';
      if (buffAmt > 0) {
        const pct = Math.max(10, Math.round((buffAmt / BASE_HERO_ATK) * 100));
        buffPill.textContent = `🌟 피해+${pct}% (${buffTurns}T)`;
      }
    }
    document.getElementById('mp-coin-label').textContent = `🪙 ${(saveData.coins || 0).toLocaleString()}`;
    document.getElementById('mp-score-label').textContent = `${game.score.toLocaleString()} pts`;
    document.getElementById('mp-kill-val').textContent = `🏆 ${game.kills}마리`;
    const curSubDone = getSubStageClearedCount(saveData, game.currentStageId);
    document.getElementById('mp-best-val').textContent = `S.${curSubDone}/${LAND_SUBSTAGE_COUNT} · 🗺️${(saveData.clearedStages || []).length}/${STAGES.length}`;

    const tip = document.getElementById('mp-target-tip');
    if (tip) {
      const focused = game.monsters.find((m) => m.id === game.lockedTargetId && m.alive);
      tip.textContent = focused
        ? `🎯 ${focused.name} 집중`
        : '🎯 자동 (터치 집중)';
      tip.title = focused
        ? `${focused.name} 집중 타격 중 (다시 터치 시 해제)`
        : '자동 다중 타격 (몬스터 터치 시 집중)';
    }

    const orderIndexById = new Map(upcoming.map((m, idx) => [m.id, idx]));
    for (const m of game.monsters) {
      const shownHp = typeof m.displayHp === 'number' ? m.displayHp : m.hp;
      const isNext = Boolean(nextMon && m.alive && m.id === nextMon.id);
      const slot = document.getElementById(`mp-slot-${m.id}`);
      if (slot) {
        slot.classList.toggle('dead', !m.alive && shownHp <= 0);
        slot.classList.toggle('focused', m.alive && game.lockedTargetId === m.id);
        slot.classList.toggle('is-next-attacker', isNext);
      }
      const hpPct = Math.max(0, Math.round((shownHp / m.maxHp) * 100));
      const fill = document.getElementById(`mp-hpfill-${m.id}`);
      if (fill) {
        fill.style.width = `${hpPct}%`;
        fill.classList.toggle('mid', hpPct <= 55 && hpPct > 25);
        fill.classList.toggle('low', hpPct <= 25);
      }
      const txt = document.getElementById(`mp-hptxt-${m.id}`);
      if (txt) txt.textContent = `${Math.ceil(shownHp)}/${m.maxHp}`;
      const turnEl = document.getElementById(`mp-turn-${m.id}`);
      if (turnEl) {
        const gmIcon = turnEl.dataset.gmicon || '';
        const orderIdx = orderIndexById.has(m.id) ? orderIndexById.get(m.id) : 0;
        turnEl.classList.toggle('next', isNext);
        turnEl.classList.toggle('urgent', isNext && turnsLeft <= 1);
        turnEl.textContent = isNext
          ? `⚔️${turnsLeft}턴${gmIcon}`
          : `#${orderIdx + 1}·${m.atkTurns}T${gmIcon}`;
      }
    }

    const gridEl = document.getElementById('mp-skill-grid');
    if (gridEl) {
      const eq = game.getEquippedSkills();
      const prevRows = Number(gridEl.dataset.rows || 1);
      const nextRows = eq.length >= 3 ? 2 : 1;
      gridEl.dataset.rows = String(nextRows);
      gridEl.classList.toggle('cols-2', eq.length >= 2);
      if (eq.length === 0) {
        const ownedCnt = Array.isArray(saveData.unlockedSkills) ? saveData.unlockedSkills.length : 0;
        const emptyTxt = ownedCnt > 0
          ? `🤝 동행 동료 0/${MAX_EQUIPPED_SKILLS}명 · 클릭해 동행 편성!`
          : '🤝 동행 동료 없음 · 1스테이지 클리어 시 블레인 영입!';
        gridEl.innerHTML = `
          <button class="mp-skill-mini mp-skill-empty" type="button" title="클릭해 동료 영입 & 강화 열기">
            <div class="mp-skill-mini-txt">
              <span class="mp-skill-mini-name">${emptyTxt}</span>
              <span>🤝</span>
            </div>
          </button>`;
      } else {
        const isMulti = eq.length >= 2;
        gridEl.innerHTML = eq.map((sid) => {
          const sk = HERO_SKILLS[sid];
          if (!sk) return '';
          const chargeMax = getEffectiveSkillChargeMax(sk, saveData);
          const dispName = getSkillDisplayName(sk, saveData);
          const fullTitle = sk.skillName && sk.skillName !== sk.name ? `${dispName} · ${sk.skillName}` : dispName;
          const reqLabel = getEffectiveSkillReqLabel(sk, saveData);
          const cur = game.skillCharges[sid] || 0;
          const pct = Math.min(100, Math.round((cur / chargeMax) * 100));
          const onBoard = game.countSkillBlocksOnBoard(sid);
          const portrait = getCompanionPortrait(sk);
          const miniPortraitHtml = portrait
            ? `<img class="mp-skill-mini-sd" src="${portrait}" alt="${sk.name}" />`
            : '';
          const label = onBoard > 0
            ? (isMulti ? `${sk.icon} ${sk.skillName || dispName} 대기` : `${sk.icon} ${sk.skillName || dispName} 보드 대기 (${onBoard})`)
            : (isMulti ? `${sk.icon} ${dispName}` : `${sk.icon} ${fullTitle}`);
          const rightTxt = onBoard > 0 ? `⚡${onBoard}` : `${cur}/${chargeMax}`;
          return `
            <button class="mp-skill-mini ${onBoard > 0 ? 'has-block' : ''}" type="button" title="${fullTitle} (${reqLabel})">
              <div class="mp-skill-mini-fill" style="width:${pct}%;background:${sk.color || '#f59e0b'};"></div>
              <div class="mp-skill-mini-txt">
                <span class="mp-skill-mini-name">${miniPortraitHtml}${label}</span>
                <span>${rightTxt}</span>
              </div>
            </button>`;
        }).join('');
      }
      if (prevRows !== nextRows && scheduleFitFn) scheduleFitFn();
    }

    const colorStrip = document.getElementById('mp-color-strip');
    if (colorStrip) {
      const cols = Array.isArray(game.activeColors) && game.activeColors.length > 0 ? game.activeColors : [0, 1, 2, 3];
      colorStrip.textContent = cols.map((cid) => BLOCKS[cid]?.emoji || '').join('');
      colorStrip.title = `현재 4색 보드: ${cols.map((cid) => BLOCKS[cid]?.name || '').join(' · ')} (동행 동료 우선 → 약점 우선 → 기타)`;
    }

    renderTurn0TicketBar();
    renderReplyBanner();
  }

  const pendingRecruitQueue = [];
  let activeRecruitEntry = null;

  function renderRecruitModalItem(entry) {
    const modal = document.getElementById('mp-recruit-modal');
    const sk = entry?.skill;
    if (!modal || !sk) return;
    activeRecruitEntry = entry;
    const ribbonEl = document.getElementById('mp-recruit-ribbon');
    const medEl = document.getElementById('mp-recruit-medallion');
    const elTag = document.getElementById('mp-recruit-el');
    const nameEl = document.getElementById('mp-recruit-name');
    const skillEl = document.getElementById('mp-recruit-skill');
    const descEl = document.getElementById('mp-recruit-desc');
    const statusEl = document.getElementById('mp-recruit-status');

    const reqBlk = BLOCKS[sk.reqColor];
    const curEqIds = game ? game.getEquippedSkills() : (Array.isArray(saveData?.equippedSkills) ? saveData.equippedSkills : []);
    const curCompanion = curEqIds[0] ? HERO_SKILLS[curEqIds[0]] : null;
    if (ribbonEl) {
      ribbonEl.textContent = sk.autoRecruit
        ? '🎉 NEW COMPANION · 동료 합류! 🎉'
        : '✨ NEW COMPANION · 동료 영입! ✨';
    }
    if (medEl) {
      const portrait = getCompanionPortrait(sk);
      if (portrait) {
        medEl.classList.add('has-sd');
        medEl.innerHTML = `<img class="mp-recruit-sd-img" src="${portrait}" alt="${sk.name}" /><span class="mp-recruit-sd-badge">${sk.icon}</span>`;
        medEl.style.background = `radial-gradient(circle at 50% 42%, rgba(255, 251, 235, 0.42) 0%, ${sk.color || '#f59e0b'}88 58%, rgba(18, 24, 58, 0.92) 100%)`;
      } else {
        medEl.classList.remove('has-sd');
        medEl.textContent = sk.icon;
        medEl.style.background = `radial-gradient(circle at 32% 28%, #fffbeb 0%, ${sk.color || '#f59e0b'} 62%, #1e1b4b 100%)`;
      }
      medEl.style.setProperty('--mp-rec-glow', sk.color || '#fde047');
    }
    if (elTag) {
      elTag.textContent = reqBlk ? `${reqBlk.emoji} ${reqBlk.name} 속성 · ${sk.reqLabel}` : sk.reqLabel;
    }
    if (nameEl) nameEl.textContent = sk.name;
    if (skillEl) skillEl.textContent = `⚡ 고유 스킬: ${sk.skillName || sk.name}`;
    if (descEl) descEl.textContent = sk.desc;
    if (statusEl) {
      statusEl.classList.remove('roster');
      if (curCompanion && curCompanion.id !== sk.id) {
        statusEl.textContent = `🤝 바로 동행할까요? (현재 동행: ${curCompanion.icon} ${curCompanion.name})`;
      } else {
        statusEl.textContent = '🤝 새로운 동료가 합류했습니다! 바로 동행할까요?';
      }
    }
    if (sound && typeof sound.playRecruitFanfare === 'function') sound.playRecruitFanfare();
    modal.classList.add('show');
  }

  function showCompanionRecruitModal(entries) {
    const list = (Array.isArray(entries) ? entries : [entries]).filter((e) => e && e.skill);
    if (list.length === 0) return;
    pendingRecruitQueue.push(...list);
    const modal = document.getElementById('mp-recruit-modal');
    if (modal && !modal.classList.contains('show')) {
      const next = pendingRecruitQueue.shift();
      renderRecruitModalItem(next);
    }
  }

  async function handleRecruitModalChoice(shouldEquip) {
    const entry = activeRecruitEntry;
    const sk = entry?.skill;
    if (shouldEquip && sk && !entry.isPreview && Array.isArray(saveData?.unlockedSkills) && saveData.unlockedSkills.includes(sk.id)) {
      const nextEq = [sk.id];
      saveData.equippedSkills = nextEq;
      saveData.selectedSkill = sk.id;
      if (game) game.syncEquippedSkills(nextEq);
      if (game && (game.status === 'playing' || game.status === 'animating')) saveData.activeRun = game.serializeRun();
      await saveGameData(saveData);
      if (sound && typeof sound.playPop === 'function') sound.playPop(2, 4, true);
      if (document.getElementById('mp-shop-modal')?.classList.contains('show')) renderShopModal();
      renderHud();
    } else if (!shouldEquip && sound && typeof sound.playPop === 'function') {
      sound.playPop(1, 2, false);
    }
    advanceRecruitModalQueue();
  }

  function advanceRecruitModalQueue() {
    const modal = document.getElementById('mp-recruit-modal');
    if (pendingRecruitQueue.length > 0) {
      const next = pendingRecruitQueue.shift();
      renderRecruitModalItem(next);
      return;
    }
    activeRecruitEntry = null;
    if (modal) modal.classList.remove('show');
    if (scheduleFitFn) scheduleFitFn();
    flushPendingGimmickTutorial();
  }

  let shopCarouselSelectedId = null;
  let shopVisibleIdsCache = [];

  function stepShopCarousel(delta) {
    if (!Array.isArray(shopVisibleIdsCache) || shopVisibleIdsCache.length <= 1) return;
    const curIdx = Math.max(0, shopVisibleIdsCache.indexOf(shopCarouselSelectedId));
    const nextIdx = (curIdx + delta + shopVisibleIdsCache.length) % shopVisibleIdsCache.length;
    shopCarouselSelectedId = shopVisibleIdsCache[nextIdx];
    if (sound && typeof sound.playPop === 'function') sound.playPop(1, 2, false);
    renderShopModal();
  }

  function renderShopModal() {
    const coins = saveData.coins || 0;
    const eq = game ? game.getEquippedSkills() : (Array.isArray(saveData.equippedSkills) ? saveData.equippedSkills : []);
    const eqSkill = eq[0] ? HERO_SKILLS[eq[0]] : null;
    const coinsEl = document.getElementById('mp-shop-coins');
    if (coinsEl) {
      if (eqSkill) {
        const eqLabel = eqSkill.skillName && eqSkill.skillName !== eqSkill.name
          ? `${getSkillDisplayName(eqSkill, saveData)} · ${eqSkill.skillName}`
          : getSkillDisplayName(eqSkill, saveData);
        coinsEl.textContent = `🪙 ${coins.toLocaleString()} 코인 · 동행 중: ${eqSkill.icon} ${eqLabel}`;
      } else {
        coinsEl.textContent = `🪙 ${coins.toLocaleString()} 코인 · 동행 중인 동료 없음`;
      }
    }

    const listEl = document.getElementById('mp-shop-list');
    if (!listEl) return;
    const unlocked = Array.isArray(saveData.unlockedSkills) ? saveData.unlockedSkills : [];

    const allSkills = Object.values(HERO_SKILLS);
    const visibleSkills = allSkills.filter((sk) => unlocked.includes(sk.id) || isSkillUnlockedByWave(sk, saveData));
    const hiddenCount = allSkills.length - visibleSkills.length;
    shopVisibleIdsCache = visibleSkills.map((s) => s.id);

    if (visibleSkills.length === 0) {
      shopCarouselSelectedId = null;
      listEl.innerHTML = `
        <div style="text-align:center;padding:18px 12px;border-radius:14px;border:1.5px dashed rgba(253,224,71,0.45);background:rgba(253,224,71,0.08);font-size:12px;color:#fef08a;font-weight:800;line-height:1.5;">
          🔥 칠리 사막 1스테이지를 클리어하면<br/>첫 동료 <b>블레인</b>이 자동 영입됩니다!
        </div>
        ${hiddenCount > 0 ? `<div class="mp-shop-hidden-hint">🔒 스테이지 1단계를 클리어하면 새로운 동료가 합류·해금됩니다!</div>` : ''}`;
      return;
    }

    let activeIdx = visibleSkills.findIndex((s) => s.id === shopCarouselSelectedId);
    if (activeIdx < 0) {
      activeIdx = eqSkill ? visibleSkills.findIndex((s) => s.id === eqSkill.id) : 0;
      if (activeIdx < 0) activeIdx = 0;
    }
    const sk = visibleSkills[activeIdx];
    shopCarouselSelectedId = sk.id;

    const total = visibleSkills.length;
    const canSlide = total > 1;
    const prevSk = canSlide ? visibleSkills[(activeIdx - 1 + total) % total] : null;
    const nextSk = canSlide ? visibleSkills[(activeIdx + 1) % total] : null;

    const isOwned = unlocked.includes(sk.id);
    const isEq = eq.includes(sk.id);
    const waveMet = isSkillUnlockedByWave(sk, saveData);
    const unlockTxt = getSkillUnlockLabel(sk);
    const canBuy = waveMet && coins >= sk.cost;
    const lv = isOwned ? getSkillLevel(sk, saveData) : 0;
    const maxLv = getSkillMaxLevel(sk);
    const effMax = getEffectiveSkillChargeMax(sk, saveData);
    const effReqLabel = isOwned ? getEffectiveSkillReqLabel(sk, saveData) : sk.reqLabel;
    const nextUpg = isOwned ? getNextSkillUpgrade(sk, saveData) : null;

    let btnHtml = '';
    if (isEq) {
      btnHtml = `<button class="eq" data-act="unequip" data-sid="${sk.id}" title="클릭하면 동행을 해제합니다">✅ 동행 중</button>`;
    } else if (isOwned) {
      btnHtml = eq.length > 0
        ? `<button data-act="equip" data-sid="${sk.id}" title="이 동료로 교체 동행하기">🔄 동행 교체</button>`
        : `<button data-act="equip" data-sid="${sk.id}" title="이 동료와 동행하기">🤝 동행하기</button>`;
    } else {
      btnHtml = `<button class="buy" data-act="buy" data-sid="${sk.id}" ${canBuy ? '' : 'disabled'}>🤝 영입 🪙${sk.cost.toLocaleString()}</button>`;
    }

    if (isOwned && maxLv > 0) {
      if (nextUpg) {
        const canUpg = coins >= nextUpg.cost;
        btnHtml += `<button class="upg" data-act="upgrade" data-sid="${sk.id}" ${canUpg ? '' : 'disabled'}>⬆️ +${nextUpg.level} 강화 🪙${nextUpg.cost.toLocaleString()}</button>`;
      } else {
        btnHtml += `<button class="upg-max" disabled>✨ MAX</button>`;
      }
    }

    const renderPeekInner = (peer) => {
      const pImg = getCompanionPortrait(peer);
      if (pImg) return `<img class="mp-shop-peek-img" src="${pImg}" alt="${peer.name}" />`;
      return `<div class="mp-shop-peek-orb" style="background:radial-gradient(circle at 35% 30%, #fffbeb 0%, ${peer.color || '#f59e0b'} 65%, #1e1b4b 100%);">${peer.icon}</div>`;
    };

    const portrait = getCompanionPortrait(sk);
    const heroInner = portrait
      ? `<img class="mp-shop-hero-img" src="${portrait}" alt="${sk.name}" />`
      : `<div class="mp-shop-hero-orb" style="background:radial-gradient(circle at 35% 30%, #fffbeb 0%, ${sk.color || '#f59e0b'} 65%, #1e1b4b 100%);">${sk.icon}</div>`;

    const reqBlk = BLOCKS[sk.reqColor];
    const elBadgeTxt = reqBlk ? `${reqBlk.emoji} ${reqBlk.name}` : sk.icon;
    const lvBadge = lv > 0 ? `<span class="mp-shop-lv">+${lv}</span>` : '';
    const skNameHtml = sk.skillName && sk.skillName !== sk.name ? `<span class="mp-shop-skname">⚡ ${sk.skillName}</span>` : '';
    const upgInfoHtml = isOwned && maxLv > 0
      ? (nextUpg
        ? `<div class="mp-shop-upg-info">⬆️ +${nextUpg.level} 강화 시 필요 블록 ${effMax}개 → ${nextUpg.chargeMax}개</div>`
        : `<div class="mp-shop-upg-info max">✨ 최대 강화 달성 (+${maxLv} · ${sk.chargeMax}개 → ${effMax}개)</div>`)
      : '';
    const reqTag = !isOwned && unlockTxt ? `<div class="mp-shop-unlock">🔓 영입 조건: ${unlockTxt}</div>` : '';

    const dotsHtml = visibleSkills.map((item, idx) => {
      const cls = ['mp-shop-dot', idx === activeIdx ? 'active' : '', eq.includes(item.id) ? 'eq' : ''].filter(Boolean).join(' ');
      return `<button type="button" class="${cls}" data-slide-id="${item.id}" title="${item.name}"></button>`;
    }).join('');

    listEl.innerHTML = `
      <div class="mp-shop-carousel ${isEq ? 'equipped' : ''}" style="--mp-shop-glow:${sk.color || '#fde047'}66;">
        <div class="mp-shop-nav">
          <button type="button" class="mp-shop-nav-btn" id="mp-shop-prev" ${canSlide ? '' : 'disabled'} title="이전 동료 (←)">‹</button>
          <div class="mp-shop-nav-mid">
            <div class="mp-shop-nav-line">${activeIdx + 1} / ${total}${canSlide ? ' · 좌우 슬라이드' : ''}</div>
            ${canSlide ? `<div class="mp-shop-dots">${dotsHtml}</div>` : ''}
          </div>
          <button type="button" class="mp-shop-nav-btn" id="mp-shop-next" ${canSlide ? '' : 'disabled'} title="다음 동료 (→)">›</button>
        </div>

        <div class="mp-shop-stage" id="mp-shop-stage">
          ${prevSk ? `<button type="button" class="mp-shop-peek left" data-slide-dir="-1" title="${prevSk.name} 보기">${renderPeekInner(prevSk)}</button>` : ''}
          <div class="mp-shop-hero">
            ${heroInner}
          </div>
          ${nextSk ? `<button type="button" class="mp-shop-peek right" data-slide-dir="1" title="${nextSk.name} 보기">${renderPeekInner(nextSk)}</button>` : ''}
          <span class="mp-shop-hero-el">${elBadgeTxt}</span>
          ${isEq ? '<span class="mp-shop-hero-badge">✅ 동행 중</span>' : ''}
        </div>

        <div class="mp-shop-name-wrap">
          <div class="mp-shop-name">${sk.name} ${lvBadge}</div>
          <div class="mp-shop-submeta">
            ${skNameHtml}
            <span class="mp-shop-req ${lv > 0 ? 'boosted' : ''}">${effReqLabel}</span>
          </div>
        </div>

        <div class="mp-shop-divider"></div>

        <div class="mp-shop-desc-box">
          <div class="mp-shop-desc">${sk.desc}</div>
          ${upgInfoHtml}
          ${reqTag}
        </div>

        <div class="mp-shop-act">${btnHtml}</div>
      </div>
      ${hiddenCount > 0 ? `<div class="mp-shop-hidden-hint">🔒 스테이지 1단계를 클리어하면 신규 동료 ${hiddenCount}명이 추가로 합류·해금됩니다!</div>` : ''}
    `;

    document.getElementById('mp-shop-prev')?.addEventListener('click', () => stepShopCarousel(-1));
    document.getElementById('mp-shop-next')?.addEventListener('click', () => stepShopCarousel(1));
    listEl.querySelectorAll('button[data-slide-dir]').forEach((btn) => {
      btn.addEventListener('click', () => stepShopCarousel(Number(btn.dataset.slideDir) || 0));
    });
    listEl.querySelectorAll('button[data-slide-id]').forEach((dot) => {
      dot.addEventListener('click', () => {
        const targetId = dot.dataset.slideId;
        if (targetId && targetId !== shopCarouselSelectedId) {
          shopCarouselSelectedId = targetId;
          if (sound && typeof sound.playPop === 'function') sound.playPop(1, 2, false);
          renderShopModal();
        }
      });
    });

    const stageEl = document.getElementById('mp-shop-stage');
    if (stageEl && canSlide) {
      let dragStartX = null;
      let dragStartY = null;
      stageEl.addEventListener('pointerdown', (e) => {
        if (e.target && e.target.closest && e.target.closest('button[data-slide-dir]')) return;
        dragStartX = e.clientX;
        dragStartY = e.clientY;
      });
      const endDrag = (e) => {
        if (dragStartX == null) return;
        const dx = e.clientX - dragStartX;
        const dy = e.clientY - dragStartY;
        dragStartX = null;
        dragStartY = null;
        if (Math.abs(dx) >= 34 && Math.abs(dx) > Math.abs(dy) * 1.1) {
          stepShopCarousel(dx < 0 ? 1 : -1);
        }
      };
      stageEl.addEventListener('pointerup', endDrag);
      stageEl.addEventListener('pointercancel', () => { dragStartX = null; dragStartY = null; });
      let wheelLock = 0;
      stageEl.addEventListener('wheel', (e) => {
        const now = Date.now();
        if (now - wheelLock < 220) return;
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        if (Math.abs(delta) >= 18) {
          e.preventDefault();
          wheelLock = now;
          stepShopCarousel(delta > 0 ? 1 : -1);
        }
      }, { passive: false });
    }

    listEl.querySelectorAll('button[data-sid]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const sid = btn.dataset.sid;
        const act = btn.dataset.act;
        const targetSk = HERO_SKILLS[sid];
        if (!targetSk) return;

        if (act === 'buy') {
          if (!isSkillUnlockedByWave(targetSk, saveData) || (saveData.coins || 0) < targetSk.cost) return;
          saveData.coins -= targetSk.cost;
          if (!Array.isArray(saveData.unlockedSkills)) saveData.unlockedSkills = [];
          if (!saveData.unlockedSkills.includes(sid)) saveData.unlockedSkills.push(sid);
          if (game && (game.status === 'playing' || game.status === 'animating')) saveData.activeRun = game.serializeRun();
          await saveGameData(saveData);
          renderShopModal();
          renderHud();
          showCompanionRecruitModal([{ skill: targetSk }]);
        } else if (act === 'upgrade') {
          if (!saveData.unlockedSkills.includes(sid)) return;
          const next = getNextSkillUpgrade(sid, saveData);
          if (!next || (saveData.coins || 0) < next.cost) return;
          saveData.coins -= next.cost;
          if (!saveData.skillLevels || typeof saveData.skillLevels !== 'object') saveData.skillLevels = {};
          saveData.skillLevels[sid] = next.level;
          sound.playSkillSpawn();
          if (game && (game.status === 'playing' || game.status === 'animating')) {
            game.trySpawnSkillBlocksFromCharge();
            game.ensurePlayableBoard(false);
            game.computeClusterHints();
            saveData.activeRun = game.serializeRun();
          }
          await saveGameData(saveData);
          renderShopModal();
          renderHud();
        } else if (act === 'equip') {
          if (!saveData.unlockedSkills.includes(sid)) return;
          const nextEq = [sid];
          saveData.equippedSkills = nextEq;
          saveData.selectedSkill = sid;
          if (game) game.syncEquippedSkills(nextEq);
          sound.playPop(2, 4, true);
          if (game && (game.status === 'playing' || game.status === 'animating')) saveData.activeRun = game.serializeRun();
          await saveGameData(saveData);
          renderShopModal();
          renderHud();
          if (scheduleFitFn) scheduleFitFn();
        } else if (act === 'unequip') {
          const curEq = game ? [...game.getEquippedSkills()] : (Array.isArray(saveData.equippedSkills) ? [...saveData.equippedSkills] : []);
          const nextEq = curEq.filter((id) => id !== sid);
          saveData.equippedSkills = nextEq;
          saveData.selectedSkill = nextEq[0] || null;
          if (game) game.syncEquippedSkills(nextEq);
          sound.playPop(1, 2, false);
          if (game && (game.status === 'playing' || game.status === 'animating')) saveData.activeRun = game.serializeRun();
          await saveGameData(saveData);
          renderShopModal();
          renderHud();
          if (scheduleFitFn) scheduleFitFn();
        }
      });
    });
  }

  function showSkillUnlockModal(skills, reachedWave) {
    if (!skills || skills.length === 0) return;
    const titleEl = document.getElementById('mp-unlock-title');
    const descEl = document.getElementById('mp-unlock-desc');
    const chipsEl = document.getElementById('mp-unlock-chips');
    const headTxt = typeof reachedWave === 'string' ? reachedWave : `WAVE ${reachedWave} 도달`;
    if (titleEl) titleEl.textContent = `🎉 ${headTxt}! 새 동료 합류/해금`;
    if (descEl) descEl.textContent = formatUnlockSummary(skills);
    if (chipsEl) {
      chipsEl.innerHTML = skills
        .map((sk) => {
          const priceTag = (sk.autoRecruit || !sk.cost) ? '자동 영입' : `🪙${sk.cost.toLocaleString()}`;
          const nameTxt = sk.skillName && sk.skillName !== sk.name ? `${sk.name} · ${sk.skillName}` : sk.name;
          return `<span class="mp-unlock-chip">${sk.icon} ${nameTxt} (${priceTag})</span>`;
        })
        .join('');
    }
    const modal = document.getElementById('mp-unlock-modal');
    if (modal) modal.classList.add('show');
  }

  function showSpecialBossModal(bossInfo, monster) {
    const modal = document.getElementById('mp-boss-warn-modal');
    if (!modal || !bossInfo) return;
    const badgeEl = document.getElementById('mp-boss-warn-badge');
    const imgEl = document.getElementById('mp-boss-warn-img');
    const titleEl = document.getElementById('mp-boss-warn-title');
    const sumEl = document.getElementById('mp-boss-warn-summary');
    const bodyEl = document.getElementById('mp-boss-warn-body');
    if (badgeEl) badgeEl.textContent = `⚠️ ${bossInfo.badgeLabel}`;
    if (imgEl) {
      imgEl.src = MONSTER_SPRITES[bossInfo.art] || '';
      imgEl.alt = bossInfo.name;
    }
    if (titleEl) titleEl.textContent = bossInfo.title;
    if (sumEl) sumEl.textContent = bossInfo.summary;
    if (bodyEl) {
      const hpLine = monster ? `<div class="mp-tut-row"><strong>❤️ 보스 정보:</strong> 체력 <b>${monster.maxHp}</b> · 빠른 공격 <b>${monster.atkTurns}턴</b> (피격 시 ❤️ -1 · <b>${bossInfo.shortBadge}</b> 표식 확인!)</div>` : '';
      bodyEl.innerHTML = `
        ${hpLine}
        <div class="mp-tut-row"><strong>📍 기믹 생성:</strong> ${bossInfo.spawnRule}</div>
        <div class="mp-tut-row"><strong>⚔️ 피해 방법:</strong> ${bossInfo.damageRule}</div>
        <div class="mp-tut-row"><strong>💡 공략 팁:</strong> ${bossInfo.tip}</div>
      `;
    }
    modal.classList.add('show');
  }

  function showStageClearModal(info) {
    const modal = document.getElementById('mp-clear-modal');
    if (!modal) return;
    const stName = info.stageName || (game ? game.currentStage.name : '스테이지');
    const stIcon = info.stageIcon || (game ? game.currentStage.icon : '🏆');
    const trophyEl = document.getElementById('mp-clear-trophy');
    const badgeEl = document.getElementById('mp-clear-badge');
    const titleEl = document.getElementById('mp-clear-title');
    const descEl = document.getElementById('mp-clear-desc');
    const unlockBox = document.getElementById('mp-clear-unlocks');
    const chipsEl = document.getElementById('mp-clear-skill-chips');
    const subNum = Math.max(1, Math.min(LAND_SUBSTAGE_COUNT, Math.floor(Number(info.subStage) || LAND_SUBSTAGE_COUNT)));
    const isLand = Boolean(info.isLandClear || subNum >= LAND_SUBSTAGE_COUNT);
    if (trophyEl) trophyEl.textContent = info.allStagesCleared ? '👑' : isLand ? '🏆' : '🎉';
    if (badgeEl) {
      badgeEl.textContent = info.allStagesCleared
        ? `👑 ALL ${STAGES.length} LANDS COMPLETE! 👑`
        : isLand
          ? `🏆 ${stIcon} ALL ${LAND_SUBSTAGE_COUNT} STAGES CLEAR 🏆`
          : `✨ ${stIcon} STAGE ${subNum}/${LAND_SUBSTAGE_COUNT} CLEAR ✨`;
    }
    if (titleEl) {
      titleEl.textContent = isLand
        ? `🎉 ${stName} 완주 축하합니다!`
        : `✨ ${stName} ${subNum}스테이지 클리어!`;
    }
    if (descEl) {
      const turnTag = Number(info.turnsUsed) > 0 ? ` · ⏱️ ${info.turnsUsed}턴` : '';
      descEl.textContent = info.isLandClear
        ? `${stName}의 모든 ${LAND_SUBSTAGE_COUNT}스테이지를 완주했습니다! 🐾 ${info.kills}마리${turnTag}`
        : `${stName} ${info.subStage || 1}스테이지 돌파! 🐾 ${info.kills}마리${turnTag}`;
    }
    const unlockLines = [];
    if (info.firstClearBonus > 0) {
      unlockLines.push(`🪙 첫 클리어 보너스: +${info.firstClearBonus.toLocaleString()} 코인 지급! (보유 🪙${(saveData?.coins || 0).toLocaleString()})`);
    }
    if (Array.isArray(info.newlyOpenedStages) && info.newlyOpenedStages.length > 0) {
      unlockLines.push(`🗺️ 신규 스테이지 개방: ${info.newlyOpenedStages.map((x) => `${x.icon} ${x.name}`).join(', ')}`);
    }
    if (Array.isArray(info.newlyUnlockedSkills) && info.newlyUnlockedSkills.length > 0) {
      unlockLines.push(formatUnlockSummary(info.newlyUnlockedSkills));
    }
    if (unlockBox) {
      if (unlockLines.length > 0) {
        unlockBox.innerHTML = unlockLines.join('<br/>');
        unlockBox.style.display = '';
      } else {
        unlockBox.style.display = 'none';
      }
    }
    const hasNewSkills = Array.isArray(info.newlyUnlockedSkills) && info.newlyUnlockedSkills.length > 0;
    if (chipsEl) {
      if (hasNewSkills) {
        chipsEl.innerHTML = info.newlyUnlockedSkills
          .map((sk) => {
            const priceTag = (sk.autoRecruit || !sk.cost) ? '자동 영입' : `🪙${sk.cost.toLocaleString()}`;
            const nameTxt = sk.skillName && sk.skillName !== sk.name ? `${sk.name} · ${sk.skillName}` : sk.name;
            return `<span class="mp-unlock-chip">${sk.icon} ${nameTxt} (${priceTag})</span>`;
          })
          .join('');
        chipsEl.style.display = 'flex';
      } else {
        chipsEl.style.display = 'none';
      }
    }
    const nextBtn = document.getElementById('mp-clear-next');
    const hasNextSub = !isLand && Number(info.nextSubStage) > 0 && Number(info.nextSubStage) <= LAND_SUBSTAGE_COUNT;
    if (hasNextSub) {
      pendingNextClearTarget = { stageId: info.stageId || game?.currentStageId, subStage: Number(info.nextSubStage) };
      if (nextBtn) {
        nextBtn.textContent = `▶ ${info.nextSubStage}스테이지 도전`;
        nextBtn.style.display = '';
      }
    } else {
      pendingNextClearTarget = null;
      if (nextBtn) nextBtn.style.display = 'none';
    }
    const shopBtn = document.getElementById('mp-clear-shop');
    if (shopBtn) shopBtn.style.display = hasNewSkills ? '' : 'none';
    renderTicketPicker('mp-clear-tickets');
    modal.classList.add('show');
    if (Array.isArray(info.autoRecruited) && info.autoRecruited.length > 0) {
      showCompanionRecruitModal(info.autoRecruited);
    }
  }

  function showGameOverModal(info) {
    if (info && info.reason === 'victory') {
      showStageClearModal(info);
      return;
    }
    const modal = document.getElementById('mp-over-modal');
    const card = modal ? modal.querySelector('.mp-card') : null;
    if (card) card.classList.remove('victory');
    const stName = info.stageName || (game ? game.currentStage.name : '스테이지');
    document.getElementById('mp-over-title').textContent = info.reason === 'hp'
      ? '💔 하트가 모두 소진되었어요!'
      : '🧩 더 이상 움직일 수 없어요!';
    document.getElementById('mp-over-desc').textContent =
      `${stName} ${info.subStage ?? game?.subStage ?? 1}-${info.wave}/${STAGE_WAVE_COUNT}에서 종료! ${info.kills}마리 처치 (획득 코인은 유지됩니다!)`;
    const retryBtn = document.getElementById('mp-over-retry');
    if (retryBtn) retryBtn.textContent = '다시 도전';
    renderTicketPicker('mp-over-tickets');
    if (modal) modal.classList.add('show');
  }

  // =========================================================================
  // 7. RisuAI Reply Monitor, Booster Ticket Rewards & Instant Entry Bootstrap
  // =========================================================================

  async function getCurrentChatSnapshot() {
    if (!RisuAPI) return null;
    try {
      let charName = null;
      let chat = null;
      let charIdx = -1;
      let chatIdx = -1;

      if (typeof RisuAPI.getCurrentCharacterIndex === 'function' && typeof RisuAPI.getCurrentChatIndex === 'function') {
        charIdx = await RisuAPI.getCurrentCharacterIndex();
        chatIdx = await RisuAPI.getCurrentChatIndex();
        if (charIdx >= 0 && chatIdx >= 0 && typeof RisuAPI.getChatFromIndex === 'function') {
          chat = await RisuAPI.getChatFromIndex(charIdx, chatIdx);
        }
      }
      if (typeof RisuAPI.getCharacter === 'function') {
        const ch = await RisuAPI.getCharacter();
        if (ch) {
          if (ch.name) charName = String(ch.name).slice(0, 24);
          if (!chat && Array.isArray(ch.chats)) {
            const page = Math.max(0, Number(ch.chatPage) || 0);
            chat = ch.chats[page] || null;
            if (chatIdx < 0) chatIdx = page;
          }
        }
      }
      const msgs = Array.isArray(chat?.message) ? chat.message : [];
      const last = msgs.length > 0 ? msgs[msgs.length - 1] : null;
      const lastRole = last ? String(last.role || '') : '';
      const lastLen = last && typeof last.data === 'string' ? last.data.length : 0;
      const key = `${charIdx}:${chatIdx}:${charName || ''}`;
      return { key, charName, count: msgs.length, lastRole, lastLen };
    } catch (_) {
      return null;
    }
  }

  async function awardReplyTicket(sig = '', playChime = true, force = false) {
    if (!saveData) return null;
    const now = Date.now();
    if (!force) {
      if (sig && sig === lastAwardedSig) return null;
      if (now - lastTicketAwardAt < 2500) return null;
    }
    const picked = grantRandomBoosterTicket(saveData);
    if (!picked) return null;
    lastTicketAwardAt = now;
    if (sig) lastAwardedSig = sig;
    replyStatus = 'arrived';
    replyLastTicket = picked;

    if (isOpen) {
      if (playChime && sound && typeof sound.playReplyArrived === 'function') {
        sound.playReplyArrived();
      }
      renderReplyBanner();
      renderAllTicketPickers();
      if (game && (game.status === 'playing' || game.status === 'animating')) {
        game.spawnPopup(
          GRID_SIZE / 2,
          1.35,
          `💬 답장 도착! 🎟️ ${picked.icon} ${picked.shortName} +1`,
          '#86efac',
          1.18
        );
      }
    } else {
      if (!Array.isArray(saveData.pendingTicketNotices)) saveData.pendingTicketNotices = [];
      saveData.pendingTicketNotices.push(picked.id);
      if (saveData.pendingTicketNotices.length > 12) {
        saveData.pendingTicketNotices = saveData.pendingTicketNotices.slice(-12);
      }
    }
    await saveGameData(saveData);
    return picked;
  }

  async function pollRisuChatStatus() {
    if (!isOpen || !RisuAPI) return;
    const snap = await getCurrentChatSnapshot();
    if (!snap) return;
    if (snap.charName) replyCharName = snap.charName;
    if (!chatBaseline || chatBaseline.key !== snap.key) {
      chatBaseline = { ...snap, growing: false };
      renderReplyBanner();
      return;
    }
    if (snap.count > chatBaseline.count && snap.lastRole === 'user') {
      replyStatus = 'generating';
      replyLastTicket = null;
      chatBaseline = { ...snap, growing: false };
      renderReplyBanner();
      return;
    }
    if (snap.lastRole === 'char') {
      if (snap.count > chatBaseline.count) {
        chatBaseline = { ...snap, growing: true };
        if (replyStatus !== 'arrived') replyStatus = 'streaming';
        renderReplyBanner();
        return;
      }
      if (snap.lastLen !== chatBaseline.lastLen) {
        chatBaseline.lastLen = snap.lastLen;
        chatBaseline.growing = true;
        if (replyStatus !== 'arrived') replyStatus = 'streaming';
        renderReplyBanner();
        return;
      }
      if (chatBaseline.growing) {
        chatBaseline.growing = false;
        const sig = `${snap.key}:${snap.count}:${snap.lastLen}`;
        await awardReplyTicket(sig, true, false);
        return;
      }
    }
    renderReplyBanner();
  }

  function startChatPolling() {
    stopChatPolling();
    if (!RisuAPI) return;
    chatPollTimer = setInterval(() => {
      pollRisuChatStatus().catch(() => {});
    }, 1800);
  }

  function stopChatPolling() {
    if (chatPollTimer) {
      clearInterval(chatPollTimer);
      chatPollTimer = null;
    }
  }

  function flushPendingTicketNotices() {
    if (!saveData || !Array.isArray(saveData.pendingTicketNotices) || saveData.pendingTicketNotices.length === 0) return;
    const notices = saveData.pendingTicketNotices.splice(0, saveData.pendingTicketNotices.length);
    saveGameData(saveData);
    const counts = {};
    for (const id of notices) {
      if (BOOSTER_TICKET_MAP[id]) counts[id] = (counts[id] || 0) + 1;
    }
    const parts = Object.entries(counts).map(([id, n]) => `${BOOSTER_TICKET_MAP[id].icon}${BOOSTER_TICKET_MAP[id].shortName}×${n}`);
    if (parts.length > 0 && game && (game.status === 'playing' || game.status === 'animating')) {
      game.spawnPopup(GRID_SIZE / 2, 1.4, `🎟️ 채팅 보너스! ${parts.join(' ')}`, '#fde047', 1.18);
    }
  }

  async function openGame() {
    buildUI();
    isOpen = true;
    hideStartScreen();
    if (game && game.status !== 'playing' && game.status !== 'animating') {
      if (saveData.activeRun && game.restoreRun(saveData.activeRun)) {
        hideStartScreen();
      } else {
        const target = pickQuickResumeStage(saveData);
        game.startStage(target.stageId, false, target.subStage);
      }
    }

    const snap = await getCurrentChatSnapshot();
    if (snap) {
      if (snap.charName) replyCharName = snap.charName;
      chatBaseline = { ...snap, growing: false };
    } else {
      const charName = await getActiveCharacterName();
      if (charName) replyCharName = charName;
    }
    renderReplyBanner();
    renderHud();
    renderAllTicketPickers();
    flushPendingTicketNotices();
    if (!saveData.basicTutorialSeen && coachStep === 0) {
      startInteractiveTutorial();
    }

    if (RisuAPI && typeof RisuAPI.showContainer === 'function') {
      await RisuAPI.showContainer('fullscreen');
    }
    if (scheduleFitFn) scheduleFitFn();
    if (game) game.startLoop();
    startChatPolling();
  }

  async function closeGame() {
    isOpen = false;
    stopChatPolling();
    if (replyStatus === 'arrived') {
      replyStatus = 'idle';
      replyLastTicket = null;
    }
    if (game) {
      if (game.status === 'playing' || game.status === 'animating') game.persistActiveRun();
      game.stopLoop();
    }
    if (RisuAPI && typeof RisuAPI.hideContainer === 'function') {
      await RisuAPI.hideContainer();
    }
  }

  const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>`;

  try {
    saveData = await loadSaveData();
    if (typeof window !== 'undefined' && window.__MP_DEFAULT_DEBUG__) {
      saveData.debugMode = true;
    }

    let defaultSoundArg = null;
    let locArg = 'chat';
    if (RisuAPI && typeof RisuAPI.getArgument === 'function') {
      const sArg = await RisuAPI.getArgument('sound_enabled');
      if (sArg && String(sArg).trim().toLowerCase() === 'off') defaultSoundArg = false;
      const lArg = await RisuAPI.getArgument('button_location');
      const norm = lArg ? String(lArg).trim().toLowerCase() : '';
      if (norm === 'chat' || norm === 'action' || norm === 'hamburger') locArg = norm;
    }

    const initialSound = defaultSoundArg !== null ? defaultSoundArg : saveData.soundOn !== false;
    sound = new SoundEngine(initialSound);

    if (RisuAPI) {
      const btnRes = await RisuAPI.registerButton(
        { name: '퍼즐온리 블라스트', icon: ICON_SVG, iconType: 'html', location: locArg, id: 'risu_puzzleonly_blast_btn' },
        async () => { await openGame(); }
      );
      if (btnRes && btnRes.id) registeredUiIds.push(btnRes.id);

      const setRes = await RisuAPI.registerSetting(
        '퍼즐온리 블라스트',
        async () => { await openGame(); },
        ICON_SVG,
        'html',
        'risu_puzzleonly_blast_setting'
      );
      if (setRes && setRes.id) registeredUiIds.push(setRes.id);

      // RisuAI 채팅 송수신 감지: 유저 입력 시 생성 대기 표시, AI 출력 완료 시 도착 알림 + 랜덤 이용권 1장 지급!
      if (typeof RisuAPI.addRisuScriptHandler === 'function') {
        inputScriptHandler = async (content) => {
          try {
            replyStatus = 'generating';
            replyLastTicket = null;
            if (isOpen) renderReplyBanner();
          } catch (_) {}
          return content;
        };
        outputScriptHandler = async (content) => {
          try {
            const snap = await getCurrentChatSnapshot();
            if (snap) {
              if (snap.charName) replyCharName = snap.charName;
              chatBaseline = { ...snap, growing: false };
            }
            const sig = snap ? `${snap.key}:${snap.count}:${snap.lastLen}` : `out:${String(content || '').length}`;
            await awardReplyTicket(sig, true, false);
          } catch (_) {}
          return content;
        };
        try { await RisuAPI.addRisuScriptHandler('input', inputScriptHandler); } catch (_) {}
        try { await RisuAPI.addRisuScriptHandler('output', outputScriptHandler); } catch (_) {}
      }

      if (typeof RisuAPI.onUnload === 'function') {
        await RisuAPI.onUnload(async () => {
          await closeGame();
          stopChatPolling();
          if (typeof RisuAPI.removeRisuScriptHandler === 'function') {
            if (inputScriptHandler) { try { await RisuAPI.removeRisuScriptHandler('input', inputScriptHandler); } catch (_) {} }
            if (outputScriptHandler) { try { await RisuAPI.removeRisuScriptHandler('output', outputScriptHandler); } catch (_) {} }
          }
          if (scheduleFitFn) {
            window.removeEventListener('resize', scheduleFitFn);
            window.removeEventListener('orientationchange', scheduleFitFn);
            if (window.visualViewport) window.visualViewport.removeEventListener('resize', scheduleFitFn);
          }
          if (resizeObs) { try { resizeObs.disconnect(); } catch (_) {} resizeObs = null; }
          if (onKeyDownFn) window.removeEventListener('keydown', onKeyDownFn);
          if (game) { game.destroy(); game = null; }
          if (sound) sound.close();
          for (const id of registeredUiIds) {
            try { await RisuAPI.unregisterUIPart(id); } catch (_) {}
          }
        });
      }

      console.log('[MonsterPuzzle] RisuAI Plugin v3 v0.26.2 (퍼즐온리 블라스트) initialized (button:', locArg + ')');
    } else {
      await openGame();
    }
  } catch (err) {
    console.log('[MonsterPuzzle] Init error:', err?.message || err);
  }
})();