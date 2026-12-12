// src/engine/dialogue.ts
// Conversations. What an NPC says is computed from what THAT NPC knows, feels and wants — never from what
// the player knows. A secret the NPC has no way to learn never appears in the text.

import { getGu, RANK_NAMES, SUBSTAGE_NAMES } from '../data/guDefinitions';
import { PRIMEVAL_STONE } from '../data/items';
import type { CharacterState } from './character';
import { PLAYER_ID, type GameEngine } from './gameEngine';
import { LORE_FACT } from './inheritance';
import * as act from './playerActions';

export interface DialogueOption {
  id: string;
  label: string;
}

export interface DialogueNode {
  speaker: string;
  title: string;
  text: string;
  options: DialogueOption[];
  closed: boolean;
}

export interface DialogueOutcome {
  node: DialogueNode;
  /** a panel the game layer opens after the line, if any */
  open: 'shop' | 'starter' | 'study' | 'none';
}

type Reply = { text: string; open?: DialogueOutcome['open'] };
type Run = (e: GameEngine, npc: CharacterState) => Reply;

interface Choice {
  id: string;
  label: string;
  run: Run;
}

const APTITUDE_NAMES: Record<string, string> = { D: '丁等', C: '丙等', B: '乙等', A: '甲等', TEN_EXTREME: '十绝' };

function stageOf(npc: CharacterState): string {
  const ap = npc.aperture;
  return ap.awakened ? `${RANK_NAMES[ap.rank]}${SUBSTAGE_NAMES[ap.subStage]}` : '未开窍';
}

function guList(e: GameEngine, npc: CharacterState): string {
  const health: Record<string, string> = { healthy: '安好', hungry: '微饿', weakened: '衰弱', dying: '垂死', dead: '已死' };
  const owned = e.gu.ownedBy(npc.id);
  return owned.length > 0 ? owned.map((g) => `${getGu(g.definitionId).name}（${health[e.gu.status(g)]}）`).join('、') : '身上并未带蛊';
}

const closed = (npc: CharacterState, text: string): DialogueNode => ({ speaker: npc.name, title: npc.title, text, options: [], closed: true });
const shop: Run = () => ({ text: '货就在担子上，元石现结。', open: 'shop' });
const spar: Run = (e, npc) => {
  const r = act.sparWith(e, npc.id);
  return { text: r.ok ? `「点到即止。」${npc.name}摆开了架势。` : r.reason };
};
const rumor: Run = (e, npc) => {
  const r = act.hearRumorFrom(e, npc.id);
  return { text: r.ok ? '「早年山里有个行者，自称花酒。酿酒不用曲，采花不用春。后来没了踪影，只留下些旧事。」' : r.reason };
};
const brewLore: Run = (e) => {
  const r = act.learnDoorLore(e);
  return { text: r.ok ? '「花酒行者的酒从来不使酒曲，只拿山里的花去酿。山脚下的老人都这么讲。」' : r.reason };
};

const knowsRumor = (e: GameEngine, id: string): boolean => e.inheritance.knowsRumor(id);

// ------------------------------------------------------------------ scripts

