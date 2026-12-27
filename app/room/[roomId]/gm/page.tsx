'use client';
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { supabase, ROLES, RoleId, assignYaminabeRoles, killPlayerWithChain } from '../../../../lib/gameLogic';

export default function GmDashboard() {
  const { roomId } = useParams<{ roomId: string }>();
  const [room, setRoom] = useState<any>(null);
  const [players, setPlayers] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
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

    await supabase.from('rooms').update({ status: 'playing', role_counts: counts, is_meeting: false }).eq('id', roomId);
    await supabase.from('logs').insert({ room_id: roomId, day: 1, message: '🎮 ゲームが開始されました（役職配布完了）' });
  };

  const toggleMeeting = async () => {
    const nextMeetingState = !room.is_meeting;
    await supabase.from('rooms').update({ is_meeting: nextMeetingState }).eq('id', roomId);
    await supabase.from('logs').insert({
      room_id: roomId,
      day: room.day,
      message: nextMeetingState
        ? `🗣️ ${room.day}日目の会議が開始されました`
        : `🔔 ${room.day}日目の会議が終了しました`,
    });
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

    await supabase.from('rooms').update({ day: nextDay, is_meeting: false }).eq('id', roomId);
    await supabase.from('logs').insert({ room_id: roomId, day: nextDay, message: `🌅 ${nextDay}日目の朝を迎えました` });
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
  const votedCount = alivePlayers.filter((p) => p.vote_target_id).length;

  return (
    <div className="min-h-screen bg-slate-950 text-white p-4 md:p-6">
      <div className="max-w-6xl mx-auto space-y-6">
        <div className="bg-slate-900 p-4 rounded-xl border border-slate-800 flex flex-wrap justify-between items-center gap-4">
          <div>
            <span className="text-xs px-2 py-1 rounded bg-amber-600 font-bold mr-2">GM管理画面</span>
            <span className="text-xs px-2 py-1 rounded bg-purple-700 font-bold">
              {room.mode === 'yaminabe' ? '闇鍋モード' : 'スタンダードモード'}
            </span>
            <h1 className="text-2xl font-bold mt-2">
              部屋番号: <span className="font-mono text-amber-400 text-3xl">{room.id}</span>（参加者: {players.length}/25人）
            </h1>
          </div>
          {room.status === 'playing' && (
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <span className="text-base font-bold bg-slate-800 px-3 py-2 rounded-lg">
                現在: {room.day}日目 {room.is_meeting ? '（🗣️ 会議中）' : ''}
              </span>
              <button
                onClick={toggleMeeting}
                className={`px-4 py-2 rounded-lg font-bold transition ${
                  room.is_meeting
                    ? 'bg-amber-600 hover:bg-amber-500 text-white'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                }`}
              >
                {room.is_meeting ? '会議を終了する' : '会議を開始する'}
              </button>
              <button onClick={advanceDay} className="bg-blue-600 hover:bg-blue-500 px-4 py-2 rounded-lg font-bold">
                次の日へ進める
              </button>
            </div>
          )}
        </div>

        {room.status === 'playing' && (
          <div className="bg-slate-900 p-4 rounded-xl border border-sky-800/60 space-y-3">
            <div className="flex justify-between items-center">
              <h2 className="text-lg font-bold text-sky-400">
                🗳️ 投票集計（投票済み: {votedCount} / {alivePlayers.length}人）
              </h2>
              <button
                onClick={async () => {
                  await supabase.from('players').update({ vote_target_id: null }).eq('room_id', roomId);
                }}
                className="text-xs bg-slate-800 hover:bg-slate-700 px-3 py-1.5 rounded border border-slate-700"
              >
                投票をリセット
              </button>
            </div>
            {voteRanking.length === 0 ? (
              <p className="text-sm text-slate-400">まだ誰も投票していません</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                {voteRanking.map(({ target, count, voterNames }) => (
                  <div key={target.id} className="bg-slate-800 p-3 rounded-lg border border-slate-700 flex justify-between items-center gap-2">
                    <div>
                      <div className="font-bold text-base">
                        {target.name} <span className="text-amber-400 ml-1">({count}票)</span>
                      </div>
                      <div className="text-xs text-slate-400 mt-0.5">投票者: {voterNames.join('、')}</div>
                    </div>
                    <button
                      onClick={() => executeVote(target)}
                      className="bg-red-600 hover:bg-red-500 px-3 py-1.5 rounded text-xs font-bold shrink-0"
                    >
                      処刑する
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {room.status === 'waiting' && (
          <div className="bg-slate-900 p-6 rounded-xl border border-slate-800 space-y-4">
            <h2 className="text-lg font-bold">ゲーム開始設定</h2>
            {room.mode === 'standard' ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                {(Object.keys(ROLES) as RoleId[]).map((roleKey) => (
                  <div key={roleKey} className="bg-slate-800 p-3 rounded-lg flex justify-between items-center">
                    <span className="text-sm font-bold">{ROLES[roleKey].name}</span>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setCounts({ ...counts, [roleKey]: Math.max(0, counts[roleKey] - 1) })}
                        className="w-7 h-7 bg-slate-700 rounded font-bold"
                      >-</button>
                      <span className="w-5 text-center font-mono">{counts[roleKey]}</span>
                      <button
                        onClick={() => setCounts({ ...counts, [roleKey]: counts[roleKey] + 1 })}
                        className="w-7 h-7 bg-slate-700 rounded font-bold"
                      >+</button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-purple-300 text-sm">
                ※闇鍋モードでは全12役職からランダムに配布されます（共有者・恋人は自動で2人1組セットになります）。
              </p>
            )}
            <button onClick={handleStartGame} className="w-full bg-emerald-600 hover:bg-emerald-500 py-3 rounded-lg font-bold text-lg">
              役職を配布してゲームを開始する（現在 {players.length}人）
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-slate-900 p-4 rounded-xl border border-slate-800">
            <h2 className="text-lg font-bold mb-3">参加者一覧（リアルタイム・全役職表示）</h2>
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
                          <button
                            onClick={() => toggleAlive(p)}
                            className={`px-3 py-1 rounded text-xs font-bold ${p.is_alive ? 'bg-red-600 hover:bg-red-500 text-white' : 'bg-emerald-600 hover:bg-emerald-500 text-white'}`}
                          >
                            {p.is_alive ? '死亡にする' : '生存に戻す'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-slate-900 p-4 rounded-xl border border-slate-800 flex flex-col max-h-[650px]">
            <h2 className="text-lg font-bold mb-3">行動タイムライン（リアルタイム）</h2>
            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {logs.map((log) => (
                <div key={log.id} className="bg-slate-800/80 p-3 rounded-lg text-sm border-l-4 border-amber-500">
                  <div className="text-xs text-slate-400 mb-1">
                    {log.day}日目 ・ {new Date(log.created_at).toLocaleTimeString('ja-JP')}
                  </div>
                  <div>{log.message}</div>
                </div>
              ))}
              {logs.length === 0 && <p className="text-slate-500 text-sm">まだ行動履歴はありません</p>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
