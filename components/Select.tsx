'use client';

/**
 * 统一的下拉选择框（替代原生 <select>）。
 *
 * 为什么不用原生 select：原生弹开的下拉列表是浏览器默认渲染的，无法用 CSS 定制
 * （行距、圆角、内边距、分割线都与站内风格不一致，选项多时又高又窄很难看）。
 * 这个组件把「收起态」做成与站内输入框一致的按钮，把「展开态」做成自定义面板：
 * 支持分组标题、选中勾标、悬浮高亮、键盘 Esc 关闭、点击外部关闭。
 *
 * 面板通过 Portal 渲染到 document.body（fixed 定位），不挂在触发器旁边：
 * 否则放在 overflow-hidden / overflow-auto 容器里（工作台配置卡、表格滚动区）
 * 面板会被裁剪，表现为「箭头转了但面板看不见」。fixed 定位同时支持
 * 触发器贴近视口底部时自动向上展开。
 *
 * 用法（与原生 select 对齐，方便迁移）：
 *   <Select
 *     value={value}                       // string
 *     onChange={(v) => ...}               // (value: string) => void（数字自行转换）
 *     options={[{ value, label }, ...]}   // 或 [{ groupLabel, options: [...] }]
 *     placeholder="全部严重度"             // 无选中时触发器文案
 *     size="sm"                           // sm：行内/表格紧凑；默认 md
 *     disabled={...}
 *     className="w-40"                    // 控制宽度（默认 w-full）
 *   />
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

// SSR 时 useLayoutEffect 会告警，客户端需要在绘制前量位置，服务端回退为 useEffect
const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export type SelectOption = { value: string; label: string; disabled?: boolean };
export type SelectEntry = SelectOption | { groupLabel: string; options: SelectOption[] };

type FlatGroup = { groupLabel: string | null; options: SelectOption[] };

function flatten(entries: SelectEntry[]): FlatGroup[] {
  return entries.map((entry) =>
    'groupLabel' in entry ? { groupLabel: entry.groupLabel, options: entry.options } : { groupLabel: null, options: [entry] }
  );
}

function allOptions(entries: SelectEntry[]): SelectOption[] {
  return flatten(entries).flatMap((group) => group.options);
}

export function Select({
  value,
  onChange,
  options,
  placeholder = '请选择',
  disabled = false,
  size = 'md',
  className = '',
  title,
}: {
  value: string;
  onChange: (value: string) => void;
  options: SelectEntry[];
  placeholder?: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
  className?: string;
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  /** 面板 fixed 坐标与宽度，打开时按触发器位置计算 */
  const [panelStyle, setPanelStyle] = useState<{ top: number; left: number; width: number; placement: 'bottom' | 'top' } | null>(null);

  const flatGroups = useMemo(() => flatten(options), [options]);
  const selected = useMemo(() => allOptions(options).find((option) => option.value === value), [options, value]);
  const selectedLabel = selected ? selected.label : value && !selected ? value : '';

  // 计算面板位置：对齐触发器左缘、同宽；下方空间不够时改为向上展开
  const updatePanelPosition = () => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const estimatedPanelH = Math.min(
      288, // max-h-72
      40 + allOptions(options).length * 34 + flatGroups.filter((g) => g.groupLabel).length * 22
    );
    const spaceBelow = viewportH - rect.bottom;
    const placement = spaceBelow < estimatedPanelH + 8 && rect.top > estimatedPanelH + 8 ? 'top' : 'bottom';
    setPanelStyle({
      top: placement === 'bottom' ? rect.bottom + 6 : rect.top - 6,
      left: rect.left,
      width: rect.width,
      placement,
    });
  };

  // 打开后：点击面板/触发器以外关闭；Esc 关闭；滚动/窗口变化时跟随重算位置
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      const inRoot = rootRef.current?.contains(target);
      const inPanel = panelRef.current?.contains(target);
      if (!inRoot && !inPanel) setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const handleScrollOrResize = () => updatePanelPosition();
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleScrollOrResize);
    // 捕获阶段监听滚动：内部滚动容器（表格、抽屉）里面板也要跟随/关闭
    document.addEventListener('scroll', handleScrollOrResize, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleScrollOrResize);
      document.removeEventListener('scroll', handleScrollOrResize, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, options]);

  // 打开的那一帧先量触发器再挂面板，避免面板先渲染在 (0,0) 闪烁
  useIsomorphicLayoutEffect(() => {
    if (open) updatePanelPosition();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const pick = (option: SelectOption) => {
    if (option.disabled) return;
    onChange(option.value);
    setOpen(false);
  };

  const triggerCls =
    size === 'sm'
      ? 'h-8 gap-1 rounded-lg px-2 text-xs'
      : 'h-10 gap-1.5 rounded-xl px-3 text-sm';

  return (
    <div ref={rootRef} className={`relative ${className || 'w-full'}`} title={title}>
      {/* 收起态：与站内输入框一致的触发按钮 */}
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`flex w-full items-center justify-between border border-slate-200 bg-white font-semibold text-slate-700 transition-colors ${triggerCls} ${
          open ? 'border-blue-400 ring-2 ring-blue-100' : 'hover:border-slate-300'
        } ${disabled ? 'cursor-not-allowed bg-slate-50 opacity-60' : 'cursor-pointer'}`}
      >
        <span className={`min-w-0 truncate ${selectedLabel ? '' : 'font-medium text-slate-400'}`}>
          {selectedLabel || placeholder}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {/* 展开态：Portal 到 body，fixed 定位（不受祖先 overflow 裁剪） */}
      {open && panelStyle
        ? createPortal(
            <div
              ref={panelRef}
              role="listbox"
              style={{
                position: 'fixed',
                top: panelStyle.placement === 'bottom' ? panelStyle.top : 'auto',
                bottom: panelStyle.placement === 'top' ? window.innerHeight - panelStyle.top : 'auto',
                left: panelStyle.left,
                width: Math.max(panelStyle.width, 130),
                maxHeight: 'min(288px, calc(100vh - 16px))',
              }}
              className="z-[9999] overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-lg shadow-slate-900/5"
            >
              {flatGroups.every((group) => group.options.length === 0) ? (
                <div className="px-2.5 py-2 text-xs text-slate-400">{placeholder}</div>
              ) : null}
              {flatGroups.map((group, groupIndex) =>
                group.options.length === 0 ? null : (
                  <div key={group.groupLabel ?? `g${groupIndex}`} className={groupIndex > 0 ? 'mt-0.5' : ''}>
                    {group.groupLabel ? (
                      <div className="sticky top-0 bg-white px-2 pb-1 pt-1.5 text-[10px] font-bold uppercase tracking-wide text-slate-400">
                        {group.groupLabel}
                      </div>
                    ) : null}
                    {group.options.map((option) => {
                      const isSelected = option.value === value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          disabled={option.disabled}
                          onClick={() => pick(option)}
                          className={`flex w-full items-center gap-1.5 rounded-lg px-2.5 text-left transition-colors ${
                            size === 'sm' ? 'py-1 text-xs' : 'py-1.5 text-sm'
                          } ${
                            option.disabled
                              ? 'cursor-not-allowed text-slate-300'
                              : isSelected
                                ? 'bg-blue-50 font-bold text-blue-700'
                                : 'font-medium text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <span className="min-w-0 flex-1 truncate">{option.label}</span>
                          {isSelected ? <Check className="h-3.5 w-3.5 shrink-0 text-blue-600" /> : null}
                        </button>
                      );
                    })}
                  </div>
                )
              )}
            </div>,
            document.body
          )
        : null}
    </div>
  );
}