const SCRIPTS: Record<string, (e: GameEngine, npc: CharacterState) => Choice[]> = {
  academy_elder: (e, _npc) => {
    const c = e.chapter;
    const out: Choice[] = [];
    if (!c.ceremonyDone) {
      out.push({
        id: 'ceremony',
        label: '「弟子到了。」（参加开窍大典）',
        run: (engine) => {
          const r = act.holdCeremony(engine);
          if (!r.ok) return { text: r.reason };
          return {
            text: `希望蛊的光点没入眉心，下腹一空，随即涌起暖流。家老端详你片刻，缓缓道：「${APTITUDE_NAMES[r.grade ?? '']}资质，真元${r.percent}%。从今日起，你便是蛊师了。」`,
          };
        },
      });
    }
    if (c.ceremonyDone && !c.starterGu) {
      out.push({
        id: 'starter',
        label: '「请家老赐蛊。」',
        run: () => ({
          text: '「族学的规矩，入门蛊虫四选一：月光蛊主攻，活力草蛊主疗，疾步蛊主速，青藤蛊主缚。想清楚再拿——蛊是要养的。」',
          open: 'starter',
        }),
      });
    }
    if (c.starterGu) {
      out.push({
        id: 'teach',
        label: '「请教修行之法。」',
        run: (engine) => {
          if (engine.player.knownFacts.includes('taught:cultivation')) return { text: '「修行没有捷径。去打坐。」' };
          engine.player.knownFacts.push('taught:cultivation');
          engine.refinement.addAttainment(PLAYER_ID, 2);
          return { text: '「真元海日日洗刷窍壁，洗得够了，窍壁自破——打坐便是。元石里也有天然真元，握在手里汲就是了，只是要工夫。酒虫能提纯真元，是好东西，可遇不可求。」' };
        },
      });
      if (!c.trainingDone) {
        out.push({
          id: 'train',
          label: '「家老，我要练月刃。」',
          run: (engine) => {
            const r = act.startTraining(engine);
            return { text: r.ok ? '家老挥手，三只草傀蛊立到空地中央。「用月刃射它们。」' : r.reason };
          },
        });
      }
      out.push({ id: 'study', label: '「借蛊方一观。」', run: () => ({ text: '「蛊方随你看。残缺的，要自己研读补全。」', open: 'study' }) });
      if (e.inheritance.state.claimedBy === PLAYER_ID && !e.inheritance.state.reportedToClan) {
        out.push({
          id: 'report',
          label: '「弟子在山缝中寻到一处遗藏，特来禀报。」',
          run: (engine) => {
            const r = act.reportInheritance(engine);
            return { text: r.ok ? `族长在阁上颔首，着人取来 ${r.reward} 块元石。家老看你一眼：「如实上报，是族里的规矩。很好。」` : r.reason };
          },
        });
      }
    }
    return out;
  },

  clan_leader: (e) => {
    const out: Choice[] = [];
    if (e.wolves.phase === 'gathering' || e.wolves.phase === 'advancing') {
      out.push({ id: 'tide', label: '「族长，兽潮之事……」', run: () => ({ text: '「荒谷里的狼一年比一年多。第十六日前后必来。年轻人，备好你的蛊。」' }) });
    }
    if (e.chapter.tideOutcome === 'repelled') {
      out.push({
        id: 'after',
        label: '「狼潮已退。」',
        run: (engine) => ({ text: engine.wolves.state.playerKills >= 5 ? '「那一夜你站在寨门上，我看见了。古月家记着你的功。」' : '「寨子保住了。族里伤了些人，但根还在。」' }),
      });
    }
    return out;
  },

  shopkeeper: (e) => [
    { id: 'shop', label: '「掌柜的，看看货。」', run: shop },
    {
      id: 'prices',
      label: '「近来物价如何？」',
      run: (engine) => {
        const petal = engine.economy.buyPrice('moon_orchid_petal', 'shopkeeper', engine.player).unit;
        const salve = engine.economy.buyPrice('healing_salve', 'shopkeeper', engine.player).unit;
        return { text: `「月兰花瓣 ${petal} 块一方，伤药 ${salve} 块一盒。存货越少，价越硬。」` };
      },
    },
  ],

  winemaker: (e, npc) => {
    const out: Choice[] = [{ id: 'shop', label: '「打一壶青竹酒。」', run: shop }];
    if (knowsRumor(e, npc.id) && !knowsRumor(e, PLAYER_ID)) out.push({ id: 'rumor', label: '「嫂子，可听过花酒行者？」', run: rumor });
    if (knowsRumor(e, PLAYER_ID) && !e.player.knownFacts.includes(LORE_FACT)) out.push({ id: 'lore', label: '「花酒行者的酒，是怎么酿的？」', run: brewLore });
    return out;
  },

  hunter: (e, npc) => {
    const out: Choice[] = [
      { id: 'shop', label: '「有野猪肉么？」', run: shop },
      { id: 'tip', label: '「野猪在哪儿？」', run: () => ({ text: '「竹海西边有片被拱翻的空地。野猪认食不认人，多加小心。」' }) },
    ];
    if (knowsRumor(e, npc.id) && !knowsRumor(e, PLAYER_ID)) out.push({ id: 'rumor', label: '「大哥，竹海深处有什么？」', run: rumor });
    if (e.wolves.phase === 'gathering') out.push({ id: 'wolves', label: '「近来山中如何？」', run: () => ({ text: '「荒谷里狼嚎一天密过一天，连野猪都往东边跑。别一个人往西南去。」' }) });
    return out;
  },

  clan_healer: () => [
    {
      id: 'heal',
      label: '「劳烦医师疗伤。」（6 元石）',
      run: (e, npc) => {
        const f = e.playerFighter;
        if (!f) return { text: '……' };
        if (f.hp >= f.maxHp) return { text: '「你没伤。别浪费元石。」' };
        if (!e.inv.transfer(e.player.inventory, npc.inventory, PRIMEVAL_STONE, 6, '疗伤诊金')) return { text: '「六块元石，一个子儿不能少。」' };
        f.hp = f.maxHp;
        return { text: '医师催动活力草蛊，翠光覆上伤口，疼痛退去。' };
      },
    },
  ],

  guard_captain: (e) => {
    const out: Choice[] = [];
    if (e.economy.faction('guyue').alarm >= 30) {
      out.push({
        id: 'fine',
        label: '「守备，我愿纳石赎罪。」（40 元石）',
        run: (engine) => {
          const clan = engine.economy.faction('guyue');
          if (!engine.inv.transfer(engine.player.inventory, clan.inventory, PRIMEVAL_STONE, 40, '赎罪纳石')) return { text: '「四十块元石。拿不出来，就别怪族法无情。」' };
          clan.alarm = 0;
          clan.reputation = Math.min(clan.reputation, -20);
          engine.applyCriminalMode();
          return { text: '守备掂了掂元石，挥挥手。「这次算你识相。再有下回，直接去见族长。」' };
        },
      });
    } else if (e.wolves.phase === 'advancing' || e.wolves.phase === 'assaulting') {
      out.push({ id: 'gate', label: '「守备，寨门还守得住么？」', run: () => ({ text: '「守不守得住，看今晚有多少人肯站到门上来。」' }) });
    }
    return out;
  },

  fangyuan: (e, npc) => {
    const out: Choice[] = [];
    if (knowsRumor(e, PLAYER_ID)) {
      out.push({
        id: 'mention',
        label: '「方源，你听过花酒行者么？」',
        run: (engine) => {
          npc.relations[PLAYER_ID] = (npc.relations[PLAYER_ID] ?? 0) - 4;
          engine.inheritance.hearRumor(npc.id);
          return { text: '他看了你一眼，目光平静得没有一丝波澜。「没有。」说完便转开了视线。你莫名觉得，他并没有说实话。' };
        },
      });
    }
    if (npc.aperture.awakened && e.player.aperture.awakened) out.push({ id: 'spar', label: '「方源，拆两招？」', run: spar });
    return out;
  },

  fangzheng: (e, npc) => {
    const out: Choice[] = [];
    if (!e.chapter.ceremonyDone) return out;
    out.push({
      id: 'feed',
      label: '「方正，蛊虫怎么养？」',
      run: (engine) => {
        if (engine.player.knownFacts.includes('taught:feed')) return { text: '「跟你说过了，饿久了会死的。」' };
        engine.player.knownFacts.push('taught:feed');
        return { text: '「我的月光蛊吃月兰花瓣，三天两头就得喂。竹林里月兰不少，采的人也多。一时采不到，就去交易处买些备着。」' };
      },
    });
    if (e.player.aperture.awakened) out.push({ id: 'spar', label: '「方正，切磋一下？」', run: spar });
    return out;
  },

  gu_shizhu: (e, npc) => (npc.aperture.awakened && e.player.aperture.awakened ? [{ id: 'spar', label: '「石柱，敢不敢切磋？」', run: spar }] : []),

  gu_qin: (e, npc) =>
    npc.aperture.awakened && e.inv.count(npc.inventory, 'moon_orchid_petal') < 2 && e.inv.count(e.player.inventory, 'moon_orchid_petal') > 0
      ? [
          {
            id: 'gift',
            label: '「这片月兰给你。」（赠 1 月兰花瓣）',
            run: (engine) => {
              if (!engine.inv.transfer(engine.player.inventory, npc.inventory, 'moon_orchid_petal', 1, '赠予同窗')) return { text: '……' };
              npc.relations[PLAYER_ID] = (npc.relations[PLAYER_ID] ?? 0) + 14;
              return { text: '她怔了一下，小声道谢：「我……我丁等资质，例钱不够买花瓣。谢谢你。」' };
            },
          },
        ]
      : [],

  bai_ningbing: (e, npc) =>
    e.player.aperture.awakened && e.player.aperture.rank < npc.aperture.rank
      ? [
          {
            id: 'lesson',
            label: '「白家天才，可愿指点一二？」',
            run: (engine) => {
              const r = act.sparWith(engine, npc.id);
              return { text: r.ok ? '白凝冰淡淡看你一眼，指尖浮起一枚银蓝月牙。「一招。」' : r.reason };
            },
          },
        ]
      : [],

  loner_liu: (e, npc) => {
    const out: Choice[] = [];
    if (!e.inheritance.knowsSite(PLAYER_ID)) {
      out.push({
        id: 'buy_site',
        label: '「你要多少元石才肯说？」（15 元石）',
        run: (engine) => {
          const r = act.learnSiteFrom(engine, npc.id, 15);
          return { text: r.ok ? '柳七收了元石，往东南一指：「竹海走到头，有座石嘴子，西壁上一道裂缝。有头老豕守着。谢了。」' : r.reason };
        },
      });
    }
    if (e.inv.count(e.player.inventory, PRIMEVAL_STONE) >= 30 && (npc.relations[PLAYER_ID] ?? 0) < 10) {
      const demand = '柳七的目光落在你的钱袋上。「留下十块元石，此路通行。」';
      out.push({
        id: 'toll',
        label: '——照给（10 元石）',
        run: (engine) => {
          if (!engine.inv.transfer(engine.player.inventory, npc.inventory, PRIMEVAL_STONE, 10, '买路钱')) return { text: demand };
          npc.relations[PLAYER_ID] = (npc.relations[PLAYER_ID] ?? 0) + 5;
          return { text: '他掂了掂元石，笑了笑，侧身让开。' };
        },
      });
      out.push({
        id: 'refuse',
        label: '「凭什么？」——拒绝',
        run: (engine) => {
          const f = engine.ensureFighter(npc.id);
          if (f) {
            f.team = 'hostile';
            f.targetId = PLAYER_ID;
          }
          npc.relations[PLAYER_ID] = (npc.relations[PLAYER_ID] ?? 0) - 30;
          return { text: `${demand}你话音刚落，他脸上的笑没了。「那就别怪我。」他掌心亮起一枚月牙。` };
        },
      });
    }
    if (e.player.aperture.awakened && npc.aperture.awakened) out.push({ id: 'spar', label: '「柳兄，切磋一场？」', run: spar });
    return out;
  },

  farmer: (e) => {
    const out: Choice[] = [{ id: 'shop', label: '「田伯，有些什么？」', run: shop }];
    if (e.wolves.phase !== 'dormant') out.push({ id: 'wolves', label: '「村里近来如何？」', run: () => ({ text: '「山上狼嚎得厉害，村里天一黑就关门。你们寨里可得守住门嘞。」' }) });
    return out;
  },

  xiong_man: (e, npc) => (e.player.aperture.awakened ? [{ id: 'spar', label: '「熊家小子，过来练练。」', run: spar }] : []),

  caravan_leader: () => [{ id: 'shop', label: '「领队，看看货。」', run: shop }],

  guard_gate: (e) => [
    {
      id: 'chat',
      label: '「辛苦。」',
      run: () => ({ text: e.wolves.phase === 'advancing' ? '「今晚别出寨。狼群已经过了荒谷。」' : '「往下是青茅村，往东过桥是竹海。天黑前回来。」' }),
    },
  ],

  bai_guard: () => [{ id: 'chat', label: '「白家寨在何方向？」', run: () => ({ text: '「后山瀑布之上便是。没有寨里的话，不要靠近。」' }) }],
};

