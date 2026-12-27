'use client';
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { supabase, ROLES, RoleId, killPlayerWithChain } from '../../../../lib/gameLogic';
import { useParams, useRouter } from 'next/navigation';
import { supabase, ROLES, RoleId, killPlayerWithChain } from '../../../../lib/gameLogic';

export default function PlayerScreen() {
  const { roomId } = useParams<{ roomId: string }>();
  const router = useRouter();
 = useState<any>(null);
  const [players, setPlayers] = useState<any[]>([]);
  const [me, setMe] = useState<any>(null);
  const [hideAbility, setHideAbility] = useState(false);
  const [selectedTarget, setSelectedTarget] = useState('');
  const [voteTarget, setVoteTarget] = useState('');
  const [timeLeft, setTimeLeft] = useState<number | null>(null);
  const [actionResult, setActionResult] = useState<string | null>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [chatText, setChatText] = useState('');

      const kickToHome = (msg: string) => {
    localStorage.removeItem('playerId');
    alert(msg);
    window.location.href = '/';
  };

  const fetchAll = async () => {
    const myId = localStorage.getItem('playerId');

    const { data: r, error } = await supabase.from('rooms').select('*').eq('id', roomId).single();
    if (error || !r || r.status === 'dissolved') {
      kickToHome('部屋が解散されました。');
      return;
    }

    const { data: p } = await supabase.from('players').select('*').eq('room_id', roomId).order('created_at');
    const { data: m } = await supabase.from('messages').select('*').eq('room_id', roomId).order('created_at', { ascending: true });
    setRoom(r);
    if (m) setMessages(m);
    if (p) {
      setPlayers(p);
      const foundMe = p.find((x) => x.id === myId) || null;
      if (myId && !foundMe) {
        kickToHome('GMにより部屋から強制退出させられました。');
        return;
      }
      setMe(foundMe);
    }
  };

  useEffect(() => {
    fetchAll();
    const channel = supabase
      .channel(`player-${roomId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'rooms', filter: `id=eq.${roomId}` },
        (payload: any) => {
          if (payload.eventType === 'DELETE' || payload.new?.status === 'dissolved') {
            kickToHome('部屋が解散されました。');
            return;
          }
          fetchAll();
        }
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'players', filter: `room_id=eq.${roomId}` }, fetchAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages', filter: `room_id=eq.${roomId}` }, fetchAll)
      .subscribe();

    const interval = setInterval(fetchAll, 1000);

    return () => {
      supabase.removeChannel(channel);
      clearInterval(interval);
    };
  }, [roomId]);


  useEffect(() => {
    fetchAll();
    const channel = supabase
      .channel(`player-${roomId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms', filter: `id=eq.${roomId}` }, fetchAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'players', filter: `room_id=eq.${roomId}` }, fetchAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages', filter: `room_id=eq.${roomId}` }, fetchAll)
      .subscribe();

    const interval = setInterval(fetchAll, 3000);

    return () => {
      supabase.removeChannel(channel);
      clearInterval(interval);
    };
  }, [roomId]);


  useEffect(() => {
    if (!room?.is_meeting || !room?.meeting_end_at) {
      setTimeLeft(null);
      return;
    }
    const updateTimer = () => {
      const diff = Math.max(0, Math.floor((new Date(room.meeting_end_at).getTime() - Date.now()) / 1000));
      setTimeLeft(diff);
      if (diff === 0 && me?.is_alive && !me?.vote_target_id) {
        supabase.from('players').update({ vote_target_id: 'skip' }).eq('id', me.id);
      }
    };
    updateTimer();
    const timer = setInterval(updateTimer, 1000);
    return () => clearInterval(timer);
  }, [room?.is_meeting, room?.meeting_end_at, me?.id, me?.is_alive, me?.vote_target_id]);

  if (!room || !me) return <div className="p-8 text-white bg-slate-900 min-h-screen">読み込み中...</div>;

  const myRole = me.role ? ROLES[me.role as RoleId] : null;
  const alivePlayers = players.filter((p) => p.is_alive);
  const deadPlayers = players.filter((p) => !p.is_alive);

  const getAllies = () => {
    if (!myRole) return null;
    if (myRole.id === 'freemason') {
      const list = players.filter((p) => p.role === 'freemason' && p.id !== me.id).map((p) => p.name);
      return { label: 'もう一人の共有者', names: list.join('、') || 'なし' };
    }
    if (myRole.id === 'werewolf') {
      const list = players.filter((p) => p.role === 'werewolf' && p.id !== me.id).map((p) => p.name);
      return { label: '仲間の人狼', names: list.join('、') || 'なし' };
    }
    if (myRole.id === 'insider') {
      const list = players.filter((p) => p.role === 'werewolf').map((p) => p.name);
      return { label: '人狼', names: list.join('、') || 'なし' };
    }
    if (myRole.id === 'lover') {
      const partner = players.find((p) => p.id === me.partner_id);
      return { label: 'パートナー', names: partner ? partner.name : 'なし' };
    }
    return null;
  };

  const handleVote = async () => {
      const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatText.trim()) return;

    const targetChannel = !me.is_alive ? 'heaven' : myRole?.id === 'werewolf' ? 'wolf' : null;
    if (!targetChannel) return;

    await supabase.from('messages').insert({
      room_id: roomId,
      sender_name: me.name,
      channel: targetChannel,
      content: chatText.trim(),
    });
    setChatText('');
  };

    if (!voteTarget) return alert('投票先を選択してください');

    if (voteTarget === 'skip') {
      await supabase.from('players').update({ vote_target_id: 'skip' }).eq('id', me.id);
      await supabase.from('logs').insert({
        room_id: roomId,
        day: room.day,
        message: `⏭️ ${me.name} が「スキップ」に投票しました`,
      });
      setVoteTarget('');
      return;
    }

    const target = players.find((p) => p.id === voteTarget);
    if (!target) return;

    await supabase.from('players').update({ vote_target_id: target.id }).eq('id', me.id);
    await supabase.from('logs').insert({
      room_id: roomId,
      day: room.day,
      message: `🗳️ ${me.name} が ${target.name} に投票しました`,
    });
    setVoteTarget('');
  };
    const executeAbility = async () => {
    if (!selectedTarget) return alert('対象を選択してください');
    const target = players.find((p) => p.id === selectedTarget);
    if (!target) return;

    if (!me.is_alive && me.pending_hunter) {
      await supabase.from('players').update({ pending_hunter: false }).eq('id', me.id);
      await supabase.from('logs').insert({
        room_id: roomId, day: room.day,
        message: `🔫 ${me.name}（ハンター）が道連れ対象に ${target.name} を選択しました`,
      });
      await killPlayerWithChain(roomId, room.day, target.id, 'ハンターの道連れ');
      setSelectedTarget('');
      return;
    }

    if (!me.is_alive) return;

    if (myRole?.id === 'seer') {
      const resultText = ROLES[target.role as RoleId]?.fortuneResult || '人間（白）';
      setActionResult(`【占い結果】${target.name} は「${resultText}」です`);
      await supabase.from('players').update({ used_ability_today: true }).eq('id', me.id);
      if (target.role === 'fox') {
        await supabase.from('players').update({ cursed_tonight: true }).eq('id', target.id);
      }
      await supabase.from('logs').insert({
        room_id: roomId, day: room.day,
        message: `🔮 ${me.name}（占い師）が ${target.name} を占いました → ${resultText}${target.role === 'fox' ? '（※妖狐のため呪殺発生）' : ''}`,
      });
    }

    if (myRole?.id === 'medium') {
      const resultText = ROLES[target.role as RoleId]?.fortuneResult || '人間（白）';
      setActionResult(`【霊媒結果】${target.name} は「${resultText}」でした`);
      await supabase.from('players').update({ used_ability_today: true }).eq('id', me.id);
      await supabase.from('logs').insert({
        room_id: roomId, day: room.day,
        message: `👻 ${me.name}（霊媒師）が ${target.name} を霊媒しました → ${resultText}`,
      });
    }

    if (myRole?.id === 'bodyguard') {
      setActionResult(`【護衛セット】${target.name} を護衛対象にしました`);
      await supabase.from('players').update({ used_ability_today: true }).eq('id', me.id);
      await supabase.from('players').update({ protected_tonight: true }).eq('id', target.id);
      await supabase.from('logs').insert({
        room_id: roomId, day: room.day,
        message: `🛡️ ${me.name}（ボディーガード）が ${target.name} を護衛しました`,
      });
    }

    if (myRole?.id === 'dictator') {
      await supabase.from('players').update({ used_dictator: true }).eq('id', me.id);
      await supabase.from('logs').insert({
        room_id: roomId, day: room.day,
        message: `👑 ${me.name}（独裁者）が独裁権を行使し、${target.name} を処刑対象に指定しました`,
      });
      await killPlayerWithChain(roomId, room.day, target.id, '独裁者の処刑');
    }

    if (myRole?.id === 'werewolf') {
      await supabase.from('players').update({ used_ability_today: true }).eq('id', me.id);
      if (target.protected_tonight || target.role === 'fox') {
        setActionResult(`【襲撃実行】${target.name} を襲撃しました`);
        await supabase.from('logs').insert({
          room_id: roomId, day: room.day,
          message: `🐺 ${me.name}（人狼）が ${target.name} を襲撃しましたが失敗しました（${target.protected_tonight ? '護衛成功' : '妖狐耐性'}）`,
        });
      } else {
        setActionResult(`【襲撃実行】${target.name} を殺害しました`);
        await supabase.from('logs').insert({
          room_id: roomId, day: room.day,
          message: `🐺 ${me.name}（人狼）が ${target.name} を襲撃しました`,
        });
        await killPlayerWithChain(roomId, room.day, target.id, '人狼の襲撃');
      }
    }

    setSelectedTarget('');
  };

  const formatTime = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  const allies = getAllies();
  const isLocked = !me.is_alive && !me.pending_hunter;
  const currentVoteLabel =
    me.vote_target_id === 'skip'
      ? '⏭️ スキップ'
      : me.vote_target_id
      ? players.find((p) => p.id === me.vote_target_id)?.name
      : null;

  const publicVoteRanking = alivePlayers
    .map((target) => ({
      target,
      count: alivePlayers.filter((v) => v.vote_target_id === target.id).length,
    }))
    .filter((item) => item.count > 0)
    .sort((a, b) => b.count - a.count);

  const publicSkipCount = alivePlayers.filter((v) => v.vote_target_id === 'skip' || !v.vote_target_id).length;

  return (
    <div className={`min-h-screen p-4 transition-colors duration-500 ${!me.is_alive ? 'bg-red-950 text-red-50' : 'bg-slate-900 text-white'}`}>
      <div className="max-w-md mx-auto space-y-5">
             {room.status === 'finished' && room.winner && (
          <div className="bg-gradient-to-b from-amber-800 to-slate-900 border-2 border-amber-400 p-5 rounded-xl space-y-4 shadow-xl">
            <div className="text-center">
              <div className="text-xs font-bold text-amber-200">GAME SET</div>
              <div className="text-2xl font-extrabold text-white mt-1">🏆 {room.winner} の勝利！</div>
            </div>
            <div className="border-t border-amber-400/30 pt-3 space-y-2">
              <div className="text-xs font-bold text-amber-300 text-center">📋 全プレイヤーの役職公開</div>
              {players.map((p) => {
                const rInfo = p.role ? ROLES[p.role as RoleId] : null;
                return (
                  <div key={p.id} className="flex justify-between items-center bg-black/40 px-3 py-2 rounded-lg text-sm">
                    <div className="flex items-center gap-2">
                      <span>{p.is_alive ? '🟢' : '💀'}</span>
                      <span className="font-bold">{p.name}</span>
                    </div>
                    <div className="text-right">
                      <span className="font-bold text-amber-300">{rInfo?.name || '不明'}</span>
                      <span className="text-xs text-slate-400 ml-1">({rInfo?.team})</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {room.status === 'playing' && room.is_meeting && (
          <div className={`border-2 p-3 rounded-xl text-center font-bold shadow-lg ${
            timeLeft !== null && timeLeft <= 30
              ? 'bg-amber-900 border-amber-400 animate-pulse'
              : 'bg-emerald-800 border-emerald-400'
          }`}>
            <div>🗣️ {room.day}日目の会議中です！議論してください</div>
            {timeLeft !== null && (
              <div className="text-2xl font-mono mt-1 text-amber-300">
                {timeLeft > 0 ? `残り時間 ${formatTime(timeLeft)}` : '⏰ 会議時間終了！'}
              </div>
            )}
          </div>
        )}

        {room.status === 'playing' && room.show_vote_result && (
          <div className="bg-sky-950 border-2 border-sky-400 p-4 rounded-xl space-y-2.5 shadow-lg">
            <div className="font-bold text-sky-300 text-center text-base">
              📊 {room.day}日目の投票結果（全体得票数）
            </div>
            <div className="space-y-1.5">
              {publicVoteRanking.map(({ target, count }) => (
                <div key={target.id} className="flex justify-between items-center bg-black/40 px-3 py-2 rounded-lg text-sm">
                  <span className="font-bold">{target.name}</span>
                  <span className="font-mono font-extrabold text-amber-300">{count} 票</span>
                </div>
              ))}
              <div className="flex justify-between items-center bg-black/40 px-3 py-2 rounded-lg text-sm">
                <span className="font-bold text-slate-300">⏭️ スキップ（未投票含む）</span>
                <span className="font-mono font-extrabold text-sky-300">{publicSkipCount} 票</span>
              </div>
            </div>
          </div>
        )}
        {!me.is_alive && (
          <div className="bg-red-800 border-2 border-red-400 p-4 rounded-xl text-center font-bold shadow-lg">
            💀 あなたは死亡しました（通常操作はロックされています）
          </div>
        )}

        <div className={`p-5 rounded-xl border ${!me.is_alive ? 'bg-red-900/60 border-red-700' : 'bg-slate-800 border-slate-700'}`}>
          <div className="flex justify-between items-center mb-3">
            <div>
              <span className="text-xs opacity-75">プレイヤー名</span>
              <h1 className="text-xl font-bold">{me.name}</h1>
            </div>
            <span className={`px-3 py-1 rounded-full text-xs font-bold ${me.is_alive ? 'bg-emerald-600' : 'bg-red-600'}`}>
              {me.is_alive ? '🟢 生存' : '💀 死亡'}
            </span>
          </div>

          {room.status === 'waiting' ? (
            <p className="text-sm text-amber-300">GMがゲームを開始するまでお待ちください...</p>
          ) : (
            <div className="space-y-3 pt-2 border-t border-white/10">
              <div className="flex justify-between items-center">
                <span className="text-xs opacity-75">あなたの役職・陣営（{room.day}日目）</span>
                <button
                  onClick={() => setHideRole(!hideRole)}
                  className="text-xs bg-black/30 px-2.5 py-1 rounded border border-white/20"
                >
                  {hideRole ? '役職を表示する' : '役職を隠す'}
                </button>
              </div>

              {!hideRole && myRole ? (
                <div className="bg-black/30 p-3 rounded-lg space-y-1">
                  <div className="flex items-baseline gap-2">
                    <span className="text-2xl font-extrabold text-amber-300">{myRole.name}</span>
                    <span className="text-xs px-2 py-0.5 rounded bg-white/10">{myRole.team}</span>
                  </div>
                  <p className="text-xs opacity-80 leading-relaxed">{myRole.description}</p>
                  {allies && (
                    <div className="mt-2 pt-2 border-t border-white/10 text-sm font-bold text-pink-300">
                      {allies.label}：{allies.names}
                    </div>
                  )}
                </div>
              ) : (
                <div className="bg-black/30 p-4 rounded-lg text-center text-sm opacity-60">
                  （役職表示は非表示になっています）
                </div>
              )}
            </div>
          )}
        </div>

        {room.status === 'playing' && me.is_alive && (
          <div className="bg-slate-800 p-4 rounded-xl border border-slate-700 space-y-3">
            <div className="font-bold text-sky-400">🗳️ 処刑投票（{room.day}日目）</div>
            {currentVoteLabel ? (
              <div className="bg-sky-950 border border-sky-500 p-2.5 rounded-lg text-sm font-bold text-sky-200">
                現在の投票先：{currentVoteLabel}（変更する場合は再選択してください）
              </div>
            ) : (
              <p className="text-xs text-slate-400">※未投票のまま会議が終了すると自動で「スキップ」になります</p>
            )}
            <select
              value={voteTarget}
              onChange={(e) => setVoteTarget(e.target.value)}
              className="w-full bg-slate-900 border border-slate-600 rounded-lg p-3 text-white"
            >
              <option value="">-- 投票先を選択 --</option>
              <option value="skip">⏭️ スキップ（投票しない）</option>
              {alivePlayers
                .filter((p) => p.id !== me.id)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
            <button
              onClick={handleVote}
              className="w-full bg-sky-600 hover:bg-sky-500 py-3 rounded-lg font-bold"
            >
              投票を確定する
            </button>
          </div>
        )}

                {room.status === 'playing' && !isLocked && myRole && (

          <>
            {!me.is_alive && me.pending_hunter && (
              <div className="bg-amber-900/80 border-2 border-amber-400 p-4 rounded-xl space-y-3">
                <div className="font-bold text-amber-200">🔫 ハンター能力発動：道連れにする対象を1人選んでください</div>
                <select
                  value={selectedTarget}
                  onChange={(e) => setSelectedTarget(e.target.value)}
                  className="w-full bg-slate-950 border border-amber-500 rounded-lg p-3 text-white"
                >
                  <option value="">-- 生存者から選択 --</option>
                  {alivePlayers.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
                <button onClick={executeAbility} className="w-full bg-amber-600 hover:bg-amber-500 py-3 rounded-lg font-bold">
                  道連れを確定する
                </button>
              </div>
            )}

            {me.is_alive && ['seer', 'medium', 'bodyguard', 'dictator', 'werewolf'].includes(myRole.id) && (
              <div className="bg-slate-800 p-4 rounded-xl border border-slate-700 space-y-3">
                         {me.is_alive && ['seer', 'medium', 'bodyguard', 'dictator', 'werewolf'].includes(myRole.id) && (
           <div className="bg-slate-800 p-4 rounded-xl border border-slate-700 space-y-3">
             <div className="flex justify-between items-center">
               <div className="font-bold text-amber-400">能力を実行する</div>
               <button
                 onClick={() => setHideAbility(!hideAbility)}
                 className="text-xs bg-black/30 px-2.5 py-1 rounded border border-white/20"
               >
                 {hideAbility ? '能力を表示する' : '能力を隠す'}
               </button>
             </div>

             {hideAbility ? (
               <div className="bg-black/30 p-3 rounded-lg text-center text-xs opacity-60">
                 （能力・占い結果は非表示になっています）
               </div>
             ) : (
               <>
                 {actionResult && (
                   <div className="bg-indigo-950 border border-indigo-400 p-3 rounded-lg text-sm font-bold text-indigo-200">
                     {actionResult}
                   </div>
                 )}

                 {(myRole.id === 'dictator' && me.used_dictator) || (myRole.id !== 'dictator' && me.used_ability_today) ? (
                   <p className="text-sm text-slate-400">
                     {myRole.id === 'dictator' ? '※独裁権はすでに使用済みです' : '※本日の能力はすでに実行済みです'}
                   </p>
                 ) : (
                   <>
                     <select
                       value={selectedTarget}
                       onChange={(e) => setSelectedTarget(e.target.value)}
                       className="w-full bg-slate-900 border border-slate-600 rounded-lg p-3 text-white"
                     >
                       <option value="">-- 対象を選択 --</option>
                       {(myRole.id === 'medium' ? deadPlayers : alivePlayers.filter((p) => (myRole.id === 'bodyguard' ? p.id !== me.id : true))).map((p) => (
                         <option key={p.id} value={p.id}>{p.name}</option>
                       ))}
                     </select>
                     <button
                       onClick={executeAbility}
                       className="w-full bg-amber-600 hover:bg-amber-500 py-3 rounded-lg font-bold"
                     >
                       {myRole.id === 'seer' && '占う'}
                       {myRole.id === 'medium' && '霊媒する'}
                       {myRole.id === 'bodyguard' && '護衛する'}
                       {myRole.id === 'dictator' && '独裁権を行使する（即時処刑）'}
                       {myRole.id === 'werewolf' && '襲撃する'}
                     </button>
                   </>
                 )}
               </>
             )}
           </div>
         )}

        )}

        <div className={`p-4 rounded-xl border ${!me.is_alive ? 'bg-red-900/40 border-red-800' : 'bg-slate-800 border-slate-700'}`}>
          <div className="font-bold mb-3">生存しているプレイヤー（{alivePlayers.length}人）</div>
          <div className="grid grid-cols-2 gap-2">
            {alivePlayers.map((p) => (
              <div key={p.id} className="bg-black/25 px-3 py-2 rounded-lg text-sm font-medium flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
                <span className="truncate">{p.name}</span>
              </div>
            ))}
          </div>
        </div>
                        {room.status === 'playing' && (myRole?.id === 'werewolf' || !me.is_alive) && (
          <div className={`p-4 rounded-xl border space-y-3 ${
            !me.is_alive ? 'bg-sky-950/60 border-sky-700' : 'bg-red-950/60 border-red-700'
          }`}>
            <div className={`font-bold ${!me.is_alive ? 'text-sky-300' : 'text-red-300'}`}>
              {!me.is_alive ? '👼 天界用チャット（死亡者専用）' : '🐺 人狼用チャット（人狼専用）'}
            </div>

            <div className="bg-black/40 rounded-lg p-3 h-52 overflow-y-auto space-y-2 border border-white/10">
              {messages
                .filter((msg) => {
                  if (!me.is_alive) return msg.channel === 'heaven' || msg.channel === 'wolf';
                  return msg.channel === 'wolf';
                })
                .map((msg) => (
                  <div key={msg.id} className="text-sm">
                    <div className="flex items-center gap-1.5 text-xs">
                      {msg.channel === 'wolf' && <span className="px-1.5 py-0.2 bg-red-900 text-red-200 rounded">人狼</span>}
                      {msg.channel === 'heaven' && <span className="px-1.5 py-0.2 bg-sky-900 text-sky-200 rounded">天界</span>}
                      <span className="font-bold text-slate-200">{msg.sender_name}</span>
                      <span className="text-slate-400 text-[10px]">
                        {new Date(msg.created_at).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    <div className="text-white mt-0.5 break-words">{msg.content}</div>
                  </div>
                ))}
            </div>

            <form onSubmit={sendMessage} className="flex gap-2">
              <input
                type="text"
                value={chatText}
                onChange={(e) => setChatText(e.target.value)}
                placeholder={!me.is_alive ? '天界チャットに送信...' : '仲間の人狼に送信...'}
                className="flex-1 bg-black/50 border border-white/20 rounded-lg px-3 py-2 text-sm text-white"
              />
              <button
                type="submit"
                className={`px-4 py-2 rounded-lg text-sm font-bold shrink-0 ${
                  !me.is_alive ? 'bg-sky-600 hover:bg-sky-500' : 'bg-red-600 hover:bg-red-500'
                }`}
              >
                送信
              </button>
            </form>
          </div>
        )}

      </div>
    </div>
  );
}
