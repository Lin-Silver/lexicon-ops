import * as THREE from 'three';
import type { Course } from '../world/bootcamp';
import type { Game } from './game';
import { store } from './store';

/*
 * The Boot Camp tutorial: a fixed sequence of short drills on the training ground. Each step says what to press
 * ([Key] in the text becomes a key cap on the HUD), may place the yellow beacon, and finishes when its check passes.
 */

/** English coins for finishing the Boot Camp the first time. */
export const TUTORIAL_REWARD = 50000;

export interface TutorialRun {
  course: Course;
  step: number;
  stepT: number;
  /** Things noticed along the way (map opened, knife inspected…). */
  flags: Set<string>;
  sprintT: number;
  /** Dummies the player took down, and whether the knife did it. */
  kills: { id: string; melee: boolean }[];
  rangeIds: string[];
  meleeId: string;
  /** Items in the lesson crate when the course began. */
  crateStart: number;
  done: boolean[];
  exitOpen: boolean;
}

export interface TutorialStep {
  en: string;
  zh: string;
  text: string;
  where?: (c: Course, r: TutorialRun, g: Game) => THREE.Vector3 | null;
  enter?: (g: Game, r: TutorialRun) => void;
  check: (g: Game, r: TutorialRun) => boolean;
  progress?: (g: Game, r: TutorialRun) => string;
}

const near = (g: Game, p: THREE.Vector3, r: number) => Math.hypot(g.player.pos.x - p.x, g.player.pos.z - p.z) < r;
const container = (g: Game, id: string) => g.containers.get(id)!;
const rangeDown = (g: Game, r: TutorialRun) => r.rangeIds.filter((id) => g.enemies.some((e) => e.id === id && !e.alive)).length;

export const TUTORIAL_STEPS: TutorialStep[] = [
  {
    en: 'Look and move', zh: '环顾与移动',
    text: '移动鼠标环顾四周，用 [W] [A] [S] [D] 走到黄色信标处。',
    where: (c) => c.walk,
    check: (g, r) => near(g, r.course.walk, 2.2),
  },
  {
    en: 'Sprint', zh: '冲刺',
    text: '按住 [Shift] 加 [W] 冲刺到下一个信标。冲刺会消耗体力。',
    where: (c) => c.sprint,
    check: (g, r) => r.sprintT > 0.6 && near(g, r.course.sprint, 2.5),
    progress: (_g, r) => (r.sprintT > 0.6 ? '已冲刺 ✓' : '按住 Shift'),
  },
  {
    en: 'Jump', zh: '跳跃',
    text: '前面的木栏走不过去：靠近后按 [Space] 跳过去。',
    where: (c) => c.jump,
    check: (g, r) => near(g, r.course.jump, 2.5),
  },
  {
    en: 'Crouch', zh: '蹲伏',
    text: '通道太矮：按 [C] 蹲下（或按住 [Ctrl]）钻过去，出来后再按 [C] 或 [Space] 站起来。',
    where: (c) => c.crawl,
    check: (g, r) => near(g, r.course.crawl, 2.5),
  },
  {
    en: 'Search a container', zh: '搜索容器',
    text: '可以搜索的箱子会发光描边。对准物资箱，看到 [E] 提示后按 [E] 搜索。',
    where: (_c, r, g) => container(g, r.course.crate).pos,
    check: (g, r) => container(g, r.course.crate).opened,
  },
  {
    en: 'Collect loot', zh: '收起物资',
    text: '物品逐个显现。双击物品（或 [Shift] + 左键）直接收进背包，不用拼写，背包会自动排序；也可以点「全部拿取」。贵重物资会优先放进记忆保险箱。',
    check: (g, r) => r.crateStart - container(g, r.course.crate).grid.items.length >= Math.min(3, r.crateStart),
    progress: (g, r) => `已收起 ${r.crateStart - container(g, r.course.crate).grid.items.length}/${r.crateStart}`,
  },
  {
    en: 'Check your gear', zh: '查看背包',
    text: '关掉箱子后按 [Tab] 打开背包：口袋、胸挂、背包和记忆保险箱（死亡不掉落）都在左边。再按 [Tab] 关闭。',
    check: (_g, r) => {
      if (store.invOpen && !store.loot) r.flags.add('inv');
      return r.flags.has('inv') && !store.invOpen;
    },
  },
  {
    en: 'Crack the safe', zh: '拼写开锁',
    text: '保险箱要拼写口令：对准保险箱按 [E]，根据中文和音标拼出单词（训练用词很简单，还有提示）。拼错只要等 2 秒再试。',
    where: (_c, r, g) => container(g, r.course.safe).pos,
    check: (g) => g.safesUnlocked >= 1,
  },
  {
    en: 'Shooting range', zh: '射击训练',
    text: '到射击位，按 [1] 拿出主武器。按住右键瞄准，左键射击，击倒 3 个训练假人；子弹打空按 [R] 换弹。',
    where: (c, r, g) => (rangeDown(g, r) === 0 && !near(g, c.firingLine, 3) ? c.firingLine : null),
    check: (g, r) => rangeDown(g, r) >= r.rangeIds.length,
    progress: (g, r) => `假人 ${rangeDown(g, r)}/${r.rangeIds.length}`,
  },
  {
    en: 'Draw the knife', zh: '掏刀与检视',
    text: '按 [3] 或 [V] 掏出近战刀，再按 [F] 检视。持刀时移动更快。',
    check: (g, r) => {
      if (g.weapons.melee && g.weapons.inspecting) r.flags.add('inspect');
      return r.flags.has('inspect');
    },
  },
  {
    en: 'Silent takedown', zh: '背后偷袭',
    text: '从背后接近面壁的假人：没察觉你的敌人吃左键一刀就会无声倒下（右键是重击）。',
    where: (c) => c.melee.pos,
    check: (_g, r) => r.kills.some((k) => k.id === r.meleeId && k.melee),
  },
  {
    en: 'Heal', zh: '治疗',
    text: '训练模拟你受了伤：按 [H] 快速治疗，会自动使用身上的药品；治疗时移动变慢，挨打会打断。',
    enter: (g) => { g.player.hp = Math.min(g.player.hp, 55); g.hurtFlash(); },
    check: (g) => g.player.hp >= 70,
    progress: (g) => `生命 ${Math.round(g.player.hp)}/${g.player.maxHp}`,
  },
  {
    en: 'Read the map', zh: '查看地图',
    text: '按 [M] 打开地图，找到绿色的撤离点，再按 [M] 关闭。',
    enter: (_g, r) => { r.exitOpen = true; },
    check: (_g, r) => {
      if (store.mapOpen) r.flags.add('map');
      return r.flags.has('map') && !store.mapOpen;
    },
  },
  {
    en: 'Extract', zh: '撤离',
    text: '跑到绿色光柱处，在圈里停留 7 秒完成撤离。正式对局里，只有撤离成功才能带走物资。',
    where: (c) => c.exit,
    check: () => false, // the extraction itself ends the course
  },
];

/** "[Shift] + [W] …" → text and key cap parts for the HUD. */
export function splitKeys(text: string): { key?: string; text?: string }[] {
  return text.split(/(\[[^\]]+\])/).filter(Boolean).map((s) => (s.startsWith('[') ? { key: s.slice(1, -1) } : { text: s }));
}