// ------------------------------------------------------------------ entry points

function greeting(e: GameEngine, npc: CharacterState): string {
  const r = npc.relations[PLAYER_ID] ?? 0;
  if (npc.factionId === 'guyue' && e.economy.faction('guyue').alarm >= 30) return `${npc.name}按住腰间的蛊袋，远远盯着你。「欺师灭祖的东西，也敢来搭话？」`;
  if (r <= -40) return `${npc.name}看见你，下意识地退了半步。`;
  if (r <= -12) return `${npc.name}淡淡的，不欲多言。`;
  if (r >= 25) return `${npc.name}见是你，神色松了下来。`;
  return `${npc.name}看向你。`;
}

function build(e: GameEngine, npc: CharacterState, text: string): DialogueOutcome {
  const script = SCRIPTS[npc.id];
  const options: DialogueOption[] = (script ? script(e, npc) : []).map((c) => ({ id: c.id, label: c.label }));
  options.push({ id: 'leave', label: '（离开）' });
  return { node: { speaker: npc.name, title: npc.title, text, options, closed: false }, open: 'none' };
}

/** Open a conversation. */
export function startDialogue(e: GameEngine, npcId: string): DialogueOutcome {
  const npc = e.character(npcId);
  if (!npc || !npc.alive) return { node: closed(npc ?? e.player, '……'), open: 'none' };
  return build(e, npc, greeting(e, npc));
}

