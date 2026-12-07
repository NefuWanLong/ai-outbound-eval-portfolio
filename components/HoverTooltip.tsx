'use client';

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

type HoverTooltipProps = {
  /** 悬浮内容，支持 \n 换行 */
  content: string;
  /** 触发器内容 */
  children?: ReactNode;
  /** 气泡与触发器的水平对齐：center（默认居中）/ right（右缘对齐）/ left（左缘对齐） */
  align?: 'center' | 'right' | 'left';
  className?: string;
  style?: CSSProperties;
};

const GAP = 8; // 气泡与触发器的间距
const EDGE = 8; // 气泡距视口边缘的最小留白

/**
 * Portal 悬浮气泡：挂载到 document.body（position: fixed 定位），
 * 不受表格 overflow-x-auto 等滚动容器裁剪；上方空间不足时自动翻转到触发器下方，
 * 超出视口左右边缘时自动收进来。替代「absolute bottom-full」纯 CSS 气泡。
 */
export default function HoverTooltip({ content, children, align = 'center', className, style }: HoverTooltipProps) {
  const triggerRef = useRef<HTMLSpanElement>(null);
  const bubbleRef = useRef<HTMLDivElement>(null);
  // 第一帧只记录触发器锚点（ready=false 时气泡透明不可见），
  // 渲染后在 effect 里按气泡实际尺寸完成翻转/夹取定位（无闪烁）
  const [state, setState] = useState<{
    anchorLeft: number;
    anchorTop: number;
    anchorBottom: number;
    left: number;
    top: number;
    below: boolean;
    arrowLeft: number;
    ready: boolean;
  } | null>(null);

  function show() {
    const el = triggerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const anchorLeft = align === 'right' ? r.right : align === 'left' ? r.left : r.left + r.width / 2;
    setState({ anchorLeft, anchorTop: r.top, anchorBottom: r.bottom, left: anchorLeft, top: r.top, below: false, arrowLeft: 0, ready: false });
  }

  function hide() {
    setState(null);
  }

  // 定位校正：按气泡实际宽高决定上/下弹出与视口夹取
  useEffect(() => {
    if (!state || state.ready) return;
    const bubble = bubbleRef.current;
    if (!bubble) return;
    const bw = bubble.offsetWidth;
    const bh = bubble.offsetHeight;
    const vh = window.innerHeight;
    const spaceAbove = state.anchorTop - GAP - EDGE; // 触发器上方的可用空间
    const spaceBelow = vh - EDGE - state.anchorBottom - GAP; // 触发器下方的可用空间
    // 默认向上弹；上方放不下翻到下方；两侧都放不下时选空间更大的一侧
    let below = spaceAbove < bh;
    if (below && spaceBelow < bh) below = spaceBelow >= spaceAbove;
    let top = below ? state.anchorBottom + GAP : state.anchorTop - GAP - bh;
    top = Math.min(Math.max(top, EDGE), Math.max(EDGE, vh - bh - EDGE));
    let left = align === 'center' ? state.anchorLeft - bw / 2 : align === 'right' ? state.anchorLeft - bw : state.anchorLeft;
    left = Math.min(Math.max(left, EDGE), window.innerWidth - bw - EDGE);
    // 小箭头指向触发器（夹在气泡内 12px 边距）
    const arrowLeft = Math.min(Math.max(state.anchorLeft - left, 12), bw - 12);
    setState({ ...state, left, top, below, arrowLeft, ready: true });
  }, [state, align]);

  // 页面/容器滚动或窗口缩放时收起，避免 fixed 定位气泡错位残留
  useEffect(() => {
    if (!state) return;
    const hideOnMove = () => setState(null);
    window.addEventListener('scroll', hideOnMove, true);
    window.addEventListener('resize', hideOnMove);
    return () => {
      window.removeEventListener('scroll', hideOnMove, true);
      window.removeEventListener('resize', hideOnMove);
    };
  }, [state]);

  return (
    <>
      <span
        ref={triggerRef}
        onMouseEnter={show}
        onMouseLeave={hide}
        className={className}
        style={style}
      >
        {children}
      </span>
      {state && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={bubbleRef}
              className={`pointer-events-none fixed z-50 transition-opacity ${state.ready ? 'opacity-100' : 'opacity-0'}`}
              style={{ left: state.left, top: state.top }}
              role="tooltip"
            >
              <div className="relative rounded-lg bg-zinc-900 px-3 py-2 text-xs leading-relaxed text-white shadow-lg whitespace-pre-line text-left">
                {content}
                <div
                  className={`absolute border-4 border-transparent -translate-x-1/2 ${state.below ? 'bottom-full border-b-zinc-900' : 'top-full border-t-zinc-900'}`}
                  style={{ left: state.arrowLeft }}
                />
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
