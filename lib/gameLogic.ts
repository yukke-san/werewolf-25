import { createClient } from '@supabase/supabase-js';

export const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

export type RoleId =

  | 'villager' | 'seer' | 'medium' | 'bodyguard' | 'hunter' | 'dictator' | 'freemason'
  | 'werewolf' | 'insider' | 'traitor'
  | 'fox' | 'lover';

export interface RoleDef {
  id: RoleId;
  name: string;
  team: '村人陣営' | '人狼陣営' | '第三陣営';
  fortuneResult: '人間（白）' | '人狼（黒）';
  isPair?: boolean;
  description: string;
}

export const ROLES: Record<RoleId, RoleDef> = {
  villager: { id: 'villager', name: '村人', team: '村人陣営', fortuneResult: '人間（白）', description: '特殊能力はありません。議論と推理で人狼を探します。' },
  seer: { id: 'seer', name: '占い師', team: '村人陣営', fortuneResult: '人間（白）', description: '昼夜問わず1日1回、生存者1人を占い人間か人狼かを知ります（妖狐は呪殺）。' },
  medium: { id: 'medium', name: '霊媒師', team: '村人陣営', fortuneResult: '人間（白）', description: '昼夜問わず1日1回、死亡者1人が人間か人狼かを知ります。' },
  bodyguard: { id: 'bodyguard', name: 'ボディーガード', team: '村人陣営', fortuneResult: '人間（白）', description: '昼夜問わず1日1回、自分以外の生存者1人を護衛します。' },
  hunter: { id: 'hunter', name: 'ハンター', team: '村人陣営', fortuneResult: '人間（白）', description: '自分が死亡した時、道連れにする生存者を1人選べます。' },
  dictator: { id: 'dictator', name: '独裁者', team: '村人陣営', fortuneResult: '人間（白）', description: '昼夜問わずゲーム中1回だけ、指定した1人を即座に処刑できます。' },
  freemason: { id: 'freemason', name: '共有者', team: '村人陣営', fortuneResult: '人間（白）', isPair: true, description: 'もう一人の共有者の名前が画面に表示されます。' },
  werewolf: { id: 'werewolf', name: '人狼', team: '人狼陣営', fortuneResult: '人狼（黒）', description: '仲間の人狼の名前が表示されます。夜に1人を殺害できます。' },
  insider: { id: 'insider', name: '内通者', team: '人狼陣営', fortuneResult: '人間（白）', description: '人狼の名前が画面に表示されます（人狼からはあなたが分かりません）。' },
  traitor: { id: 'traitor', name: '裏切り者', team: '人狼陣営', fortuneResult: '人間（白）', description: '占い・霊媒では人間と判定されますが、人狼陣営の役職です。' },
  fox: { id: 'fox', name: '妖狐', team: '第三陣営', fortuneResult: '人間（白）', description: '人狼の襲撃では死にませんが、占い師に占われると呪殺されます。' },
  lover: { id: 'lover', name: '恋人', team: '第三陣営', fortuneResult: '人間（白）', isPair: true, description: 'パートナーの名前が表示されます。片方が死ぬともう片方も必ず後追い死亡します（呪殺はされません）。' },
};

export function assignYaminabeRoles(playerIds: string[]) {
  const shuffled = [...playerIds].sort(() => Math.random() - 0.5);
  const assignments: { id: string; role: RoleId; partner_id: string | null }[] = [];
  const allRoleKeys = Object.keys(ROLES) as RoleId[];

  let idx = 0;
  while (idx < shuffled.length) {
    const remaining = shuffled.length - idx;
    const candidates = remaining >= 2
      ? allRoleKeys
      : allRoleKeys.filter((k) => !ROLES[k].isPair);

    const picked = candidates[Math.floor(Math.random() * candidates.length)];

    if (ROLES[picked].isPair && remaining >= 2) {
      const p1 = shuffled[idx];
      const p2 = shuffled[idx + 1];
      assignments.push({ id: p1, role: picked, partner_id: p2 });
      assignments.push({ id: p2, role: picked, partner_id: p1 });
      idx += 2;
    } else {
      assignments.push({ id: shuffled[idx], role: picked, partner_id: null });
      idx += 1;
    }
  }
  return assignments;
}

export async function killPlayerWithChain(roomId: string, day: number, targetId: string, reason: string) {
  const { data: players } = await supabase.from('players').select('*').eq('room_id', roomId);
  if (!players) return;

  const target = players.find((p) => p.id === targetId);
  if (!target || !target.is_alive) return;

  await supabase.from('players').update({
    is_alive: false,
    pending_hunter: target.role === 'hunter',
  }).eq('id', target.id);

  await supabase.from('logs').insert({
    room_id: roomId,
    day,
    message: `💀 ${target.name}（${ROLES[target.role as RoleId]?.name}）が死亡しました（${reason}）`,
  });

  if (target.role === 'lover' && target.partner_id) {
    const partner = players.find((p) => p.id === target.partner_id);
    if (partner && partner.is_alive) {
      await supabase.from('players').update({ is_alive: false }).eq('id', partner.id);
      await supabase.from('logs').insert({
        room_id: roomId,
        day,
        message: `💔 ${partner.name}（恋人）がパートナーの死亡に伴い後追い死亡しました`,
      });
    }
  }
}