/** Pick an option. Returns the NPC's reply and any panel the reply opens. */
export function chooseOption(e: GameEngine, npcId: string, optionId: string): DialogueOutcome {
  const npc = e.character(npcId);
  if (!npc || !npc.alive) return { node: closed(npc ?? e.player, '……'), open: 'none' };
  if (optionId === 'leave') return { node: closed(npc, '……'), open: 'none' };
  const choice = SCRIPTS[npc.id]?.(e, npc).find((c) => c.id === optionId);
  if (!choice) return startDialogue(e, npcId);
  const reply = choice.run(e, npc);
  const next = build(e, npc, reply.text);
  return { node: next.node, open: reply.open ?? 'none' };
}

/**
 * What the player can perceive about a character. Exact cultivation is readable only among near peers;
 * another's Gu are known only to friends. Everything else stays "不得其详".
 */
export function perceive(e: GameEngine, npc: CharacterState): string[] {
  const ap = npc.aperture;
  const mine = e.player.aperture;
  const rankText = !ap.awakened ? '凡人之身' : ap.rank <= mine.rank + 1 ? stageOf(npc) : '深浅莫测';
  const count = e.gu.ownedBy(npc.id).length;
  const friendly = (npc.relations[PLAYER_ID] ?? 0) >= 15;
  const guText = count === 0 ? '未见蛊虫' : friendly ? guList(e, npc) : `约 ${Math.min(3, count)} 只，不得其详`;
  return [`修为：${rankText}`, `蛊虫：${guText}`, `此刻：${npc.action.reason || '无所事事'}`];
}
