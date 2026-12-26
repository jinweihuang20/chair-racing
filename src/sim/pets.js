// 可解鎖辦公室／科技趣味飛寵（純外觀＋專屬粒子特效，零數值加成，紀錄挑戰 100% 公平）

export const PETS = {
  none: {
    id: 'none',
    name: '無飛寵',
    desc: '不攜帶飛寵，保持極簡競速風格。',
    trait: '無特效',
    accent: '#9aa3b2',
    cost: 0,
    milestone: null,
  },
  paper_plane: {
    id: 'paper_plane',
    name: '折紙飛機',
    desc: '用影印紙精折的尖頭紙飛機，甩尾時劃出俐落氣流。',
    trait: '氣流拖尾',
    accent: '#d8e9f8',
    cost: 150,
    milestone: { field: 'racesFinished', target: 1, label: '完賽 1 場' },
  },
  coffee_cup: {
    id: 'coffee_cup',
    name: '迷你咖啡杯',
    desc: '長出小翅膀的白瓷馬克杯，飄著熱呼呼的加班蒸氣。',
    trait: '暖白蒸氣',
    accent: '#e6d7c3',
    cost: 350,
    milestone: { field: 'racesFinished', target: 3, label: '累計完賽 3 場' },
  },
  mini_drone: {
    id: 'mini_drone',
    name: '四軸小無人機',
    desc: '霧面碳纖搭賽事紅塗裝，四具旋翼高速運轉跟拍全場。',
    trait: '青白推進火花',
    accent: '#5ceeff',
    cost: 600,
    milestone: { field: 'podiums', target: 1, label: '單場前 3 名' },
  },
  mini_extinguisher: {
    id: 'mini_extinguisher',
    name: '迷你滅火器',
    desc: '辦公室紅瓶二氧化碳滅火器，開氮氣時狂噴濃白冷霧。',
    trait: 'CO₂ 濃白噴霧',
    accent: '#e13b3b',
    cost: 900,
    milestone: { field: 'nitroUses', target: 5, label: '使用氮氣 5 次' },
  },
  desk_bot: {
    id: 'desk_bot',
    name: '漂浮小螢幕機器人',
    desc: '會眨眼的 OLED 夥伴，氮氣會切 > < 衝刺臉！',
    trait: '數位像素光點',
    accent: '#49d8ff',
    cost: 1200,
    milestone: { field: 'wins', target: 1, label: '獲得 1 次冠軍' },
  },
  gold_stapler: {
    id: 'gold_stapler',
    name: '黃金訂書機飛船',
    desc: '傳說級拉絲金星艦，雙藍光噴口灑下星塵。',
    trait: '金色星塵',
    accent: '#f5c451',
    cost: 1800,
    milestone: { field: 'timeTrialsFinished', target: 1, label: '完成 1 次紀錄挑戰' },
  },
};

export const PET_LIST = Object.values(PETS);
export const UNLOCKABLE_PETS = PET_LIST.filter((p) => p.id !== 'none');

export function getPetMilestone(pet, progress) {
  if (!pet || !pet.milestone) return null;
  const { field, target, label } = pet.milestone;
  const raw = Number(progress && progress[field]) || 0;
  const current = Math.max(0, Math.floor(raw));
  return {
    field,
    current,
    target,
    label,
    met: current >= target,
    progressText: `${Math.min(current, target)}/${target}`,
    pct: Math.min(100, Math.round((current / Math.max(1, target)) * 100)),
  };
}

export function isPetUnlocked(progress, petId) {
  const pet = PETS[petId];
  if (!pet) return false;
  if (!pet.cost) return true;
  const list = progress && progress.unlocked && progress.unlocked.pets;
  return Array.isArray(list) && list.includes(petId);
}

// 檢查所有尚未解鎖但已達成條件的飛寵，自動加入 progress.unlocked.pets 並回傳本次新解鎖清單
export function checkPetMilestoneUnlocks(progress) {
  if (!progress) return [];
  if (!progress.unlocked) progress.unlocked = {};
  if (!Array.isArray(progress.unlocked.pets)) progress.unlocked.pets = ['none'];
  const set = new Set(progress.unlocked.pets);
  const newly = [];
  for (const pet of UNLOCKABLE_PETS) {
    if (set.has(pet.id)) continue;
    const ms = getPetMilestone(pet, progress);
    if (ms && ms.met) {
      set.add(pet.id);
      newly.push(pet);
    }
  }
  progress.unlocked.pets = Array.from(set);
  return newly;
}
