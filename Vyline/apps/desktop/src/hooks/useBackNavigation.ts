import { useEffect, useRef } from "react";

type BackEntry = {
  id: symbol;
  onBack: () => void;
};

const stack: BackEntry[] = [];
let listenerInstalled = false;
let pendingProgrammaticBacks = 0;

function handlePopState() {
  if (pendingProgrammaticBacks > 0) {
    pendingProgrammaticBacks -= 1;
    return;
  }
  const top = stack.pop();
  if (top) {
    top.onBack();
  }
}

function ensureListener() {
  if (listenerInstalled || typeof window === "undefined") return;
  listenerInstalled = true;
  window.addEventListener("popstate", handlePopState);
}

/**
 * ブラウザの戻るボタン／Android の戻るジェスチャーでアプリ外へ離脱せず、
 * 開いているモーダル・ドロワー・トーク画面を LIFO 順で 1 段階ずつ閉じるフック。
 */
export function useBackNavigation(active: boolean, onBack: () => void) {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!active || typeof window === "undefined") return;
    ensureListener();

    const id = Symbol("vy-back-entry");
    const entry: BackEntry = {
      id,
      onBack: () => onBackRef.current(),
    };
    stack.push(entry);

    let pushed = false;
    try {
      window.history.pushState({ ...(window.history.state ?? {}), vyBack: true }, "");
      pushed = true;
    } catch {
      // History API unavailable or restricted
    }

    return () => {
      const idx = stack.findIndex((item) => item.id === id);
      if (idx !== -1) {
        // UI ボタンや Escape で閉じた場合：スタックから取り除き、積んだダミー履歴を静かに巻き戻す
        stack.splice(idx, 1);
        if (pushed) {
          pendingProgrammaticBacks += 1;
          try {
            window.history.back();
          } catch {
            pendingProgrammaticBacks = Math.max(0, pendingProgrammaticBacks - 1);
          }
        }
      }
    };
  }, [active]);
}
