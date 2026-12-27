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
    const [messages, setMessages] = useState<any[]>([]);
  const [gmChatText, setGmChatText] = useState('');
  const [gmChatChannel, setGmChatChannel] = useState<'wolf' | 'heaven'>('wolf');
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
  const { data: m } = await supabase.from('messages').select('*').eq('room_id', roomId).order('created_at', { ascending: true });
if (m) setMessages(m);
  };

  useEffect(() => {
    fetchAll();
    const channel = supabase
      .channel(`gm-${roomId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms', filter: `id=eq.${roomId}` }, fetchAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'players', filter: `room_id=eq.${roomId}` }, fetchAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'logs', filter: `room_id=eq.${roomId}` }, fetchAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages', filter: `room_id=eq.${roomId}` }, fetchAll)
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
    await supabase.from('rooms').update({ status: 'dissolved' }).eq('id', roomId);
    setTimeout(async () => {
      await supabase.from('rooms').delete().eq('id', roomId);
      router.push('/');
    }, 500);
  };


  
  const handleKickPlayer = async (player: any) => {
    if (!confirm(`${player.name} を強制退出させますか？`)) return;
    await supabase.from('players').delete().eq('id', player.id);
    await supabase.from('logs').insert({
      room_id: roomId,
      day: room.day,
      message: `🚪 GM操作により ${player.name} が強制退出しました`,
    });
      const sendGmMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!gmChatText.trim()) return;
    await supabase.from('messages').insert({
      room_id: roomId,
      sender_name: '👑 GM',
      channel: gmChatChannel,
      content: gmChatText.trim(),
    });
    setGmChatText('');
  };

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
  const aliveWolves = alivePlayers.filter((p) => p.role === 'werewolf').length;
  const aliveFoxes = alivePlayers.filter((p) => p.role === 'fox').length;
  const aliveLovers = alivePlayers.filter((p) => p.role === 'lover').length;
  const aliveHumans = alivePlayers.filter((p) => p.role !== 'werewolf' && p.role !== 'fox').length;

  const getSuggestedWinner = () => {
    if (room.status !== 'playing' || players.length === 0) return null;
    if (aliveWolves === 0) {
      if (aliveLovers > 0) return '恋人陣営';
      if (aliveFoxes > 0) return '妖狐（第三陣営）';
      return '村人陣営';
    }
    if (aliveWolves >= aliveHumans) {
      if (aliveLovers > 0) return '恋人陣営';
      if (aliveFoxes > 0) return '妖狐（第三陣営）';
      return '人狼陣営';
    }
    return null;
  };

  const suggestedWinner = getSuggestedWinner();

  const announceWinner = async (winnerTeam: string) => {
    if (!confirm(`「${winnerTeam}の勝利」を全プレイヤーに発表しますか？`)) return;
    await supabase.from('rooms').update({
      status: 'finished',
      winner: winnerTeam,
      is_meeting: false,
      meeting_end_at: null,
    }).eq('id', roomId);
    await supabase.from('logs').insert({
      room_id: roomId,
      day: room.day,
      message: `🏆 ゲーム終了！【${winnerTeam}】の勝利が発表されました！`,
    });
  };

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
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            {room.status === 'playing' && (
              <>
                <span className="text-base font-bold bg-slate-800 px-3 py-2 rounded-lg">
                  現在: {room.day}日目
                  {room.is_meeting && timeLeft !== null && (
                    <span className={`ml-2 font-mono ${timeLeft <= 30 ? 'text-red-400 animate-pulse' : 'text-emerald-400'}`}>
                      （残り {formatTime(timeLeft)}）
                    </span>
                  )}
                </span>

                {!room.is_meeting && (
                  <select
                    value={meetingMinutes}
                    onChange={(e) => setMeetingMinutes(Number(e.target.value))}
                    className="bg-slate-800 border border-slate-700 rounded-lg px-2 py-2 text-sm font-bold"
                  >
                    {[1, 2, 3, 4, 5, 7, 10].map((m) => (
                      <option key={m} value={m}>{m}分</option>
                    ))}
                  </select>
                )}

                <button
                  onClick={toggleMeeting}
                  className={`px-4 py-2 rounded-lg font-bold transition ${
                    room.is_meeting
                      ? 'bg-amber-600 hover:bg-amber-500 text-white'
                      : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                  }`}
                >
                  {room.is_meeting ? '会議を終了（結果公開）' : '会議を開始する'}
                </button>
                <button onClick={advanceDay} className="bg-blue-600 hover:bg-blue-500 px-4 py-2 rounded-lg font-bold">
                  次の日へ進める
                </button>
              </>
            )}
            <button
              onClick={handleDissolveRoom}
              className="bg-red-800 hover:bg-red-700 border border-red-500 px-3 py-2 rounded-lg text-sm font-bold"
            >
              部屋を解散する
            </button>
          </div>
        </div>
        {room.status === 'finished' && room.winner && (
          <div className="bg-gradient-to-r from-amber-900 via-yellow-800 to-amber-900 border-2 border-amber-400 p-5 rounded-xl text-center shadow-lg">
            <div className="text-sm font-bold text-amber-200">ゲーム終了（全プレイヤーに公開中）</div>
            <div className="text-3xl font-extrabold text-white mt-1">🏆 {room.winner} の勝利！</div>
          </div>
        )}

        {room.status === 'playing' && (
          <div className={`p-4 rounded-xl border space-y-3 ${
            suggestedWinner
              ? 'bg-amber-950/80 border-amber-400 animate-pulse'
              : 'bg-slate-900 border-slate-800'
          }`}>
            <div className="flex flex-wrap justify-between items-center gap-2">
              <div className="font-bold text-base text-amber-300">
                {suggestedWinner
                  ? `⚠️ 勝利条件を満たしました：【${suggestedWinner}の勝利】`
                  : `🏆 勝敗発表（生存：人間${aliveHumans} / 人狼${aliveWolves} / 妖狐${aliveFoxes} / 恋人${aliveLovers}）`}
              </div>
              {suggestedWinner && (
                <button
                  onClick={() => announceWinner(suggestedWinner)}
                  className="bg-amber-500 hover:bg-amber-400 text-slate-950 px-4 py-2 rounded-lg font-extrabold text-sm shadow"
                >
                  「{suggestedWinner}の勝利」を発表する
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <span className="text-xs text-slate-400 self-center mr-1">手動で発表：</span>
              {['村人陣営', '人狼陣営', '妖狐（第三陣営）', '恋人陣営'].map((team) => (
                <button
                  key={team}
                  onClick={() => announceWinner(team)}
                  className="bg-slate-800 hover:bg-slate-700 border border-slate-600 px-3 py-1.5 rounded text-xs font-bold"
                >
                  {team}勝利
                </button>
              ))}
            </div>
          </div>
        )}

        {room.status === 'playing' && (
          <div className="bg-slate-900 p-4 rounded-xl border border-sky-800/60 space-y-3">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <div className="text-lg font-bold text-sky-400">
                🗳️ 投票集計（投票済み: {votedCount} / {alivePlayers.length}人）
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={async () => {
                    await supabase.from('rooms').update({ show_vote_result: !room.show_vote_result }).eq('id', roomId);
                  }}
                  className={`text-xs px-3 py-1.5 rounded font-bold border ${
                    room.show_vote_result
                      ? 'bg-emerald-700 border-emerald-500 text-white'
                      : 'bg-slate-800 border-slate-700 text-slate-300'
                  }`}
                >
                  {room.show_vote_result ? '👁️ 全員に結果公開中（非表示にする）' : '👁️‍🗨️ 全員に結果を公開する'}
                </button>
                <button
                  onClick={async () => {
                    await supabase.from('players').update({ vote_target_id: null }).eq('room_id', roomId);
                    await supabase.from('rooms').update({ show_vote_result: false }).eq('id', roomId);
                  }}
                  className="text-xs bg-slate-800 hover:bg-slate-700 px-3 py-1.5 rounded border border-slate-700"
                >
                  投票をリセット
                </button>
              </div>
            </div>

            {unvotedPlayers.length > 0 && (
              <div className="text-xs text-slate-400">
                未投票（終了時に自動でスキップ扱い）：{unvotedPlayers.map((p) => p.name).join('、')}
              </div>
            )}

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

              {(skipVoters.length > 0 || unvotedPlayers.length > 0) && (
                <div className="bg-slate-800/80 p-3 rounded-lg border border-slate-600 flex justify-between items-center gap-2">
                  <div>
                    <div className="font-bold text-base text-slate-200">
                      ⏭️ スキップ <span className="text-sky-400 ml-1">({skipVoters.length}票{unvotedPlayers.length > 0 ? ` + 未投票${unvotedPlayers.length}` : ''})</span>
                    </div>
                    {skipVoters.length > 0 && (
                      <div className="text-xs text-slate-400 mt-0.5">選択者: {skipVoters.map((v) => v.name).join('、')}</div>
                    )}
                  </div>
                  <button
                    onClick={executeSkip}
                    className="bg-slate-600 hover:bg-slate-500 px-3 py-1.5 rounded text-xs font-bold shrink-0"
                  >
                    処刑なしで確定
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {room.status === 'waiting' && (
          <div className="bg-slate-900 p-6 rounded-xl border border-slate-800 space-y-4">
            <div className="text-lg font-bold">ゲーム開始設定</div>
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
                              強制退出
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
                <div className="bg-slate-900 p-4 rounded-xl border border-slate-800 space-y-3">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <div className="text-lg font-bold text-emerald-400">💬 チャット監視（人狼用・天界用）</div>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setGmChatChannel('wolf')}
                className={`px-3 py-1 rounded text-xs font-bold ${
                  gmChatChannel === 'wolf' ? 'bg-red-600 text-white' : 'bg-slate-800 text-slate-400'
                }`}
              >
                🐺 人狼チャットに送信
              </button>
              <button
                type="button"
                onClick={() => setGmChatChannel('heaven')}
                className={`px-3 py-1 rounded text-xs font-bold ${
                  gmChatChannel === 'heaven' ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-400'
                }`}
              >
                👼 天界チャットに送信
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-slate-950/80 p-3 rounded-lg border border-red-900/50 flex flex-col h-60">
              <div className="text-xs font-bold text-red-400 mb-2">🐺 人狼用チャット（リアルタイム）</div>
              <div className="flex-1 overflow-y-auto space-y-2 pr-1">
                {messages.filter((m) => m.channel === 'wolf').map((msg) => (
                  <div key={msg.id} className="text-sm bg-red-950/30 p-2 rounded">
                    <div className="text-xs text-red-300 font-bold">
                      {msg.sender_name}{' '}
                      <span className="text-slate-500 font-normal">
                        {new Date(msg.created_at).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    <div className="text-slate-100 mt-0.5 break-words">{msg.content}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-slate-950/80 p-3 rounded-lg border border-sky-900/50 flex flex-col h-60">
              <div className="text-xs font-bold text-sky-400 mb-2">👼 天界用チャット（死亡者・リアルタイム）</div>
              <div className="flex-1 overflow-y-auto space-y-2 pr-1">
                {messages.filter((m) => m.channel === 'heaven').map((msg) => (
                  <div key={msg.id} className="text-sm bg-sky-950/30 p-2 rounded">
                    <div className="text-xs text-sky-300 font-bold">
                      {msg.sender_name}{' '}
                      <span className="text-slate-500 font-normal">
                        {new Date(msg.created_at).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    <div className="text-slate-100 mt-0.5 break-words">{msg.content}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <form onSubmit={sendGmMessage} className="flex gap-2">
            <input
              type="text"
              value={gmChatText}
              onChange={(e) => setGmChatText(e.target.value)}
              placeholder={gmChatChannel === 'wolf' ? '🐺 人狼用チャットにGMとして送信...' : '👼 天界用チャットにGMとして送信...'}
              className="flex-1 bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white"
            />
            <button type="submit" className="bg-emerald-600 hover:bg-emerald-500 px-4 py-2 rounded-lg text-sm font-bold shrink-0">
              送信
            </button>
          </form>
        </div>

      </div>
    </div>
  );
}
