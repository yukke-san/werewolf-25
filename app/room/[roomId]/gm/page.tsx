'use client';
import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { supabase, ROLES, RoleId, assignYaminabeRoles, killPlayerWithChain } from '../../../../lib/gameLogic';

export default function GmDashboard() {
  const { roomId } = useParams<{ roomId: string }>();
  const router = useRouter();
  const [room, setRoom] = useState<any>(null);
  const [players, setPlayers] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [meetingMinutes, setMeetingMinutes] = useState<number>(3);
  const [timeLeft, setTimeLeft] = useState<number | null>(null);
  const [counts, setCounts] = useState<Record<RoleId, number>>({
    villager: 0, seer: 0, medium: 0, bodyguard: 0, hunter: 0, dictator: 0, freemason: 0,
    werewolf: 0, insider: 0, traitor: 0, fox: 0, lover: 0,
  });

  const fetchAll = async () => {
    const { data: r } = await supabase.from('rooms').select('*').eq('id', roomId).single();
    const { data: p } = await supabase.from('players').select('*').eq('room_id', roomId).order('created_at');
    const { data: l } = await supabase.from('logs').select('*').eq('room_id', roomId).order('created_at', { ascending: false });
    if (r) setRoom(r);
    if (p) setPlayers(p);
    if (l) setLogs(l);
  };

  useEffect(() => {
    fetchAll();
    const channel = supabase
      .channel(`gm-${roomId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms', filter: `id=eq.${roomId}` }, fetchAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'players', filter: `room_id=eq.${roomId}` }, fetchAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'logs', filter: `room_id=eq.${roomId}` }, fetchAll)
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [roomId]);

  useEffect(() => {
    if (!room?.is_meeting || !room?.meeting_end_at) {
      setTimeLeft(null);
      return;
    }
    const updateTimer = () => {
      const diff = Math.max(0, Math.floor((new Date(room.meeting_end_at).getTime() - Date.now()) / 1000));
      setTimeLeft(diff);
    };
    updateTimer();
    const timer = setInterval(updateTimer, 1000);
    return () => clearInterval(timer);
  }, [room?.is_meeting, room?.meeting_end_at]);

  useEffect(() => {
    const handleClose = () => {
      const url = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rooms?id=eq.${roomId}`;
      const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
      fetch(url, {
        method: 'DELETE',
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
        },
        keepalive: true,
      });
    };

    window.addEventListener('pagehide', handleClose);
    return () => window.removeEventListener('pagehide', handleClose);
  }, [roomId]);

  const handleDissolveRoom = async () => {
    if (!confirm('本当に部屋を解散しますか？全プレイヤーが強制退出になります。')) return;
    await supabase.from('rooms').delete().eq('id', roomId);
    router.push('/');
  };

  const handleBanPlayer = async (player: any) => {
    if (!confirm(`${player.name} をBAN（強制追放・再入室禁止）にしますか？`)) return;
    const currentBanned: string[] = room.banned_names || [];
    const updatedBanned = Array.from(new Set([...currentBanned, player.name]));

    await supabase.from('rooms').update({ banned_names: updatedBanned }).eq('id', roomId);
    await supabase.from('players').delete().eq('id', player.id);
    await supabase.from('logs').insert({
      room_id: roomId,
      day: room.day,
      message: `🚫 GM操作により ${player.name} がBAN（追放）されました`,
    });
  };
  const handleStartGame = async () => {
    if (players.length === 0) return alert('参加者がいません');

    if (room.mode === 'yaminabe') {
      const assignments = assignYaminabeRoles(players.map((p) => p.id));
      for (const a of assignments) {
        await supabase.from('players').update({ role: a.role, partner_id: a.partner_id }).eq('id', a.id);
      }
    } else {
      const totalSelected = Object.values(counts).reduce((a, b) => a + b, 0);
      if (totalSelected !== players.length) {
        return alert(`参加者数（${players.length}人）と役職合計（${totalSelected}人）を一致させてください`);
      }
      const rolePool: RoleId[] = [];
      (Object.keys(counts) as RoleId[]).forEach((r) => {
        for (let i = 0; i < counts[r]; i++) rolePool.push(r);
      });
      const shuffled = [...players].sort(() => Math.random() - 0.5);

      const freemasons: string[] = [];
      const lovers: string[] = [];

      for (let i = 0; i < shuffled.length; i++) {
        const assignedRole = rolePool[i];
        if (assignedRole === 'freemason') freemasons.push(shuffled[i].id);
        if (assignedRole === 'lover') lovers.push(shuffled[i].id);
        await supabase.from('players').update({ role: assignedRole }).eq('id', shuffled[i].id);
      }
      for (let i = 0; i + 1 < freemasons.length; i += 2) {
        await supabase.from('players').update({ partner_id: freemasons[i + 1] }).eq('id', freemasons[i]);
        await supabase.from('players').update({ partner_id: freemasons[i] }).eq('id', freemasons[i + 1]);
      }
      for (let i = 0; i + 1 < lovers.length; i += 2) {
        await supabase.from('players').update({ partner_id: lovers[i + 1] }).eq('id', lovers[i]);
        await supabase.from('players').update({ partner_id: lovers[i] }).eq('id', lovers[i + 1]);
      }
    }

    await supabase.from('rooms').update({
      status: 'playing',
      role_counts: counts,
      is_meeting: false,
      meeting_end_at: null,
      show_vote_result: false,
    }).eq('id', roomId);
    await supabase.from('logs').insert({ room_id: roomId, day: 1, message: '🎮 ゲームが開始されました（役職配布完了）' });
  };

  const toggleMeeting = async () => {
    const nextMeetingState = !room.is_meeting;
    if (nextMeetingState) {
      const endAt = new Date(Date.now() + meetingMinutes * 60 * 1000).toISOString();
      await supabase.from('rooms').update({
        is_meeting: true,
        meeting_end_at: endAt,
        show_vote_result: false,
      }).eq('id', roomId);
      await supabase.from('logs').insert({
        room_id: roomId,
        day: room.day,
        message: `🗣️ ${room.day}日目の会議が開始されました（制限時間: ${meetingMinutes}分）`,
      });
    } else {
      await supabase
        .from('players')
        .update({ vote_target_id: 'skip' })
        .eq('room_id', roomId)
        .eq('is_alive', true)
        .is('vote_target_id', null);

      await supabase.from('rooms').update({
        is_meeting: false,
        meeting_end_at: null,
        show_vote_result: true,
      }).eq('id', roomId);
      await supabase.from('logs').insert({
        room_id: roomId,
        day: room.day,
        message: `🔔 ${room.day}日目の会議が終了しました（全体の投票結果を公開中）`,
      });
    }
  };

  const toggleAlive = async (player: any) => {
    if (player.is_alive) {
      await killPlayerWithChain(roomId, room.day, player.id, 'GM操作');
    } else {
      await supabase.from('players').update({ is_alive: true, pending_hunter: false }).eq('id', player.id);
      await supabase.from('logs').insert({
        room_id: roomId,
        day: room.day,
        message: `✨ GM操作により ${player.name} が生存状態に戻りました`,
      });
    }
  };

  const executeVote = async (target: any) => {
    if (!confirm(`${target.name} を投票で処刑しますか？`)) return;
    await killPlayerWithChain(roomId, room.day, target.id, '投票による処刑');
    await supabase.from('players').update({ vote_target_id: null }).eq('room_id', roomId);
    await supabase.from('rooms').update({ show_vote_result: false }).eq('id', roomId);
  };

  const executeSkip = async () => {
    if (!confirm('今回はスキップ（処刑なし）で確定しますか？')) return;
    await supabase.from('logs').insert({
      room_id: roomId,
      day: room.day,
      message: `⏭️ ${room.day}日目の投票はスキップ（処刑なし）となりました`,
    });
    await supabase.from('players').update({ vote_target_id: null }).eq('room_id', roomId);
    await supabase.from('rooms').update({ show_vote_result: false }).eq('id', roomId);
  };

  const advanceDay = async () => {
    const nextDay = room.day + 1;
    const cursedFoxes = players.filter((p) => p.is_alive && p.cursed_tonight);
    for (const fox of cursedFoxes) {
      await killPlayerWithChain(roomId, nextDay, fox.id, '占い師による呪殺');
    }
    await supabase.from('players').update({
      used_ability_today: false,
      protected_tonight: false,
      cursed_tonight: false,
      vote_target_id: null,
    }).eq('room_id', roomId);

    await supabase.from('rooms').update({
      day: nextDay,
      is_meeting: false,
      meeting_end_at: null,
      show_vote_result: false,
    }).eq('id', roomId);
    await supabase.from('logs').insert({ room_id: roomId, day: nextDay, message: `🌅 ${nextDay}日目の朝を迎えました` });
  };

  const formatTime = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  if (!room) return <div className="p-8 text-white bg-slate-950 min-h-screen">読み込み中...</div>;

  const alivePlayers = players.filter((p) => p.is_alive);
  const voteRanking = alivePlayers
    .map((target) => {
      const voters = alivePlayers.filter((v) => v.vote_target_id === target.id);
      return { target, count: voters.length, voterNames: voters.map((v) => v.name) };
    })
    .filter((item) => item.count > 0)
    .sort((a, b) => b.count - a.count);

  const skipVoters = alivePlayers.filter((v) => v.vote_target_id === 'skip');
  const unvotedPlayers = alivePlayers.filter((v) => !v.vote_target_id);
  const votedCount = alivePlayers.filter((p) => p.vote_target_id).length;
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-slate-900 p-4 rounded-xl border border-slate-800">
            <div className="text-lg font-bold mb-3">参加者一覧（リアルタイム・全役職表示）</div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-800 text-xs text-slate-400">
                    <th className="py-2 px-2">状態</th>
                    <th className="py-2 px-2">名前</th>
                    <th className="py-2 px-2">役職（陣営）</th>
                    <th className="py-2 px-2 text-right">GM操作</th>
                  </tr>
                </thead>
                <tbody>
                  {players.map((p) => {
                    const roleInfo = p.role ? ROLES[p.role as RoleId] : null;
                    const partner = p.partner_id ? players.find((x) => x.id === p.partner_id) : null;
                    return (
                      <tr key={p.id} className={`border-b border-slate-800/60 ${!p.is_alive ? 'bg-red-950/30 text-slate-400' : ''}`}>
                        <td className="py-2.5 px-2 font-bold text-sm">
                          {p.is_alive ? <span className="text-emerald-400">🟢 生存</span> : <span className="text-red-400">💀 死亡</span>}
                        </td>
                        <td className="py-2.5 px-2 font-bold">{p.name}</td>
                        <td className="py-2.5 px-2 text-sm">
                          {roleInfo ? (
                            <div>
                              <span className="font-bold text-amber-300">{roleInfo.name}</span>
                              <span className="text-xs text-slate-400 ml-1">({roleInfo.team})</span>
                              {partner && <span className="block text-xs text-pink-400">ペア: {partner.name}</span>}
                            </div>
                          ) : (
                            <span className="text-slate-500">未配布</span>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right">
                          <div className="flex justify-end gap-1.5">
                            <button
                              onClick={() => toggleAlive(p)}
                              className={`px-2.5 py-1 rounded text-xs font-bold ${p.is_alive ? 'bg-red-600 hover:bg-red-500 text-white' : 'bg-emerald-600 hover:bg-emerald-500 text-white'}`}
                            >
                              {p.is_alive ? '死亡' : '生存'}
                            </button>
                            <button
                              onClick={() => handleBanPlayer(p)}
                              className="px-2.5 py-1 rounded text-xs font-bold bg-slate-700 hover:bg-slate-600 text-red-300 border border-red-800/60"
                            >
                              BAN
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-slate-900 p-4 rounded-xl border border-slate-800 flex flex-col max-h-[650px]">
            <div className="text-lg font-bold mb-3">行動タイムライン（リアルタイム）</div>
            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {logs.map((log) => (
                <div key={log.id} className="bg-slate-800/80 p-3 rounded-lg text-sm border-l-4 border-amber-500">
                  <div className="text-xs text-slate-400 mb-1">
                    {log.day}日目 ・ {new Date(log.created_at).toLocaleTimeString('ja-JP')}
                  </div>
                  <div>{log.message}</div>
                </div>
              ))}
              {logs.length === 0 && (
                <p className="text-slate-500 text-sm">まだ行動履歴はありません</p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
