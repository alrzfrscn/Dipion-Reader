import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";

export interface SelectOption<T extends string | number = string> {
  value: T;
  label: string;
  icon?: ReactNode;
}

interface SelectProps<T extends string | number> {
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  ariaLabel?: string;
  className?: string;
}

/**
 * Themed dropdown rendered in a body portal so popovers and scroll containers
 * never clip it. Keyboard focus stays on the trigger while the listbox moves.
 */
export function Select<T extends string | number>({ value, options, onChange, ariaLabel, className = "" }: SelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [position, setPosition] = useState({ left: 8, top: 8, width: 160, maxHeight: 280 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const selectedIndex = options.findIndex((option) => option.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;
  const listId = `pm-select-${useRef(Math.random().toString(36).slice(2, 9)).current}`;

  const close = (focusTrigger = false) => {
    setOpen(false);
    if (focusTrigger) triggerRef.current?.focus();
  };

  const choose = (option: SelectOption<T>) => {
    onChange(option.value);
    close(true);
  };

  const openAt = (index: number) => {
    setActiveIndex(Math.min(Math.max(0, index), Math.max(0, options.length - 1)));
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onScroll = (event: Event) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    const onResize = () => setOpen(false);
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close(true);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("scroll", onScroll, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  // Clamp into the viewport; flip above the trigger when there is no room below.
  useLayoutEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current?.getBoundingClientRect();
    const menu = menuRef.current?.getBoundingClientRect();
    if (!trigger || !menu) return;
    const margin = 8;
    const gap = 4;
    const width = Math.min(Math.max(trigger.width, menu.width), window.innerWidth - margin * 2);
    const maxHeight = Math.min(280, window.innerHeight - margin * 2);
    const below = trigger.bottom + gap;
    const above = trigger.top - gap - menu.height;
    const top = below + menu.height <= window.innerHeight - margin ? below : above >= margin ? above : margin;
    const left = Math.max(margin, Math.min(window.innerWidth - width - margin, trigger.left));
    setPosition({ left, top, width, maxHeight });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const option = menuRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    option?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex]);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "Escape") {
      if (open) {
        event.stopPropagation();
        close(true);
      }
      return;
    }
    const count = options.length;
    if (count === 0) return;
    if (!open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openAt(event.key === "ArrowUp" ? (selectedIndex >= 0 ? selectedIndex : count - 1) : selectedIndex >= 0 ? selectedIndex : 0);
      }
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => (index + 1) % count);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => (index - 1 + count) % count);
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(count - 1);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const option = options[activeIndex];
      if (option) choose(option);
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`text-input flex min-w-0 items-center justify-between gap-1.5 text-left ${className}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${activeIndex}` : undefined}
        aria-label={ariaLabel}
        onClick={() => (open ? close() : openAt(selectedIndex))}
        onKeyDown={onKeyDown}
      >
        <span className="flex min-w-0 items-center gap-1.5 truncate">
          {selected?.icon}
          <span className="truncate">{selected?.label ?? String(value)}</span>
        </span>
        <ChevronDown size={13} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-muted" />
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            id={listId}
            role="listbox"
            aria-label={ariaLabel}
            data-pm-select-portal="true"
            className="menu-surface anim-in no-scrollbar scroll-thin fixed z-[220] overflow-y-auto rounded-xl p-1"
            style={{ left: position.left, top: position.top, width: position.width, maxHeight: position.maxHeight }}
            onPointerDown={(event) => event.stopPropagation()}
          >
            {options.map((option, index) => {
              const active = option.value === value;
              return (
                <button
                  key={String(option.value)}
                  id={`${listId}-${index}`}
                  data-index={index}
                  type="button"
                  role="option"
                  tabIndex={-1}
                  aria-selected={active}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] outline-none"
                  style={{ background: index === activeIndex ? "var(--hover)" : undefined, color: "var(--fg)" }}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => choose(option)}
                >
                  <span className="flex min-w-0 items-center gap-2 truncate">
                    {option.icon}
                    <span className="truncate">{option.label}</span>
                  </span>
                  {active && <Check size={12} strokeWidth={2} aria-hidden="true" style={{ color: "var(--accent)" }} />}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}
