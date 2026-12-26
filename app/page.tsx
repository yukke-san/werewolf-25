'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '../lib/gameLogic';

export default function HomePage() {
  const router = useRouter();
  const [gmName, setGmName] = useState('');
  const [createRoomId, setCreateRoomId] = useState('');
  const [mode, setMode] = useState<'standard' | 'yaminabe'>('standard');

  const [playerName, setPlayerName] = useState('');
  const [joinRoomId, setJoinRoomId] = useState('');

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{4}$/.test(createRoomId)) return alert('部屋番号は4桁の半角数字で入力してください');
    if (!gmName.trim()) return alert('GMの名前を入力してください');

    const { data: existing } = await supabase.from('rooms').select('id').eq('id', createRoomId).single();
    if (existing) {
      const ok = confirm(`部屋番号「${createRoomId}」はすでに残っています。\n以前の部屋を解散して、新しく作り直しますか？`);
      if (!ok) return;
      await supabase.from('rooms').delete().eq('id', createRoomId);
    }

    const { error } = await supabase.from('rooms').insert({
      id: createRoomId,
      mode,
      gm_name: gmName.trim(),
    });
    if (error) return alert('部屋の作成に失敗しました: ' + error.message);

    localStorage.setItem('userName', gmName.trim());
    router.push(`/room/${createRoomId}/gm`);
  };

  const handleJoinRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{4}$/.test(joinRoomId)) return alert('4桁の部屋番号を入力してください');
    if (!playerName.trim()) return alert('プレイヤー名を入力してください');

    const { data: room } = await supabase.from('rooms').select('*').eq('id', joinRoomId).single();
    if (!room) return alert('指定された部屋が見つかりません');

    const { data: players } = await supabase.from('players').select('id').eq('room_id', joinRoomId);
    if ((players?.length || 0) >= 25) return alert('この部屋は満員（最大25人）です');

    const { data: newPlayer, error } = await supabase
      .from('players')
      .insert({ room_id: joinRoomId, name: playerName.trim() })
      .select()
      .single();

    if (error || !newPlayer) return alert('入室に失敗しました');

    localStorage.setItem('playerId', newPlayer.id);
    router.push(`/room/${joinRoomId}/player`);
  };

  return (
    <main className="min-h-screen bg-slate-900 text-white p-6 flex flex-col items-center justify-center">
      <div className="max-w-md w-full space-y-8">
        <div className="text-center">
          <h1 className="text-3xl font-extrabold tracking-tight">最大25人 人狼アプリ</h1>
          <p className="text-slate-400 text-sm mt-1">スタンダード / 闇鍋モード対応</p>
        </div>

        <form onSubmit={handleJoinRoom} className="bg-slate-800 p-6 rounded-xl border border-slate-700 space-y-4">
          <h2 className="text-xl font-bold text-emerald-400">部屋に入る（プレイヤー）</h2>
          <div>
            <label className="block text-xs text-slate-400 mb-1">4桁の部屋番号</label>
            <input
              type="text"
              maxLength={4}
              placeholder="例: 1234"
              value={joinRoomId}
              onChange={(e) => setJoinRoomId(e.target.value.replace(/\D/g, ''))}
              className="w-full bg-slate-900 border border-slate-600 rounded-lg p-3 text-lg tracking-widest text-center font-mono"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">あなたの名前</label>
            <input
              type="text"
              placeholder="名前を入力"
              value={playerName}
              onChange={(e) => setPlayerName(e.target.value)}
              className="w-full bg-slate-900 border border-slate-600 rounded-lg p-3"
            />
          </div>
          <button type="submit" className="w-full bg-emerald-600 hover:bg-emerald-500 font-bold py-3 rounded-lg transition">
            部屋に入る
          </button>
        </form>

        <form onSubmit={handleCreateRoom} className="bg-slate-800 p-6 rounded-xl border border-slate-700 space-y-4">
          <h2 className="text-xl font-bold text-amber-400">部屋を作る（GM専用）</h2>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setMode('standard')}
              className={`py-2 rounded-lg font-bold text-sm border ${mode === 'standard' ? 'bg-amber-600 border-amber-400' : 'bg-slate-900 border-slate-700 text-slate-400'}`}
            >
              スタンダードモード
            </button>
            <button
              type="button"
              onClick={() => setMode('yaminabe')}
              className={`py-2 rounded-lg font-bold text-sm border ${mode === 'yaminabe' ? 'bg-purple-600 border-purple-400' : 'bg-slate-900 border-slate-700 text-slate-400'}`}
            >
              闇鍋モード
            </button>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">事前に決めた4桁の部屋番号</label>
            <input
              type="text"
              maxLength={4}
              placeholder="例: 0721"
              value={createRoomId}
              onChange={(e) => setCreateRoomId(e.target.value.replace(/\D/g, ''))}
              className="w-full bg-slate-900 border border-slate-600 rounded-lg p-3 text-lg tracking-widest text-center font-mono"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">GM名</label>
            <input
              type="text"
              placeholder="GMの名前"
              value={gmName}
              onChange={(e) => setGmName(e.target.value)}
              className="w-full bg-slate-900 border border-slate-600 rounded-lg p-3"
            />
          </div>
          <button type="submit" className="w-full bg-amber-600 hover:bg-amber-500 font-bold py-3 rounded-lg transition">
            部屋を作成する
          </button>
        </form>
      </div>
    </main>
  );
}
