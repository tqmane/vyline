import { useEffect, useRef } from "react";

type BackEntry = {
  id: string;
  onBack: () => void;
};

const stack: BackEntry[] = [];
let listenerInstalled = false;
let seq = 0;

function handlePopState(event: PopStateEvent) {
  const top = stack[stack.length - 1];
  if (!top) return;

  // 現在の履歴エントリが top 自身のものなら戻っていないため無視
  const stateId = (event.state as { vyBackId?: string } | null)?.vyBackId;
  if (stateId === top.id) return;

  // ブラウザの戻る操作によって top のエントリから離れたので、最上位のみを 1 段階閉じる
  stack.pop();
  top.onBack();
}

function ensureListener() {
  if (listenerInstalled || typeof window === "undefined") return;
  listenerInstalled = true;
  window.addEventListener("popstate", handlePopState);
}

/**
 * ブラウザの戻るボタン／Android の戻るジェスチャーでアプリ外へ離脱せず、
 * 開いているモーダル・ドロワー・トーク画面を LIFO 順で 1 段階ずつ閉じるフック。
 * UI ボタンや Escape で手動クローズした際は履歴を巻き戻さずスタックから取り除くことで、
 * 非同期 popstate による親モーダル（アルバム等）の誤クローズを防ぐ。
 */
export function useBackNavigation(active: boolean, onBack: () => void) {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!active || typeof window === "undefined") return;
    ensureListener();

    const id = `vy-back-${++seq}`;
    const entry: BackEntry = {
      id,
      onBack: () => onBackRef.current(),
    };
    stack.push(entry);

    try {
      window.history.pushState({ ...(window.history.state ?? {}), vyBackId: id }, "");
    } catch {
      // History API unavailable or restricted
    }

    return () => {
      const idx = stack.findIndex((item) => item.id === id);
      if (idx !== -1) {
        stack.splice(idx, 1);
        // 履歴スタックの先頭がこのエントリのままなら、replaceState でマークだけ消して
        // 非同期 popstate による親モーダル巻き込みを防ぐ
        try {
          const cur = window.history.state as { vyBackId?: string } | null;
          if (cur?.vyBackId === id) {
            const nextState = { ...cur };
            delete nextState.vyBackId;
            window.history.replaceState(nextState, "");
          }
        } catch {
          // ignore
        }
      }
    };
  }, [active]);
}
