import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useStore } from "@/lib/store";
import { isComposeMode, useDesignSystemStore } from "@/ui/design-system-store";
import { publishNativeMenu, unpublishNativeMenu, useNativeMenuAvailable, type NativeMenuMessage } from "@/ui/native-menu";

export type MenuItem = {
  label: string;
  iconUrl?: string;
  icon: React.ReactNode;
  onClick?: () => void;
  danger?: boolean;
  /** 子メニュー（クリックで掘り下げ） */
  children?: MenuItem[];
};

export function MessageContextMenu({
  x,
  y,
  items,
  quickBar,
  onClose,
  message,
}: {
  x: number;
  y: number;
  items: MenuItem[];
  /** ルートメニュー最上部に表示するクイック操作バー（例: クイックリアクション） */
  quickBar?: React.ReactNode;
  message?: NativeMenuMessage;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const [stack, setStack] = useState<MenuItem[][]>([items]);
  const owner = useRef(Symbol("context menu"));
  const accountId = useStore((state) => state.accountId);
  const menuAccount = useRef(accountId);
  const mode = useDesignSystemStore((state) => state.mode);
  const available = useNativeMenuAvailable();
  const portalContainer = useRef(document.activeElement?.closest("dialog[open]") ?? document.body);
  const native = isComposeMode(mode) && available && portalContainer.current === document.body;
  const current = stack[stack.length - 1] ?? items;
  const isRoot = stack.length === 1;

  useLayoutEffect(() => {
    if (accountId !== menuAccount.current) {
      onClose();
      return;
    }
    if (!native) return;
    const currentOwner = owner.current;
    publishNativeMenu(currentOwner, {
      x,
      y,
      items,
      message,
      onClose,
      accountId: menuAccount.current,
      getAccountId: () => useStore.getState().accountId,
    });
    return () => unpublishNativeMenu(currentOwner);
  }, [native, x, y, items, onClose, accountId, message]);

  useEffect(() => {
    const previous = document.activeElement;
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, [native]);

  useEffect(() => {
    ref.current
      ?.querySelector<HTMLButtonElement>("[role=menuitem]")
      ?.focus({ preventScroll: true });
  }, [native, current]);

  useLayoutEffect(() => {
    if (native) return;
    if (document.documentElement.dataset.vyInteraction === "mobile") {
      window.getSelection()?.removeAllRanges();
    }
    const el = ref.current;
    if (!el) return;
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    let nx = x;
    let ny = y;
    if (x + width > window.innerWidth - 8) nx = window.innerWidth - width - 8;
    if (y + height > window.innerHeight - 8) ny = window.innerHeight - height - 8;
    if (nx < 8) nx = 8;
    if (ny < 8) ny = 8;
    setPos({ x: nx, y: ny });
  }, [native, x, y, current, quickBar]);

  useEffect(() => {
    if (native) return;
    // 開いた直後の同じ contextmenu / pointerdown で即閉じないよう遅延登録
    let attached = false;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    const onDown = (e: Event) => {
      if (!attached) return;
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const attachTimer = window.setTimeout(() => {
      attached = true;
      window.addEventListener("pointerdown", onDown, true);
      window.addEventListener("contextmenu", onDown, true);
    }, 16);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    return () => {
      window.clearTimeout(attachTimer);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("contextmenu", onDown, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
    };
  }, [native, onClose]);

  // 子メニューのドリルダウン（stack の先頭が現在表示中の項目）
  useEffect(() => {
    setStack([items]);
  }, [items]);

  if (typeof document === "undefined" || native || accountId !== menuAccount.current) return null;

  return createPortal(
    <div className="fixed inset-0 z-[100] select-none" role="presentation">
      <div
        ref={ref}
        role="menu"
        aria-label="操作メニュー"
        className="vy-context-menu vy-scale-in absolute max-h-[calc(100dvh-1rem)] min-w-56 max-w-[calc(100vw-1rem)] select-none overflow-x-hidden overflow-y-auto rounded-2xl border border-[var(--vy-border)] bg-[var(--vy-surface-2)] py-1.5 shadow-2xl"
        style={{ left: pos.x, top: pos.y, transformOrigin: "top left" }}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(event) => {
          if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          const buttons = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=menuitem]"),
          );
          if (!buttons.length) return;
          const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
          const next =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? buttons.length - 1
                : (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
          buttons[next]?.focus();
        }}
      >
        {isRoot && quickBar && (
          <div className="mb-1 border-b border-[var(--vy-border)] px-2 pb-1.5 pt-1">
            {quickBar}
          </div>
        )}
        {!isRoot && (
          <button
            type="button"
            role="menuitem"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setStack((s) => s.slice(0, -1));
            }}
            className="vy-touch-target flex w-full items-center gap-3 px-4 py-2 text-left text-xs text-[var(--vy-text-dim)] transition-colors hover:bg-[color-mix(in_oklab,var(--vy-text)_10%,transparent)]"
          >
            <span>←</span>
            戻る
          </button>
        )}
        {current.map((it, i) => (
          <button
            key={`${it.label}-${i}`}
            type="button"
            role="menuitem"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (useStore.getState().accountId !== menuAccount.current) {
                onClose();
                return;
              }
              if (it.children?.length) {
                setStack((s) => [...s, it.children!]);
              } else {
                it.onClick?.();
                onClose();
              }
            }}
            className={`vy-touch-target flex w-full items-center gap-3 whitespace-nowrap px-4 py-2.5 text-left text-sm transition-colors hover:bg-[color-mix(in_oklab,var(--vy-text)_10%,transparent)] focus-visible:bg-[color-mix(in_oklab,var(--vy-text)_10%,transparent)] focus-visible:outline-none ${
              it.danger
                ? "font-medium text-[color-mix(in_oklab,var(--vy-danger)_78%,var(--vy-text))]"
                : "text-[var(--vy-text)]"
            }`}
          >
            <span
              className={
                it.danger
                  ? "shrink-0 text-[color-mix(in_oklab,var(--vy-danger)_78%,var(--vy-text))]"
                  : "shrink-0 text-[var(--vy-text-dim)]"
              }
            >
              {it.icon}
            </span>
            <span className="truncate">{it.label}</span>
            {it.children?.length ? (
              <span className="ml-auto text-[var(--vy-text-dim)]">›</span>
            ) : null}
          </button>
        ))}
      </div>
    </div>,
    portalContainer.current,
  );
}
