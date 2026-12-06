import React from 'react';
import {
  ArrowLeft,
  BookOpen,
  Camera,
  Eraser,
  Hammer,
  Mountain,
  Redo2,
  Shuffle,
  Trash2,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  PALETTE_CATALOG,
  WONDER_CATALOG,
  type PaletteId,
  type ToolMode,
  type WonderId,
  type WonderMeta,
} from '../game/types';

export interface HudOverlayProps {
  palette: PaletteId;
  toolMode: ToolMode;
  muted: boolean;
  photoMode: boolean;
  showPhotoHint: boolean;
  codexOpen: boolean;
  unlockedWonders: WonderId[];
  blockCount: number;
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
  viewMode: 'build' | 'tour';
  activeToast: WonderMeta | null;
  onSelectPalette: (palette: PaletteId) => void;
  onSelectToolMode: (mode: ToolMode) => void;
  onToggleMute: () => void;
  onEnterPhotoMode: () => void;
  onExitPhotoMode: () => void;
  onToggleTour: () => void;
  onToggleCodex: () => void;
  onCloseCodex: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onRandomIsland: () => void;
  onClearIsland: () => void;
}

const PALETTE_LIST: PaletteId[] = ['ink', 'wood', 'slate'];

export const HudOverlay: React.FC<HudOverlayProps> = ({
  palette,
  toolMode,
  muted,
  photoMode,
  showPhotoHint,
  codexOpen,
  unlockedWonders,
  blockCount,
  canUndo,
  canRedo,
  undoCount,
  redoCount,
  viewMode,
  activeToast,
  onSelectPalette,
  onSelectToolMode,
  onToggleMute,
  onEnterPhotoMode,
  onExitPhotoMode,
  onToggleTour,
  onToggleCodex,
  onCloseCodex,
  onUndo,
  onRedo,
  onRandomIsland,
  onClearIsland,
}) => {
  const isTour = viewMode === 'tour';

  // 白昼青灰烟雨宣纸风格（严格遵循 D2 锁定决策，无 backdrop-filter）
  const surfaceClass =
    'bg-[#F4EFE6]/90 text-[#2E3B44] border border-[#2E3B44]/14 shadow-[0_8px_26px_rgba(46,59,68,0.12)]';
  const subtleDivider = 'bg-[#2E3B44]/14';
  const mutedText = 'text-[#5A6B73]';

  // Pure Photo Mode: 100% unobstructed canvas, tap anywhere to restore
  if (photoMode) {
    return (
      <div
        className="fixed inset-0 z-20 cursor-pointer"
        onClick={onExitPhotoMode}
        role="button"
        tabIndex={0}
        aria-label="轻点屏幕退出拍照模式"
        onKeyDown={(e) => {
          if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
            onExitPhotoMode();
          }
        }}
      >
        {showPhotoHint && (
          <div
            className={`pointer-events-none fixed bottom-8 left-1/2 -translate-x-1/2 rounded-full px-4 py-1.5 text-xs tracking-wider transition-opacity duration-500 ${surfaceClass}`}
          >
            轻点屏幕恢复界面
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between p-3.5 sm:p-5">
      {/* Top Row: Left Brand + Codex + Live Status | Right Primary Enter-Tour + Audio + Photo */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        {/* Top-Left Cluster */}
        <div className="pointer-events-auto relative flex flex-col items-start gap-2">
          <div
            className={`flex items-center gap-2 rounded-full px-2.5 py-1.5 sm:gap-2.5 sm:px-4 sm:py-2 ${surfaceClass}`}
          >
            {/* Hand-carved Vermilion Seal Icon */}
            <span
              aria-hidden="true"
              className="font-editorial flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] bg-[#C84B31] text-[10px] leading-none font-semibold text-[#FAF6EE] shadow-inner sm:h-6 sm:w-6 sm:text-[11px]"
            >
              印
            </span>
            <h1 className="font-editorial whitespace-nowrap text-sm font-semibold tracking-[0.1em] sm:text-lg sm:tracking-[0.12em]">
              口袋江南
            </h1>
            {!isTour && (
              <>
                <span aria-hidden="true" className={`h-3.5 w-px shrink-0 sm:h-4 ${subtleDivider}`} />
                <button
                  type="button"
                  onClick={onToggleCodex}
                  aria-expanded={codexOpen}
                  aria-label={`奇观图鉴，已解锁 ${unlockedWonders.length} / 4`}
                  className={`flex items-center gap-1 whitespace-nowrap rounded-full px-1.5 py-0.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[#C84B31] sm:gap-1.5 sm:px-2 ${
                    codexOpen
                      ? 'bg-[#C84B31]/12 text-[#A83822]'
                      : 'text-[#3B4A54] hover:bg-[#2E3B44]/8'
                  }`}
                >
                  <BookOpen className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden sm:inline">奇观图鉴</span>
                  <span className="tabular-nums font-semibold">
                    {unlockedWonders.length}/4
                  </span>
                </button>
                <span aria-hidden="true" className={`hidden h-3.5 w-px shrink-0 sm:block sm:h-4 ${subtleDivider}`} />
                {/* 实时体素数与撤销状态 */}
                <div className="hidden items-center gap-2 text-xs text-[#4C5E67] sm:flex">
                  <span data-testid="voxel-count" className="tabular-nums font-medium">
                    {blockCount} 块
                  </span>
                  <span aria-hidden="true" className="text-[#2E3B44]/25">·</span>
                  <span
                    data-testid="undo-status"
                    className="tabular-nums text-[11px] text-[#5A6B73]"
                    title={`可撤销 ${undoCount} 步，可重做 ${redoCount} 步`}
                  >
                    {canUndo ? `可撤 ${undoCount} 步` : '未改动'}
                  </span>
                </div>
              </>
            )}
          </div>

          {/* Expandable Wonder Codex Popover */}
          {!isTour && codexOpen && (
            <div
              role="dialog"
              aria-label="江南奇观图鉴"
              className={`w-[min(320px,calc(100vw-28px))] rounded-2xl p-4 transition-all duration-200 ${surfaceClass}`}
            >
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="font-editorial text-sm font-semibold tracking-[0.14em]">
                    江南奇观图鉴
                  </h2>
                  <p className={`mt-0.5 text-[11px] ${mutedText}`}>
                    顺水势筑台基与屋宇，触发拓扑奇景（当前 {blockCount} 块）
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onCloseCodex}
                  aria-label="关闭奇观图鉴"
                  className="flex h-7 w-7 items-center justify-center rounded-full transition-colors hover:bg-[#2E3B44]/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-2.5">
                {WONDER_CATALOG.map((w) => {
                  const unlocked = unlockedWonders.includes(w.id);
                  return (
                    <div
                      key={w.id}
                      className={`flex items-start gap-3 rounded-xl px-3 py-2.5 transition-colors ${
                        unlocked ? 'bg-[#2E3B44]/6' : 'bg-[#2E3B44]/3 opacity-75'
                      }`}
                    >
                      <div
                        className={`font-editorial mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[5px] border text-xs font-semibold tracking-widest ${
                          unlocked
                            ? 'border-[#C84B31] bg-[#C84B31] text-[#FAF6EE]'
                            : 'border-[#2E3B44]/20 text-[#7A8A91]'
                        }`}
                      >
                        {w.sealText}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-editorial text-sm font-semibold tracking-wider">
                            《{w.title}》
                          </span>
                          <span
                            className={`whitespace-nowrap text-[11px] ${
                              unlocked ? 'text-[#B4412A]' : mutedText
                            }`}
                          >
                            {unlocked ? '已点亮' : '未邂逅'}
                          </span>
                        </div>
                        <p className={`mt-0.5 text-[11px] ${mutedText}`}>
                          {unlocked ? w.subtitle : w.hint}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Top-Right Cluster: Primary 入画 / 返回筑屋, Mute, Photo Mode */}
        <div className="pointer-events-auto flex items-center gap-1.5 sm:gap-2">
          {/* Primary Action: 入画 / 返回筑屋 */}
          <button
            type="button"
            data-testid="btn-tour-toggle"
            onClick={onToggleTour}
            aria-pressed={isTour}
            className={`flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-xs font-semibold tracking-wider transition-colors duration-150 sm:h-10 sm:px-4.5 sm:text-sm ${
              isTour
                ? 'border border-[#2E3B44]/20 bg-[#F4EFE6]/95 text-[#2E3B44] shadow-[0_8px_24px_rgba(46,59,68,0.18)] hover:bg-[#FAF6EE]'
                : 'border border-[#A03520] bg-[#C84B31] text-[#FAF6EE] shadow-[0_8px_24px_rgba(168,56,34,0.28)] hover:bg-[#B4412A]'
            }`}
          >
            {isTour ? (
              <>
                <ArrowLeft className="h-4 w-4 shrink-0" />
                <span>返回筑屋</span>
              </>
            ) : (
              <>
                <Mountain className="h-4 w-4 shrink-0" />
                <span>入画</span>
              </>
            )}
          </button>

          {/* Mute Toggle */}
          <button
            type="button"
            onClick={onToggleMute}
            aria-label={muted ? '取消静音' : '静音'}
            aria-pressed={muted}
            title={muted ? '开启五声音效' : '静音'}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors duration-150 sm:h-10 sm:w-10 ${surfaceClass} hover:bg-[#FAF6EE]`}
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>

          {/* Photo Mode Toggle */}
          <button
            type="button"
            onClick={onEnterPhotoMode}
            aria-label="拍照模式"
            title="隐藏界面，纯净留影"
            className={`flex h-9 w-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-full text-xs font-medium transition-colors duration-150 sm:h-10 sm:w-auto sm:px-3.5 ${surfaceClass} hover:bg-[#FAF6EE]`}
          >
            <Camera className="h-4 w-4 shrink-0" />
            <span className="hidden sm:inline">拍照模式</span>
          </button>
        </div>
      </div>

      {/* Antique Chinese Vermilion Seal Toast on First Wonder Unlock */}
      {!isTour && activeToast && (
        <div
          role="status"
          aria-live="polite"
          className={`animate-seal-pop pointer-events-none fixed top-20 left-1/2 z-30 flex items-center gap-3 rounded-2xl px-4 py-2.5 ${surfaceClass}`}
        >
          <div className="font-editorial flex h-10 w-10 shrink-0 items-center justify-center rounded-[5px] border border-[#A03520] bg-[#C84B31] text-sm font-bold tracking-widest text-[#FAF6EE] shadow-inner">
            {activeToast.sealText}
          </div>
          <div className="pr-1">
            <div className="flex items-center gap-2">
              <span className="font-editorial text-sm font-semibold tracking-[0.14em]">
                邂逅奇观 · 《{activeToast.title}》
              </span>
            </div>
            <p className={`mt-0.5 text-xs ${mutedText}`}>{activeToast.subtitle}</p>
          </div>
        </div>
      )}

      {/* Bottom Center Capsule Control Dock (Build Mode only) */}
      {!isTour ? (
        <div className="flex flex-col items-center gap-1.5">
          <div
            className={`pointer-events-auto flex max-w-[96vw] flex-wrap items-center justify-center gap-1.5 rounded-3xl px-2.5 py-2 sm:flex-nowrap sm:gap-2 sm:rounded-full sm:px-3.5 ${surfaceClass}`}
          >
            {/* 3 Oriental Architectural Palettes */}
            <div role="group" aria-label="建筑配色" className="flex items-center gap-1">
              {PALETTE_LIST.map((pid) => {
                const spec = PALETTE_CATALOG[pid];
                const active = palette === pid;
                return (
                  <button
                    key={pid}
                    type="button"
                    onClick={() => onSelectPalette(pid)}
                    aria-pressed={active}
                    title={spec.name}
                    className={`flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium transition-colors duration-150 ${
                      active
                        ? 'bg-[#2E3B44]/12 text-[#1F2A30]'
                        : 'text-[#5A6B73] hover:bg-[#2E3B44]/6'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`relative flex h-4 w-4 shrink-0 overflow-hidden rounded-full border ${
                        active
                          ? 'border-[#C84B31] ring-1 ring-[#C84B31]'
                          : 'border-[#2E3B44]/25'
                      }`}
                    >
                      <span
                        className="h-full w-1/2"
                        style={{ backgroundColor: spec.swatchColors[0] }}
                      />
                      <span
                        className="h-full w-1/2"
                        style={{ backgroundColor: spec.swatchColors[1] }}
                      />
                    </span>
                    <span className="hidden md:inline">{spec.name}</span>
                  </button>
                );
              })}
            </div>

            <span
              aria-hidden="true"
              className={`hidden h-5 w-px shrink-0 sm:block ${subtleDivider}`}
            />

            {/* Build / Demolish Segmented Toggle */}
            <div
              role="group"
              aria-label="建造与拆除模式"
              className="flex items-center rounded-full bg-[#2E3B44]/8 p-0.5"
            >
              <button
                type="button"
                onClick={() => onSelectToolMode('build')}
                aria-pressed={toolMode === 'build'}
                className={`flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs font-medium transition-colors duration-150 ${
                  toolMode === 'build'
                    ? 'bg-[#3B4A54] text-[#FAF6EE]'
                    : 'text-[#4E5E67] hover:text-[#2E3B44]'
                }`}
              >
                <Hammer className="h-3.5 w-3.5 shrink-0" />
                <span>建造</span>
              </button>
              <button
                type="button"
                onClick={() => onSelectToolMode('demolish')}
                aria-pressed={toolMode === 'demolish'}
                className={`flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-xs font-medium transition-colors duration-150 ${
                  toolMode === 'demolish'
                    ? 'bg-[#C84B31] text-[#FAF6EE]'
                    : 'text-[#4E5E67] hover:text-[#2E3B44]'
                }`}
              >
                <Eraser className="h-3.5 w-3.5 shrink-0" />
                <span>拆除</span>
              </button>
            </div>

            <span
              aria-hidden="true"
              className={`hidden h-5 w-px shrink-0 sm:block ${subtleDivider}`}
            />

            {/* Undo / Redo Actions */}
            <div role="group" aria-label="撤销与重做" className="flex items-center gap-1">
              <button
                type="button"
                data-testid="btn-undo"
                onClick={onUndo}
                disabled={!canUndo}
                aria-label="撤销"
                title="撤销 (Ctrl+Z)"
                className={`flex h-9 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-xs font-medium transition-colors duration-150 ${
                  canUndo
                    ? 'text-[#3B4A54] hover:bg-[#2E3B44]/8'
                    : 'cursor-not-allowed text-[#5A6B73]/40'
                }`}
              >
                <Undo2 className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden lg:inline">撤销</span>
              </button>
              <button
                type="button"
                data-testid="btn-redo"
                onClick={onRedo}
                disabled={!canRedo}
                aria-label="重做"
                title="重做 (Ctrl+Y / Ctrl+Shift+Z)"
                className={`flex h-9 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-xs font-medium transition-colors duration-150 ${
                  canRedo
                    ? 'text-[#3B4A54] hover:bg-[#2E3B44]/8'
                    : 'cursor-not-allowed text-[#5A6B73]/40'
                }`}
              >
                <Redo2 className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden lg:inline">重做</span>
              </button>
            </div>

            <span
              aria-hidden="true"
              className={`hidden h-5 w-px shrink-0 sm:block ${subtleDivider}`}
            />

            {/* Random Island & Clear All Actions */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onRandomIsland}
                aria-label="随机生成新岛屿"
                title="随机重生成一座江南水乡"
                className="flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium text-[#3B4A54] transition-colors duration-150 hover:bg-[#2E3B44]/8 sm:px-3"
              >
                <Shuffle className="h-3.5 w-3.5 shrink-0" />
                <span>随机岛屿</span>
              </button>

              <button
                type="button"
                data-testid="btn-clear"
                onClick={onClearIsland}
                aria-label="清空"
                title="清空全部建筑（可撤销）"
                className="flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium text-[#5A6B73] transition-colors duration-150 hover:bg-[#C84B31]/12 hover:text-[#A83822] sm:px-3"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                <span>清空</span>
              </button>
            </div>
          </div>

          {/* Quiet single-line interaction hint below dock on desktop */}
          <p className="hidden text-[11px] tracking-wide text-[#3B4A54]/70 sm:block">
            左键点水筑台基与屋宇 · 右键拆除 · 拖拽旋转缩放 · Ctrl+Z 撤销
          </p>
        </div>
      ) : (
        <div className="flex justify-center">
          <div
            className={`pointer-events-none rounded-full px-4 py-1.5 text-xs tracking-wider ${surfaceClass}`}
          >
            烟雨游览 · 按 Esc 或点右上角「返回筑屋」继续搭建
          </div>
        </div>
      )}
    </div>
  );
};
